import assert from "node:assert/strict";
import test from "node:test";
import { evaluate } from "../lib/grading.mjs";
import { select } from "../lib/plan.mjs";

test("the loop review keeps the same origin while graph reads grow faster than graph size", () => {
  const [{ input }] = select({ catalog: "open-source", cases: "loop-review" });
  const probe = `[3, 6].map(n => {
    const ids = Array.from({length: n}, (_, i) => i);
    const nodes = ids.map(i => ({previous: ["entry", ...ids.filter(j => j !== i)]}));
    nodes.entry = {param: "p", previous: []};
    let reads = 0;
    const [found] = stored([0], { get(id) { reads++; return nodes[id]; } });
    return [[...found], reads];
  })`;
  const task = {
    kind: "fix",
    checks: {
      trace: [
        probe,
        [
          [["p"], 10],
          [["p"], 652],
        ],
      ],
    },
  };
  assert.deepEqual(evaluate(task, input).errors, {});
});

test("the replay review exhibits three false greens and a discriminating same-mapping control", () => {
  const [{ input }] = select({ catalog: "open-source", cases: "replay-review" });
  const task = {
    kind: "fix",
    checks: {
      reuse: ["reuse()", true],
      switchBuffer: ["switchBuffer()", true],
      nextMapping: ["nextMapping()", true],
      sameMapping: ["sameMapping()", true],
    },
  };
  const errors = (source) => evaluate(task, source).errors;
  assert.deepEqual(errors(input), {});
  const invalid = input.replace("e.drop(4);", "e.drop(99);");
  assert.deepEqual(errors(invalid), {});
  const checkDrop = (code) => code.replace(/e\.drop\(\d+\)/, "if (!$&) return false");
  const switchOnce = (code) =>
    code.replace("() => e.open(1)", "col => e.buffer() === 0 ? e.open(1) : e.erase(col)");
  assert.deepEqual(errors(checkDrop(input)), {});
  assert.deepEqual(errors(checkDrop(invalid)), { reuse: "different result" });
  const noBreak = input.replace("if (active !== start) break;", "");
  assert.deepEqual(errors(noBreak), {});
  assert.deepEqual(errors(switchOnce(input)), {});
  assert.deepEqual(errors(switchOnce(noBreak)), { switchBuffer: "different result" });
  assert.deepEqual(errors(input.replace("if (!marks[active].size) pending = [];", "")), {
    sameMapping: "different result",
  });
});
