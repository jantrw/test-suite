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
  return Object.fromEntries(
    Object.entries(probes).map(([label, [code, expected]]) => [
      label,
      [`regression((() => {${code}\nreturn create.bind(null)})())`, expected],
    ]),
  );
}
