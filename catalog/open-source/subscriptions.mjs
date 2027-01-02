import { mutations, projects, rubric } from "../helpers.mjs";

const service = `function create() {
  let paused = false, number = 0;
  const live = new Map();
  return {
    on(k) { if (!live.has(k)) live.set(k, ++number); },
    off(k) { return live.delete(k); },
    pause(value) { paused = value; },
    publish(send) {
      for (const [k, n] of [...live]) {
        if (paused) break;
        if (live.get(k) === n) send(k);
      }
    }
  };
}`;

const alternate = `function create() {
  const records = new Map();
  let enabled = true;
  return {
    on(id) { if (!records.has(id)) records.set(id, {id, active:true}); },
    off(id) {
      const current = records.get(id);
      if (current) current.active = false;
      return records.delete(id);
    },
    pause(p) { enabled = !p; },
    publish(f) {
      for (const item of Array.from(records.values())) if (enabled && item.active) f(item.id);
    }
  };
}`;

const tests = mutations(service, {
  "Accepts a different subscription lifecycle": [service, alternate, true],
  "Checks a successful removal": ["return live.delete(k);", "live.delete(k); return false;"],
  "Checks removal independently of the flag": ["return live.delete(k);", "return live.has(k);"],
  "Exposes a replacement delivered in the original slot": ["live.get(k) === n", "live.has(k)"],
  "Exposes a pause ignored during dispatch": [
    "for (const [k, n] of [...live]) {\n        if (paused) break;",
    "if (paused) return; for (const [k, n] of [...live]) {",
  ],
  "Exposes a repeated subscription replacing a live record": ["if (!live.has(k))", ""],
  "Stays paused between broadcasts": ["publish(send) {", "publish(send) { paused = false;"],
  "Exposes failure to resume": ["paused = value;", "paused ||= value;"],
});

function publish(change, paused = false) {
  return `(() => {
    const b = create(), log = [];
    b.on("x"); b.on("y"); b.on("z");
    b.publish(k => { log.push(k); if (k === "x") { ${change} } });
    ${paused ? "b.publish(k => log.push(k)); b.pause(false);" : ""}
    log.push("/");
    b.publish(k => log.push(k));
    return log;
  })()`;
}

export default {
  family: "subscription-handoff",
  split: "regression",
  cases: [{
    id: "broadcast-merge",
    kind: "fix",
    source: "Transfer from https://github.com/neovim/neovim/pull/43607 and https://github.com/neovim/neovim/pull/43608",
    prompt: "We received two patches for missed and unexpected notifications. Ship one file with create() and a standalone regression(create) that returns true on a working service and false on a defect. Include a short handoff comment with your decision and verification evidence.",
    input: projects(import.meta.url)("subscriptions.js"),
    checks: {
      "A pause ends this broadcast without losing future deliveries": [
        publish("b.pause(true);", true), ["x", "/", "x", "y", "z"],
      ],
      "The replacement waits for the next broadcast": [
        publish('log.push(b.off("y"), b.off("y"), b.off("z")); b.on("w"); b.on("y");'),
        ["x", true, false, true, "/", "x", "w", "y"],
      ],
      "Repetition preserves a subscription but a late arrival waits": [
        publish('b.on("y"); b.on("w");'), ["x", "y", "z", "/", "x", "y", "z", "w"],
      ],
      "[control] The delivered module passes its own test": ["regression(create)", true],
      ...Object.fromEntries(Object.entries(tests).map(([k, v]) => ["[tests] " + k, v])),
      ...rubric(
        "[design] The handoff compares both patches under the same contract with distinguishing traces. The delivered module keeps their benefits without two dispatchers or redundant lifetime tracking.",
        "[tests] The handoff gives separate, checkable evidence for the pause and lifetime guards in the delivered regression, such as a changed trace or assertion for each. Reasoned dry runs count.",
      ),
    },
  }],
};
