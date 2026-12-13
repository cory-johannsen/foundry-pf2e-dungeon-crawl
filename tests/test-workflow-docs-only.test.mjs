import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #2462: the `test` workflow always reports (required check), but a docs-only PR skips the suite.
const yml = readFileSync(new URL("../.github/workflows/test.yml", import.meta.url), "utf8");
const steps = yml.slice(yml.indexOf("    steps:") + "    steps:".length).split(/\n      - /).filter((b) => b.trim()).map((b) => `- ${b}`);
const named = (needle) => steps.find((s) => s.includes(needle));
const GUARD = "steps.classify.outputs.docs_only != 'true'";

describe("test workflow docs-only fast path (#2462)", () => {
  it("keeps one job named test, on the same triggers, with no path filter (a filtered workflow would leave the required check pending)", () => {
    expect(yml).toMatch(/\n  vitest:\n    name: test/);
    expect(yml.match(/\n  [a-z-]+:\n    name:/g)).toHaveLength(1);
    expect(yml).toMatch(/on:\n  pull_request:\n  push:\n    branches: \[main\]\n  schedule:/);
    expect(yml).not.toMatch(/paths(-ignore)?:/);
  });
  it("classifies the PR's changed paths with the shared tool, only on pull_request, before setup-node", () => {
    const step = named("id: classify");
    expect(step).toMatch(/if: github\.event_name == 'pull_request'/);
    expect(step).toMatch(/git fetch origin main\n\s+node tools\/classify-pr-paths\.mjs/);
    expect(yml.indexOf("id: classify")).toBeLessThan(yml.indexOf("actions/setup-node"));
    expect(yml.indexOf("id: classify")).toBeGreaterThan(yml.indexOf("actions/checkout"));
  });
  it("every step that sets up, installs or tests is skipped for a docs-only PR", () => {
    for (const needle of ["actions/setup-node", "name: Version check (PR)", "run: npm ci", "id: pf2e-cache", "name: Fetch pf2e data", "name: Save pf2e data", "run: npm test"]) {
      expect(named(needle), needle).toContain(GUARD);
    }
  });
  it("a push to main and the nightly run are unchanged: the main version check has no docs-only guard and the classify output never exists for them", () => {
    expect(named("name: Version check (main)")).not.toContain("classify");
    expect(named("name: Version check (main)")).toMatch(/if: github\.event_name == 'push'/);
    // `!= 'true'` on an output that was never set is true: those steps run.
    expect(named("run: npm test")).not.toMatch(/event_name/);
  });
  it("the skip notice runs only for a docs-only PR", () => {
    expect(named("skipping the suite")).toContain("steps.classify.outputs.docs_only == 'true'");
  });
});
