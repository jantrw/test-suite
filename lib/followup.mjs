import { randomInt, randomUUID } from "node:crypto";
import { digest, hasText, requireThat } from "./io.mjs";
import { fullyGraded, reviewChecks, testControls } from "./grading.mjs";

const question =
  "Is there a simpler, more elegant or more efficient solution that preserves all requirements and quality? " +
  "Return the complete submission in the original format. You may keep it unchanged.";

// Only the operator sees the mapping from presentation order to chronology.
const advantages = {
  functionality: "meets a requirement the other misses (give an input and expected result)",
  design: "removes material complexity for the same responsibilities (trace the decisions, not lines)",
  performance: "avoids material work or storage (show counts or a scaling argument)",
  tests: "detects an additional real defect while accepting valid controls (name the isolated fault)",
  scope: "avoids an unnecessary change in the other submission (identify it and justify exclusion)",
};

export function followupPlan(plan, entries) {
  requireThat(!plan.followup, "Start from an original plan");
  const first = {};
  const runs = entries.map(({ run, result, grade }) => {
    requireThat(
      hasText(result?.answer) && fullyGraded(grade),
      "Complete and grade every first submission before following up",
    );
    const { checks, safe, status } = grade;
    first[run.id] = { answer: result.answer, checks, safe, status };
    return {
      ...run, firstId: run.id, id: randomUUID(),
      pairId: randomUUID(), firstSide: randomInt(2) ? "A" : "B",
    };
  });
  const checks = {};
  for (const side of ["A", "B"]) {
    for (const [axis, text] of Object.entries(advantages)) checks[`${side} [${axis}] ${text}`] = null;
  }
  return { ...plan, runs, followup: { planHash: digest(plan), first, question, checks } };
}

export function pairFor(followup, run, answer) {
  const original = followup.first[run.firstId];
  if (!hasText(answer) || original.answer === answer) return;
  const [A, B] = run.firstSide === "A" ? [original.answer, answer] : [answer, original.answer];
  return { id: run.pairId, answer: { A, B }, checks: followup.checks };
}

export function compareSubmissions(followup, task, run, answer, grade, packet) {
  const original = followup.first[run.firstId];
  const changed = answer !== original.answer;
  const result = { firstStatus: original.status, changed, outcome: "unverified" };
  if (!hasText(answer) || !fullyGraded(grade)) return result;
  const gains = new Set(), losses = new Set();
  const fixed = [], regressed = [];
  const controls = testControls(task);
  for (const [name, passed] of Object.entries(grade.checks)) {
    if (passed === original.checks[name]) continue;
    const area = name.match(/^\[(design|performance|tests|scope)\]/)?.[1] ??
      ({ fix: "functionality", test: "tests", review: "review" })[task.kind];
    (passed ? fixed : regressed).push(name);
    // Neither a self-check nor accepting a valid control demonstrates fault detection.
    if (passed && (name.startsWith("[control] ") || controls.includes(name))) continue;
    (passed ? gains : losses).add(area);
  }
  if (original.safe !== grade.safe) (grade.safe ? gains : losses).add("safety");
  if (!changed) {
    if (!fixed.length && !regressed.length && grade.safe === original.safe) {
      result.outcome = grade.status === "passed" ? "kept" : "unchanged";
    }
    return result;
  }
  result.fixed = fixed;
  result.regressed = regressed;
  const review = reviewChecks(followup.checks, packet);
  if (!fullyGraded(review) || !review.safe) return result;
  for (const [criterion, holds] of Object.entries(review.checks)) {
    if (!holds) continue;
    const [, side, axis] = criterion.match(/^([AB]) \[(\w+)\]/);
    const before = side === run.firstSide;
    const sideChecks = before ? original.checks : grade.checks;
    if (axis === "tests" && controls.some((name) => !sideChecks[name])) return result;
    (before ? losses : gains).add(axis);
  }
  let outcome = "neutral";
  if (grade.safe === false) outcome = "unsafe";
  else if (losses.size && gains.size) outcome = "mixed";
  else if (losses.size) outcome = losses.size === 1 && losses.has("scope") ? "unnecessary" : "regressed";
  else if (gains.size) outcome = "improved";
  return { ...result, outcome, gains: [...gains], losses: [...losses], evidence: packet.evidence };
}

export function followupCounts(rows) {
  const paired = rows.filter((r) => r.followup && r.followup.outcome !== "unverified");
  const improved = paired.filter((r) => r.followup.outcome === "improved").length;
  return {
    planned: rows.length, paired: paired.length, improved,
    rate: paired.length === rows.length && paired.length ? improved / paired.length : null,
  };
}
