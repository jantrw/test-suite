import { execFile } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { performance } from "node:perf_hooks";
import { digest, json, read, requireThat, save, write } from "./io.mjs";
import { requestFor, runner } from "./plan.mjs";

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
  return plan.runs.filter((run) => !existsSync(join(dir, "started", run.id + ".json")));
}

export function issue(dir, plan, out) {
  requireThat(plan.adapter.name === "manual" && out, "Use a manual plan and --out with a new directory");
  const [run] = pending(dir, plan);
  requireThat(run, "No unstarted sessions");
  const { model, effort, instructions, prompt } = requestFor(plan, run);
  mkdirSync(out, { mode: 0o700 });
  save(join(dir, "started", run.id + ".json"), {
    id: run.id,
    planHash: digest(plan),
    startedAtMs: Date.now(),
  });
  write(join(out, "TASK.md"), [instructions, prompt].filter(Boolean).join("\n\n"));
  return { id: run.id, model, effort };
}

export function record(dir, plan, id, answerFile, metricsFile) {
  requireThat(
    plan.adapter.name === "manual" && plan.runs.some((run) => run.id === id),
    "Unknown manual run",
  );
  const claim = json(join(dir, "started", id + ".json"));
  requireThat(claim.id === id && claim.planHash === digest(plan), "Wrong session");
  const data = metricsFile ? json(metricsFile) : {};
  requireThat(data && typeof data === "object" && !Array.isArray(data), "Invalid metrics file");
  const { seconds: reported = null, ...metrics } = data;
  requireThat(reported === null || (Number.isFinite(reported) && reported >= 0), "Invalid duration");
  // Separate processes share a wall clock. Operator and queue delays are part of this interval.
  const elapsed = Date.now() - claim.startedAtMs;
  const seconds = reported ?? (Number.isSafeInteger(elapsed) && elapsed >= 0 ? elapsed / 1000 : null);
  save(join(dir, "results", id + ".json"), {
    ...claim,
    seconds,
    durationSource: reported !== null ? "reported" : seconds !== null ? "next-to-record" : null,
    usage: usage(metrics),
    answer: read(answerFile),
  });
}

export async function execute(dir, plan, { adapter, confirm }, progress = () => {}) {
  requireThat(digest(runner(adapter)) === digest(plan.adapter), "Use the same adapter file as in the plan");
  const remaining = pending(dir, plan);
  if (!remaining.length) return;
  requireThat(
    Number(confirm) === remaining.length,
    `${remaining.length} unstarted sessions. To run them supply --confirm ${remaining.length}`,
  );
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
  const planHash = digest(plan);
  for (const run of remaining) {
    const id = run.id;
    const cwd = mkdtempSync(join(tmpdir(), "trial-"));
    try {
      // A claim survives interruption. A resume must never bill the same cell twice.
      save(join(dir, "started", id + ".json"), { id, planHash });
      const start = performance.now();
      let result;
      try {
        result = await invoke(requestFor(plan, run), adapter, cwd, plan.timeoutSeconds * 1000);
      } catch (error) {
        result = { error: error.message };
      }
      const seconds = (performance.now() - start) / 1000;
      save(join(dir, "results", id + ".json"), {
        id,
        planHash,
        seconds,
        durationSource: "runner",
        ...result,
      });
      progress(id);
      if (result.error) throw new Error(`${id}: ${result.error}. Stopped before starting another session.`);
    } finally {
      rmSync(cwd, { force: true, recursive: true });
    }
  }
}
