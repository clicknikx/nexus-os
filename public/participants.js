const reserved = new Set(["main", "all", "delegate"]);
export function withHandles(team) {
  const used = new Set(reserved);
  for (const { handle } of team) {
    if (!handle) continue;
    if (
      !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(handle) ||
      used.has(handle.toLowerCase())
    )
      throw Error(
        "Use a unique @name starting with a letter, up to 32 characters. Main, all, and delegate are reserved.",
      );
    used.add(handle.toLowerCase());
  }
  return team.map((member) => {
    if (member.handle) return { ...member };
    const model = member.model.split("/").at(-1);
    const family = model.match(
      /(?:^|[-_.])(mythos|fable|opus|sonnet|haiku|gemini|astra|sol|soul|terra|luna)(?:$|[-_.])/i,
    )?.[1];
    let base =
      (family || model)
        .replace(/[^a-z0-9_-]/gi, "")
        .replace(/^[^a-z]+/i, "")
        .slice(0, 27) || "Agent";
    base = base[0].toUpperCase() + base.slice(1);
    let handle = base;
    for (let i = 2; used.has(handle.toLowerCase()); i++) handle = base + i;
    used.add(handle.toLowerCase());
    return { ...member, handle };
  });
}

export function audienceFor(team, text, mode) {
  // Quoted code, email addresses, and URL paths aren't requests to a teammate.
  const prose = text.replace(
    /```[\s\S]*?(?:```|$)|`[^`\n]*(?:`|$)|https?:\/\/\S+/g,
    " ",
  );
  const tags = new Set(
    [...prose.matchAll(/(?:^|[\s(,;:])@([a-z][a-z0-9_-]*)/gi)].map((m) =>
      m[1].toLowerCase(),
    ),
  );
  const names = new Map(team.map((m) => [m.handle.toLowerCase(), m]));
  if (team[0]) names.set("main", team[0]);
  for (const tag of tags) {
    if (!names.has(tag) && !reserved.has(tag))
      throw Error(
        "Unknown teammate @" + tag + ". Choose a name from the session team.",
      );
  }
  if (tags.has("delegate")) {
    if (!mode.includes("-") || tags.size !== 1)
      throw Error("Use @delegate on its own in a guided mode.");
    return { kind: "delegate", members: team };
  }
  if (tags.has("all")) return { kind: "all", members: team };
  if (!tags.size) return { kind: "main", members: team.slice(0, 1) };
  const selected = new Set([...tags].map((tag) => names.get(tag)));
  return { kind: "mentions", members: team.filter((m) => selected.has(m)) };
}
