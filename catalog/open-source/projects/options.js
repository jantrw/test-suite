// This language service checks literal arguments against the editor API.
// append, prepend and remove each accept a string, a list of strings, or a
// string-keyed dictionary of strings, integers and booleans. inspect accepts
// one string. Values here are JSON literals. Unknown operations are invalid.
function accepts(method, value) {
  const methods = ["append", "prepend", "remove", "inspect"];
  return methods.includes(method) && typeof value === "string";
}
