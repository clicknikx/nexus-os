import { spawn } from "node:child_process";
import path from "node:path";
import { dataDir, one, run, all, uid } from "./storage.mjs";

const defaultLocalUrl = "http://127.0.0.1:11434/v1";

export const providers = {
  anthropic: {
    name: "Claude API",
    url: "https://api.anthropic.com/v1",
    env: "ANTHROPIC_API_KEY",
  },
  openrouter: {
    name: "OpenRouter",
    url: "https://openrouter.ai/api/v1",
    env: "OPENROUTER_API_KEY",
  },
  deepseek: {
    name: "DeepSeek",
    url: "https://api.deepseek.com",
    env: "DEEPSEEK_API_KEY",
  },
  local: {
    name: "Local Gateway",
    url: process.env.NEXUS_LOCAL_GATEWAY_URL || defaultLocalUrl,
    env: "NEXUS_LOCAL_GATEWAY_KEY",
  },
  venice: {
    name: "Venice AI",
    url: "https://api.venice.ai/api/v1",
    env: "VENICE_API_KEY",
  },
  lutheos: {
    name: "Lutheos",
    url: "https://lutheos.com/v1",
    env: "LUTHEOS_API_KEY",
  },
};

for (const p of all("SELECT * FROM custom_providers"))
  providers[p.id] = { name: p.name, url: p.url, custom: true };

export function addProvider(name, base) {
  if (
    typeof name !== "string" ||
    !/^[-\p{L}\p{N} ._]{1,48}$/u.test(name.trim())
  )
    throw Error(
      "Choose a provider name of up to 48 letters, numbers, or spaces.",
    );
  let url;
  try {
    url = new URL(base);
  } catch {
    throw Error(
      "Enter the full OpenAI-compatible base URL, including the API version.",
    );
  }
  const local = ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  )
    throw Error(
      "Use HTTPS or loopback HTTP, with no credentials, query, or fragment in the URL.",
    );
  const normalized = url.href.replace(/\/+$/, "");
  if (Object.values(providers).some((p) => p.url === normalized))
    throw Error("This endpoint already has a connection.");
  const id = "custom-" + uid();
  run(
    "INSERT INTO custom_providers VALUES (?,?,?)",
    id,
    name.trim(),
    normalized,
  );
  providers[id] = { name: name.trim(), url: normalized, custom: true };
  return id;
}

// DPAPI binds saved keys to the current Windows user. Secrets travel over stdin.
function protect(value, decode = false) {
  if (process.platform !== "win32")
    throw Error(
      "Set the provider API key in the environment on this platform.",
    );
  const setup =
    "[void][Reflection.Assembly]::LoadWithPartialName('System.Security'); " +
    "$scope=[Security.Cryptography.DataProtectionScope]::CurrentUser; " +
    "$value=[Console]::In.ReadToEnd(); ";
  const script =
    setup +
    (decode
      ? "$bytes=[Convert]::FromBase64String($value); $plain=[Security.Cryptography.ProtectedData]::Unprotect($bytes,$null,$scope); [Console]::Write([Text.Encoding]::UTF8.GetString($plain))"
      : "$bytes=[Text.Encoding]::UTF8.GetBytes($value); $cipher=[Security.Cryptography.ProtectedData]::Protect($bytes,$null,$scope); [Console]::Write([Convert]::ToBase64String($cipher))");
  return new Promise((resolve, reject) => {
    const child = spawn(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$ErrorActionPreference='Stop'; " + script,
      ],
      { windowsHide: true, stdio: ["pipe", "pipe", "ignore"] },
    );
    let out = "";
    child.stdout.on("data", (chunk) => (out += chunk));
    child.on("error", reject);
    child.on("close", (code) =>
      code === 0
        ? resolve(out.trim())
        : reject(Error("Windows credential protection failed.")),
    );
    child.stdin.on("error", () => {});
    child.stdin.end(value);
  });
}

const keys = new Map(),
  catalogs = new Map(),
  errors = new Map();

