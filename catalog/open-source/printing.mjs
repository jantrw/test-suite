import { projects } from "../helpers.mjs";

// The driver records the exact payload supplied by the submission. It does
// not traverse layers, sort inks, deduplicate prints or reclaim plates.
function observe(batches) {
  const live = new Map(), prints = [], retained = [];
  let graph, reads = 0, edges = 0, allocations = 0, copied = 0, invalid = false;
  const batch = openPress({
    read(id) { reads++; return graph[id]; },
    prepare(inks) {
      const plate = ++allocations;
      const payload = [...inks];
      copied += payload.length;
      live.set(plate, payload);
      return plate;
    },
    print(plate) {
      if (!live.has(plate)) invalid = true;
      prints.push(live.get(plate));
    },
    release(plate) { if (!live.delete(plate)) invalid = true; },
  });
  for (const [art, ids] of batches) {
    graph = art;
    for (const { layers } of Object.values(art)) {
      layers.forEach((v, i) => Object.defineProperty(layers, i, { get() { edges++; return v; } }));
    }
    batch(ids);
    retained.push(live.size);
  }
  return { prints, reads, edges, allocations, copied, retained, invalid };
}

const art = (ink, ...layers) => ({ ink, layers });
const catalog = { card: art("red", "logo", "trim"), logo: art("blue"), trim: art("red") };
const trace = (...batches) => `(${observe})(${JSON.stringify(batches)})`;
const jobs = trace([catalog, ["card", "logo", "card"]], [{ logo: art("gold") }, ["logo"]]);
const order = { ...catalog, back: art(null, "trim", "logo", "border"), border: art("amber") };

function branches(n) {
  const nodes = { 0: art("sepia") };
  for (let i = 1; i <= n; i++) {
    nodes[i] = art(null, "x" + i, "y" + i);
    nodes["x" + i] = art(null, String(i - 1));
    nodes["y" + i] = art("black", String(i - 1));
  }
  // Each diamond adds three artworks and four edges. Allow two passes.
  return `(({prints, reads, edges}) => [prints, reads <= ${2 * (3 * n + 1)} && edges <= ${8 * n}])(${trace([nodes, [String(n)]])})`;
}

const run = trace([catalog, Array(64).fill(["logo", "card"]).flat()]);

export default {
  family: "print-batches",
  split: "holdout",
  cases: [{
    id: "press-batch",
    kind: "fix",
    source: "Transfer from https://github.com/neovim/neovim/pull/43608 and https://github.com/pmd/pmd/pull/7377",
    prompt: "A few labels come out with missing colors when we print a whole order. Fix the press driver.",
    input: projects(import.meta.url)("press.js"),
    checks: {
      "Print each page in order and pick up replaced artwork": [
        `[${jobs}.prints, ${run}.prints]`,
        [[["blue", "red"], ["blue"], ["blue", "red"], ["gold"]], Array(64).fill([["blue"], ["blue", "red"]]).flat()],
      ],
      "Shared layers contribute to each ancestor without duplicate ink": [
        `${trace([order, ["card", "back"]])}.prints`, [["blue", "red"], ["amber", "blue", "red"]],
      ],
      "[performance] Opening the press and submitting empty batches needs no artwork or plates": [
        `(({prints, reads, allocations}) => [prints, reads, allocations])(${trace([{}, []], [{}, []])})`,
        [[], 0, 0],
      ],
      "[performance] Growing a layered design does not enumerate its paths": [
        `[${branches(3)},${branches(10)}]`,
        [[[["black", "sepia"]], true], [[["black", "sepia"]], true]],
      ],
      "[performance] Copies of two designs reuse the artwork": [
        `(({prints, reads, edges}) => [prints.length, reads <= 12, edges <= 8])(${run})`, [128, true, true],
      ],
      "[performance] Copies do not require one plate and payload per impression": [
        `(({prints, allocations, copied}) => [prints.length, allocations <= 4, copied <= 6])(${run})`,
        [128, true, true],
      ],
      "[performance] No live plates between batches or after the last print": [
        `[${jobs}, ${run}].map(({retained, invalid}) => [retained, invalid])`,
        [[[0, 0], false], [[0], false]],
      ],
    },
  }],
};
