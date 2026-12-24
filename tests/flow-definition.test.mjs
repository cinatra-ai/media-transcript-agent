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

// The connections as sorted text, so that their place in the file does not count.
const dataWires = oas.data_flow_connections
  .map((c) => `${c.source_node.$component_ref}.${c.source_output} > ${c.destination_node.$component_ref}.${c.destination_input}`)
  .sort();
const controlWires = oas.control_flow_connections
  .map((c) => `${c.from_node.$component_ref} > ${c.to_node.$component_ref}`)
  .sort();

// Every call to the application's model bridge, also inside a flow that another step runs.
const modelCalls = (value) => {
  if (!value || typeof value !== "object") return [];
  const own = value.component_type === "ApiNode" && String(value.url).includes("/api/llm-bridge") ? [value] : [];
  return [...own, ...Object.values(value).flatMap(modelCalls)];
};

// The start step's inputs that nothing accounts for. A person is asked for an
// input, or it is declared as plumbing; one in neither list is silently left to
// the caller. The flow that a map step runs for each entry asks nobody: there the
// lists do not count, and the map step has to be given every input.
const givenTo = (flow, step) =>
  new Set(
    flow.data_flow_connections
      .filter((edge) => edge.destination_node.$component_ref === step)
      .map((edge) => edge.destination_input),
  );
const openInputs = (flow, at = "", runBy = []) => {
  const open = [];
  for (const [id, component] of Object.entries(flow.$referenced_components ?? {})) {
    if (component.component_type === "StartNode") {
      const lists = component.metadata?.cinatra ?? {};
      const listed = [...(lists.required ?? []), ...(lists.hidden ?? [])];
      for (const { title } of component.inputs ?? []) {
        const settled = runBy.length > 0 ? runBy.every((fed) => fed.has("iterated_" + title)) : listed.includes(title);
        if (!settled) open.push(at + id + ": " + title);
      }
    }
    if (component.component_type === "MapNode" && component.subflow?.component_type === "Flow") {
      open.push(...openInputs(component.subflow, at + id + ".", [givenTo(flow, id)]));
    }
    if (component.component_type === "Flow") {
      const steps = Object.entries(flow.$referenced_components)
        .filter(([, c]) => c.component_type === "MapNode" && c.subflow?.$component_ref === id)
        .map(([step]) => givenTo(flow, step));
      open.push(...openInputs(component, at + id + ".", steps));
    }
  }
  return open;
};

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

test("the one model step posts the media address and kind to the application's model bridge", () => {
  const calls = modelCalls(oas);
  assert.deepEqual(calls.map((step) => step.id), ["call_bridge"]);
  const [step] = calls;
  assert.equal(step, refs.call_bridge);
  assert.equal(step.data.agent_id, pkg.name.split("/")[1]);
  assert.equal(step.url, "{{CINATRA_BASE_URL}}/api/llm-bridge");
  assert.equal(step.http_method, "POST");
  assert.deepEqual(step.data.cinatra_llm, cinatra.llm);
  assert.deepEqual(step.data.media, { url: "{{ mediaUrl }}", kind: "{{ kind }}" });
});

test("the start step asks for these inputs and declares the others as plumbing", () => {
  assert.equal(oas.start_node.$component_ref, "start");
  const { required, hidden } = refs.start.metadata.cinatra;
  assert.deepEqual(required, ["mediaUrl"]);
  assert.deepEqual([...hidden].sort(), ["description", "kind", "title"]);
  assert.deepEqual([...required, ...hidden].sort(), refs.start.inputs.map((i) => i.title).sort());
  assert.deepEqual(oas.inputs.map((i) => i.title).sort(), refs.start.inputs.map((i) => i.title).sort());
});

test("every start step input is asked for, declared as plumbing or given by the map step", () => {
  assert.deepEqual(openInputs(oas), []);
});

test("a second model call inside a flow that a step runs is counted", () => {
  const flow = structuredClone(oas);
  flow.$referenced_components.one_entry = {
    component_type: "Flow",
    $referenced_components: { second_call: { ...refs.call_bridge, id: "second_call" } },
  };
  const ids = modelCalls(flow).map((step) => step.id);
  assert.equal(ids.length, modelCalls(oas).length + 1);
  assert.ok(ids.includes("second_call"));
});

test("an input that the map step does not give is reported, also when it is listed", () => {
  const flow = structuredClone(oas);
  const start = {
    component_type: "StartNode",
    inputs: [{ title: "extra", type: "string" }],
    metadata: { cinatra: { hidden: ["extra"] } },
  };
  flow.$referenced_components.one_entry = {
    component_type: "Flow",
    $referenced_components: { one_entry_start: start },
  };
  flow.$referenced_components.each_entry = {
    component_type: "MapNode",
    subflow: { $component_ref: "one_entry" },
  };
  assert.deepEqual(openInputs(flow), ["one_entry.one_entry_start: extra"]);
  const fed = { destination_node: { $component_ref: "each_entry" }, destination_input: "iterated_extra" };
  flow.data_flow_connections.push(fed);
  assert.deepEqual(openInputs(flow), []);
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

test("the steps run in this order and hand on these values", () => {
  assert.deepEqual(controlWires, [
    "call_bridge > transcript_summary",
    "start > call_bridge",
    "transcript_summary > end",
  ]);
  assert.deepEqual(dataWires, [
    "call_bridge.text > end.transcript",
    "call_bridge.text > transcript_summary.transcript",
    "start.description > call_bridge.description",
    "start.kind > call_bridge.kind",
    "start.kind > end.kind",
    "start.mediaUrl > call_bridge.mediaUrl",
    "start.mediaUrl > end.mediaUrl",
    "start.mediaUrl > transcript_summary.mediaUrl",
    "start.title > call_bridge.title",
    "start.title > end.title",
    "start.title > transcript_summary.title",
  ]);
});
