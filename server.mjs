import http from "node:http";
import path from "node:path";
import { readFile } from "node:fs/promises";
import {
  all,
  one,
  run,
  uid,
  messagesFor,
  sessionById,
} from "./lib/storage.mjs";
import {
  connections,
  refresh,
  saveKey,
  addProvider,
} from "./lib/providers.mjs";
import { active, cleanTeam, startTurn, modes } from "./lib/chat.mjs";
import { startMission, getMission, missionsFor, stopMission, missionArtifact, workspaceFile, recoverInterruptedMissions } from "./lib/missions.mjs";
import { readSource, searchSources } from "./lib/research.mjs";
import { saveProjectFiles, previewType, zipFiles } from "./lib/builds.mjs";
import { desktopStatus, startDesktop, startVision, unloadVision, captureDesktop, locateDesktop, clickDesktop } from "./lib/desktop.mjs";
import { handleVoiceRequest } from "./lib/voice.mjs";
import { runCode } from "./lib/runner.mjs";
import { continueMission } from "./lib/handoff.mjs";
import { createRemote } from "./lib/remote.mjs";
const remote=createRemote();

const port = Number(process.env.PORT || 4317);
const publicRoot = path.resolve("public");
const types = {
  ".html": "text/html",
  ".js": "text/javascript",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
};
const str = (v, max, label) => {
  if (typeof v !== "string" || !v.trim() || v.length > max)
    throw Error("Enter a valid " + label + " (up to " + max + " characters).");
  return v.trim();
};
function project(id) {
  if (!one("SELECT id FROM projects WHERE id=?", id))
    throw Error("Project not found.");
  return id;
}
async function body(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1200000) throw Error("File or request is too large.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString() || "{}");
}
const server = http.createServer(async (req, res) => {
  const json = (v, code = 200) => {
    res.writeHead(code, {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
    });
    res.end(JSON.stringify(v));
  };
  const host = req.headers.host,
    origin = req.headers.origin;
  if (
    !["127.0.0.1:" + port, "localhost:" + port].includes(host) ||
    (origin && origin !== "http://" + host &&
      !(origin === "null" && req.method === "GET" && req.url.startsWith("/preview/")))
  ) {
    json({ error: "Local workspace requests only." }, 403);
    return;
  }
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' blob:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  );
  try {
    const url = new URL(req.url, "http://" + host),
      route = url.pathname;
    if (route.startsWith("/preview/") && req.method === "GET") {
      const [, , id, ...parts] = route.split("/");
      const file = workspaceFile(id, parts.map(decodeURIComponent).join("/"));
      if (!file) return json({error:"Build file not found."},404);
      const scope = "http://" + host + "/preview/" + encodeURIComponent(id) + "/";
      res.writeHead(200, {
        "Content-Type": previewType(file.path) + "; charset=utf-8",
        "Content-Security-Policy": "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' " + scope + "; style-src 'unsafe-inline' " + scope + "; img-src data: " + scope + "; font-src data: " + scope + "; connect-src 'none'; object-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'",
        "Access-Control-Allow-Origin":"null", "Cache-Control":"no-store",
      });
      res.end(file.content);
      return;
    }
    if (!route.startsWith("/api/")) {
      const file = route === "/" ? "index.html" : route.slice(1);
      if (
        req.method !== "GET" ||
        ![
          "index.html",
          "app.js",
          "deck.css",
          "pairing.js",
          "jarvis-chamber.webp",
          "ultron-chamber.webp",
          "missions.js",
          "missions.css",
          "tools.js",
          "tools.css",
          "build.js",
          "voice.js",
          "voice.css",
          "participants.js",
          "team-cores.webp",
          "core.js",
          "icons.js",
          "style.css",
          "mark.svg",
        ].includes(file)
      ) {
        json({ error: "Not found." }, 404);
        return;
      }
      res.setHeader(
        "Content-Type",
        types[path.extname(file)] + "; charset=utf-8",
      );
      res.end(await readFile(path.join(publicRoot, file)));
      return;
    }
    if (route.startsWith("/api/voice/")) {
      await handleVoiceRequest(req,res,route);
      return;
    }
    if (req.method === "GET") {
      if(route==="/api/remote/view")return json(remote.view());
      if(route==="/api/remote/status")return json(remote.status());
      if (route === "/api/missions") return json({missions:missionsFor(project(url.searchParams.get("project")))});
      if (route === "/api/mission") return json(getMission(url.searchParams.get("id")));
      if (route === "/api/desktop") return json(await desktopStatus());
      if (route === "/api/artifact") {
        const file = missionArtifact(url.searchParams.get("mission"),url.searchParams.get("id"));
        res.writeHead(200, {"Content-Type":"application/octet-stream","Cache-Control":"no-store",
          "Content-Disposition":"attachment; filename*=UTF-8''" + encodeURIComponent(path.basename(file.path))});
        res.end(file.content);
        return;
      }
      if (route === "/api/build.zip") {
        const m = getMission(url.searchParams.get("id"));
        if (!m.artifacts.length) throw Error("This mission has no files yet.");
        const data = zipFiles(m.artifacts.map(f=>missionArtifact(m.id,f.id)));
        res.writeHead(200, {"Content-Type":"application/zip","Content-Disposition":'attachment; filename="nexus-build-' + m.id + '.zip"', "Cache-Control":"no-store"});
        res.end(data);
        return;
      }
      if (route === "/api/state") {
        json({
          projects: all("SELECT * FROM projects ORDER BY created"),
          sessions: all("SELECT * FROM sessions ORDER BY updated DESC").map(
            (s) => ({ ...s, team: cleanTeam(JSON.parse(s.team)) }),
          ),
          library: all(
            "SELECT id,project,kind,title,length(body) AS size,created FROM library ORDER BY rowid DESC",
          ),
          connections: connections(),
          buildEngines: ["direct", "deepseek-harness"],
          active: [...active.keys()],
        });
        return;
      }
      if (route === "/api/messages") {
        const id = url.searchParams.get("id");
        json({ messages: messagesFor(id), active: active.has(id) });
        return;
      }
      if (route === "/api/entry") {
        const item = one(
          "SELECT * FROM library WHERE id=?",
          url.searchParams.get("id"),
        );
        if (!item) throw Error("Entry not found.");
        json(item);
        return;
      }
      json({ error: "Not found." }, 404);
      return;
    }
    if (
      req.method !== "POST" ||
      !req.headers["content-type"]?.startsWith("application/json") ||
      req.headers["x-nexus-client"] !== "workspace"
    ) {
      json({ error: "Invalid workspace request." }, 403);
      return;
    }
    const b = await body(req);
    switch (route) {
      case "/api/remote/start": return json(await remote.start(b));
      case "/api/remote/stop": return json(await remote.stop());
      case "/api/remote/rotate": return json(remote.rotate());
      case "/api/remote/mode": return json(remote.setMode(b.mode));
      case "/api/mission": return json(startMission(b),202);
      case "/api/mission/stop": return json(stopMission(b.id));
      case "/api/mission/chat": return json(continueMission(b.id));
      case "/api/research/read": return json(await readSource(str(b.url,2048,"page URL")));
      case "/api/research/search": return json(await searchSources(str(b.query,240,"search")));
      case "/api/project/files": return json(saveProjectFiles(project(b.project),b.files));
      case "/api/build/save": {
        const m = getMission(b.id);
        return json(saveProjectFiles(m.project,m.artifacts.map(f=>missionArtifact(m.id,f.id))));
      }
      case "/api/build/run": return json(await runCode(b.id,b.file));
      case "/api/desktop/start": return json(await startDesktop());
      case "/api/desktop/vision": return json(b.unload === true ? await unloadVision() : await startVision());
      case "/api/desktop/capture": return json(await captureDesktop());
      case "/api/desktop/locate": return json(await locateDesktop(b.token,b.target));
      case "/api/desktop/click": return json(await clickDesktop(b));
      case "/api/project": {
        const id = uid();
        run(
          "INSERT INTO projects VALUES (?,?,?)",
          id,
          str(b.name, 80, "project name"),
          Date.now(),
        );
        json({ id });
        break;
      }
      case "/api/session": {
        if (!modes.includes(b.mode)) throw Error("Choose a valid mode.");
        const team = JSON.stringify(cleanTeam(b.team || []));
        if (b.id) {
          if (!sessionById(b.id) || active.has(b.id))
            throw Error("Session is unavailable for editing.");
          run(
            "UPDATE sessions SET mode=?,team=? WHERE id=?",
            b.mode,
            team,
            b.id,
          );
          json({ id: b.id });
        } else {
          const id = uid();
          run(
            "INSERT INTO sessions VALUES (?,?,?,?,?,?)",
            id,
            project(b.project),
            "Untitled session",
            b.mode,
            team,
            Date.now(),
          );
          json({ id });
        }
        break;
      }
      case "/api/turn":
        startTurn(b.id, str(b.text, 32000, "message"),b.voiceLanguage);
        json({ ok: true }, 202);
        break;
      case "/api/stop":
        active.get(b.id)?.abort();
        json({ ok: true });
        break;
      case "/api/library": {
        if (!["memory", "file"].includes(b.kind))
          throw Error("Unknown entry type.");
        const id = b.id || uid(),
          p = project(b.project),
          title = str(b.title, 160, "title"),
          content = str(b.body, b.kind === "file" ? 200000 : 6000, "entry");
        if (b.id) {
          const result = run(
            "UPDATE library SET title=?,body=? WHERE id=? AND project=? AND kind=?",
            title,
            content,
            id,
            p,
            b.kind,
          );
          if (!result.changes) throw Error("Entry not found.");
        } else
          run(
            "INSERT INTO library VALUES (?,?,?,?,?,?)",
            id,
            p,
            b.kind,
            title,
            content,
            Date.now(),
          );
        json({ id });
        break;
      }
      case "/api/remove-entry":
        run(
          "DELETE FROM library WHERE id=? AND project=?",
          b.id,
          project(b.project),
        );
        json({ ok: true });
        break;
      case "/api/key":
        await saveKey(
          b.provider,
          typeof b.key === "string" ? b.key.trim() : "",
        );
        json({ ok: true });
        break;
      case "/api/refresh":
        json({ models: await refresh(b.provider) });
        break;
      case "/api/provider":
        json({ id: addProvider(b.name, b.url) });
        break;
      default:
        json({ error: "Not found." }, 404);
    }
  } catch (e) {
    json({ error: e.message || "Workspace request failed." }, 400);
  }
});
server.listen(port, "127.0.0.1", () => {
  recoverInterruptedMissions();
  run("UPDATE messages SET status='interrupted' WHERE status='running'");
  console.log("Nexus AI OS is ready at http://127.0.0.1:" + port);
});
for (const event of ["SIGINT", "SIGTERM"])
  process.on(event, () => process.exit(0));
