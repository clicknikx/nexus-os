import { lookup } from "node:dns/promises";
import https from "node:https";
import { isIP } from "node:net";

const agent = "NexusOS/1.0 (local project research reader)";
export function publicAddress(address) {
  if (isIP(address) !== 4) return false;
  const [a, b] = address.split(".").map(Number);
  return !(a === 0 || a === 10 || a === 127 || a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && [0, 2, 88, 168].includes(b)) ||
    (a === 198 && [18, 19, 51].includes(b)) || (a === 203 && b === 0));
}
export function publicURL(value) {
  const u = new URL(value);
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443") ||
      !u.hostname.includes(".") || u.hostname.endsWith(".local") || u.hostname.endsWith(".localhost") ||
      (isIP(u.hostname) && !publicAddress(u.hostname))) {
    throw Error("Enter a public HTTPS page without credentials or a custom port.");
  }
  return u;
}
async function requestPage(value, signal, hops = 0) {
  const u = publicURL(value);
  const addresses = await lookup(u.hostname, { family: 4, all: true });
  if (!addresses.length || addresses.some(a => !publicAddress(a.address))) {
    throw Error("Only public internet pages can be read.");
  }
  signal.throwIfAborted();
  const result = await new Promise((resolve, reject) => {
    const req = https.get(u, {
      signal, agent: false, family: 4, autoSelectFamily: false,
      headers: { "User-Agent": agent, Accept: "text/html,text/plain,application/json,text/markdown" },
      lookup: (_name, _options, callback) => callback(null, addresses[0].address, 4),
    }, res => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        resolve({ redirect: new URL(res.headers.location, u).href });
        res.destroy();
        return;
      }
      const type = (res.headers["content-type"] || "").split(";")[0].toLowerCase();
      if (res.statusCode !== 200 || (!type.startsWith("text/") && type !== "application/json")) {
        reject(Error("Page returned " + res.statusCode + " (" + (type || "unknown format") + ")."));
        res.destroy();
        return;
      }
      const chunks = [];
      let bytes = 0;
      res.on("error", reject);
      res.on("data", chunk => {
        bytes += chunk.length;
        if (bytes > 3_000_000) res.destroy(Error("Page exceeds the 3 MB reader limit."));
        else chunks.push(chunk);
      });
      res.on("end", () => resolve({ type, content: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
  });
  if (result.redirect) {
    if (hops >= 4) throw Error("Too many redirects.");
    return requestPage(result.redirect, signal, hops + 1);
  }
  return { ...result, url: u.href };
}
export function pageText(html) {
  const entities = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " " };
  return html.replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|nav|footer|svg|noscript|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, " ")
    .replace(/<\/(?:p|li|h[1-6]|tr|section|div|article)>|<br\s*\/?>/gi, "\n")
    .replace(/<[^>]{1,2000}>/g, " ")
    .replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (s, id) => {
      if (id[0] !== "#") return entities[id.toLowerCase()] ?? s;
      const n = id[1]?.toLowerCase() === "x" ? parseInt(id.slice(2),16) : Number(id.slice(1));
      return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
    }).replace(/[^\S\n]+/g, " ").replace(/ *\n+ */g, "\n").trim();
}
export async function readSource(value, outerSignal) {
  const signal = AbortSignal.any([AbortSignal.timeout(16000), ...(outerSignal ? [outerSignal] : [])]);
  const {url, type, content} = await requestPage(value, signal);
  const html = type.includes("html");
  const title = html ? pageText(content.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "") : "";
  const text = (html ? pageText(content) : content.trim()).slice(0, 16000);
  if (!text) throw Error("This page has no readable text.");
  return { url, title: (title || new URL(url).hostname).slice(0, 160), text };
}
export async function searchSources(value, outerSignal) {
  const query = String(value || "").trim();
  if (!query || query.length > 240) throw Error("Enter a search of up to 240 characters.");
  const signal = AbortSignal.any([AbortSignal.timeout(12000), ...(outerSignal ? [outerSignal] : [])]);
  let endpoint, parse, engine;
  const headers = { "User-Agent": agent, Accept: "application/json" };
  if (/^github:\s*\S/i.test(query)) {
    engine = "GitHub repositories";
    endpoint = "https://api.github.com/search/repositories?per_page=5&q=" + encodeURIComponent(query.replace(/^github:\s*/i, ""));
    parse = data => data.items.map(r => ({ title:r.full_name, url:r.html_url, text:r.description || r.full_name }));
  } else if (process.env.BRAVE_SEARCH_API_KEY) {
    engine = "Brave Search";
    endpoint = "https://api.search.brave.com/res/v1/web/search?count=5&q=" + encodeURIComponent(query);
    headers["X-Subscription-Token"] = process.env.BRAVE_SEARCH_API_KEY;
    parse = data => (data.web?.results || []).map(r => ({title:pageText(r.title),url:r.url,text:pageText(r.description || "")}));
  } else {
    engine = "Wikipedia";
    endpoint = "https://en.wikipedia.org/w/api.php?action=query&format=json&list=search&srlimit=5&srsearch=" + encodeURIComponent(query);
    parse = data => data.query.search.map(r => ({title:r.title,url:"https://en.wikipedia.org/?curid=" + r.pageid,text:pageText(r.snippet)}));
  }
  const res = await fetch(endpoint, {signal, headers, redirect:"error"});
  if (!res.ok) throw Error(engine + " returned HTTP " + res.status + ".");
  return {engine, results:parse(await res.json()).filter(r=>r.url.startsWith("https://")).slice(0,5)};
}
export async function collectSources({urls = [], search = ""}, signal) {
  if (!Array.isArray(urls) || urls.length > 4) throw Error("Choose up to four source URLs.");
  const explicit = await Promise.all([...new Set(urls)].map(url => readSource(url, signal)));
  if (!search?.trim()) return explicit;
  const {results, engine} = await searchSources(search, signal);
  if (!results.length && !explicit.length) throw Error(engine + " found no results for that query.");
  const seen = new Set(explicit.map(s=>s.url));
  const selected = results.filter(s=>!seen.has(s.url)).slice(0, Math.max(0, 6-explicit.length));
  const pages = await Promise.all(selected.map(async r => {
    try { return await readSource(r.url, signal); }
    catch (err) {
      signal?.throwIfAborted();
      return {...r, text:"Search result excerpt only (" + engine + "): " + r.text};
    }
  }));
  return [...explicit, ...pages];
}
