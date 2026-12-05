import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { all } from "./storage.mjs";
import { projectPath } from "./builds.mjs";
import { missionArtifact } from "./missions.mjs";

// These fixed bootstraps receive the bundle over stdin inside the container.
// No generated filename or source text becomes a host command or Docker option.
const nodeBootstrap = `
  const fs = require("node:fs"), path = require("node:path"), cp = require("node:child_process");
  const {files, entry} = JSON.parse(fs.readFileSync(0, "utf8"));
  fs.mkdirSync("/tmp/project");
  process.chdir("/tmp/project");
  for (const file of files) {
    fs.mkdirSync(path.dirname(file.path), {recursive:true});
    fs.writeFileSync(file.path, file.content);
  }
  const result = cp.spawnSync(process.execPath, ["--", path.resolve(entry)], {stdio:"inherit"});
  process.exit(result.status ?? 1);
`;
const pythonBootstrap = `
import json, os, sys
from pathlib import Path
bundle = json.load(sys.stdin)
Path("/tmp/project").mkdir()
os.chdir("/tmp/project")
for file in bundle["files"]:
    target = Path(file["path"])
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(file["content"], encoding="utf-8")
os.execv(sys.executable, [sys.executable, "-B", str(Path(bundle["entry"]).resolve())])
`;
const runtimes = {
  node: { image: "node:24-alpine", args: ["node", "-e", nodeBootstrap] },
  python: { image: "python:3.13-alpine", args: ["python", "-B", "-c", pythonBootstrap] },
};
const outputLimit = 32768;
let running = 0;

function callDocker(args, input = "", timeout = 6000) {
  return new Promise((resolve, reject) => {
    const env = { ...process.env };
    if (args[0] === "--host") {
      delete env.DOCKER_CONTEXT;
      delete env.DOCKER_HOST;
      delete env.DOCKER_TLS_VERIFY;
      delete env.DOCKER_CERT_PATH;
    }
    const child = spawn("docker", args, { env, windowsHide: true, stdio: ["pipe","pipe","pipe"] });
    const chunks = [];
    let size = 0, timedOut = false, truncated = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill("SIGKILL");
    }, timeout);
    function capture(chunk) {
      if (size >= outputLimit) return;
      const take = Math.min(chunk.length, outputLimit - size);
      chunks.push(chunk.subarray(0, take));
      size += take;
      if (size === outputLimit) {
        truncated = true;
        child.kill("SIGKILL");
      }
    }
    child.stdout.on("data", capture);
    child.stderr.on("data", capture);
    child.once("error", (err) => {
      clearTimeout(timer);
      reject(Error(err.code === "ENOENT" ? "Docker CLI is unavailable. Install Docker to run project code." : "Could not launch the Docker CLI."));
    });
    child.once("close", (code) => {
      clearTimeout(timer);
      resolve({ code, output: Buffer.concat(chunks).toString("utf8"), timedOut, truncated });
    });
    child.stdin.on("error", () => {}); // A failing CLI can exit before reading stdin.
    child.stdin.end(input);
  });
}

async function localHost(docker) {
  const result = await docker(["context", "inspect", "--format", '{{(index .Endpoints "docker").Host}}']);
  if (result.code !== 0) throw Error("Docker's local context is unavailable. Start your local Docker engine.");
  const host = result.output.trim();
  if (!/^unix:\/\/\/[^\r\n]+$/.test(host) && !/^npipe:\/\/\/\/\.\/pipe\/[\w.-]+$/i.test(host))
    throw Error("Select a Docker context that uses a local Unix socket or Windows named pipe.");
  return host;
}

async function requireImage(docker, prefix, image) {
  const check = await docker([...prefix, "image", "inspect", "--format", "{{json .Os}} {{json .Config.Volumes}}", image]);
  if (check.code !== 0) {
    if (/no such (image|object)|not found:.*image/i.test(check.output))
      throw Error("Local Docker image " + image + " is missing. Install that image to run this file.");
    throw Error("The local Docker engine is unavailable. Start the Linux container engine and try again.");
  }
  if (!/^"linux" (null|\{\})$/.test(check.output.trim()))
    throw Error("Use the Linux image " + image + " without declared volumes.");
}

export async function runCode(missionId, fileId, docker = callDocker) {
  const file = missionArtifact(missionId, fileId);
  return runProjectEntry(missionId, file.path, docker);
}

export async function runProjectEntry(missionId, entry, docker = callDocker) {
  const extension = path.posix.extname(projectPath(entry)).toLowerCase();
  const runtime = extension === ".py" ? runtimes.python :
    [".js", ".mjs", ".cjs"].includes(extension) ? runtimes.node : null;
  if (!runtime) throw Error("Choose a JavaScript (.js, .mjs, .cjs) or Python (.py) entry file.");
  if (running >= 2) throw Error("Two project runs are already active. Try again when one finishes.");
  const files = all("SELECT path,content FROM mission_files WHERE mission=? ORDER BY rowid", missionId);
  files.push(...all(`SELECT path,content FROM mission_inputs i WHERE mission=? AND NOT EXISTS
    (SELECT 1 FROM mission_files f WHERE f.mission=i.mission AND f.path=i.path) ORDER BY i.path`, missionId));
  for (const item of files) projectPath(item.path);
  if (!files.some(f => f.path === entry)) throw Error("Check entry not found in this mission.");
  const bundle = JSON.stringify({ entry, files });
  if (Buffer.byteLength(bundle) > 2000000) throw Error("Project bundle exceeds the 2 MB execution limit.");
  running++;
  try {
    const prefix = ["--host", await localHost(docker)];
    await requireImage(docker, prefix, runtime.image);
    const name = "nexus-run-" + randomUUID();
    const args = [
      ...prefix, "run", "--rm", "--pull=never", "--name", name,
      "--network=none", "--read-only", "--cap-drop=ALL", "--security-opt=no-new-privileges",
      "--user=65534:65534", "--pids-limit=48", "--memory=160m", "--memory-swap=160m",
      "--cpus=0.5", "--ulimit", "cpu=8:9", "--ulimit", "nofile=128:128",
      "--ulimit", "core=0:0", "--ulimit", "fsize=4194304:4194304",
      "--tmpfs", "/tmp:rw,noexec,nosuid,nodev,size=24m,mode=1777",
      "--shm-size=4m", "--log-driver=none", "--workdir=/tmp", "--env", "HOME=/tmp",
      "--interactive", "--init", "--entrypoint", "/bin/busybox", runtime.image,
      "timeout", "-s", "KILL", "12", ...runtime.args,
    ];
    let result;
    try {
      result = await docker(args, bundle, 20000);
    } finally {
      // --rm handles normal exits. Force removal after interruptions to cover a detached CLI.
      if (!result || result.timedOut || result.truncated || result.code === null || result.code === 125) {
        const cleanup = await docker([...prefix, "rm", "--force", name]);
        if (cleanup.code !== 0 && !/no such container/i.test(cleanup.output))
          throw Error("Docker could not confirm cleanup of " + name + ". Check the local engine.");
      }
    }
    const output = result.output.trimEnd();
    if (result.timedOut || result.code === 137)
      return { ok: false, output: [output, "Run stopped after its time or resource limit."].filter(Boolean).join("\n") };
    if (result.truncated)
      return { ok: false, output: output + "\nRun stopped at the 32 KB output limit." };
    return { ok: result.code === 0, output: output || "Process exited with code " + result.code + "." };
  } finally {
    running--;
  }
}
