import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { digest, json, read, requireThat, save, write } from "./io.mjs";
import { analysisRequest, sessionPlan, teamFor } from "./roles.mjs";
import { replay } from "./workflow.mjs";
import { experiment, requestFor, runner } from "./plan.mjs";

export function usage(data = {}) {
  requireThat(data && typeof data === "object" && !Array.isArray(data), "Invalid usage data");
  const values = {};
  for (const key of [
    "inputTokens",
    "cachedInputTokens",
    "cacheWriteInputTokens",
    "outputTokens",
    "reasoningOutputTokens",
    "tokens",
    "toolCalls",
    "costUsd",
  ]) {
    const n = data[key] ?? null;
    requireThat(
      n === null || (n >= 0 && (key === "costUsd" ? Number.isFinite(n) : Number.isSafeInteger(n))),
      `Invalid ${key}`,
    );
    values[key] = n;
  }
  requireThat(
    Object.keys(data).every((key) => Object.hasOwn(values, key)),
    "Unknown usage field",
  );
  const { inputTokens: input, outputTokens: output, tokens } = values;
  for (const [part, whole, name] of [
    [values.cachedInputTokens, input, "cached"],
    [values.cacheWriteInputTokens, input, "cache write"],
    [values.reasoningOutputTokens, output, "reasoning"],
  ]) {
    requireThat(part === null || (whole !== null && part <= whole), `Invalid ${name} token count`);
  }
  const known = (input ?? 0) + (output ?? 0);
  const complete = input !== null && output !== null;
  requireThat(
    Number.isSafeInteger(known) && (tokens === null || (complete ? tokens === known : tokens >= known)),
    "Invalid total token count",
  );
  if (complete) values.tokens = known;
  return values;
}

export function parseCodex(stdout) {
  const events = stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const finished = events.filter((e) => e.type === "turn.completed");
  const items = events.filter((e) => e.type === "item.completed").map((e) => e.item);
  requireThat(
    finished.length === 1 && !events.some((e) => e.type === "turn.failed"),
    "Incomplete Codex turn",
  );
  const answer = items.filter((i) => i.type === "agent_message").at(-1)?.text;
  const tokens = finished[0].usage;
  const calls = events.filter(
    (e) =>
      ["item.started", "item.completed"].includes(e.type) &&
      ["command_execution", "file_change", "mcp_tool_call", "web_search", "collab_tool_call"].includes(
        e.item.type,
      ),
  );
  const measured = {
    inputTokens: tokens?.input_tokens,
    cachedInputTokens: tokens?.cached_input_tokens,
    cacheWriteInputTokens: tokens?.cache_write_input_tokens,
    outputTokens: tokens?.output_tokens,
    reasoningOutputTokens: tokens?.reasoning_output_tokens,
    toolCalls: new Set(calls.map((e) => e.item.id)).size,
  };
  if (items.some((i) => i.type === "error") || events.some((e) => e.type === "error")) {
    // A configuration warning invalidates the comparison even if the provider charged for a turn.
    const error = new Error("Incomplete Codex turn");
    error.usage = usage(measured);
    throw error;
  }
  return { answer, usage: measured };
}

export function codexCommand({ model, effort, instructions, prompt }) {
  const flags = [
    "apps",
    "browser_use",
    "goals",
    "hooks",
    "image_generation",
    "memories",
    "multi_agent",
    "plugins",
    "shell_tool",
    "skill_search",
    "view_image",
  ];
  const config = [
    "skills.bundled.enabled=false",
    "skills.include_instructions=false",
    "project_doc_max_bytes=0",
    "include_environment_context=false",
    'web_search="disabled"',
    `model_reasoning_effort=${JSON.stringify(effort)}`,
  ];
  return {
    program: "codex",
    args: [
      "exec",
      "--ephemeral",
      "--json",
      "--skip-git-repo-check",
      "--ignore-user-config",
      "--strict-config",
      "--sandbox",
      "read-only",
      ...flags.flatMap((name) => ["--disable", name]),
      ...config.flatMap((value) => ["-c", value]),
      "--model",
      model,
      "-",
    ],
    stdin: [instructions, prompt].filter(Boolean).join("\n\n"),
  };
}

