// Optional interactive integration test. Set PLAYWRIGHT_CORE to a playwright-core installation.
import assert from "node:assert/strict";
import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { createRequire } from "node:module";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || "playwright-core");
const dir=await mkdtemp(path.join(os.tmpdir(),"nexus-browser-"));
const provider=http.createServer(async(req,res)=>{
  const buf=[];for await(const b of req)buf.push(b);
  res.setHeader("content-type","application/json");
  if(req.url.endsWith("/models"))return res.end(JSON.stringify({data:[{id:"fixture"}]}));
  const request=JSON.parse(Buffer.concat(buf));
  if(request.tools) {
    const wrote=request.messages.some(m=>m.role==="tool");
    const message=wrote ? {content:"Updated the imported notes."} : {content:null,tool_calls:[{
      id:"write_notes",type:"function",function:{name:"write_file",arguments:JSON.stringify({path:"notes.md",content:"Revised project notes"})}
    }]};
    return res.end(JSON.stringify({choices:[{message,finish_reason:wrote?"stop":"tool_calls"}]}));
  }
  const build=request.messages[0].content.includes("in the build stage");
  const content=build?JSON.stringify({summary:"Built fixture site",checkEntry:"check.py",files:[
    {path:"index.html",content:'<html><body><button id="tap">Click</button><script type="module" src="./app.js"></script></body></html>'},
    {path:"app.js",content:'document.querySelector("#tap").onclick = event => event.target.textContent = "Working";'},
    {path:"check.py",content:'from pathlib import Path\nassert "tap" in Path("index.html").read_text()\nprint("Verified generated entry")'},
  ]}):"Fixture stage response.";
  res.end(JSON.stringify({choices:[{message:{content}}]}));
});
const portProbe=http.createServer();portProbe.listen(0,"127.0.0.1");await once(portProbe,"listening");
const port=portProbe.address().port;await new Promise(r=>portProbe.close(r));
provider.listen(0,"127.0.0.1");await once(provider,"listening");
const server=spawn(process.execPath,["server.mjs"],{env:{...process.env,NEXUS_DATA:dir,PORT:String(port),NEXUS_LOCAL_GATEWAY_URL:"http://127.0.0.1:"+provider.address().port+"/v1"},windowsHide:true,stdio:["ignore","pipe","inherit"]});
let browser;
try {
  await Promise.race([once(server.stdout,"data"),once(server,"exit").then(()=>{throw Error("Server startup failed.");})]);
  browser=await chromium.launch({channel:process.env.BROWSER_CHANNEL||"msedge",headless:true});
  const page=await browser.newPage({viewport:{width:1370,height:900}});
  page.setDefaultTimeout(10000);
  const uiErrors=[];page.on("pageerror",error=>uiErrors.push(error.message));
  const base="http://127.0.0.1:"+port;
  await page.goto(base);
  await page.locator("#core").waitFor();
  const canvas=page.locator("#core");
  const first=await canvas.evaluate(c=>c.toDataURL());
  await delay(400);assert.notEqual(await canvas.evaluate(c=>c.toDataURL()),first);
  if(process.env.NEXUS_SCREENSHOTS)await page.screenshot({path:path.join(process.env.NEXUS_SCREENSHOTS,"jarvis.png")});
  await page.locator('[data-act=mode][data-id=ultron]').click();
  await page.waitForFunction(()=>document.documentElement.dataset.operator==="ultron");
  const other=await canvas.evaluate(c=>c.toDataURL());await delay(500);assert.notEqual(await canvas.evaluate(c=>c.toDataURL()),other);
  if(process.env.NEXUS_SCREENSHOTS)await page.screenshot({path:path.join(process.env.NEXUS_SCREENSHOTS,"ultron.png")});
  await page.locator('[data-act=motion]').click();const paused=await canvas.evaluate(c=>c.toDataURL());await delay(200);assert.equal(await canvas.evaluate(c=>c.toDataURL()),paused);
  await page.locator('[data-act=motion]').click();
  await page.locator('button[data-page="missions"]').first().click();
  await page.locator("#mission-brief").fill("Build the browser verification page");
  await page.locator('[data-role="lead"] [data-model]').fill("fixture");
  if(process.env.NEXUS_TEST_DOCKER==="1") await page.locator('[name="runCheck"]').check();
  await page.locator("#mission-form [type=submit]").click();
  await page.locator("[data-build-open]").waitFor();
  if(process.env.NEXUS_TEST_DOCKER==="1") await page.locator(".run-checks").getByText(/Verified generated entry/).waitFor({timeout:30000});
  await page.locator("[data-build-open]").click();
  await page.getByRole("button",{name:"Run web preview"}).click();
  const tap=page.frameLocator(".build-output iframe").locator("#tap");
  await tap.click();assert.equal(await tap.textContent(),"Working");
  const download=await Promise.all([page.waitForEvent("download"),page.getByText("Download ZIP",{exact:true}).click()]);
  assert.ok(download[0].suggestedFilename().endsWith(".zip"));
  await page.getByRole("button",{name:"Close build workspace"}).click();
  await page.locator("[data-continue]").click();await page.locator("#prompt").waitFor();
  assert.match(await page.locator("#history").innerText(),/Mission handoff/i);
  await page.locator("#prompt").fill("Continue with the lead");await page.locator("#send").click();
  await page.getByText("Continue with the lead",{exact:true}).waitFor();
  if(process.env.NEXUS_TEST_PHONE==="1"){
    await page.goto(base+"/#dashboard");
    await page.locator("[data-act=phone]").first().click();
    await page.locator("[data-link=start]").click();
    await page.locator(".pair-digits").waitFor();
    const remoteUrl=await page.locator(".pair-address a").getAttribute("href");
    const code=(await page.locator(".pair-digits").innerText()).replace(/\s/g,"");
    const mobile=await browser.newPage({viewport:{width:390,height:844},ignoreHTTPSErrors:true});
    mobile.on("pageerror",error=>uiErrors.push(error.message));
    await mobile.goto(remoteUrl);await mobile.locator("#pair-code").fill(code);await mobile.locator("#pair-button").click();
    await mobile.locator("#console").waitFor();
    await page.locator('button[aria-label="Close dialog"]').click();
    await mobile.locator("button[data-mode=jarvis]").click();
    await page.waitForFunction(()=>document.documentElement.dataset.operator==="jarvis");
    await mobile.locator("#message").fill("Phone verification");await mobile.locator("#send").click();
    await mobile.getByText("Phone verification",{exact:true}).waitFor();
    await mobile.locator("#mission-view").click();await mobile.locator("#mission-detail details").first().waitFor();
    assert.equal(await mobile.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
    await mobile.locator("#disconnect").click();await mobile.locator("#pair-panel").waitFor();await mobile.close();
    await page.locator("[data-act=phone]").first().click();await page.locator("[data-link=stop]").click();
    await page.locator("[data-link=start]").waitFor();await page.locator('button[aria-label="Close dialog"]').click();
    console.log("Verified phone pairing, desktop mode switching, mobile message delivery, mission progress, disconnect and stop.");
  }
  await page.goto(base+"/#tools");await page.getByRole("button",{name:"Project files",exact:true}).click();
  await page.locator('input[type="file"]:not([webkitdirectory])').setInputFiles({name:"notes.md",mimeType:"text/plain",buffer:Buffer.from("Project notes")});
  await page.locator("#bench-import").click();await page.getByText("Available in Memory vault and future missions.").waitFor();
  await page.goto(base+"/#missions");
  await page.getByLabel("Veronica’s build engine").selectOption("deepseek-harness");
  await page.locator("#mission-brief").fill("Revise the imported notes.");
  await page.locator("#mission-form [type=submit]").click();
  await page.locator("[data-continue]").waitFor();
  if(!await page.locator('[data-stage="build"]').evaluate(node=>node.open))
    await page.locator('[data-stage="build"] > summary').click();
  await page.getByText("Modified · notes.md",{exact:true}).click();
  await page.locator(".harness-change pre").filter({hasText:"Revised project notes"}).waitFor();
  assert.equal(await page.locator(".harness-change pre").first().textContent(),"Project notes");
  console.log("Verified DeepSeek Harness selection, an imported-file edit and its before/after review in the browser.");
  await page.setViewportSize({width:390,height:844});
  for(const dest of ["dashboard","missions","tools"]) {
    await page.goto(base+"/#"+dest);await page.waitForFunction(()=>document.querySelector("main").textContent.trim().length>5);
    assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth),true,"Mobile overflow on "+dest);
  }
  assert.deepEqual(uiErrors,[]);console.log("Verified animated dashboard, role assignment, mission stages, module-backed web preview, ZIP, chat handoff, source import and mobile layout.");
} finally {
  await browser?.close();
  const stopped=server.exitCode===null ? once(server,"exit") : Promise.resolve();
  server.kill();await stopped;provider.closeAllConnections();await new Promise(r=>provider.close(r));
  await rm(dir,{recursive:true,force:true});
}
