let current;

// Only consume complete phrases while the model is streaming. Keep the offset in
// the original message so subsequent polling can never replay a spoken phrase.
export function nextPhrase(body, offset, finished) {
  const rest = body.slice(offset);
  if (!rest.trim()) return null;
  const boundary = rest.slice(0, 360).match(/[.!?।…](?=\s|$)|\n/);
  let end;
  if (boundary) end = boundary.index + boundary[0].length;
  else if (rest.length >= 220) end = rest.lastIndexOf(" ", 220) + 1 || 220;
  else if (finished) end = rest.length;
  else return null;
  return { text: rest.slice(0, end).trim(), offset: offset + end };
}

function localVoice(language) {
  const voices = (window.speechSynthesis?.getVoices() || []).filter(v => v.localService);
  const locales = language === "hinglish" ? [/^hi\b/i, /^en.IN/i, /^en\b/i] : [/^en\b/i];
  return locales.map(pattern => voices.find(v => pattern.test(v.lang))).find(Boolean);
}

async function api(path, options = {}) {
  const response = await fetch("/api/voice/" + path, options);
  if (!response.ok) {
    const result = await response.json().catch(() => ({}));
    throw Error(result.error || "The voice request failed.");
  }
  return response;
}

const headers = { "X-Nexus-Client": "workspace" };
const micIcon = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true"><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/></svg>';

