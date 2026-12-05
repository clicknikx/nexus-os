import test from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";
import { createVoiceHandler } from "../lib/voice.mjs";
import { nextPhrase } from "../public/voice.js";

function adapter({ robot = true, asr = "faster-whisper", speech = true } = {}) {
  const forwarded = [];
  const handler = createVoiceHandler(async (url, options) => {
    assert.equal(new URL(url).origin, "http://127.0.0.1:3900");
    switch (new URL(url).pathname) {
      case "/v1/audio/voices":
        return Response.json({ voices: [
          { name: "Robot", type: "openai_alias", voice_id: "wrong" },
          ...(robot ? [{ name: "Robot", type: "profile", voice_id: "actual-profile" }] : []),
        ] });
      case "/v1/models":
        return Response.json({ data: [
          { id: "whisper-1", voicestudio: { kind: "stt", alias_for_active_engine: true } },
          { id: asr, voicestudio: { kind: "stt", alias_for_active_engine: false } },
          ...(speech ? [{ id: "omnivoice", voicestudio: { kind: "tts", alias_for_active_engine: false } }] : []),
        ] });
      case "/v1/audio/transcriptions":
        forwarded.push(options.body);
        return Response.json({ text: " Synthetic test. " });
      case "/v1/audio/speech":
        forwarded.push(JSON.parse(options.body));
        return new Response(Buffer.from("RIFF fixture"), { headers: { "content-type": "audio/wav" } });
      default: throw Error("Unexpected route");
    }
  });
  async function call(path, method = "GET", content = "", headers = {}) {
    const req = Readable.from([Buffer.from(content)]);
    req.method = method;
    req.headers = headers;
    const res = new EventEmitter();
    res.writeHead = (status, headers) => Object.assign(res, { status, headers });
    res.end = body => { res.body = body; };
    await handler(req, res, "/api/voice/" + path);
    return res;
  }
  return { call, forwarded };
}
const client = { "x-nexus-client": "workspace" };

test("Robot synthesis resolves a real saved VoiceStudio profile", async () => {
  const { call, forwarded } = adapter();
  const status = JSON.parse((await call("status")).body);
  assert.equal(status.robot, "actual-profile");
  assert.equal(status.asr, "faster-whisper");
  const response = await call("speak", "POST", JSON.stringify({ text: "Test.", voice: "robot", language: "en" }), client);
  assert.equal(response.status, 200);
  assert.equal(response.headers["Content-Type"], "audio/wav");
  assert.deepEqual(forwarded[0], { input: "Test.", language: "en", model: "tts-1", voice: "actual-profile", response_format: "wav" });
  const missing = adapter({ robot: false });
  assert.equal((await missing.call("speak", "POST", JSON.stringify({ text: "Test.", voice: "robot" }), client)).status, 409);
  assert.equal(missing.forwarded.length, 0);
});

test("Whisper uses auto-detection for Hinglish and preserves mixed-language speech", async () => {
  const { call, forwarded } = adapter();
  const mic = { ...client, "content-type": "audio/webm;codecs=opus", "x-nexus-language": "hinglish" };
  const r = await call("transcribe", "POST", "synthetic", mic);
  assert.deepEqual(JSON.parse(r.body), { text: "Synthetic test.", engine: "faster-whisper" });
  assert.equal(forwarded[0].get("language"), null);
  assert.equal(forwarded[0].get("model"), "faster-whisper");
  assert.match(forwarded[0].get("prompt"), /Hindi and English/);
  assert.equal(await forwarded[0].get("file").text(), "synthetic");
  mic["x-nexus-language"] = "en";
  assert.equal((await call("transcribe", "POST", "test", mic)).status, 200);
  assert.equal(forwarded[1].get("language"), "en");
  const otherEngine = adapter({ asr: "remote-asr" });
  assert.equal((await otherEngine.call("transcribe", "POST", "test", mic)).status, 409);
  assert.equal(otherEngine.forwarded.length, 0);
});

test("voice API rejects malformed or unauthorized speech before forwarding", async () => {
  const { call, forwarded } = adapter();
  assert.equal((await call("speak", "POST", "{}")).status, 403);
  assert.equal((await call("speak", "POST", "{", client)).status, 400);
  assert.equal((await call("speak", "POST", "x".repeat(12001), client)).status, 413);
  assert.equal((await call("transcribe", "POST", "", { ...client, "content-type": "audio/wav" })).status, 400);
  assert.equal(forwarded.length, 0);
});

test("incremental speech uses the first complete phrase and consumes each phrase once", () => {
  assert.equal(nextPhrase("Hello wor", 0, false), null);
  const first = nextPhrase("Hello world. Growing", 0, false);
  assert.deepEqual(first, { text: "Hello world.", offset: 12 });
  assert.equal(nextPhrase("Hello world. Growing", first.offset, false), null);
  assert.deepEqual(nextPhrase("Hello world. Growing", first.offset, true), { text: "Growing", offset: 20 });
  assert.equal(nextPhrase("क्या हाल है।", 0, false).text, "क्या हाल है।");
  const long = "word ".repeat(95);
  const cut = nextPhrase(long, 0, false);
  assert.ok(cut.offset <= 221 && cut.offset > 100);
  assert.equal(long.slice(0, cut.offset).trim(), cut.text);
});
