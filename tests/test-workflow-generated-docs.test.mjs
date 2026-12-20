import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #2806: the two generated-docs steps of test.yml (the PR region check and the nightly currency check), read as text.
const yml = readFileSync(new URL("../.github/workflows/test.yml", import.meta.url), "utf8");
const step = (name) => {
  const start = yml.indexOf(`- name: ${name}\n`);
  if (start < 0) throw new Error(`no step ${name}`);
  const rest = yml.slice(start + 1);
  const next = rest.search(/\n      (- |#)/);
  return next < 0 ? rest : rest.slice(0, next);
};

describe("test.yml generated-docs steps (#2806)", () => {
  it("the region check runs on pull requests only, including docs-only ones, before the docs-only skip", () => {
    const s = step("Generated docs untouched (PR)");
    expect(s).toMatch(/if: github\.event_name == 'pull_request'\n/);
    expect(s).not.toMatch(/docs_only/);
    expect(s).toMatch(/git fetch origin main/);
    expect(s).toMatch(/node tools\/check-generated-regions\.mjs --base origin\/main/);
    expect(yml.indexOf("Generated docs untouched (PR)")).toBeLessThan(yml.indexOf("Docs-only PR, skipping the suite"));
  });
  it("the nightly step is schedule-only, runs both --check commands and precedes npm test", () => {
    const s = step("Generated docs current (nightly)");
    expect(s).toMatch(/if: github\.event_name == 'schedule'\n/);
    expect(s).toMatch(/node tools\/combat-symbol-graph\.mjs --check/);
    expect(s).toMatch(/node tools\/generate-architecture-graph\.mjs --check/);
    expect(yml.indexOf("Generated docs current (nightly)")).toBeLessThan(yml.indexOf("- run: npm test"));
  });
  it("neither step needs npm ci (Node built-ins only), so both precede it", () => {
    expect(yml.indexOf("Generated docs untouched (PR)")).toBeLessThan(yml.indexOf("- run: npm ci"));
    expect(yml.indexOf("Generated docs current (nightly)")).toBeLessThan(yml.indexOf("- run: npm ci"));
  });
});
