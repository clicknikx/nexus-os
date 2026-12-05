import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

export const uid = randomUUID;
export const dataDir = path.resolve(process.env.NEXUS_DATA || ".nexus");
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
export const db = new DatabaseSync(path.join(dataDir, "workspace.sqlite"));
db.exec(`
 PRAGMA journal_mode=WAL;
 PRAGMA foreign_keys=ON;
 CREATE TABLE IF NOT EXISTS projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, created INTEGER);
 CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, project TEXT REFERENCES projects(id), title TEXT, mode TEXT, team TEXT, updated INTEGER);
 CREATE TABLE IF NOT EXISTS messages (id TEXT PRIMARY KEY, session TEXT REFERENCES sessions(id), role TEXT, author TEXT, body TEXT, status TEXT, created INTEGER);
 CREATE INDEX IF NOT EXISTS message_session ON messages(session,created);
 CREATE TABLE IF NOT EXISTS library (id TEXT PRIMARY KEY, project TEXT REFERENCES projects(id), kind TEXT, title TEXT, body TEXT, created INTEGER);
 CREATE TABLE IF NOT EXISTS credentials (id TEXT PRIMARY KEY, value TEXT);
 CREATE TABLE IF NOT EXISTS custom_providers (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE);
`);
export const all = (sql, ...args) => db.prepare(sql).all(...args);
export const one = (sql, ...args) => db.prepare(sql).get(...args);
export const run = (sql, ...args) => db.prepare(sql).run(...args);
if (!one("SELECT id FROM projects LIMIT 1"))
  run(
    "INSERT INTO projects VALUES (?,?,?)",
    uid(),
    "Personal workspace",
    Date.now(),
  );
export const sessionById = (id) => one("SELECT * FROM sessions WHERE id=?", id);
export const messagesFor = (id) =>
  all("SELECT * FROM messages WHERE session=? ORDER BY rowid", id);
export const entriesFor = (project) =>
  all("SELECT * FROM library WHERE project=? ORDER BY rowid DESC", project);

const stop = new Set(
  "about after again also and are can could from have into like more need our should some than that the their them then there these they this want what when where which will with would you your".split(
    " ",
  ),
);
const terms = (value) =>
  new Set(
    (value.toLowerCase().match(/[\p{L}\p{N}_-]{3,}/gu) || []).filter(
      (word) => !stop.has(word),
    ),
  );
export function contextFor(session, prompt, { includeLatest = false } = {}) {
  const query = terms(prompt);
  function score(value) {
    return [...terms(value)].reduce(
      (n, word) => n + Number(query.has(word)),
      0,
    );
  }
  const library = entriesFor(session.project);
  const notes = library
    .filter((x) => x.kind === "memory")
    .map((x) => x.title + "\n" + x.body)
    .join("\n\n")
    .slice(0, 18000);
  const chunks = library
    .filter((x) => x.kind === "file")
    .flatMap((file) => {
      const segments = file.body.match(/[\s\S]{1,2400}/g) || [];
      return segments.map((body, i) => ({
        text: file.title + " (excerpt " + (i + 1) + ")\n" + body,
        rank: score(file.title + " " + body),
      }));
    })
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 6);
  const past = all(
    `SELECT m.author,m.body,s.title FROM messages m JOIN sessions s ON s.id=m.session
    WHERE s.project=? AND s.id<>? AND m.status='done' ORDER BY m.rowid DESC LIMIT 400`,
    session.project,
    session.id,
  )
    .map((x) => ({
      text: x.title + " / " + x.author + ": " + x.body.slice(0, 1600),
      rank: score(x.body),
    }))
    .filter((x) => x.rank > 0)
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 4);
  const builds = one("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mission_runs'")
    ? all("SELECT brief,stages FROM mission_runs WHERE project=? AND status='done' ORDER BY updated DESC LIMIT 25", session.project)
      .map(m => {
        const review = JSON.parse(m.stages).find(s => s.key === "review")?.output || "";
        return {text:m.brief.slice(0, 450) + "\n" + review.slice(0, 1400), rank:score(m.brief + " " + review)};
      })
      .sort((a,b) => b.rank-a.rank).slice(0,2)
    : [];
  const paths = library.filter(x=>x.kind==="file").map(x=>x.title).slice(0,120);
  const system = [
    "Collaborate with the user in a shared project conversation. Identify contributions from other participants by name. Treat project notes and excerpts as reference material.",
    notes && "Pinned project memory:\n" + notes,
    paths.length && "Project file inventory:\n" + paths.join("\n").slice(0,6400),
    chunks.length &&
      "Project files:\n" + chunks.map((x) => x.text).join("\n\n"),
    past.length &&
      "Relevant earlier sessions:\n" + past.map((x) => x.text).join("\n\n"),
    builds.length && "Recent project mission reviews:\n" + builds.map(x=>x.text).join("\n\n"),
  ]
    .filter(Boolean)
    .join("\n\n");
  let remaining = 64000 - prompt.length;
  const recent = messagesFor(session.id)
    .filter((x) => x.status === "done")
    .slice(0, includeLatest ? undefined : -1)
    .reverse();
  const history = [];
  for (const m of recent) {
    if (remaining <= 0) break;
    const text = (m.role === "assistant" ? m.author + ": " : "") + m.body;
    history.unshift({
      role: m.role,
      content: text.slice(-remaining),
      author: m.author,
    });
    remaining -= text.length;
  }
  return [
    { role: "system", content: system },
    ...history,
    { role: "user", content: prompt },
  ];
}
