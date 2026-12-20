import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #2806: the generated-docs workflow, read as text (as release-workflow-assign-version.test.mjs does).
const yml = readFileSync(new URL("../.github/workflows/generated-docs.yml", import.meta.url), "utf8");
const on = yml.slice(yml.indexOf("\non:"), yml.indexOf("\npermissions:"));

describe("generated-docs workflow (#2806)", () => {
  it("runs on a push to main and on dispatch only, never on a pull request", () => {
    expect(on).toMatch(/push:\s*\n\s*branches: \[main\]/);
    expect(on).toMatch(/workflow_dispatch:/);
    expect(yml).not.toMatch(/pull_request/);
    expect(yml).not.toMatch(/schedule:/);
  });
  it("has write permission, a non-cancelling concurrency group and a main checkout with the token", () => {
    expect(yml).toMatch(/permissions:\s*\n\s*contents: write/);
    expect(yml).toMatch(/group: generated-docs\s*\n\s*cancel-in-progress: false/);
    expect(yml).toMatch(/ref: main/);
    expect(yml).toMatch(/fetch-depth: 0/);
    expect(yml).toMatch(/token: \$\{\{ secrets\.RELEASE_TOKEN \|\| github\.token \}\}/);
  });
  it("skips with a notice while the token is absent, and the run step needs it", () => {
    expect(yml).toMatch(/::notice::RELEASE_TOKEN is not set/);
    expect(yml).toMatch(/if: steps\.token\.outputs\.present == 'true' && github\.event_name == 'push'\s*\n\s*run: node tools\/regenerate-docs\.mjs\s*\n/);
  });
  it("the secret is used only to check out and to probe for presence, never echoed", () => {
    const allowed = [/token: \$\{\{ secrets\.RELEASE_TOKEN \|\| github\.token \}\}/, /^\s*RELEASE_TOKEN: \$\{\{ secrets\.RELEASE_TOKEN \}\}$/, /if \[ -z "\$RELEASE_TOKEN" \]/, /::notice::RELEASE_TOKEN is not set/, /^name: |^# /, /Is RELEASE_TOKEN configured\?/];
    for (const line of yml.split("\n").filter((l) => l.includes("RELEASE_TOKEN"))) expect(allowed.some((re) => re.test(line)), line).toBe(true);
    expect(yml).not.toMatch(/echo[^\n]*\$\{?RELEASE_TOKEN/);
    expect(yml).not.toMatch(/echo[^\n]*secrets\.RELEASE_TOKEN/);
  });
  it("needs no npm ci and no cached setup-node", () => {
    expect(yml).not.toMatch(/npm ci/);
    expect(yml).not.toMatch(/cache:/);
  });
  it("the dry run pushes to a throwaway branch and deletes it", () => {
    expect(yml).toMatch(/--branch "\$BRANCH"/);
    expect(yml).toMatch(/git push origin --delete "\$BRANCH"/);
  });
});
