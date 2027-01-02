import { readFileSync } from "node:fs";

export function projects(base) {
  return (file) => readFileSync(new URL(`./projects/${file}`, base), "utf8");
}

export function rubric(...criteria) {
  return Object.fromEntries(criteria.map((label) => [label, null]));
}

// The same submitted test runs against working, equivalent and broken APIs.
// Throwing or crashing never counts as detecting a defect.
export function mutations(source, variations) {
  const probes = { "Accepts the working implementation": [source, true] };
  for (const [label, [before, after, correct = false]] of Object.entries(variations)) {
    if (source.split(before).length !== 2 || before === after) {
      throw new Error(`Ambiguous mutation: ${label}`);
    }
    probes[label] = [source.replace(before, () => after), correct];
  }
  const checks = {};
  const controls = [],
    faults = [];
  for (const [label, [code, expected]] of Object.entries(probes)) {
    checks[label] = [`regression((() => {${code}\nreturn create.bind(null)})())`, expected];
    (expected ? controls : faults).push(label);
  }
  return { checks, probes: { controls, faults } };
}
