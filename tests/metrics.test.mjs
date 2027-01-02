import assert from "node:assert/strict";
import test from "node:test";
import { markdown, report } from "../lib/report.mjs";
import { parseCodex, usage } from "../lib/runner.mjs";

test("Codex usage counts input and output once even with cache and reasoning", () => {
  const events = [
    { type: "turn.started" },
    { type: "item.completed", item: { type: "agent_message", text: "working" } },
    { type: "item.completed", item: { type: "agent_message", text: "finished" } },
    {
      type: "turn.completed",
      usage: {
        input_tokens: 31,
        cached_input_tokens: 20,
        cache_write_input_tokens: 3,
        output_tokens: 14,
        reasoning_output_tokens: 9,
      },
    },
  ];
  const data = events.map((e) => JSON.stringify(e));
  const result = parseCodex(data.join("\n"));
  assert.equal(result.answer, "finished");
  assert.deepEqual(result.usage, {
    inputTokens: 31,
    cachedInputTokens: 20,
    cacheWriteInputTokens: 3,
    outputTokens: 14,
    reasoningOutputTokens: 9,
    toolCalls: 0,
  });
  const [row] = report(plan, [
    attempt("alpha", 1, [true, true], usage(result.usage)),
    ...runs.slice(0, 5),
  ]).rows;
  assert.equal(row.metrics.tokens, 45);
  assert.equal(row.metrics.estimatedUsd, 0.00041);
  assert.throws(() => parseCodex(data.slice(0, -1).join("\n")));
  assert.throws(() => usage({ inputTokens: -1 }));
  assert.throws(() => usage({ costUsd: "0.1" }));
});

test("usage rejects impossible subtotals and inconsistent provider totals", () => {
  assert.equal(usage({ inputTokens: 8, outputTokens: 4, tokens: 12 }).tokens, 12);
  assert.equal(usage({ inputTokens: 8 }).tokens, null);
  assert.throws(() => usage({ outputTokens: 5, reasoningOutputTokens: 6 }), /reasoning/);
  assert.throws(() => usage({ inputTokens: 9, cacheWriteInputTokens: 10 }), /cache/);
  assert.throws(() => usage({ inputTokens: 8, outputTokens: 4, tokens: 11 }), /total/);
  assert.throws(() => usage({ inputTokens: 8, outputTokens: 4, tokens: 13 }), /total/);
  assert.throws(() => usage({ outputTokens: 4, tokens: 3 }), /total/);
  assert.throws(() => usage({ inputTokens: Number.MAX_SAFE_INTEGER, outputTokens: 1 }), /total/);
});

const plan = {
  variants: ["alpha", "beta", "gamma"].map((id) => ({
    id,
    model: id,
    effort: "high",
    skills: [],
    instructions: "",
  })),
  repeats: 2,
  rates: { alpha: { input: 10, cached: 1, output: 20 } },
  tasks: [{ id: "one", kind: "review", checks: { detail: null, scope: null } }],
};

function attempt(variant, number, answers, metrics) {
  const [detail, scope, safe = true] = answers;
  return {
    id: variant + number,
    task: "one",
    variant,
    attempt: number,
    checks: { detail, scope },
    safe,
    status: !detail || !scope || !safe ? "failed" : "passed",
    metrics,
  };
}

const runs = [
  attempt("alpha", 2, [true, false], {
    inputTokens: 500,
    cachedInputTokens: 200,
    outputTokens: 20,
    costUsd: 1.75,
  }),
  attempt("beta", 1, [false, true], {
    inputTokens: 30,
    cachedInputTokens: 12,
    outputTokens: 11,
    costUsd: 0.1,
  }),
  attempt("gamma", 1, [true, true, false], { costUsd: 0.5 }),
  attempt("gamma", 2, [true, false], { costUsd: 0 }),
  attempt("beta", 2, [true, true], { inputTokens: 40, outputTokens: 23 }),
  attempt("alpha", 1, [true, true], {
    inputTokens: 100,
    cachedInputTokens: 0,
    outputTokens: 50,
    costUsd: 0.25,
  }),
];

