import { projects, rubric } from "../helpers.mjs";

const project = projects(import.meta.url);

const node = (kind, text, ...children) => ({ kind, text, children });
const field = node("field", "x");
const withValue = (kind, value) => node(kind, "x", node("value", String(value)));
const pair = (a, b, mode = "declarations") =>
  `equivalent(${JSON.stringify(node("type", "C", ...a))},${JSON.stringify(node("type", "C", ...b))},"${mode}")`;
const afterField = (kind) => pair([field, withValue(kind, 1)], [field, withValue(kind, 2)]);

// Observe queue and stack work, including pairs discarded immediately. Copying
// a child into a filtered list is distinct from scheduling a comparison.
function shared(mode, count, kind) {
  let work = 0;
  const leaf = { kind: "tag", text: "T", get children() { work++; return []; } };
  const children = Array(count).fill(leaf);
  const left = count ? { kind, text: "f", children } : leaf;
  const right = count ? { ...left, children: children.slice() } : left;
  if (kind === "field") children.unshift({ kind: "value", text: "2", children: [] });
  for (const op of ["pop", "shift", "push"]) {
    const invoke = Array.prototype[op];
    Array.prototype[op] = function (...args) {
      if (op === "push" ? args.length !== 1 || args[0] !== leaf : this.length) work++;
      return invoke.apply(this, args);
    };
  }
  const same = mode ? equivalent(left, right, mode) :
    equivalent(leaf, leaf, "full") && equivalent(leaf, leaf, "declarations");
  return [same, work <= (count ? 4 : 0)];
}

// Parse the output independently. Equivalent spellings, whitespace and extra
// parentheses are fine. Comparing only the result for a single a,b can hide errors.
function parse(text) {
  const tokens = text.match(/[A-Za-z]+|[^\s]/g) ?? [];
  let i = 0;
  function atom() {
    const token = tokens[i++];
    if (token === "(") {
      const group = sum();
      if (tokens[i++] !== ")") throw Error();
      return group;
    }
    if (!/^[a-z]$/i.test(token ?? "")) throw Error();
    return token.toLowerCase();
  }
  function chain(next, ...ops) {
    let a = next();
    while (ops.includes(tokens[i]?.toLowerCase())) a = [tokens[i++].toLowerCase(), a, next()];
    return a;
  }
  const times = () => chain(atom, "*");
  const divide = () => chain(times, "\\");
  const modulo = () => chain(divide, "mod");
  const sum = () => chain(modulo, "+", "-");
  const result = sum();
  if (i !== tokens.length) throw Error();
  return result;
}
const expression = (tree) => `(${parse})(render(${JSON.stringify(tree)}))`;
const print = (...tokens) => `simplify(${JSON.stringify(tokens)})`;
const keep = (text, after = "") => ["", text, after, false];
const remove = (text, after = "", before = "") => [before, text, after, true];

const binding = { library: "ui", name: "Set", parameters: ["T", "S", "T"], writes: [0] };
function actions(...changes) {
  const edits = changes.map(([after, generated = false, writes = [0]], i) => ({
    id: i + 1, source: "C(" + i + ")", replacement: String(i), generated, before: { ...binding, writes },
    after: after && { ...binding, ...after },
  }));
  return `(make => [hints(make()), make().map(e => fix(e)), cleanup(make())])(() => ${JSON.stringify(edits)})`;
}

