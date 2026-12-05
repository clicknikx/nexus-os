import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

test("workspace routing, project recall, and persistence", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexus-test-"));
  const received = [];
  const upstream = http.createServer(async (req, res) => {
    if (req.url === "/custom/v1/models") {
      res.setHeader("content-type", "application/json");
      if (req.headers.authorization !== "Bearer fixture-only") {
        res.writeHead(401);
        res.end("{}");
        return;
      }
      res.end(JSON.stringify({ data: [{ id: "custom-model" }] }));
      return;
    }
    if (req.url === "/v1/models") {
      res.setHeader("content-type", "application/json");
      res.end(
        JSON.stringify({
          data: ["planner", "builder", "reviewer"].map((id) => ({ id })),
        }),
      );
      return;
    }
    assert.equal(req.url, "/v1/chat/completions");
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const b = JSON.parse(Buffer.concat(chunks));
    received.push(b);
    if (b.model === "broken") {
      res.writeHead(429);
      res.end();
      return;
    }
    if (b.model === "slow") {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write(": heartbeat\n\n");
      return;
    }
    if (!b.stream) {
      const plan = {
        plan: "Prepare the project outline.",
        assignments: [{ worker: 0, task: "Write the pilot outline." }],
      };
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({
          choices: [
            {
              message: {
                content:
                  b.model === "invalid" ? "invalid" : JSON.stringify(plan),
              },
            },
          ],
        }),
      );
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(
      "data: " +
        JSON.stringify({ choices: [{ delta: { content: "Pilot " } }] }) +
        "\r\n\r\n",
    );
    res.end(
      "data: " +
        JSON.stringify({
          choices: [
            { delta: { content: "outline café." }, finish_reason: "stop" },
          ],
        }) +
        "\n\ndata: [DONE]\n\n",
    );
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const probe = http.createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await new Promise((r) => probe.close(r));
  let child;
  async function start() {
    child = spawn(process.execPath, ["server.mjs"], {
      env: {
        ...process.env,
        PORT: String(port),
        NEXUS_DATA: dir,
        NEXUS_LOCAL_GATEWAY_URL:
          "http://127.0.0.1:" + upstream.address().port + "/v1",
        NEXUS_LOCAL_GATEWAY_KEY: "test-key",
      },
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    await Promise.race([
      once(child.stdout, "data"),
      once(child, "exit").then(() => {
        throw Error("Test workspace failed to start.");
      }),
    ]);
  }
  async function stop() {
    if (child?.exitCode === null && !child.killed) {
      const done = once(child, "exit");
      child.kill();
      await done;
    }
  }
  t.after(async () => {
    await stop();
    upstream.closeAllConnections();
    await new Promise((r) => upstream.close(r));
  });
  await start();
  const url = "http://127.0.0.1:" + port + "/api/";
  async function api(route, b) {
    const r = await fetch(
        url + route,
        b
          ? {
              method: "POST",
              headers: {
                "Content-Type": "application/json",
                "X-Nexus-Client": "workspace",
              },
              body: JSON.stringify(b),
            }
          : {},
      ),
      j = await r.json();
    assert.ok(r.ok, JSON.stringify(j));
    return j;
  }
  const {
    projects: [project],
  } = await api("state");
  const team = (...models) =>
    models.map((model) => ({ provider: "local", model }));
  const newSession = async (mode, ...models) =>
    (await api("session", { mode, project: project.id, team: team(...models) }))
      .id;
  async function completed(id) {
    for (let i = 0; i < 100; i++) {
      const r = await api("messages?id=" + id);
      if (!r.active) return r.messages;
      await delay(25);
    }
    throw Error("Turn did not finish.");
  }
  let first;
  await t.test("discovers live model IDs", async () => {
    assert.deepEqual((await api("refresh", { provider: "local" })).models, [
      "builder",
      "planner",
      "reviewer",
    ]);
  });
  await t.test(
    "shares project notes and files with both collaborators and isolates other projects",
    async () => {
      const other = await api("project", { name: "Other project" });
      await api("library", {
        project: other.id,
        kind: "memory",
        title: "Private",
        body: "Isolated titanium memo",
      });
      await api("library", {
        project: project.id,
        kind: "memory",
        title: "Pilot",
        body: "Use metric units",
      });
      await api("library", {
        project: project.id,
        kind: "file",
        title: "brief.md",
        body: "Heliotrope sensor pilot",
      });
      first = await newSession("jarvis", "builder", "reviewer");
      await api("turn", {
        id: first,
        text: "@all Develop the heliotrope pilot.",
      });
      const messages = await completed(first);
      assert.deepEqual(
        messages.map((m) => m.status),
        ["done", "done", "done"],
      );
      assert.equal(messages[1].body, "Pilot outline café.");
      assert.equal(received.length, 2);
      for (const call of received) {
        assert.match(call.messages[0].content, /Use metric units/);
        assert.match(call.messages[0].content, /Heliotrope sensor/);
        assert.doesNotMatch(call.messages[0].content, /titanium/);
      }
    },
  );
  for (const mode of ["ultron-jarvis", "jarvis-ultron"])
    await t.test(
      mode +
        " dispatches only the selected worker with the plan and cross-chat recall",
      async () => {
        const before = received.length,
          id = await newSession(mode, "planner", "builder", "reviewer");
        await api("turn", {
          id,
          text: "@delegate Continue the heliotrope pilot.",
        });
        const messages = await completed(id),
          calls = received.slice(before);
        assert.equal(messages.length, 3);
        assert.match(messages[1].author, /Planner/);
        assert.match(messages[2].author, /Worker/);
        assert.deepEqual(
          calls.map((x) => x.model),
          ["planner", "builder"],
        );
        assert.match(calls[0].messages[0].content, /Relevant earlier sessions/);
        assert.match(
          calls[1].messages.at(-1).content,
          /Write the pilot outline/,
        );
      },
    );
  await t.test("persists successful peers when one model fails", async () => {
    const id = await newSession("ultron", "broken", "builder");
    await api("turn", { id, text: "@all Explore options." });
    const messages = await completed(id);
    assert.equal(messages.filter((m) => m.status === "error").length, 1);
    assert.ok(
      messages.some((m) => m.status === "done" && m.role === "assistant"),
    );
  });
  await t.test("invalid plan stops the handoff", async () => {
    const before = received.length,
      id = await newSession("ultron-jarvis", "invalid", "builder");
    await api("turn", { id, text: "@delegate Plan." });
    const messages = await completed(id);
    assert.equal(messages.at(-1).status, "error");
    assert.equal(received.length, before + 1);
  });
  await t.test("stops an in-flight reply", async () => {
    const id = await newSession("jarvis", "slow");
    await api("turn", { id, text: "Wait." });
    await api("stop", { id });
    assert.match((await completed(id)).at(-1).body, /stopped/i);
  });
  await t.test("restores conversation and memory after restart", async () => {
    await stop();
    await start();
    assert.equal((await api("messages?id=" + first)).messages.length, 3);
    assert.equal((await api("state")).library.length, 3);
  });
  await t.test("rejects cross-origin writes", async () => {
    const r = await fetch(url + "project", {
      method: "POST",
      headers: {
        Origin: "https://example.invalid",
        "Content-Type": "application/json",
        "X-Nexus-Client": "workspace",
      },
      body: '{"name":"unexpected"}',
    });
    assert.equal(r.status, 403);
  });
  await t.test(
    "main, mentions and brainstorm route only this turn with roster and history",
    async () => {
      const members = [
        { provider: "local", model: "builder", handle: "Soul" },
        { provider: "local", model: "gemini-flash", handle: "Gemini" },
        { provider: "local", model: "claude-opus-5-5", handle: "Opus" },
      ];
      const { id } = await api("session", {
        mode: "jarvis",
        project: project.id,
        team: members,
      });
      async function check(text, expected) {
        const before = received.length;
        await api("turn", { id, text });
        await completed(id);
        const calls = received.slice(before);
        assert.deepEqual(
          calls.map((c) => c.model).sort(),
          expected.slice().sort(),
        );
        for (const c of calls) {
          assert.match(c.messages[0].content, /@Soul = builder/);
          assert.match(c.messages[0].content, /@Gemini = gemini-flash/);
          assert.match(c.messages[0].content, /@Opus = claude-opus/);
        }
        return calls;
      }
      await check("Who is here?", ["builder"]);
      const [gemini] = await check("@gEmInI, thoughts?", ["gemini-flash"]);
      assert.ok(gemini.messages.some((m) => m.content === "Who is here?"));
      assert.ok(
        gemini.messages.some(
          (m) =>
            m.role === "user" &&
            m.content.includes("Prior teammate contribution from builder") &&
            m.content.includes("Pilot outline"),
        ),
      );
      await check("@main @Opus @Soul compare", ["builder", "claude-opus-5-5"]);
      await check(
        "@all brainstorm",
        members.map((m) => m.model),
      );
      await check("Next, look at user@example.com and `@all`.", ["builder"]);
      const before = (await api("messages?id=" + id)).messages.length;
      await assert.rejects(
        api("turn", { id, text: "@typo hello" }),
        /Unknown teammate/,
      );
      assert.equal((await api("messages?id=" + id)).messages.length, before);
      await api("session", {
        id,
        mode: "jarvis",
        team: [members[2], members[0], members[1]],
      });
      await check("Carry on", ["claude-opus-5-5"]);
    },
  );
  await t.test(
    "custom connection and Windows-protected key survive restart",
    { skip: process.platform !== "win32" },
    async () => {
      const { id } = await api("provider", {
        name: "Fixture provider",
        url: "http://127.0.0.1:" + upstream.address().port + "/custom/v1",
      });
      await api("key", { provider: id, key: "fixture-only" });
      await stop();
      await start();
      assert.deepEqual((await api("refresh", { provider: id })).models, [
        "custom-model",
      ]);
      assert.ok(!JSON.stringify(await api("state")).includes("fixture-only"));
      await api("key", { provider: id, key: "" });
      await assert.rejects(api("refresh", { provider: id }), /401/);
    },
  );
});