class Conversation {
  constructor(options) {
    this.options = options;
    this.messages = [];
    this.busy = false;
    this.phase = "off";
    this.language = "en";
    this.input = "whisper";
    this.version = 0;
    this.queue = [];
    this.status = "Start a voice conversation with your main model.";
    this.hidden = () => { if (document.hidden) this.end("Paused while the chat is in the background."); };
    this.leave = () => this.end();
    this.voicesChanged = () => this.draw();
    document.addEventListener("visibilitychange", this.hidden);
    window.addEventListener("pagehide", this.leave);
    window.addEventListener("hashchange", this.leave);
    window.speechSynthesis?.addEventListener("voiceschanged", this.voicesChanged);
  }
  mount(host) {
    if (this.host === host) return;
    this.host = host;
    host.innerHTML = '<details class="voice-panel"><summary>' + micIcon + ' Voice conversation</summary><div class="voice-tools"><label>Language <select data-language><option value="en">English</option><option value="hinglish">Hinglish</option></select></label><label>Microphone <select data-input><option value="whisper">Local Whisper</option></select></label><button type="button" data-toggle>Start voice</button><button type="button" data-interrupt hidden>Interrupt</button><button type="button" data-finish hidden>Send now</button></div><p data-status role="status"></p><small data-engines></small></details>';
    const get = selector => host.querySelector(selector);
    this.panel = get("details");
    this.langEl = get("[data-language]");
    this.inputEl = get("[data-input]");
    const speaker=document.createElement("label");
    speaker.textContent="Speaker ";
    this.speakerEl=document.createElement("select");
    this.speakerEl.add(new Option("Character voice","character"));
    this.speakerEl.add(new Option("Fast device voice","device"));
    this.speakerEl.value=localStorage.getItem("nexus-speaker") || "character";
    this.speakerEl.onchange=()=>{localStorage.setItem("nexus-speaker",this.speakerEl.value);this.draw();};
    speaker.append(this.speakerEl);
    this.inputEl.parentElement.after(speaker);
    if (window.SpeechRecognition || window.webkitSpeechRecognition)
      this.inputEl.add(new Option("Browser recognition (may use cloud)", "browser"));
    this.langEl.value = this.language;
    this.inputEl.value = this.input;
    this.panel.open = this.phase !== "off";
    this.langEl.onchange = () => { this.language = this.langEl.value; this.draw(); };
    this.inputEl.onchange = () => { this.input = this.inputEl.value; this.draw(); };
    this.panel.ontoggle = () => {
      if (this.panel.open && this.phase === "off") this.probe();
      else if (!this.panel.open && this.phase !== "off") this.end();
    };
    get("[data-toggle]").onclick = () => this.phase === "off" ? this.start() : this.end();
    get("[data-interrupt]").onclick = () => this.interrupt();
    get("[data-finish]").onclick = () => this.finishCapture();
    this.draw();
  }
  async probe() {
    this.probing ||= api("status").then(response => response.json());
    try { this.cap = await this.probing; }
    catch { this.cap = { online: false }; }
    finally { this.probing = null; }
    this.draw();
  }
  robot() { return this.options.mode?.startsWith("ultron"); }
  studioSpeech() { return this.speakerEl?.value !== "device" && this.cap?.tts && (!this.robot() || this.cap.robot) && !this.ttsFailed; }
  draw(message) {
    if (message !== undefined) this.status = message;
    if (!this.host) return;
    const active = this.phase !== "off";
    this.host.querySelector("[data-status]").textContent = this.status;
    this.host.querySelector("[data-toggle]").textContent = active ? "End voice" : "Start voice";
    this.host.querySelector("[data-interrupt]").hidden = !this.waiting || this.phase === "stopping";
    this.host.querySelector("[data-finish]").hidden = this.phase !== "listening";
    this.langEl.disabled = this.inputEl.disabled = this.speakerEl.disabled = active;
    const input = this.input === "browser" ? "Browser recognition" : this.cap?.asr || (this.cap ? "Whisper offline" : "Checking Whisper");
    const device = localVoice(this.language);
    const output = this.studioSpeech() ? (this.robot() ? "VoiceStudio Robot" : "VoiceStudio default")
      : device ? "Device · " + device.name : "Text only";
    this.host.querySelector("[data-engines]").textContent = "Input · " + input + "   /   Output · " + output;
  }
  invalidate() {
    this.version++;
    this.abort?.abort();
    this.abort = new AbortController();
    this.clearCapture();
    this.playback?.();
    this.playback = null;
    this.speaking = false;
    this.queue = [];
    this.waiting = false;
    this.submitting = false;
    this.answer = null;
  }
  end(message = "Voice conversation ended.") {
    this.invalidate();
    this.phase = "off";
    if (this.context) this.context.close().catch(() => {});
    this.context = null;
    this.draw(message);
  }
  dispose() {
    this.end();
    document.removeEventListener("visibilitychange", this.hidden);
    window.removeEventListener("pagehide", this.leave);
    window.removeEventListener("hashchange", this.leave);
    window.speechSynthesis?.removeEventListener("voiceschanged", this.voicesChanged);
    this.host = null;
  }
  async start() {
    if (this.busy) return this.draw("Wait for this turn to finish before starting voice.");
    if (!this.options.mainModel) return this.draw("Choose a main model for this session first.");
    this.invalidate();
    this.ttsFailed = false;
    const version = this.version;
    this.phase = "starting";
    this.draw("Connecting voice…");
    try {
      const Context = window.AudioContext || window.webkitAudioContext;
      if (Context) {
        this.context = new Context();
        await this.context.resume();
      }
      if (version !== this.version) return;
      await this.probe();
      if (version !== this.version) return;
      if (this.input === "whisper" && !this.cap.online) {
        this.draw("Starting local VoiceStudio…");
        this.cap = await (await api("start",{method:"POST",headers,signal:this.abort.signal})).json();
        if (version !== this.version) return;
      }
      if (this.input === "whisper" && !this.cap.whisper)
        throw Error(this.cap.online ? "Select a Whisper ASR engine in VoiceStudio." : "Open VoiceStudio on this PC to use local Whisper.");
      await this.listen(version);
    } catch (e) { if (version === this.version) this.end(e.message); }
  }
  clearCapture() {
    clearInterval(this.meter);
    clearTimeout(this.limit);
    if (this.recorder && this.recorder.state !== "inactive") {
      this.recorder.onstop = null;
      this.recorder.stop();
    }
    this.recorder = null;
    if (this.recognition) { this.recognition.onend = null; this.recognition.onerror = null; this.recognition.abort(); }
    this.recognition = null;
    this.source?.disconnect();
    this.source = null;
    this.stream?.getTracks().forEach(track => track.stop());
    this.stream = null;
  }
  finishCapture() {
    if (this.recognition) this.recognition.stop();
    else if (this.recorder?.state === "recording") this.recorder.stop();
  }
  async listen(version) {
    if (version !== this.version || document.hidden) return;
    this.clearCapture();
    this.waiting = false;
    this.phase = "starting";
    this.draw("Opening microphone…");
    try {
      if (this.input === "browser") return this.listenBrowser(version);
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder || !this.context)
        throw Error("This browser cannot record microphone audio.");
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (version !== this.version) { stream.getTracks().forEach(t => t.stop()); return; }
      this.stream = stream;
      const mimeType = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus"].find(t => MediaRecorder.isTypeSupported(t));
      if (!mimeType) throw Error("This browser has no supported microphone recording format.");
      const chunks = [], recorder = new MediaRecorder(stream, { mimeType });
      this.recorder = recorder;
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = () => { if (version === this.version) this.end("The microphone stopped recording."); };
      recorder.onstop = () => {
        if (version !== this.version) return;
        this.clearCapture();
        this.transcribe(new Blob(chunks, { type: mimeType.split(";")[0] }), version);
      };
      const meter = this.context.createAnalyser();
      meter.fftSize = 1024;
      this.source = this.context.createMediaStreamSource(stream);
      this.source.connect(meter);
      const samples = new Float32Array(meter.fftSize);
      let began = 0, lastSound = 0, loudSamples = 0;
      recorder.start();
      this.meter = setInterval(() => {
        meter.getFloatTimeDomainData(samples);
        let sum = 0;
        for (const sample of samples) sum += sample * sample;
        const now = performance.now();
        if (Math.sqrt(sum / samples.length) > 0.014) {
          loudSamples++;
          if (loudSamples >= 2) { began ||= now; lastSound = now; }
        } else loudSamples = 0;
        if (began && (now - lastSound > 950 || now - began > 20000)) this.finishCapture();
      }, 75);
      this.limit = setTimeout(() => { if (began) this.finishCapture(); else this.end("No speech detected. Start voice when ready."); }, 30000);
      this.phase = "listening";
      this.draw("Listening · Pause briefly to send your turn.");
    } catch (e) { if (version === this.version) this.end(e.message); }
  }
  listenBrowser(version) {
    const Engine = window.SpeechRecognition || window.webkitSpeechRecognition;
    const recognition = this.recognition = new Engine();
    recognition.lang = this.language === "hinglish" ? "hi-IN" : "en-IN";
    recognition.continuous = false;
    let transcript = "";
    recognition.onresult = e => {
      for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) transcript += e.results[i][0].transcript + " ";
    };
    recognition.onerror = e => { if (version === this.version) this.end("Browser microphone · " + e.error); };
    recognition.onend = () => {
      if (version !== this.version) return;
      this.recognition = null;
      if (transcript.trim()) this.send(transcript, version);
      else this.end("No speech detected. Start voice when ready.");
    };
    recognition.start();
    this.phase = "listening";
    this.draw("Listening with browser recognition · Pause briefly to send.");
  }
  async transcribe(blob, version) {
    this.phase = "transcribing";
    this.draw("Transcribing with " + this.cap.asr + "…");
    try {
      const r = await api("transcribe", { method: "POST", headers: { ...headers, "Content-Type": blob.type, "X-Nexus-Language": this.language }, body: blob, signal: this.abort.signal });
      const { text } = await r.json();
      if (version !== this.version) return;
      if (!text) return this.end("No words detected. Start voice to try again.");
      await this.send(text, version);
    } catch (e) { if (version === this.version) this.end(e.message); }
  }
  async send(text, version) {
    this.beginTurn();
    this.submitting = true;
    this.draw("You said · " + text.trim());
    try {
      await this.options.send(text.trim(), this.language);
      if (version !== this.version) return;
      this.submitting = false;
      this.update(this.messages, this.busy);
    } catch (e) { if (version === this.version) this.end(e.message); }
  }
  beginTurn() {
    this.clearCapture();
    this.phase = "waiting";
    this.waiting = true;
    this.seen = new Set(this.messages.map(m => m.id));
    this.answer = null;
    this.offset = 0;
    this.sawTurn = false;
  }
  update(messages, busy) {
    if (this.phase === "listening" && messages.length > this.messages.length &&
        messages.slice(this.messages.length).some(m => m.role === "user")) this.beginTurn();
    this.messages = messages;
    this.busy = busy;
    if (!this.waiting || this.phase === "stopping") return;
    const fresh = messages.filter(m => !this.seen.has(m.id));
    this.sawTurn ||= busy || fresh.some(m => m.role === "user");
    const main = fresh.find(m => m.role === "assistant" && (m.author === this.options.mainAuthor || m.author.startsWith(this.options.mainAuthor+" / ")));
    if (main && main.status !== "error") {
      this.answer = main.id;
      let phrase;
      while ((phrase = nextPhrase(main.body || "", this.offset, main.status === "done"))) {
        this.offset = phrase.offset;
        if (phrase.text) this.queue.push(phrase.text);
      }
    }
    if (this.queue.length && !this.speaking) this.speakQueue(this.version);
    else if (this.sawTurn && !busy && !this.submitting && !this.speaking && !this.queue.length) {
      if (fresh.some(m => m.status === "error") && !this.answer) return this.end("The model could not finish this turn. See the chat for details.");
      this.listen(this.version);
    }
    this.draw();
  }
  async speakQueue(version) {
    this.speaking = true;
    this.phase = "speaking";
    try {
      while (this.queue.length && this.version === version) {
        const text = this.queue.shift();
        if (this.studioSpeech()) {
          this.draw("Generating speech with " + (this.robot() ? "Robot" : "VoiceStudio") + "…");
          try {
            const r = await api("speak", { method: "POST", headers: { ...headers, "Content-Type": "application/json" }, body: JSON.stringify({ text, language: this.language, voice: this.robot() ? "robot" : "default" }), signal: this.abort.signal });
            const buffer = await this.context.decodeAudioData(await r.arrayBuffer());
            if (version !== this.version) return;
            const node = this.context.createBufferSource();
            node.buffer = buffer;
            node.connect(this.context.destination);
            this.draw("Speaking · " + (this.robot() ? "Robot" : "VoiceStudio"));
            await new Promise(resolve => {
              node.onended = () => { node.disconnect(); resolve(); };
              this.playback = () => { node.stop(); resolve(); };
              node.start();
            });
            if (version !== this.version) return;
            this.playback = null;
            continue;
          } catch (e) {
            if (version !== this.version) return;
            this.ttsFailed = true;
            this.draw("VoiceStudio speech unavailable · " + e.message);
          }
        }
        const voice = localVoice(this.language);
        if (voice) {
          this.draw("Speaking · Device voice · " + voice.name);
          const line = new SpeechSynthesisUtterance(text);
          line.voice = voice;
          line.lang = voice.lang;
          await new Promise((resolve, reject) => {
            line.onend = resolve;
            line.onerror = () => reject(Error("Device voice playback failed."));
            this.playback = () => { speechSynthesis.cancel(); resolve(); };
            speechSynthesis.speak(line);
          });
          if (version !== this.version) return;
          this.playback = null;
        } else this.draw("Speech output unavailable · The reply is in the chat.");
      }
    } catch (e) { if (version === this.version) return this.end(e.message); }
    if (version === this.version) {
      this.speaking = false;
      this.phase = "waiting";
      this.update(this.messages, this.busy);
    }
  }
  async interrupt() {
    const busy = this.busy || this.submitting;
    this.invalidate();
    const version = this.version;
    this.phase = "stopping";
    this.draw("Interrupting this turn…");
    try {
      if (busy) await this.options.stop();
      if (version === this.version) await this.listen(version);
    } catch (e) { if (version === this.version) this.end(e.message); }
  }
}

export function mountVoice(host, options) {
  if (!host) return unmountVoice();
  if (current?.options.id !== options.id) {
    unmountVoice();
    current = new Conversation(options);
  }
  current.options = options;
  current.mount(host);
}
export function updateVoice(messages, busy) { current?.update(messages, busy); }
export function unmountVoice() { current?.dispose(); current = null; }
