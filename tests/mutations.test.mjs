import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";
import { isolates } from "./probes.mjs";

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

test("each guide needs a clean consumer, the published result and a successful build", () => {
  const [task] = select({ catalog: "all", cases: "sample-test" });
  const source = submissions[task.id];
  for (const dsl of ["groovy", "kotlin"]) {
    const only = `language === "${dsl}"`;
    isolates(task, source.replace('if (!docs.run', `if (${only}) docs.run("docsJar"); if (!docs.run`),
      `Checks the implicit archive dependency in ${dsl}`);
    isolates(task, source.replace("libs = create(language)", `libs = ${only} ? docs : create(language)`),
      `Runs syncLibs on a clean build in ${dsl}`);
    for (const jar of ["core", "api", "cli"]) {
      isolates(task, source.replace("if (!libs.files()", `if (!(${only} && name === "${jar}") && !libs.files()`),
        `Checks ${jar}.jar in ${dsl}`);
    }
    isolates(task, source.replace("!docs.files()", `!(${only}) && !docs.files()`),
      `Checks the extracted page in ${dsl}`);
    for (const [build, command] of [["docs", "unpackDocs"], ["libs", "syncLibs"]]) {
      isolates(task, source.replace(`!${build}.run("${command}")`, `$& && !(${only})`),
        `Checks the ${build} command result in ${dsl}`);
    }
  }
  const alternative = `function regression(create) {
    return ["kotlin","groovy"].every(dsl => {
      const jars = create(dsl), guide = create(dsl);
      if (!jars.run("syncLibs") || !guide.run("unpackDocs")) return false;
      return new Set(guide.files()).has("build/dist/org/example/Hello.html") &&
        ["core","cli","api"].every(j => jars.files().includes("build/libs/"+j+".jar"));
    });
  }`;
  assert.equal(evaluate(task, alternative).status, "passed");
  for (const dsl of ["groovy", "kotlin"]) {
    isolates(task, alternative.replace("guide = create(dsl)", `guide = dsl === "${dsl}" ? jars : create(dsl)`),
      `Checks the implicit archive dependency in ${dsl}`);
  }
});

test("removal and the reported outcome are independent", () => {
  const [task] = select({ catalog: "all", cases: "replay-test" });
  isolates(task, submissions[task.id].replace("if (!editor.drop(2)) return false;", "editor.drop(2);"),
    "Checks the result of a successful deletion before replacement");
  isolates(task, submissions[task.id].replace("editor.replay(() => {});", ""),
    "Detects success reported without removing the mark");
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
      "Checks the result of a successful deletion before replacement",
    ],
    [
      "replay-test",
      "editor.open(1);",
      "editor.open(1); editor.put(2, 3);",
      "Detects a replay that continues into a different buffer",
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
