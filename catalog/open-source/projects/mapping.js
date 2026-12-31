// run(events) processes editor operations in order. Each buffer is independent.
// ["put", buffer, id, column] creates a mark or moves an existing one.
// ["drop", buffer, id] returns whether the mark existed. ["clear", buffer]
// removes all marks. ["read", buffer, id] returns a column or null.
// ["key", buffer, offset] records a horizontal motion. ["flush", buffer]
// delivers each recorded motion once to marks present continuously since that
// key, starting from their current columns. Only drop and read produce output.
function run(events) {
  const buffers = new Map(), output = [];
  for (const [op, buf, arg, column] of events) {
    if (!buffers.has(buf)) buffers.set(buf, { marks: new Map(), pending: 0 });
    const b = buffers.get(buf);
    if (op === "put") b.marks.set(arg, column);
    if (op === "drop") {
      output.push(b.marks.delete(arg));
      if (!b.marks.size) b.pending = 0;
    }
    if (op === "clear") {
      b.marks.clear();
      b.pending = 0;
    }
    if (op === "key" && b.marks.size) b.pending += arg;
    if (op === "flush") {
      for (const [id, col] of b.marks) b.marks.set(id, col + b.pending);
      b.pending = 0;
    }
    if (op === "read") output.push(b.marks.get(arg) ?? null);
  }
  return output;
}
