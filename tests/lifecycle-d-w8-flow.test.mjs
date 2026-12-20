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

const pkg = JSON.parse(readFileSync(path.join(root, "package.json"), "utf8"));

// The step's tool offer (cinatra-ai/cinatra#6431). A model step that declares no tool list is offered
// the whole toolbox at run time. This agent's one model step needs no tool at all: the platform's model bridge
// delivers the media to the model itself and the answer is the transcript text. So it declares an EMPTY list, and an
// empty list means no tool of any kind, the built-in skill tools included.
//
// The expected table is explicit: step id -> the exact list. The test does not read the prompt text.
const EXPECTED_TOOLS = {
  call_bridge: [],
};
// The run's built-in tool kinds a list may name (STEP_BUILTIN_TOOL_TYPES in the application).
const BUILTIN_KINDS = ["shell", "container_skills", "web_search", "sandbox_execution"];
// Every other name in a list must be a tool this package consumes. Core's own tools are named in the table
// above only when a step uses one; this agent's table names none.
const CONSUMED_TOOLS = (pkg.cinatra?.consumes ?? []).map((c) => c.primitive);
const LLM_BRIDGE = "/api/llm-bridge";

// Every model step of the flow, at any depth: an ApiNode whose url ends at the model bridge.
const modelSteps = (node, out = []) => {
  if (Array.isArray(node)) for (const x of node) modelSteps(x, out);
  else if (node && typeof node === "object") {
    if (node.component_type === "ApiNode" && String(node.url ?? "").endsWith(LLM_BRIDGE)) out.push(node);
    for (const x of Object.values(node)) modelSteps(x, out);
  }
  return out;
};

test("every model step has an entry in the expected table, and the table holds no step the flow lacks", () => {
  const found = modelSteps(oas).map((s) => s.id).sort();
  assert.deepEqual(found, Object.keys(EXPECTED_TOOLS).sort());
});

test("every model step declares its tool list, the list is well formed and equals its table entry exactly, and each name is a built-in kind or a consumed tool", () => {
  for (const step of modelSteps(oas)) {
    const id = step.id;
    const cinatra = step.metadata?.cinatra ?? {};
    assert.ok(Object.hasOwn(cinatra, "tools"), `${id} declares metadata.cinatra.tools`);
    const list = cinatra.tools;
    assert.ok(Array.isArray(list), `${id}: the list is a list`);
    for (const name of list) {
      assert.equal(typeof name, "string", `${id}: an entry is text`);
      assert.notEqual(name.trim(), "", `${id}: an entry is not blank`);
      assert.ok(!/\s/.test(name), `${id}: ${name} holds no space`);
      assert.equal(name, name.toLowerCase(), `${id}: ${name} is lower case`);
      assert.ok(BUILTIN_KINDS.includes(name) || CONSUMED_TOOLS.includes(name), `${id}: ${name} is a built-in kind or a consumed tool`);
    }
    assert.equal(new Set(list).size, list.length, `${id}: no name twice`);
    assert.deepEqual(list, EXPECTED_TOOLS[id], `${id}: the list equals its table entry`);
  }
});

test("an empty list stands alone: the step declares no toolbox, and the package declares no skill and consumes no tool, so nothing the empty list removes is needed", () => {
  for (const step of modelSteps(oas)) {
    assert.equal(step.data?.toolbox_ids, undefined, `${step.id} declares no toolbox ids`);
    assert.equal(step.metadata?.cinatra?.toolboxes, undefined, `${step.id} declares no toolboxes`);
  }
  assert.equal(oas.metadata?.cinatra?.toolboxes, undefined, "the flow declares no toolboxes");
  assert.equal((pkg.cinatra?.dependencies ?? []).filter((d) => d.kind === "skill").length, 0, "no skill edge");
  assert.deepEqual(CONSUMED_TOOLS, []);
});
