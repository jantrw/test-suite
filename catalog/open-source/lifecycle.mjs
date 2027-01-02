import { mutations, projects, rubric } from "../helpers.mjs";

const project = projects(import.meta.url);

const replay = project("replay.js");
// Model the original stale entry. Deletion succeeds, but a reused key appears
// in the replay list twice. The current public API stays the same.
const staleReplay = replay
  .replace("let view = 1;", "let view = 1; const dropped = [new Set(), new Set()];")
  .replace(
    "return marks[page()].delete(id);",
    "const ok = marks[page()].delete(id); if (ok) dropped[page()].add(id); return ok;",
  )
  .replace(
    "of marks[start]",
    "of [...marks[start], ...[...marks[start]].filter(([k]) => dropped[start].has(k))]",
  );
const run = (events) => `track(${JSON.stringify(events)})`;
const cycle = [
  ["set", "a", 9, 2],
  ["drop", "a", 9],
];

function remap(id) {
  return `run([["put","a",5,0],["put","a",6,2],["key","a",3],["drop","a",5],
    ["put","a",${id},7],["key","a",2],["flush","a"],["read","a",6],["read","a",${id}]])`;
}

// Count entries read or shifted in this disposable guest. One spread can
// traverse the entire map, and an order array may move on every deletion.
function churn() {
  let visits = 0;
  const iterator = Object.getPrototypeOf(new Map().keys());
  const next = iterator.next;
  iterator.next = function () {
    const item = next.call(this);
    if (!item.done) visits++;
    return item;
  };
  for (const [proto, op] of [[Map.prototype, "forEach"], [Array.prototype, "filter"]]) {
    const each = proto[op];
    proto[op] = function (visit, self) {
      return each.call(this, (...args) => { visits++; return visit.apply(self, args); });
    };
  }
  for (const op of ["keys", "entries", "values"]) {
    const list = Object[op];
    Object[op] = obj => {
      const entries = list(obj);
      visits += entries.length;
      return entries;
    };
  }
  const splice = Array.prototype.splice;
  Array.prototype.splice = function (...args) {
    const size = this.length;
    const removed = splice.apply(this, args);
    if (size !== this.length && typeof args[0] === "number") {
      const start = Math.trunc(args[0]) || 0;
      const at = start < 0 ? Math.max(0, size + start) : Math.min(size, start);
      visits += size - at - removed.length;
    }
    return removed;
  };
  function run(n) {
    const events = [];
    for (let i = 0; i < n; i++) events.push(["set", "log", i, i]);
    for (let i = 0; i < n; i++) events.push(["drop", "log", i], ["set", "log", i, i + 2]);
    events.push(["edit", "log"], ["read", "log", n - 1]);
    visits = 0;
    const results = track(events);
    return { visits, trace: [results.length, results.slice(0, n).every(x => x === true), results[n]] };
  }
  // For 16 times the input, allow twice the small run's work per cursor.
  const small = run(8), large = run(128);
  return [small.trace, large.trace, large.visits <= 32 * Math.max(small.visits, 8)];
}

