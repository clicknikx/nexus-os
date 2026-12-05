import os from "node:os";
import path from "node:path";
import { existsSync, readdirSync } from "node:fs";
import { spawn, execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { randomUUID } from "node:crypto";

const root = process.env.NEXUS_TERNARY_HOME ||
  path.join(os.homedir(), ".gemini", "antigravity", "scratch", "ternary-computer-use");
const python = path.join(root, ".venv", process.platform === "win32" ? "Scripts/python.exe" : "bin/python");
const base = new URL(process.env.NEXUS_TERNARY_URL || "http://127.0.0.1:8000");
if (!["localhost","127.0.0.1","[::1]"].includes(base.hostname) || base.protocol !== "http:" || base.username || base.password)
  throw Error("Use a loopback HTTP address for NEXUS_TERNARY_URL.");
let child, visionProcess, visionError = "", startupError = "", lastFrame, clicking = false;
const modelDir = path.resolve(".nexus/ternary");
const modelFiles = ["Ternary-Bonsai-2-9B-PQ2_0-MTP-Q8_0.gguf", "Ternary-Bonsai-2-9B-mmproj-Q8_0.gguf", "TernaryPilot-v2-Ternary-Bonsai-2-9B-LoRA-F16.gguf"];
function visionRuntime() {
  const runtime = path.join(modelDir, "runtime");
  if (!existsSync(runtime) || !modelFiles.every(name => existsSync(path.join(modelDir,name)))) return null;
  const paths = readdirSync(runtime, {recursive:true}).map(f=>path.join(runtime,f));
  const binary = paths.find(f=>path.basename(f).toLowerCase()==="llama-server.exe");
  if (!binary) return null;
  return {binary, dllPaths:[...new Set(paths.filter(f=>f.endsWith(".dll")).map(f=>path.dirname(f)))]};
}
export async function startVision() {
  const status = await desktopStatus();
  if (!status.online) throw Error("Connect the Ternary gateway first.");
  if (status.vision || visionProcess) return status;
  const runtime = visionRuntime();
  if (!runtime) throw Error("Install the visual locator with install-ternary.ps1 in your Nexus folder.");
  visionError = "";
  const proc = spawn(runtime.binary, ["-m",modelFiles[0],"--mmproj",modelFiles[1],"--lora-scaled",modelFiles[2]+":0",
    "--alias","Ternary-Bonsai-2-9B","--image-max-tokens","1024","-ngl","99","-fa","on","--jinja","-c","8192",
    "--parallel","2","--host","127.0.0.1","--port","8080"], {
      cwd:modelDir,env:{...process.env,Path:[...runtime.dllPaths,process.env.Path || process.env.PATH].join(path.delimiter)},windowsHide:true,stdio:["ignore","ignore","pipe"]
    });
  visionProcess=proc;
  let diagnostic="";
  proc.stderr.on("data",b=>{diagnostic=(diagnostic+b.toString()).slice(-1400);});
  proc.once("error",()=>{visionError="Could not launch the local visual model.";if(visionProcess===proc)visionProcess=null;});
  proc.once("exit",()=>{if(visionProcess===proc){visionProcess=null;visionError="Local model exited. "+diagnostic.slice(-420);}});
  for(let i=0;i<24 && visionProcess;i++){
    await delay(500);
    const info=await desktopStatus();
    if(info.vision)return info;
  }
  return desktopStatus();
}
export async function unloadVision() {
  if (visionProcess) {
    const proc=visionProcess;
    visionProcess=null;
    proc.kill();
  }
  visionError="";
  return desktopStatus();
}
async function call(route, body, timeout = 8000) {
  const res = await fetch(new URL(route,base), {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type":"application/json" }, body: JSON.stringify(body),
    redirect:"error", signal:AbortSignal.timeout(timeout),
  });
  if (!res.ok) throw Error("Ternary returned HTTP " + res.status + ".");
  return res.json();
}
export async function desktopStatus() {
  const installed = existsSync(python) && existsSync(path.join(root,"core","server.py"));
  try {
    const h = await call("/health", undefined, 3500);
    if (h.status !== "online" || !Array.isArray(h.screen_size)) throw Error("Unrecognized Ternary gateway.");
    let localModel = false;
    try { localModel = ["127.0.0.1","localhost","[::1]"].includes(new URL(h.llama_server_url).hostname); } catch {}
    return {installed,online:true,vision:localModel && h.llama_server_connected === true,size:h.screen_size,
      hasWeights:Boolean(visionRuntime()),managedVision:Boolean(visionProcess),visionError};
  } catch {
    return { installed,online:false,vision:false,detail:startupError || "Ternary gateway is offline." };
  }
}
export async function startDesktop() {
  const current = await desktopStatus();
  if (current.online) return current;
  if (!current.installed) throw Error("Ternary gateway installation was not found. Set NEXUS_TERNARY_HOME to its checkout.");
  if (!child) {
    startupError = "";
    const proc = spawn(python, ["-m", "core.server"], {cwd:root,windowsHide:true,stdio:["ignore","ignore","pipe"],
      env:{...process.env,GATEWAY_HOST:"127.0.0.1",GATEWAY_PORT:base.port || "80",
        LLAMA_SERVER_URL:"http://127.0.0.1:8080/v1/chat/completions",PYAUTOGUI_FAILSAFE:"true"}});
    child = proc;
    let stderr = "";
    proc.stderr.on("data", b=> { stderr = (stderr + b).slice(-1200); });
    proc.once("error",()=>{ startupError = "The Ternary Python process could not start."; child = null; });
    proc.once("exit",()=>{ if (child===proc) child=null; startupError = stderr.match(/ModuleNotFoundError: [^\r\n]+/)?.[0] || "The Ternary gateway exited."; });
  }
  for (let i=0;i<12 && child;i++) {
    await delay(350);
    const status = await desktopStatus();
    if (status.online) return status;
  }
  return desktopStatus();
}
process.once("exit",()=>{child?.kill();visionProcess?.kill();});
export async function captureDesktop() {
  await delay(3000);
  const frame = await call("/v1/screenshot", {});
  if (typeof frame.image_base64 !== "string" || frame.image_base64.length > 16000000 ||
      !Number.isInteger(frame.width) || !Number.isInteger(frame.height)) throw Error("Invalid desktop frame.");
  lastFrame = {...frame,token:randomUUID(),created:Date.now()};
  return {token:lastFrame.token,width:frame.width,height:frame.height,image:"data:image/jpeg;base64,"+frame.image_base64};
}
function frameFor(token) {
  if (!lastFrame || lastFrame.token !== token || Date.now()-lastFrame.created > 180000)
    throw Error("Capture a fresh desktop frame first.");
  return lastFrame;
}
export async function locateLabel(image,label) {
  if(process.platform!=="win32" || !label) return null;
  return new Promise(resolve=>{
    const proc=execFile("powershell.exe",["-NoProfile","-NonInteractive","-ExecutionPolicy","Bypass","-File",
      fileURLToPath(new URL("./screen-label.ps1",import.meta.url))],{windowsHide:true,timeout:7000},(err,out)=>{
      if(err)return resolve(null);
      try{const p=JSON.parse(out);resolve(p && Number.isInteger(p.x) && Number.isInteger(p.y) ? p:null);}catch{resolve(null);}
    });
    proc.stdin.on("error",()=>{});proc.stdin.end(JSON.stringify({image,label}));
  });
}
export async function locateDesktop(token, target) {
  const frame = frameFor(token);
  if (typeof target !== "string" || !target.trim() || target.length>200) throw Error("Describe one visible control.");
  const label=target.match(/["“]([^"”]+)["”]/)?.[1] || target.trim();
  const exact=await locateLabel(frame.image_base64,label);
  if(exact) return {...exact,method:"visible text"};
  if (!(await desktopStatus()).vision) throw Error("No unique text match. Load the visual locator to find controls by description.");
  const result = await call("/v1/ground",{target,image_base64:frame.image_base64},60000);
  if (!result.success) throw Error("Ternary could not locate that control.");
  return { x:Math.round(result.norm_x*(frame.width-1)/1000),y:Math.round(result.norm_y*(frame.height-1)/1000),method:"visual model"};
}
export async function clickDesktop({token,x,y}) {
  const frame = frameFor(token);
  if (clicking) throw Error("A click is already scheduled.");
  if (![x,y].every(Number.isInteger) || x<0 || y<0 || x>=frame.width || y>=frame.height) throw Error("Choose a point inside the frame.");
  clicking = true;
  lastFrame = null;
  try {
    await delay(3000);
    const health = await desktopStatus();
    if (!health.online || !health.size.every((v,i)=>v === [frame.width,frame.height][i])) throw Error("Display changed. Capture again.");
    const result = await call("/v1/action",{action:"click",pixel_x:x,pixel_y:y});
    if (!result.success) throw Error("Ternary could not click this point.");
    return {x,y};
  } finally { clicking=false; }
}