function invoke(request, adapter, cwd, timeout) {
  const { program, args, stdin } = adapter
    ? { program: process.execPath, args: [resolve(adapter)], stdin: JSON.stringify(request) }
    : codexCommand(request);
  return new Promise((resolve, reject) => {
    const child = execFile(
      program,
      args,
      {
        cwd,
        timeout,
        killSignal: "SIGKILL",
        maxBuffer: 8 * 1024 * 1024,
        windowsHide: true,
      },
      (error, stdout) => {
        // Adapter errors and verbose CLI logs can contain credentials or private inputs.
        const failure = error
          ? error.killed
            ? "timeout or output limit"
            : `runner exit ${error.code}`
          : "invalid runner response";
        try {
          const response = adapter ? JSON.parse(stdout) : parseCodex(stdout);
          const metrics = usage(response.usage);
          if (error || typeof response.answer !== "string")
            return resolve({ error: failure, usage: metrics });
          resolve({ answer: response.answer, usage: metrics });
        } catch (reason) {
          resolve({ error: failure, usage: reason.usage });
        }
      },
    );
    child.stdin.on("error", (err) => {
      if (err.code !== "EPIPE") reject(new Error("could not write runner input"));
    });
    child.stdin.end(stdin);
  });
}

export function pending(dir, plan) {
  return plan.runs.filter((run) => {
    if (existsSync(join(dir, "results", run.id + ".json"))) return false;
    if (!existsSync(join(dir, "started", run.id + ".json"))) return true;
    return plan.mode === "multi" && !existsSync(ticket(dir, plan, run).claim);
  });
}

function summary(sessions, outcome) {
  const sum = (values) => values.includes(null) ? null : values.reduce((a, b) => a + b, 0);
  const uses = sessions.map((s) => usage(s.usage));
  const totals = {};
  for (const key of Object.keys(usage())) totals[key] = sum(uses.map((u) => u[key]));
  const sources = new Set(sessions.map((s) => s.durationSource));
  return {
    ...outcome,
    seconds: sum(sessions.map((s) => s.seconds)),
    durationSource: sources.size === 1 ? sessions[0].durationSource : "mixed",
    usage: usage(totals),
    sessions,
  };
}

// A claim is written before each billable session. Never replay a claimed call.
// A completed handoff unlocks the next ticket, even across budget pauses.
function ticket(dir, plan, run) {
  const first = join(dir, "started", run.id + ".json");
  if (!teamFor(plan, run)) {
    return { id: run.id, claim: first, request: requestFor(plan, run) };
  }
  const sessions = [];
  let id = run.id;
  while (existsSync(join(dir, "turns", id + ".json"))) {
    sessions.push(json(join(dir, "turns", id + ".json")));
    id = run.id + "." + sessions.length;
  }
  const next = replay(plan, run, sessions);
  requireThat(!next.done, "Workflow already complete");
  const claim = sessions.length ? join(dir, "turns", id + ".claim.json") : first;
  return { ...next.value, id, claim, sessions };
}

function reserve(current, planHash) {
  save(current.claim, {
    id: current.id,
    planHash,
    requestHash: digest(current.request),
    startedAtMs: Date.now(),
  });
}

function finish(dir, plan, run, current, session, planHash) {
  const file = join(dir, "results", run.id + ".json");
  const claim = { id: run.id, planHash };
  if (!current.sessions) {
    save(file, { ...claim, ...session });
    return { done: true, error: session.error };
  }
  const { phase, role, round, sessions } = current;
  sessions.push({ phase, role, round, ...session });
  const next = replay(plan, run, sessions);
  if (!next.done) {
    save(join(dir, "turns", current.id + ".json"), sessions.at(-1));
    return { done: false };
  }
  save(file, { ...claim, ...summary(sessions, next.value) });
  return { done: true, error: next.value.error };
}

export function issue(dir, plan, out) {
  requireThat(plan.adapter.name === "manual" && out, "Use a manual plan and --out with a new directory");
  const [run] = pending(dir, plan);
  requireThat(run, "No unstarted sessions available");
  const current = ticket(dir, plan, run);
  const { id, request, phase, role, round } = current;
  const { model, effort, instructions, prompt } = request;
  mkdirSync(out, { mode: 0o700 });
  reserve(current, digest(plan));
  write(join(out, "TASK.md"), [instructions, prompt].filter(Boolean).join("\n\n"));
  return { id, model, effort, phase, role, round };
}

