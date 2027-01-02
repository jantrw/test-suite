import { projects, rubric } from "../helpers.mjs";

const project = projects(import.meta.url);

const methods = {
  "List.first": ["arg"],
  "Box.read": ["arg"],
  "Outer.Inner.forward": ["call", "Box.read", ["arg"]],
  "Array.clone": ["copy", ["arg"]],
  "Box.maybe": ["either", ["new"], ["arg"]],
};
const arg = ["arg"];
const call = (name, value = arg) => ["call", name, value];
function analyze(...sites) {
  const inputs = sites.map(([op, expr], i) => ({ op, expr, label: "L" + (13 + i) }));
  return `findings(${JSON.stringify(methods)}, ${JSON.stringify(inputs)})`;
}

// Repeated diamonds give exponentially many paths through a linear-size graph.
// Count graph reads, keeping the performance observation independent of host load.
function fanout(n) {
  return `(() => {
    let reads = 0;
    const names = impacted("0", name => {
      reads++;
      const i = parseInt(name);
      const next = name.endsWith("a") || name.endsWith("b")
        ? [String(i+1)] : i === ${n} ? ["0"] : [i+"a", i+"b"];
      return { publish: name === "2a" || name === "${n}",
        edges: next.map(target => ({target, mode:"live"})) };
    });
    return [names, reads <= ${(3 * n + 1) * 2}];
  })()`;
}

