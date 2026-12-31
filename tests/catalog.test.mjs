import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";

const tasks = select({ catalog: "all", split: "all" });
const solutions = {
  "option-shapes": `function accepts(method, x) {
    const string = s => typeof s === "string";
    if (!["append","prepend","remove"].includes(method)) return method === "inspect" && string(x);
    if (Array.isArray(x)) return x.every(string);
    if (x === null || typeof x !== "object") return string(x);
    return Object.values(x).every(v => string(v) || typeof v === "boolean" || Number.isInteger(v));
  }`,
  "dose-series": `function chart(data, metric = "spearman") {
    const points = [];
    for (const row of data.rows) {
      const [m, d] = row[metric];
      points.push([row.expert, m, m-d, m+d]);
    }
    return {points: points.sort((a,b) => a[0]-b[0]), reference: data.reference[metric]};
  }`,
  "ranking-gap": `function evaluateRanking(rows) {
    const worst = rows.map(() => 0);
    for (let i = 1; i < rows.length; i++) {
      for (let j = 0; j < i; j++) {
        const [x,p] = rows[i], [y,q] = rows[j];
        if ((x > y) === (p > q)) continue;
        const gap = Math.abs(x - y);
        worst[i] = Math.max(worst[i], gap);
        worst[j] = Math.max(worst[j], gap);
      }
    }
    return worst.reduce((a,b) => a+b, 0) / rows.length;
  }`,
  "cast-trivia": `function simplify(tokens) {
    let result = "", gap = "", last = "";
    for (const [prefix, text, suffix, elide] of tokens) {
      gap += prefix;
      if (!elide) {
        if (!gap && /\\w$/.test(last) && /^\\w/.test(text)) gap = " ";
        result += gap + text;
        last = text;
        gap = "";
      }
      gap += suffix;
    }
    return result + gap;
  }`,
  "field-owners": `function diagnostics(references) {
    const here = references.filter(([, type, target]) =>
      type === "instance" && ["", "this", "super"].includes(target));
    const lines = kind => here.filter(r => r[0] === kind).map(r => r[3]);
    return {stores: lines("store"), returns: lines("return")};
  }`,
  "mapping-membership": `function run(events) {
    const buffers = new Map(), out = [];
    for (const [op, buf, arg, column] of events) {
      if (!buffers.has(buf)) buffers.set(buf, new Map());
      const marks = buffers.get(buf);
      switch (op) {
        case "put": marks.set(arg, {column, delta: marks.get(arg)?.delta ?? 0}); break;
        case "drop": out.push(marks.delete(arg)); break;
        case "clear": marks.clear(); break;
        case "read": out.push(marks.get(arg)?.column ?? null); break;
        case "key": for (const m of marks.values()) m.delta += arg; break;
        case "flush": for (const m of marks.values()) { m.column += m.delta; m.delta = 0; }
      }
    }
    return out;
  }`,
  "array-flow": `function findings(methods, sites) {
    function fromArg([op, a, b], original) {
      switch (op) {
        case "arg": return original;
        case "call": return fromArg(methods[a], fromArg(b, original));
        case "either": return fromArg(a, original) || fromArg(b, original);
        default: return false;
      }
    }
    const warnings = [];
    for (const {op, expr, label} of sites) {
      if ((op === "store" || op === "return") && fromArg(expr, true)) warnings.push(label);
    }
    return warnings;
  }`,
  "dependency-walk": `function impacted(root, graph) {
    const queue = new Set([root]), result = [];
    for (const name of queue) {
      const current = graph(name);
      if (current.publish) result.push(name);
      for (const link of current.edges) if (link.mode === "live") queue.add(link.target);
    }
    return result.sort();
  }`,
  "syntax-scope": `function equivalent(left, right, mode) {
    const stack = [[left,right]];
    while (stack.length) {
      const [a,b] = stack.pop();
      if (a.kind !== b.kind || a.text !== b.text) return false;
      const children = n => mode === "declarations" && n.kind === "field"
        ? n.children.filter(x => x.kind !== "value") : n.children;
      const l = children(a), r = children(b);
      if (l.length !== r.length) return false;
      l.forEach((v,i) => stack.push([v,r[i]]));
    }
    return true;
  }`,
  "cast-grouping": `function render(t) {
    if (typeof t === "string") return t;
    if (t[0] === "group" || t[0] === "cast") return render(t[1]);
    return "(" + render(t[1]) + " " + t[0] + " " + render(t[2]) + ")";
  }`,
  "warning-filter": `function lint(tokens, pattern, body, filter) {
    const hidden = new Set(), bans = [], check = new RegExp(pattern);
    tokens.forEach(([kind, s], i) => {
      if (kind === "symbol") return;
      if (check.test(s)) bans.push("ban@" + i);
      if (filter) hidden.add(s);
    });
    const direct = hidden.has("Ban") || hidden.has("policy");
    return (direct ? [] : bans).concat(body.filter(k => !hidden.has("all") && !hidden.has(k)));
  }`,
  "worktree-ignore": `function visible(cwd, root, files, entries) {
    function join(dir, rel) {
      const parts = [];
      for (const s of (rel.startsWith("/") ? rel : dir + "/" + rel).split("/")) {
        if (s === "..") parts.pop();
        else if (s && s !== ".") parts.push(s);
      }
      return "/" + parts.join("/");
    }
    const path = join(root, ".git");
    let base = files[path] ? join(root, files[path].substring(8).trim()) : path;
    const common = files[join(base,"commondir")];
    if (common) base = join(base, common.trim());
    const excluded = new Set(files[join(base,"info/exclude")]);
    return entries.filter(name => !excluded.has(name));
  }`,
  "trainer-options": `function train({envId="ModoPushT-v0", save}, runtime) {
    const make = () => runtime.make(envId);
    const policy = runtime.learn(make());
    runtime.save(policy, save ?? "ppo_modo_" + envId.slice(4,-3).toLowerCase() + ".zip");
    return ["random",policy].map(agent => runtime.evaluate(agent, make()));
  }`,
};

