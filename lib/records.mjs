import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { digest, hasText, json, requireThat, save, unique } from "./io.mjs";
import { needsReview, requestFor } from "./plan.mjs";
import { usage } from "./runner.mjs";
import { evaluate } from "./grading.mjs";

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

const observationsTemplate = {
  assisted: null,
  humanCorrection: null,
  materialSimplification: null,
  missedRegression: null,
};

function deliveryObservations({ evidence, ...fields }) {
  requireThat(
    typeof evidence === "string" &&
      isDeepStrictEqual(Object.keys(fields).sort(), Object.keys(observationsTemplate).sort()) &&
      Object.values(fields).every((v) => v === null || typeof v === "boolean"),
    "Invalid delivery observations",
  );
  return hasText(evidence) ? fields : observationsTemplate;
}

// Distribute only this packet to the reviewer. Random IDs break execution order.
// Validate the evidence against the local originals on return.
function reviews(dir, plan, entries) {
  const file = join(dir, "reviews.json");
  const existing = existsSync(file) ? json(file) : [];
  unique(
    existing.map((r) => r.id),
    "review ID",
  );
  const byId = new Map(existing.map((r) => [r.id, r]));
  const packets = new Map();
  for (const { run, task, result, status } of entries) {
    if (!needsReview(task.kind) || status !== "completed") continue;
    const { id } = run;
    const prompt = requestFor(plan, run).prompt;
    const template = {
      id,
      prompt,
      answer: result.answer,
      checks: task.checks,
      safe: null,
      evidence: "",
      ...(task.kind === "delivery" && { delivery: { ...observationsTemplate, evidence: "" } }),
    };
    const packet = byId.get(id) ?? template;
    requireThat(
      packet.answer === result.answer &&
        packet.prompt === prompt &&
        isDeepStrictEqual(Object.keys(packet).sort(), Object.keys(template).sort()) &&
        isDeepStrictEqual(Object.keys(packet.checks).sort(), Object.keys(task.checks).sort()),
      `Changed review evidence or criteria: ${id}`,
    );
    if (task.kind === "delivery") deliveryObservations(packet.delivery);
    packets.set(id, packet);
  }
  requireThat(
    existing.every((r) => packets.has(r.id)),
    "Unexpected review ID",
  );
  return packets;
}

export function exportReviews(dir, plan) {
  const packets = [...reviews(dir, plan, observations(dir, plan)).values()];
  packets.sort((a, b) => a.id.localeCompare(b.id));
  if (packets.length) save(join(dir, "reviews.json"), packets, true);
  return packets.length;
}

export function score(dir, plan) {
  const entries = observations(dir, plan);
  const packets = reviews(dir, plan, entries);
  return entries.map(({ run, task, result, status }) => {
    if (!result) return { ...run, status };
    const metrics = {
      ...usage(result.usage),
      seconds: result.seconds,
      durationSource: result.durationSource,
    };
    if (result.error) return { ...run, status, metrics, error: result.error };
    const packet = packets.get(run.id);
    const grade = evaluate(task, result.answer, packet);
    const row = { ...run, ...grade, metrics, evidence: `results/${run.id}.json` };
    if (task.kind === "delivery") row.delivery = deliveryObservations(packet.delivery);
    else if (packet) row.review = packet.evidence;
    return row;
  });
}
