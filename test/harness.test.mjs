import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

test("Veronica uses the DeepSeek agent loop to inspect, edit and review a project", async t => {
  const dir = await mkdtemp(path.join(tmpdir(), "nexus-harness-"));
  process.env.NEXUS_DATA = dir;
  process.env.NEXUS_LOCAL_GATEWAY_KEY = "fixture";
  const { db, one, run, uid } = await import("../lib/storage.mjs");
  const { startMission, stopMission, getMission, missionArtifact } = await import("../lib/missions.mjs");
  t.after(async () => { db.close(); await rm(dir, { recursive: true, force: true }); });
  const project = one("SELECT id FROM projects LIMIT 1").id;
  run("INSERT INTO library VALUES(?,?,?,?,?,?)", uid(), project, "file", "greet.js", "module.exports = 'hiya';", 0);
  run("INSERT INTO library VALUES(?,?,?,?,?,?)", uid(), project, "file", "expected.cjs", "module.exports = 'hello';", 0);
  const calls = [];
  let review;
  let builderOverride;
  t.mock.method(globalThis, "fetch", async (_, request) => {
    const body = JSON.parse(request.body);
    let message = { content: "Plan and research guidance." };
    if (body.model === "builder") {
      if (builderOverride) return builderOverride(request, body);
      calls.push(body);
      const actions = [
        ["list_files", {}], ["read_file", { path: "greet.js" }],
        ["write_file", { path: "greet.js", content: "module.exports = 'hello';" }],
        ["write_file", { path: "check.cjs", content: "require('node:assert').equal(require('./greet.js'), require('./expected.cjs')); console.log('greeting passed');" }],
        ["select_check", { path: "check.cjs" }],
      ];
      const action = actions[calls.length - 1];
      message = action ? { content: null, tool_calls: [{ id: "call_" + calls.length, type: "function",
        function: { name: action[0], arguments: JSON.stringify(action[1]) } }] } : { content: "Updated the greeting and added its check." };
    }
    if (body.model === "reviewer") review = JSON.parse(body.messages.at(-1).content);
    return Response.json({ choices: [{ message, finish_reason: message.tool_calls ? "tool_calls" : "stop" }] });
  });
  const role = model => ({ provider: "local", model });
  const input = { project, lead: "jarvis", brief: "Change the greeting to hello.", engine: "deepseek-harness",
    roles: { lead: role("planner"), friday: role("researcher"), veronica: role("builder"), review: role("reviewer") },
    runCheck: process.env.NEXUS_TEST_DOCKER === "1" };
  const { id } = startMission(input);
  run("UPDATE library SET body=? WHERE project=? AND title='expected.cjs'", "module.exports = 'later version';", project);
  let result;
  for (let i = 0; i < 1250; i++) {
    result = getMission(id);
    if (result.status !== "running") break;
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(result.status, "done", result.error);
  assert.equal(calls.length, 6);
  assert.match(calls[2].messages.at(-1).content, /hiya/);
  assert.deepEqual(result.artifacts.map(f => f.path), ["greet.js", "check.cjs"]);
  assert.equal(missionArtifact(id, result.artifacts[0].id).content, "module.exports = 'hello';");
  assert.match(result.stages[2].output, /Updated the greeting/);
  assert.match(JSON.stringify(review), /hiya/);
  assert.equal(review.files.length, 2);
  if (input.runCheck) {
    const check = result.checks.find(c => c.name === "Container execution");
    assert.equal(check.status, "passed", check.detail);
    assert.match(check.detail, /greeting passed/);
  }
  await t.test("a model that ignores tools leaves an actionable failure", async () => {
    builderOverride = () => Response.json({choices:[{message:{content:"I made the change."},finish_reason:"stop"}]});
    const next = startMission(input).id;
    for (let i = 0; i < 100 && getMission(next).status === "running"; i++)
      await new Promise(resolve => setTimeout(resolve, 15));
    const failed = getMission(next);
    assert.equal(failed.status, "error");
    assert.match(failed.error, /tool-capable model/);
    assert.deepEqual(failed.artifacts, []);
  });
  await t.test("stopping the harness cancels its model call and discards provisional edits", async () => {
    const started = Promise.withResolvers(), aborted = Promise.withResolvers();
    builderOverride = (request, body) => {
      if (!body.messages.some(m => m.role === "tool"))
        return Response.json({choices:[{message:{tool_calls:[{id:"pending",type:"function",
          function:{name:"write_file",arguments:JSON.stringify({path:"pending.txt",content:"Provisional"})}}]}}]});
      started.resolve();
      return new Promise((_, reject) => request.signal.addEventListener("abort", () => {
        aborted.resolve(); reject(request.signal.reason);
      }, {once:true}));
    };
    const next = startMission(input).id;
    await started.promise;
    stopMission(next);
    await aborted.promise;
    assert.equal(getMission(next).status, "stopped");
    assert.deepEqual(getMission(next).artifacts, []);
  });
});
