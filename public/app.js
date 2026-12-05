import { icon } from "./icons.js";
import { drawCore } from "./core.js";
import { openPairing } from "./pairing.js";
import { missionPage, mountMissions } from "./missions.js";
import { toolsPage, mountTools } from "./tools.js";
import { mountVoice, updateVoice, unmountVoice } from "./voice.js";
import { withHandles, audienceFor } from "./participants.js";
const $ = (s) => document.querySelector(s);
const escape = (v) =>
  String(v ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const modes = {
  jarvis: {
    name: "Jarvis",
    label: "Jarvis mode",
    icon: "jarvis",
    color: "#f5cd83",
    rgb: "245,205,131",
    desc: "Bring your models into one conversation. Exchange ideas, compare perspectives, and build together.",
    short: "Collaborative intelligence",
  },
  ultron: {
    name: "Ultron",
    label: "Ultron mode",
    icon: "ultron",
    color: "#ff7666",
    rgb: "255,118,102",
    desc: "Explore an idea with your choice of open models from Venice, Lutheos, and other connections.",
    short: "Open-model exploration",
  },
  "ultron-jarvis": {
    name: "Ultron → Jarvis",
    label: "Ultron → Jarvis",
    icon: "route",
    color: "#bd9afa",
    rgb: "189,154,250",
    desc: "Let an Ultron planner shape the idea and assign focused work to your Jarvis team.",
    short: "Ultron plans, Jarvis executes",
  },
  "jarvis-ultron": {
    name: "Jarvis → Ultron",
    label: "Jarvis → Ultron",
    icon: "reverse",
    color: "#ecb977",
    rgb: "236,185,119",
    desc: "Plan with Jarvis, then send assignments to the Ultron models you choose.",
    short: "Jarvis plans, Ultron executes",
  },
};
const labels = {
  dashboard: "Command center",
  missions: "Agent OS",
  tools: "Workbench",
  sessions: "Sessions",
  memory: "Memory vault",
  connections: "Connections",
  chat: "Session",
};
const navIcons = {
  dashboard: "grid",
  missions: "route",
  tools: "terminal",
  sessions: "chat",
  memory: "memory",
  connections: "link",
};
const descs = {
  dashboard: "Your models, sessions, and project memory in one workspace.",
  sessions: "Continue a conversation or bring a new team together.",
  memory: "Project notes and files your models can recall across sessions.",
  connections: "Connect your accounts and discover their available models.",
};
const accents = {
  anthropic: "#e7ae78",
  local: "#79c7ff",
  openrouter: "#baa4ef",
  deepseek: "#8bc9ff",
  venice: "#edb787",
  lutheos: "#85dbc6",
};
let state,
  page = "dashboard",
  projectId = localStorage.getItem("nexus-project"),
  sessionId,
  selected = localStorage.getItem("nexus-mode") || "jarvis",
  msgs = [],
  busy = false,
  lastDigest = "",
  cleanCore,
  cleanMissions,
  timer,
  toastTimer,
  fetchSeq = 0;
if (!modes[selected]) selected = "jarvis";
const motionMedia=matchMedia("(prefers-reduced-motion: reduce)");
function syncMotion(){
  const pref=localStorage.getItem("nexus-motion");
  document.documentElement.dataset.motion=pref==="on"||pref==="off"?pref:(motionMedia.matches?"off":"on");
}
syncMotion();
motionMedia.addEventListener("change",syncMotion);
const api = async (route, data) => {
  const r = await fetch(
    "/api/" + route,
    data
      ? {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Nexus-Client": "workspace",
          },
          body: JSON.stringify(data),
        }
      : {},
  );
  const j = await r.json();
  if (!r.ok) throw Error(j.error || "Request failed.");
  return j;
};
const reload = async () => {
  state = await api("state");
  if (!state.projects.some((p) => p.id === projectId))
    projectId = state.projects[0].id;
};
const project = () => state.projects.find((p) => p.id === projectId);
const sessions = () => state.sessions.filter((s) => s.project === projectId);
const library = () => state.library.filter((e) => e.project === projectId);
const session = () => state.sessions.find((s) => s.id === sessionId);
const style = (m) => "--accent:" + m.color + ";--rgb:" + m.rgb;
const tm = (n) =>
  new Date(n).toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
const btn = (act, content, cl = "subtle", extra = "") =>
  '<button type="button" class="' +
  cl +
  '" data-act="' +
  act +
  '" ' +
  extra +
  ">" +
  content +
  "</button>";
const action = (act, ic, text, cl = "subtle", extra = "") =>
  btn(act, icon(ic, 16) + "<span>" + text + "</span>", cl, extra);
