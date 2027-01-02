// openPress(io) returns a function that prints one batch of artwork IDs in order.
// io.read(id) returns { ink, layers } for an artwork. Include its non-null ink and
// the inks from all its layers, once each in ascending string order. The artwork
// graph is acyclic and stable for one batch. The next batch may use new artwork.
// io.prepare(inks) makes an opaque plate. io.print(plate) prints one copy.
// A plate belongs to this batch and may be printed multiple times. Its owner
// must call io.release(plate) once when finished with it.
function openPress(io) {
  const visited = new Set();
  return function batch(ids) {
    for (const id of ids) {
      const inks = new Set();
      function visit(key) {
        if (visited.has(key)) return;
        visited.add(key);
        const art = io.read(key);
        if (art.ink !== null) inks.add(art.ink);
        for (const child of art.layers) visit(child);
      }
      visit(id);
      const plate = io.prepare([...inks].sort());
      io.print(plate);
      io.release(plate);
    }
  };
}
