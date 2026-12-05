import { icon } from "./icons.js";

const roles = [
  { id: "lead", title: "Mission lead", task: "Plan" },
  { id: "friday", title: "Friday", task: "Research" },
  { id: "veronica", title: "Veronica", task: "Build" },
  { id: "review", title: "Main reviewer", task: "Review" },
];
const stageNames = { plan: "Planning", research: "Research", build: "Build", review: "Review" };
const statuses = {
  running: "In progress", done: "Complete", error: "Failed", stopped: "Stopped",
  interrupted: "Interrupted", pending: "Waiting", skipped: "Skipped", passed: "Passed", failed: "Failed"
};
const dateLabel = (value) => new Date(value).toLocaleString(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit"
});
const query = (name, id) => name + encodeURIComponent(id);

export function missionPage() {
  return '<div id="mission-desk" class="mission-desk"></div>';
}

export function mountMissions({ root, project, session, recentTeam, connections, buildEngines, lead, id, api, notify, escape, format }) {
  const key = "nexus-mission-team-" + project.id;
  const draftKey = "nexus-mission-brief-" + project.id + (session ? "-" + session.id : "");
  function stored(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch { return {}; }
  }
  const saved = stored(key), draft = stored(draftKey);
  let engine = saved.engine === "deepseek-harness" ? saved.engine : "direct";
  const team = session?.team?.length ? session.team : recentTeam;
  const defaultProvider = connections.find((c) => c.configured)?.id || connections[0]?.id || "";
  const initialLead = saved.roles?.lead || team[0] || { provider: defaultProvider, model: "" };
  const choices = {
    lead: { ...initialLead },
    friday: { ...(saved.roles?.friday || team[1]) },
    veronica: { ...(saved.roles?.veronica || team[2]) },
    review: { ...saved.roles?.review }
  };
  let leader = saved.lead === "ultron" || saved.lead === "jarvis" ? saved.lead : lead;
  let closed = false, timeout, historyDigest = null, detailDigest = null, details;
  const el = (selector) => root.querySelector(selector);
  const name = () => leader === "ultron" ? "Ultron" : "Jarvis";
  const badge = (status) => '<span class="run-status" data-status="' + escape(status) + '">' +
    escape(statuses[status] || status) + '</span>';
  const modelLabel = (role) => choices[role]?.provider ? (choices[role].model || "Choose model") : "Lead model";
  const persistTeam = () => localStorage.setItem(key, JSON.stringify({ lead: leader, roles: choices, engine }));
  const heading = '<div class="mission-heading"><div><p class="mission-project">' + icon("folder", 13) +
    escape(project.name) + '</p><h1>Agent OS</h1></div>' +
    '<a class="subtle mission-link" href="#tools">' + icon("terminal", 16) + 'Workbench</a></div>';

  function teamRows() {
    return roles.map(({id: role, title, task}) => {
      const chosen = choices[role];
      const providerValue = chosen.provider || "";
      const providerOptions = connections.map((c) => '<option value="' + escape(c.id) + '"' +
        (c.id === providerValue ? ' selected' : '') + '>' + escape(c.name) + '</option>').join("");
      return '<div class="mission-role" data-role="' + role + '"><div class="mission-role-name"><b>' +
        (role === "lead" ? '<span data-lead-name>' + name() + '</span>' : title) + '</b><small>' + task +
        '</small></div><label><span>Provider</span><select data-provider>' +
        (role === "lead" ? "" : '<option value="">Use lead model</option>') +
        providerOptions + '</select></label><label><span>Exact model ID</span><input autocomplete="off" data-model list="catalog-' +
        role + '" value="' + escape(chosen.model || "") + '"' + (providerValue ? "" : " disabled") +
        ' maxlength="250" placeholder="' + (providerValue ? "Choose or enter an ID" : "Same as lead") +
        '"><datalist id="catalog-' + role + '"></datalist></label><button type="button" class="icon-btn role-catalog" data-catalog' +
        (providerValue ? "" : " disabled") + ' title="Refresh model list" aria-label="Refresh ' + title +
        ' model list">' + icon("refresh", 15) + '</button></div>';
    }).join("");
  }
  function catalogs() {
    for (const row of root.querySelectorAll(".mission-role")) {
      const models = connections.find((p) => p.id === row.querySelector("[data-provider]").value)?.models || [];
      row.querySelector("datalist").innerHTML = models.map((m) => '<option value="' + escape(m) + '"></option>').join("");
    }
  }
  function updateTeamSummary() {
    for (const n of root.querySelectorAll("[data-lead-name]")) n.textContent = name();
    for (const n of root.querySelectorAll("[data-model-summary]")) n.textContent = modelLabel(n.dataset.modelSummary);
  }
  function compose() {
    root.innerHTML = heading + '<div class="mission-layout"><section class="mission-compose"><header><h2>New mission</h2>' +
      (session ? '<a class="mission-context" href="#chat/' + encodeURIComponent(session.id) + '">' +
        icon("chat", 13) + escape(session.title) + '</a>' : '') + '</header><form id="mission-form">' +
      '<label class="mission-label" for="mission-brief">Mission brief</label>' +
      '<textarea id="mission-brief" name="brief" required maxlength="16000" rows="4" placeholder="Describe what you want the team to research, build and deliver.">' +
      escape(draft.brief || "") + '</textarea><div class="mission-lead"><span class="mission-label">Mission lead</span>' +
      '<div class="lead-switch" role="group" aria-label="Mission lead">' +
      ["jarvis","ultron"].map((l) => '<button type="button" data-leader="' + l + '" aria-pressed="' + (l === leader) +
        '">' + icon(l, 16) + (l === "jarvis" ? "Jarvis" : "Ultron") + '</button>').join("") + '</div></div>' +
      '<div class="mission-flow" aria-label="Mission stages">' + roles.map((r) =>
        '<div><small>' + r.task + '</small><b>' + (r.id === "lead" ? '<span data-lead-name>' + name() + '</span>' : r.title) +
        '</b><span data-model-summary="' + r.id + '">' + escape(modelLabel(r.id)) + '</span></div>').join("") + '</div>' +
      '<details id="mission-team"' + (choices.lead.model ? '' : ' open') + '><summary>' + icon("settings", 16) +
      'Assign models</summary><div class="mission-roles">' + teamRows() + '</div></details>' +
      '<div class="mission-engine"><label for="veronica-engine">Veronica’s build engine</label><select id="veronica-engine" name="engine">' +
      '<option value="direct">Direct build</option><option value="deepseek-harness"' + (engine === "deepseek-harness" ? " selected" : "") +
      '>DeepSeek Harness</option></select><small data-engine-help' + (engine === "direct" ? " hidden" : "") +
      '>Use a tool-capable model. To edit an existing project, <a href="#tools">import its folder in Workbench</a> before starting.</small></div>' +
      '<details id="mission-sources"' + (draft.search || draft.urls ? ' open' : '') + '><summary>' +
      icon("globe", 16) + 'Research sources</summary><div class="source-fields"><label><span>Web search</span>' +
      '<input name="search" maxlength="240" placeholder="What should Friday look up?" value="' + escape(draft.search || "") +
      '"></label><label><span>Source URLs <small>Up to four, one per line</small></span><textarea name="urls" rows="2" placeholder="https://…">' +
      escape(draft.urls || "") + '</textarea></label></div></details>' +
      '<div class="mission-options"><label><input type="checkbox" name="discover" '+(draft.discover?'checked':'')+'> Let Friday search from the mission plan</label>' +
      '<label><input type="checkbox" name="runCheck" '+(draft.runCheck?'checked':'')+'> Run a Node or Python check before review</label></div>' +
      '<p class="mission-error" role="alert"></p><div class="mission-submit"><button type="submit" class="primary">' +
      icon("route", 16) + 'Start mission</button></div></form></section><aside class="mission-history"><header>' +
      '<h2>Run history</h2><span data-history-count></span></header><div data-history>Loading runs…</div></aside></div>';
    catalogs();
  }
  function saveDraft() {
    const f = el("#mission-form");
    if (f) localStorage.setItem(draftKey, JSON.stringify(Object.fromEntries(new FormData(f))));
  }
  function history(list) {
    el("[data-history-count]").textContent = String(list.length);
    el("[data-history]").innerHTML = list.length ? list.map((run) =>
      '<a class="run-link" href="#missions/' + encodeURIComponent(run.id) + '"><div>' + badge(run.status) +
      '<time>' + escape(dateLabel(run.created)) + '</time></div><strong>' + escape(run.brief) +
      '</strong><small>' + (run.lead === "ultron" ? "Ultron" : "Jarvis") + ' ' + icon("arrow", 14) + '</small></a>').join("") :
      '<div class="mission-empty">' + icon("clock", 24) + '<p>Your missions will appear here.</p></div>';
  }
  function renderRun(run) {
    const open = new Set([...root.querySelectorAll("details[open]")].map((d) => d.dataset.stage));
    const activeStage = run.stages.find((s) => s.status === "running");
    const completedStages = run.stages.filter((s) => s.status === "done").length;
    const files = run.artifacts || [], checks = run.checks || [], sources = run.sources || [];
    const stopped = run.status !== "running";
    const stageHtml = run.stages.map((s) =>
      '<details class="run-stage" data-stage="' + escape(s.key) + '" data-status="' + escape(s.status) + '"' +
      (open.has(s.key) || (!details && (s === activeStage || s.key === "review" && stopped)) ? ' open' : '') +
      '><summary><span class="stage-point"></span><div><strong>' + escape(stageNames[s.key] || s.key) +
      '</strong><small>' + escape(s.agent) + ' · ' + escape(s.model) + (s.engine === "deepseek-harness" ? ' · DeepSeek Harness' : '') + '</small></div>' + badge(s.status) +
      '</summary><div class="stage-output">' + (s.output ? format(s.output) : '<p>' +
        (s.status === "running" ? "Waiting for the model’s response…" : "No output recorded.") + '</p>') +
        (s.actions?.length ? '<ol class="harness-actions">' + s.actions.map(a => '<li>' + escape(a.tool) + ' <code>' + escape(a.path) + '</code></li>').join("") + '</ol>' : "") +
        (s.changes || []).map(c => '<details class="harness-change"><summary>' + escape(c.kind + ' · ' + c.path) +
          '</summary><small>Change excerpt from line ' + escape(String(c.line)) + '</small>' +
          (c.kind === "Modified" ? '<h4>Before</h4><pre>' + escape(c.before) + '</pre>' : '') +
          '<h4>After</h4><pre>' + escape(c.after) + '</pre></details>').join("") + '</div></details>'
    ).join("");
    const artifactHtml = !files.length ? "" : '<section class="mission-delivery"><header><h2>Build files</h2>' +
      '<button type="button" class="primary" data-build-open="' + escape(run.id) + '">' + icon("terminal", 15) +
      'Run &amp; export build</button></header>' + files.map((f) => {
        const href = '/api/artifact?' + new URLSearchParams({mission:run.id,id:f.id});
        return '<a download class="artifact-file" href="' + escape(href) + '">' + icon("paper", 16) + '<strong>' +
          escape(f.path) + '</strong><small>' + escape(Number(f.size).toLocaleString()) + ' B</small>' + icon("save", 15) + '</a>';
      }).join("") + '</section>';
    const checksHtml = !checks.length ? "" : '<section class="run-checks"><h2>Build checks</h2>' + checks.map((c) =>
      '<div>' + badge(c.status) + '<span><strong>' + escape(c.name) + '</strong><small>' + escape([c.path,c.detail].filter(Boolean).join(" · ")) +
      '</small></span></div>').join("") + '</section>';
    const sourceHtml = !sources.length ? "" : '<section class="run-sources"><h2>Research sources</h2>' + sources.map((s) => {
      const title = escape(s.title || s.url || "Project source");
      return /^https?:\/\//i.test(s.url || "") ? '<a target="_blank" rel="noopener noreferrer" href="' +
        escape(s.url) + '">' + icon("globe", 15) + title + '</a>' : '<p>' + title + '</p>';
    }).join("") + '</section>';
    const focused = root.contains(document.activeElement) ? document.activeElement.closest("details")?.dataset.stage : null;
    root.innerHTML = heading + '<a class="mission-back" href="#missions">‹ Back to mission desk</a><div class="mission-run">' +
      '<header class="run-top"><div>' + badge(run.status) + '<time>' + escape(dateLabel(run.created)) +
      '</time></div>' + (stopped ? '<button type="button" data-continue class="subtle">' + icon("chat", 15) +
        'Continue in chat</button>' : '<button type="button" data-stop class="subtle">Stop mission</button>') +
      '</header><h2 class="run-brief">' + escape(run.brief) + '</h2><div class="mission-progress">' +
      '<progress max="' + run.stages.length + '" value="' + completedStages + '" aria-label="Completed stages"></progress>' +
      '<span>' + completedStages + ' of ' + run.stages.length + ' stages complete</span></div>' +
      (run.error ? '<p class="mission-error">' + escape(run.error) + '</p>' : '') +
      '<div class="run-stages">' + stageHtml + '</div>' + artifactHtml + checksHtml + sourceHtml + '</div>';
    if(focused) [...root.querySelectorAll("details")].find(d => d.dataset.stage === focused)?.querySelector("summary")?.focus({preventScroll:true});
    details = run;
  }

  async function refresh() {
    try {
      if (id) {
        const run = await api(query("mission?id=", id));
        if (closed) return;
        if (run.project !== project.id) throw Error("This mission belongs to another project.");
        const digest = JSON.stringify(run);
        if (digest !== detailDigest) { renderRun(run); detailDigest = digest; }
        if (run.status !== "running") return;
      } else {
        const { missions } = await api(query("missions?project=", project.id));
        if (closed) return;
        const digest = JSON.stringify(missions);
        if (historyDigest !== digest) { history(missions); historyDigest = digest; }
      }
    } catch (error) {
      if (closed) return;
      const message = escape(error.message);
      if (id && !details) {
        root.innerHTML = heading + '<a class="mission-back" href="#missions">‹ Back to mission desk</a><p class="mission-error" role="alert">' + message + '</p>';
      } else if (!id) {
        el("[data-history]").innerHTML = '<p class="mission-error">' + message + '</p>';
        historyDigest = null;
      } else notify(error.message);
    }
    if (!closed) timeout = setTimeout(refresh, id ? 1500 : 6500);
  }
  function onInput(e) {
    if (e.target.name === "engine") {
      engine = e.target.value;
      el("[data-engine-help]").hidden = engine !== "deepseek-harness";
      persistTeam();
    }
    const row = e.target.closest(".mission-role");
    if (row) {
      const role = row.dataset.role;
      if (e.target.hasAttribute("data-provider")) {
        choices[role] = { provider: e.target.value, model: "" };
        const model = row.querySelector("[data-model]");
        model.value = "";
        model.disabled = !e.target.value;
        model.placeholder = e.target.value ? "Choose or enter an ID" : "Same as lead";
        row.querySelector("[data-catalog]").disabled = !e.target.value;
        catalogs();
      } else if (e.target.hasAttribute("data-model")) choices[role].model = e.target.value;
      persistTeam();
      updateTeamSummary();
    } else if (e.target.form?.id === "mission-form") saveDraft();
  }
  async function onClick(e) {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.leader) {
      leader = b.dataset.leader;
      for (const button of root.querySelectorAll("[data-leader]")) button.setAttribute("aria-pressed", String(button === b));
      updateTeamSummary();
      persistTeam();
    }
    if (b.hasAttribute("data-catalog") || b.hasAttribute("data-stop") || b.hasAttribute("data-continue")) {
      b.disabled = true;
      try {
        if (b.hasAttribute("data-continue")) {
          const chat = await api("mission/chat", {id});
          if (!closed) location.hash = "chat/" + encodeURIComponent(chat.id);
        } else if (b.hasAttribute("data-stop")) {
          const run = await api("mission/stop", {id});
          if (!closed) renderRun(run);
        } else {
          const row = b.closest(".mission-role");
          const provider = connections.find(p => p.id === row.querySelector("[data-provider]").value);
          const {models} = await api("refresh", {provider:provider.id});
          provider.models = models;
          if (!closed) { catalogs(); notify(models.length + " models available from " + provider.name + "."); }
        }
      } catch (error) { if (!closed) notify(error.message); }
      finally { if(b.isConnected) b.disabled = false; }
    }
  }
  async function submit(e) {
    if (e.target.id !== "mission-form") return;
    e.preventDefault();
    const form = e.target, b = form.querySelector("[type=submit]"), errorBox = el(".mission-error");
    if (b.disabled) return;
    b.disabled = true;
    errorBox.textContent = "";
    try {
      const brief = form.elements.brief.value.trim();
      if (engine === "deepseek-harness" && !buildEngines?.includes(engine))
        throw Error("Restart Nexus and reload this page to activate DeepSeek Harness. Your mission brief is saved.");
      if (!brief) { form.elements.brief.focus(); throw Error("Enter a mission brief."); }
      const assignments = {};
      for (const {id: role} of roles) {
        const choice = choices[role].provider ? choices[role] : choices.lead;
        if (!choice.provider || !choice.model?.trim()) {
          el("#mission-team").open = true;
          el('[data-role="' + role + '"] [data-model]').focus();
          throw Error("Choose a provider and enter the exact model ID for " + (role === "lead" ? name() : roles.find(r => r.id === role).title) + ".");
        }
        assignments[role] = {provider:choice.provider, model:choice.model.trim()};
      }
      const urls = form.elements.urls.value.split(/\r?\n/).map(u => u.trim()).filter(Boolean);
      if (urls.length > 4 || urls.some((u) => {
        try {
          const link = new URL(u);
          return link.protocol !== "https:" || link.port || link.username || link.password;
        } catch { return true; }
      })) {
        el("#mission-sources").open = true;
        form.elements.urls.focus();
        throw Error("Enter up to four public HTTPS URLs on the default port, without credentials.");
      }
      const run = await api("mission", {project:project.id, session:session?.id, lead:leader, brief,
        roles:assignments, engine, urls, search:form.elements.search.value.trim(),discover:form.elements.discover.checked,runCheck:form.elements.runCheck.checked});
      if (!closed) {
        localStorage.removeItem(draftKey);
        location.hash = "missions/" + encodeURIComponent(run.id);
      }
    } catch (error) {
      if (!closed) errorBox.textContent = error.message;
    } finally { if(b.isConnected) b.disabled = false; }
  }
  if (id) root.innerHTML = heading + '<p class="mission-loading">Loading mission…</p>';
  else compose();
  root.addEventListener("input", onInput);
  root.addEventListener("click", onClick);
  root.addEventListener("submit", submit);
  refresh();
  return () => {
    closed = true;
    clearTimeout(timeout);
    root.removeEventListener("input", onInput);
    root.removeEventListener("click", onClick);
    root.removeEventListener("submit", submit);
  };
}