const dot = '<i class="dot"></i>';
function notify(text) {
  $("#toast").textContent = text;
  $("#toast").classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("#toast").classList.remove("show"), 4500);
}
function goto(dest, id) {
  const hash = dest === "chat" ? "chat/" + id : dest;
  if (location.hash === "#" + hash) route();
  else location.hash = hash;
}
function sidebar() {
  const nav = (id) =>
    btn(
      "nav",
      icon(navIcons[id], 18) +
        "<span>" +
        labels[id] +
        "</span>" +
        (id === "sessions" ? "<small>" + sessions().length + "</small>" : ""),
      "nav " +
        (page === id || (id === "sessions" && page === "chat") ? "active" : ""),
      'data-page="' + id + '"',
    );
  $("#side").innerHTML =
    '<div class="brand"><img src="/mark.svg" alt=""><div>NEXUS <em>OS</em><small>INTELLIGENCE WORKSPACE</small></div>' +
    btn(
      "menu",
      icon("close"),
      "mobile close-menu",
      'aria-label="Close navigation"',
    ) +
    '</div><div class="sidebody"><div class="navlabel">Workspace</div>' +
    nav("dashboard") +
    nav("missions") +
    nav("sessions") +
    nav("tools") +
    nav("memory") +
    '<div class="navlabel later">System</div>' +
    nav("connections") +
    action("phone","phone","Phone remote","nav") +
    '</div><div class="sidefoot"><div class="navlabel">Current project</div>' +
    btn(
      "projects",
      '<b class="project-icon">' +
        icon("folder") +
        "</b><span>" +
        escape(project().name) +
        "</span>" +
        icon("down", 14),
      "project-switch",
    ) +
    '<div class="operator"><div class="avatar">' +
    icon("user", 17) +
    '</div><div><strong>Operator</strong><small>Local profile</small></div><i class="dot"></i></div></div>';
  $("#top").innerHTML =
    '<div class="crumb">' +
    btn("menu", icon("menu"), "mobile", 'aria-label="Open navigation"') +
    icon("grid", 15) +
    "<span>Workspace</span><b>/</b><strong>" +
    labels[page] +
    '</strong></div><div class="topmeta">' + action("phone","phone","Pair phone","deck-phone") + '<span class="status">' +
    dot +
    'Workspace online</span><i></i><time id="time"></time></div>';
  clock();
}
function clock() {
  if ($("#time"))
    $("#time").textContent =
      new Date().toLocaleTimeString("en-GB", { hour12: false }) + " LOCAL";
}
setInterval(clock, 1000);
function heading(title, sub, control = "") {
  return (
    '<div class="heading"><div><h1>' +
    escape(title) +
    "</h1><p>" +
    escape(sub) +
    "</p></div>" +
    control +
    "</div>"
  );
}
function section(title, link = "") {
  return '<div class="section-title"><h2>' + title + "</h2>" + link + "</div>";
}
const browse = (label, p) =>
  btn("nav", label + " " + icon("arrow", 14), "text", 'data-page="' + p + '"');
