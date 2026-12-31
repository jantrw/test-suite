// Emit an expression for a VB subset. Leaves are identifiers. Binary nodes
// are [operator, left, right]. ["cast", x] is a proven redundant CULng cast.
// ["group", x] is an explicit group. No other casts are represented.
// The emitted text must parse to the original operator tree without the casts.
// Operators from weakest to strongest: + and -, Mod, \, *. All associate left.
function render(tree) {
  if (typeof tree === "string") return tree;
  const [op, a, b] = tree;
  if (op === "cast") return render(a);
  if (op === "group") return "(" + render(a) + ")";
  const priority = { "+": 1, "-": 1, Mod: 2, "\\": 3, "*": 4 };
  function child(node, right) {
    const text = render(node);
    const p = typeof node === "string" ? 5 : priority[node[0]] ?? 5;
    return p < priority[op] || right && p === priority[op] ? "(" + text + ")" : text;
  }
  return child(a, false) + " " + op + " " + child(b, true);
}
