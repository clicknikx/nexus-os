import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

test("project mission handoffs, artifacts, cancellation, and recovery", async (t) => {
  const calls = [];
  const files = [
    { path: "src/app.mjs", content: 'import "./unavailable.mjs"; throw Error("Runtime must never start");' },
    { path: "src/bad.js", content: "const x = ;" },
    { path: "data.json", content: '{"units":"µm"}' },
    { path: "bad.json", content: "{broken" },
    { path: "log.jsonl", content: '{"n":1}\n{"n":2}\n' },
    { path: "types.ts", content: "export function size(n: number): number { return n; }" },
    { path: "page.html", content: "<main>Fixture</main>" },
  ];
  const fixture = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const stage = body.messages[0].content.match(/in the (\w+) stage/)[1];
    const details = JSON.parse(body.messages.at(-1).content);
    calls.push({ stage, details, body });
    if (body.model === "wait") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.write(" ");
      return;
    }
    if (body.model === "broken") {
      res.writeHead(429);
      res.end();
      return;
    }
    const buildFiles = body.model === "bad-path" ? [{ path: "../bad", content: "x" }] : files;
    const replies = {
      plan: "Acceptance criteria for the fixture.",
      research: "Findings from Friday.",
      build: JSON.stringify({ summary: "Veronica built the files.", files: buildFiles }),
      review: "Review verdict: the syntax failures require changes.",
    };
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ choices: [{ message: { content: replies[stage] } }] }));
  });
  fixture.listen(0, "127.0.0.1");
  await once(fixture, "listening");
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexus-mission-"));
  process.env.NEXUS_DATA = dir;
  process.env.NEXUS_LOCAL_GATEWAY_URL = "http://127.0.0.1:" + fixture.address().port + "/v1";
  process.env.NEXUS_LOCAL_GATEWAY_KEY = "fixture";
  const { db, one, run, uid } = await import("../lib/storage.mjs");
  const { getMission, missionArtifact, missionsFor, recoverInterruptedMissions, startMission, stopMission } =
    await import("../lib/missions.mjs");
  t.after(async () => {
    fixture.closeAllConnections();
    await new Promise((resolve) => fixture.close(resolve));
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const project = one("SELECT id FROM projects LIMIT 1").id;
  const other = uid();
  run("INSERT INTO projects VALUES(?,?,?)", other, "Other", 0);
  const session = uid();
  run("INSERT INTO sessions VALUES(?,?,?,?,?,?)", session, project, "Design chat", "ultron", "[]", 0);
  run("INSERT INTO library VALUES(?,?,?,?,?,?)", uid(), project, "memory", "Preferred units", "Prefer SI", 0);
  run("INSERT INTO library VALUES(?,?,?,?,?,?)", uid(), project, "file", "spec.md", "Velocity tracker", 0);
  run("INSERT INTO library VALUES(?,?,?,?,?,?)", uid(), other, "memory", "Secret", "Other project text", 0);
  run("INSERT INTO messages VALUES(?,?,?,?,?,?,?)", uid(), session, "assistant", "Designer", "Most recent revised requirement", "done", 0);
  const model = (value) => ({ provider: "local", model: value });
  const input = {
    project, session, brief: "Build a velocity tracker", lead: "ultron",
    roles: { lead: model("shared"), friday: model("shared"), veronica: model("shared"), review: model("reviewer") },
    sources: [{ title: "Operator manual", url: "https://example.org/manual", text: "Source point from operator" }],
  };
  async function waitFor(read) {
    for (let i = 0; i < 400; i++) {
      const result = read();
      if (result) return result;
      await delay(15);
    }
    throw Error("Mission fixture timed out.");
  }
  const finish = (id) => waitFor(() => {
    const mission = getMission(id);
    return mission.status !== "running" && mission;
  });
  let first;
  await t.test("preserves role selection, current project context and source handoffs", async () => {
    const { id } = startMission(input);
    first = await finish(id);
    assert.equal(first.status, "done", first.error);
    assert.deepEqual(first.stages.map((s) => [s.agent, s.status]),
      [["Ultron","done"], ["Friday","done"], ["Veronica","done"], ["Ultron","done"]]);
    assert.deepEqual(calls.map((c) => c.body.model), ["shared","shared","shared","reviewer"]);
    for (const call of calls) {
      const context = JSON.stringify(call.body.messages);
      assert.match(context, /Prefer SI/);
      assert.match(context, /Velocity tracker/);
      assert.match(context, /Most recent revised requirement/);
      assert.doesNotMatch(context, /Other project text/);
      assert.match(context, /Source point from operator/);
    }
    assert.equal(calls[1].details.completedStages[0].output, first.stages[0].output);
    assert.equal(calls[2].details.completedStages[1].output, first.stages[1].output);
    assert.deepEqual(calls[3].details.files, files);
    assert.deepEqual(calls[3].details.checks, first.checks);
    assert.deepEqual(first.checks.map((c) => c.status), ["passed","failed","passed","failed","passed","passed","skipped"]);
    assert.equal(first.sources[0].title, "Operator manual");
    assert.equal(first.artifacts.length, files.length);
    const artifact = first.artifacts[2];
    assert.equal(artifact.size, Buffer.byteLength(files[2].content));
    assert.equal(missionArtifact(id, artifact.id).content, files[2].content);
    assert.throws(() => missionArtifact(other, artifact.id), /not found/i);
    assert.deepEqual(missionsFor(project).map((m) => m.id), [id]);
    assert.deepEqual(missionsFor(other), []);
    assert.equal(getMission(id).stages[3].output, first.stages[3].output);
  });

  await t.test("collects search references during Friday's stage", async () => {
    const fetchNormally = globalThis.fetch;
    const requests = [];
    t.mock.method(globalThis, "fetch", (url, options) => {
      if (!String(url).startsWith("https://api.github.com/search/")) return fetchNormally(url, options);
      requests.push(String(url));
      // A fixture-only host makes the reader use the search excerpt fallback.
      return Response.json({ items: [{ full_name: "lab/tracker", html_url: "https://fixture.local/tracker", description: "Calibrated fixture measurements" }] });
    });
    const before = calls.length;
    try {
      const mission = await finish(startMission({ ...input, search: "github: velocity" }).id);
      assert.equal(mission.status, "done", mission.error);
      assert.equal(requests.length, 1);
      assert.equal(mission.search, "github: velocity");
      assert.equal(mission.sources.at(-1).title, "lab/tracker");
      const stages = calls.slice(before);
      assert.doesNotMatch(JSON.stringify(stages[0].details), /Calibrated fixture/);
      for (const call of stages.slice(1)) assert.match(JSON.stringify(call.details.sources), /Calibrated fixture/);
    } finally {
      globalThis.fetch.mock.restore();
    }
  });

  await t.test("validates project, builder paths, input limits and retrieved URLs", async () => {
    assert.throws(() => startMission({ ...input, project: other }), /session in this project/);
    assert.throws(() => startMission({ ...input, urls: ["http://127.0.0.1"] }), /public HTTPS/);
    assert.throws(() => startMission({ ...input, search: "x".repeat(241) }), /search query/);
    const invalid = await finish(startMission({ ...input, roles: { ...input.roles, veronica: model("bad-path") } }).id);
    assert.equal(invalid.status, "error");
    assert.deepEqual(invalid.stages.map((s) => s.status), ["done", "done", "error", "pending"]);
    assert.deepEqual(invalid.artifacts, []);
    const broken = await finish(startMission({ ...input, roles: { ...input.roles, friday: model("broken") } }).id);
    assert.match(broken.error, /429/);
    assert.deepEqual(broken.stages.map((s) => s.status), ["done", "error", "pending", "pending"]);
  });

  await t.test("stops a live provider and marks orphaned stages interrupted after restart", async () => {
    const request = { ...input, lead: "jarvis", roles: { lead: model("shared"), friday: model("wait"), veronica: model("shared") } };
    const mission = startMission(request);
    assert.deepEqual(mission.roles.review, mission.roles.lead);
    await waitFor(() => getMission(mission.id).stages[1].status === "running");
    recoverInterruptedMissions();
    assert.equal(getMission(mission.id).status, "running");
    const stopped = stopMission(mission.id);
    assert.deepEqual(stopped.stages.map((s) => s.status), ["done", "stopped", "pending", "pending"]);
    await delay(50);
    assert.equal(getMission(stopped.id).status, "stopped");
    const orphaned = stopped.stages.map((stage) => ({ ...stage, status: stage.key === "research" ? "running" : stage.status }));
    run("UPDATE mission_runs SET status='running',stages=? WHERE id=?", JSON.stringify(orphaned), stopped.id);
    recoverInterruptedMissions();
    const recovered = getMission(stopped.id);
    assert.equal(recovered.status, "interrupted");
    assert.deepEqual(recovered.stages.map((s) => s.status), ["done", "interrupted", "pending", "pending"]);
    assert.equal(recovered.stages[0].output, stopped.stages[0].output);
    assert.equal(getMission(first.id).status, "done");
  });
});