export function record(dir, plan, id, answerFile, metricsFile) {
  const run = plan.runs.find((r) => r.id === id.split(".")[0]);
  requireThat(plan.adapter.name === "manual" && run, "Unknown manual run");
  const current = ticket(dir, plan, run);
  requireThat(id === current.id, "Wrong session");
  const claim = json(current.claim);
  requireThat(claim.id === id && claim.planHash === digest(plan) && claim.requestHash === digest(current.request),
    "Wrong session");
  const data = metricsFile ? json(metricsFile) : {};
  requireThat(data && typeof data === "object" && !Array.isArray(data), "Invalid metrics file");
  const { seconds: reported = null, ...metrics } = data;
  requireThat(reported === null || (Number.isFinite(reported) && reported >= 0), "Invalid duration");
  const elapsed = Date.now() - claim.startedAtMs;
  const seconds = reported ?? (Number.isSafeInteger(elapsed) && elapsed >= 0 ? elapsed / 1000 : null);
  const session = {
    seconds,
    durationSource: reported !== null ? "reported" : seconds !== null ? "next-to-record" : null,
    usage: usage(metrics),
    answer: read(answerFile),
  };
  const result = finish(dir, plan, run, current, session, claim.planHash);
  if (result.error) throw new Error(result.error);
}

function checkProfile(adapter) {
  if (!adapter) {
    // --ignore-user-config does not suppress the global AGENTS.md.
    const home = process.env.CODEX_HOME ?? join(homedir(), ".codex");
    for (const file of ["AGENTS.override.md", "AGENTS.md"]) {
      requireThat(
        !existsSync(join(home, file)),
        "Use a clean CODEX_HOME without global AGENTS instructions",
      );
    }
  }
}

async function freshSession(request, adapter, timeoutSeconds) {
  const cwd = mkdtempSync(join(tmpdir(), "trial-"));
  try {
    const start = performance.now();
    const result = await invoke(request, adapter, cwd, timeoutSeconds * 1000)
      .catch(() => ({ error: "Could not invoke runner" }));
    return { ...result, seconds: (performance.now() - start) / 1000, durationSource: "runner" };
  } finally {
    rmSync(cwd, { force: true, recursive: true });
  }
}

export async function analyze(file, { out, adapter, manual, confirm }) {
  const { variants, skills, timeoutSeconds } = experiment(file);
  const jobs = new Map();
  for (const v of variants.filter((v) => v.skills.length)) {
    const request = analysisRequest(v, skills);
    const key = digest(request);
    jobs.set(key, request);
    console.log(v.id, v.model, v.effort, key + ".json");
  }
  requireThat(jobs.size, "No skills to analyze");
  requireThat(out && !(manual && adapter), "Supply --out DIR and choose one runner");
  if (!manual) {
    requireThat(Number(confirm) === jobs.size, `To analyze skill texts supply --confirm ${jobs.size}`);
    checkProfile(adapter);
  }
  mkdirSync(dirname(out), { recursive: true, mode: 0o700 });
  mkdirSync(out, { mode: 0o700 });
  for (const [key, request] of jobs) {
    const path = join(out, key);
    if (manual) {
      write(path + ".md", request.instructions + "\n\n" + request.prompt);
      continue;
    }
    const result = await freshSession(request, adapter, timeoutSeconds);
    requireThat(!result.error, "Skill analysis failed: " + result.error);
    let response;
    try {
      response = JSON.parse(result.answer);
    } catch {
      throw new Error("Skill analysis did not return JSON");
    }
    save(path + ".json", response);
  }
  if (manual) console.log("Give each .md to a fresh analyst and save its JSON answer beside it with the same basename.");
}

export async function execute(dir, plan, { adapter, confirm }, progress = () => {}) {
  requireThat(digest(runner(adapter)) === digest(plan.adapter), "Use the same adapter file as in the plan");
  const remaining = pending(dir, plan);
  if (!remaining.length) return;
  let budget = Number(confirm);
  if (sessionPlan(plan).variable) {
    requireThat(Number.isSafeInteger(budget) && budget > 0,
      "Supply --confirm N for at most N agent sessions. Run again to continue after a pause.");
  } else {
    const { initial } = sessionPlan(plan, remaining);
    requireThat(budget === initial,
      `${initial} unstarted sessions. To run them supply --confirm ${initial}`);
  }
  checkProfile(adapter);
  const planHash = digest(plan);
  for (const run of remaining) {
    while (true) {
      requireThat(budget > 0, "Session budget exhausted. Progress saved. Resume with run and --confirm N.");
      const current = ticket(dir, plan, run);
      reserve(current, planHash);
      budget--;
      const session = await freshSession(current.request, adapter, plan.timeoutSeconds);
      const result = finish(dir, plan, run, current, session, planHash);
      if (result.error) throw new Error(`${current.id}: ${result.error}. Stopped before starting another session.`);
      if (result.done) break;
    }
    progress(run.id);
  }
}
