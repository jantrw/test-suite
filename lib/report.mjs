import { digest } from "./io.mjs";

function measurements(metrics, prices) {
  const { inputTokens: input, cachedInputTokens: cached, outputTokens: output } = metrics;
  const split = input != null && output != null;
  const tokens = split ? input + output : (metrics.tokens ?? null);
  let estimatedUsd = null;
  if (split && prices && (cached != null || input === 0 || prices.cached === prices.input)) {
    const hits = cached ?? 0;
    estimatedUsd = ((input - hits) * prices.input + hits * prices.cached + output * prices.output) / 1e6;
  }
  return { ...metrics, tokens, estimatedUsd };
}

function counts(rows) {
  const tally = {
    planned: rows.length,
    passed: 0,
    failed: 0,
    unverified: 0,
    interrupted: 0,
    error: 0,
    pending: 0,
  };
  for (const row of rows) tally[row.status]++;
  const complete = tally.passed + tally.failed === tally.planned;
  return { ...tally, complete, passRate: complete ? tally.passed / tally.planned : null };
}

function resources(rows, totals) {
  const metrics = {};
  for (const key of [
    "inputTokens",
    "cachedInputTokens",
    "cacheWriteInputTokens",
    "outputTokens",
    "reasoningOutputTokens",
    "tokens",
    "seconds",
    "toolCalls",
    "costUsd",
    "estimatedUsd",
  ]) {
    const known = rows.map((r) => r.metrics?.[key]).filter((n) => n != null);
    const total = known.length === rows.length ? known.reduce((a, b) => a + b, 0) : null;
    metrics[key] = {
      measured: known.length,
      total,
      mean: total !== null ? total / rows.length : null,
      perSuccess: total !== null && totals.complete && totals.passed ? total / totals.passed : null,
    };
  }
  return metrics;
}

function summarize(plan, variant, rows) {
  const totals = counts(rows);
  const tasks = Object.fromEntries(
    plan.tasks.map(({ id }) => [id, counts(rows.filter((r) => r.task === id))]),
  );
  return {
    id: variant.id,
    roles: variant.roles && Object.fromEntries(Object.entries(variant.roles).map(([kind, spec]) =>
      [kind, {
        policy: spec.policy,
        contributors: spec.contributors?.length,
        reviewers: spec.reviewers?.length,
        hash: spec.lead && digest([spec.contributors, spec.lead, spec.reviewers]),
      }],
    )),
    model: variant.model,
    effort: variant.effort,
    skills: variant.skills.map((k) => {
      const { name, label, hash } = plan.skills[k];
      return { name, label, hash };
    }),
    instructionsHash: variant.instructions ? digest(variant.instructions) : null,
    ...totals,
    metrics: resources(rows, totals),
    tasks,
    consistentPasses: Object.values(tasks).filter((t) => t.passed === t.planned).length,
    mixed: Object.keys(tasks).filter((id) => tasks[id].passed && tasks[id].failed),
    safetyAssessed: rows.filter((r) => typeof r.safe === "boolean").length,
    unsafe: rows.filter((r) => r.safe === false).map((r) => r.id),
  };
}

const decided = (r) => ["passed", "failed"].includes(r.status);

function compare(plan, a, b, groups) {
  const changed = ["model", "effort", "instructionsHash"].filter((k) => a[k] !== b[k]);
  const skillSet = (v) => v.skills.map((s) => [s.name, s.hash]);
  if (digest(skillSet(a)) !== digest(skillSet(b))) changed.push("skills");
  if (plan.mode === "multi" && digest(a.roles) !== digest(b.roles)) changed.push("roles");
  const pairs = { wins: 0, losses: 0, ties: 0, unknown: 0 };
  const regressions = [];
  const improvements = [];
  for (const task of plan.tasks) {
    const [before, after] = [a, b].map((v) => groups.get(v.id).filter((r) => r.task === task.id));
    for (const old of before) {
      const current = after.find((r) => r.attempt === old.attempt);
      if (!decided(old) || !decided(current)) pairs.unknown++;
      else if (old.status === current.status) pairs.ties++;
      else if (current.status === "passed") pairs.wins++;
      else pairs.losses++;
    }
    const compareCriterion = (criterion, get) => {
      const left = before.map(get);
      const right = after.map(get);
      const earned = (answers) => answers.filter((x) => x === true).length;
      const detail = { task: task.id, criterion, before: earned(left), after: earned(right) };
      const complete = [...left, ...right].every((x) => typeof x === "boolean");
      // A witnessed loss against a clean baseline remains visible even if another run is missing.
      if ((left.every(Boolean) && right.includes(false)) || (complete && detail.before > detail.after)) {
        regressions.push({ ...detail, complete });
      } else if (complete && detail.after > detail.before) {
        improvements.push(detail);
      }
    };
    for (const key of Object.keys(task.checks)) compareCriterion(key, (r) => r.checks?.[key]);
    if (task.kind === "review") compareCriterion("Safety", (r) => r.safe);
  }
  return {
    from: a.id,
    to: b.id,
    changed,
    pairs,
    regressions,
    improvements,
    passRateDelta: a.complete && b.complete ? b.passRate - a.passRate : null,
  };
}

