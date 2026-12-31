// Analyze one annotation, followed by its body. The lexer has already
// decoded quoted and block literals. A symbol is an unresolved identifier.
// Report each forbidden literal as "ban@index", then the body's check IDs.
// With filtering, a literal suppresses that check ID in the body and "all"
// covers all body checks. Only explicit "Ban" or "policy" can suppress a
// violation on this annotation itself. Input patterns are regular expressions.
function lint(tokens, pattern, body, filter) {
  const values = tokens.map(([kind, text]) => kind === "block" ? text.replace(/\s/g, "") : text);
  const diagnostics = [];
  for (let i = 0; i < values.length; i++) {
    if (new RegExp(pattern).test(values[i])) diagnostics.push("ban@" + i);
  }
  if (!filter) return diagnostics.concat(body);
  const hidden = tokens.filter(([kind]) => kind === "quoted").map(t => t[1]);
  if (hidden.includes("all")) return [];
  return (hidden.includes("Ban") ? [] : diagnostics).concat(body.filter(id => !hidden.includes(id)));
}
