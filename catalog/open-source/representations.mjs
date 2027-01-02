import { mutations, projects } from "../helpers.mjs";

const project = projects(import.meta.url);

const labels = project("labels.js");
const filtered = (tokens, on = true, pattern = "^all$") =>
  `lint(${JSON.stringify(tokens)}, ${JSON.stringify(pattern)}, ["Style","Empty"], ${on})`;
const both = (value) =>
  `["quoted","block"].map(k=>lint([[k,${JSON.stringify(value)}]],"^all$",["Style"],true))`;
const view = (cwd, files) =>
  `visible("${cwd}","/dev/app",${JSON.stringify(files)},["note","old","src/run","src/gen"])`;
const relative = {
  "/dev/app/.git": "gitdir: ../repo/.git/worktrees/app\n",
  "/dev/repo/.git/worktrees/app/commondir": "../..\n",
  "/dev/repo/.git/info/exclude": ["old", "src/gen"],
  "/repo/.git/worktrees/app/info/exclude": ["note"],
  "/dev/app/repo/.git/worktrees/app/info/exclude": ["src/run"],
};

export default {
  family: "representation",
  split: "regression",
  cases: [
    {
      id: "option-shapes",
      kind: "fix",
      source: "https://github.com/neovim/neovim/pull/43420",
      prompt:
        "The language service rejects valid option updates. Bring its literal checks in line with the editor API.",
      input: project("options.js"),
      checks: {
        "List arguments are accepted for every mutator": [
          `["append","prepend","remove"].map(m => accepts(m, ["vertical","hiddenoff"]))`,
          [true, true, true],
        ],
        "Maps accept heterogeneous permitted values including false and zero": [
          `["remove","append","prepend"].map(m => accepts(m, {n:0, flag:false, text:"", limit:-2}))`,
          [true, true, true],
        ],
        "Arrays are not dictionaries with integer keys": [
          `[[false],["x",3],[{}],[]].map(v => accepts("append",v))`,
          [false, false, false, true],
        ],
        "Nested and fractional values are rejected": [
          `[{a:0.5},{a:null},{a:[]},{a:{}},{}].map(v => accepts("prepend",v))`,
          [false, false, false, false, true],
        ],
        "The scalar contract and other methods are unchanged": [
          `[accepts("remove","x"),accepts("append",null),accepts("prepend",1),accepts("remove",false),
            accepts("inspect","x"),accepts("inspect",{}),accepts("inspect",["x"]),accepts("push","x")]`,
          [true, false, false, false, true, false, false, false],
        ],
      },
    },
    {
      id: "warning-filter",
      kind: "fix",
      source: "https://github.com/checkstyle/checkstyle/pull/23439",
      prompt:
        "After enabling filtering, the warning policy gives different results when I change a suppression from a string literal to an equivalent text block. Fix lint.",
      input: project("warnings.js"),
      checks: {
        "A named string hides only its own body check": [filtered([["quoted", "Style"]]), ["Empty"]],
        "Wildcard is reported on its own annotation in both forms": [both("all"), [["ban@0"], ["ban@0"]]],
        "Inner whitespace is significant": [both("a ll"), [["Style"], ["Style"]]],
        "Decoded boundaries survive pattern matching without a filter": [
          filtered([["block", "all "], ["quoted", "all "], ["block", "all"], ["block", " all"]], false, "^all $|^ all$"),
          ["ban@0", "ban@1", "ban@3", "Style", "Empty"],
        ],
        "Boundary whitespace does not turn a literal into a suppression": [
          filtered([["block", "Style "], ["quoted", "Style "], ["block", " Empty"]], true, "^Style$|^Empty$"),
          ["Style", "Empty"],
        ],
        "Explicit module and check suppressions remain effective": [
          `[${filtered([
            ["block", "all"],
            ["quoted", "policy"],
          ])},${filtered([
            ["block", "Ban"],
            ["quoted", "all"],
          ])}]`,
          [[], []],
        ],
        "Individual literal matches stay at their original offsets": [
          filtered(
            [
              ["symbol", "all"],
              ["block", "all"],
              ["quoted", "all"],
            ],
            false,
          ),
          ["ban@1", "ban@2", "Style", "Empty"],
        ],
        "Ordinary suppressions, custom patterns and unknowns": [
          filtered(
            [
              ["block", "Empty"],
              ["symbol", "Style"],
            ],
            true,
            "^Emp",
          ),
          ["ban@0", "Style"],
        ],
      },
    },
    {
      id: "importer-test",
      kind: "test",
      source: "https://github.com/checkstyle/checkstyle/pull/23439#issuecomment-7699374050",
      prompt:
        "Write regression coverage for the migration from 'lines' to 'cells'. The new importer should behave like the old one for the same decoded labels.",
      input: `create() returns a function violations(source, values, forbidden, enabled).
Source is "lines" or "cells". Values are decoded strings or null for unresolved entries.
When enabled, return the zero-based indices of exact, case-sensitive matches of the forbidden
string in original order. A disabled rule returns an empty array.`,
      checks: mutations(labels, {
        "Accepts a different iteration strategy": [
          "values.forEach((value, i) => {",
          "Array.from(values).forEach(function(value, i) {",
          true,
        ],
        "Detects inner whitespace loss in cells": [
          "if (value !== null",
          'if (source === "cells" && value !== null) value = value.replace(/\\s/g,""); if (value !== null',
        ],
        "Detects disabled checks running on a new importer": [
          "if (!enabled)",
          'if (!enabled && source === "lines")',
        ],
        "Detects an importer that reports only the first match": [
          "return result;",
          'return source === "cells" ? result.slice(0,1) : result;',
        ],
        "Detects lost original indexes after an unresolved cell": [
          "values.forEach",
          '(source === "cells" ? values.filter(v => v !== null) : values).forEach',
        ],
        "Detects a broken old importer too": ["return result;", 'return source === "lines" ? [] : result;'],
      }),
    },
    {
      id: "worktree-ignore",
      kind: "fix",
      source: "https://github.com/BurntSushi/ripgrep/pull/3681",
      prompt:
        "Ignored files reappear if I search a linked worktree from another directory. Make the result consistent with a search from the worktree root.",
      input: project("worktree.js"),
      checks: {
        "Parent lookup avoids a valid but unrelated metadata directory": [
          view("/dev", relative),
          ["note", "src/run"],
        ],
        "Nested lookup uses the owning directories for both links": [
          view("/dev/app/src", relative),
          ["note", "src/run"],
        ],
        "Root lookup follows the shared metadata link": [view("/dev/app", relative), ["note", "src/run"]],
        "Absolute link remains absolute": [
          view("/dev", { "/dev/app/.git": "gitdir: /repo", "/repo/info/exclude": ["note", "src/run"] }),
          ["old", "src/gen"],
        ],
        "Absolute common directory behind a relative link": [
          view("/dev/app/src", {
            "/dev/app/.git": "gitdir: ../meta",
            "/dev/meta/commondir": "/central",
            "/central/info/exclude": ["src/gen"],
          }),
          ["note", "old", "src/run"],
        ],
        "A plain checkout and a missing exclude file": [
          `[${view("/tmp", { "/dev/app/.git/info/exclude": ["src/gen"] })},${view("/tmp", {})}]`,
          [
            ["note", "old", "src/run"],
            ["note", "old", "src/run", "src/gen"],
          ],
        ],
      },
    },
  ],
};
