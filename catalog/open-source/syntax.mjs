import { projects, rubric } from "../helpers.mjs";

const project = projects(import.meta.url);

const node = (kind, text, ...children) => ({ kind, text, children });
const field = node("field", "x");
const withValue = (kind, value) => node(kind, "x", node("value", String(value)));
const pair = (a, b, mode = "declarations") =>
  `equivalent(${JSON.stringify(node("type", "C", ...a))},${JSON.stringify(node("type", "C", ...b))},"${mode}")`;
const afterField = (kind) => pair([field, withValue(kind, 1)], [field, withValue(kind, 2)]);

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
