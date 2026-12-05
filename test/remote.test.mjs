import test from "node:test";
import assert from "node:assert/strict";
import https from "node:https";
import { mkdtemp,rm } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

test("phone pairing, restricted actions, mode switching and revocation",async t=>{
  process.env.NEXUS_DATA=await mkdtemp(path.join(os.tmpdir(),"nexus-phone-"));
  process.env.NEXUS_LOCAL_GATEWAY_URL="http://127.0.0.1:1/v1";
  const {db,one,run}=await import("../lib/storage.mjs");
  const {createRemote}=await import("../lib/remote.mjs");
  const remote=createRemote({allowLoopback:true});
  t.after(async()=>{await remote.stop();db.close();await rm(process.env.NEXUS_DATA,{recursive:true,force:true});});
  assert.equal(remote.status().enabled,false);
  const project=one("SELECT id FROM projects").id;
  run("INSERT INTO sessions VALUES(?,?,?,?,?,?)","fixture-chat",project,"UI fixtures","jarvis","[]",0);
  const paired=await remote.start({address:"127.0.0.1"});
  assert.match(paired.code,/^\d{8}$/);
  assert.match(paired.qr,/^data:image\/png/);
  let cookie="";
  function request(route,body,headers={}){
    return new Promise((resolve,reject)=>{
      const req=https.request(paired.url+route,{
        method:body?"POST":"GET",agent:false,rejectUnauthorized:false,
        headers:{"Content-Type":"application/json","X-Nexus-Phone":"1",cookie,...headers}},
        res=>{
          assert.equal(res.socket.getPeerCertificate().fingerprint256,paired.fingerprint);
          const chunks=[];res.on("data",b=>chunks.push(b));res.on("end",()=>resolve({text:Buffer.concat(chunks).toString(),status:res.statusCode,cookie:res.headers["set-cookie"]?.[0]}));
        });
      req.on("error",reject);req.end(body?JSON.stringify(body):undefined);
    });
  }
  assert.equal((await request("phone/state")).status,401);
  assert.match((await request("")).text,/Pair with/);
  assert.equal((await request("phone/pair",{code:paired.code},{origin:"https://other.test"})).status,403);
  const link=await request("phone/pair",{code:paired.code});assert.equal(link.status,200);
  assert.match(link.cookie,/HttpOnly/);cookie=link.cookie.split(";")[0];
  assert.equal((await request("phone/pair",{code:paired.code})).status,401);
  assert.match((await request("phone/project?id="+project)).text,/UI fixtures/);
  assert.equal((await request("api/state")).status,404);
  assert.equal((await request("phone/mode",{mode:"ultron"})).status,200);
  assert.equal(remote.view().command.mode,"ultron");
  assert.deepEqual(JSON.parse((await request("phone/chat?id=fixture-chat")).text),{messages:[],active:false});
  assert.equal((await request("phone/stop-chat",{id:"fixture-chat"})).status,200);
  remote.rotate();assert.equal((await request("phone/state")).status,401);
  for(let i=0;i<6;i++)await request("phone/pair",{code:"invalid"});
  assert.equal((await request("phone/pair",{code:remote.status().code})).status,429);
  await remote.stop();assert.equal(remote.status().enabled,false);
  await assert.rejects(request("phone/state"));
});
