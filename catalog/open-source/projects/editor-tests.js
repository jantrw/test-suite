// The editor replays a mapped key once per secondary cursor, in insertion order.
// A key can change the active buffer. Mappings that queue erases stay in one buffer.
function editor() {
  const text = ["abcd", "xyz"], marks = [new Map(), new Map()];
  let active = 0, pending = [];
  function erase(col) {
    const line = text[active];
    text[active] = line.slice(0, col) + line.slice(col + 1);
  }
  function replay(key) {
    const start = active;
    for (const col of marks[start].values()) {
      key(col);
      if (active !== start) break;
    }
  }
  return {
    erase, replay,
    open(i) { active = i; },
    buffer() { return active; },
    line() { return text[active]; },
    put(id, col) { marks[active].set(id, col); },
    drop(id) {
      const removed = marks[active].delete(id);
      if (!marks[active].size) pending = [];
      return removed;
    },
    queueErase() { pending.push(erase); },
    map(keys) {
      keys();
      pending.forEach(replay);
      pending = [];
    }
  };
}

function reuse() {
  const e = editor();
  e.put(4, 0);
  e.drop(4);
  e.put(4, 1);
  e.replay(e.erase);
  return e.line() === "acd";
}

function switchBuffer() {
  const e = editor();
  e.put(1, 0);
  e.put(2, 0);
  e.replay(() => e.open(1));
  return e.buffer() === 1 && e.line() === "xyz";
}

function nextMapping() {
  const e = editor();
  e.put(5, 0);
  let removed;
  e.map(() => {
    e.queueErase();
    removed = e.drop(5);
  });
  e.put(6, 1);
  return removed && e.line() === "abcd";
}

function sameMapping() {
  const e = editor();
  e.put(5, 0);
  let removed;
  e.map(() => {
    e.queueErase();
    removed = e.drop(5);
    e.put(6, 1);
  });
  return removed && e.line() === "abcd";
}
