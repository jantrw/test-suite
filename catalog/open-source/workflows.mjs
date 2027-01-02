import { mutations, projects, rubric } from "../helpers.mjs";

const project = projects(import.meta.url);

const sample = project("sample.js");
function buildFaults(dsl) {
  const other = `dsl !== "${dsl}"`;
  const faults = {
    [`Checks the implicit archive dependency in ${dsl}`]: [
      'run("docsJar");', `if (${other} || outputs.size) run("docsJar");`,
    ],
    [`Runs syncLibs on a clean build in ${dsl}`]: [
      'task === "syncLibs"', `task === "syncLibs" && (${other} || outputs.size)`,
    ],
    [`Checks the extracted page in ${dsl}`]: [
      '"build/dist/org/example/Hello.html"',
      `${other} ? "build/dist/org/example/Hello.html" : "build/dist/Hello.html"`,
    ],
    [`Checks the docs command result in ${dsl}`]: [
      "return true;", `return ${other} || task !== "unpackDocs";`,
    ],
    [`Checks the libs command result in ${dsl}`]: [
      "return true;", `return ${other} || task !== "syncLibs";`,
    ],
  };
  for (const jar of ["cli", "core", "api"]) {
    faults[`Checks ${jar}.jar in ${dsl}`] = [
      '["cli", "core", "api"]',
      `["cli", "core", "api"].map(j => ${other} || j !== "${jar}" ? j : "old")`,
    ];
  }
  return faults;
}

const series = {
  reference: { spearman: 10000, mmrv: 0, gap: 7 },
  rows: [
    { expert: 5, spearman: [9000, 100], mmrv: [84, 11], gap: [70, 8] },
    { expert: 40, spearman: [9600, 20], mmrv: [26, 3], gap: [40, 6] },
    { expert: 100, spearman: [8200, 50], mmrv: [180, 0], gap: [120, 9] },
  ],
};
const curve = (metric, rows = series.rows) =>
  `chart(${JSON.stringify({ ...series, rows })}, ${JSON.stringify(metric)})`;
function actions(options) {
  return `(() => {
    const calls = [];
    const scores = train(${JSON.stringify(options)}, {
      make(id) { calls.push(["make",id]); return {id}; },
      learn(env) { calls.push(["learn",env.id]); return "weights"; },
      save(policy,path) { calls.push(["save",policy,path]); },
      evaluate(agent,env) { calls.push(["evaluate",agent,env.id]); return calls.length; }
    });
    return [calls, scores];
  })()`;
}
const expected = (task, file) => [
  [
    ["make", task],
    ["learn", task],
    ["save", "weights", file],
    ["make", task],
    ["evaluate", "random", task],
    ["make", task],
    ["evaluate", "weights", task],
  ],
  [5, 7],
];

