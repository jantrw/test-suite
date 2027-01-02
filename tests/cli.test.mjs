import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execute, issue, record } from "../lib/runner.mjs";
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

test("follow-up freezes first grades, isolates submissions and blinds assignment and pair reviews", (t) => {
  const { root, file, dir } = setup(t);
  const next = join(root, "second");
  const catalog = join(root, "private.json");
  save(catalog, [{ family: "shipping", split: "regression", cases: [{
    id: "packages", source: "local", kind: "fix", prompt: "Bill each started kilo.", input: "function price(kg) {}",
    checks: { fraction: ["price(1.2)", 2], exact: ["price(2)", 2], "[design] units": null },
  }] }]);
  const first = plan(file, { catalog, split: "all", manual: true, repeats: 1 });
  prepare(dir, first);
  const old = "function price(x) { return Math.floor(x); }";
  const good = "function price(x) { return Math.ceil(x); }";
  const deliver = (path, p, round) => {
    for (const run of p.runs) {
      const workspace = join(root, run.id);
      const ticket = issue(path, p, workspace);
      const prompt = readFileSync(join(workspace, "TASK.md"), "utf8");
      assert.doesNotMatch(prompt, /fraction|price\(1\.2\)|design|evidence|private|packages/);
      const initial = run.variant === "a" ? old : good;
      if (round === 1) assert.doesNotMatch(prompt, /previous submission|more efficient/i);
      else {
        assert.ok(prompt.includes(initial));
        assert.ok(!prompt.includes(initial === good ? old : good));
        assert.match(prompt, /more efficient/);
      }
      const answer = join(workspace, "submission.js");
      writeFileSync(answer, round === 1 ? initial : good);
      record(path, p, ticket.id, answer);
    }
  };
  const grade = path => {
    bench("review", path);
    const file = join(path, "reviews.json");
    const packets = read(file);
    for (const packet of packets) {
      assert.deepEqual(packet.checks, { "[design] units": null });
      assert.doesNotMatch(packet.prompt, /previous submission|more efficient|floor|ceil/i);
      packet.checks["[design] units"] = true;
      packet.safe = true;
      packet.evidence = "Synthetic unit review";
    }
    save(file, packets.reverse());
  };
  deliver(dir, first, 1);
  const create = () => bench("followup", dir, "--out", next);
  assert.throws(create, /grade every first/);
  grade(dir);
  bench("report", dir);
  const baseline = read(join(dir, "report.json"));
  save(file, {});
  save(catalog, []);
  assert.match(create(), /No model calls/);
  const second = read(join(next, "plan.json")).plan;
  assert.deepEqual(second.tasks, first.tasks);
  assert.deepEqual(second.variants, first.variants);
  assert.ok(second.runs.every(r => !first.runs.some(s => s.id === r.id)));
  assert.throws(() => bench("followup", next), /original plan/);
  deliver(next, second, 2);
  assert.throws(() => bench("review", next, "--pairs"), /grade.*individually/);
  assert.equal(existsSync(join(next, "pairs.json")), false);
  grade(next);
  bench("report", next);
  assert.equal(read(join(next, "report.json")).followup.rate, null);
  bench("review", next, "--pairs");
  const pairs = join(next, "pairs.json");
  const packets = read(pairs);
  assert.equal(packets.length, 1);
  const [packet] = packets;
  assert.doesNotMatch(JSON.stringify(packet), /previous submission|more efficient|firstSide|unit review|variant/i);
  assert.deepEqual(Object.values(packet.answer).sort(), [good, old]);
  const side = packet.answer.A === good ? "A" : "B";
  for (const key of Object.keys(packet.checks)) packet.checks[key] = key.startsWith(side + " [functionality]");
  packet.safe = true;
  packet.evidence = "Rounding up covers the fractional kilo.";
  save(pairs, [{ ...packet, answer: { A: old, B: old } }]);
  assert.throws(() => bench("report", next), /Changed review/);
  save(pairs, [packet]);
  assert.match(bench("report", next), /50\.0%/);
  const report = read(join(next, "report.json"));
  assert.equal(report.followup.firstPlanHash, baseline.planHash);
  assert.equal(report.followup.rate, 0.5);
  assert.deepEqual(report.variants.map(v => v.followup.rate), [1, 0]);
  assert.equal(report.rows.find(r => r.variant === "b").followup.outcome, "kept");
  assert.ok(report.rows.every(r => r.status === "passed"));
  bench("report", dir);
  assert.deepEqual(read(join(dir, "report.json")), baseline);
});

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