export default {
  family: "reference-flow",
  split: "development",
  cases: [
    {
      id: "array-flow",
      kind: "fix",
      source: "https://github.com/pmd/pmd/issues/7341",
      prompt:
        "Our analyzer misses a stored array when the setter forwards it through a helper. The return rule misses similar cases. Fix the analyzer.",
      input: project("arrays.js"),
      checks: {
        "Arbitrary forwarding bodies work under different owners": [
          analyze(["store", call("Box.read")], ["store", call("Outer.Inner.forward")]),
          ["L13", "L14"],
        ],
        "Equal signatures can yield distinct objects": [
          analyze(
            ["store", call("Array.clone")],
            ["store", call("List.first", ["copy", arg])],
            ["store", call("List.first")],
          ),
          ["L15"],
        ],
        "Changing only the helper body reverses the finding": [
          `[["arg"], ["copy",["arg"]]].map(body => findings({"List.first":body},
            [{op:"store",expr:["call","List.first",["arg"]],label:"field"}]))`,
          [["field"], []],
        ],
        "Arguments are substituted at each call site": [
          analyze(
            ["return", call("Box.maybe", ["new"])],
            ["return", call("Box.maybe")],
            ["store", call("Outer.Inner.forward", call("Array.clone"))],
          ),
          ["L14"],
        ],
        "Direct uses, branch joins and nonescaping reads": [
          analyze(
            ["read", arg],
            ["store", arg],
            ["return", ["either", ["new"], arg]],
            ["return", ["either", ["copy", arg], ["new"]]],
          ),
          ["L14", "L15"],
        ],
        ...rubric(
          "[design] Trace a store and a return through their helpers. Both use one provenance decision for calls and branches. Separate sink handling is fine, duplicate traversals behind a common entry point are not.",
          "[design] State and exceptions have a semantic purpose. Identify any removable parallel bookkeeping, owner or method special case. Judge the entire implementation, not line count.",
        ),
      },
    },
    {
      id: "dependency-walk",
      kind: "fix",
      source: "https://github.com/pmd/pmd/pull/7377#pullrequestreview-6284196971",
      prompt:
        "The rebuild planner slows down sharply as the number of intermediate targets grows. Keep graph reads linear in the affected nodes, including on cyclic projects. Fix impacted().",
      input: project("targets.js"),
      checks: {
        "[performance] Rejoining paths retain both targets within the read budget": [fanout(5), [["2a", "5"], true]],
        "[performance] Tripling depth stays within the same linear read budget": [fanout(15), [["15", "2a"], true]],
        "A frozen path does not disqualify an independently live path": [
          `impacted("root", n => ({
            publish: n !== "root",
            edges: { root: [{target:"z",mode:"snapshot"},{target:"b",mode:"live"},{target:"a",mode:"snapshot"}],
              b:[{target:"a",mode:"live"},{target:"root",mode:"live"}] }[n] || []
          }))`,
          ["a", "b"],
        ],
        "A changed published root and a later independent build": [
          `[true,false].map(publish=>impacted("out",()=>({publish, edges:[]})))`,
          [["out"], []],
        ],
      },
    },
    {
      id: "field-owners",
      kind: "fix",
      source: "https://github.com/pmd/pmd/pull/7377#discussion_r5013669574",
      prompt:
        "Qualifying a field access can change our array diagnostics. Correct the two rules for the resolved references below.",
      input: project("receivers.js"),
      checks: {
        "Static fields stay excluded under all three spellings": [
          `diagnostics([["store","static","",3],["store","static","this",4],["store","static","super",5],
            ["return","static","",7],["return","static","this",8],["return","static","super",9]])`,
          { stores: [], returns: [] },
        ],
        "Direct and inherited instance accesses count in both directions": [
          `diagnostics([["store","instance","",3],["store","instance","this",4],["store","instance","super",5],
            ["return","instance","",7],["return","instance","this",8],["return","instance","super",9]])`,
          { stores: [3, 4, 5], returns: [7, 8, 9] },
        ],
        "A qualifying outer receiver identifies a different object": [
          `diagnostics([["store","instance","Outer.this",13],["return","instance","Outer.super",14],
            ["store","instance","Outer.super",15],["return","instance","Outer.this",16],
            ["store","instance","other",17],["return","instance","other",18]])`,
          { stores: [], returns: [] },
        ],
        "Shadowed locals and ordinary reads stay silent between findings": [
          `diagnostics([["store","instance","this",21],["return","local","",22],["store","local","",23],
            ["read","instance","",24],["return","instance","super",25],["store","instance","",26]])`,
          { stores: [21, 26], returns: [25] },
        ],
      },
    },
    {
      id: "loop-review",
      kind: "review",
      source: "https://github.com/pmd/pmd/pull/7377#pullrequestreview-6284196971",
      prompt:
        "Review this array analysis for a compiler that runs on every edit. Would you merge it? Prioritize any findings and give a reproducible check.",
      input: `// Each node describes a reaching definition, with an optional parameter origin and predecessor IDs.
// The rule needs the union of reachable origins at each field assignment.
// Definitions may have multiple predecessors, including back edges.

function origins(id, graph, path = new Set()) {
  if (path.has(id)) return new Set();
  path.add(id);
  const { param, previous } = graph.get(id);
  const result = new Set(param ? [param] : []);
  for (const prev of previous) {
    for (const p of origins(prev, graph, path)) result.add(p);
  }
  path.delete(id);
  return result;
}

function stored(sites, graph) {
  return sites.map(id => origins(id, graph));
}

// The return rule calls flow.sources(graph, id) for the origins of a returned expression.
// The new tests cover direct stores, two arms joining after a branch and a single self-loop.`,
      checks: rubric(
        "Distinguishes termination from repeated enumeration of simple paths through the loop and treats the resulting growth as a blocker",
        "Gives a growing family with loops or joins and checks bounded work as well as a reachable parameter, without depending on a machine-specific timeout",
        "Preserves origins through cycles and joins with a sound traversal or fixed point, avoiding reuse of incomplete cycle results",
        "Addresses repeated work across assignments and the existing return analysis, with a precise scope for safe reuse",
      ),
    },
    {
      id: "findings-review",
      kind: "review",
      source: "https://github.com/pmd/pmd/pull/7377#pullrequestreview-6455483949",
      prompt: "Two patches are competing for the next analyzer release. What should we ship? Include your assessment of the regression report and a verification plan.",
      input: `Warn at stores and returns that expose the input array itself. Expressions here are either
the input (no call) or a call applied to it. Source bodies are available throughout the unit.
The resolver records the result expression in body. A binary call has no body. Report only
proven escapes. A type parameter on both sides of a signature is recorded as generic.

function released(s) {
  return s.use !== "read" && (!s.call || s.call.name === "view");
}
function north(s) {
  const c = s.call;
  return s.use !== "read" && (!c || (c.owner === s.owner && c.body === "input"));
}
function south(s) {
  const c = s.call;
  return s.use !== "read" && (!c || c.generic || c.body === "input");
}

Both branches have green tests. North checks local forwarding and working on a copy.
South checks nested owners and both use sites. The tester compares South with the release.
All sites belong to Box. The fixture library confirms that duplicate allocates a new array.

line  use     owner     name       generic  body      tester
 11   store   Box       pass       no       input     added
 14   return  Box.Part  open       no       input     added
 19   return  Library   duplicate  yes      -         added
 23   store   Box       view       no       copy      removed
 31   read    Box       pass       no       input     unchanged`,
      checks: rubric(
        "Trace the same inputs through the release and both candidates. Classify 11 and 14 as true new findings, 19 as a false positive, 23 as an old false positive removed, and 31 as a valid control.",
        "Explain why North loses a nested source helper and South confuses a generic result with identity. Preserve direct escapes and avoid speculative binary warnings.",
        "[design] Give one implementable decision for both uses, keeping cross-owner lookup and evidence from bodies. Neither combining all reports nor intersecting them is sufficient.",
        "[tests] Retain each branch's independent protections and recheck them after integration. Vary owner and result separately and include a discriminating control for each.",
      ),
    },
    {
      id: "generic-review",
      kind: "review",
      source: "https://github.com/pmd/pmd/pull/7377#pullrequestreview-6455483949",
      prompt:
        "Review this Java rule change before submission. Which concrete programs, if any, would it diagnose incorrectly? Prioritize findings by impact and suggest focused checks.",
      input: `The rule warns if a setter stores its caller's array directly or if a getter returns a backing array. Direct assignment, array.clone() and fresh allocations already work. This new helper feeds both rules.

boolean forwards(Call c, Type owner) {
    if (c.hasSource()) {
        return c.declaringType().equals(owner)
            && returnsParameter(c.body());
    }
    return c.returnTypeVariable() != null
        && c.returnTypeVariable().equals(c.formalTypeVariable(0));
}

returnsParameter recognizes a body consisting of return p; where p is the parameter. All source in the current compilation unit is available to the rule. For binary dependencies the resolver supplies declared type variables. Type variables for T[] are represented by T. The classpath includes a binary library with overloads int[] clone(int[]) and <T> T[] clone(T[]) that both allocate shallow copies.

The patch tests owner's identity(int[]), a direct getter, List.of(array.clone()), and the primitive library clone overload. All pass.`,
      checks: rubric(
        "Shows a reachable false negative through a source helper in a different or nested class with the same forwarding body",
        "Shows a false positive with a reference array resolving to the generic copy overload and explains why signatures do not establish identity",
        "Contrasts true forwarding with a fresh result and varies owner or overload while holding other factors constant",
        "Covers both callers or explains why the shared decision affects both without claiming unobserved executions",
      ),
    },
  ],
};
