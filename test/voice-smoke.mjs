// Optional verification with a saved Robot voice and the installed local Whisper engine.
import http from "node:http";
import assert from "node:assert/strict";
import {handleVoiceRequest,closeVoiceBridge} from "../lib/voice.mjs";
const server=http.createServer((req,res)=>handleVoiceRequest(req,res,req.url));
await new Promise(ok=>server.listen(0,"127.0.0.1",ok));
const origin="http://127.0.0.1:"+server.address().port+"/api/voice/";
async function call(route,body,type){
  const start=Date.now();
  const r=await fetch(origin+route,{method:"POST",headers:{"X-Nexus-Client":"workspace","Content-Type":type},body});
  if(!r.ok)throw Error(route+" failed: "+await r.text());
  console.log(route,((Date.now()-start)/1000).toFixed(1)+" s");
  return r;
}
try{
  const status=await(await call("start","{}","application/json")).json();
  assert.ok(status.robot && status.whisper);
  const speech=await call("speak",JSON.stringify({voice:"robot",language:"en",text:"The test signal is clear."}),"application/json");
  const audio=Buffer.from(await speech.arrayBuffer());
  assert.equal(audio.toString("ascii",0,4),"RIFF");
  const {text}=await(await call("transcribe",audio,"audio/wav")).json();
  assert.match(text,/signal/i);
  console.log("Local Whisper decoded Robot:",text);
} finally {
  server.closeAllConnections();
  await new Promise(ok=>server.close(ok));
  await closeVoiceBridge();
}
