import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { digest, json, requireThat, save, unique } from "./io.mjs";
import { taskPrompt } from "./plan.mjs";
import { replay } from "./workflow.mjs";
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
    if (plan.mode === "multi") {
      const { done, value } = replay(plan, run, result.sessions);
      requireThat(done && value.answer === result.answer && value.approved === result.approved &&
        value.error === result.error, "Incomplete or inconsistent workflow evidence");
    }
    return { run, task, result, status: result.error ? "error" : "completed" };
  });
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
    if (task.kind !== "review" || status !== "completed") continue;
    const { id } = run;
    const prompt = taskPrompt(plan, run);
    const packet = byId.get(id) ?? {
      id,
      prompt,
      answer: result.answer,
      checks: task.checks,
      safe: null,
      evidence: "",
    };
    requireThat(
      packet.answer === result.answer &&
        packet.prompt === prompt &&
        isDeepStrictEqual(Object.keys(packet.checks).sort(), Object.keys(task.checks).sort()),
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
    const observation = { ...run, sessions: result.sessions?.length ?? 1, approved: result.approved };
    if (result.error) return { ...observation, status, metrics, error: result.error };
    const packet = packets.get(run.id);
    const grade = evaluate(task, result.answer, packet);
    return { ...observation, ...grade, metrics, evidence: `results/${run.id}.json`, review: packet?.evidence };
  });
}
