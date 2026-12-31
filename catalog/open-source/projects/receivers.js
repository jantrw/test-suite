// The front end has already resolved each reference and filtered out copies.
// Reference: [operation, symbol, receiver, line]. Symbol is "instance",
// "static" or "local". Instance fields may be inherited. An omitted receiver
// ("") refers to the current object for instance fields. Other receiver forms
// are "this", "super", "Outer.this", "Outer.super" and "other".
// Report source lines in order when storing an argument into this object's
// instance field or returning such a field. Reads are outside both rules.
function diagnostics(references) {
  const stores = [], returns = [];
  for (const [op, symbol, receiver, line] of references) {
    if (symbol === "local") continue;
    if (!receiver && symbol === "static") continue;
    if (op === "store" && (!receiver || receiver.endsWith("this"))) stores.push(line);
    if (op === "return" && (!receiver || receiver === "this" || receiver === "super")) {
      returns.push(line);
    }
  }
  return { stores, returns };
}
