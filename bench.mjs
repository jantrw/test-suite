#!/usr/bin/env node
import { join } from "node:path";
import { parseArgs } from "node:util";
import { requireThat, save, write } from "./lib/io.mjs";
import { openPlan, plan, prepare, select } from "./lib/plan.mjs";
import { execute, issue, pending, record } from "./lib/runner.mjs";
import { exportReviews, followup, score } from "./lib/records.mjs";
import { markdown, report } from "./lib/report.mjs";
import { reviewCriteria } from "./lib/grading.mjs";

const help = `Usage
  node bench.mjs list [--catalog NAME|FILE.json] [--split development|regression|holdout|all]
  node bench.mjs plan CONFIG [--catalog NAME|FILE.json] [--split GROUP] [--cases ID,ID] [--repeats N] [--adapter FILE.mjs | --manual] [--out DIR]
  node bench.mjs run DIR --confirm N [--adapter FILE.mjs]
  node bench.mjs next DIR --out NEW_WORKSPACE
  node bench.mjs record DIR ID ANSWER_FILE [--metrics METRICS.json]
  node bench.mjs review DIR [--pairs]
  node bench.mjs followup FIRST_DIR [--out NEW_DIR]
  node bench.mjs report DIR

Catalogs: main (default, currently empty), open-source, all. List shows all splits.
Plan defaults to regression for main and development otherwise. Only run starts model sessions.
The review command writes an anonymous packet for independent grading.`;

async function main([command, ...args]) {
  if (!command || command === "--help") return console.log(help);
  const flags = {
    list: ["split", "catalog"],
    plan: ["catalog", "split", "cases", "repeats", "adapter", "manual", "out"],
    run: ["confirm", "adapter"],
    next: ["out"],
    record: ["metrics"],
    review: ["pairs"],
    followup: ["out"],
    report: [],
  };
  requireThat(Object.hasOwn(flags, command), help);
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: Object.fromEntries(
      flags[command].map((name) => [name, { type: ["manual", "pairs"].includes(name) ? "boolean" : "string" }]),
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
  if (command === "plan" || command === "followup") {
    const p = command === "plan" ? plan(path, values) : followup(path, openPlan(path));
    console.log("Catalog", p.catalog);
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
    }
    const reviews = p.tasks.filter(reviewCriteria).length * p.variants.length * p.repeats;
    console.log(
      `Tasks × variants × attempts = ${p.tasks.length} × ${p.variants.length} × ${p.repeats} = ${p.runs.length} sessions, ${reviews} manual reviews.`,
    );
    if (p.followup) console.log("Changed submissions also need blind pair review.");
    const time = p.adapter.name === "manual"
      ? "timing from next to record unless supplied"
      : `${p.timeoutSeconds}s per session`;
    console.log(`Runner ${p.adapter.name}, ${time}. No model calls made.`);
    if (values.out) {
      prepare(values.out, p);
      console.log(`Saved ${join(values.out, "plan.json")}`);
    }
    return;
  }
  const p = openPlan(path);
  if (command === "run") {
    const count = pending(path, p).length;
    let done = 0;
    await execute(path, p, values, (id) => console.log(`${++done}/${count} ${id}`));
    console.log(`${done} sessions executed. Use review for qualitative tasks, then report.`);
  } else if (command === "next") {
    console.log(JSON.stringify(issue(path, p, values.out)));
  } else if (command === "record") {
    record(path, p, positionals[1], positionals[2], values.metrics);
  } else if (command === "review") {
    const n = exportReviews(path, p, values.pairs);
    const file = values.pairs ? "pairs.json" : "reviews.json";
    console.log(n ? `${n} reviews in ${join(path, file)}` : "No completed review tasks.");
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
