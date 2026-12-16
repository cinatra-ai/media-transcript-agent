// cinatra#3828 — a run started with only the media address files its transcript.
// Cinatra's setup asks only for the required fields (`mediaUrl`); `title` is an optional
// input that stays empty, and the filing step refuses an empty title. So the filed
// transcript is titled from the media address, which is always present.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const oas = JSON.parse(readFileSync(path.join(root, "cinatra/oas.json"), "utf8"));
const refs = oas.$referenced_components;
const start = refs.start;
const end = refs.end;
const meta = start.metadata.cinatra;

test("a run needs only the media address: every other start input is hidden and has an empty default", () => {
  assert.deepEqual(meta.required, ["mediaUrl"]);
  const asked = new Set([...(meta.required ?? []), ...(meta.hidden ?? [])]);
  for (const input of start.inputs) {
    assert.ok(asked.has(input.title), `start input "${input.title}" is neither asked for nor hidden`);
    if (input.title !== "mediaUrl") assert.equal(input.default, "", `"${input.title}" has no empty default`);
  }
});

test("the filed transcript is titled from a value that is present when only the address is given", () => {
  const bound = end.outputs.find((o) => o?.cinatra?.artifact);
  const titleFrom = bound.cinatra.artifact.titleFrom;
  assert.ok(end.outputs.some((o) => o.title === titleFrom), "titleFrom names no output of the end node");
  assert.ok(
    (meta.required ?? []).includes(titleFrom),
    `"${titleFrom}" is not asked for, so a run with only the address has no title to file`,
  );
  const carried = (oas.data_flow_connections ?? []).some(
    (e) => e.source_node.$component_ref === "start" && e.source_output === titleFrom &&
      e.destination_node.$component_ref === "end" && e.destination_input === titleFrom,
  );
  assert.ok(carried, `"${titleFrom}" never reaches the end node`);
});