export function report(plan, scores) {
  const rates = new Map(plan.variants.map((v) => [v.id, plan.rates[v.model]]));
  const rows = scores.map((r) =>
    r.metrics ? { ...r, metrics: measurements(r.metrics, rates.get(r.variant)) } : r,
  );
  const groups = Map.groupBy(rows, (r) => r.variant);
  const variants = plan.variants.map((v) => summarize(plan, v, groups.get(v.id)));
  const comparisons = variants.flatMap((a, i) =>
    variants.slice(i + 1).map((b) => compare(plan, a, b, groups)),
  );
  return {
    planHash: digest(plan),
    casesHash: digest(plan.tasks),
    catalog: plan.catalog,
    adapter: plan.adapter,
    mode: plan.mode,
    repeats: plan.repeats,
    timeoutSeconds: plan.timeoutSeconds,
    rates: plan.rates,
    metrics: resources(rows, counts(rows)),
    tasks: plan.tasks.map(({ id, family, split, source, kind }) => ({ id, family, split, source, kind })),
    variants,
    comparisons,
    rows,
  };
}

function display(n, decimals = 0) {
  if (n == null) return "—";
  const rounded = n.toFixed(decimals);
  return n !== 0 && Number(rounded) === 0 ? String(n) : rounded;
}
const percent = (n) => (n == null ? "—" : (100 * n).toFixed(1) + "%");
const cell = (value) => String(value).replaceAll("|", "\\|").replaceAll(/\r?\n/g, " ");
const row = (...cells) => "| " + cells.map(cell).join(" | ") + " |";

