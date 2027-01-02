import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";
import { isolates } from "./probes.mjs";

const task = select({ catalog: "open-source", cases: "cursor-reuse" })[0];

// Snapshot object references instead of lookup keys. An unrelated buffer has
// its own objects even when all external identifiers and positions coincide.
const solution = `function track(events) {
  const editors = new Map(), output = [];
  for (const [command, name, key, column] of events) {
    if (!editors.has(name)) editors.set(name, { marks:new Map(), history:[] });
    const { marks, history } = editors.get(name);
    if (command === 'set') {
      if (!marks.has(key)) marks.set(key, {});
      marks.get(key).at = column;
    }
    if (command === 'drop') output.push(marks.delete(key));
    if (command === 'read') output.push(marks.get(key)?.at ?? null);
    if (command === 'edit') {
      history.push(Array.from(marks, ([id, mark]) => [id, mark, mark.at++]));
    }
    if (command === 'undo') {
      for (const [id, mark, at] of history.pop() || []) mark.at = at;
    }
  }
  return output;
}`;

test("cursor traces reject duplicate edits and stale undo independently", () => {
  const baseline = evaluate(task, task.input);
  assert.equal(baseline.errors["Repeated successful replacement produces one edit"], "different result");
  assert.equal(baseline.checks["A live move retains identity across stacked undos"], true);
  assert.equal(evaluate(task, solution).status, "passed");
  const stale = evaluate(
    task,
    solution.replace("mark.at = at", "if (marks.has(id)) marks.get(id).at = at"),
  );
  assert.equal(stale.checks["Repeated successful replacement produces one edit"], true);
  assert.equal(
    stale.errors["Undo leaves a replacement alone and restores the surviving cursor"],
    "different result",
  );
});

test("a replacement participates in edits after undo, even if its old frame was discarded", () => {
  const detached = solution
    .replace("mark.at++", "mark.detached ? mark.at : mark.at++")
    .replace("mark.at = at;", `{
      if (marks.get(id) === mark) mark.at = at;
      else if (marks.has(id)) marks.get(id).detached = true;
    }`);
  isolates(task, detached, "A replacement remains editable after undo");
});

test("replacement churn counts visited keys, including copies hidden in a helper", () => {
  const replace = (code) => solution.replace("marks.delete(key)", code);
  const criterion = "[performance] Replacing a batch avoids repeated scans of live entries";
  isolates(task, replace("[...marks.keys()].includes(key) && marks.delete(key)"), criterion);
  isolates(task, replace("Array.from(marks.values()) && marks.delete(key)"), criterion);
  isolates(task, replace(`(() => { const keys = []; marks.forEach((v,k) => keys.push(k));
    return keys.includes(key) && marks.delete(key); })()`), criterion);
  const ordered = solution.replace("marks:new Map()", "order:[], marks:new Map()")
    .replace("if (!marks.has(key))", "if (!marks.has(key)) editors.get(name).order.push(key); if (!marks.has(key))");
  for (const update of ["e.order = e.order.filter(k => k !== key)", "e.order.splice(e.order.indexOf(key), 1)"]) {
    const scan = ordered.replace("output.push(marks.delete(key));",
      `{ const e = editors.get(name); if (marks.has(key)) ${update}; output.push(marks.delete(key)); }`);
    isolates(task, scan, criterion);
  }
  const tail = solution.replace("for (const [command, name, key, column] of events) {",
    "const todo = events.slice().reverse(); while (todo.length) { const [[command,name,key,column]] = todo.splice(-1,1);");
  assert.equal(evaluate(task, tail).status, "passed");
  const indexed = solution.replace("marks:new Map()", "marks:Object.create(null)")
    .replace("if (!marks.has(key)) marks.set(key, {});", "marks[key] ??= {};")
    .replaceAll("marks.get(key)", "marks[key]")
    .replace("marks.delete(key)", "Object.keys(marks).includes(String(key)) && delete marks[key]")
    .replace("Array.from(marks,", "Array.from(Object.entries(marks),");
  isolates(task, indexed, criterion);
  assert.equal(evaluate(task, indexed.replace("Object.keys(marks).includes(String(key))", "key in marks")).status, "passed");
  const alternative = solution
    .replace("marks.delete(key)", "marks.has(key) && marks.delete(key)")
    .replace("mark.at = at", "if (marks.get(id) === mark) marks.get(id).at = at");
  assert.equal(evaluate(task, alternative).status, "passed");
});