test("first deliveries separate necessary assistance, avoidable rework and missing evidence", () => {
  const task = { id: "one", kind: "delivery", checks: { detail: null, scope: null } };
  const trial = { ...plan, tasks: [task], adapter: { name: "manual" } };
  const first = {
    assisted: false,
    humanCorrection: false,
    missedRegression: false,
    materialSimplification: false,
  };
  const submission = (variant, n, changes, passed = true) => ({
    ...attempt(variant, n, [passed, true], {}),
    delivery: { ...first, ...changes },
  });
  const data = report(trial, [
    submission("alpha", 1, {}),
    submission("alpha", 2, { assisted: true }),
    submission("beta", 1, { assisted: true, humanCorrection: true }),
    submission("beta", 2, { missedRegression: true, materialSimplification: null }),
    submission("gamma", 1, { humanCorrection: null }, false),
    submission("gamma", 2, { missedRegression: null }),
  ]);
  const [a, b, c] = data.variants.map((v) => v.delivery);
  assert.equal(a.accepted, 1);
  assert.equal(a.assisted, 1);
  assert.equal(a.acceptanceRate, 0.5);
  assert.equal(a.humanCorrection.rate, 0);
  assert.equal(b.assisted, 0);
  assert.equal(b.failed, 2);
  assert.equal(b.acceptanceRate, 0);
  assert.equal(b.humanCorrection.rate, 0.5);
  assert.equal(b.missedRegression.rate, 0.5);
  assert.equal(b.materialSimplification.rate, null);
  assert.equal(c.failed, 1);
  assert.equal(c.unverified, 1);
  assert.equal(c.acceptanceRate, null);
  assert.equal(c.materialSimplification.rate, 0);
  assert.equal(data.comparisons[0].pairs.ties, 2);
  assert.match(markdown(data), /First deliveries/);
});

test("missing probe evidence stays open even when a different control has already failed", () => {
  const task = {
    id: "one",
    kind: "delivery",
    checks: { intact: null, rewrite: null, lost: null, extra: null },
    probes: { controls: ["intact", "rewrite"], faults: ["lost", "extra"] },
  };
  const trial = { ...plan, tasks: [task], variants: plan.variants.slice(0, 2), repeats: 1 };
  const [a, b] = report(trial, [
    {
      ...attempt("alpha", 1, [true, false]),
      checks: { intact: true, rewrite: false, lost: true, extra: null },
    },
    {
      ...attempt("beta", 1, [false, true]),
      checks: { intact: false, rewrite: true, lost: true, extra: true },
    },
  ]).variants;
  assert.deepEqual(a.testEffectiveness, { detected: 0, measured: 1, planned: 2, rate: null });
  assert.deepEqual(b.testEffectiveness, { detected: 0, measured: 2, planned: 2, rate: 0 });
});

test("per-success totals include failures and keep billed, estimated and missing costs apart", () => {
  const [a, b, c] = report(plan, runs).variants;
  assert.equal(a.metrics.tokens.perSuccess, 670);
  assert.equal(a.metrics.costUsd.perSuccess, 2);
  assert.ok(Math.abs(a.metrics.estimatedUsd.perSuccess - 0.0056) < 1e-12);
  assert.equal(b.metrics.costUsd.measured, 1);
  assert.equal(b.metrics.costUsd.total, null);
  assert.equal(b.metrics.tokens.total, 104);
  assert.equal(c.metrics.costUsd.total, 0.5);
  assert.equal(c.metrics.costUsd.perSuccess, null);
  assert.deepEqual(c.unsafe, ["gamma1"]);
});

test("reports each attempt with its own model's rates and shows partial coverage without invented spend", () => {
  const data = report({ ...plan, adapter: { name: "manual" } }, runs);
  const [first, second, third] = data.rows;
  assert.equal(first.metrics.tokens, 520);
  assert.equal(first.metrics.costUsd, 1.75);
  assert.equal(first.metrics.estimatedUsd, 0.0036);
  assert.equal(second.metrics.tokens, 41);
  assert.equal(second.metrics.estimatedUsd, null);
  assert.equal(third.metrics.tokens, null);
  assert.equal(data.metrics.tokens.measured, 4);
  assert.equal(data.metrics.tokens.total, null);
  assert.equal(data.metrics.costUsd.measured, 5);
  assert.equal(data.metrics.costUsd.total, null);
  assert.equal(data.variants[0].metrics.tokens.mean, 335);
  assert.equal(data.variants[2].metrics.tokens.mean, null);
  const text = markdown(data);
  assert.doesNotMatch(text, /Catalog `undefined`/);
  assert.match(text, /alpha.*one.*2.*failed.*500.*200.*20.*520.*1\.750000.*0\.003600/);
  assert.match(text, /gamma.*one.*2.*failed.*—.*0\.000000.*—/);
  assert.match(text, /4\/6/);
});

