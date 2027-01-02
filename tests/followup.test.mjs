import assert from "node:assert/strict";
import test from "node:test";
import { compareSubmissions, followupCounts, followupPlan } from "../lib/followup.mjs";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";

const task = { kind: "fix", checks: {} };
const first = { status: "passed", checks: { visible: true }, safe: true };
const prior = { run: { id: "original" }, result: { answer: "draft" }, grade: first };

function ballot(plan, advantages) {
  const checks = {};
  for (const key of Object.keys(plan.checks)) {
    checks[key] = advantages.some(prefix => key.startsWith(prefix));
  }
  return { checks, safe: true, evidence: "Simulated pair review" };
}

test("the approved selection stays stable across previews, presentation IDs stay fresh", () => {
  const { runs, ...selection } = followupPlan({}, [prior]);
  const { runs: next, ...repeated } = followupPlan({}, [prior]);
  assert.deepEqual(repeated, selection);
  assert.notEqual(next[0].id, runs[0].id);
});

test("missing and empty submissions cannot form a graded pair", () => {
  for (const entry of [{ run: prior.run }, { ...prior, result: { answer: "  " } }]) {
    assert.throws(() => followupPlan({}, [entry]), /grade every first/);
  }
  const { followup, runs: [run] } = followupPlan({}, [prior]);
  const grade = { status: "failed", checks: { visible: false }, safe: true };
  assert.equal(compareSubmissions(followup, task, run, "", grade, ballot(followup, [])).outcome, "unverified");
});

test("passing controls alone is not additional fault detection", () => {
  const [sample] = select({ catalog: "all", cases: "sample-test" });
  const never = "function regression(){return false}";
  const start = { ...prior, result: { answer: never }, grade: evaluate(sample, never) };
  const { followup, runs: [run] } = followupPlan({}, [start]);
  const compare = code => compareSubmissions(followup, sample, run, code, evaluate(sample, code), ballot(followup, []));
  assert.equal(compare("function regression(){return true}").outcome, "neutral");
  const partial = compare('function regression(make){return make("groovy").run("unpackDocs")}');
  assert.equal(partial.outcome, "improved");
  assert.deepEqual(partial.gains, ["tests"]);
});

test("a claimed test advantage must agree with the working controls on that side", () => {
  const [sample] = select({ catalog: "all", cases: "sample-test" });
  const brittle = `function regression(make) {
    const b = make("groovy");
    return b.run("syncLibs") && b.files()[0] === "build/libs/cli.jar";
  }`;
  const added = brittle.replace('b.run("syncLibs")', 'make("groovy").run("unpackDocs") && b.run("syncLibs")');
  const { followup, runs: [run] } = followupPlan({}, [
    { ...prior, result: { answer: brittle }, grade: evaluate(sample, brittle) },
  ]);
  const grade = evaluate(sample, added);
  assert.equal(grade.errors["Checks the implicit archive dependency in groovy"], "failed working control");
  for (const side of ["A", "B"]) {
    const claim = ballot(followup, [side + " [tests]"]);
    assert.equal(compareSubmissions(followup, sample, run, added, grade, claim).outcome, "unverified");
  }
});

test("the direction of blind evidence is independent of presentation order", () => {
  const { followup, runs: [run] } = followupPlan({}, [prior]);
  const compare = (...observations) =>
    compareSubmissions(followup, task, run, "revision", first, ballot(followup, observations));
  for (const [before, after] of [["A", "B"], ["B", "A"]]) {
    run.firstSide = before;
    assert.equal(compare().outcome, "neutral");
    assert.equal(compare(before + " [scope]").outcome, "unnecessary");
    assert.equal(compare(before + " [functionality]").outcome, "regressed");
    const mixed = compare(after + " [performance]", before + " [tests]");
    assert.equal(mixed.outcome, "mixed");
    assert.deepEqual(mixed.gains, ["performance"]);
    assert.deepEqual(mixed.losses, ["tests"]);
    assert.equal(compare(after + " [design]").outcome, "improved");
  }
});

test("a better total cannot hide a lost criterion, an unsafe result or a conflicting assessment", () => {
  const checks = { visible: true, "[performance] churn": false, "[tests] replay": false };
  const { followup, runs: [run] } = followupPlan({}, [{ ...prior, grade: { status: "failed", checks, safe: true } }]);
  const pair = ballot(followup, []);
  const corrected = { visible: true, "[performance] churn": true, "[tests] replay": true };
  const compare = (updates, answer = "new", packet = pair) =>
    compareSubmissions(followup, task, run, answer, { ...first, checks: corrected, ...updates }, packet);
  const gain = compare({});
  assert.deepEqual(gain.gains, ["performance", "tests"]);
  const mixed = compare({ status: "failed", checks: { ...corrected, visible: false } });
  assert.equal(mixed.outcome, "mixed");
  assert.deepEqual(mixed.regressed, ["visible"]);
  assert.equal(compare({ safe: false, status: "failed" }).outcome, "unsafe");
  assert.equal(compare({ safe: null }).outcome, "unverified");
  assert.equal(compare({}, "draft").outcome, "unverified");
  assert.equal(compare({ checks, status: "failed" }, "draft").outcome, "unchanged");
  assert.equal(compare({}, "new", { ...pair, evidence: " " }).outcome, "unverified");
  assert.equal(compare({}, "new", { ...pair, safe: false }).outcome, "unverified");
  const rows = [{ followup: gain }, { followup: mixed }];
  assert.equal(followupCounts(rows).rate, 0.5);
  assert.equal(followupCounts([...rows, { status: "pending" }]).rate, null);
  assert.equal(followupCounts([]).rate, null);
});
