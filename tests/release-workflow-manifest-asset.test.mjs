import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";

// #3149: the code release carries module.json as an asset and is "latest"; the art release is not; a release status is posted;
// a dry-run job proves it with a draft. Read as text, like release-workflow-assign-version.test.mjs.
const yml = readFileSync(new URL("../.github/workflows/release.yml", import.meta.url), "utf8");
const job = (name) => {
  const start = yml.indexOf(`\n  ${name}:\n`);
  if (start < 0) throw new Error(`no job ${name}`);
  const rest = yml.slice(start + 1);
  const next = rest.slice(1).search(/\n  [a-z-]+:\n/);
  return next < 0 ? rest : rest.slice(0, next + 1);
};

describe("code release (#3149)", () => {
  const code = job("code");
  it("uploads module.zip and module.json and is the latest release", () => {
    const create = code.slice(code.indexOf("gh release create"));
    expect(create).toContain('"$RUNNER_TEMP/module.zip#module.zip"');
    expect(create).toContain('"module.json#module.json"');
    expect(create).toMatch(/--latest(?!=)/);
    expect(create).not.toContain("--latest=false");
  });
  it("has its own permissions with contents and statuses write", () => {
    expect(code).toMatch(/permissions:\s*\n\s*contents: write\s*\n\s*statuses: write/);
  });
  it("posts the release status: success always at the end, failure on error, both on HEAD_SHA", () => {
    expect(code).toMatch(/statuses\/\$HEAD_SHA" -f state=success -f context=release/);
    expect(code).toMatch(/if: failure\(\)[\s\S]*statuses\/\$HEAD_SHA" -f state=failure -f context=release/);
    const success = code.slice(code.indexOf("state=success") - 400, code.indexOf("state=success"));
    expect(success).not.toContain("steps.check.outputs.exists");
    expect(success).toMatch(/if: success\(\)/);
  });
});

describe("art release (#3149)", () => {
  const art = job("art");
  it("is never latest and carries no module.json asset", () => {
    expect(art).toContain("--latest=false");
    expect(art).not.toContain("module.json#module.json");
  });
});

describe("workflow shape (#3149)", () => {
  it("job order and needs are unchanged, and RELEASE_TOKEN stays in assign-version only", () => {
    const names = [...yml.matchAll(/^  ([a-z-]+):$/gm)].map((m) => m[1]).filter((n) => ["assign-version", "art", "code"].includes(n));
    expect(names).toEqual(["assign-version", "art", "code"]);
    expect(job("art")).toMatch(/needs: assign-version/);
    expect(job("code")).toMatch(/needs: \[assign-version, art\]/);
    for (const n of ["art", "code", "manifest-dry-run"]) expect(job(n)).not.toContain("RELEASE_TOKEN");
  });
});

describe("manifest-dry-run job (#3149)", () => {
  const dry = job("manifest-dry-run");
  it("runs only on workflow_dispatch, with contents write and no dependency on assign-version", () => {
    expect(dry).toMatch(/if: github\.event_name == 'workflow_dispatch'/);
    expect(dry).toMatch(/permissions:\s*\n\s*contents: write/);
    expect(dry).not.toMatch(/needs:/);
  });
  it("creates a draft with both assets, never publishes, and never becomes latest", () => {
    expect(dry).toContain("--draft");
    expect(dry).toContain("--latest=false");
    expect(dry).toContain("module.zip#module.zip");
    expect(dry).toContain("module.json#module.json");
    expect(dry).not.toMatch(/--latest(?!=false)/);
    expect(dry).not.toContain("--draft=false");
    expect(dry).not.toMatch(/gh release edit/);
  });
  it("proves releases/latest unchanged and deletes the draft and its tag in an always step", () => {
    expect(dry).toMatch(/releases\/latest" --jq \.tag_name/);
    expect(dry).toMatch(/if: always\(\)[\s\S]*gh release delete "dry-run-\$\{\{ github\.run_id \}\}" --yes --cleanup-tag/);
  });
});
