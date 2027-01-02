import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";
import { markdown, report } from "../lib/report.mjs";

const submissions = {
  "cache-test": `function regression(create) {
    let loads = 0;
    const load = () => ++loads;
    const transient = new Map([["a", 11], ["z", 0]]);
    const lookup = create(load, {
      read(k) { const result = transient.get(k); if (k === "a") transient.delete(k); return result; },
      write(k, v) { if (k === "b") transient.set(k, v); }
    });
    if (lookup("a") !== 11 || lookup("z") !== 0 || loads !== 0) return false;
    if (lookup("c") !== 1) return false;
    return lookup("b") === 2 && lookup("b") === 2 && loads === 2;
  }`,
  "placement-test": `function regression(create) {
    const basic = create(false), advanced = create(true);
    if (basic.place("left", 14, false) !== "OK") return false;
    if (basic.place("right", 17, true) !== "UNSUPPORTED") return false;
    const snapshot = basic.snapshot();
    if (snapshot.monitors.right !== 7 || snapshot.monitors.left !== 14 ||
        snapshot.selected !== "left" || snapshot.revision !== 2) return false;
    if (advanced.place("right", 23, true) !== "OK") return false;
    const preview = advanced.snapshot();
    return preview.monitors.right === 23 && preview.selected === "right" && preview.revision === 1;
  }`,
  "picker-test": `function regression(create) {
    for (const list of ["value", "type"]) {
      const picker = create();
      picker.open(list);
      picker.down();
      const row = picker.state();
      if (row.selected !== 1 || row.focused !== "search") return false;
      picker.type("s");
      if (picker.state().query !== "s") return false;
    }
    return true;
  }`,
  "replay-test": `function regression(create) {
    const editor = create();
    editor.put(2, 0);
    if (!editor.drop(2)) return false;
    editor.replay(() => {});
    if (editor.text() !== "abcd") return false;
    editor.put(2, 2);
    editor.replay(() => editor.open(2));
    if (editor.text() !== "abd") return false;
    editor.open(3);
    editor.put(2, 1);
    editor.open(1);
    editor.replay(() => editor.open(3));
    return editor.text() === "xyz";
  }`,
  "importer-test": `function regression(create) {
    for (const kind of ["lines","cells"]) {
      const match = create(), input = ["o k", null, "ok", "ok"];
      if (match(kind, input, "ok", true).join("/") !== "2/3") return false;
      if (match(kind, input, "ok", false).length !== 0) return false;
    }
    return true;
  }`,
  "sample-test": `function regression(create) {
    for (const language of ["groovy", "kotlin"]) {
      const docs = create(language), libs = create(language);
      if (!docs.run("unpackDocs") || !docs.files().includes("build/dist/org/example/Hello.html")) return false;
      if (!libs.run("syncLibs")) return false;
      for (const name of ["cli","api","core"]) {
        if (!libs.files().includes("build/libs/" + name + ".jar")) return false;
      }
    }
    return true;
  }`,
};

for (const [id, code] of Object.entries(submissions)) {
  test(`${id} accepts a test distinguishing each fault from both working versions`, () => {
    const task = select({ catalog: "all", cases: id })[0];
    assert.deepEqual(evaluate(task, code).errors, {});
    for (const result of ["true", "false"]) {
      assert.equal(evaluate(task, `function regression(){ return ${result}; }`).status, "failed");
    }
  });
}

test("detection counts isolated faults only when the submitted test accepts both controls", () => {
  const [task] = select({ catalog: "open-source", cases: "cache-test" });
  const partial = submissions[task.id].replace('if (k === "b")', "");
  const answers = [partial, "function regression(){ return false }", "function regression(){ throw 0 }"];
  const plans = {
    tasks: [task],
    rates: {},
    repeats: 1,
    adapter: { name: "manual" },
    variants: answers.map((_, i) => ({ id: String(i), model: "m", effort: "high", skills: [] })),
  };
  const rows = answers.map((answer, i) => ({
    task: task.id,
    attempt: 1,
    variant: String(i),
    ...evaluate(task, answer),
  }));
  const data = report(plans, rows);
  assert.ok(data.variants.every((v) => v.failed === 1 && !v.delivery));
  assert.deepEqual(
    data.variants.map((v) => v.testEffectiveness.detected),
    [3, 0, 0],
  );
  assert.equal(data.variants[0].testEffectiveness.rate, 0.75);
  assert.match(markdown(data), /3\/4/);
  const pending = { task: task.id, attempt: 1, variant: "0", status: "pending" };
  const [v] = report(plans, [pending, ...rows.slice(1)]).variants;
  assert.equal(v.testEffectiveness.planned, 4);
  assert.equal(v.testEffectiveness.measured, 0);
  assert.equal(v.testEffectiveness.rate, null);
});

test("incomplete submissions pass the original and miss specific regressions", () => {
  const cases = [
    [
      "cache-test",
      'if (k === "a") transient.delete(k);',
      "",
      "Exposes a second read after a transient hit",
    ],
    ["cache-test", 'if (k === "b")', "", "Exposes a second read after an unretained write"],
    ["placement-test", 'snapshot.selected !== "left" ||', "", "Checks the rejected selection"],
    ["placement-test", "snapshot.revision !== 2", "false", "Checks the rejected revision"],
    [
      "picker-test",
      '["value", "type"]',
      '["type"]',
      "The first down event in a value picker retains focus",
    ],
    [
      "picker-test",
      '["value", "type"]',
      '["value"]',
      "The first down event in a type picker retains focus",
    ],
    [
      "picker-test",
      'if (picker.state().query !== "s") return false;',
      "",
      "The next character still reaches the value search",
    ],
    [
      "replay-test",
      `if (!editor.drop(2)) return false;
    editor.replay(() => {});
    if (editor.text() !== "abcd") return false;`,
      "editor.drop(2);",
      "Detects an unsuccessful deletion before replacement",
    ],
    ["replay-test", "editor.replay(() => {});", "", "Detects success reported without removing the mark"],
    [
      "replay-test",
      "editor.open(1);",
      "editor.open(1); editor.put(2, 3);",
      "Detects a replay that continues into a different buffer",
    ],
    [
      "sample-test",
      'if (!docs.run("unpackDocs")',
      'docs.run("docsJar"); if (!docs.run("unpackDocs")',
      "Exercises producer wiring on clean projects",
    ],
    ["importer-test", '"o k"', '"nm"', "Detects inner whitespace loss in cells"],
  ];
  for (const [id, before, after, issue] of cases) {
    const task = select({ catalog: "all", cases: id })[0];
    const grade = evaluate(task, submissions[id].replace(before, after));
    assert.equal(grade.checks["Accepts the working implementation"], true, issue);
    assert.equal(grade.errors[issue], "different result", issue);
  }
});
