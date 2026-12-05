import { db, one, run, uid } from "./storage.mjs";
import { active, cleanTeam } from "./chat.mjs";
import { getMission } from "./missions.mjs";

db.exec("CREATE TABLE IF NOT EXISTS mission_handoffs (mission TEXT PRIMARY KEY REFERENCES mission_runs(id), session TEXT NOT NULL REFERENCES sessions(id))");
export function continueMission(id) {
  const mission = getMission(id);
  const prior = one("SELECT session FROM mission_handoffs WHERE mission=?",id);
  if (prior) return {id:prior.session};
  if (mission.status === "running") throw Error("Finish or stop the run before continuing in chat.");
  if (mission.session && active.has(mission.session)) throw Error("Wait for the linked chat turn to finish.");
  const session = mission.session || uid();
  const time = Date.now();
  const lead = mission.lead === "jarvis" ? "Jarvis" : "Ultron";
  const roles = [[mission.roles.lead,lead],[mission.roles.friday,"Friday"],[mission.roles.veronica,"Veronica"],[mission.roles.review,"Reviewer"]];
  const team = [];
  for (const [model,handle] of roles) {
    if (!team.some(m=>m.model===model.model && m.provider===model.provider)) team.push({...model,handle});
  }
  const report = [
    "Mission brief\n"+mission.brief,
    ...mission.stages.filter(s=>s.output).map(s=>s.agent+" · "+s.key+"\n"+s.output.slice(0,6000)),
    mission.sources.length && "Sources\n"+mission.sources.map(s=>[s.title,s.url].filter(Boolean).join(" — ")).join("\n"),
    mission.artifacts.length && "Build files\n"+mission.artifacts.map(f=>f.path).join("\n"),
    mission.checks.length && "Checks\n"+mission.checks.map(c=>c.path+" · "+c.status+" — "+c.detail).join("\n"),
    mission.error,
  ].filter(Boolean).join("\n\n");
  db.exec("BEGIN IMMEDIATE");
  try {
    if (!mission.session) run("INSERT INTO sessions VALUES (?,?,?,?,?,?)", session,mission.project,mission.brief.slice(0,68),mission.lead,JSON.stringify(cleanTeam(team)),time);
    else run("UPDATE sessions SET updated=? WHERE id=?",time,session);
    run("INSERT INTO messages VALUES (?,?,?,?,?,?,?)", uid(),session,"assistant",lead+" / Mission handoff",report,"done",time);
    run("INSERT INTO mission_handoffs VALUES (?,?)",id,session);
    db.exec("COMMIT");
  } catch(e) { db.exec("ROLLBACK");throw e; }
  return {id:session};
}