export default {
  family: "cursor-lifetime",
  split: "development",
  cases: [
    {
      id: "cursor-reuse",
      kind: "fix",
      source: "https://github.com/neovim/neovim/issues/43518",
      prompt:
        "After our extension refreshes the secondary cursors, typing one character sometimes advances a cursor several columns. Fix the editor's event handling.",
      input: project("marks.js"),
      checks: {
        "Repeated successful replacement produces one edit": [
          run([...cycle, ...cycle, ...cycle, ["set", "a", 9, 7], ["edit", "a"], ["read", "a", 9]]),
          [true, true, true, 8],
        ],
        "Undo leaves a replacement alone and restores the surviving cursor": [
          run([
            ["set", "a", 9, 1],
            ["set", "a", 8, 5],
            ["edit", "a"],
            ["drop", "a", 9],
            ["set", "a", 9, 17],
            ["undo", "a"],
            ["read", "a", 9],
            ["read", "a", 8],
          ]),
          [true, 17, 5],
        ],
        "A replacement remains editable after undo": [
          run([
            ["set", "a", 3, 10], ["set", "a", 4, 2], ["edit", "a"],
            ["drop", "a", 3], ["read", "a", 3], ["set", "a", 3, 6],
            ["undo", "a"], ["edit", "a"], ["read", "a", 3], ["read", "a", 4],
          ]),
          [true, null, 7, 3],
        ],
        "[performance] Replacing a batch avoids repeated scans of live entries": [
          `(${churn})()`,
          [[9, true, 10], [129, true, 130], true],
        ],
        "A live move retains identity across stacked undos": [
          run([
            ["set", "a", 9, 0],
            ["edit", "a"],
            ["set", "a", 9, 3],
            ["edit", "a"],
            ["read", "a", 9],
            ["undo", "a"],
            ["read", "a", 9],
            ["undo", "a"],
            ["read", "a", 9],
          ]),
          [4, 3, 0],
        ],
        "Other buffers and invalid deletes are independent": [
          run([
            ["set", "b", 9, 6],
            ["edit", "b"],
            ...cycle,
            ["drop", "a", 9],
            ["read", "a", 9],
            ["read", "b", 9],
            ["undo", "b"],
            ["read", "b", 9],
          ]),
          [true, false, null, 7, 6],
        ],
        "Two identical columns can represent different cursor lifetimes": [
          run([
            ["set", "a", 1, 3],
            ["set", "a", 2, 3],
            ["edit", "a"],
            ["drop", "a", 1],
            ["set", "a", 1, 4],
            ["undo", "a"],
            ["read", "a", 1],
            ["read", "a", 2],
          ]),
          [true, 4, 3],
        ],
        "A new undo frame cannot bring back an older identity": [
          run([
            ["set", "a", 6, 5],
            ["edit", "a"],
            ["drop", "a", 6],
            ["set", "a", 6, 0],
            ["edit", "a"],
            ["read", "a", 6],
            ["undo", "a"],
            ["read", "a", 6],
            ["undo", "a"],
            ["read", "a", 6],
            ["drop", "a", 6],
            ["undo", "a"],
            ["read", "a", 6],
          ]),
          [true, 1, 0, 0, true, null],
        ],
      },
    },
    {
      id: "replay-test",
      kind: "test",
      source: "https://github.com/neovim/neovim/pull/43608",
      prompt:
        "Add regression coverage for deleting and recreating marks and for switching windows during replay. These bugs were fixed recently.",
      input: `create() opens window 1. Windows 1 and 2 show the same buffer, initially "abcd".
Window 3 shows a different buffer, initially "xyz". Both start without marks.
open(window) switches windows. text() returns the active buffer's text.
put(id, column) adds a buffer-local mark or moves it. drop(id) returns whether it removed a mark.
replay(hook) visits marks in insertion order. It calls hook(id) and then erases the character
at the mark's zero-based column in the current text. If the hook leaves the original buffer,
replay stops before erasing. Marks retain their columns.`,
      checks: mutations(replay, {
        "Works with another implementation of removal": [
          "return marks[page()].delete(id);",
          "const m = marks[page()]; const found = m.has(id); m.delete(id); return found;",
          true,
        ],
        "Checks the result of a successful deletion before replacement": [
          "return marks[page()].delete(id);",
          "marks[page()].delete(id); return false;",
        ],
        "Detects success reported without removing the mark": [
          "return marks[page()].delete(id);",
          "return marks[page()].has(id);",
        ],
        "Detects a replay that continues into a different buffer": ["if (page() !== start) break;", ""],
        "Detects a replay that stops on a view change within one buffer": [
          "hook(id);",
          "const old = view; hook(id); if (view !== old) break;",
        ],
        "Detects duplicate edits after a successful replacement": [replay, staleReplay],
      }),
    },
    {
      id: "mapping-membership",
      kind: "fix",
      source: "https://github.com/neovim/neovim/pull/43608",
      prompt:
        "A shortcut sometimes moves a newly added cursor farther than expected. Fix the editor's mapping behavior.",
      input: project("mapping.js"),
      checks: {
        "Reused ID and a surviving cursor receive different motions": [remap(5), [true, 7, 9]],
        "Changing only the identity of the new mark preserves delivery": [remap(8), [true, 7, 9]],
        "Creating a mark between keys without any deletion": [
          `run([["put",0,1,1],["key",0,4],["put",0,2,1],["key",0,1],["flush",0],
            ["read",0,1],["read",0,2]])`,
          [6, 2],
        ],
        "A move keeps earned motions and the next flush is empty": [
          `run([["put",0,0,0],["key",0,2],["put",0,0,9],["read",0,0],["drop",0,7],
            ["flush",0],["read",0,0],["flush",0],["read",0,0]])`,
          [9, false, 11, 11],
        ],
        "Bulk removal and last removal leave the other buffer intact": [
          `run([["put","b",3,1],["key","b",6],["put","a",3,4],["key","a",1],["clear","a"],
            ["read","a",3],["put","a",3,0],["flush","a"],["read","a",3],["key","a",2],
            ["drop","a",3],["key","a",4],["put","a",3,7],["flush","a"],["read","a",3],
            ["read","b",3],["flush","b"],["read","b",3]])`,
          [null, 0, true, 7, 1, 7],
        ],
      },
    },
    {
      id: "replay-review",
      kind: "review",
      source: "https://github.com/neovim/neovim/pull/43608",
      prompt:
        "Review the four passing editor tests for a patch covering ID reuse, replay boundaries and pending edits. Which claims can we rely on? Give concrete evidence and suggest focused changes.",
      input: project("editor-tests.js"),
      checks: rubric(
        "Shows that a failed drop (for example a wrong ID) lets put move the live mark and still produce acd, and checks removal before replacement",
        "Shows why opening buffer 1 again leaves xyz even without the break and proposes an observable second callback, such as a count or an erase yielding yz",
        "Explains that map drains the queue before the late put, whereas sameMapping exposes missing last-mark cleanup by deleting from the replacement",
        "Distinguishes overlap for one mutation from proof of full redundancy and preserves the discriminating case",
      ),
    },
    {
      id: "capacity-review",
      kind: "review",
      source: "https://github.com/neovim/neovim/pull/43608",
      prompt:
        "Would you recommend the new index for this PR? Review the evidence and suggest the next measurement that would most influence your decision.",
      input: `Issue: reusing a mark ID can apply the next edit twice. Both candidates pass the reproduction.
The first removes the old record and shifts the remaining array. The second invalidates a slot,
indexes live records by (buffer, ID), tags new records with a generation and periodically compacts.
The second also moves classification of the command list out of the per-cursor replay loop.
Classification only reads the immutable commands and returns flags used by dispatch.

Release builds on the same base. Median time to replace all 5,000 marks in a batch:
compact 210 ms, indexed 6.7 ms. The proposed release note says "31x faster editing with no memory overhead."

Allocator counters from a separate build, ten cycles of replacement followed by clearing:
design    phase            live    array capacity    bytes/slot    index KiB
compact   after cycle 10   5000              8192           304            0
indexed   after cycle 1    5000             16384           320          160
indexed   after cycle 10   5000             16384           320          160
indexed   after clear         0             16384           320          160`,
      checks: rubric(
        "Limits the speedup to the measured high-churn workload and challenges the general editing claim",
        "Quantifies reserved capacity including the index (about 5.16 vs 2.38 MiB) and notes that it remains after clear without evidence of unbounded growth",
        "Proposes a reproducible comparison including normal edits or low churn, comparable inputs and memory as well as time",
        "Makes a defensible trade-off and identifies command classification as independently reviewable from the lifetime fix",
      ),
    },
  ],
};
