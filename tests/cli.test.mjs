import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execute } from "../lib/runner.mjs";
import { plan, prepare } from "../lib/plan.mjs";

const cli = fileURLToPath(new URL("../bench.mjs", import.meta.url));
const bench = (...args) =>
  execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", stdio: "pipe" });
const read = (file) => JSON.parse(readFileSync(file, "utf8"));
const save = (file, value) => writeFileSync(file, JSON.stringify(value));

function setup(
  t,
  config = {
    variants: [
      { id: "a", model: "first" },
      { id: "b", model: "second" },
    ],
  },
) {
  const root = mkdtempSync(join(tmpdir(), "suite-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const file = join(root, "setup.json");
  const dir = join(root, "records");
  save(file, config);
  return { root, file, dir };
}

test("the empty main catalog lists no tasks and never schedules upstream work implicitly", (t) => {
  const { file, dir } = setup(t);
  assert.equal(bench("list"), "");
  assert.equal(bench("list", "--catalog", "main"), "");
  assert.throws(() => bench("plan", file, "--out", dir), /Empty catalog.*open-source/);
  assert.equal(existsSync(dir), false);
  assert.throws(() => bench("plan", file, "--cases", "cursor-reuse"), /Unknown task/);
  const upstream = bench("list", "--catalog", "open-source");
  for (const id of ["cursor-reuse", "loop-review", "cast-trivia", "sample-test", "picker-test"]) {
    assert.ok(upstream.includes(id), id);
  }
  assert.equal(bench("list", "--catalog", "all"), upstream);
});

test("the chosen catalog limits the plan, survives reporting and stays out of the prompt", (t) => {
  const { root, file, dir } = setup(t);
  save(file, { ...read(file), catalog: "open-source" });
  assert.throws(() => bench("plan", file, "--catalog", "main"), /Empty catalog/);
  assert.throws(() => bench("plan", file, "--cases", "outside-this-catalog"), /Unknown task/);
  bench("plan", file, "--cases", "replay-review", "--manual", "--out", dir);
  const work = join(root, "trial");
  bench("next", dir, "--out", work);
  assert.doesNotMatch(readFileSync(join(work, "TASK.md"), "utf8"), /open-source|replay-review/);
  assert.match(bench("report", dir), /Catalog `open-source`/);
  const report = read(join(dir, "report.json"));
  assert.equal(report.catalog, "open-source");
  assert.deepEqual(
    report.tasks.map((task) => task.id),
    ["replay-review"],
  );
});

test("a later correction cannot replace a first delivery or leak into its task or grades", (t) => {
  const { root, dir, file } = setup(t);
  const task = {
    id: "shipment",
    kind: "delivery",
    source: "private baseline",
    prompt: "Fix the shipping label export.",
    input: "The regional warehouse prints two copies.",
    checks: { "Prints once at the regional site": null, "Keeps priority labels": null },
  };
  const catalog = join(root, "cases.json");
  save(catalog, [{ family: "shipping", split: "development", cases: [task] }]);
  const preview = bench("plan", file, "--manual", "--catalog", catalog, "--out", dir);
  assert.match(preview, /4 manual reviews/);
  const work = join(root, "trial");
  const { id } = JSON.parse(bench("next", dir, "--out", work));
  assert.equal(readFileSync(join(work, "TASK.md"), "utf8"), task.prompt + "\n\n" + task.input);
  const answer = join(work, "diff");
  writeFileSync(answer, "Original patch");
  bench("record", dir, id, answer);
  writeFileSync(answer, "Replacement patch");
  assert.throws(() => bench("record", dir, id, answer), /EEXIST/);

  const path = join(dir, "reviews.json");
  bench("review", dir);
  const [packet] = read(path);
  assert.equal(packet.answer, "Original patch");
  assert.deepEqual(packet.checks, task.checks);
  assert.doesNotMatch(JSON.stringify(packet), /private baseline|model|variant|effort|attempt/);
  for (const key of Object.keys(packet.checks)) packet.checks[key] = true;
  packet.safe = true;
  packet.evidence = "Private site log";
  packet.delivery = {
    assisted: false,
    humanCorrection: false,
    missedRegression: false,
    materialSimplification: true,
    evidence: "   ",
  };
  const results = (status = "passed") => {
    save(path, [packet]);
    const md = bench("report", dir);
    const report = read(join(dir, "report.json"));
    assert.doesNotMatch(md + JSON.stringify(report), /patch|Private site log|Private comparison/);
    const row = report.rows.find((r) => r.id === id);
    assert.equal(row.status, status);
    return report.variants.find((v) => v.id === row.variant).delivery;
  };
  assert.equal(results().unverified, 2);
  packet.delivery.evidence = "Private comparison on both printers";
  const outcome = results();
  assert.equal(outcome.failed, 1);
  assert.equal(outcome.unverified, 1);
  assert.equal(outcome.acceptanceRate, null);
  assert.deepEqual(outcome.materialSimplification, { yes: 1, measured: 1, planned: 2, rate: null });
  assert.equal(outcome.humanCorrection.yes, 0);
  bench("review", dir);
  assert.deepEqual(read(path), [packet]);
  packet.delivery.materialSimplification = false;
  const firstEvidence = packet.evidence;
  packet.evidence = "";
  assert.equal(results("unverified").accepted, 0);
  packet.evidence = firstEvidence;
  assert.equal(results().accepted, 1);
  packet.delivery.assisted = "false";
  assert.throws(results, /delivery/i);
  packet.delivery.assisted = false;
  packet.answer = "Replacement patch";
  assert.throws(results, /Changed review/);
});

test("preview and frozen skill selections stay separate from the model input", (t) => {
  const { root, file, dir } = setup(t, {
    skills: {
      "private-tag": { name: "review", file: "prior.md" },
      newer: { name: "review", file: "current.md", references: ["extra.md"] },
      style: { name: "style", file: "style.md" },
    },
    variants: [
      { id: "x", model: "first" },
      { id: "y", model: "first", skills: ["private-tag"] },
      { id: "z", model: "first", skills: ["newer", "style"] },
      { id: "w", model: "second", effort: "high" },
    ],
  });
  const fixtures = { prior: "rho", current: "beta", extra: "pi", style: "tau" };
  for (const [file, text] of Object.entries(fixtures))
    writeFileSync(join(root, file + ".md"), text.toUpperCase());
  const proposal = ["plan", file, "--catalog", "open-source", "--cases", "cursor-reuse", "--manual"];
  assert.match(bench(...proposal), /8 sessions/);
  assert.equal(existsSync(dir), false);
  bench(...proposal, "--out", dir);
  const { plan } = read(join(dir, "plan.json"));
  assert.deepEqual(
    plan.runs
      .slice(0, 4)
      .map((r) => r.variant)
      .sort(),
    ["w", "x", "y", "z"],
  );
  assert.deepEqual(
    plan.runs.slice(4).map((r) => r.variant),
    plan.runs
      .slice(0, 4)
      .map((r) => r.variant)
      .reverse(),
  );
  writeFileSync(join(root, "prior.md"), "CHANGED");
  const tasks = [];
  for (const run of plan.runs) {
    const work = join(root, run.id);
    const ticket = JSON.parse(bench("next", dir, "--out", work));
    assert.deepEqual(ticket, {
      id: run.id,
      model: run.variant === "w" ? "second" : "first",
      effort: run.variant === "w" ? "high" : "medium",
    });
    assert.deepEqual(readdirSync(work), ["TASK.md"]);
    const request = readFileSync(join(work, "TASK.md"), "utf8");
    assert.doesNotMatch(request, /cursor-reuse|private-tag|CHANGED|github\.com/);
    for (const key of Object.keys(plan.tasks[0].checks)) assert.ok(!request.includes(key));
    assert.deepEqual(
      request.match(/RHO|BETA|PI\b|TAU/g) ?? [],
      { x: [], y: ["RHO"], z: ["BETA", "PI", "TAU"], w: [] }[run.variant],
    );
    tasks.push(request.slice(request.indexOf(plan.tasks[0].prompt)));
  }
  assert.equal(new Set(tasks).size, 1);
  assert.throws(() => bench("next", dir, "--out", join(root, "extra")), /No unstarted/);
  assert.throws(() => bench(...proposal, "--out", dir), /EEXIST/);
});

test("missing and invalid observations never count as completed comparisons", (t) => {
  const { root, dir, file } = setup(t);
  bench(
    "plan",
    file,
    "--catalog",
    "open-source",
    "--cases",
    "array-flow",
    "--out",
    dir,
    "--manual",
    "--repeats",
    "1",
  );
  const start = Date.now();
  const { id } = JSON.parse(bench("next", dir, "--out", join(root, "trial")));
  const issued = Date.now();
  bench("report", dir);
  const first = read(join(dir, "report.json"));
  assert.deepEqual(
    first.rows.map((r) => r.status),
    ["interrupted", "pending"],
  );
  assert.equal(first.comparisons[0].pairs.unknown, 1);
  assert.equal(first.comparisons[0].passRateDelta, null);
  assert.ok(first.variants.every((v) => v.metrics.seconds.total === null));
  const stats = join(root, "stats.json"),
    answer = join(root, "answer");
  writeFileSync(answer, "function findings(){return []}");
  const before = Date.now();
  save(stats, 1234);
  assert.throws(() => bench("record", dir, id, answer, "--metrics", stats), /Invalid metrics/);
  save(stats, { inputTokens: 10, cachedInputTokens: 11 });
  assert.throws(() => bench("record", dir, id, answer, "--metrics", stats), /cached token/);
  bench("record", dir, id, answer);
  assert.throws(() => bench("record", dir, id, answer), /EEXIST/);
  bench("report", dir);
  const [submitted, pending] = read(join(dir, "report.json")).rows;
  assert.equal(submitted.status, "failed");
  assert.equal(submitted.metrics.durationSource, "next-to-record");
  assert.ok(submitted.metrics.seconds >= (before - issued) / 1000);
  assert.ok(submitted.metrics.seconds <= (Date.now() - start) / 1000);
  assert.equal(submitted.metrics.tokens, null);
  assert.equal(submitted.metrics.costUsd, null);
  assert.equal(pending.metrics, undefined);
  const frozen = read(join(dir, "plan.json"));
  frozen.plan.variants[0].model = "replacement";
  save(join(dir, "plan.json"), frozen);
  assert.throws(() => bench("next", dir, "--out", join(root, "another")), /Plan changed/);
  assert.equal(readdirSync(join(dir, "started")).length, 1);
});

test("runs in fresh workspaces and accepts only evidence-bound anonymous grades", (t) => {
  const { root, dir, file } = setup(t, {
    variants: [
      { id: "tag-1", model: "model-a1" },
      { id: "tag-2", model: "model-a2" },
    ],
  });
  const adapter = join(root, "local.mjs");
  writeFileSync(
    adapter,
    `
    import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
    const request = JSON.parse(readFileSync(0,"utf8"));
    const observation = { cwd:process.cwd(), files:readdirSync("."), keys:Object.keys(request) };
    writeFileSync("work","record");
    console.log(JSON.stringify({answer:JSON.stringify(observation),usage:{inputTokens:271, outputTokens:55}}));
  `,
  );
  const cmd = ["run", dir, "--adapter", adapter];
  bench(
    "plan",
    file,
    "--adapter",
    adapter,
    "--out",
    dir,
    "--catalog",
    "open-source",
    "--cases",
    "capacity-review",
  );
  assert.throws(() => bench(...cmd), /--confirm 4/);
  assert.throws(() => bench(...cmd, "--confirm", "3"), /--confirm 4/);
  assert.deepEqual(readdirSync(join(dir, "started")), []);
  bench(...cmd, "--confirm", "4");
  assert.match(bench(...cmd, "--confirm", "4"), /0 sessions executed/);
  bench("review", dir);
  const review = join(dir, "reviews.json");
  const packets = read(review);
  assert.equal(packets.length, 4);
  const observations = packets.map((p) => JSON.parse(p.answer));
  assert.equal(new Set(observations.map((o) => o.cwd)).size, 4);
  for (const { cwd, files, keys } of observations) {
    assert.equal(existsSync(cwd), false);
    assert.deepEqual(files, []);
    assert.deepEqual(keys.sort(), ["effort", "instructions", "model", "prompt"]);
  }
  assert.doesNotMatch(
    JSON.stringify(packets),
    /model-a[12]|tag-[12]|inputTokens|outputTokens|costUsd|attempt|github\.com/,
  );
  assert.ok(packets.every((p) => p.safe === null && Object.values(p.checks).every((v) => v === null)));
  bench("report", dir);
  const report = join(dir, "report.json");
  assert.ok(read(report).rows.every((r) => r.status === "unverified"));
  const [first, ...rest] = packets;
  const duplicate = { ...first };
  save(review, [duplicate, ...packets]);
  assert.throws(() => bench("report", dir), /Duplicate review/);
  save(review, [{ ...first, answer: "changed" }, ...rest]);
  assert.throws(() => bench("report", dir), /Changed review evidence/);
  for (const name of Object.keys(first.checks)) first.checks[name] = true;
  first.safe = true;
  first.evidence = "Synthetic review for protocol testing";
  save(review, packets);
  bench("review", dir);
  bench("report", dir);
  const scored = read(report);
  for (const row of scored.rows) {
    assert.equal(read(join(dir, row.evidence)).usage.tokens, 326);
  }
  assert.deepEqual(
    scored.rows.filter((r) => r.status === "passed").map((r) => r.id),
    [first.id],
  );
  assert.ok(scored.variants.every((v) => v.passRate === null && v.metrics.tokens.total === 652));
  assert.ok(scored.variants.every((v) => v.metrics.tokens.perSuccess === null));
});

test("runner seconds span the adapter lifetime and fit inside the enclosing operation", async (t) => {
  const { root, dir, file } = setup(t);
  const adapter = join(root, "uptime.mjs");
  writeFileSync(adapter, "console.log(JSON.stringify({answer: String(process.uptime())}));");
  const p = plan(file, { catalog: "open-source", cases: "loop-review", repeats: 1, adapter });
  prepare(dir, p);
  const start = process.hrtime.bigint();
  await execute(dir, p, { adapter, confirm: 2 });
  const wall = Number(process.hrtime.bigint() - start) / 1e9;
  bench("report", dir);
  const report = read(join(dir, "report.json"));
  for (const row of report.rows) {
    const lifetime = Number(read(join(dir, row.evidence)).answer);
    assert.ok(lifetime > 0 && row.metrics.seconds >= lifetime);
  }
  assert.ok(report.metrics.seconds.total > 0 && report.metrics.seconds.total <= wall);
});

test("runner failure stops spending, resume skips claimed sessions and will not switch adapters", (t) => {
  const { root, dir, file } = setup(t);
  const adapter = join(root, "adapter.mjs");
  const source = `
    import {existsSync,writeFileSync} from "node:fs";
    const once = new URL("marker",import.meta.url);
    if (!existsSync(once)) {
      writeFileSync(once,"");
      console.error("PRIVATE_DIAGNOSTIC");
      console.log(JSON.stringify({answer:"PRIVATE_PARTIAL_ANSWER",usage:{tokens:43,costUsd:0.03}}));
      process.exit(9);
    }
    console.log(JSON.stringify({answer:"invalid code"}));
  `;
  writeFileSync(adapter, source);
  bench(
    "plan",
    file,
    "--adapter",
    adapter,
    "--out",
    dir,
    "--catalog",
    "open-source",
    "--cases",
    "warning-filter",
    "--repeats",
    "1",
  );
  const run = ["run", dir, "--adapter", adapter, "--confirm"];
  assert.throws(() => bench(...run, "2"), /runner exit 9/);
  const [failed] = readdirSync(join(dir, "results"));
  assert.equal(readdirSync(join(dir, "started")).length, 1);
  assert.doesNotMatch(readFileSync(join(dir, "results", failed), "utf8"), /PRIVATE_/);
  writeFileSync(adapter, source + "// drift");
  assert.throws(() => bench(...run, "1"), /same adapter/);
  writeFileSync(adapter, source);
  assert.match(bench(...run, "1"), /1 sessions executed/);
  bench("report", dir);
  const data = read(join(dir, "report.json"));
  assert.deepEqual(
    data.rows.map((row) => row.status),
    ["error", "failed"],
  );
  assert.equal(data.comparisons[0].pairs.unknown, 1);
  assert.equal(data.comparisons[0].regressions.length, 0);
  assert.ok(data.rows.every((r) => r.metrics.seconds > 0 && r.metrics.durationSource === "runner"));
  assert.equal(data.metrics.seconds.measured, 2);
  assert.equal(data.rows[0].metrics.tokens, 43);
  assert.equal(data.rows[0].metrics.costUsd, 0.03);
  assert.equal(data.metrics.tokens.measured, 1);
  assert.equal(data.metrics.tokens.total, null);
});

test("custom task, manual measurements and lower-quality cheaper answer survive the CLI round trip", (t) => {
  const { root, dir, file } = setup(t, {
    catalog: "private.json",
    variants: [
      { id: "before", model: "north" },
      { id: "after", model: "south" },
    ],
    repeats: 1,
    rates: { north: { input: 3, cached: 1, output: 4 } },
  });
  const task = {
    id: "latency",
    kind: "fix",
    source: "Synthetic CLI example",
    prompt:
      "The queue chart sorts latency samples in the wrong order. Keep all samples in ascending order.",
    input: "function ordered(samples) { return samples.slice().sort() }",
    checks: {
      numeric: ["ordered([11,2,4])", [2, 4, 11]],
      repeated: ["ordered([1,1,1])", [1, 1, 1]],
    },
  };
  const path = join(root, "private.json");
  save(path, [{ family: "measures", split: "regression", cases: [task] }]);
  assert.equal(bench("list", "--catalog", path).trim(), "regression\tmeasures\tfix\tlatency");
  bench("plan", file, "--split", "regression", "--manual", "--out", dir);
  const responses = {
    north: "function ordered(a){ return [...a].sort((a,b)=>a-b) }",
    south: "function ordered(a){ return [...new Set(a)].sort((a,b)=>a-b) }",
  };
  for (let i = 0; i < 2; i++) {
    const work = join(root, "work" + i);
    const { id, model } = JSON.parse(bench("next", dir, "--out", work));
    const answer = join(work, "proposal.js");
    const metrics = join(root, "metrics.json");
    writeFileSync(answer, responses[model]);
    save(
      metrics,
      model === "north"
        ? {
            inputTokens: 1100,
            cachedInputTokens: 100,
            outputTokens: 75,
            seconds: 20,
            toolCalls: 4,
            costUsd: 0.21,
          }
        : { inputTokens: 10, outputTokens: 42, seconds: 0, toolCalls: 0, costUsd: 0 },
    );
    bench("record", dir, id, answer, "--metrics", metrics);
  }
  const summary = bench("report", dir);
  const report = read(join(dir, "report.json"));
  assert.equal(report.catalog, "custom");
  assert.doesNotMatch(summary, /private\.json/);
  const [a, b] = report.variants;
  assert.equal(a.metrics.tokens.total, 1175);
  assert.equal(a.metrics.costUsd.total, 0.21);
  assert.equal(a.metrics.estimatedUsd.total, 0.0034);
  assert.equal(a.metrics.seconds.total, 20);
  assert.equal(b.metrics.costUsd.total, 0);
  assert.equal(b.metrics.costUsd.perSuccess, null);
  assert.equal(report.metrics.seconds.total, 20);
  assert.equal(report.metrics.seconds.mean, 10);
  assert.equal(report.metrics.tokens.total, 1227);
  assert.equal(report.metrics.costUsd.total, 0.21);
  assert.equal(report.metrics.estimatedUsd.total, null);
  assert.ok(report.rows.every((r) => r.metrics.durationSource === "reported"));
  assert.match(summary, /before.*latency.*1.*passed.*20\.00.*reported.*1175.*0\.210000.*0\.003400/);
  assert.match(summary, /after.*latency.*1.*failed.*0\.00.*reported.*52.*0\.000000.*—/);
  assert.equal(report.comparisons[0].passRateDelta, -1);
  assert.deepEqual(
    report.comparisons[0].regressions.map((r) => r.criterion),
    ["repeated"],
  );
  assert.match(
    readFileSync(join(dir, "report.md"), "utf8"),
    /Regressions in after vs before[\s\S]+repeated/,
  );
});

test("Codex global project instructions stop a comparison before any session is claimed", (t) => {
  const { root, dir, file } = setup(t);
  writeFileSync(join(root, "AGENTS.md"), "Ambient fixture");
  bench("plan", file, "--catalog", "open-source", "--cases", "warning-filter", "--out", dir);
  // An empty search path keeps this check offline even if the guard is removed.
  assert.throws(
    () =>
      execFileSync(process.execPath, [cli, "run", dir, "--confirm", "4"], {
        stdio: "pipe",
        env: { ...process.env, PATH: "", CODEX_HOME: root },
      }),
    /clean CODEX_HOME/,
  );
  assert.deepEqual(readdirSync(join(dir, "started")), []);
});