export async function saveKey(id, value) {
  if (!Object.hasOwn(providers, id))
    throw Error("Unknown provider connection.");
  if (!value) {
    run("DELETE FROM credentials WHERE id=?", id);
    keys.delete(id);
  } else {
    const encrypted = await protect(value);
    run("INSERT OR REPLACE INTO credentials VALUES (?,?)", id, encrypted);
    keys.set(id, value);
  }
  catalogs.delete(id);
  errors.delete(id);
}

export async function keyFor(id) {
  if (keys.has(id)) return keys.get(id);
  const saved = one("SELECT value FROM credentials WHERE id=?", id);
  if (saved) {
    const value = await protect(saved.value, true);
    keys.set(id, value);
    return value;
  }
  return process.env[providers[id].env] || "";
}

export async function upstream(id, route, body, signal, attribution = {}) {
  const provider = providers[id],
    key = await keyFor(id);
  if (!key && id !== "local" && !provider.custom)
    throw Error("Add your " + provider.name + " API key in Connections.");
  const request = () =>
    fetch(provider.url.replace(/\/$/, "") + "/" + route, {
      method: body ? "POST" : "GET",
      headers: {
        ...attribution,
        ...(key ? { Authorization: "Bearer " + key } : {}),
        ...(id === "anthropic"
          ? {
              "anthropic-version": "2023-06-01",
              ...(process.env.ANTHROPIC_WORKSPACE_ID
                ? { "anthropic-workspace-id": process.env.ANTHROPIC_WORKSPACE_ID }
                : {}),
            }
          : {}),
        "Content-Type": "application/json",
      },
      body: body && JSON.stringify(body),
      signal,
      redirect: "error",
    });
  let response;
  try {
    response = await request();
  } catch (e) {
    if (signal?.aborted) throw signal.reason;
    throw Error(
      provider.name + " is unreachable. Check the connection and try again.",
    );
  }
  if (!response.ok) {
    await response.body?.cancel();
    const hints = {
      401: "Check the API key or connection credentials.",
      403: "Check account permissions.",
      402: "Check the provider balance.",
      404: "Refresh models and verify the model ID.",
      429: "Rate limit reached. Try again later.",
    };
    throw Error(
      provider.name +
        " returned " +
        response.status +
        ". " +
        (hints[response.status] ||
          "Check provider availability and the selected model."),
    );
  }
  return response;
}

export async function refresh(id) {
  if (!Object.hasOwn(providers, id)) throw Error("Unknown provider.");
  try {
    const models = [];
    const cursors = new Set();
    const deadline = AbortSignal.timeout(20000);
    let route = id === "anthropic" ? "models?limit=100" : "models";
    while (route) {
      const data = await (await upstream(id, route, null, deadline)).json();
      if (!Array.isArray(data.data))
        throw Error("Provider returned an invalid model list.");
      models.push(...data.data);
      route = "";
      if (data.has_more) {
        if (
          typeof data.last_id !== "string" ||
          !data.last_id ||
          cursors.has(data.last_id)
        )
          throw Error(
            "The provider returned an incomplete model catalog. Refresh to retry.",
          );
        cursors.add(data.last_id);
        route = "models?after_id=" + encodeURIComponent(data.last_id);
      }
    }
    const ids = [
      ...new Set(
        models
          .filter(
            (m) =>
              typeof m.id === "string" &&
              (!m.type || ["text", "model", "chat"].includes(m.type)) &&
              (!m.architecture?.output_modalities ||
                m.architecture.output_modalities.includes("text")),
          )
          .map((m) => m.id),
      ),
    ].sort();
    catalogs.set(id, ids);
    errors.delete(id);
    return ids;
  } catch (e) {
    catalogs.delete(id);
    errors.set(id, e.message);
    throw e;
  }
}

export function connections() {
  return Object.entries(providers).map(([id, p]) => ({
    id,
    name: p.name,
    endpoint: p.custom || id === "local" ? p.url : "",
    configured: Boolean(
      (id === "local" && process.env.NEXUS_LOCAL_GATEWAY_URL) ||
        process.env[p.env] ||
        one("SELECT id FROM credentials WHERE id=?", id),
    ),
    checked: catalogs.has(id),
    models: catalogs.get(id) || [],
    error: errors.get(id) || "",
  }));
}