function status(p) {
  return p.error
    ? "Check connection"
    : p.checked
      ? p.models.length
        ? p.models.length + " models"
        : "Awaiting account"
      : p.configured || p.endpoint
        ? "Ready to check"
        : "Not connected";
}
function sessionRows(rows) {
  return rows
    .map((s) => {
      const m = modes[s.mode];
      return btn(
        "open-session",
        '<b class="square" style="' +
          style(m) +
          '">' +
          icon(m.icon, 19) +
          "</b><span><strong>" +
          escape(s.title) +
          "</strong><small>" +
          m.name +
          " · " +
          tm(s.updated) +
          "</small></span>" +
          icon("chevron", 14),
        "list-row",
        'data-id="' + s.id + '"',
      );
    })
    .join("");
}
function dashboard() {
  const m = modes[selected],
    rows = sessions(),
    entries = library();
  return (
    heading(
      "Command center",
      project().name,
      btn("motion",icon("motion",17)+'<span>Motion '+(document.documentElement.dataset.motion==="on"?"on":"off")+'</span>',"deck-motion",'aria-pressed="'+(document.documentElement.dataset.motion==="on")+'"'),
    ) +
    '<section class="hero" style="' +
    style(m) +
    '" data-protocol="' + selected + '"><div class="cross tl"></div><div class="cross br"></div><canvas id="core" role="img" aria-label="Animated operator portrait for ' +
    m.name +
    '"></canvas><div class="chamber-matte" aria-hidden="true"></div><div class="chamber-light" aria-hidden="true"></div><div class="beam-track" aria-hidden="true"><i></i><i></i><i></i></div><div class="hero-content"><div class="kicker"><i class="live-led"></i> Active operator</div><h2>' +
    (selected.includes("-") ? m.name : selected==="jarvis"?"JARVIS":"ULTRON") +
    "</h2><p>" +
    m.desc +
    "</p>" +
    '<div class="hero-actions">' +
    action("nav", "route", "Open Agent OS", "launch", 'data-page="missions"') +
    action("new", "chat", "Start chat", "hero-mission") +
    '</div></div>'+btn("stage",icon("expand",16),"stage-open",'aria-label="Expand operator scene" title="Expand operator scene"')+'<div class="deck-strip"><span><b>'+rows.length+'</b> sessions</span><span><b>'+entries.length+'</b> memory entries</span><i class="strip-signal" aria-hidden="true"></i></div></section>' +
    section("Operating modes") +
    '<div class="mode-grid">' +
    Object.entries(modes)
      .map(([id, x]) =>
        btn(
          "mode",
          '<div class="mode-symbol glyph-'+id+'"><i></i><i></i><i></i><b>'+icon(x.icon, 20)+'</b>' +
            '</div><i class="radio"></i><strong>' +
            x.name +
            "</strong><small>" +
            x.short +
            "</small>",
          "mode-card " + (selected === id ? "chosen" : ""),
          'data-id="' +
            id +
            '" aria-pressed="' +
            (selected === id) +
            '" style="' +
            style(x) +
            '"',
        ),
      )
      .join("") +
    "</div>" +
    '<div class="split"><section class="panel">' +
    section("Provider network", browse("Manage", "connections")) +
    '<div class="provider-grid">' +
    state.connections
      .map((p) =>
        btn(
          "provider",
          '<b class="provider-icon" style="color:' +
            accents[p.id] +
            '">' +
            icon(p.id, 20) +
            "</b><span><strong>" +
            p.name +
            "</strong><small>" +
            escape(status(p)) +
            "</small></span>",
          "mini-provider",
          'data-id="' + p.id + '"',
        ),
      )
      .join("") +
    '</div></section><section class="panel">' +
    section("Recent sessions", browse("View all", "sessions")) +
    (rows.length
      ? sessionRows(rows.slice(0, 2))
      : '<div class="empty-mini">' +
        icon("chat", 25) +
        "<div><strong>No sessions yet</strong><small>Launch a session to start your first conversation.</small></div></div>") +
    "</section></div>" +
    '<footer class="dashfoot"><span>' +
    icon("chip", 13) +
    " NEXUS OS / LOCAL RUNTIME</span><span>" +
    entries.length +
    " MEMORY ENTRIES</span></footer>"
  );
}
function empty(ic, title, sub, control) {
  return (
    '<div class="empty"><b>' +
    icon(ic, 30) +
    "</b><h2>" +
    title +
    "</h2><p>" +
    sub +
    "</p>" +
    control +
    "</div>"
  );
}
function sessionsPage() {
  return (
    heading(
      "Sessions",
      descs.sessions,
      action("new", "plus", "New session", "primary"),
    ) +
    (sessions().length
      ? '<div class="panel">' + sessionRows(sessions()) + "</div>"
      : empty(
          "chat",
          "Start a project conversation",
          "Choose a mode and invite the models you want to work with.",
          action("new", "plus", "New session", "primary"),
        ))
  );
}
function memoryPage() {
  const list = library();
  return (
    heading(
      "Memory vault",
      descs.memory,
      '<div class="actions">' +
        action("file", "paper", "Add file") +
        action("note", "plus", "Add memory", "primary") +
        "</div>",
    ) +
    (list.length
      ? '<div class="panel">' +
        list
          .map((e) =>
            btn(
              "entry",
              '<b class="square">' +
                icon(e.kind === "file" ? "paper" : "pin") +
                "</b><span><strong>" +
                escape(e.title) +
                "</strong><small>" +
                (e.kind === "file" ? "Project file" : "Pinned memory") +
                " · " +
                e.size.toLocaleString() +
                " characters</small></span>" +
                icon("chevron", 16),
              "list-row",
              'data-id="' + e.id + '"',
            ),
          )
          .join("") +
        "</div>"
      : empty(
          "memory",
          "Give this project a memory",
          "Pin decisions, goals, or working preferences. Add text files to make their contents available to the team.",
          action("note", "plus", "Add memory", "primary"),
        ))
  );
}
const providerDesc = {
  anthropic:
    "Discover and use Claude models available to your organization with an official Anthropic API key.",
  local:
    "Connect a local Ollama, LM Studio, vLLM, or any OpenAI-compatible model server.",
  openrouter: "Choose models from the OpenRouter catalog with one API key.",
  deepseek: "Use your DeepSeek API key for chat and coding missions.",
  venice: "Connect your Venice account and select its available text models.",
  lutheos: "Use your Lutheos key to access its hosted open models.",
};
function connectionsPage() {
  return (
    heading(
      "Connections",
      descs.connections,
      action("add-provider", "plus", "Add connection", "primary"),
    ) +
    '<div class="connection-grid">' +
    state.connections
      .map(
        (p) =>
          '<section class="panel connection"><div class="connection-title"><b class="provider-icon" style="color:' +
          accents[p.id] +
          '">' +
          icon(p.id, 24) +
          '</b><span class="pill">' +
          escape(status(p)) +
          "</span></div><h2>" +
          p.name +
          "</h2><p>" +
          (providerDesc[p.id] || escape(p.endpoint)) +
          "</p>" +
          action(
            "provider",
            "settings",
            "Configure",
            "subtle",
            'data-id="' + p.id + '"',
          ) +
          "</section>",
      )
      .join("") +
    "</div>"
  );
}
function format(text) {
  return text
    .split(/(\x60\x60\x60[\s\S]*?(?:\x60\x60\x60|$))/)
    .map((s) =>
      s.startsWith("\x60\x60\x60")
        ? "<pre><code>" +
          escape(
            s
              .replace(/^\x60\x60\x60[^\n]*\n?/, "")
              .replace(/\x60\x60\x60$/, ""),
          ) +
          "</code></pre>"
        : escape(s)
            .replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>")
            .replace(/\x60([^\x60\n]+)\x60/g, "<code>$1</code>")
            .replace(/^#{1,4} (.+)$/gm, "<strong>$1</strong>")
            .replace(/\n/g, "<br>"),
    )
    .join("");
}
function messageHTML(m) {
  const controls =
    m.role === "assistant" && m.status === "done"
      ? '<div class="reply-actions">' +
        action(
          "pin",
          "pin",
          "Pin to memory",
          "text pin",
          'data-id="' + m.id + '"',
        ) +
        action(
          "save-reply",
          "paper",
          "Save as project file",
          "text pin",
          'data-id="' + m.id + '"',
        ) +
        "</div>"
      : "";
  return (
    '<article class="message ' +
    m.role +
    '"><b class="msg-icon">' +
    icon(m.role === "user" ? "user" : "chip", 16) +
    "</b><div><header><strong>" +
    escape(m.author) +
    "</strong><small>" +
    tm(m.created) +
    '</small></header><div class="body">' +
    format(m.body) +
    "</div>" +
    (m.status !== "done"
      ? '<small class="msgstatus">' +
        escape(
          {
            running: "Responding…",
            error: "Turn issue",
            interrupted: "Interrupted on restart",
          }[m.status],
        ) +
        "</small>"
      : "") +
    controls +
    "</div></article>"
  );
}
function coreStyle(model) {
  const slot = /claude|opus|sonnet|haiku/i.test(model)
    ? 0
    : /gemini|deepseek/i.test(model)
      ? 1
      : 2;
  return 'style="--core-x:' + slot * 50 + '%"';
}
const chosenReplies = new Map();
const draftPrompts = new Map();
function turnHistory(messages) {
  const groups = [];
  for (const message of messages) {
    if (message.role === "user" || message.author?.endsWith(" / Mission handoff") || !groups.length) groups.push([]);
    groups.at(-1).push(message);
  }
  return groups
    .map((group) => {
      const user = group[0].role === "user" ? group[0] : null;
      const replies = user ? group.slice(1) : group;
      const selected =
        replies.find((r) => r.id === chosenReplies.get(group[0].id)) ||
        replies[0];
      const tabs =
        replies.length > 1
          ? '<div class="reply-picks" aria-label="Choose a reply">' +
            replies
              .map((r) => {
                const model = r.author.split(" · ")[0];
                const member = session().team.find(
                  (m) =>
                    m.model === model &&
                    r.author.startsWith(
                      model +
                        " · " +
                        state.connections.find((p) => p.id === m.provider)
                          ?.name,
                    ),
                );
                return btn(
                  "view-reply",
                  '<i class="core-mini" ' +
                    coreStyle(model) +
                    "></i>" +
                    escape(member?.handle || model) +
                    (r.status === "error" ? " !" : ""),
                  "reply-pick",
                  'data-id="' +
                    r.id +
                    '" data-group="' +
                    group[0].id +
                    '" aria-pressed="' +
                    (r === selected) +
                    '" title="' +
                    escape(r.author) +
                    '"',
                );
              })
              .join("") +
            "</div>"
          : "";
      return (
        '<section class="turn-group">' +
        (user ? messageHTML(user) : "") +
        tabs +
        (selected ? messageHTML(selected) : "") +
        "</section>"
      );
    })
    .join("");
}
function chatPage() {
  const s = session(),
    m = modes[s.mode];
  return (
    '<div class="chat-head" style="' +
    style(m) +
    '"><div class="chat-identity"><button data-act="stage" type="button" class="chat-avatar" aria-label="Expand operator scene"><canvas id="chat-core" aria-hidden="true"></canvas></button><div><div class="kicker">' +
    icon(m.icon, 16) +
    m.label +
    "</div><h1>" +
    escape(s.title) +
    '</h1></div></div><div class="actions">' +
    action("chat-mission", "route", "Agent OS") +
    action("export", "save", "Export") +
    action("team", "settings", "Session team") +
    '</div></div><div class="team-strip" aria-label="Session team. Select a teammate to mention them.">' +
    (s.team.length
      ? s.team
          .map((x, i) =>
            btn(
              "mention",
              '<i class="core-art" ' +
                coreStyle(x.model) +
                "></i><span><small>" +
                (i ? "On call" : "Main model") +
                "</small><strong>@" +
                escape(x.handle) +
                "</strong><em>" +
                escape(x.model) +
                "</em></span>",
              "teammate" + (i ? "" : " lead"),
              'data-id="' +
                escape(x.handle) +
                '" aria-label="Mention ' +
                escape(x.handle) +
                '"',
            ),
          )
          .join("")
      : btn("team", icon("plus", 14) + " Choose models", "text")) +
    '</div><div id="history" aria-label="Conversation"></div><div id="voice-controls"></div><form id="composer"><output id="recipients" aria-live="polite"></output><textarea id="prompt" aria-label="Message" maxlength="32000" rows="2" placeholder="Message your main model or @mention a teammate…"></textarea><aside id="mention-menu" aria-label="Mention suggestions" hidden></aside><div>' +
    btn("mention", "Brainstorm @all", "text brainstorm", 'data-id="all"') +
    (s.mode.includes("-")
      ? btn("mention", "Delegate", "text", 'data-id="delegate"')
      : "") +
    action("file", "paper", "Project file", "text") +
    '<span>Enter to send</span><button class="primary send" id="send" type="submit"></button></div></form>'
  );
}
function updateHistory() {
  const target = $("#history");
  if (!target) return;
  const atEnd =
    target.scrollHeight - target.scrollTop - target.clientHeight < 90;
  target.innerHTML = msgs.length
    ? turnHistory(msgs)
    : empty(
        "chat",
        "Start the conversation",
        "Your selected models share this conversation and the project’s memory.",
        "",
      );
  $("#send").innerHTML = busy ? "Stop" : icon("send", 16) + " Send";
  const visual = $("#chat-core");
  if (visual) visual.dataset.active = busy ? "true" : "false";
  updateVoice(msgs, busy);
  if (atEnd) target.scrollTop = target.scrollHeight;
}
function updateAudience() {
  const input = $("#prompt");
  if (!input) return;
  const s = session(),
    output = $("#recipients");
  try {
    const { members, kind } = audienceFor(s.team, input.value, s.mode);
    output.textContent =
      (kind === "delegate"
        ? "Guided handoff"
        : kind === "all"
          ? "Brainstorm"
          : "Replying") +
      " · " +
      members.map((m) => "@" + m.handle).join(", ");
  } catch (error) {
    output.textContent = error.message;
  }
  const match = input.value
    .slice(0, input.selectionStart)
    .match(/(?:^|\s)@([\w-]*)$/);
  const menu = $("#mention-menu");
  const handles = [
    ...s.team.map((m) => m.handle),
    "main",
    "all",
    ...(s.mode.includes("-") ? ["delegate"] : []),
  ];
  menu.innerHTML = match
    ? handles
        .filter((h) => h.toLowerCase().startsWith(match[1].toLowerCase()))
        .map((h) =>
          btn(
            "mention",
            "@" + escape(h),
            "mention-option",
            'data-id="' + escape(h) + '"',
          ),
        )
        .join("")
    : "";
  menu.hidden = !menu.innerHTML;
}
async function poll(id) {
  const j = await api("messages?id=" + encodeURIComponent(id));
  if (page !== "chat" || id !== sessionId) return;
  const digest = JSON.stringify(j);
  if (digest !== lastDigest) {
    const wasBusy = busy;
    msgs = j.messages;
    busy = j.active;
    lastDigest = digest;
    updateHistory();
    if (wasBusy && !busy) {
      await reload();
      if (page === "chat" && id === sessionId) {
        $(".chat-head h1").textContent = session().title;
        sidebar();
      }
    }
  }
}
function render() {
  const themeMode=page==="chat" ? session()?.mode : selected;
  document.documentElement.dataset.operator=themeMode?.startsWith("ultron")?"ultron":"jarvis";
  cleanCore?.();
  cleanMissions?.();
  cleanMissions = null;
  unmountVoice();
  sidebar();
  const main = $("#main");
  main.className = page === "chat" ? "chat-main" : "";
  main.innerHTML = {
    dashboard,
    missions: missionPage,
    tools: toolsPage,
    sessions: sessionsPage,
    memory: memoryPage,
    connections: connectionsPage,
    chat: chatPage,
  }[page]();
  if (page === "tools") mountTools({project: projectId, api, notify});
  if (page === "missions") {
    const [, missionId, originSession] = location.hash.slice(1).split("/");
    const linked = sessions().find((s) => s.id === originSession);
    cleanMissions = mountMissions({
      root: $("#mission-desk"), project: project(), connections: state.connections,
        buildEngines: state.buildEngines,
      session: linked, recentTeam: sessions()[0]?.team || [], api, notify, escape, format,
      lead: (linked?.mode || selected).startsWith("ultron") ? "ultron" : "jarvis",
      id: missionId === "new" ? "" : missionId
    });
  }
  if (page === "dashboard") cleanCore = drawCore($("#core"), selected);
  if (page === "chat") {
    const id = sessionId, s = session();
    cleanCore = drawCore($("#chat-core"), s.mode);
    mountVoice($("#voice-controls"), {
      id, mode: s.mode, mainModel: s.team[0]?.model,
      mainAuthor: s.team.length ? s.team[0].model+" · "+state.connections.find(c=>c.id===s.team[0].provider)?.name : "",
      send: async (text, voiceLanguage) => { await api("turn", {id, text, voiceLanguage}); await poll(id); },
      stop: async () => { await api("stop", {id}); await poll(id); }
    });
    $("#prompt").value = draftPrompts.get(sessionId) || "";
    updateHistory();
    updateAudience();
  }
  document.title = labels[page] + " · Nexus OS";
}
async function route() {
  const seq = ++fetchSeq;
  clearInterval(timer);
  try {
    await reload();
    if (seq !== fetchSeq) return;
    const [dest, id] = location.hash.slice(1).split("/");
    page = Object.hasOwn(labels, dest) ? dest : "dashboard";
    sessionId = id;
    if (page === "chat") {
      if (!session()) page = "sessions";
      else {
        projectId = session().project;
        localStorage.setItem("nexus-project", projectId);
      }
    }
    document.body.classList.remove("side-open");
    msgs = [];
    busy = false;
    lastDigest = "";
    render();
    if (page === "chat") {
      await poll(id);
      timer = setInterval(() => poll(id).catch((e) => notify(e.message)), 800);
    }
  } catch (e) {
    notify(e.message);
    if (!state)
      $("#main").textContent =
        "Workspace unavailable. Restart the local Nexus server.";
  }
}
window.addEventListener("hashchange", route);
let remotePolling=false;
async function pollRemoteMode(){
  if(!state || document.hidden || remotePolling)return;
  remotePolling=true;
  try{
    const {command}=await api("remote/view");
    if(!command || sessionStorage.getItem("nexus-remote-command")===String(command.seq))return;
    sessionStorage.setItem("nexus-remote-command",String(command.seq));
    selected=command.mode;localStorage.setItem("nexus-mode",selected);
    if(page==="dashboard")render();else goto("dashboard");
  }catch{}finally{remotePolling=false;}
}
setInterval(pollRemoteMode,1800);
document.addEventListener("visibilitychange",()=>{if(!document.hidden)pollRemoteMode();});
const dialog = $("#dialog");
function modal(title, content) {
  dialog.innerHTML =
    '<div class="modal-head"><h2>' +
    escape(title) +
    "</h2>" +
    btn("close", icon("close"), "icon-btn", 'aria-label="Close dialog"') +
    '</div><div class="modal-body">' +
    content +
    '</div><div class="form-error" role="alert"></div>';
  dialog.setAttribute("aria-label", title);
  if (!dialog.open) dialog.showModal();
}
const field = (label, html) =>
  '<label class="field"><span>' + label + "</span>" + html + "</label>";
let draft = null;
function openTeam(edit = false) {
  const s = edit ? session() : null;
  draft = {
    id: s?.id,
    mode: s?.mode || selected,
    team: s ? s.team.map((m) => ({ ...m })) : [],
    provider: null,
  };
  const preferred = draft.mode.startsWith("ultron")
    ? ["venice", "lutheos", "local"]
    : ["anthropic", "openrouter", "local"];
  draft.provider =
    preferred.find((id) =>
      state.connections.some((p) => p.id === id && p.models.length),
    ) || preferred[0];
  teamDialog();
  loadTeamCatalog();
}
async function loadTeamCatalog() {
  const p = state.connections.find((x) => x.id === draft?.provider),
    options = $("#model-options");
  if (!p || !options || p.checked || !p.configured) return;
  try {
    const { models } = await api("refresh", { provider: p.id });
    p.models = models;
    p.checked = true;
    if (options.isConnected) {
      showModelMatches(p);
    }
  } catch (error) {
    if (options.isConnected) $("#catalog-count").textContent = error.message;
  }
}
function showModelMatches(p) {
  const query = $("#model-id")
    .value.toLowerCase().replace(/[._]/g, "-")
    .split(/\s+/)
    .filter(Boolean);
  const matches = p.models.filter((model) =>
    query.every((part) => model.toLowerCase().replace(/[._]/g, "-").includes(part)),
  );
  const list = $("#model-options");
  list.innerHTML = matches
    .map(
      (model) =>
        '<option value="' +
        escape(model) +
        '">' +
        escape(model) +
        "</option>",
    )
    .join("");
  list.hidden = matches.length === 0;
  list.selectedIndex = -1;
  $("#catalog-count").textContent = p.checked
    ? matches.length + " of " + p.models.length + " models on " + p.name
    : "Load the provider catalog or enter an exact model ID.";
}
function teamDialog() {
  const d = draft,
    m = modes[d.mode],
    guided = d.mode.includes("-"),
    p = state.connections.find((x) => x.id === d.provider);
  modal(
    d.id ? "Session team" : "New session",
    '<div class="field"><span>Operating mode</span><select id="team-mode">' +
      Object.entries(modes)
        .map(
          ([k, v]) =>
            '<option value="' +
            k +
            '" ' +
            (k === d.mode ? "selected" : "") +
            ">" +
            v.label +
            "</option>",
        )
        .join("") +
      '</select></div><p class="help">' +
      (guided
        ? "Your main model plans. Use @delegate for a guided handoff, or tag specific teammates."
        : "Your main model replies by default. Invite others by their @name or use @all for a brainstorm.") +
      '</p><div class="team-list">' +
      d.team
        .map(
          (v, i) =>
            "<div><b>" +
            (i ? "On call" : "Main") +
            '</b><span><input class="handle-edit" aria-label="Mention name for ' +
            escape(v.model) +
            '" maxlength="32" data-index="' +
            i +
            '" value="' +
            escape(v.handle) +
            '"><small>' +
            escape(v.model) +
            " · " +
            state.connections.find((p) => p.id === v.provider).name +
            "</small></span>" +
            (i
              ? btn("make-main", "Make main", "text", 'data-index="' + i + '"')
              : "") +
            btn(
              "drop-model",
              icon("close", 15),
              "icon-btn",
              'data-index="' + i + '" aria-label="Remove model"',
            ) +
            "</div>",
        )
        .join("") +
      "</div>" +
      field(
        "Provider",
        '<select id="team-provider">' +
          state.connections
            .map(
              (x) =>
                '<option value="' +
                x.id +
                '" ' +
                (x.id === p.id ? "selected" : "") +
                ">" +
                x.name +
                "</option>",
            )
            .join("") +
          "</select>",
      ) +
      '<div class="field"><span>Model</span><div class="input-action"><input id="model-id" aria-label="Model ID" placeholder="Search or enter a model ID" maxlength="250">' +
      action("add-model", "plus", "Add") +
      '</div><select id="model-options" size="4" aria-label="Available model IDs"></select><small id="catalog-count"></small></div><div class="team-tools">' +
      action("team-refresh", "refresh", "Load available models", "text") +
      btn("team-connect", "Connect provider", "text") +
      '</div><div class="modal-bottom">' +
      btn("save-team", d.id ? "Save team" : "Create session", "primary") +
      "</div>",
  );
  showModelMatches(p);
}
function providerDialog(id) {
  const p = state.connections.find((x) => x.id === id);
  modal(
    p.name,
    '<p class="help">' +
      (providerDesc[id] || escape(p.endpoint)) +
      "</p>" +
      field(
        "API key",
        '<input id="api-key" placeholder="Enter API key" type="password" autocomplete="off">',
      ) +
      '<div class="actions">' +
      btn("save-key", "Save key", "primary", 'data-id="' + id + '"') +
      (p.configured
        ? btn(
            "forget-key",
            "Forget saved key",
            "text",
            'data-id="' + id + '"',
          )
        : "") +
      "</div>" +
      '<div class="catalog-head"><h3>Available models</h3>' +
      action("refresh", "refresh", "Refresh", "text", 'data-id="' + id + '"') +
      '</div><div class="catalog">' +
      (p.models.length
        ? p.models
            .map((x) => "<div>" + escape(x) + "</div>")
            .join("")
        : "<p>" + escape(p.error || status(p)) + "</p>") +
      "</div>" +
      (draft
        ? '<div class="modal-bottom">' +
          btn("back-team", "Back to session team", "subtle") +
          "</div>"
        : ""),
  );
}
function noteDialog(entry) {
  const isFile = entry?.kind === "file";
  modal(
    isFile ? "Project file" : entry?.id ? "Edit memory" : "Add memory",
    '<form id="note-form" data-kind="' +
      (isFile ? "file" : "memory") +
      '" data-id="' +
      escape(entry?.id || "") +
      '">' +
      field(
        "Title",
        '<input name="title" maxlength="160" required value="' +
          escape(entry?.title || "") +
          '">',
      ) +
      field(
        isFile ? "File contents" : "What should the team remember?",
        '<textarea name="body" rows="8" maxlength="' +
          (isFile ? 200000 : 6000) +
          '" required>' +
          escape(entry?.body || "") +
          "</textarea>",
      ) +
      '<div class="modal-bottom">' +
      (entry?.id
        ? btn("remove-entry", "Remove", "text", 'data-id="' + entry.id + '"')
        : "") +
      '<button class="primary" type="submit">Save ' +
      (isFile ? "file" : "memory") +
      "</button></div></form>",
  );
}
function projectsDialog() {
  modal(
    "Switch project",
    '<div class="project-list">' +
      state.projects
        .map((p) =>
          action(
            "switch-project",
            p.id === projectId ? "check" : "folder",
            escape(p.name),
            "list-row",
            'data-id="' + p.id + '"',
          ),
        )
        .join("") +
      '</div><form id="project-form">' +
      field(
        "New project",
        '<input name="name" maxlength="80" placeholder="Project name" required>',
      ) +
      '<div class="modal-bottom"><button class="primary">Create project</button></div></form>',
  );
}
function fail(e) {
  const el = dialog.open && dialog.querySelector(".form-error");
  if (el) el.textContent = e.message;
  else notify(e.message);
}
async function refreshScreen() {
  await reload();
  if (page !== "chat") render();
  else sidebar();
}
async function click(button) {
  const { act, id, index } = button.dataset;
  if(act==="stage"){
    const protocol=page==="chat"?session().mode:selected;
    modal(modes[protocol].name,'<div class="operator-stage"><div class="chamber-matte" aria-hidden="true"></div><div class="chamber-light" aria-hidden="true"></div><canvas aria-label="Live operator scene"></canvas></div>');
    dialog.classList.add("stage-dialog");
    const canvas=dialog.querySelector("canvas");
    canvas.dataset.active=String(page==="chat" && busy);
    const close=drawCore(canvas,protocol);
    dialog.addEventListener("close",()=>{close();dialog.classList.remove("stage-dialog");},{once:true});
    return;
  }
  if(act==="phone")return openPairing({api,modal,escape,mode:selected});
  if(act==="motion"){
    localStorage.setItem("nexus-motion", document.documentElement.dataset.motion==="on"?"off":"on");syncMotion();render();
    document.querySelector('[data-act="motion"]')?.focus({preventScroll:true});return;
  }
  if (act === "chat-mission") {
    location.hash = "missions/new/" + encodeURIComponent(sessionId);
    return;
  }
  if (act === "view-reply") {
    chosenReplies.set(button.dataset.group, id);
    updateHistory();
    document
      .querySelector('[data-act="view-reply"][data-id="' + id + '"]')
      ?.focus({ preventScroll: true });
    return;
  }
  if (act === "mention") {
    const input = $("#prompt"),
      start = input.selectionStart,
      end = input.selectionEnd;
    const before = input.value.slice(0, start),
      partial = before.match(/(?:^|\s)(@[\w-]*)$/);
    const from = partial ? start - partial[1].length : start;
    const space = from > 0 && !/\s/.test(input.value[from - 1]) ? " " : "";
    input.setRangeText(space + "@" + id + " ", from, end, "end");
    draftPrompts.set(sessionId, input.value);
    input.focus();
    updateAudience();
    return;
  }
  if (act === "make-main") {
    const [lead] = draft.team.splice(Number(index), 1);
    draft.team.unshift(lead);
    teamDialog();
    return;
  }
  if (act === "menu") {
    document.body.classList.toggle("side-open");
    return;
  }
  if (act === "close") {
    dialog.close();
    draft = null;
    return;
  }
  if (act === "nav") {
    goto(button.dataset.page);
    return;
  }
  if (act === "mode") {
    selected = id;
    localStorage.setItem("nexus-mode", id);
    api("remote/mode",{mode:id}).catch(()=>{});
    render();
    return;
  }
  if (act === "new" || act === "team") {
    openTeam(act === "team");
    return;
  }
  if (act === "open-session") {
    goto("chat", id);
    return;
  }
  if (act === "projects") {
    projectsDialog();
    return;
  }
  if (act === "switch-project") {
    projectId = id;
    localStorage.setItem("nexus-project", id);
    dialog.close();
    goto("dashboard");
    return;
  }
  if (act === "drop-model") {
    draft.team.splice(Number(index), 1);
    teamDialog();
    return;
  }
  if (act === "add-model") {
    const model = $("#model-id").value.trim();
    if (!model) throw Error("Choose a model or enter its exact ID.");
    if (
      draft.team.some((x) => x.provider === draft.provider && x.model === model)
    )
      throw Error("This model is already on the team.");
    if (draft.team.length >= 12)
      throw Error("This session already has 12 models.");
    draft.team = withHandles([
      ...draft.team,
      { provider: draft.provider, model },
    ]);
    teamDialog();
    return;
  }
  if (act === "save-team") {
    if (
      !draft.team.length ||
      (draft.mode.includes("-") && draft.team.length < 2)
    )
      throw Error(
        "Add " +
          (draft.mode.includes("-")
            ? "a planner and at least one worker."
            : "at least one model."),
      );
    const r = await api("session", { ...draft, project: projectId });
    draft = null;
    dialog.close();
    goto("chat", r.id);
    return;
  }
  if (act === "add-provider") {
    modal(
      "Add connection",
      '<form id="provider-form">' +
        field(
          "Provider name",
          '<input name="name" required maxlength="48" placeholder="My model server">',
        ) +
        field(
          "OpenAI-compatible base URL",
          '<input name="url" type="url" required placeholder="https://example.com/v1">',
        ) +
        '<div class="modal-bottom"><button type="submit" class="primary">Add connection</button></div></form>',
    );
    return;
  }
  if (act === "provider") {
    draft = null;
    providerDialog(id);
    return;
  }
  if (act === "team-connect") {
    providerDialog(draft.provider);
    return;
  }
  if (act === "back-team") {
    teamDialog();
    return;
  }
  if (act === "save-key" || act === "forget-key") {
    const key = act === "save-key" ? $("#api-key").value.trim() : "";
    if (act === "save-key" && !key) throw Error("Enter an API key.");
    await api("key", { provider: id, key });
    await refreshScreen();
    providerDialog(id);
    notify(key ? "Key saved to your Windows profile." : "Saved key removed.");
    return;
  }
  if (act === "refresh" || act === "team-refresh") {
    const p = id || draft.provider;
    try {
      await api("refresh", { provider: p });
    } finally {
      await refreshScreen();
      if (dialog.open) {
        if (act === "refresh") providerDialog(p);
        else teamDialog();
      }
    }
    return;
  }
  if (act === "note") {
    noteDialog();
    return;
  }
  if (act === "entry") {
    noteDialog(await api("entry?id=" + encodeURIComponent(id)));
    return;
  }
  if (act === "pin") {
    const msg = msgs.find((x) => x.id === id);
    noteDialog({
      title: msg.author.slice(0, 125) + " note",
      body: msg.body.slice(0, 6000),
    });
    return;
  }
  if (act === "save-reply") {
    const msg = msgs.find((x) => x.id === id);
    noteDialog({
      kind: "file",
      title: session().title.slice(0, 100) + ".md",
      body: msg.body,
    });
    return;
  }
  if (act === "file") {
    const picker = document.createElement("input");
    picker.type = "file";
    picker.accept =
      ".txt,.md,.csv,.json,.js,.ts,.py,.html,.css,.yaml,.yml,.log,.toml,.xml,.go,.rs,.sql";
    picker.onchange = async () => {
      try {
        const f = picker.files[0];
        if (!f) return;
        if (f.size > 800000)
          throw Error("Choose a text file under 200,000 characters.");
        const body = await f.text();
        if (body.includes("\u0000")) throw Error("Choose a plain-text file.");
        await api("library", {
          project: projectId,
          kind: "file",
          title: f.name,
          body,
        });
        await refreshScreen();
        notify("File added to project memory.");
      } catch (e) {
        fail(e);
      }
    };
    picker.click();
    return;
  }
  if (act === "remove-entry") {
    modal(
      "Remove entry?",
      '<p>Remove this entry from the project’s memory vault?</p><div class="modal-bottom">' +
        btn("entry", "Go back", "subtle", 'data-id="' + id + '"') +
        btn(
          "confirmed-remove",
          "Remove entry",
          "primary",
          'data-id="' + id + '"',
        ) +
        "</div>",
    );
    return;
  }
  if (act === "confirmed-remove") {
    await api("remove-entry", { id, project: projectId });
    dialog.close();
    await refreshScreen();
    return;
  }
  if (act === "export") {
    const s = session(),
      content =
        "# " +
        s.title +
        "\n\n" +
        msgs.map((x) => "## " + x.author + "\n\n" + x.body).join("\n\n");
    const u = URL.createObjectURL(
        new Blob([content], { type: "text/markdown" }),
      ),
      a = document.createElement("a");
    a.href = u;
    a.download =
      s.title.replace(/[^\p{L}\p{N}_-]+/gu, "-").slice(0, 80) + ".md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(u), 2000);
    return;
  }
}
document.addEventListener("click", async (e) => {
  const b = e.target.closest("button[data-act]");
  if (!b) return;
  b.disabled = true;
  try {
    await click(b);
  } catch (err) {
    fail(err);
  } finally {
    b.disabled = false;
  }
});
document.addEventListener("change", (e) => {
  if (e.target.id === "model-options") $("#model-id").value = e.target.value;
  if (e.target.id === "team-mode") {
    draft.mode = e.target.value;
    teamDialog();
  }
  if (e.target.id === "team-provider") {
    draft.provider = e.target.value;
    teamDialog();
    loadTeamCatalog();
  }
});
document.addEventListener("input", (e) => {
  if (e.target.id === "model-id")
    showModelMatches(state.connections.find((p) => p.id === draft.provider));
  if (e.target.id === "prompt") {
    draftPrompts.set(sessionId, e.target.value);
    updateAudience();
  }
  if (e.target.classList.contains("handle-edit"))
    draft.team[Number(e.target.dataset.index)].handle = e.target.value.trim();
});
document.addEventListener("keydown", (e) => {
  if (
    e.target.id === "prompt" &&
    !e.isComposing &&
    e.key === "Tab" &&
    !e.shiftKey &&
    !$("#mention-menu").hidden
  ) {
    e.preventDefault();
    $("#mention-menu button")?.click();
    return;
  }
  if (
    e.target.id === "prompt" &&
    e.key === "Enter" &&
    !e.shiftKey &&
    !e.isComposing
  ) {
    e.preventDefault();
    if (!busy) $("#composer").requestSubmit();
  }
  if (e.target.id === "model-id" && e.key === "Enter") {
    e.preventDefault();
    dialog.querySelector('[data-act="add-model"]').click();
  }
});
document.addEventListener("submit", async (e) => {
  if (e.defaultPrevented || !["composer", "note-form", "provider-form", "project-form"].includes(e.target.id)) return;
  e.preventDefault();
  const f = e.target,
    submit = f.querySelector("[type=submit],button.primary");
  if (submit?.disabled) return;
  if (submit) submit.disabled = true;
  try {
    if (f.id === "composer") {
      const id = sessionId;
      if (busy) {
        await api("stop", { id });
      } else {
        const prompt = $("#prompt"),
          text = prompt.value.trim();
        if (!text) return;
        await api("turn", { id, text });
        prompt.value = "";
        draftPrompts.delete(id);
        updateAudience();
      }
      await poll(id);
    }
    if (f.id === "note-form") {
      const values = Object.fromEntries(new FormData(f));
      await api("library", { ...values, project: projectId, ...f.dataset });
      dialog.close();
      await refreshScreen();
      notify("Saved to project memory.");
    }
    if (f.id === "provider-form") {
      const values = Object.fromEntries(new FormData(f));
      const r = await api("provider", values);
      await refreshScreen();
      providerDialog(r.id);
    }
    if (f.id === "project-form") {
      const r = await api("project", { name: new FormData(f).get("name") });
      projectId = r.id;
      localStorage.setItem("nexus-project", projectId);
      dialog.close();
      goto("dashboard");
    }
  } catch (err) {
    fail(err);
  } finally {
    if (submit) submit.disabled = false;
  }
});
dialog.addEventListener("cancel", () => {
  draft = null;
});
route();
