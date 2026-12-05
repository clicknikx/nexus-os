import test from "node:test";
import assert from "node:assert/strict";
import { withHandles } from "../public/participants.js";

test("existing session members receive distinct usable handles, preserving chosen names", () => {
  const team = withHandles([
    { model: "gpt-6.1-sol" },
    { model: "gpt-6.2-sol" },
    { model: "custom", handle: "Soul" },
  ]);
  assert.deepEqual(
    team.map((m) => m.handle),
    ["Sol", "Sol2", "Soul"],
  );
  assert.deepEqual(
    withHandles(team).reverse(),
    withHandles([...team].reverse()),
  );
  assert.throws(
    () => withHandles([{ model: "custom", handle: "All" }]),
    /reserved/,
  );
});
