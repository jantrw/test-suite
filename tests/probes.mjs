import assert from "node:assert/strict";
import { evaluate } from "../lib/grading.mjs";

// The candidate must survive every other probe, including the valid controls.
export function isolates(task, answer, ...criteria) {
  const checks = { ...task.checks };
  for (const name of criteria) delete checks[name];
  assert.deepEqual(
    evaluate(task, answer).errors,
    Object.fromEntries(criteria.map((name) => [name, "different result"])),
  );
  assert.equal(evaluate({ ...task, checks }, answer).status,
    Object.values(checks).includes(null) ? "unverified" : "passed");
}
