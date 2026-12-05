import test from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { publicAddress, publicURL, pageText } from "../lib/research.mjs";

test("reader accepts public HTTPS pages and extracts readable text", () => {
  for(const url of ["https://127.1", "http://example.org","https://localhost","https://192.168.1.1","https://example.org:9999","https://a:b@example.org","https://[::1]"]) {
    assert.throws(()=>publicURL(url));
  }
  for(const ip of ["10.2.3.4","169.254.169.254","100.64.2.1","172.25.0.1","0.0.0.0","::ffff:127.0.0.1","239.2.2.3"]) assert.equal(publicAddress(ip),false);
  assert.equal(publicURL("https://example.org/path").hostname,"example.org");
  assert.equal(pageText("<nav>unrelated</nav><script>remove me</script><p>Fish &amp; chips</p><p>&#x3bb;</p>"),"Fish & chips\nλ");
});

test("file import, archive and mission-to-chat handoff preserve project boundaries", async t=>{
  const dir=await mkdtemp(path.join(os.tmpdir(),"nexus-workbench-"));
  process.env.NEXUS_DATA=dir;
  process.env.NEXUS_LOCAL_GATEWAY_URL="http://127.0.0.1:1/v1";
  const {db,one,run,uid,contextFor}=await import("../lib/storage.mjs");
  const {projectPath,zipFiles,saveProjectFiles}=await import("../lib/builds.mjs");
  const {continueMission}=await import("../lib/handoff.mjs");
  t.after(async()=>{db.close();await rm(dir,{recursive:true,force:true});});
  const p=one("SELECT id FROM projects").id, other=uid();
  run("INSERT INTO projects VALUES (?,?,?)",other,"Other",0);
  const files=[{path:"src/hello.js",content:"let café=1"},{path:"README.md",content:"Usage"}];
  saveProjectFiles(p,files);saveProjectFiles(p,[{...files[0],content:"let café=2"}]);
  assert.equal(one("SELECT count(*) AS n FROM library WHERE project=?",p).n,2);
  assert.equal(one("SELECT body FROM library WHERE title=?",files[0].path).body,"let café=2");
  assert.throws(()=>saveProjectFiles(p,[...files,{path:"../bad",content:"abc"}]));
  for(const f of ["x\\y","A:/x","..","CON.txt","a//b",".env"])assert.throws(()=>projectPath(f));
  const zip=zipFiles(files);
  assert.equal(zip.readUInt32LE(),0x04034b50);assert.equal(zip.readUInt32LE(zip.length-22),0x06054b50);
  const end=zip.length-22;const central=zip.readUInt32LE(end+16);assert.equal(zip.readUInt32LE(central),0x02014b50);
  assert.equal(zip.readUInt16LE(end+10),2);
  const id=uid(), model={provider:"local",model:"fixture"};
  const roles={lead:model,friday:{...model,model:"two"},veronica:model,review:model};
  run("INSERT INTO mission_runs VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",id,p,null,"Build brief","ultron",JSON.stringify(roles),"[]","","done",1,1,"",JSON.stringify([{key:"review",agent:"Ultron",output:"Reviewed successfully",status:"done"}]),"[]","[]");
  const before=continueMission(id),after=continueMission(id);
  assert.deepEqual(before,after);
  const session=one("SELECT * FROM sessions WHERE id=?",before.id);
  assert.equal(session.project,p);assert.equal(JSON.parse(session.team).length,2);
  assert.match(one("SELECT body FROM messages WHERE session=?",before.id).body,/Reviewed successfully/);
  assert.match(contextFor(session,"Continue",{includeLatest:true})[0].content,/Reviewed successfully/);
  assert.doesNotMatch(contextFor({project:other,id:""},"Continue")[0].content,/Reviewed successfully|hello.js/);
});
