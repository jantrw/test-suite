import { randomInt, randomUUID } from "node:crypto";
import { mkdirSync, realpathSync } from "node:fs";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import catalogs from "../catalog/index.mjs";
import { digest, hasText, json, read, requireThat, save, unique } from "./io.mjs";

const identifier = (s) => hasText(s) && /^[a-zA-Z0-9][a-zA-Z0-9_.-]*$/.test(s);
const positive = (n) => Number.isSafeInteger(n) && n > 0;
const splits = ["development", "regression", "holdout"];
export const needsReview = (kind) => kind === "review" || kind === "delivery";

function settings(value, allowed, name) {
  requireThat(value && typeof value === "object" && !Array.isArray(value), `Invalid ${name} settings`);
  for (const key of Object.keys(value)) {
    requireThat(allowed.includes(key), `Unknown ${name} setting: ${key}`);
  }
}

export function select({ split, cases, catalog = "main" } = {}, root = ".") {
  requireThat(!split || split === "all" || splits.includes(split), "Unknown split");
  requireThat(hasText(catalog), "Expected a catalog name or JSON file");
  const groups = Object.hasOwn(catalogs, catalog) ? catalogs[catalog] : json(resolve(root, catalog));
  requireThat(Array.isArray(groups), "Expected an array of task families");
  if (!groups.length && cases === undefined) return [];
  unique(
    groups.map((g) => g.family),
    "family (keep related cases in one split)",
  );
  const all = groups.flatMap(({ family, split, cases }) => {
    requireThat(identifier(family) && splits.includes(split), "Invalid family or split");
    return cases.map((task) => ({ ...task, family, split }));
  });
  unique(
    all.map((c) => c.id),
    "task ID",
  );
  for (const { id, kind, prompt, source, input, checks, probes } of all) {
    requireThat(identifier(id) && [prompt, input, source].every(hasText), `Invalid task ${id}`);
    requireThat(["fix", "test"].includes(kind) || needsReview(kind), `Unknown kind on ${id}`);
    requireThat(
      checks && typeof checks === "object" && !Array.isArray(checks) && Object.keys(checks).length,
      `No checks on ${id}`,
    );
    for (const [name, spec] of Object.entries(checks)) {
      const valid = needsReview(kind)
        ? spec === null
        : Array.isArray(spec) && spec.length === 2 && hasText(spec[0]) && spec[1] !== undefined;
      requireThat(hasText(name) && valid, `Invalid check on ${id}`);
    }
    if (probes !== undefined) {
      settings(probes, ["controls", "faults"], "probe");
      const { controls, faults } = probes;
      const valid = (keys, minimum, expected) =>
        Array.isArray(keys) &&
        keys.length >= minimum &&
        keys.every(
          (key) =>
            hasText(key) &&
            Object.hasOwn(checks, key) &&
            (kind === "delivery" || checks[key][1] === expected),
        );
      requireThat(
        ["test", "delivery"].includes(kind) && valid(controls, 2, true) && valid(faults, 1, false),
        `Invalid probes on ${id}`,
      );
      unique([...controls, ...faults], `probe on ${id}`);
    }
  }
  const ids = cases?.split(",");
  if (ids) unique(ids, "task selection");
  const defaultSplit = catalog === "main" ? "regression" : "development";
  const selection = split ?? (ids ? "all" : defaultSplit);
  const chosen = all.filter(
    (t) => (selection === "all" || t.split === selection) && (!ids || ids.includes(t.id)),
  );
  requireThat(
    chosen.length && (!ids || ids.length === chosen.length),
    "Unknown task or empty selection (check --catalog and --split)",
  );
  return chosen;
}

function markdown(file) {
  requireThat(
    /\.md$/i.test(file) && !file.split(/[\\/]/).includes("secrets"),
    "Expected a Markdown file outside secrets/",
  );
  const content = read(file);
  requireThat(hasText(content), `Empty file: ${file}`);
  return content;
}

function snapshot(root, label, spec) {
  settings(spec, ["name", "file", "references"], "skill");
  requireThat(identifier(label) && identifier(spec?.name), `Unknown or invalid skill: ${label}`);
  requireThat(hasText(spec.file) && Array.isArray(spec.references ?? []), `Invalid files for ${label}`);
  const file = realpathSync(resolve(root, spec.file));
  const folder = dirname(file);
  const files = { "SKILL.md": markdown(file) };
  for (const ref of spec.references ?? []) {
    const target = realpathSync(resolve(folder, ref));
    const key = relative(folder, target).replaceAll("\\", "/");
    requireThat(
      !isAbsolute(key) && !key.startsWith("../") && !Object.hasOwn(files, key),
      `Invalid skill reference: ${ref}`,
    );
    files[key] = markdown(target);
  }
  return { label, name: spec.name, files, hash: digest(files) };
}

