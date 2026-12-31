import { createHash, randomUUID } from "node:crypto";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

export function requireThat(condition, message) {
  if (!condition) throw new Error(message);
}

export const hasText = (value) => typeof value === "string" && value.trim().length > 0;
export const read = (file) => readFileSync(file, "utf8");
export const json = (file) => JSON.parse(read(file));
export const digest = (data) => createHash("sha256").update(JSON.stringify(data)).digest("hex");

export function write(file, text, replace = false) {
  const path = replace ? `${file}.${randomUUID()}.tmp` : file;
  writeFileSync(path, text, { mode: 0o600, flag: "wx" });
  if (replace) renameSync(path, file);
}

export function save(file, value, replace = false) {
  write(file, JSON.stringify(value, null, 2) + "\n", replace);
}

export function unique(values, name) {
  requireThat(new Set(values).size === values.length, `Duplicate ${name}`);
}
