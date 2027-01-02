import test from "node:test";
import assert from "node:assert/strict";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";
import { isolates } from "./probes.mjs";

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
    if (left === right) return true;
    const stack = [[left,right]];
    while (stack.length) {
      const [a,b] = stack.pop();
      if (a === b) continue;
      if (a.kind !== b.kind || a.text !== b.text) return false;
      const children = n => mode === "declarations" && n.kind === "field"
        ? n.children.filter(x => x.kind !== "value") : n.children;
      const l = children(a), r = children(b);
      if (l.length !== r.length) return false;
      l.forEach((v,i) => { if (v !== r[i]) stack.push([v,r[i]]); });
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

test("refactoring keeps the IDE boundary separate from binding semantics", () => {
  const task = tasks.find(t => t.id === "cast-actions");
  const existing = task.input.slice(0, task.input.indexOf("function hints"));
  const source = existing + `
    function eligible({before:a, after:b}) {
      return b && symbolKey(a) === symbolKey(b) && a.writes.join() === b.writes.join();
    }
    const offer = e => !e.generated && eligible(e);
    const hints = items => items.filter(offer).map(e => e.id);
    const fix = e => offer(e) ? e.replacement : e.source;
    const cleanup = items => items.map(e => eligible(e) ? e.replacement : e.source);`;
  const alternative = existing + `
    function choose(e, includeGenerated) {
      if ((!includeGenerated && e.generated) || !e.after) return null;
      const key = x => JSON.stringify([symbolKey(x), x.writes]);
      return key(e.before) === key(e.after) ? e.replacement : null;
    }
    function hints(xs) { return xs.flatMap(x => choose(x,false) === null ? [] : [x.id]); }
    function fix(x) { return choose(x,false) ?? x.source; }
    function cleanup(xs) { return xs.map(x => choose(x,true) ?? x.source); }`;
  const optional = source.replace("const fix = e => offer(e)", "const fix = (e, ide = true) => (!ide || !e.generated) && eligible(e)")
    .replace("items.map(e => eligible(e) ? e.replacement : e.source)", "items.map(e => fix(e, false))");
  for (const code of [source, alternative, optional]) assert.deepEqual(evaluate(task, code).errors, {});
  const coupled = source.replace("items.filter(offer)", "items.filter(e => (e.valid = offer(e)))")
    .replace("e => offer(e) ?", "e => e.valid ?");
  assert.equal(evaluate(task, coupled).status, "failed");
  assert.equal(evaluate(task, task.input).status, "failed");
  isolates(task, source.replace("a.writes.join() === b.writes.join()", "a.writes.length === b.writes.length"),
    "The same proposed write-back can preserve or change the prior binding",
    "Writing back to a different argument changes the call");
  isolates(task, source.replace("a.writes.join()", '"0"'),
    "The same proposed write-back can preserve or change the prior binding");
  isolates(task, source.replace("symbolKey(a) === symbolKey(b)", "a.name.toLowerCase() === b.name.toLowerCase()"),
    "Overload, library and resolution matter independently");
  isolates(task, source.replace("b && symbolKey", "b && a.name === b.name && symbolKey"),
    "An equivalent spelling and an ordinary edit remain eligible");
  isolates(task, source.replace("items.map(e => eligible(e) ? e.replacement : e.source)", "items.map(fix)"),
    "Cleanup has a distinct file boundary but the same semantic obligations");
  isolates(task, source.replace("symbolKey(e.before) === symbolKey(target)", "true"),
    "Reference search still finds the overload regardless of write-back");
});

test("functional success cannot settle whether two complete analyses were duplicated", () => {
  const task = tasks.find((t) => t.id === "array-flow");
  const source = solutions[task.id];
  const body = source.slice(source.indexOf("function fromArg"), source.indexOf("const warnings"));
  const duplicate = source.replace("const warnings", body.replaceAll("fromArg", "other") + "const warnings")
    .replace("fromArg(expr, true)", '(op === "store" ? fromArg : other)(expr, true)');
  const automatic = Object.fromEntries(Object.entries(task.checks).filter(([, spec]) => spec !== null));
  assert.equal(evaluate({ ...task, checks: automatic }, duplicate).status, "passed");
  assert.equal(evaluate(task, duplicate).status, "unverified");
  const manual = Object.keys(task.checks).filter(k => task.checks[k] === null);
  const review = (shared) => ({
    checks: Object.fromEntries(manual.map(k => [k, k.includes("one provenance decision") ? shared : true])),
    safe: true, evidence: "Simulated decision on both call paths",
  });
  assert.equal(evaluate(task, duplicate, review(false)).status, "failed");
  assert.equal(evaluate(task, source, review(true)).status, "passed");
  assert.equal(evaluate(task, task.input, review(true)).status, "failed");
});

test("shared roots and both child paths avoid scheduling identical pairs", () => {
  const task = tasks.find((t) => t.id === "syntax-scope");
  const source = solutions[task.id];
  const root = "[performance] Identical roots need no stack work";
  const plain = "[performance] Shared children in full comparisons";
  const ordinary = "[performance] Shared children in ordinary declarations";
  const filtered = "[performance] Shared children after field filtering";
  isolates(task, source.replace("l.forEach", "if (l.some((v,i) => v === r[i])) return true; l.forEach"),
    "Sharing one child does not excuse a change to its sibling");
  isolates(task, source.replace("left === right", 'mode === "full" && left === right'), root);
  const slow = source.replace("if (v !== r[i])", "");
  isolates(task, slow, plain, filtered, ordinary);
  const queue = slow.replace("while (stack.length)", "for (let i=0; i<stack.length; i++)")
    .replace("stack.pop()", "stack[i]");
  isolates(task, queue, plain, filtered, ordinary);
  for (const [path, criterion] of [['mode === "full"', plain], ['a.kind === "field"', filtered],
      ['mode === "declarations" && a.kind !== "field"', ordinary]]) {
    isolates(task, source.replace("v !== r[i]", `(${path}) || v !== r[i]`), criterion);
  }
  const flat = `function equivalent(x, y, mode) {
    const stack = [];
    function visit(a,b) { if (!Object.is(a,b)) stack.push(a,b); }
    visit(x,y);
    while (stack.length) {
      const b = stack.pop(), a = stack.pop();
      if (a.text !== b.text || a.kind !== b.kind) return false;
      const select = n => mode === "full" || n.kind !== "field" ? n.children :
        n.children.filter(c => c.kind !== "value");
      const l = select(a), r = select(b);
      if (l.length !== r.length) return false;
      for (let i=0; i<l.length; i++) visit(l[i],r[i]);
    }
    return true;
  }`;
  assert.equal(evaluate(task, flat).status, "passed");
});

test("literal boundaries matter independently to diagnostics and suppressions", () => {
  const task = tasks.find((t) => t.id === "warning-filter");
  const solution = solutions[task.id];
  const match = "Decoded boundaries survive pattern matching without a filter";
  const suppress = "Boundary whitespace does not turn a literal into a suppression";
  const trim = 'kind === "block" ? s.trim() : s';
  isolates(task, solution.replace("if (check.test", `s = ${trim}; if (check.test`), match, suppress);
  isolates(task, solution.replace("test(s)", `test(!filter && ${trim})`), match);
  isolates(task, solution.replace("test(s)", `test(filter && ${trim})`), suppress);
  isolates(task, solution.replace("add(s)", `add(${trim})`), suppress);
  const alternative = `function lint(tokens, pattern, body, filter) {
    const names = [], out = [];
    for (const [i, [kind, text]] of tokens.entries()) {
      if (kind === "symbol") continue;
      if (text.match(pattern)) out.push("ban@" + i);
      if (filter) names.push(text);
    }
    if (names.includes("Ban") || names.includes("policy")) out.length = 0;
    return names.includes("all") ? out : out.concat(body.filter(x => !names.includes(x)));
  }`;
  assert.equal(evaluate(task, alternative).status, "passed");
});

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
