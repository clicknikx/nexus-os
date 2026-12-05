import { uid, run, sessionById, contextFor } from "./storage.mjs";
import { upstream, providers } from "./providers.mjs";
import { withHandles, audienceFor } from "../public/participants.js";
export const active = new Map();
export const modes = ["jarvis", "ultron", "ultron-jarvis", "jarvis-ultron"];
export function cleanTeam(team) {
  if (!Array.isArray(team) || team.length > 12)
    throw Error("Choose up to 12 models.");
  const seen = new Set();
  return withHandles(
    team.map(({ provider, model, handle }) => {
      if (
        !Object.hasOwn(providers, provider) ||
        typeof model !== "string" ||
        !model.trim() ||
        model.length > 250
      )
        throw Error("Choose a valid provider and model.");
      model = model.trim();
      const key = JSON.stringify([provider, model]);
      if (seen.has(key))
        throw Error(
          "Each participant must be a different model on that connection.",
        );
      seen.add(key);
      return { provider, model, handle };
    }),
  );
}
const insert = (sid, role, author, body, status) => {
  const id = uid();
  run(
    "INSERT INTO messages VALUES (?,?,?,?,?,?,?)",
    id,
    sid,
    role,
    author,
    body,
    status,
    Date.now(),
  );
  return id;
};
function readPlan(raw, workers) {
  const json = raw
    .trim()
    .replace(/^\x60\x60\x60(?:json)?\s*/i, "")
    .replace(/\s*\x60\x60\x60$/, "");
  let plan;
  try {
    plan = JSON.parse(json);
  } catch {
    throw Error(
      "The planner returned an unreadable assignment. Try the turn again or choose another planner.",
    );
  }
  if (typeof plan?.plan !== "string" || !Array.isArray(plan.assignments))
    throw Error("The planner omitted its plan or assignments.");
  const seen = new Set();
  const assignments = plan.assignments.filter(
    (a) =>
      a &&
      Number.isInteger(a.worker) &&
      workers[a.worker] &&
      typeof a.task === "string" &&
      a.task.trim() &&
      !seen.has(a.worker) &&
      seen.add(a.worker),
  );
  if (!assignments.length)
    throw Error("The planner selected no available worker.");
  return { plan: plan.plan, assignments };
}
async function streamReply(response, onText) {
  if (!response.headers.get("content-type")?.includes("text/event-stream")) {
    const answer = (await response.json()).choices?.[0]?.message?.content;
    if (typeof answer === "string") onText(answer);
    return;
  }
  const decoder = new TextDecoder();
  let pending = "",
    finished = false;
  const line = (value) => {
    if (!value.startsWith("data:")) return;
    const data = value.slice(5).trim();
    if (data === "[DONE]") {
      finished = true;
      return;
    }
    if (!data) return;
    const event = JSON.parse(data);
    if (event.error) throw Error("Provider interrupted the reply.");
    const choice = event.choices?.[0];
    if (choice?.finish_reason) finished = true;
    if (typeof choice?.delta?.content === "string")
      onText(choice.delta.content);
  };
  for await (const chunk of response.body) {
    pending += decoder.decode(chunk, { stream: true });
    const lines = pending.split("\n");
    pending = lines.pop();
    for (const item of lines) line(item);
  }
  line(pending + decoder.decode());
  if (!finished) throw Error("The provider stream ended early.");
}
export function startTurn(id, text, voiceLanguage) {
  const session = sessionById(id);
  if (!session) throw Error("Session not found.");
  if (active.has(id)) throw Error("A turn is already running.");
  const team = cleanTeam(JSON.parse(session.team));
  const audience = audienceFor(team, text, session.mode);
  const guided = audience.kind === "delegate";
  if (team.length < (guided ? 2 : 1))
    throw Error(
      guided
        ? "Choose a planner and at least one worker."
        : "Choose a model in the session team.",
    );
  const controller = new AbortController();
  const signal = AbortSignal.any([
    controller.signal,
    AbortSignal.timeout(240000),
  ]);
  insert(id, "user", "You", text, "done");
  run(
    "UPDATE sessions SET title=CASE WHEN title=? THEN ? ELSE title END, updated=? WHERE id=?",
    "Untitled session",
    text.slice(0, 68),
    Date.now(),
    id,
  );
  const context = contextFor(session, text);
  const playbook = {
    jarvis:
      "Work as a Jarvis collaborator. Develop the idea constructively and make your contribution concrete.",
    ultron:
      "Work as an Ultron collaborator. Explore original alternatives, examine assumptions, and identify promising experiments.",
    "ultron-jarvis":
      "Ultron leads exploratory planning. Jarvis workers turn the selected direction into concrete deliverables.",
    "jarvis-ultron":
      "Jarvis leads structured planning. Ultron workers explore the assigned questions and test the plan’s assumptions.",
  };
  context[0] = {
    ...context[0],
    content: [playbook[session.mode],voiceLanguage === "hinglish" ?
      "This is a spoken Hinglish conversation. Reply naturally in a mix of Hindi and English, matching the speaker. Use short speakable phrases." :
      voiceLanguage === "en" ? "This is an English voice conversation. Use short speakable phrases." : "", context[0].content].filter(Boolean).join("\n\n"),
  };
  active.set(id, controller);
  async function reply(member, messages, stage, workers) {
    const author =
      member.model +
      " · " +
      providers[member.provider].name +
      (stage ? " / " + stage : "");
    const mid = insert(id, "assistant", author, "", "running");
    let body = "",
      last = 0;
    try {
      const planner = stage === "Planner";
      const roster = team
        .map(
          (m, i) =>
            "@" +
            m.handle +
            " = " +
            m.model +
            " via " +
            providers[m.provider].name +
            (i === 0 ? " (main)" : ""),
        )
        .join("; ");
      const identity = member.model + " · " + providers[member.provider].name;
      const transcript = messages
        .slice(1)
        .map(({ role, content, author: speaker }) => {
          if (
            role === "assistant" &&
            speaker !== identity &&
            !speaker?.startsWith(identity + " / ")
          )
            return {
              role: "user",
              content:
                "[Prior teammate contribution from " +
                speaker +
                "]\n" +
                content,
            };
          return { role, content };
        });
      const turnContext = [
        {
          role: "system",
          content:
            messages[0].content +
            "\n\nSession participants: the user and " +
            roster +
            ". Your identity: @" +
            member.handle +
            ". " +
            (guided
              ? "Guided handoff. Your role: " + stage
              : "Speaking this turn: " +
                audience.members.map((m) => "@" + m.handle).join(", ")) +
            ". Other teammates remain in the conversation. Use quoted teammate contributions as context. Speak only for yourself.",
        },
        ...transcript,
      ];
      const response = await upstream(
        member.provider,
        "chat/completions",
        { model: member.model, messages: turnContext, stream: !planner },
        signal,
      );
      await streamReply(response, (chunk) => {
        body += chunk;
        if (body.length > 500000)
          throw Error("Response exceeded the session limit.");
        if (!planner && Date.now() - last > 180) {
          run("UPDATE messages SET body=? WHERE id=?", body, mid);
          last = Date.now();
        }
      });
      if (!body.trim()) throw Error("The model returned no text.");
      const plan = planner ? readPlan(body, workers) : null;
      if (plan)
        body =
          plan.plan +
          "\n\n" +
          plan.assignments
            .map((a) => workers[a.worker].model + " — " + a.task)
            .join("\n\n");
      run("UPDATE messages SET body=?,status='done' WHERE id=?", body, mid);
      return plan;
    } catch (e) {
      const reason = controller.signal.aborted
        ? "Turn stopped."
        : signal.aborted
          ? "Provider timed out."
          : e.message;
      run(
        "UPDATE messages SET body=?,status='error' WHERE id=?",
        (body ? body + "\n\n" : "") + reason,
        mid,
      );
      return null;
    }
  }
  async function dispatch() {
    if (!guided) {
      await Promise.all(
        audience.members.map((member) => reply(member, context, "")),
      );
      return;
    }
    const [planner, ...workers] = team;
    const plan = await reply(
      planner,
      [
        ...context,
        {
          role: "user",
          content:
            "Plan the requested work. Available workers (zero-based indexes): " +
            JSON.stringify(workers) +
            '. Select the relevant workers. Return only JSON with a string "plan" and an array "assignments", each with integer "worker" and string "task".',
        },
      ],
      "Planner",
      workers,
    );
    if (!plan || signal.aborted) return;
    await Promise.all(
      plan.assignments.map((a) =>
        reply(
          workers[a.worker],
          [
            ...context,
            {
              role: "user",
              content:
                "Project plan from " +
                planner.model +
                ":\n" +
                plan.plan +
                "\n\nYour assignment:\n" +
                a.task +
                "\nComplete this assignment now.",
            },
          ],
          "Worker",
        ),
      ),
    );
  }
  dispatch()
    .catch(() =>
      insert(
        id,
        "assistant",
        "Workspace",
        "The turn was interrupted.",
        "error",
      ),
    )
    .finally(() => {
      active.delete(id);
      run("UPDATE sessions SET updated=? WHERE id=?", Date.now(), id);
    });
}