function loadVariants(config, root) {
  const skills = {};
  requireThat(
    Array.isArray(config.variants) && config.variants.length >= 2,
    "Supply at least two variants",
  );
  const variants = config.variants.map((variant) => {
    settings(variant, ["id", "model", "effort", "skills", "agents"], "variant");
    const { id, model, effort = "medium", skills: labels = [], agents } = variant;
    requireThat(
      identifier(id) && hasText(model) && !model.startsWith("-") && identifier(effort),
      "Expected a variant ID, model and reasoning effort",
    );
    requireThat(Array.isArray(labels), `Invalid skills on ${id}`);
    const names = labels.map((label) => {
      requireThat(
        identifier(label) && Object.hasOwn(config.skills ?? {}, label),
        `Unknown skill: ${label}`,
      );
      if (!Object.hasOwn(skills, label)) skills[label] = snapshot(root, label, config.skills[label]);
      return skills[label].name;
    });
    unique(names, `skill name on ${id}`);
    const instructions = agents === undefined ? "" : markdown(realpathSync(resolve(root, agents)));
    return { id, model, effort, skills: labels, instructions };
  });
  unique(
    variants.map((v) => v.id),
    "variant ID",
  );
  unique(
    variants.map((v) =>
      digest([v.model, v.effort, v.instructions, v.skills.map((k) => [skills[k].name, skills[k].hash])]),
    ),
    "variant setup",
  );
  return { variants, skills };
}

function schedule(tasks, variants, repeats) {
  const runs = [];
  for (const { id: task } of tasks) {
    const order = variants.map((v) => v.id);
    for (let attempt = 1; attempt <= repeats; attempt++) {
      if (attempt % 2 === 1) {
        for (let i = order.length - 1; i > 0; i--) {
          const j = randomInt(i + 1);
          [order[i], order[j]] = [order[j], order[i]];
        }
      } else order.reverse();
      for (const variant of order) runs.push({ id: randomUUID(), task, variant, attempt });
    }
  }
  return runs;
}

export function runner(adapter) {
  return adapter ? { name: basename(adapter), hash: digest(read(adapter)) } : { name: "codex" };
}

export function plan(file, options = {}) {
  const config = json(file);
  settings(config, ["variants", "skills", "repeats", "timeoutSeconds", "rates", "catalog"], "experiment");
  const root = dirname(resolve(file));
  const { catalog = "main" } = { ...config, ...options };
  const tasks = select({ ...options, catalog }, options.catalog === undefined ? root : ".");
  requireThat(tasks.length, "Empty catalog. Select --catalog open-source or supply a JSON catalog.");
  const { variants, skills } = loadVariants(config, root);
  const repeats = options.repeats === undefined ? (config.repeats ?? 2) : Number(options.repeats);
  const timeoutSeconds = config.timeoutSeconds ?? 300;
  requireThat(
    positive(repeats) && positive(timeoutSeconds) && timeoutSeconds * 1000 <= 2147483647,
    "Use positive integer repeats and timeoutSeconds within the system timeout limit",
  );
  const rates = config.rates ?? {};
  for (const [model, prices] of Object.entries(rates)) {
    settings(prices, ["input", "cached", "output"], "pricing");
    requireThat(
      variants.some((v) => v.model === model) &&
        [prices.input, prices.cached, prices.output].every((n) => Number.isFinite(n) && n >= 0),
      `Invalid USD rates for ${model}`,
    );
  }
  requireThat(!options.manual || !options.adapter, "Choose either manual sessions or an adapter");
  return {
    catalog: Object.hasOwn(catalogs, catalog) ? catalog : "custom",
    adapter: options.manual ? { name: "manual" } : runner(options.adapter),
    repeats,
    timeoutSeconds,
    rates,
    tasks,
    variants,
    skills,
    runs: schedule(tasks, variants, repeats),
  };
}

export function prepare(dir, plan) {
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  mkdirSync(dir, { mode: 0o700 });
  for (const part of ["started", "results"]) mkdirSync(join(dir, part), { mode: 0o700 });
  save(join(dir, "plan.json"), { hash: digest(plan), plan });
}

export function openPlan(dir) {
  const { hash, plan } = json(join(dir, "plan.json"));
  requireThat(hash === digest(plan), "Plan changed since preparation");
  return plan;
}

// The model never receives IDs, checks, the source PR, comparison settings or other versions.
export function requestFor(plan, run) {
  const variant = plan.variants.find((v) => v.id === run.variant);
  const { prompt, input, kind } = plan.tasks.find((t) => t.id === run.task);
  const instructions = [
    variant.instructions,
    ...variant.skills.flatMap((k) => {
      const { name, files } = plan.skills[k];
      return Object.entries(files).map(([file, text]) => `Skill ${name}/${file}\n${text}`);
    }),
  ]
    .filter(Boolean)
    .join("\n\n");
  const format = {
    fix: "Return only the full replacement JavaScript file. Use plain synchronous ECMAScript without modules or host APIs.",
    test: "Return only a standalone synchronous JavaScript function regression(create). Use the public API from create, which is supplied at runtime. Return true for a working implementation and false on a defect. Do not throw or include the implementation.",
    review: "Respond with your review based on the provided material.",
  }[kind];
  return {
    model: variant.model,
    effort: variant.effort,
    instructions,
    prompt: [prompt, input, format].filter(Boolean).join("\n\n"),
  };
}
