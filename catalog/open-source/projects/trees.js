// Nodes have {kind, text, children}. In "declarations" mode only the direct
// value clause of an ordinary field is ignored (including its presence).
// In "full" mode every node matters. Generated input can be deeply nested.
function equivalent(left, right, mode) {
  const todo = [[left, right]];
  let skipValue = false;
  while (todo.length) {
    const [a, b] = todo.pop();
    if (a === b) continue;
    if (a.kind !== b.kind || a.text !== b.text) return false;
    if (mode === "declarations" && a.kind === "field") skipValue = true;
    const take = child => !skipValue || child.kind !== "value";
    const x = a.children.filter(take);
    const y = b.children.filter(take);
    if (x.length !== y.length) return false;
    for (let i = x.length - 1; i >= 0; i--) todo.push([x[i], y[i]]);
  }
  return true;
}
