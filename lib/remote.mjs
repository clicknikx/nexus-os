import https from "node:https";
import os from "node:os";
import path from "node:path";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomInt, randomBytes, timingSafeEqual, X509Certificate } from "node:crypto";
import QRCode from "qrcode";
import { all, one } from "./storage.mjs";
import { active, startTurn } from "./chat.mjs";
import { withHandles } from "../public/participants.js";
import { stopMission } from "./missions.mjs";

const privateIp = ip => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
function interfaces() {
  return Object.entries(os.networkInterfaces()).flatMap(([name,rows])=> (rows||[])
    .filter(r=>r.family==="IPv4" && !r.internal && privateIp(r.address))
    .map(r=>({name,address:r.address}))).sort((a,b)=>Number(/virtual|docker|wsl|vethernet/i.test(a.name))-Number(/virtual|docker|wsl|vethernet/i.test(b.name)));
}
async function identity(address) {
  const dir=await mkdtemp(path.join(os.tmpdir(),"nexus-pair-"));
  try {
    const key=path.join(dir,"key.pem"), cert=path.join(dir,"cert.pem");
    const gitSSL=path.join(process.env.ProgramFiles||"C:/Program Files","Git/usr/bin/openssl.exe");
    const ssl=process.platform==="win32" && existsSync(gitSSL)?gitSSL:"openssl";
    await promisify(execFile)(ssl,["req","-x509","-newkey","rsa:2048","-nodes","-days","2","-sha256","-subj","/CN=Nexus Phone Remote","-addext","subjectAltName=IP:"+address,"-keyout",key,"-out",cert],{windowsHide:true,timeout:15000}).catch(()=>{throw Error("Install OpenSSL or Git for Windows to create the phone link certificate.");});
    return {key:await readFile(key),cert:await readFile(cert)};
  } finally { await rm(dir,{recursive:true,force:true}); }
}
const files = new Map([["/",["remote.html","text/html"]],["/remote.js",["remote.js","text/javascript"]],["/remote.css",["remote.css","text/css"]],["/mark.svg",["mark.svg","image/svg+xml"]]]);
const same = (a,b) => typeof a==="string" && typeof b==="string" && a.length===b.length && /^[a-zA-Z0-9_-]+$/.test(a) && timingSafeEqual(Buffer.from(a),Buffer.from(b));
function problem(status,message){return Object.assign(Error(message),{status});}
async function input(req) {
  if(req.headers["content-type"]?.split(";")[0]!=="application/json" || req.headers["x-nexus-phone"]!=="1")throw problem(403,"Invalid phone request.");
  let size=0;const chunks=[];
  for await(const c of req){size+=c.length;if(size>140000)throw problem(413,"Message is too large.");chunks.push(c);}
  try{return JSON.parse(Buffer.concat(chunks).toString()||"{}");}catch{throw problem(400,"Invalid JSON.");}
}
export function createRemote({allowLoopback=false}={}) {
  let server, address="", port=0, code="", expiry=0, token="", until=0, fingerprint="", qr="", starting=false;
  let mode="jarvis",command=null, sequence=Date.now();
  let attempts=0,lockUntil=0,epoch=0;
  const paired=()=>Boolean(token && until>Date.now());
  const view=()=>({enabled:Boolean(server?.listening),mode,command,paired:paired()});
  const status=()=>({...view(), interfaces:interfaces(),address,port,url:server?.listening?"https://"+address+":"+port+"/":"",code:Date.now()<expiry?code:"",codeExpiresAt:expiry,fingerprint,qr});
  function rotate(){
    if(!server?.listening)throw Error("Start the phone remote first.");
    epoch++;token="";until=0;code=String(randomInt(100000000)).padStart(8,"0");expiry=Date.now()+300000;attempts=0;lockUntil=0;return status();
  }
  const cookie="__Host-nexus-remote";
  function authenticated(req){return paired() && same((req.headers.cookie||"").split(/;\s*/).find(x=>x.startsWith(cookie+"="))?.slice(cookie.length+1),token);}
  const listProjects=()=>all("SELECT id,name FROM projects ORDER BY created");
  const validProject=id=>{if(!one("SELECT id FROM projects WHERE id=?",id))throw problem(404,"Project not found.");};
  const validSession=id=>{if(!one("SELECT id FROM sessions WHERE id=?",id))throw problem(404,"Chat not found.");};
  async function handle(req,res){
    const endpoint=address+":"+port;
    const peer=(req.socket.remoteAddress||"").replace(/^::ffff:/,"");
    const json=(obj,statusCode=200)=>{res.writeHead(statusCode,{"Content-Type":"application/json"});res.end(JSON.stringify(obj));};
    res.setHeader("Cache-Control","no-store");
    res.setHeader("X-Content-Type-Options","nosniff");
    res.setHeader("Referrer-Policy","no-referrer");
    res.setHeader("Content-Security-Policy","default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'");
    try {
      if(req.headers.host!==endpoint || (!privateIp(peer) && !(allowLoopback && peer==="127.0.0.1")) ||
          (req.headers.origin && req.headers.origin!=="https://"+endpoint))throw problem(403,"Use the address shown on the desktop.");
      const u=new URL(req.url,"https://"+endpoint), route=u.pathname, id=u.searchParams.get("id")||"";
      if(req.method==="GET" && files.has(route)){
        const [file,type]=files.get(route);const bytes=await readFile(new URL("../public/"+file,import.meta.url));res.writeHead(200,{"Content-Type":type+"; charset=utf-8"});res.end(bytes);return;
      }
      if(!["POST","GET"].includes(req.method))throw problem(405,"Unsupported request.");
      const gen=epoch;
      const body=req.method==="POST"?await input(req):null;
      if(gen!==epoch)throw problem(409,"Pairing changed. Try again.");
      if(req.method==="POST" && route==="/phone/pair"){
        if(lockUntil>Date.now())throw problem(429,"Too many attempts. Generate a new code on the desktop.");
        if(!code || Date.now()>=expiry)throw problem(401,"Generate a fresh code on the desktop.");
        if(!same(body.code,code)){if(++attempts>=6)lockUntil=expiry;throw problem(401,"That code did not match.");}
        epoch++;code="";expiry=0;token=randomBytes(32).toString("base64url");until=Date.now()+12*3600000;
        res.setHeader("Set-Cookie",cookie+"="+token+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=43200");return json({ok:true});
      }
      if(!authenticated(req))throw problem(401,"Pair this phone with your desktop.");
      if(req.method==="GET"){
        if(route==="/phone/state")return json({mode,projects:listProjects()});
        if(route==="/phone/project"){
          validProject(id);
          return json({sessions:all("SELECT id,title,team FROM sessions WHERE project=? ORDER BY updated DESC LIMIT 150",id).map(s=>({...s,team:withHandles(JSON.parse(s.team)).map(m=>m.handle)})),
            missions:all("SELECT id,substr(brief,1,180) AS brief,status FROM mission_runs WHERE project=? ORDER BY created DESC LIMIT 80",id)});
        }
        if(route==="/phone/chat"){validSession(id);return json({active:active.has(id),messages:all("SELECT role,author,substr(body,-12000) AS body,status FROM messages WHERE session=? ORDER BY rowid DESC LIMIT 32",id).reverse()});}
        if(route==="/phone/mission"){const m=one("SELECT brief,status,stages FROM mission_runs WHERE id=?",id);if(!m)throw problem(404,"Mission not found.");return json({...m,stages:JSON.parse(m.stages).map(s=>({key:s.key,agent:s.agent,status:s.status,output:(s.output||"").slice(-2400)}))});}
      }else{
        if(route==="/phone/disconnect"){token="";until=0;epoch++;res.setHeader("Set-Cookie",cookie+"=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0");return json({ok:true});}
        if(route==="/phone/mode"){
          if(!["ultron","jarvis"].includes(body.mode))throw problem(400,"Choose Jarvis or Ultron.");
          mode=body.mode;command={seq:++sequence,mode};return json({mode});
        }
        if(route==="/phone/send"){validSession(body.id);if(typeof body.text!=="string" || !body.text.trim() || body.text.length>32000)throw problem(400,"Enter a message of up to 32,000 characters.");startTurn(body.id,body.text.trim());return json({ok:true});}
        if(route==="/phone/stop-chat"){validSession(body.id);active.get(body.id)?.abort();return json({ok:true});}
        if(route==="/phone/stop-mission"){stopMission(body.id);return json({ok:true});}
      }
      throw problem(404,"Unknown phone action.");
    } catch(e){if(!res.headersSent)json({error:e.message},e.status||400);}
  }
  async function start({address:chosen,port:requested=0,mode:initial}={}){
    if(server?.listening)return status();
    if(starting)throw Error("Phone remote is starting.");
    const options=interfaces();
    chosen=chosen||options[0]?.address;
    if(!(allowLoopback && chosen==="127.0.0.1") && !options.some(r=>r.address===chosen))throw Error("Connect to Wi-Fi and choose a local network interface.");
    if(!Number.isInteger(requested)||requested<0||requested>65535)throw Error("Invalid phone port.");
    starting=true;const run=++epoch;let srv;
    try{
      const tls=await identity(chosen);if(run!==epoch)throw Error("Pairing cancelled.");
      srv=https.createServer({...tls,minVersion:"TLSv1.2",requestTimeout:15000,headersTimeout:10000},handle);
      srv.maxConnections=24;srv.setTimeout(20000,s=>s.destroy());
      await new Promise((ok,fail)=>{srv.once("error",fail);srv.listen(requested,chosen,()=>{srv.off("error",fail);ok();});});
      const url="https://"+chosen+":"+srv.address().port+"/";const png=await QRCode.toDataURL(url,{margin:3,width:184});
      if(run!==epoch)throw Error("Pairing cancelled.");
      address=chosen;port=srv.address().port;server=srv;qr=png;fingerprint=new X509Certificate(tls.cert).fingerprint256;
      mode=initial?.startsWith("ultron")?"ultron":"jarvis";command=null;return rotate();
    }catch(e){if(srv){srv.close();srv.closeAllConnections();}throw e;}finally{starting=false;}
  }
  async function stop(){
    epoch++;code="";expiry=0;token="";until=0;command=null;qr="";fingerprint="";address="";port=0;
    const srv=server;server=null;
    if(srv){const done=new Promise(r=>srv.close(r));srv.closeAllConnections();await done;}
    return status();
  }
  function setMode(value){if(["jarvis","ultron","ultron-jarvis","jarvis-ultron"].includes(value)){mode=value.startsWith("ultron")?"ultron":"jarvis";}return view();}
  return {start,stop,rotate,status,view,setMode};
}
