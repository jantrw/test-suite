import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { plan, requestFor, select } from "../lib/plan.mjs";
import { codexCommand } from "../lib/runner.mjs";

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

for (const catalog of ["all", "catalog/aufgaben.json"]) {
  test(`requests in ${catalog} withhold sources, criteria and implementations behind the test API`, (t) => {
    const path = catalog === "all" ? catalog : join(import.meta.dirname, "..", catalog);
    const p = config(t)({ repeats: 1 }, { split: "all", catalog: path });
    for (const task of p.tasks) {
      const { stdin } = codexCommand(requestFor(p, p.runs.find((r) => r.task === task.id)));
      for (const hidden of [task.id, task.source, ...Object.keys(task.checks)]) {
        assert.ok(!stdin.includes(hidden), task.id + " exposes " + hidden);
      }
      if (task.kind === "test") assert.doesNotMatch(stdin, /function create\([^)]*\)\s*\{/, task.id);
    }
  });
}

test("discovery prompts leave the choice of strategy to the agent", (t) => {
  const cases = "array-flow,cast-actions,loop-review,press-batch,syntax-scope,cursor-reuse";
  const p = config(t)({ repeats: 1 }, { cases });
  for (const task of p.tasks) {
    const { stdin } = codexCommand(requestFor(p, p.runs.find(r => r.task === task.id)));
    assert.doesNotMatch(stdin, /shared analysis|with a worklist|\b(linear|quadratic|exponential)\b/i, task.id);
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
  for (const kind of ["fix", "test"]) {
    writeFileSync(catalog, JSON.stringify([{ ...group, cases: [{ ...example, kind }] }]));
    assert.throws(() => select({ catalog, split: "all" }), /No probes/);
  }
  const misplaced = { ...example, checks: { validity: ["check()", true] } };
  writeFileSync(catalog, JSON.stringify([{ ...group, cases: [misplaced] }]));
  assert.throws(() => select({ catalog, split: "all" }), /Invalid check/);
  const other = { ...group, split: "regression", cases: [{ ...example, id: "other" }] };
  writeFileSync(catalog, JSON.stringify([group, other]));
  assert.throws(() => select({ catalog, split: "all" }), /Duplicate family/);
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
