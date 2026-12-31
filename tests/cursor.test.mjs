import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";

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
