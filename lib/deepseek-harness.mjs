import { randomUUID } from "node:crypto";
import { Context } from "@deepseek-ai/cordis";
import Agents from "@deepseek-ai/dsh-agent";
import AgentLoop from "@deepseek-ai/dsh-agent-loop";
import Llm, { LlmAdapter, attributionHeaders, createUserMessage } from "@deepseek-ai/dsh-llm";
import Sessions from "@deepseek-ai/dsh-session";
import Projections from "@deepseek-ai/dsh-session-projection";
import SystemPrompt from "@deepseek-ai/dsh-system-prompt";
import Tools from "@deepseek-ai/dsh-tools";
import * as nativeExecutor from "@deepseek-ai/dsh-tool-executor-native";
import { projectPath } from "./builds.mjs";
import { upstream } from "./providers.mjs";

function wireMessages(options) {
  const messages = options.system ? [{ role: "system", content: options.system }] : [];
  for (const message of options.messages) {
    const content = message.content.filter(b => b.type === "text").map(b => b.text).join("\n");
    const calls = message.content.filter(b => b.type === "tool-call");
    if (message.role === "tool") {
      messages.push({ role: "tool", tool_call_id: message.toolCallId, content });
    } else if (content || calls.length) {
      const row = { role: message.role === "developer" ? "system" : message.role, content };
      if (calls.length) row.tool_calls = calls.map(({ id, name, arguments: args }) =>
        ({ id, type: "function", function: { name, arguments: args } }));
      const reasoning = message.content.filter(b => b.type === "reasoning").map(b => b.text).join("");
      if (reasoning) row.reasoning_content = reasoning;
      messages.push(row);
    }
  }
  return messages;
}

class NexusAdapter extends LlmAdapter {
  steps = 0;
  final = "";
  error = null;

  async *stream(options) {
    try {
      if (++this.steps > 24) throw Error("Veronica reached the 24-step Harness limit.");
      const response = await upstream(options.provider, "chat/completions", {
        model: options.model, stream: false, messages: wireMessages(options),
        tools: options.tools.map(tool => ({ type: "function", function: tool })),
      }, options.signal, attributionHeaders());
      const choice = (await response.json()).choices?.[0];
      const message = choice?.message;
      if (!message || ["length", "content_filter"].includes(choice.finish_reason))
        throw Error("The provider returned an incomplete Harness step.");
      const blocks = [];
      if (typeof message.reasoning_content === "string" && message.reasoning_content)
        blocks.push({ type: "reasoning", text: message.reasoning_content });
      if (typeof message.content === "string" && message.content)
        blocks.push({ type: "text", text: message.content });
      const calls = message.tool_calls ?? [];
      if (!Array.isArray(calls) || calls.length > 24) throw Error("Invalid number of tool calls.");
      for (const call of calls) {
        if (!call.id || typeof call.function?.name !== "string" || typeof call.function.arguments !== "string")
          throw Error("The provider returned an invalid tool call.");
        blocks.push({ type: "tool-call", id: call.id, name: call.function.name, arguments: call.function.arguments });
      }
      if (JSON.stringify(blocks).length > 400000) throw Error("Harness step exceeds the output limit.");
      for (const [index, block] of blocks.entries()) {
        yield { type: "block-start", index, blockType: block.type };
        if (block.type === "tool-call") yield { type: "tool-call-delta", index, id: block.id, name: block.name, argumentsDelta: block.arguments };
        else yield { type: block.type + "-delta", index, text: block.text };
        yield { type: "block-end", index, block };
      }
      if (!calls.length) this.final = message.content?.trim() || "";
      yield { type: "finish", reason: { kind: calls.length ? "tool-calls" : "stop" } };
    } catch (error) {
      this.error = error;
      throw error;
    }
  }
}

function registerWorkspace(ctx, originals, onAction) {
  const files = new Map(originals.map(f => [f.path, f.content]));
  const changed = new Map();
  let entry;
  function tool(name, description, fields, fn) {
    ctx.tools.register({ name, description, parameters: {
      type: "object", properties: Object.fromEntries(fields.map(f => [f, { type: "string" }])),
      required: fields, additionalProperties: false,
    }, output: { schema: { type: "string" }, render: (_, text) => [{ type: "text", text }] },
    async execute(args, exec) {
      exec.signal.throwIfAborted();
      const path = fields.includes("path") ? projectPath(args.path) : "";
      const result = fn(path, args);
      onAction(name, path);
      return result;
    } });
  }
  tool("list_files", "List project paths in the current working copy.", [], () => [...files.keys()].join("\n") || "(empty)");
  tool("read_file", "Read a project text file.", ["path"], path => {
    if (!files.has(path)) throw Error("File not found.");
    return files.get(path);
  });
  tool("write_file", "Create or replace a project text file with its complete contents.", ["path", "content"], (path, { content }) => {
    if (typeof content !== "string" || content.includes("\0") || content.length > 180000) throw Error("Unsupported file contents.");
    const key = path.toLowerCase();
    if ([...files.keys()].some(p => p !== path && (p.toLowerCase() === key || p.toLowerCase().startsWith(key + "/") || key.startsWith(p.toLowerCase() + "/"))))
      throw Error("The path conflicts with another project file.");
    const before = originals.find(f => f.path === path)?.content;
    if (before !== content && !changed.has(path) && changed.size >= 24) throw Error("This build can change up to 24 files.");
    const bytes = [...changed].reduce((n, [p, c]) => n + (p === path ? 0 : Buffer.byteLength(c)), 0);
    if (bytes + Buffer.byteLength(content) > 900000) throw Error("Build files exceed the size limit.");
    files.set(path, content);
    if (before === content) changed.delete(path);
    else changed.set(path, content);
    return "Saved " + path;
  });
  tool("select_check", "Select an existing Node.js or Python entry file to run in the offline verification container.", ["path"], path => {
    if (!files.has(path) || !/\.(?:mjs|cjs|js|py)$/i.test(path)) throw Error("Select an existing supported entry file.");
    entry = path;
    return "Selected " + path;
  });
  return () => ({ files: [...changed].map(([path, content]) => ({ path, content })), entry });
}

export async function harnessBuild({ stage, prompt, originals, signal, onAction }) {
  const ctx = new Context();
  const adapter = new NexusAdapter();
  let agent;
  const cancel = () => agent?.cancel({ kind: "user" });
  try {
    for (const plugin of [Sessions, Projections, Llm, SystemPrompt, Tools, Agents, nativeExecutor])
      await ctx.plugin(plugin).await();
    await ctx.plugin(AgentLoop, { agents: [], maxParallelToolCalls: 1 }).await();
    ctx.llm.registerAdapter([stage.provider], adapter);
    const result = registerWorkspace(ctx, originals, onAction);
    agent = await ctx.agentLoop.create(randomUUID(), { provider: stage.provider, model: stage.model });
    signal.throwIfAborted();
    signal.addEventListener("abort", cancel, { once: true });
    agent.followup(createUserMessage({ content: [{ type: "text", text: prompt }], source: { kind: "user" } }));
    await agent.whenIdle();
    signal.throwIfAborted();
    if (adapter.error) throw adapter.error;
    if (!adapter.final) throw Error("DeepSeek Harness finished without a build summary. Choose a model with chat-completions tool support.");
    return { ...result(), summary: adapter.final.slice(0, 12000), steps: adapter.steps };
  } finally {
    signal.removeEventListener("abort", cancel);
    await ctx.fiber.dispose();
  }
}
