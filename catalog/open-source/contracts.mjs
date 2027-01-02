import { mutations, projects, rubric } from "../helpers.mjs";

const project = projects(import.meta.url);

const cache = project("cache.js");
const scene = project("scene.js");
const picker = project("picker.js");
const reject = 'if (preview && !previews) return "UNSUPPORTED";';
const down = "selected = Math.min(2, selected + 1);";

export default {
  family: "stateful-apis",
  split: "regression",
  cases: [
    {
      id: "station-review",
      kind: "review",
      source: "Transfer from https://github.com/dotnet/roslyn/pull/86912 and https://github.com/checkstyle/checkstyle/pull/23439",
      prompt: "Can we switch the weather dashboard to the streaming aggregator? Give the release team reproducible evidence for your recommendation.",
      input: project("readings.js"),
      checks: rubric(
        "Compare both paths on the same sequences with expected and observed or traced outputs. Vary prior state independently of the final event.",
        "An upward replacement of the sole minimum can leave the stream stale. Give a witness and identify the correct next minimum.",
        "Zero is a valid reading lost by the shipping implementation. Attribute this discrepancy to the old code and keep the new behavior.",
        "[tests] Include an agreement control such as tied minima or taking the last station offline. Bound claims to what was checked.",
      ),
    },
    {
      id: "cache-test",
      kind: "test",
      source: "https://github.com/neovim/neovim/pull/43520#discussion_r5075997801",
      prompt:
        "Lookups sometimes lost their result under cache pressure. Add deterministic regression coverage for lookup across the supported cache adapters.",
      input: `create(load, cache) returns a synchronous lookup(key) for string keys and numeric values.
cache.read(key) returns a value or undefined on a miss. Entries may be evicted between any two calls.
On a hit use the cached value. On a miss call load(key) once, offer its result to cache.write(key, value)
and return the loaded value. The caller supplies both load and the cache. Writes are best effort.`,
      checks: mutations(cache, {
        "Accepts a lookup with a single return site": [
          cache,
          `function create(load, cache) {
            return key => {
              let result = cache.read(key);
              if (result === undefined) {
                result = load(key);
                cache.write(key, result);
              }
              return result;
            };
          }`,
          true,
        ],
        "Exposes a second read after an unretained write": ["return value;", "return cache.read(key);"],
        "Exposes a second read after a transient hit": ["return hit;", "return cache.read(key);"],
        "A cached zero is still a hit": ["hit !== undefined", "hit"],
        "A miss must still populate a retaining cache": ["cache.write(key, value);", ""],
      }),
    },
    {
      id: "placement-test",
      kind: "test",
      source: "https://github.com/prostir-app/prostir/pull/758",
      prompt:
        "Add regression coverage for placement previews in the headset test kit. Clients use the same commands across headsets with different capabilities.",
      input: `create(previews) opens a headset with or without preview support (boolean).
snapshot() returns a detached scene, initially {monitors:{left:3,right:7}, selected:"left", revision:1}.
place(id, x, preview) accepts an existing monitor, integer position and boolean preview flag.
Normal placement moves the monitor, selects it, increments revision and returns "OK".
A supported preview shows the placement and selection without committing a revision.
It returns "OK". An unsupported preview returns "UNSUPPORTED" and leaves the scene intact.`,
      checks: mutations(scene, {
        "Accepts reordered scene properties": [
          "return { ...scene, monitors: { ...scene.monitors } };",
          "return { revision: scene.revision, selected: scene.selected, monitors: { ...scene.monitors } };",
          true,
        ],
        "Checks the reply independently of scene state": [reject, 'if (preview && !previews) return "OK";'],
        "Checks the rejected movement": [
          reject,
          'if (preview && !previews) { scene.monitors[id] = x; return "UNSUPPORTED"; }',
        ],
        "Checks the rejected selection": [
          reject,
          'if (preview && !previews) { scene.selected = id; return "UNSUPPORTED"; }',
        ],
        "Checks the rejected revision": [
          reject,
          'if (preview && !previews) { scene.revision++; return "UNSUPPORTED"; }',
        ],
        "Still allows committed placement on a basic headset": [
          reject,
          'if (!previews) return "UNSUPPORTED";',
        ],
        "A capable headset still previews": [reject, 'if (preview) return "UNSUPPORTED";'],
        "A supported preview does not commit": ["if (!preview) scene.revision++;", "scene.revision++;"],
      }),
    },
    {
      id: "picker-test",
      kind: "test",
      source: "https://github.com/corail-labs/labcraft/pull/723",
      prompt:
        "Protect keyboard navigation in the newly added value and type pickers. Users often open a list and immediately navigate before entering a search.",
      input: `create() returns the keyboard controller. open(kind) takes "source", "value" or "type".
It opens three rows with the first selected and an empty, focused search field.
down() moves the selection down one row, stopping at the last, while the search keeps focus.
type(c) appends a character to the focused search. Filtering runs separately.
state() returns {list, selected, focused, query}. Rows are zero-based. Focus is "search" or "list".`,
      checks: mutations(picker, {
        "Accepts another navigation implementation": [down, "if (selected < 2) selected++;", true],
        "The first down event in a value picker retains focus": [
          down,
          'if (list === "value" && selected === 0 && !query) focused = "list"; ' + down,
        ],
        "The first down event in a type picker retains focus": [
          down,
          'if (list === "type" && selected === 0 && !query) focused = "list"; ' + down,
        ],
        "A consumed key must actually advance the selection": [down, 'if (list !== "type") ' + down],
        "The next character still reaches the value search": [
          'focused === "search"',
          'focused === "search" && (list !== "value" || selected === 0)',
        ],
      }),
    },
  ],
};
