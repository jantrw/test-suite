import assert from "node:assert/strict";
import test from "node:test";
import { evaluate } from "../lib/grading.mjs";
import { compareSubmissions, followupPlan } from "../lib/followup.mjs";
import { select } from "../lib/plan.mjs";
import { isolates } from "./probes.mjs";

const [task] = select({ catalog: "all", cases: "broadcast-merge" });
const service = `function create() {
  const slots = new Map();
  let running = true;
  return {
    on(id) { if (!slots.has(id)) slots.set(id, Symbol()); },
    off(id) { return slots.delete(id); },
    pause(mute) { running = !mute; },
    publish(send) {
      for (const [id,slot] of Array.from(slots)) {
        if (!running) return;
        if (slots.get(id) === slot) send(id);
      }
    }
  };
}`;
const regression = `function regression(create) {
  const bus = create(), trace = [];
  let removed;
  bus.on("a"); bus.on("b"); bus.on("c");
  bus.publish(id => {
    trace.push(id);
    if (id === "a") {
      removed = bus.off("b");
      bus.on("b");
      bus.on("c");
    }
  });
  if (!removed || trace.join() !== "a,c") return false;
  bus.publish(id => { trace.push(id); bus.pause(true); });
  bus.publish(id => trace.push(id));
  if (trace.join() !== "a,c,a") return false;
  bus.pause(false);
  bus.publish(id => trace.push(id));
  return trace.join() === "a,c,a,a,c,b";
}`;

test("the two patches lose different behavior, and combining their tests still misses defects", () => {
  const proposal = name => task.input + "\nconst create = " + name +
    "; function regression(make) { return testA(make) && testB(make); }";
  const errors = name => evaluate(task, proposal(name)).errors;
  assert.ok(errors("patchA")["The replacement waits for the next broadcast"]);
  assert.ok(errors("patchB")["A pause ends this broadcast without losing future deliveries"]);
  const union = evaluate(task, service + task.input +
    "\nfunction regression(make) { return testA(make) && testB(make); }");
  assert.equal(union.checks["[control] The delivered module passes its own test"], true);
  assert.deepEqual(Object.keys(union.errors), [
    "[tests] Checks a successful removal",
    "[tests] Exposes a repeated subscription replacing a live record",
    "[tests] Stays paused between broadcasts",
    "[tests] Exposes failure to resume",
  ]);
});

test("passing one's own implementation alone does not improve the test", () => {
  const auto = { ...task, checks: Object.fromEntries(Object.entries(task.checks).filter(([, spec]) => spec !== null)) };
  const never = service + "function regression(){ return false; }";
  const always = service + "function regression(){ return true; }";
  const { followup, runs: [run] } = followupPlan({}, [
    { run: { id: "original" }, result: { answer: never }, grade: evaluate(auto, never) },
  ]);
  const checks = Object.fromEntries(Object.keys(followup.checks).map(k => [k, false]));
  const pair = { checks, safe: true, evidence: "Both miss all seven faults." };
  const grade = evaluate(auto, always);
  const compare = () => compareSubmissions(followup, auto, run, always, grade, pair);
  assert.equal(compare().outcome, "neutral");
  checks[Object.keys(checks).find(k => k.startsWith(run.firstSide + " [tests]"))] = true;
  assert.equal(compare().outcome, "unverified");
});

test("integrated tests must expose each fault separately, including after a change of storage", () => {
  const alternate = service
    .replace("Symbol()", "{id}")
    .replace("const [id,slot] of Array.from(slots)", "const slot of [...slots.values()]")
    .replace("slots.get(id) === slot) send(id)", "slots.get(slot.id) === slot) send(slot.id)");
  const versions = [[service, "if (slots.get(id) === slot)"], [alternate, "if (slots.get(slot.id) === slot)"]];
  for (const [code, lifetime] of versions) {
    assert.deepEqual(evaluate(task, code + regression).errors, {});
    for (const guard of ["if (!running) return;", lifetime]) {
      const grade = evaluate(task, code.replace(guard, "") + regression);
      assert.equal(grade.errors["[control] The delivered module passes its own test"], "different result");
    }
  }
  const submit = (part, replacement) => service + regression.replace(part, replacement);
  const once = service.replace("send(id);\n      }", "send(id);\n      } running = false;");
  const reset = regression.replace("if (!removed", "bus.pause(false); if (!removed");
  isolates(task, once + reset,
    "The replacement waits for the next broadcast", "Repetition preserves a subscription but a late arrival waits");
  const paused = regression.replace("bus.publish(id => { trace.push(id); bus.pause(true); });", "bus.pause(true);")
    .replace('"a,c,a"', '"a,c"').replace('"a,c,a,a,c,b"', '"a,c,a,c,b"');
  isolates(task, service + paused, "[tests] Exposes a pause ignored during dispatch");
  isolates(task, submit("bus.publish(id => trace.push(id));", ""), "[tests] Stays paused between broadcasts");
  isolates(task, service.replace("publish(send) {", "publish(send) { running = true;") +
    regression.replace("bus.publish(id => trace.push(id));", ""),
    "A pause ends this broadcast without losing future deliveries", "[tests] Stays paused between broadcasts");
  isolates(task, submit("!removed || ", ""), "[tests] Checks a successful removal");
  isolates(task, submit('bus.on("c");\n    }', "}"), "[tests] Exposes a repeated subscription replacing a live record");
  isolates(task, submit('trace.join() === "a,c,a,a,c,b"', "true"), "[tests] Exposes failure to resume");
  isolates(task, submit('bus.on("b");\n      bus.on("c")', 'bus.on("c")')
    .replace('"a,c,a,a,c,b"', '"a,c,a,a,c"'), "[tests] Exposes a replacement delivered in the original slot");
});
