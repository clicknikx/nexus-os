const element = (tag, text="") => Object.assign(document.createElement(tag),{textContent:text});
async function destination(root,path,create) {
  const parts=path.split("/"), filename=parts.pop();
  for(const part of parts) root=await root.getDirectoryHandle(part,{create});
  return root.getFileHandle(filename,{create});
}
async function inspectDestination(root,path) {
  try {
    const handle=await destination(root,path,false);
    return {handle,file:await handle.getFile()};
  } catch(error) {if(error.name==="NotFoundError")return null;throw error;}
}
async function api(route, body) {
  const r=await fetch("/api/"+route,body?{method:"POST",headers:{"Content-Type":"application/json","X-Nexus-Client":"workspace"},body:JSON.stringify(body)}:{});
  if(!r.ok) throw Error((await r.json()).error);
  return r.json();
}
document.addEventListener("click",async event=>{
  const trigger=event.target.closest?.("[data-build-open]");
  if(!trigger) return;
  const dialog=element("dialog");dialog.className="build-dialog";dialog.setAttribute("aria-label","Build files and execution");
  dialog.innerHTML='<div class="build-head"><div><small>VERONICA / OUTPUT</small><h2>Build workspace</h2></div><button type="button" aria-label="Close build workspace" class="subtle">Close</button></div><p role="status">Loading files…</p><div class="build-content"></div>';
  document.body.append(dialog);dialog.showModal();
  dialog.querySelector("button").onclick=()=>dialog.close();
  dialog.addEventListener("close",()=>{dialog.remove();trigger.focus();},{once:true});
  const status=dialog.querySelector("[role=status]"), content=dialog.querySelector(".build-content");
  try {
    const id=trigger.dataset.buildOpen, mission=await api("mission?id="+encodeURIComponent(id));
    if(!dialog.isConnected) return;
    if(!mission.artifacts.length){status.textContent="This build has no files.";return;}
    const eid=encodeURIComponent(id);
    const select=element("select");select.setAttribute("aria-label","Build file");
    for(const f of mission.artifacts) {const opt=element("option",f.path);opt.value=f.id;select.append(opt);}
    const first=mission.artifacts.find(f=>/(^|\/)index\.html?$/i.test(f.path)) || mission.artifacts.find(f=>/\.html?$/i.test(f.path));
    if(first)select.value=first.id;
    const row=element("div");row.className="bench-actions";content.append(select,row);
    const button=(label,fn)=>{const b=element("button",label);b.className="subtle";b.onclick=async()=>{
      b.disabled=true;try{await fn();}catch(err){status.textContent=err.message;}finally{b.disabled=false;}
    };row.append(b);return b;};
    const output=element("div");output.className="build-output";content.append(output);
    const file=()=>mission.artifacts.find(f=>f.id===select.value);
    const download=(f)=>"/api/artifact?mission="+eid+"&id="+encodeURIComponent(f.id);
    let view=0;
    async function source() {
      const seq=++view, f=file();output.replaceChildren();status.textContent="Reading "+f.path+"…";
      const r=await fetch(download(f));if(!r.ok)throw Error("File could not be read.");
      const text=await r.text();if(seq!==view)return;output.append(element("pre",text));status.textContent=f.path+" · "+f.size+" bytes";
    }
    button("View source",source);
    const previewEntry=()=>/\.html?$/i.test(file().path) ? file().path :
      mission.previewEntries?.find(p=>/(^|\/)index\.html?$/i.test(p)) || mission.previewEntries?.[0];
    const preview=button("Run web preview",()=>{
      view++;const f={path:previewEntry()},frame=element("iframe");
      frame.title="Preview of "+f.path;frame.setAttribute("sandbox","allow-scripts");frame.referrerPolicy="no-referrer";
      frame.src="/preview/"+eid+"/"+f.path.split("/").map(encodeURIComponent).join("/");
      output.replaceChildren(frame);status.textContent="Running "+f.path+" in an isolated browser frame.";
    });
    const execute=button("Run in container",async()=>{
      const seq=++view,f=file();output.replaceChildren();status.textContent="Executing "+f.path+" in a disposable container…";
      const result=await api("build/run",{id,file:f.id});if(view!==seq)return;
      status.textContent=result.ok?"Process completed.":"Process failed.";
      output.append(element("pre",result.output||"(no output)"));
    });
    const harness=mission.stages.some(s=>s.engine==="deepseek-harness");
    const link=element("a",harness?"Download changed files (ZIP)":"Download ZIP");link.className="subtle";link.href="/api/build.zip?id="+eid;link.download="";row.append(link);
    if (window.showDirectoryPicker) button("Apply to folder",async()=>{
      let folder;
      try { folder=await window.showDirectoryPicker({mode:"readwrite",id:"nexus-build-target"}); }
      catch(e){if(e.name==="AbortError")return;throw e;}
      const seq=++view;
      output.replaceChildren();status.textContent="Comparing build files with "+folder.name+"…";
      const list=element("div");list.className="bench-files";
      const changes=[];
      for(const artifact of mission.artifacts){
        const response=await fetch(download(artifact));if(!response.ok)throw Error("Could not read "+artifact.path);
        const text=await response.text(), old=await inspectDestination(folder,artifact.path);
        const oldText=old && old.file.size<=1000000 ? await old.file.text() : null;
        if(seq!==view || !dialog.isConnected)return;
        if(old && oldText===text)continue;
        const baseline=mission.stages.find(s=>s.key==="build")?.changes?.find(c=>c.path===artifact.path);
        let conflict=false;
        if(baseline && old){
          const digest=oldText===null ? null : await crypto.subtle.digest("SHA-256",new TextEncoder().encode(oldText));
          conflict=!digest || Array.from(new Uint8Array(digest),byte=>byte.toString(16).padStart(2,"0")).join("")!==baseline.originalHash;
        } else if(baseline?.kind==="Modified") conflict=true;
        const label=element("label"), box=element("input");box.type="checkbox";box.checked=!conflict;
        label.append(box,document.createTextNode((old?"Update   ":"Create   ")+artifact.path+
          (conflict?" · Destination differs from the imported version":"")));
        list.append(label);changes.push({path:artifact.path,text,old,box});
      }
      output.replaceChildren(list);
      if(!changes.length){status.textContent="All files in "+folder.name+" already match this build.";return;}
      status.textContent="Choose which changes to write to "+folder.name+".";
      const apply=element("button","Write selected files");apply.className="primary";output.append(apply);
      apply.onclick=async()=>{
        apply.disabled=true;let written=0;
        try {
          for(const c of changes.filter(f=>f.box.checked)){
            const now=await inspectDestination(folder,c.path);
            if(Boolean(now)!==Boolean(c.old) || (now && (now.file.size!==c.old.file.size || now.file.lastModified!==c.old.file.lastModified)))
              throw Error(c.path+" changed since the comparison. Choose the folder again to compare.");
            const handle=now?.handle || await destination(folder,c.path,true);
            const stream=await handle.createWritable();
            try {await stream.write(c.text);await stream.close();}
            catch(error){await stream.abort().catch(()=>{});throw error;}
            written++;c.box.checked=false;c.box.disabled=true;
          }
          status.textContent=written+" files written to "+folder.name+".";
        } catch(e){status.textContent=written+" files written. "+e.message;}
        finally{apply.disabled=!changes.some(c=>!c.box.disabled);}
      };
    });
    const save=button("Save files to project",async()=>{
      const files=mission.artifacts.length;
      if(!window.confirm("Add "+files+" build files to this project's memory? Existing files with matching paths will be updated.")) return;
      const r=await api("build/save",{id});status.textContent=r.count+" files saved for future chats and missions.";
    });
    save.title="Update project memory with all files from this build.";
    select.onchange=()=>{
      preview.hidden=!previewEntry();execute.hidden=!/\.(?:js|mjs|cjs|py)$/i.test(file().path);
      source().catch(e=>status.textContent=e.message);
    };select.onchange();
  } catch(e) {status.textContent=e.message;}
});
