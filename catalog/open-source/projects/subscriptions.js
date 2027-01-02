// A subscription is identified by its string key. on is idempotent while
// subscribed. off reports whether it removed a subscription. Each publish
// notifies subscriptions present at its start, in registration order, if
// still active when reached. Pausing stops delivery. Resuming permits future
// broadcasts. Callbacks may change subscriptions or pause the broadcaster.

function patchA() {
  const keys = new Set();
  let paused = false;
  return {
    on(key) { keys.add(key); },
    off(key) { return keys.delete(key); },
    pause(value) { paused = value; },
    publish(send) {
      for (const key of [...keys]) {
        if (paused) break;
        if (keys.has(key)) send(key);
      }
    }
  };
}
function testA(make) {
  const bus = make(), log = [];
  bus.on("a"); bus.on("b");
  bus.publish(key => { log.push(key); bus.pause(true); });
  return log.join() === "a";
}

function patchB() {
  const records = new Map();
  let paused = false;
  return {
    on(key) { records.set(key, {}); },
    off(key) { return records.delete(key); },
    pause(value) { paused = value; },
    publish(send) {
      if (paused) return;
      for (const [key, record] of [...records]) {
        if (records.get(key) === record) send(key);
      }
    }
  };
}
function testB(make) {
  const bus = make(), log = [];
  bus.on("x"); bus.on("y");
  bus.publish(key => {
    log.push(key);
    if (key === "x") { bus.off("y"); bus.on("y"); }
  });
  return log.join() === "x";
}
