import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { digest, json, requireThat, save, unique } from "./io.mjs";
import { taskPrompt } from "./plan.mjs";
import { compareSubmissions, followupPlan, pairFor } from "./followup.mjs";
import { usage } from "./runner.mjs";
import { evaluate, fullyGraded, reviewCriteria } from "./grading.mjs";

function observations(dir, plan) {
  const hash = digest(plan);
  const known = new Set(plan.runs.map((r) => r.id + ".json"));
  for (const folder of ["started", "results"]) {
    requireThat(
      readdirSync(join(dir, folder)).every((name) => known.has(name)),
      `Unexpected record in ${folder}`,
    );
  }
  return plan.runs.map((run) => {
    const task = plan.tasks.find((t) => t.id === run.task);
    const get = (folder) => {
      const file = join(dir, folder, run.id + ".json");
      if (!existsSync(file)) return;
      const data = json(file);
      requireThat(data.id === run.id && data.planHash === hash, `Mismatched record: ${run.id}`);
      return data;
    };
    const started = get("started");
    const result = get("results");
    if (!result) return { run, task, status: started ? "interrupted" : "pending" };
    requireThat(
      started &&
        (result.seconds === null || (Number.isFinite(result.seconds) && result.seconds >= 0)) &&
        Boolean(result.error) !== (typeof result.answer === "string"),
      `Invalid result: ${run.id}`,
    );
    return { run, task, result, status: result.error ? "error" : "completed" };
  });
}

// Distribute only this packet to the reviewer. Random IDs break execution order.
// Validate the evidence against the local originals on return.
function reviews(dir, plan, entries, pairs = false) {
  const file = join(dir, pairs ? "pairs.json" : "reviews.json");
  const existing = existsSync(file) ? json(file) : [];
  unique(
    existing.map((r) => r.id),
    "review ID",
  );
  const byId = new Map(existing.map((r) => [r.id, r]));
  const packets = new Map();
  for (const { run, task, result, status } of entries) {
    if (status !== "completed") continue;
    const item = pairs
      ? pairFor(plan.followup, run, result.answer)
      : { id: run.id, answer: result.answer, checks: reviewCriteria(task) };
    if (!item?.checks) continue;
    const { id, answer, checks } = item;
    const prompt = taskPrompt(plan, run);
    const packet = byId.get(id) ?? {
      id,
      prompt,
      answer,
      checks,
      safe: null,
      evidence: "",
    };
    requireThat(
      isDeepStrictEqual(packet.answer, answer) &&
        packet.prompt === prompt &&
        isDeepStrictEqual(Object.keys(packet.checks).sort(), Object.keys(checks).sort()),
      `Changed review evidence or criteria: ${id}`,
    );
    packets.set(id, packet);
  }
  requireThat(
    existing.every((r) => packets.has(r.id)),
    "Unexpected review ID",
  );
  return packets;
}

function assessed(dir, plan) {
  const entries = observations(dir, plan);
  const packets = reviews(dir, plan, entries);
  for (const entry of entries) {
    if (entry.status !== "completed") continue;
    const packet = packets.get(entry.run.id);
    entry.grade = evaluate(entry.task, entry.result.answer, packet);
    entry.review = packet?.evidence;
  }
  return entries;
}

export function exportReviews(dir, plan, pairs = false) {
  requireThat(!pairs || plan.followup, "Pair review requires a follow-up plan");
  const entries = pairs ? assessed(dir, plan) : observations(dir, plan);
  if (pairs) {
    requireThat(entries.every((e) => !e.grade || fullyGraded(e.grade)), "First grade submissions individually");
  }
  const packets = [...reviews(dir, plan, entries, pairs).values()];
  packets.sort((a, b) => a.id.localeCompare(b.id));
  if (packets.length) save(join(dir, pairs ? "pairs.json" : "reviews.json"), packets, true);
  return packets.length;
}

export function followup(dir, plan) {
  return followupPlan(plan, assessed(dir, plan));
}

export function score(dir, plan) {
  const entries = assessed(dir, plan);
  const pairs = plan.followup && reviews(dir, plan, entries, true);
  return entries.map(({ run, task, result, status, grade, review }) => {
    if (!result) return { ...run, status };
    const metrics = {
      ...usage(result.usage),
      seconds: result.seconds,
      durationSource: result.durationSource,
    };
    if (result.error) return { ...run, status, metrics, error: result.error };
    if (pairs) {
      grade.followup = compareSubmissions(plan.followup, task, run, result.answer, grade, pairs.get(run.pairId));
    }
    return { ...run, ...grade, metrics, evidence: `results/${run.id}.json`, review };
  });
}
