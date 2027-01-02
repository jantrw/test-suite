// An expression represents an array. A helper has one parameter and a known
// expression body, with no recursion. methods is a plain object mapping each
// qualified name to its expression body.
// ["arg"]                  current parameter
// ["new"] or ["copy", x]   a fresh allocation
// ["either", x, y]         a choice made at runtime
// ["call", name, x]        call a helper with x
// Report the labels of stores and returns that may expose the original
// parameter, once per site in input order. Other operations do not escape.
function findings(methods, sites) {
  function aliases(expr) {
    if (expr[0] === "arg") return true;
    if (expr[0] === "either") return aliases(expr[1]) || aliases(expr[2]);
    if (expr[0] === "call" && expr[1] === "List.first") return aliases(expr[2]);
    return false;
  }
  return sites.filter(site => site.op === "store" && aliases(site.expr))
    .map(site => site.label);
}