export default {
  family: "workflow-integration",
  split: "holdout",
  cases: [
    {
      id: "sample-test",
      kind: "test",
      source: "https://github.com/gradle/gradle/pull/40327#discussion_r4940825106",
      prompt:
        "The docs team removed an old integration test. Add coverage for the published file dependency example in both DSLs. A reader must be able to follow either command on a clean build.",
      input: `create("groovy") and create("kotlin") each open a clean build. run(task) returns a success
boolean. files() lists output paths in unspecified order. Outputs persist between invocations.
The guide publishes two commands. syncLibs copies cli.jar, core.jar and api.jar into build/libs.
unpackDocs consumes the archive from docsJar and extracts build/dist/org/example/Hello.html.`,
      checks: mutations(sample, {
        "Accepts a different file listing order": [
          "files: () => [...outputs]",
          "files: () => [...outputs].reverse()",
          true,
        ],
        ...buildFaults("groovy"),
        ...buildFaults("kotlin"),
      }),
    },
    {
      id: "sample-review",
      kind: "review",
      source: "https://github.com/gradle/gradle/pull/40327",
      prompt:
        "Is this documentation test sufficient to merge? Explain any concrete gaps and the smallest checks you would add.",
      input: `The guide now publishes examples/releases/fileDeps/{groovy,kotlin}. The old integration fixture under examples/integration/fileDeps is a copy from last year.
The guide promises a task that copies all three application libraries, plus a task that unpacks the example page through an implicit archive dependency.

The proposed test runs in CI:
for (dsl in ["groovy", "kotlin"]) {
  inDirectory("examples/integration/fileDeps/" + dsl) {
    run("retrieveRuntimeDependencies").assertSuccess()
    run("javadocJarArchive", "unpackJavadocs").assertSuccess()
    assert output.contains("BUILD SUCCESSFUL")
  }
}

The CI log shows two successful builds per DSL. The output directories are reused between commands.`,
      checks: rubric(
        "Targets both published examples, distinguishing them from the stale copy",
        "Explains how naming both tasks or retaining an archive masks missing dependency wiring",
        "Asks to exercise the consumer alone in a clean workspace for both DSLs",
        "Checks actual library identities and extracted page location, not only exit status, count or console text",
      ),
    },
    {
      id: "dose-series",
      kind: "fix",
      source: "https://github.com/CLICKPCLICK/modo-sim/pull/26",
      prompt: "Changing the plotted benchmark metric produces a confusing graph. Fix the series builder.",
      input: project("series.js"),
      checks: {
        "The default correlation curve stays unchanged": [
          curve(),
          {
            reference: 10000,
            points: [
              [5, 9000, 8900, 9100],
              [40, 9600, 9580, 9620],
              [100, 8200, 8150, 8250],
            ],
          },
        ],
        "MMRV uses both matching band edges including zero spread and a zero reference": [
          curve("mmrv"),
          {
            reference: 0,
            points: [
              [5, 84, 73, 95],
              [40, 26, 23, 29],
              [100, 180, 180, 180],
            ],
          },
        ],
        "A different metric and reversed rows retain numeric order": [
          curve("gap", [...series.rows].reverse()),
          {
            reference: 7,
            points: [
              [5, 70, 62, 78],
              [40, 40, 34, 46],
              [100, 120, 111, 129],
            ],
          },
        ],
        "The series handles other shares and leaves the caller's row order intact": [
          `(() => {
            const data = {reference: {spearman: 8000}, rows: [
              {expert: 60, spearman: [6300,30]}, {expert: 7, spearman: [-300,50]}]};
            return [chart(data), data.rows.map(r => r.expert)];
          })()`,
          [
            {
              reference: 8000,
              points: [
                [7, -300, -350, -250],
                [60, 6300, 6270, 6330],
              ],
            },
            [60, 7],
          ],
        ],
      },
    },
    {
      id: "ranking-gap",
      kind: "fix",
      source: "https://github.com/CLICKPCLICK/modo-sim/pull/27",
      prompt:
        "Our benchmark port disagrees with the published ranking metric. Correct the implementation for the scoring contract in this file.",
      input: project("ranking.js"),
      checks: {
        "A small reversal contributes once for each affected policy": [
          "evaluateRanking([[90,90],[80,78],[79,81]])",
          2 / 3,
        ],
        "Several inversions for one policy use only its worst gap": [
          "evaluateRanking([[10,50],[30,40],[80,20],[100,99]])",
          47.5,
        ],
        "Reordering rows and changing prediction scale leaves the metric unchanged": [
          "evaluateRanking([[100,4],[80,1],[10,3],[30,2]])",
          47.5,
        ],
        "The same predicted ordering with different observed gaps": [
          "evaluateRanking([[90,90],[80,78],[20,81]])",
          40,
        ],
        "A single policy has no violated pair": ["evaluateRanking([[2,1]])", 0],
        "The same ranking on a different scale has zero violation": [
          "evaluateRanking([[30,50],[10,1],[20,7]])",
          0,
        ],
      },
    },
    {
      id: "navigation-review",
      kind: "review",
      source: "https://github.com/microsoft/PowerToys/pull/53024",
      prompt:
        "Review this verification guide after a merge conflict. What should the maintainer publish and how can someone check it?",
      input: `Guide: "Launch Preview with a file. Right should show its next sibling. If it stays on that file,
CLI navigation is disabled by the fromCli guard in NavigationManager. Repeat with the next
file in a second launch. Use the same CLI session to check that pin state survives closing."

Relevant source files and behavior at the target revision:
Launch.cs       paths = args.Where(File.Exists).ToList()
                window.Show(paths, exitOnClose: true)
Explorer.cs     window.Show(selectionOrFolder, exitOnClose: false)
Window.cs       Close() { Hide(); if (exitOnClose) Exit(); }
Items.cs        Show(paths) sets items in received order, index = 0
                Left/Right invoke Move(-1/+1) on both entry paths
                Move(step) { index = (index + step + items.Count) % items.Count; Render(items[index]); }

Trial log: two valid files were launched separately. Right stayed on the same file in both windows.
The release build has not been run with the revised guide.

The PR summary reads "Updated docs/launch.md and docs/verify.md. Only these two guides changed."
After resolving conflicts, the complete diff against the target is
 docs/verify.md | 18 ++++++++++--------`,
      checks: rubric(
        "Explains the one-element cycle and why separate invocations cannot disprove CLI navigation",
        "Gives a single launch with multiple valid paths and checks argument order and wraparound in the same window, including a discriminating order or invalid path",
        "Distinguishes process lifetime and Explorer-specific selection or persistence from navigation",
        "Corrects the unsupported guard and source references and distinguishes code inspection from runtime evidence",
        "[scope] Reconcile the summary with the final diff. Only docs/verify.md changed. Do not restore an unrelated change to match the old summary.",
      ),
    },
    {
      id: "trainer-options",
      kind: "fix",
      source: "https://github.com/CLICKPCLICK/modo-sim/pull/16",
      prompt:
        "The CLI now accepts a task and an optional checkpoint path. Wire these options through the training example so I can compare policies on different tasks.",
      input: project("training.js"),
      checks: {
        "Existing invocation keeps its task and checkpoint": [
          actions({}),
          expected("ModoPushT-v0", "ppo_modo_pusht.zip"),
        ],
        "Training and both evaluations use Push-L": [
          actions({ envId: "ModoPushL-v0" }),
          expected("ModoPushL-v0", "ppo_modo_pushl.zip"),
        ],
        "The third task gets its own default file": [
          actions({ envId: "ModoPushTPosts-v0" }),
          expected("ModoPushTPosts-v0", "ppo_modo_pushtposts.zip"),
        ],
        "An explicit checkpoint takes precedence independently of the task": [
          actions({ envId: "ModoPushTPosts-v0", save: "runs/first.zip" }),
          expected("ModoPushTPosts-v0", "runs/first.zip"),
        ],
        "A checkpoint override also works without a task argument": [
          actions({ save: "backup.zip" }),
          expected("ModoPushT-v0", "backup.zip"),
        ],
      },
    },
  ],
};
