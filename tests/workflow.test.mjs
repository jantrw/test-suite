import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { json, read, save } from "../lib/io.mjs";
import { openPlan } from "../lib/plan.mjs";
import { issue, record } from "../lib/runner.mjs";
import { exportReviews, score } from "../lib/records.mjs";

const cli = fileURLToPath(new URL("../bench.mjs", import.meta.url));
const bench = (...args) => execFileSync(process.execPath, [cli, ...args], { encoding: "utf8", stdio: "pipe" });

function setup(t) {
  const root = mkdtempSync(join(tmpdir(), "agents-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const file = join(root, "config.json");
  const roles = join(root, "roles");
  const dir = join(root, "trial");
  const skills = {
    hiddenA: { name: "atlas", file: "a.md" },
    hiddenB: { name: "maps", file: "b.md" },
  };
  writeFileSync(join(root, "a.md"), "Quartz");
  writeFileSync(join(root, "b.md"), "Basalt");
  save(file, {
    catalog: "open-source", repeats: 1, skills,
    variants: [
      { id: "red", model: "one", skills: Object.keys(skills) },
      { id: "blue", model: "two" },
    ],
  });
  return { root, file, roles, dir };
}

const solo = { policy: "single", reason: "Solo project" };
const team = {
  policy: "multi", reason: "Distinct responsibilities",
  contributors: [{ role: "Geographer", skills: ["atlas"] }],
  lead: { role: "Editor", skills: ["maps"] },
  reviewers: [{ role: "Reader", skills: ["atlas"] }, { role: "Critic", skills: ["maps"] }],
};

test("skill analysis is mandatory, scoped by kind and bound to the approved plan", (t) => {
  const { file, roles, dir } = setup(t);
  const cmd = ["plan", file, "--cases", "cursor-reuse", "--manual"];
  assert.throws(() => bench(...cmd), /Choose --mode/);
  assert.throws(() => bench(...cmd, "--mode", "single"), /Missing skill analysis/);
  bench("roles", file, "--manual", "--out", roles);
  const [name] = readdirSync(roles);
  const input = read(join(roles, name));
  assert.match(input, /Quartz/);
  assert.match(input, /Basalt/);
  assert.doesNotMatch(input, /cursor-reuse|hiddenA|hiddenB/);
  const response = join(roles, name.replace(/\.md$/, ".json"));
  const proposal = { fix: team, test: team, review: solo };
  save(response, proposal);
  cmd.push("--roles", roles);
  assert.throws(() => bench(...cmd, "--mode", "single"), /requires --mode multi/);
  const review = ["plan", file, "--roles", roles, "--cases", "loop-review"];
  assert.match(bench(...review, "--mode", "single"), /Mode single/);
  assert.throws(() => bench(...review, "--mode", "multi"), /requires --mode single/);
  cmd.push("--mode", "multi");
  const preview = bench(...cmd);
  assert.match(preview, /Geographer/);
  assert.match(preview, /Critic/);
  assert.match(preview, /9 sessions plus revisions/);
  assert.throws(() => bench(...cmd, "--out", dir), /--accept/);
  const accepted = preview.match(/--accept (\w+)/)[1];
  cmd.push("--out", dir, "--accept", accepted);
  save(response, { ...proposal, fix: { ...team, reviewers: team.reviewers.slice(1) } }, true);
  assert.throws(() => bench(...cmd), /--accept/);
  assert.ok(!existsSync(dir));
  save(response, { ...proposal, fix: { ...team, reviewers: [], contributors: [] } }, true);
  assert.throws(() => bench(...cmd), /at least two/);
  save(response, proposal, true);
  bench(...cmd);
  const plan = openPlan(dir);
  const tasks = [];
  for (const run of plan.runs) {
    const work = join(dir, run.id);
    const ticket = issue(dir, plan, work);
    if (run.variant === "red") {
      const responses = ["rain", "snow", "cloud", "sky", "APPROVE", "REVISE\nwind", "cold", "storm", "APPROVE", "APPROVE"];
      let current = ticket;
      for (const [i, response] of responses.entries()) {
        const path = i ? join(dir, "stage" + i) : work;
        if (i) current = issue(dir, plan, path);
        tasks.push(read(join(path, "TASK.md")));
        writeFileSync(join(path, "submission"), response);
        record(dir, plan, current.id, join(path, "submission"));
        if (i === 5) assert.equal(score(dir, plan).find((s) => s.id === run.id).status, "interrupted");
      }
    }
  }
  assert.equal(tasks.length, 10);
  assert.match(tasks[0], /Quartz/);
  assert.doesNotMatch(tasks[0], /Basalt|hiddenA/);
  assert.doesNotMatch(tasks[1], /Quartz|"rain"/);
  assert.doesNotMatch(tasks[2], /"rain"|"snow"/);
  assert.match(tasks[3], /"cloud"/);
  assert.doesNotMatch(tasks[3], /"rain"|"snow"|Quartz/);
  assert.match(tasks[4], /"rain".*"sky"/);
  assert.doesNotMatch(tasks[4], /"snow"|"cloud"/);
  assert.match(tasks[5], /"snow".*"sky"/);
  assert.match(tasks[6], /wind/);
  assert.match(tasks[7], /"cold".*wind/);
  assert.match(tasks[8], /"storm"/);
  assert.match(tasks[9], /"storm".*wind/);
  const red = plan.runs.find((r) => r.variant === "red");
  const result = join(dir, "results", red.id + ".json");
  const evidence = json(result);
  assert.equal(evidence.answer, "storm");
  assert.equal(evidence.approved, true);
  evidence.sessions.pop();
  save(result, evidence, true);
  assert.throws(() => score(dir, plan), /workflow evidence/);
});

test("a real adapter process per stage, resumable revisions, total usage and blind grading", (t) => {
  const { root, file, roles, dir } = setup(t);
  const adapter = join(root, "adapter.mjs");
  const inputs = join(root, "inputs.json");
  const log = join(root, "calls");
  writeFileSync(adapter, `
    import { readFileSync, writeFileSync, appendFileSync } from "node:fs";
    const path = new URL("inputs.json", import.meta.url);
    const queue = JSON.parse(readFileSync(path));
    const request = JSON.parse(readFileSync(0, "utf8"));
    appendFileSync(new URL("calls", import.meta.url), JSON.stringify([process.cwd(), request]) + "\\n");
    const answer = queue.shift();
    writeFileSync(path, JSON.stringify(queue));
    console.log(JSON.stringify({answer, usage: {tokens: 17, costUsd: 0.25}}));
  `);
  const proposal = { ...team, contributors: [], reviewers: team.reviewers.slice(0, 1) };
  save(inputs, [JSON.stringify({ fix: solo, test: solo, review: proposal })]);
  const analyze = ["roles", file, "--out", roles, "--adapter", adapter];
  assert.throws(() => bench(...analyze), /--confirm 1/);
  assert.ok(!existsSync(log));
  bench(...analyze, "--confirm", "1");
  const args = ["plan", file, "--cases", "loop-review", "--roles", roles, "--adapter", adapter, "--mode", "multi"];
  const hash = bench(...args).match(/--accept (\w+)/)[1];
  bench(...args, "--accept", hash, "--out", dir);
  const run = ["run", dir, "--adapter", adapter, "--confirm"];
  assert.throws(() => bench(...run, "0"), /--confirm N/);
  save(inputs, ["first", "draft A", "APPROVE", "second", "draft B", "REVISE\ncheck", "edited", "REVISE\nstill open"], true);
  assert.throws(() => bench(...run, "8"), /budget exhausted/);
  const plan = openPlan(dir);
  assert.equal(exportReviews(dir, plan), 1);
  assert.equal(score(dir, plan)[1].status, "interrupted");
  save(inputs, ["finished", "APPROVE"], true);
  bench(...run, "2");
  const calls = read(log).trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(new Set(calls.map(([cwd]) => cwd)).size, 11);
  assert.ok(calls.every(([cwd]) => !existsSync(cwd)));
  assert.match(calls[3][1].prompt, /draft A/);
  assert.doesNotMatch(calls[4][1].prompt, /draft A/);
  assert.match(calls[9][1].prompt, /still open/);
  assert.match(calls[10][1].prompt, /finished/);
  assert.equal(exportReviews(dir, plan), 2);
  const packets = json(join(dir, "reviews.json"));
  assert.deepEqual(packets.map((p) => p.answer).sort(), ["draft A", "finished"]);
  assert.doesNotMatch(JSON.stringify(packets), /REVISE|Basalt|Quartz|still open|Geographer/);
  bench("report", dir);
  const report = json(join(dir, "report.json"));
  assert.deepEqual(report.rows.map((r) => r.sessions), [3, 7]);
  assert.deepEqual(report.rows.map((r) => r.status), ["unverified", "unverified"]);
  assert.equal(report.metrics.tokens.total, 170);
  assert.equal(report.metrics.costUsd.total, 2.5);
});

test("teams without reviewers have exactly the planned attempts and sessions", (t) => {
  const { root, file, roles, dir } = setup(t);
  const config = json(file);
  config.variants[1].skills = ["hiddenA"];
  save(file, config, true);
  bench("roles", file, "--manual", "--out", roles);
  for (const prompt of readdirSync(roles)) {
    const lead = { role: "Writer", skills: ["atlas"] };
    const contributors = [{ role: "Translator", skills: ["atlas"] }];
    if (read(join(roles, prompt)).includes("Basalt")) {
      contributors.push({ role: "Archivist", skills: ["maps"] });
    }
    const test = { policy: "multi", reason: "Joint response", contributors, lead, reviewers: [] };
    save(join(roles, prompt.replace(/\.md$/, ".json")), { fix: solo, test, review: solo });
  }
  const adapter = join(root, "agent.mjs");
  writeFileSync(adapter, 'console.log(JSON.stringify({ answer: "REVISE\\nnotes", usage: { tokens: 5 } }));');
  const args = ["plan", file, "--roles", roles, "--adapter", adapter, "--mode", "multi",
    "--cases", "cache-test", "--repeats", "3"];
  const preview = bench(...args);
  assert.match(preview, /6 attempts, 15 sessions \(fixed\)/);
  bench(...args, "--out", dir, "--accept", preview.match(/--accept (\w+)/)[1]);
  const run = ["run", dir, "--adapter", adapter, "--confirm"];
  assert.throws(() => bench(...run, "6"), /--confirm 15/);
  assert.match(bench(...run, "15"), /6 attempts executed/);
  const rows = score(dir, openPlan(dir));
  assert.equal(rows.length, 6);
  assert.equal(rows.reduce((n, r) => n + r.metrics.tokens, 0), 75);
  assert.ok(rows.every((r) => r.approved === undefined && r.sessions === (r.variant === "red" ? 3 : 2)));
});

test("an ambiguous review never releases a draft for grading", (t) => {
  const { root, dir } = setup(t);
  const args = ["plan", "examples/models.json", "--mode", "multi", "--manual",
    "--catalog", "open-source", "--cases", "loop-review", "--repeats", "1"];
  const hash = bench(...args).match(/--accept (\w+)/)[1];
  bench(...args, "--out", dir, "--accept", hash);
  const response = join(root, "response");
  for (const [i, text] of ["bounds", "candidate", "I am unsure"].entries()) {
    const { id } = JSON.parse(bench("next", dir, "--out", join(root, String(i))));
    writeFileSync(response, text);
    const submit = () => bench("record", dir, id, response);
    if (i === 2) assert.throws(submit, /Invalid reviewer verdict/);
    else submit();
  }
  const plan = openPlan(dir);
  assert.equal(exportReviews(dir, plan), 0);
  assert.deepEqual(score(dir, plan).map((row) => row.status), ["error", "pending"]);
});
