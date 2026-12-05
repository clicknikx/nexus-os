const $=id=>document.getElementById(id);
const el=(tag,text)=>Object.assign(document.createElement(tag),{textContent:text});
let connected=false, refreshing=false, version=0, view="chat", projectData, digest="", busy=false, currentChat="";
const drafts=new Map();
async function api(route,body){
  const r=await fetch("/phone/"+route,body===undefined?{cache:"no-store"}:{
    method:"POST",headers:{"Content-Type":"application/json","X-Nexus-Phone":"1"},body:JSON.stringify(body)
  });
  const j=await r.json();
  if(!r.ok){if(r.status===401 && connected)pairView("The link expired or was revoked. Get a new code on the desktop.");throw Error(j.error||"Phone request failed.");}
  return j;
}
function pairView(message=""){
  connected=false;version++;digest="";currentChat="";projectData=null;drafts.clear();$("messages").replaceChildren();$("mission-detail").replaceChildren();$("message").value="";
  $("console").hidden=true;$("pair-panel").hidden=false;$("link-state").textContent="Unpaired";$("pair-notice").textContent=message;
}
function applyMode(value){
  document.documentElement.dataset.mode=value;
  for(const b of document.querySelectorAll("button[data-mode]"))b.setAttribute("aria-pressed",String(b.dataset.mode===value));
}
function selectRows(select,rows,label,empty){
  const old=select.value;
  const signature=JSON.stringify(rows.map(x=>[x.id,x[label]]));
  if(select.dataset.list===signature)return;
  select.dataset.list=signature;
  select.replaceChildren(...rows.map(r=>new Option(r[label],r.id)));
  if(rows.some(r=>r.id===old))select.value=old;
  if(!rows.length)select.add(new Option(empty,""));
  select.disabled=!rows.length;
}
function changeChat(){
  if(currentChat)drafts.set(currentChat,$("message").value);
  currentChat=$("chat").value;$("message").value=drafts.get(currentChat)||"";$("mention-list").hidden=true;$("mentions").setAttribute("aria-expanded","false");
}
function switchView(which){
  view=which;version++;digest="";
  $("chat-view").setAttribute("aria-pressed",String(view==="chat"));$("mission-view").setAttribute("aria-pressed",String(view==="mission"));
  $("chat-panel").hidden=view!=="chat";$("mission-panel").hidden=view!=="mission";
  refresh();
}
async function refresh(){
  if(refreshing || document.hidden)return;
  refreshing=true;const v=version;
  try{
    const s=await api("state");if(v!==version)return;
    connected=true;$("pair-panel").hidden=true;$("console").hidden=false;$("link-state").textContent="Linked";applyMode(s.mode);
    selectRows($("project"),s.projects,"name","No projects");const p=$("project").value;
    if(!p)return;
    const data=await api("project?id="+encodeURIComponent(p));if(v!==version || p!==$("project").value)return;
    projectData=data;selectRows($("chat"),data.sessions,"title","No chats");selectRows($("mission"),data.missions,"brief","No missions");
    if(currentChat!==$("chat").value)changeChat();
    const id=$(view).value;$("chat-empty").hidden=!!$("chat").value;$("thread").hidden=!$("chat").value;
    if(!id){if(view==="mission"){$("mission-detail").textContent="Start a mission on the desktop to follow it here.";$("mission-stop").hidden=true;}return;}
    const result=await api(view+"?id="+encodeURIComponent(id));if(v!==version || id!==$(view).value)return;
    const next=JSON.stringify([view,id,result]);if(next===digest)return;digest=next;
    if(view==="chat"){
      const pane=$("messages"),nearEnd=pane.scrollTop+pane.clientHeight>=pane.scrollHeight-60;
      const nodes=result.messages.map(m=>{const a=el("article","");a.className=m.role==="user"?"user-msg":"ai-msg";a.append(el("small",m.author),el("p",m.body || (m.status==="running"?"Responding…":"")));return a;});
      pane.replaceChildren(...nodes);if(nearEnd)pane.scrollTop=pane.scrollHeight;
      $("stop").hidden=!result.active;$("send").disabled=!!result.active||busy;
    }else{
      const panel=$("mission-detail");
      panel.replaceChildren(el("h2",result.brief),el("small",result.status));
      for(const stage of result.stages){
        const d=el("details","");d.append(el("summary",stage.agent+" · "+stage.key+" · "+stage.status),el("p",stage.output||"No output yet."));panel.append(d);
      }
      $("mission-stop").hidden=result.status!=="running";
    }
  }catch(e){if(connected){$("link-state").textContent="Reconnecting";$("notice").textContent=e.message;}else if($("link-state").textContent==="Connecting")pairView();}
  finally{refreshing=false;if(v!==version && connected)queueMicrotask(refresh);}
}
$("pair-code").oninput=()=>{$("pair-button").disabled=!/^\d{8}$/.test($("pair-code").value);};
$("pair-form").onsubmit=async e=>{
  e.preventDefault();$("pair-button").disabled=true;
  try{await api("pair",{code:$("pair-code").value});$("pair-code").value="";$("pair-notice").textContent="";version++;await refresh();}
  catch(err){$("pair-notice").textContent=err.message;$("pair-button").disabled=false;}
};
async function action(route,body){
  try{await api(route,body);$("notice").textContent="";version++;digest="";await refresh();return true;}catch(e){$("notice").textContent=e.message;return false;}
}
for(const b of document.querySelectorAll("button[data-mode]"))b.onclick=async()=>{b.disabled=true;try{await action("mode",{mode:b.dataset.mode});}finally{b.disabled=false;}};
$("chat-view").onclick=()=>switchView("chat");$("mission-view").onclick=()=>switchView("mission");
for(const name of ["project","chat","mission"])$(name).onchange=()=>{if(name==="chat")changeChat();version++;digest="";refresh();};
$("message-form").onsubmit=async e=>{
  e.preventDefault();const id=currentChat,text=$("message").value.trim();if(busy||!id||!text)return;
  busy=true;$("send").disabled=true;
  try{if(await action("send",{id,text}) && currentChat===id && $("message").value.trim()===text){$("message").value="";drafts.delete(id);}}
  finally{busy=false;digest="";refresh();}
};
$("stop").onclick=()=>action("stop-chat",{id:currentChat});
$("mission-stop").onclick=()=>action("stop-mission",{id:$("mission").value});
$("mentions").onclick=()=>{
  const list=$("mention-list");list.hidden=!list.hidden;$("mentions").setAttribute("aria-expanded",String(!list.hidden));list.replaceChildren();
  for(const tag of new Set(["main","all",...(projectData?.sessions.find(s=>s.id===currentChat)?.team||[])])){
    const b=el("button","@"+tag);b.type="button";b.onclick=()=>{const input=$("message");input.setRangeText(" @"+tag+" ",input.selectionStart,input.selectionEnd,"end");list.hidden=true;$("mentions").setAttribute("aria-expanded","false");input.focus();};list.append(b);
  }
};
$("disconnect").onclick=async()=>{try{await api("disconnect",{});pairView("Disconnected.");}catch(e){$("notice").textContent=e.message;}};
$("message").maxLength=32000;
refresh();setInterval(()=>{if(connected)refresh();},1700);document.addEventListener("visibilitychange",()=>{if(!document.hidden)refresh();});
