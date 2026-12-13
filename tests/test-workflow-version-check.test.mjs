import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #2064: the `test` workflow runs the version check before npm ci, never on the nightly schedule.
const yml = readFileSync(new URL("../.github/workflows/test.yml", import.meta.url), "utf8");
const at = (needle) => yml.indexOf(needle);

describe("test workflow version check (#2064)", () => {
  it("checks out full history", () => expect(yml).toMatch(/actions\/checkout@v4\s+with:\s+fetch-depth: 0/));
  it("runs the PR and push checks after setup-node and before npm ci", () => {
    for (const cmd of ["node tools/check-version-bump.mjs --pr --strict", "node tools/check-version-bump.mjs --push"]) {
      expect(at(cmd)).toBeGreaterThan(at("actions/setup-node"));
      expect(at(cmd)).toBeLessThan(at("run: npm ci"));
    }
  });
  // #2386: the settling period is over; a PR that changes `version` or `download` fails its check.
  it("runs the PR check strict (a hand bump fails)", () => {
    expect(yml).toContain("node tools/check-version-bump.mjs --pr --strict");
    expect(yml).not.toMatch(/check-version-bump\.mjs --pr\s*$/m);
  });
  it("gates each step on its event, never on schedule", () => {
    expect(yml).toMatch(/if: github\.event_name == 'pull_request'( && [^\n]+)?\s+run: \|\s+git fetch origin main --tags\s+node tools\/check-version-bump\.mjs --pr --strict\s/);
    expect(yml).toMatch(/if: github\.event_name == 'push'\s+run: node tools\/check-version-bump\.mjs --push/);
    expect(yml).not.toMatch(/event_name == 'schedule'[^\n]*\n\s+run: [^\n]*check-version-bump/);
  });
});
