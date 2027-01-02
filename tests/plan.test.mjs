import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { plan, requestFor, select } from "../lib/plan.mjs";

function config(t) {
  const root = mkdtempSync(join(tmpdir(), "experiment-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeFileSync(join(root, "review.md"), "Investigate the cause.");
  writeFileSync(join(root, "local.md"), "Inspect related callers.");
  const file = join(root, "exp.json");
  const variants = [
    { id: "a", model: "first" },
    { id: "b", model: "second" },
  ];
  return (extra = {}, options) => {
    writeFileSync(file, JSON.stringify({ variants, catalog: "open-source", ...extra }));
    return plan(file, options);
  };
}

test("catalog requests withhold sources, grading criteria and implementations behind the test API", (t) => {
  const p = config(t)({ repeats: 1, catalog: "all" }, { split: "all" });
  for (const task of p.tasks) {
    const request = requestFor(
      p,
      p.runs.find((r) => r.task === task.id),
    );
    const text = request.instructions + request.prompt;
    for (const hidden of [task.id, task.source, ...Object.keys(task.checks)]) {
      assert.ok(!text.includes(hidden), task.id + " exposes " + hidden);
    }
    if (task.kind === "test") assert.doesNotMatch(text, /function create\([^)]*\)\s*\{/, task.id);
  }
});

test("a private catalog uses only its selected cases and keeps entire families together", (t) => {
  const root = mkdtempSync(join(tmpdir(), "catalog-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const catalog = join(root, "cases.json");
  const example = {
    id: "explore",
    kind: "review",
    source: "own notes",
    prompt: "Review this proposal.",
    input: "Change the default port.",
    checks: { reasoning: null },
  };
  const group = { family: "proxy", split: "holdout", cases: [example] };
  writeFileSync(catalog, JSON.stringify([group]));
  assert.throws(() => select({ catalog }), /empty selection/);
  assert.equal(select({ catalog, split: "holdout" })[0].source, "own notes");
  const other = { ...group, split: "regression", cases: [{ ...example, id: "other" }] };
  writeFileSync(catalog, JSON.stringify([group, other]));
  assert.throws(() => select({ catalog, split: "all" }), /Duplicate family/);
});

test("custom probes distinguish valid controls and isolated faults before scheduling", (t) => {
  const root = mkdtempSync(join(tmpdir(), "probes-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const catalog = join(root, "cases.json");
  const checks = {
    add: ["regression(() => (a,b) => a+b)", true],
    swapped: ["regression(() => (a,b) => b+a)", true],
    subtract: ["regression(() => (a,b) => a-b)", false],
  };
  const probes = { controls: ["add", "swapped"], faults: ["subtract"] };
  function load(extra) {
    const task = {
      id: "sum",
      source: "math",
      kind: "test",
      prompt: "Test add",
      input: "add(a,b)",
      checks,
      probes,
      ...extra,
    };
    writeFileSync(catalog, JSON.stringify([{ family: "ops", split: "development", cases: [task] }]));
    return select({ catalog });
  }
  assert.equal(load()[0].id, "sum");
  for (const key of ["add", "swapped", "subtract"]) {
    const [input, expected] = checks[key];
    assert.throws(() => load({ checks: { ...checks, [key]: [input, !expected] } }), /probe/i);
  }
  for (const controls of [["add"], ["add", "add"], ["add", "missing"]]) {
    assert.throws(() => load({ probes: { ...probes, controls } }), /probe/i);
  }
  const manual = { kind: "delivery", checks: { add: null, swapped: null, subtract: null } };
  assert.deepEqual(load(manual)[0].probes, probes);
  assert.throws(() => load({ ...manual, probes: { ...probes, faults: ["add"] } }), /probe/i);
  assert.throws(() => load({ ...manual, kind: "review" }), /probe/i);
});

test("the open-source catalog selects development by default and respects explicit cases and splits", (t) => {
  const build = config(t);
  const catalog = "open-source";
  assert.throws(() => select({ catalog, cases: "cursor-reuse,cursor-reuse" }), /Duplicate/);
  assert.throws(() => select({ catalog, cases: "cursor-reuse", split: "holdout" }), /Unknown task/);
  assert.ok(build({ catalog }).tasks.every((c) => c.split === "development"));
  const p = build({ catalog, repeats: 5 }, { cases: "cursor-reuse,warning-filter" });
  assert.equal(p.runs.length, 20);
  assert.equal(new Set(p.runs.map((r) => r.id)).size, 20);
  assert.equal(new Set(p.runs.map((r) => [r.task, r.variant, r.attempt].join("/"))).size, 20);
});

test("variants are defined by actual instructions, effort and model, independent of tags", (t) => {
  const build = config(t);
  const a = { id: "base", model: "x" };
  const b = { id: "candidate", model: "x" };
  const source = { name: "review", file: "review.md" };
  const skills = { old: source, current: source };
  assert.throws(
    () =>
      build({
        skills,
        variants: [
          { ...a, skills: ["old"] },
          { ...b, skills: ["current"] },
        ],
      }),
    /Duplicate variant setup/,
  );
  assert.throws(
    () => build({ skills, variants: [a, { ...b, skills: ["old", "current"] }] }),
    /Duplicate skill name/,
  );
  assert.throws(() => build({ variants: [a, { ...b, skills: ["unknown"] }] }), /Unknown skill/);
  assert.throws(
    () => build({ variants: [a, { ...b, id: "base", model: "other" }] }),
    /Duplicate variant ID/,
  );
  const p = build({ variants: [a, { ...b, effort: "high" }, { ...b, id: "c", agents: "local.md" }] });
  assert.equal(p.variants[2].instructions, "Inspect related callers.");
  assert.equal(p.variants[0].instructions, "");
});

test("a misspelt skill or reasoning setting never launches a different experiment", (t) => {
  const build = config(t);
  const base = { id: "a", model: "one" };
  const other = { id: "b", model: "two" };
  assert.throws(
    () => build({ variants: [base, { ...other, skill: "review" }] }),
    /Unknown variant setting/,
  );
  assert.throws(
    () => build({ variants: [base, { ...other, reasoning: "high" }] }),
    /Unknown variant setting/,
  );
  assert.throws(() => build({ repetitions: 7 }), /Unknown experiment setting/);
  const rates = { first: { input: 1, output: 3, cached: 0 } };
  assert.deepEqual(build({ rates }).rates, rates);
  rates.first.input = -1;
  assert.throws(() => build({ rates }), /Invalid USD/);
  assert.throws(() => build({ repeats: 1.5 }), /positive integer/);
});
