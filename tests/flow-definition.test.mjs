// The definition this agent ships: which flow it is, which model it asks for,
// what its start step asks a person, and where its model step calls.
// A change of the flow changes this file in the same pull request.

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pkg = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
const oas = JSON.parse(readFileSync(join(root, "cinatra/oas.json"), "utf8"));
const refs = oas.$referenced_components;
const cinatra = oas.metadata.cinatra;

test("the definition is an Agent Spec 26.1.0 flow that names this package", () => {
  assert.equal(oas.agentspec_version, "26.1.0");
  assert.equal(oas.component_type, "Flow");
  assert.equal(pkg.name, "@cinatra-ai/media-transcript-agent");
  assert.equal(cinatra.packageName, pkg.name);
});

test("the flow asks for this model and nothing else", () => {
  assert.deepEqual(cinatra.llm, {
    preferredProvider: "gemini",
    preferredModel: "gemini-3.5-flash",
    capabilityRequired: "media_input",
  });
});

test("the one step that calls out posts the media address and kind to the application's model bridge", () => {
  const calls = Object.values(refs).filter((c) => c.component_type === "ApiNode");
  assert.equal(calls.length, 1);
  const [step] = calls;
  assert.equal(step.url, "{{CINATRA_BASE_URL}}/api/llm-bridge");
  assert.equal(step.http_method, "POST");
  assert.equal(typeof step.data.media.url, "string");
  assert.equal(typeof step.data.media.kind, "string");
});

test("the start step asks for these inputs and declares the others as plumbing", () => {
  const { required, hidden } = refs.start.metadata.cinatra;
  assert.deepEqual(required, ["mediaUrl"]);
  assert.deepEqual(hidden, ["title", "description", "kind"]);
  assert.deepEqual([...required, ...hidden].sort(), refs.start.inputs.map((i) => i.title).sort());
});

// An input in neither list is never asked for: the run starts with whatever the
// caller passed. A flow among another flow's components is read the same way.
test("no start step leaves an input in neither list", () => {
  const forgotten = [];
  const visit = (components, at) => {
    for (const [id, component] of Object.entries(components ?? {})) {
      if (component.component_type === "StartNode") {
        const lists = component.metadata?.cinatra ?? {};
        const named = new Set([...(lists.required ?? []), ...(lists.hidden ?? [])]);
        for (const input of component.inputs ?? []) {
          if (!named.has(input.title)) forgotten.push(at + id + ": " + input.title);
        }
      }
      if (component.component_type === "Flow") visit(component.$referenced_components, at + id + ".");
    }
  };
  visit(refs, "");
  assert.deepEqual(forgotten, []);
});

// A run may start with mediaUrl alone. The runtime refuses a start that leaves
// out an input without a default, so every other input carries an empty one.
test("a run can start with mediaUrl alone: every other input has an empty default", () => {
  const { required, hidden } = refs.start.metadata.cinatra;
  assert.deepEqual(oas.inputs.map((i) => i.title).sort(), [...required, ...hidden].sort());
  for (const inputs of [refs.start.inputs, oas.inputs]) {
    for (const input of inputs) {
      if (required.includes(input.title)) continue;
      assert.equal(input.default, "", input.title);
    }
  }
});
