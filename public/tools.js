const panels = [
  ["reader","Research browser"], ["files","Project files"], ["desktop","Computer use"]
];
export function toolsPage() {
  return '<div class="heading"><div><h1>Workbench</h1><p>Bring sources, project code, and your desktop into the workspace.</p></div></div>' +
    '<section class="bench" id="workbench"><div class="bench-nav" aria-label="Workbench views">' +
    panels.map(([id,title],i)=>'<button type="button" data-view="'+id+'" aria-pressed="'+(!i)+'">'+title+'</button>').join("") +
    '</div><section class="bench-panel" id="bench-content"></section></section>';
}
const fileExtensions = /\.(?:[cm]?[jt]sx?|html?|css|scss|less|json|ya?ml|toml|ini|xml|md|txt|py|rs|go|java|kt|c|cpp|h|hpp|cs|swift|rb|php|vue|svelte|sql|sh|bat|ps1|dart)$/i;
const skipParts = /(?:^|\/)(?:\.([^/]+)|node_modules|dist|build|vendor|coverage|__pycache__)(?:\/|$)/i;
const projectViews = new Map();
export function mountTools({project,api,notify}) {
  const root = document.querySelector("#workbench");
  if (!root) return;
  const content = root.querySelector("#bench-content");
  const memory = projectViews.get(project) || {view:"reader",history:[]};
  projectViews.set(project,memory);
  let epoch = 0, snapshot, point;
  const $ = q=>content.querySelector(q);
  const el = (tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
  const note = text=>{const p=$("[data-status]"); if(p) p.textContent=text;};
  function choose(view) {
    epoch++; memory.view = view; snapshot=null; point=null;
    for(const b of root.querySelectorAll("[data-view]")) b.setAttribute("aria-pressed",String(b.dataset.view===view));
    content.replaceChildren();
    if (view==="reader") reader();
    if (view==="desktop") desktop();
    if (view==="files") files();
  }
  for(const b of root.querySelectorAll("[data-view]")) b.onclick=()=>choose(b.dataset.view);
  function handler(button, work) {
    const current = epoch;
    return async event=>{
      event?.preventDefault();
      button.disabled=true;
      try { await work(()=>root.isConnected && epoch===current); }
      catch(e) { if(root.isConnected && epoch===current) note(e.message); }
      finally { button.disabled=false; }
    };
  }
  function reader() {
    content.innerHTML = '<h2>Research browser</h2><p>Open a public HTTPS page or search for sources. Prefix a search with <code>github:</code> to find repositories.</p>' +
      '<form class="bench-line"><input aria-label="URL or search" placeholder="Paste a URL or search a topic" maxlength="2048" required><button class="primary">Explore</button></form>' +
      '<p data-status role="status"></p><div class="bench-results"></div><article class="bench-reader" hidden></article><div class="bench-history"></div>';
    const form=$("form"), input=$("input"), results=$(".bench-results"), article=$("article");
    function showPage(source) {
      article.hidden=false;article.replaceChildren(el("h3",source.title));
      const link=el("a",source.url);link.href=source.url;link.target="_blank";link.rel="noopener noreferrer";article.append(link,el("pre",source.text));
      const save=el("button","Save source to project"); save.className="subtle";article.append(save);
      save.onclick=handler(save,async alive=>{
        await api("library",{kind:"file",project,title:source.title.slice(0,160),body:source.url+"\n\n"+source.text});
        if(alive()) notify("Source saved to project memory.");
      });
    }
    function history() {
      const h=$(".bench-history");h.replaceChildren();
      if(!memory.history.length) return;
      h.append(el("h3","Recently read"));
      for(const s of memory.history) {
        const b=el("button",s.title);b.className="subtle";b.onclick=()=>{input.value=s.url;showPage(s);};h.append(b);
      }
    }
    async function read(url,alive) {
      note("Reading page…");
      const s=await api("research/read",{url});
      if (!alive()) return;
      memory.history=[s,...memory.history.filter(p=>p.url!==s.url)].slice(0,6);
      showPage(s);history();note("Page loaded.");
    }
    form.onsubmit=handler(form.querySelector("button"),async alive=>{
      results.replaceChildren();article.hidden=true;
      const value=input.value.trim();
      if(/^https?:\/\//i.test(value)) return read(value,alive);
      note("Searching…");
      const {engine,results:rows}=await api("research/search",{query:value});
      if (!alive()) return;
      note(rows.length+" results from "+engine);
      for(const r of rows) {
        const b=el("button",r.title);b.className="bench-result";b.append(el("small",r.url),el("span",r.text));
        b.onclick=handler(b,async visible=>{input.value=r.url;await read(r.url,visible);});results.append(b);
      }
    });
    if(memory.history[0]) showPage(memory.history[0]);history();
  }
  function files() {
    content.innerHTML='<h2>Project files</h2><p>Import source files for Friday and Veronica. Review the selection before adding it to project memory. Matching paths update existing project files.</p>' +
      '<div class="bench-file-pickers"><label class="subtle">Choose a folder<input type="file" webkitdirectory multiple></label><label class="subtle">Choose files<input type="file" multiple></label></div>' +
      '<p data-status role="status"></p><div class="bench-files"></div><button class="primary" id="bench-import" disabled>Import selected files</button>';
    let selection=[];
    const submit=$("#bench-import"), rows=$(".bench-files");
    const checked=()=>selection.filter(f=>f.box.checked);
    function update() {
      const chosen=checked(), size=chosen.reduce((n,f)=>n+f.file.size,0);
      submit.disabled=!chosen.length || chosen.length>120 || size>800000;
      note(chosen.length+" files selected · "+Math.ceil(size/1024)+" KB. Limit 120 files and 780 KB per import.");
    }
    for(const picker of content.querySelectorAll("input")) picker.onchange=()=>{
      selection=[];rows.replaceChildren();
      for(const f of picker.files) {
        const path=f.webkitRelativePath ? f.webkitRelativePath.split("/").slice(1).join("/") : f.name;
        if(path.length>160 || !fileExtensions.test(path) || skipParts.test(path) || f.size>200000 || /(?:^|\/)(?:credentials|secrets|service-account)(?:[.-]|$)/i.test(path)) continue;
        const label=el("label",""), box=el("input","");box.type="checkbox";box.checked=selection.length<120;box.onchange=update;
        selection.push({file:f,path,box});label.append(box,document.createTextNode(path));rows.append(label);
      }
      update(); if(!selection.length) note("No supported source files in that selection.");
    };
    submit.onclick=handler(submit,async alive=>{
      const selected=checked();
      const files=await Promise.all(selected.map(async f=>({path:f.path,content:await f.file.text()})));
      const {count}=await api("project/files",{project,files});
      if (alive()) { notify(count+" project files imported.");note("Available in Memory vault and future missions."); }
    });
    note("Select a folder or individual text and code files.");
  }
  function desktop() {
    content.innerHTML='<h2>Ternary Computer Use</h2><p>Capture your primary display and choose a control. You have three seconds to switch to the target window for each capture or click.</p>' +
      '<div class="bench-actions"><button class="subtle" data-start>Connect gateway</button><button class="subtle" data-health>Check status</button><button class="subtle" data-vision hidden>Load visual locator</button><button class="primary" data-capture disabled>Capture in 3s</button></div>' +
      '<p data-status role="status"></p><div class="bench-monitor" hidden><button class="bench-screen" type="button" aria-label="Select screen coordinates"><img alt="Captured primary display"><i hidden></i></button>' +
      '<form class="bench-line"><input aria-label="Describe a visible control" maxlength="200" placeholder="Describe a visible control"><button class="subtle">Locate with Ternary</button></form>' +
      '<button class="subtle" data-click disabled>Click selected point in 3s</button></div>';
    const cap=$("[data-capture]"), start=$("[data-start]"), health=$("[data-health]"), screen=$(".bench-screen"), img=$("img"), dot=$("i"), click=$("[data-click]"), form=$("form");
    let vision=false,managedVision=false;
    const visual=$("[data-vision]");
    function status(info) {
      vision=info.vision;cap.disabled=!info.online;start.hidden=info.online || !info.installed;
      managedVision=info.managedVision;visual.hidden=!info.online || (vision && !managedVision);
      visual.textContent=managedVision?"Unload visual locator":"Load visual locator";
      note(info.online ? "Desktop connected · "+(vision?"visual locator ready":info.visionError || (managedVision?"visual locator loading":"manual point selection available")) : info.detail);
    }
    visual.onclick=handler(visual,async alive=>{note(managedVision?"Releasing visual model…":"Loading visual locator on GPU…");const info=await api("desktop/vision",{unload:managedVision});if(alive())status(info);});
    health.onclick=handler(health,async alive=>{const info=await api("desktop"); if(alive())status(info);});
    start.onclick=handler(start,async alive=>{note("Starting local Ternary gateway…");const info=await api("desktop/start",{});if(alive())status(info);});
    function select(x,y) {
      point={x,y};dot.hidden=false;dot.style.left=100*x/snapshot.width+"%";dot.style.top=100*y/snapshot.height+"%";
      click.disabled=false;click.textContent="Click ("+x+", "+y+") in 3s";
    }
    cap.onclick=handler(cap,async alive=>{
      note("Switch to the target window now. Capturing in three seconds…");
      const s=await api("desktop/capture",{});if(!alive())return;
      snapshot=s;point=null;dot.hidden=true;click.disabled=true;$(".bench-monitor").hidden=false;img.src=s.image;
      form.querySelector("button").disabled=false;
      note("Choose a point or enter a visible label such as Continue. "+(vision?"You can also describe an icon.":"Load the visual locator for icons."));
    });
    screen.onclick=e=>{if(!snapshot)return;const r=img.getBoundingClientRect();
      if(e.detail===0)select(Math.floor(snapshot.width/2),Math.floor(snapshot.height/2));
      else select(Math.min(snapshot.width-1,Math.max(0,Math.floor((e.clientX-r.left)*snapshot.width/r.width))),
        Math.min(snapshot.height-1,Math.max(0,Math.floor((e.clientY-r.top)*snapshot.height/r.height))));
    };
    screen.onkeydown=e=>{if(!point || !e.key.startsWith("Arrow"))return;e.preventDefault();
      const n=e.shiftKey?10:1;
      select(Math.min(snapshot.width-1,Math.max(0,point.x+(e.key==="ArrowRight"?n:e.key==="ArrowLeft"?-n:0))),Math.min(snapshot.height-1,Math.max(0,point.y+(e.key==="ArrowDown"?n:e.key==="ArrowUp"?-n:0))));
    };
    form.onsubmit=handler(form.querySelector("button"),async alive=>{
      const token=snapshot.token;note("Locating control…");const r=await api("desktop/locate",{token,target:form.querySelector("input").value});
      if(alive() && token===snapshot?.token){select(r.x,r.y);note("Located by "+r.method+". Inspect the highlighted point before clicking.");}
    });
    click.onclick=handler(click,async alive=>{
      const target={token:snapshot.token,...point};snapshot=null;point=null;$(".bench-monitor").hidden=true;
      note("Switch to the target window now. Clicking in three seconds…");
      await api("desktop/click",target);if(alive())note("Click sent. Capture another frame to inspect the result.");
    });
    health.click();
  }
  choose(memory.view);
}
