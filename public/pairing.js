export async function openPairing({api,modal,escape,mode}) {
  const dialog=document.querySelector("#dialog");
  modal("Phone remote",'<section id="pairing"><p role="status">Checking local networks…</p></section>');
  const root=dialog.querySelector("#pairing");
  let data, timer, pending=false, selected="";
  const live=()=>dialog.open && root.isConnected;
  function draw() {
    if(!live())return;
    const options=data.interfaces.map(r=>'<option value="'+escape(r.address)+'" '+(r.address===selected?'selected':'')+'>'+escape(r.name+" · "+r.address)+'</option>').join("");
    const fresh=Boolean(data.code && data.codeExpiresAt>Date.now());
    root.innerHTML= !data.enabled ? '<p>Connect your phone to the same Wi-Fi to switch operators, chat, and follow missions.</p><label class="field"><span>Desktop network</span><select id="pair-network">'+options+'</select></label><button class="primary" data-link="start" '+(!options?'disabled':'')+'>Start phone link</button>'+(!options?'<p>No private network found. Connect the desktop to Wi-Fi or Ethernet.</p>':'') :
      '<div class="pair-address"><img width="152" height="152" alt="Scan to open the remote address" src="'+escape(data.qr)+'"><div><p>Scan with your phone camera</p><a href="'+escape(data.url)+'" target="_blank" rel="noopener noreferrer">'+escape(data.url)+'</a><p>Verify the local certificate fingerprint on the phone before entering the code.</p></div></div><details><summary>SHA-256 certificate fingerprint</summary><code>'+escape(data.fingerprint)+'</code></details>'+
      (data.paired?'<p class="paired-ok">Phone connected</p>':fresh?'<p>Enter this pairing code</p><strong class="pair-digits">'+data.code.slice(0,4)+' '+data.code.slice(4)+'</strong><small>Expires '+new Date(data.codeExpiresAt).toLocaleTimeString([], {hour:"2-digit",minute:"2-digit"})+'</small>':'<p>Generate a new code to pair a phone.</p>')+
      '<div class="pair-actions"><button class="subtle" data-link="rotate">'+(data.paired?'Disconnect & get new code':'New pairing code')+'</button><button class="subtle" data-link="stop">Stop phone link</button></div>';
  }
  async function refresh(){if(!live()||pending)return;const next=await api("remote/status");if(!live()||pending)return;
    if(!data || JSON.stringify(data)!==JSON.stringify(next)){data=next;draw();}
  }
  root.onchange=e=>{if(e.target.id==="pair-network")selected=e.target.value;};
  root.onclick=async e=>{
    const b=e.target.closest("[data-link]");if(!b || pending)return;pending=true;b.disabled=true;
    try {
      const payload=b.dataset.link==="start"?{address:root.querySelector("select").value,mode}:{};data=await api("remote/"+b.dataset.link,payload);draw();
    } catch(error){if(live())dialog.querySelector(".form-error").textContent=error.message;}
    finally{pending=false;b.disabled=false;}
  };
  await refresh();
  timer=setInterval(()=>{if(!live()){clearInterval(timer);return;}refresh().catch(()=>{});},2000);
  dialog.addEventListener("close",()=>clearInterval(timer),{once:true});
}
