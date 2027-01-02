// Each edit has an id, source, replacement, generated flag and two call bindings.
// before is the current binding. after is the binding of the proposed text or
// null if it does not compile. A cast can go when both calls select the same
// overload and write back to the same argument positions. Each binding's writes
// array lists these positions in ascending order, starting at index zero.
// Overload identity includes library, case-insensitive ASCII name and the exact
// parameter type sequence. The front end has already preserved grouping and trivia.

function symbolKey(call) {
  return JSON.stringify([call.library, call.name.toLowerCase(), call.parameters]);
}

function references(edits, target) {
  return edits.filter(e => symbolKey(e.before) === symbolKey(target)).map(e => e.id);
}

// The IDE offers hints and single fixes in handwritten files only.
function hints(edits) {
  return edits.filter(e => !e.generated && e.after && e.before.name === e.after.name).map(e => e.id);
}
function fix(e) {
  if (!e.generated && e.after && e.after.name === e.before.name) return e.replacement;
  return e.source;
}

// An explicit project cleanup includes generated files. Return one string per edit.
function cleanup(edits) {
  return edits.map(e => e.after && e.before.name === e.after.name ? e.replacement : e.source);
}
