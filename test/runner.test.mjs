import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

test("manual project execution in local containers", async (t) => {
  const dir = await mkdtemp(path.join(os.tmpdir(), "nexus-runner-"));
  process.env.NEXUS_DATA = dir;
  process.env.NEXUS_LOCAL_GATEWAY_URL = "http://127.0.0.1:8317/v1";
  const { runCode } = await import("../lib/runner.mjs");
  const { db, one, run, uid } = await import("../lib/storage.mjs");
  t.after(async () => {
    db.close();
    await rm(dir, { recursive: true, force: true });
  });
  const project = one("SELECT id FROM projects").id;
  function addMission() {
    const id = uid();
    run("INSERT INTO mission_runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", id, project, null,
      "program", "jarvis", "{}", "[]", "", "done", 0, 0, "", "[]", "[]", "[]");
    return id;
  }
  function addFile(id, name, content) {
    const item = uid();
    run("INSERT INTO mission_files VALUES(?,?,?,?,?)", item, id, name, content, Buffer.byteLength(content));
    return item;
  }
  const mission = addMission();
  const entry = addFile(mission, "program.mjs", 'import {value} from "./lib/value.mjs"; console.log(value);');
  addFile(mission, "lib/value.mjs", 'export const value = "Fixture program";');
  const python = addFile(mission, "example.py", 'print("Python fixture")');
  const html = addFile(mission, "index.html", "<main>OK</main>");
  const unrelated = addMission();
  const other = addFile(unrelated, "other.py", "belongs to a different mission");

  const result = (output, code = 0) => ({ output, code, timedOut: false, truncated: false });
  const unix = "unix:///var/run/docker.sock";
  function fixture(options = {}) {
    const calls = [];
    async function docker(args, input, timeout) {
      calls.push({ args, input, timeout });
      if (args[0] === "context") return result(options.host ?? unix);
      if (args[2] === "image") return options.image || result('"linux" null');
      if (args[2] === "run") return options.run || result("Fixture program\n");
      if (args[2] === "rm") return options.cleanup || result("");
      throw Error("Unexpected Docker invocation.");
    }
    return { calls, docker };
  }
  await t.test("uses local images, selects the runtime, and passes mission files only via stdin", async () => {
    for (const [file, image, runtime] of [[entry, "node:24-alpine", "node"], [python, "python:3.13-alpine", "python"]]) {
      const f = fixture();
      assert.deepEqual(await runCode(mission, file, f.docker), {ok:true, output:"Fixture program"});
      const launch = f.calls.find((c) => c.args[2] === "run");
      for (const arg of ["--pull=never", "--network=none", "--read-only", "--cap-drop=ALL",
          "--security-opt=no-new-privileges", "--user=65534:65534", "--pids-limit=48", "--memory=160m",
          "--cpus=0.5", "--rm", "--tmpfs", "/bin/busybox", "timeout", image, runtime])
        assert.ok(launch.args.includes(arg), "Expected Docker option " + arg);
      assert.deepEqual(launch.args.slice(0,3), ["--host", unix, "run"]);
      assert.ok(!launch.args.some((arg) => ["--mount", "-v", "--volume", "--privileged"].includes(arg)));
      assert.ok(!launch.args.join(" ").includes("Fixture program"));
      const bundle = JSON.parse(launch.input);
      assert.equal(bundle.entry, file === entry ? "program.mjs" : "example.py");
      assert.deepEqual(bundle.files.map((f) => f.path), ["program.mjs","lib/value.mjs","example.py","index.html"]);
      assert.equal(launch.timeout, 20000);
    }
    const win = fixture({host:"npipe:////./pipe/dockerDesktopLinuxEngine"});
    assert.equal((await runCode(mission, entry, win.docker)).ok, true);
  });
  await t.test("validates input and reports unavailable environments before starting code", async () => {
    const f = fixture();
    await assert.rejects(runCode(mission, other, f.docker), /not found/i);
    await assert.rejects(runCode(mission, html, f.docker), /JavaScript.*Python/);
    assert.equal(f.calls.length, 0);
    const remote = fixture({host:"tcp://remote.example.invalid:2376"});
    await assert.rejects(runCode(mission, entry, remote.docker), /local Unix socket/);
    assert.equal(remote.calls.length, 1);
    for (const [state, expected] of [[result("No such image: node:24-alpine", 1), /image node:24-alpine is missing/],
        [result("Cannot connect to the Docker daemon", 1), /engine is unavailable/],
        [result('"linux" {"/data":{}}'), /without declared volumes/]]) {
      const f = fixture({image:state});
      await assert.rejects(runCode(mission, entry, f.docker), expected);
      assert.equal(f.calls.length, 2);
    }
  });
  await t.test("captures nonzero exits and cleans up on timeout or excessive output", async () => {
    const failed = fixture({run:result("Assertion failed.", 1)});
    assert.deepEqual(await runCode(mission, entry, failed.docker), {ok:false,output:"Assertion failed."});
    for (const [state, message] of [[{timedOut:true}, /time or resource limit/], [{truncated:true}, /output limit/]]) {
      const f = fixture({run:{...result("Partial result", null),...state}});
      const outcome = await runCode(mission, entry, f.docker);
      assert.equal(outcome.ok, false);
      assert.match(outcome.output, message);
      const launch = f.calls[2].args;
      assert.deepEqual(f.calls[3].args, ["--host", unix, "rm", "--force", launch[launch.indexOf("--name") + 1]]);
    }
  });
  await t.test("executes a Node sibling-module import and a Python program in real containers",
    {skip:process.env.NEXUS_TEST_DOCKER !== "1" && "Enable NEXUS_TEST_DOCKER with both local runtime images."},
    async () => {
      assert.deepEqual(await runCode(mission, entry), {ok:true,output:"Fixture program"});
      assert.deepEqual(await runCode(mission, python), {ok:true,output:"Python fixture"});
    });
});