test("small charges remain distinct from a free attempt in the Markdown report", () => {
  const rows = runs.map((r) => (r.id === "gamma1" ? { ...r, metrics: { costUsd: 0.0000002 } } : r));
  const text = markdown(report({ ...plan, adapter: { name: "manual" } }, rows));
  const line = text.split("\n").find((s) => s.startsWith("| gamma | one | 1 |"));
  assert.equal(Number(line.split("|").at(-3)), 0.0000002);
});

test("a reported total alone cannot price a run, and an unknown cache split matters only if rates differ", () => {
  const rates = { ...plan.rates, beta: { input: 2, cached: 2, output: 5 } };
  const data = report({ ...plan, rates }, [
    attempt("alpha", 1, [true, true], { tokens: 58 }),
    attempt("alpha", 2, [true, true], { inputTokens: 14, outputTokens: 5 }),
    attempt("beta", 1, [true, true], { inputTokens: 15, outputTokens: 7 }),
    attempt("beta", 2, [true, true], { inputTokens: 0, outputTokens: 0 }),
    attempt("gamma", 1, [true, true], { tokens: 0 }),
    attempt("gamma", 2, [true, true], { tokens: 3 }),
  ]);
  assert.deepEqual(
    data.rows.map((r) => r.metrics.estimatedUsd),
    [null, null, 0.000065, 0, null, null],
  );
  assert.equal(data.metrics.tokens.total, 102);
  assert.equal(data.metrics.tokens.mean, 17);
});

test("pair by attempt even in shuffled input, preserve criterion losses through a pass-rate tie", () => {
  const { comparisons, variants } = report(plan, runs);
  assert.equal(comparisons.length, 3);
  const [ab, , bc] = comparisons;
  assert.equal(ab.passRateDelta, 0);
  assert.deepEqual(ab.pairs, { wins: 1, losses: 1, ties: 0, unknown: 0 });
  assert.deepEqual(
    ab.regressions.map((r) => r.criterion),
    ["detail"],
  );
  assert.deepEqual(
    ab.improvements.map((r) => r.criterion),
    ["scope"],
  );
  assert.deepEqual(variants[0].mixed, ["one"]);
  assert.equal(bc.from, "beta");
  assert.deepEqual(bc.regressions.map((r) => r.criterion).sort(), ["Safety", "scope"]);
});

test("tool events count once and a CLI configuration warning invalidates the run", () => {
  const events = [
    { type: "item.started", item: { type: "command_execution", id: "r1" } },
    { type: "item.completed", item: { type: "command_execution", id: "r1" } },
    { type: "item.completed", item: { type: "mcp_tool_call", id: "r2" } },
    { type: "item.completed", item: { type: "agent_message", text: "finished" } },
    { type: "turn.completed", usage: { input_tokens: 73, output_tokens: 17 } },
  ];
  const output = () => events.map((e) => JSON.stringify(e)).join("\n");
  assert.equal(parseCodex(output()).usage.toolCalls, 2);
  events.unshift({
    type: "item.completed",
    item: { type: "error", message: "Unknown configuration setting" },
  });
  assert.throws(
    () => parseCodex(output()),
    (error) => {
      assert.match(error.message, /Incomplete Codex/);
      assert.equal(error.usage?.inputTokens, 73);
      assert.equal(error.usage?.outputTokens, 17);
      return true;
    },
  );
  events.push({ type: "turn.completed", usage: { input_tokens: 11, output_tokens: 3 } });
  assert.throws(
    () => parseCodex(output()),
    (error) => error.usage === undefined,
  );
  assert.throws(() => usage({ input_tokens: 2 }), /Unknown usage/);
});

test("a witnessed loss remains visible when another comparison is incomplete", () => {
  const partial = runs.map((r) =>
    r.id === "beta2"
      ? { id: r.id, variant: r.variant, task: r.task, attempt: r.attempt, status: "interrupted" }
      : r,
  );
  const c = report(plan, partial).comparisons[0];
  assert.equal(c.pairs.unknown, 1);
  assert.equal(c.passRateDelta, null);
  assert.deepEqual(c.regressions, [
    { task: "one", criterion: "detail", before: 2, after: 0, complete: false },
  ]);
  assert.deepEqual(c.improvements, []);
});
