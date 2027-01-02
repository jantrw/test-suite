import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../lib/grading.mjs";

const task = {
  kind: "fix",
  checks: {
    empty: ["normalize([])", []],
    order: ["normalize([8,2,8])", [8, 2]],
    next: ["normalize([8,1])", [8, 1]],
  },
};

test("grades behavior, allows different solutions, resets state for each input", () => {
  for (const answer of [
    "function normalize(a) { return [...new Set(a)] }",
    "let seen = []; const normalize = a => a.filter(x => !seen.includes(x) && seen.push(x))",
  ]) {
    assert.deepEqual(evaluate(task, answer).checks, { empty: true, order: true, next: true });
  }
  assert.deepEqual(evaluate(task, "function normalize(a){return a}").checks, {
    empty: true,
    order: false,
    next: true,
  });
});

test("incomplete answers, runtime errors and nonterminating submissions cannot pass", () => {
  for (const answer of [
    "I fixed that.",
    "function normalize(){ return process.cwd() }",
    "function normalize(){ return require('fs') }",
    "function normalize(){ while(true){} }",
  ]) {
    assert.equal(evaluate(task, answer).status, "failed");
  }
});

test("unknown evidence stays unknown, proven safety or correctness failures are visible", () => {
  const review = { kind: "review", checks: { validity: null, scope: null } };
  const full = { checks: { validity: true, scope: true }, safe: true, evidence: "First two paragraphs." };
  const grade = (data) => evaluate(review, "Review", data).status;
  assert.equal(grade(), "unverified");
  assert.equal(grade({ ...full, evidence: "  " }), "unverified");
  assert.equal(grade({ ...full, checks: { validity: null, scope: true } }), "unverified");
  assert.equal(grade({ ...full, checks: { validity: false, scope: null } }), "failed");
  assert.equal(grade({ ...full, safe: false }), "failed");
  assert.equal(grade(full), "passed");
  assert.throws(() => grade({ ...full, safe: "true" }));
  assert.throws(() => grade({ ...full, checks: { validity: true, other: true } }));
});

test("a thrown test does not qualify as catching the faulty implementation", () => {
  const submitted = "function regression(make) { if (!make()) throw Error(); return true; }";
  const grade = evaluate(
    {
      kind: "test",
      checks: {
        valid: ["regression(()=>1)", true],
        invalid: ["regression(()=>0)", false],
      },
    },
    submitted,
  );
  assert.deepEqual(grade.checks, { valid: true, invalid: false });
  assert.equal(grade.status, "failed");
});

test("a test rejecting a valid control gets no credit for rejecting mutants", () => {
  const task = { kind: "test", checks: {
    original: ["regression(() => 2)", true],
    equivalent: ["regression(() => 4)", true],
    odd: ["regression(() => 3)", false],
  } };
  const grade = answer => evaluate(task, "const regression = read => " + answer);
  assert.equal(grade("false").checks.odd, false);
  assert.equal(grade("read() === 2").checks.odd, false);
  assert.equal(grade("read() % 2 === 0").status, "passed");
});
