import path from "node:path";
import { existsSync } from "node:fs";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
const studio = "http://127.0.0.1:3900";
const studioHome = path.resolve(process.env.NEXUS_VOICESTUDIO_HOME || "A:/VoiceStudio");
let studioProcess, bridgeUrl, bridgeError="";
const bridgeToken=randomUUID();
function startStudio() {
  if (studioProcess) return;
  const python = path.join(studioHome, ".venv", process.platform==="win32" ? "Scripts/python.exe" : "bin/python");
  if (!existsSync(python) || !existsSync(path.join(studioHome,"backend","main.py"))) throw failure("Set NEXUS_VOICESTUDIO_HOME to your installed VoiceStudio folder.",503);
  const data = path.join(studioHome,"data"), models=path.join(data,"models");
  bridgeError="";
  const proc=spawn(python, [fileURLToPath(new URL("./voice_bridge.py",import.meta.url))], {
    cwd:studioHome,windowsHide:true,stdio:["ignore","pipe","pipe"],env:{...process.env,NEXUS_VOICE_PARENT:String(process.pid),NEXUS_VOICE_ROOT:studioHome,NEXUS_VOICE_TOKEN:bridgeToken,PYTHONDONTWRITEBYTECODE:"1",OMNIVOICE_DATA_DIR:data,OMNIVOICE_CACHE_DIR:models,HF_HOME:path.join(models,"huggingface")}
  });
  studioProcess=proc;
  createInterface({input:proc.stdout}).on("line",line=>{
    const port=line.match(/^NEXUS_AUDIO_PORT=(\d+)$/)?.[1];
    if(port && studioProcess===proc)bridgeUrl="http://127.0.0.1:"+port;
  });
  let diagnostic="";
  proc.stderr.on("data",b=>{diagnostic=(diagnostic+b.toString()).slice(-1024);});
  const clear=()=>{if(studioProcess===proc){studioProcess=null;bridgeUrl=null;bridgeError=diagnostic.trim().split(/\r?\n/).at(-1)?.slice(0,200)||"";}};
  proc.once("error",clear);proc.once("exit",clear);
}
process.once("exit",()=>studioProcess?.kill());
export async function closeVoiceBridge() {
  if(!studioProcess)return;
  try {
    await fetch(bridgeUrl+"/nexus/stop",{method:"POST",headers:{"X-Nexus-Voice":bridgeToken},signal:AbortSignal.timeout(3000)});
  } catch {
    studioProcess?.kill();
    studioProcess?.unref();
    studioProcess?.stdout.destroy();
    studioProcess?.stderr.destroy();
  }
}
const languages = new Set(["en", "hinglish"]);
const extensions = new Map([
  ["audio/webm", "webm"], ["audio/ogg", "ogg"], ["audio/mp4", "m4a"], ["audio/wav", "wav"],
]);

function failure(message, status) {
  return Object.assign(new Error(message), { status });
}

async function readLimited(stream, limit) {
  const chunks = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit) throw failure("Voice payload exceeds the size limit.", 413);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

function json(res, data, status = 200) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(data));
}

