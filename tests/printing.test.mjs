import assert from "node:assert/strict";
import test from "node:test";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";
import { isolates } from "./probes.mjs";

const [task] = select({ catalog: "all", cases: "press-batch" });
const source = `function openPress(io) {
  function colors(id) {
    const pending = new Set([id]), inks = new Set();
    for (const key of pending) {
      const {ink,layers} = io.read(key);
      if (ink !== null) inks.add(ink);
      for (const child of layers) pending.add(child);
    }
    return [...inks].sort();
  }
  return ids => {
    const plates = new Map();
    for (const id of ids) {
      if (!plates.has(id)) plates.set(id, io.prepare(colors(id)));
      io.print(plates.get(id));
    }
    for (const plate of plates.values()) io.release(plate);
  };
}`;

test("the press accepts lazy preparation and separate collection and dispatch passes", () => {
  const alternate = `function openPress(io) {
    return ids => {
      const plates = new Map();
      for (const id of new Set(ids)) {
        const colors = [], visited = new Set();
        function walk(key) {
          if (visited.has(key)) return;
          visited.add(key);
          const item = io.read(key);
          if (item.ink != null && !colors.includes(item.ink)) colors.push(item.ink);
          item.layers.forEach(walk);
        }
        walk(id);
        plates.set(id,io.prepare(colors.sort()));
      }
      ids.forEach(id => io.print(plates.get(id)));
      plates.forEach(handle => io.release(handle));
    };
  }`;
  const indexed = alternate.replace("item.layers.forEach(walk);",
    "for (let i=0; i<item.layers.length; i++) walk(item.layers[i]);");
  for (const code of [source, alternate, indexed]) assert.deepEqual(evaluate(task, code).errors, {});
  isolates(task, task.input, "Print each page in order and pick up replaced artwork",
    "Shared layers contribute to each ancestor without duplicate ink",
    "[performance] Copies do not require one plate and payload per impression");
  isolates(task, source.replace("of layers)", "of layers.slice(0, 2))"),
    "Shared layers contribute to each ancestor without duplicate ink");
  const firstOnHit = source.replace("if (!plates.has(id))", "const hit = plates.has(id); if (!hit)")
    .replace("io.print(plates.get(id))", "io.print(hit ? plates.values().next().value : plates.get(id))");
  isolates(task, firstOnHit, "Print each page in order and pick up replaced artwork");
});

test("correct printouts still expose wasted work and retained resources independently", () => {
  const withCache = code => code
    .replace("const plates = new Map();", "const plates = new Map(), cache = new Map();")
    .replaceAll("colors(id)", "colors(id, cache)")
    .replace("io.read(key)", "cache.get(key) ?? cache.set(key, io.read(key)).get(key)");
  const wasted = source.replace("if (!plates.has(id))", "if (plates.has(id)) colors(id); else");
  const repeated = source.replace("new Set([id])", "[id]").replace("pending.add", "pending.push");
  for (const wrap of [code => code, withCache]) {
    isolates(task, wrap(wasted), "[performance] Copies of two designs reuse the artwork");
    isolates(task, wrap(repeated), "[performance] Growing a layered design does not enumerate its paths");
  }
  const copies = source.replace("const plates = new Map();", "const plates = new Map(), memo = new Map();")
    .replace("if (!plates.has(id)) plates.set(id, io.prepare(colors(id)));", `
      if (!memo.has(id)) memo.set(id, colors(id));
      if (plates.has(id)) io.release(plates.get(id));
      plates.set(id, io.prepare(memo.get(id)));`);
  const blanks = source.replace("io.print(", "io.release(io.prepare([])); io.print(");
  const proof = source.replace("const plates", 'if (ids.length) io.release(io.prepare(ids.map(() => "black"))); const plates');
  for (const code of [copies, blanks, proof]) {
    isolates(task, code, "[performance] Copies do not require one plate and payload per impression");
  }
  const eager = source.replace("function colors", "io.release(io.prepare([])); function colors");
  isolates(task, eager, "[performance] Opening the press and submitting empty batches needs no artwork or plates");
  for (const release of ["if (ids.length < 10) io.release(plate);", "{ io.release(plate); io.release(plate); }"]) {
    isolates(task, source.replace("io.release(plate);", release),
      "[performance] No live plates between batches or after the last print");
  }
});