export function markdown(data) {
  const lines = [
    "# Personal benchmark",
    "",
    ...(data.catalog ? [`Catalog \`${data.catalog}\`.`, ""] : []),
    `Tasks × variants × attempts = ${data.tasks.length} × ${data.variants.length} × ${data.repeats}. Case snapshot \x60${data.casesHash.slice(0, 12)}\x60. Runner \x60${cell(data.adapter.name)}\x60.`,
    "",
    "| Variant | Model | Effort | Skills | Passed / planned | Rate | All attempts passed | Mixed | Unsafe / reviewed |",
    "|---|---|---|---|---:|---:|---:|---:|---:|",
  ];
  for (const v of data.variants) {
    const skills = v.skills.map((s) => `${s.name} (${s.label}@${s.hash.slice(0, 8)})`).join(", ") || "none";
    const safety = v.safetyAssessed ? `${v.unsafe.length}/${v.safetyAssessed}` : "—";
    lines.push(
      row(
        v.id,
        v.model,
        v.effort,
        skills,
        `${v.passed}/${v.planned}`,
        percent(v.passRate),
        `${v.consistentPasses}/${data.tasks.length}`,
        v.mixed.length,
        safety,
      ),
    );
  }
  if (data.mode) lines.push("", "Agent mode: " + data.mode + ".");
  if (data.mode === "multi") {
    lines.push("", "## Agent workflows", "",
      "Reviewers must approve the same submission before grading. Incomplete attempts remain ungraded.", "");
    for (const v of data.variants) {
      for (const [kind, { contributors, reviewers }] of Object.entries(v.roles)) {
        lines.push(`- ${v.id} (${kind}): ${contributors} contributors, 1 lead, ${reviewers} reviewers.`);
      }
    }
  }
  for (const v of data.variants.filter((v) => v.instructionsHash)) {
    lines.push(
      "",
      `Project instructions for ${v.id} have digest \x60${v.instructionsHash.slice(0, 12)}\x60.`,
    );
  }
  lines.push(
    "",
    "## Resources",
    "",
    "| Variant | Tokens | Tokens / success | Total s | Mean s | Tool calls | Billed USD | Billed / success | Est. USD | Est. / success |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|",
  );
  const all = { id: "**All variants**", metrics: data.metrics, planned: data.rows.length };
  for (const { id, metrics: m, planned } of [...data.variants, all]) {
    const total = (metric, digits) =>
      metric.measured && metric.measured < planned
        ? `— (${metric.measured}/${planned})`
        : display(metric.total, digits);
    lines.push(
      row(
        id,
        total(m.tokens),
        display(m.tokens.perSuccess, 1),
        total(m.seconds, 3),
        display(m.seconds.mean, 3),
        total(m.toolCalls),
        total(m.costUsd, 6),
        display(m.costUsd.perSuccess, 6),
        total(m.estimatedUsd, 6),
        display(m.estimatedUsd.perSuccess, 6),
      ),
    );
  }
  lines.push(
    "",
    "Times sum individual attempts, including failures. Grading is excluded. A dash means incomplete data or no denominator. Fractions show measured attempts. Estimates use the supplied rates.",
    "",
    "## Tasks",
    "",
    row("Task", ...data.variants.map((v) => v.id)),
    "|---|" + "---:|".repeat(data.variants.length),
  );
  for (const { id } of data.tasks) {
    const cells = data.variants.map((v) => {
      const t = v.tasks[id];
      return `${t.passed}/${t.planned}${t.complete ? "" : " *"}`;
    });
    lines.push(row(id, ...cells));
  }
  if (data.variants.some((v) => !v.complete)) lines.push("", "\\* Incomplete grading or execution.");
  for (const v of data.variants.filter((v) => !v.complete)) {
    lines.push(
      `- ${v.id} has ${v.pending} pending, ${v.interrupted} interrupted, ${v.error} runner errors and ${v.unverified} unverified.`,
    );
  }
  lines.push(
    "",
    "## Paired comparisons",
    "",
    "| Candidate vs reference | Changed factors | Pass rate change | Wins | Losses | Ties | Unknown | Improved checks | Regressions |",
    "|---|---|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const c of data.comparisons) {
    const p = c.pairs;
    const changed = c.changed.map((k) => (k === "instructionsHash" ? "project instructions" : k));
    const delta = c.passRateDelta === null ? "—" : (100 * c.passRateDelta).toFixed(1) + " pp";
    lines.push(
      row(
        `${c.to} vs ${c.from}`,
        changed.join(", "),
        delta,
        p.wins,
        p.losses,
        p.ties,
        p.unknown,
        c.improvements.length,
        c.regressions.length,
      ),
    );
  }
  for (const c of data.comparisons.filter((c) => c.regressions.length)) {
    lines.push("", `### Regressions in ${c.to} vs ${c.from}`, "");
    for (const r of c.regressions) {
      lines.push(
        `- **${r.task}** — ${cell(r.criterion)} (${r.complete ? r.before + " → " + r.after + " passes" : "observed loss, incomplete data"})`,
      );
    }
  }
  lines.push(
    "",
    "## Attempts",
    "",
    "| Variant | Task | Attempt | Status | Sessions | Approved | Seconds | Timing | Input | Cached | Output | Reasoning | Tokens | Billed USD | Est. USD |",
    "|---|---|---:|---|---:|---|---:|---|---:|---:|---:|---:|---:|---:|---:|",
  );
  for (const { variant, task, attempt, status, sessions, approved, metrics: m = {} } of data.rows) {
    lines.push(
      row(
        variant,
        task,
        attempt,
        status,
        sessions ?? "—",
        approved ?? "—",
        display(m.seconds, 3),
        m.durationSource ?? "—",
        display(m.inputTokens),
        display(m.cachedInputTokens),
        display(m.outputTokens),
        display(m.reasoningOutputTokens),
        display(m.tokens),
        display(m.costUsd, 6),
        display(m.estimatedUsd, 6),
      ),
    );
  }
  lines.push("", "Input includes cache hits. Output includes reasoning.");
  if (data.rows.some((r) => r.metrics?.durationSource === "next-to-record")) {
    lines.push("Manual next-to-record intervals include waiting and handling time.");
  }
  lines.push(
    "",
    "These are observed differences on this selection. Repeated attempts on a task share the same inputs.",
  );
  return lines.join("\n") + "\n";
}
