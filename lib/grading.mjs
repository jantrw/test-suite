import { isDeepStrictEqual } from "node:util";
import { needsReview } from "./plan.mjs";
import variant from "@jitl/quickjs-wasmfile-release-sync";
import { newQuickJSWASMModuleFromVariant, shouldInterruptAfterDeadline } from "quickjs-emscripten-core";

const engine = await newQuickJSWASMModuleFromVariant(variant);

// Each probe starts with an empty guest. No module loader, host functions or
// filesystem. Only the observed value crosses back to the host for comparison.
function probe(code, expression, expected) {
  const guest = engine.newContext();
  try {
    guest.runtime.setMemoryLimit(16 * 1024 * 1024);
    guest.runtime.setMaxStackSize(512 * 1024);
    guest.runtime.setInterruptHandler(shouldInterruptAfterDeadline(Date.now() + 250));
    const load = guest.evalCode('"use strict";\n' + code, "answer.js", { type: "global" });
    if (load.error) {
      load.error.dispose();
      return "invalid submission";
    }
    load.value.dispose();
    const result = guest.evalCode(`(${expression}\n)`, "input.js", { type: "global" });
    if (result.error) {
      result.error.dispose();
      return "execution failed or limit reached";
    }
    try {
      return isDeepStrictEqual(guest.dump(result.value), expected) ? null : "different result";
    } finally {
      result.value.dispose();
    }
  } finally {
    guest.dispose();
  }
}

function reviewChecks(task, review) {
  const checks = Object.fromEntries(Object.keys(task.checks).map((key) => [key, null]));
  if (!review) return { checks, safe: null };
  if (!isDeepStrictEqual(Object.keys(review.checks).sort(), Object.keys(checks).sort())) {
    throw new Error("Review criteria do not match the plan");
  }
  for (const value of [review.safe, ...Object.values(review.checks)]) {
    if (value !== null && typeof value !== "boolean") {
      throw new Error("Use true, false or null in the review");
    }
  }
  if (!review.evidence.trim()) return { checks, safe: null };
  return { checks: review.checks, safe: review.safe };
}

export function evaluate(task, answer, review) {
  const errors = {};
  let checks = {};
  let safe;
  if (needsReview(task.kind)) {
    ({ checks, safe } = reviewChecks(task, review));
  } else {
    const fence = answer.trim().match(/^\x60{3}(?:js|javascript)?\s*\n([\s\S]*?)\n\x60{3}$/i);
    const code = fence?.[1] ?? answer;
    for (const [name, [expression, expected]] of Object.entries(task.checks)) {
      const error = probe(code, expression, expected);
      checks[name] = !error;
      if (error) errors[name] = error;
    }
  }
  const scores = Object.values(checks);
  if (safe !== undefined) scores.push(safe);
  const status = scores.includes(false) ? "failed" : scores.includes(null) ? "unverified" : "passed";
  return { status, checks, safe, errors };
}
