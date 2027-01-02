#!/usr/bin/env node
import { join } from "node:path";
import { parseArgs } from "node:util";
import { requireThat, save, write } from "./lib/io.mjs";
import { sessionPlan } from "./lib/roles.mjs";
import { approval, openPlan, plan, prepare, select } from "./lib/plan.mjs";
import { analyze, execute, issue, pending, record } from "./lib/runner.mjs";
import { exportReviews, score } from "./lib/records.mjs";
import { markdown, report } from "./lib/report.mjs";

const help = `Usage
  node bench.mjs list [--catalog NAME|FILE.json] [--split development|regression|holdout|all]
  node bench.mjs roles CONFIG --out DIR [--manual | --confirm N [--adapter FILE.mjs]]
  node bench.mjs plan CONFIG --mode single|multi [--roles DIR] [--accept HASH] [--catalog NAME|FILE.json] [--split GROUP] [--cases ID,ID] [--repeats N] [--adapter FILE.mjs | --manual] [--out DIR]
  node bench.mjs run DIR --confirm N [--adapter FILE.mjs]
  node bench.mjs next DIR --out NEW_WORKSPACE
  node bench.mjs record DIR ID ANSWER_FILE [--metrics METRICS.json]
  node bench.mjs review DIR
  node bench.mjs report DIR

Catalogs: main (default, currently empty), open-source, all. List shows all splits.
Plan defaults to regression for main and development otherwise. roles and run require confirmation for model calls.
The review command writes an anonymous packet for independent grading.`;

async function main([command, ...args]) {
  if (!command || command === "--help") return console.log(help);
  const flags = {
    list: ["split", "catalog"],
    roles: ["out", "manual", "adapter", "confirm"],
    plan: ["mode", "roles", "accept", "catalog", "split", "cases", "repeats", "adapter", "manual", "out"],
    run: ["confirm", "adapter"],
    next: ["out"],
    record: ["metrics"],
    review: [],
    report: [],
  };
  requireThat(Object.hasOwn(flags, command), help);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(
      flags[command].map((name) => [name, { type: name === "manual" ? "boolean" : "string" }]),
    ),
  });
  requireThat(positionals.length === (command === "list" ? 0 : command === "record" ? 3 : 1), help);
  const [path] = positionals;
  if (command === "list") {
    for (const t of select({ catalog: values.catalog, split: values.split ?? "all" })) {
      console.log([t.split, t.family, t.kind, t.id].join("\t"));
    }
    return;
  }
  if (command === "roles") return analyze(path, values);
  if (command === "plan") {
    const p = plan(path, values);
    console.log("Catalog", p.catalog, "Mode", p.mode);
    console.log("Tasks", p.tasks.map((c) => c.id).join(", "));
    for (const v of p.variants) {
      const skills = v.skills.map((k) => k + "@" + p.skills[k].hash.slice(0, 8));
      console.log(
        v.id,
        v.model,
        v.effort,
        skills.join(" + ") || "no skills",
        v.instructions ? "+ project instructions" : "",
      );
      if (v.skills.length || p.mode === "multi") console.log(JSON.stringify(v.roles, null, 2));
    }
    const reviews = p.tasks.filter((c) => c.kind === "review").length * p.variants.length * p.repeats;
    const { initial, variable } = sessionPlan(p);
    const sessions = p.mode === "single" ? "sessions"
      : `attempts, ${initial} sessions${variable ? " plus revisions until approval" : " (fixed)"}`;
    console.log(
      `Tasks × variants × attempts = ${p.tasks.length} × ${p.variants.length} × ${p.repeats} = ${p.runs.length} ${sessions}, ${reviews} manual reviews.`,
    );
    const time = values.manual
      ? "timing from next to record unless supplied"
      : `${p.timeoutSeconds}s per session`;
    console.log(`Runner ${p.adapter.name}, ${time}. No model calls made.`);
    if (p.mode === "multi") console.log("Confirm these roles with --accept", approval(p));
    if (values.out) {
      prepare(values.out, p, values.accept);
      console.log(`Saved ${join(values.out, "plan.json")}`);
    }
    return;
  }
  const p = openPlan(path);
  if (command === "run") {
    const count = pending(path, p).length;
    let done = 0;
    await execute(path, p, values, (id) => console.log(`${++done}/${count} ${id}`));
    console.log(`${done} ${p.mode === "multi" ? "attempts" : "sessions"} executed. Use review for qualitative tasks, then report.`);
  } else if (command === "next") {
    console.log(JSON.stringify(issue(path, p, values.out)));
  } else if (command === "record") {
    record(path, p, positionals[1], positionals[2], values.metrics);
  } else if (command === "review") {
    const n = exportReviews(path, p);
    console.log(n ? `${n} reviews in ${join(path, "reviews.json")}` : "No completed review tasks.");
  } else {
    const data = report(p, score(path, p));
    const text = markdown(data);
    save(join(path, "report.json"), data, true);
    write(join(path, "report.md"), text, true);
    console.log(text);
  }
}

main(process.argv.slice(2)).catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
