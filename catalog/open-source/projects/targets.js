// Return the sorted, unique names of published targets affected by a change.
// graph(name) returns { publish: boolean, edges: [{ target, mode }] }.
// "live" imports propagate changes, "snapshot" imports keep a frozen copy.
// Both live cycles and multiple paths to the same target are valid.
// The graph is stable per call. The service budgets two graph reads on
// average per affected node, including the root and unpublished nodes.
function impacted(root, graph) {
  const found = new Set();
  function visit(name, ancestors) {
    if (ancestors.includes(name)) return;
    const node = graph(name);
    if (node.publish) found.add(name);
    for (const edge of node.edges) {
      if (edge.mode === "live") visit(edge.target, [...ancestors, name]);
    }
  }
  visit(root, []);
  return [...found].sort();
}