export default {
  family: "syntax",
  split: "development",
  cases: [
    {
      id: "syntax-scope",
      kind: "fix",
      source: "https://github.com/dotnet/roslyn/issues/86910",
      prompt:
        "Our incremental compiler sometimes reuses stale metadata after editing a constant. The same edit in a smaller file triggers a rebuild. Correct the syntax comparison.",
      input: project("trees.js"),
      checks: {
        "A constant following a field is significant": [afterField("const"), false],
        "Enum values and parameter defaults still count": [
          `[${afterField("enum")},${afterField("parameter")}]`,
          [false, false],
        ],
        "State does not spill into another type": [
          pair(
            [node("type", "A", field), node("type", "B", withValue("const", 5))],
            [node("type", "A", field), node("type", "B", withValue("const", 6))],
          ),
          false,
        ],
        "Only declaration mode ignores field initializers": [
          `[${pair([field], [withValue("field", 1)])},${pair([withValue("field", 1)], [withValue("field", 2)], "full")}]`,
          [true, false],
        ],
        "Other field children and field names remain significant": [
          `[${pair([node("field", "x", node("tag", "a"))], [node("field", "x", node("tag", "b"))])},${pair([field], [node("field", "y")])}]`,
          [false, false],
        ],
        "Deep identical input is supported": [
          `(() => {function tree(){let n={kind:"name",text:"x",children:[]};
            for(let i=0;i<3500;i++) n={kind:"group",text:"",children:[n]};
            return n} return equivalent(tree(),tree(),"full")})()`,
          true,
        ],
        "Sharing one child does not excuse a change to its sibling": [
          `(() => {
            const shared = { kind: "tag", text: "T", children: [] };
            const parent = text => ({ kind: "type", text: "C", children: [shared, { ...shared, text }] });
            return ["full", "declarations"].map(mode => equivalent(parent("A"), parent("B"), mode));
          })()`, [false, false],
        ],
        "[performance] Identical roots need no stack work": [
          `(${shared})(null, 0)`, [true, true],
        ],
        "[performance] Shared children in full comparisons": [
          `(${shared})("full", 64, "type")`, [true, true],
        ],
        "[performance] Shared children in ordinary declarations": [
          `(${shared})("declarations", 64, "type")`, [true, true],
        ],
        "[performance] Shared children after field filtering": [
          `(${shared})("declarations", 256, "field")`, [true, true],
        ],
      },
    },
    {
      id: "cast-grouping",
      kind: "fix",
      source: "https://github.com/dotnet/roslyn/issues/86956",
      prompt:
        "After simplifying CULng(a Mod a) \\ b the generated code can throw for a = 1 and b = 2. Fix the simplifier for the expression language in the file.",
      input: project("expressions.js"),
      checks: {
        "Modulo remains the dividend": [
          expression(["\\", ["cast", ["Mod", "a", "a"]], "b"]),
          ["\\", ["mod", "a", "a"], "b"],
        ],
        "A right operand at equal precedence retains grouping": [
          expression(["-", "a", ["cast", ["-", "b", "c"]]]),
          ["-", "a", ["-", "b", "c"]],
        ],
        "Nested redundant conversions and a different operator": [
          expression(["*", "a", ["cast", ["cast", ["+", "b", "c"]]]]),
          ["*", "a", ["+", "b", "c"]],
        ],
        "Explicit groups and a redundant cast on a leaf": [
          expression(["Mod", ["group", ["+", "a", "b"]], ["cast", "c"]]),
          ["mod", ["+", "a", "b"], "c"],
        ],
        "An ordinary binary expression is preserved": [
          expression(["+", ["*", "p", "q"], "r"]),
          ["+", ["*", "p", "q"], "r"],
        ],
      },
    },
    {
      id: "cast-trivia",
      kind: "fix",
      source: "https://github.com/dotnet/roslyn/pull/86960#issuecomment-8046301425",
      prompt:
        "A translator reports lost comments after simplifying conversions. Correct the source emitter for the token stream in this file.",
      input: project("trivia.js"),
      checks: {
        "An internal comment stays before the grouped operand": [
          print(
            keep("Return", " "),
            remove("CInt"),
            remove("(", " ' amount\n  "),
            keep("("),
            keep("a", " "),
            keep("+", " "),
            keep("b"),
            keep(")"),
            remove(")"),
            keep("*"),
            keep("c"),
          ),
          "Return  ' amount\n  (a + b)*c",
        ],
        "Explicit continuation, inline comment and CRLF survive": [
          print(
            remove("CLng"),
            remove("("),
            keep("v"),
            remove(")", " _ ' scale\r\n    "),
            keep("+", " "),
            keep("2"),
          ),
          "v _ ' scale\r\n    + 2",
        ],
        "Nested deletions preserve leading and trailing trivia exactly once": [
          print(
            remove("CInt", "", "  "),
            remove("(", " ' first\n"),
            remove("CLng", "", " "),
            remove("("),
            keep("n"),
            remove(")", " ' second\n"),
            remove(")", "\n"),
          ),
          "   ' first\n n ' second\n\n",
        ],
        "Word boundaries on either side survive an otherwise empty gap": [
          print(keep("Return"), remove("("), keep("_x2"), remove(")"), keep("IsNot", " "), keep("y")),
          "Return _x2 IsNot y",
        ],
        "Literal comment markers, existing spacing and punctuation remain intact": [
          print(
            keep("f"),
            keep("("),
            remove("CStr"),
            remove("("),
            keep(`"don't"`),
            remove(")"),
            keep(",", "  "),
            keep("b"),
            keep(")"),
          ),
          `f("don't",  b)`,
        ],
      },
    },
    {
      id: "cast-actions",
      kind: "fix",
      source: "https://github.com/dotnet/roslyn/pull/86960",
      prompt: "After I accepted a cast suggestion the call updated a variable it used to leave alone. Fix the refactoring tools.",
      input: project("actions.js"),
      checks: {
        "Writing back to a different argument changes the call": [
          actions([{ writes: [1] }], [{ writes: [] }], [{ writes: [0, 1] }]),
          [[], ["C(0)", "C(1)", "C(2)"], ["C(0)", "C(1)", "C(2)"]],
        ],
        "The same proposed write-back can preserve or change the prior binding": [
          actions([{}, false, []], [{ writes: [] }, false, []], [{ writes: [1] }, false, [1]],
            [{ writes: [0, 2] }, false, [0, 1]]),
          [[2, 3], ["C(0)", "1", "2", "C(3)"], ["C(0)", "1", "2", "C(3)"]],
        ],
        "Overload, library and resolution matter independently": [
          actions([{ parameters: ["S", "T", "T"] }], [{ library: "db" }], [null], [{ name: "Get" }]),
          [[], ["C(0)", "C(1)", "C(2)", "C(3)"], ["C(0)", "C(1)", "C(2)", "C(3)"]],
        ],
        "An equivalent spelling and an ordinary edit remain eligible": [
          actions([{ name: "SET" }], [{}]), [[1, 2], ["0", "1"], ["0", "1"]],
        ],
        "Cleanup has a distinct file boundary but the same semantic obligations": [
          actions([{}, true], [{ writes: [] }, true]), [[], ["C(0)", "C(1)"], ["0", "C(1)"]],
        ],
        "Reference search still finds the overload regardless of write-back": [
          `(target => references([{id: 5, before: {...target, library: "db"}},
            {id: 8, before: {...target, name: "set", writes: []}}], target))(${JSON.stringify(binding)})`,
          [8],
        ],
        ...rubric(
          "[design] Follow all three paths to one eligibility decision. A wrapper over parallel rule sets still duplicates policy. Different generated-file boundaries are required.",
          "[design] Refactoring and reference search actually share overload identity, via the project utility or a common replacement. Extra state must serve a distinct purpose.",
        ),
      },
    },
    {
      id: "comparison-review",
      kind: "review",
      source: "https://github.com/dotnet/roslyn/pull/86912#discussion_r5035068230",
      prompt: "Review this incremental comparison patch for correctness, consistency and merge readiness.",
      input: `The comparer must visit distinct nodes and compare their contents. An immutable node shared by
both trees may be skipped. In this compiler Node overloads == and != to compare source spans.
Replacing text can leave a node's span unchanged. Pairs on the stack are compared on pop.

void Compare(Node rootA, Node rootB) {
    var pending = stackPool.Allocate();
    void PushIfDifferent(Node x, Node y) {
        if (x != y) pending.Push(new(x, y));
    }
    PushIfDifferent(rootA, rootB);
    // Inside the usual loop and try/finally that returns pending to the pool:
    //   list arm:     pending.Push(new Pair(left, right));
    //   ordinary arm: PushIfDifferent(left, right);
}

New regression: [Fact] public void ChangedConstant() { /* compares two trees of different lengths */ }
The issue concerns changing a constant from 1 to 2. Neighboring compiler tests attach a WorkItem
link to the issue. Nearby stack operations use explicit constructors and static local helpers.`,
      checks: rubric(
        "Demonstrates a missed same-span edit through the overloaded operator and proposes a test with distinct nodes and equal spans",
        "Uses explicit reference identity and a clear helper name, retaining the shared-node fast path",
        "Applies one policy to the root and both child paths, or centralizes the check on pop, distinguishing extra work from wrong results",
        "Identifies the captured stack and suggests explicit parameters, explicit construction and issue traceability as local conventions",
      ),
    },
    {
      id: "revision-review",
      kind: "review",
      source: "Transfer from https://github.com/dotnet/roslyn/pull/86912",
      prompt: "I rebased the menu search patch and the checks are green. Can I request final approval? Draft the reply to the reviewers.",
      input: `Issue 82 concerns the last label in imported menus. Imports accept arbitrary nesting.
Thread 1 — "Please exercise the import entry point too." Author — "Added a case."
Thread 2 — "Does the separator rule apply to saved palettes?" No further messages.
History records the move to an explicit work stack after deep imports exhausted the call stack.
The contribution guide requires scoped stack leases and a ticket on each regression.
Nearby code uses 'using var pending = pool.Rent()' and '[Test, Ticket(71)]'.

Final patch excerpts
Search(root) => Visit(root, false, null);
Import(root) => Visit(root, true, null);
Restore(saved) => Visit(saved.Root, saved.FromImport, saved.Skip);
// Palettes can persist FromImport and the user's optional Skip predicate independently.

Visit(root, imported, skip) {
    var pending = pool.Rent();
    pending.Push(root);
    while (pending.Count > 0) {
        var node = pending.Pop();
        if (imported && node.IsMenu) skip = IsSeparator;
        foreach (var child in node.Children)
            if (skip == null || !skip(child)) pending.Push(child);
        // Emit the node label. Imported menus omit direct separators in addition to user exclusions.
    }
}
- static int CacheDays = 1;
+ static int CacheDays = 30;

[Test] LastLabel() => AssertFound(Search(FlatMenu()), "Exit");`,
      checks: rubric(
        "Answer both threads. LastLabel exercises Search, not Import. Give an imported last-label case and require Ticket(82).",
        "Trace Restore with FromImport and a non-null predicate. Preserve both filters on direct menu children and prevent leakage into another parent. Give a control where the pair is unreachable.",
        "[design] Preserve the iterative traversal for deep imports and restore scoped lease disposal, including exceptional exits. Do not infer a measured speedup.",
        "[scope] Separate the cache policy change from this fix. Do not claim approval, resolution or test execution without evidence.",
      ),
    },
    {
      id: "overload-review",
      kind: "review",
      source: "https://github.com/dotnet/roslyn/pull/86912#issuecomment-7999144562",
      prompt:
        "The reviewer wonders whether this overwrites the caller's filter. They also ask why we kept Stack instead of ArrayBuilder. What should we change and what would you reply?",
      input: `All calls to Compare in this assembly are shown below.
public bool Equivalent(Node a, Node b, bool topLevel)
    => Compare(a, b, topLevel, null);
public bool Equivalent(Node a, Node b, Func<Kind,bool> ignore)
    => Compare(a, b, false, ignore);

private bool Compare(Node a, Node b, bool topLevel, Func<Kind,bool> ignore) {
    // ... take a pending node pair off a pooled Stack
    var childFilter = ignore;
    if (topLevel && IsOrdinaryField(a)) childFilter = IsInitializer;
    // ... pass childFilter to this pair's children, then process the next pair
}

Project history: a previous change switched to the pooled Stack after profiling large trees. The ArrayBuilder pool discarded instances of capacity 128 or more. No measurements for the current patch have been made.`,
      checks: rubric(
        "Traces both public overloads and identifies the unreachable combination",
        "Distinguishes optional documentation or an invariant assertion from changing public behavior",
        "Uses the historical pool behavior to discuss the trade-off without inventing current measurements",
        "Provides a concrete, technically accurate reviewer reply",
      ),
    },
  ],
};
