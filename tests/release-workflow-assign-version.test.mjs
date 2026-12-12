import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #2386: the release workflow's first job and the rewired release jobs, read as text (as test-workflow-version-check does).
const yml = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
const job = (name) => {
  const start = yml.indexOf(`\n  ${name}:\n`);
  if (start < 0) throw new Error(`no job ${name}`);
  const rest = yml.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};
const on = yml.slice(yml.indexOf("\non:"), yml.indexOf("\npermissions:"));

describe("release workflow (#2386)", () => {
  it("assign-version is the first job; art needs it and code still needs art", () => {
    const names = [...yml.matchAll(/^  ([a-z-]+):$/gm)].map((m) => m[1]).filter((n) => ["assign-version", "art", "code"].includes(n));
    expect(names).toEqual(["assign-version", "art", "code"]);
    expect(job("art")).toMatch(/needs: assign-version/);
    expect(job("code")).toMatch(/needs: \[assign-version, art\]/);
  });
  it("assign-version checks out main with RELEASE_TOKEN", () => {
    const j = job("assign-version");
    expect(j).toMatch(/ref: main/);
    expect(j).toMatch(/token: \$\{\{ secrets\.RELEASE_TOKEN \|\| github\.token \}\}/);
    expect(j).toMatch(/fetch-depth: 0/);
  });
  it("the secret appears only inside assign-version", () => {
    expect(job("art")).not.toContain("RELEASE_TOKEN");
    expect(job("code")).not.toContain("RELEASE_TOKEN");
    expect(yml.split("RELEASE_TOKEN").length - 1).toBeGreaterThan(0);
    const outside = yml.replace(job("assign-version"), "");
    expect(outside.replace(/^#.*$/gm, "")).not.toContain("secrets.RELEASE_TOKEN");
  });
  it("both release jobs check out and target the version job's head, never $GITHUB_SHA", () => {
    for (const name of ["art", "code"]) {
      const j = job(name);
      expect(j).toContain("ref: ${{ needs.assign-version.outputs.head }}");
      expect(j).toContain('--target "$HEAD_SHA"');
      expect(j).not.toContain("GITHUB_SHA");
    }
  });
  it("workflow_dispatch is the dry-run; pull_request is never a trigger", () => {
    expect(on).toContain("workflow_dispatch:");
    expect(on).not.toContain("pull_request");
    expect(job("assign-version")).toMatch(/release-dry-run\//);
    expect(job("art")).toMatch(/if: github\.event_name == 'push'/);
    expect(job("code")).toMatch(/if: github\.event_name == 'push'/);
  });
  it("concurrency still never cancels a release in flight", () => {
    expect(yml).toMatch(/concurrency:\s+group: release\s+cancel-in-progress: false/);
  });
  it("an absent secret is a notice and a skip, a present one runs the CLI", () => {
    const j = job("assign-version");
    expect(j).toContain("::notice::RELEASE_TOKEN is not set");
    expect(j).toMatch(/steps\.token\.outputs\.present == 'true' && github\.event_name == 'push'/);
    expect(j).toContain("node tools/assign-version.mjs");
  });
  it("the head output is read after the push", () => {
    const j = job("assign-version");
    expect(j.indexOf("git rev-parse HEAD")).toBeGreaterThan(j.indexOf("node tools/assign-version.mjs"));
    expect(j).toMatch(/outputs:\s+head: \$\{\{ steps\.head\.outputs\.head \}\}/);
  });
});