for (const [id, solution] of Object.entries(solutions)) {
  test(`${id} distinguishes an independent fix from the original`, () => {
    const task = tasks.find((t) => t.id === id);
    assert.deepEqual(evaluate(task, solution).errors, {});
    const original = evaluate(task, task.input);
    assert.ok(Object.values(original.errors).includes("different result"), "missing failing example");
    assert.ok(Object.values(original.checks).includes(true), "missing passing control");
  });
}

test("moving an existing cursor is distinct from replacing it, even with no previous motion applied", () => {
  const task = tasks.find((task) => task.id === "mapping-membership");
  const reinsert = solutions[task.id].replace("marks.get(arg)?.delta ?? 0", "0");
  assert.deepEqual(evaluate(task, reinsert).errors, {
    "A move keeps earned motions and the next flush is empty": "different result",
  });
  assert.deepEqual(evaluate(task, task.input).errors, {
    "Reused ID and a surviving cursor receive different motions": "different result",
    "Changing only the identity of the new mark preserves delivery": "different result",
    "Creating a mark between keys without any deletion": "different result",
  });
});

test("a static-field fix alone misses inherited and outer receiver distinctions", () => {
  const task = tasks.find((task) => task.id === "field-owners");
  const staticOnly = task.input.replace("!receiver && symbol", "symbol");
  assert.deepEqual(evaluate(task, staticOnly).errors, {
    "Direct and inherited instance accesses count in both directions": "different result",
    "A qualifying outer receiver identifies a different object": "different result",
  });
});

test("keeping all trivia alone can still merge a keyword with an operand", () => {
  const task = tasks.find((task) => task.id === "cast-trivia");
  const answer = `function simplify(xs) {
    return xs.map(([pre,t,post,drop]) => pre + (drop ? "" : t) + post).join("");
  }`;
  assert.deepEqual(evaluate(task, answer).errors, {
    "Word boundaries on either side survive an otherwise empty gap": "different result",
  });
});

test("summing inversions per policy matches the published small example but fails overlapping reversals", () => {
  const task = tasks.find((task) => task.id === "ranking-gap");
  const sum = solutions[task.id].replaceAll("Math.max", "((a,b) => a + b)");
  assert.deepEqual(evaluate(task, sum).errors, {
    "Several inversions for one policy use only its worst gap": "different result",
    "Reordering rows and changing prediction scale leaves the metric unchanged": "different result",
  });
});

test("a blanket object allowance for options also accepts invalid literals", () => {
  const task = tasks.find((task) => task.id === "option-shapes");
  const overbroad = task.input.replace(
    'typeof value === "string"',
    '(typeof value === "string" || (value !== null && method !== "inspect" && typeof value === "object"))',
  );
  assert.deepEqual(evaluate(task, overbroad).errors, {
    "Arrays are not dictionaries with integer keys": "different result",
    "Nested and fractional values are rejected": "different result",
  });
});

test("correct means and ordering can hide the wrong spread and reference", () => {
  const task = tasks.find((task) => task.id === "dose-series");
  const sorted = task.input.replace(
    "return { reference",
    "points.sort((a,b) => a[0]-b[0]); return { reference",
  );
  assert.deepEqual(evaluate(task, sorted).errors, {
    "MMRV uses both matching band edges including zero spread and a zero reference": "different result",
    "A different metric and reversed rows retain numeric order": "different result",
  });
});