export function createVoiceHandler(fetchStudio = fetch) {
  let cached, checkedAt = 0;
  async function request(path, options, signal, timeout = 120000) {
    let res;
    try {
      res = await fetchStudio((bridgeUrl || studio) + path, {
        ...options, headers:{...options.headers,...(bridgeUrl?{"X-Nexus-Voice":bridgeToken}:{})},
        redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(timeout)]),
      });
    } catch {
      throw failure("VoiceStudio did not respond. Open VoiceStudio on this PC and try again.", 503);
    }
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const reason = body.error?.message || body.detail?.message || body.detail;
      throw failure(typeof reason === "string" ? reason.slice(0, 450) : "VoiceStudio could not process this request.", 502);
    }
    return res;
  }
  async function capabilities(signal) {
    if (cached && Date.now() - checkedAt < 60000) return cached;
    if(bridgeUrl){
      cached=await (await request("/nexus/status",{},signal,5000)).json();
      checkedAt=Date.now();
      return cached;
    }
    const voices=await (await request("/v1/audio/voices",{},signal,30000)).json();
    const models=await (await request("/v1/models",{},signal,30000)).json();
    if (!Array.isArray(voices.voices) || !Array.isArray(models.data))
      throw failure("The local service returned an incompatible voice catalog.", 503);
    const robot = voices.voices.find(v => v.type === "profile" && v.name?.trim().toLowerCase() === "robot");
    const installed = models.data.filter(m => m.voicestudio?.alias_for_active_engine === false);
    const asr = installed.find(m => m.voicestudio.kind === "stt");
    cached = {
      online: true, asr: asr?.id || null, whisper: /whisper/i.test(asr?.id || ""),
      tts: installed.some(m => m.voicestudio.kind === "tts"), robot: robot?.voice_id || null,
    };
    checkedAt = Date.now();
    return cached;
  }
  return async function handleVoiceRequest(req, res, route) {
    const abort = new AbortController();
    const cancel = () => { if (!res.writableEnded) abort.abort(); };
    res.once("close", cancel);
    const signal = abort.signal;
    try {
      if (route === "/api/voice/start" && req.method === "POST") {
        if (req.headers["x-nexus-client"] !== "workspace") throw failure("Use the local workspace.",403);
        try { return json(res,await capabilities(signal)); } catch { startStudio(); }
        const deadline=Date.now()+60000;
        while(Date.now()<deadline){
          await delay(500,undefined,{signal});
          if(!studioProcess)break;
          if(!bridgeUrl)continue;
          try { return json(res,await capabilities(signal)); } catch {
            if(!studioProcess) break;
          }
        }
        throw failure("VoiceStudio audio service did not start. "+bridgeError,503);
      }
      if (route === "/api/voice/status" && req.method === "GET") {
        const status = await capabilities(signal).catch(e => ({
          online: false, asr: null, whisper: false, tts: false, robot: null, reason: e.message,
        }));
        return json(res, status);
      }
      if (!["/api/voice/transcribe", "/api/voice/speak"].includes(route) || req.method !== "POST")
        throw failure("Voice endpoint not found.", 404);
      if (req.headers["x-nexus-client"] !== "workspace") throw failure("Use the local workspace.", 403);
      if (route === "/api/voice/transcribe") {
        const type = (req.headers["content-type"] || "").split(";")[0];
        if (!extensions.has(type)) throw failure("Unsupported microphone format.", 415);
        const language = req.headers["x-nexus-language"] || "en";
        if (!languages.has(language)) throw failure("Unknown voice language.", 400);
        const bytes = await readLimited(req, 4 * 1024 * 1024);
        if (!bytes.length) throw failure("No microphone audio received.", 400);
        const status = await capabilities(signal);
        if (!status.whisper) throw failure("Select a Whisper ASR engine in VoiceStudio.", 409);
        const data = new FormData();
        data.set("file", new Blob([bytes], { type }), "turn." + extensions.get(type));
        data.set("model", status.asr);
        if (language === "en") data.set("language", "en");
        else data.set("prompt", "Hindi and English mixed conversation. Preserve both languages.");
        const result = await request("/v1/audio/transcriptions", { method: "POST", body: data }, signal);
        const { text } = await result.json();
        if (typeof text !== "string") throw failure("VoiceStudio returned an invalid transcript.", 502);
        return json(res, { text: text.trim(), engine: status.asr });
      }
      let input;
      try { input = JSON.parse((await readLimited(req, 12000)).toString()); }
      catch (e) { if (e.status) throw e; throw failure("Invalid speech request.", 400); }
      const { text, language = "en", voice = "default" } = input ?? {};
      if (typeof text !== "string" || !text.trim() || text.length > 1000 || !languages.has(language) || !["robot", "default"].includes(voice))
        throw failure("Unsupported text, language, or voice.", 400);
      const status = await capabilities(signal);
      if (!status.tts || (voice === "robot" && !status.robot))
        throw failure(voice === "robot" ? "The Robot profile or speech engine is unavailable in VoiceStudio." : "VoiceStudio has no speech engine available.", 409);
      const speech = { model: "tts-1", voice: voice === "robot" ? status.robot : "default", input: text, response_format: "wav" };
      if (language === "en") speech.language = "en";
      const audio = await request("/v1/audio/speech", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(speech),
      }, signal);
      if (!/^audio\//i.test(audio.headers.get("content-type") || "") || !audio.body)
        throw failure("VoiceStudio returned an invalid audio response.", 502);
      const wav = await readLimited(audio.body, 24 * 1024 * 1024);
      if (!wav.length) throw failure("VoiceStudio returned empty audio.", 502);
      res.writeHead(200, { "Content-Type": "audio/wav", "Cache-Control": "no-store" });
      res.end(wav);
    } catch (err) {
      if (!res.destroyed && !res.headersSent) json(res, { error: err.message }, err.status || 502);
    } finally { res.off("close", cancel); }
  };
}

export const handleVoiceRequest = createVoiceHandler();
