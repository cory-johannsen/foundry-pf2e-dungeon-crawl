import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { listModuleFiles } from "../tools/package-module.mjs";

const ROOT = new URL("..", import.meta.url).pathname;
const code = listModuleFiles("code", ROOT);
const art = listModuleFiles("art", ROOT);
const starts = (list, p) => list.filter((f) => f === p || f.startsWith(p));

describe("listModuleFiles(code)", () => {
  it("contains the runtime files", () => {
    expect(code).toContain("module.json");
    expect(code).toContain("scripts/module.mjs");
    expect(code).toContain("data/creature-art.json");
    expect(code).toContain("lang/en.json");
  });
  it("excludes tests, docs, tools, modules, dev dirs and creature art", () => {
    for (const p of ["tests/", "docs/", "tools/", "modules/", ".claude", "node_modules", ".github", ".superpowers", "assets/creature-art", "packs/generated-creature-art"]) {
      expect(starts(code, p), p).toEqual([]);
    }
    for (const f of ["package.json", "package-lock.json", "CLAUDE.md", ".env", ".env.example"]) {
      expect(code).not.toContain(f);
    }
  });
});

describe("listModuleFiles(art)", () => {
  it("re-roots the art module so module.json is at the zip root", () => {
    expect(art).toContain("module.json");
    expect(art.some((f) => f.startsWith("assets/creature-art/"))).toBe(true);
    expect(art.some((f) => /^packs\/generated-creature-art\/[^/]+\/CURRENT$/.test(f))).toBe(true);
  });
  it("has no code, no repo-relative prefix and no pack sources", () => {
    expect(starts(art, "scripts/")).toEqual([]);
    expect(starts(art, "modules/")).toEqual([]);
    expect(starts(art, "data/")).toEqual([]);
    expect(art.filter((f) => f.includes("/_source/"))).toEqual([]);
  });
});

describe("release workflow (#1992)", () => {
  const wf = readFileSync(join(ROOT, ".github/workflows/release.yml"), "utf8");
  const jobBlock = (name) => {
    const m = wf.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][a-z-]*:\\n|(?![\\s\\S]))`, "m"));
    return m ? m[1] : "";
  };
  const artJob = jobBlock("art");
  const codeJob = jobBlock("code");

  it("runs on push to main with contents: write", () => {
    expect(wf).toMatch(/on:\s*\n\s+push:\s*\n\s+branches:\s*\[main\]/);
    expect(wf).toMatch(/permissions:\s*\n\s+contents: write/);
  });
  it("never cancels an in-progress release", () => {
    expect(wf).not.toMatch(/cancel-in-progress:\s*true/);
    // #1992: --generate-notes with no earlier v* tag summarizes the whole history and exceeds GitHub's 125000-character release-body limit.
    expect(wf).not.toContain("--generate-notes");
  });
  it("uses both tag forms", () => {
    expect(artJob).toContain("art-v");
    expect(codeJob).toMatch(/[^-]v\$\{?[A-Za-z_]*VERSION/);
  });
  it("releases art first: code needs art, art needs only the version job (#2386), no always()/continue-on-error", () => {
    expect(artJob).toMatch(/^    needs: assign-version\s*$/m);
    expect(codeJob).toMatch(/^    needs: \[assign-version, art\]\s*$/m);
    for (const job of [artJob, codeJob]) {
      expect(job).not.toMatch(/always\(\)/);
      expect(job).not.toMatch(/continue-on-error/);
      // #2386: the only condition is "a push" (a workflow_dispatch run is the dry-run and releases nothing)
      expect(job.match(/^    if:.*$/gm)).toEqual(["    if: github.event_name == 'push'"]);
    }
  });
  it("each job skips when its own tag already exists (gh release view)", () => {
    expect(artJob).toContain("gh release view");
    expect(codeJob).toContain("gh release view");
    expect(artJob).toMatch(/steps\.check\.outputs\.exists != 'true'/);
    expect(codeJob).toMatch(/steps\.check\.outputs\.exists != 'true'/);
  });
  it("the code release first verifies the art release it requires exists", () => {
    expect(codeJob).toMatch(/gh release view "art-v\$\{?ART_VERSION/);
  });
  it("packages through the shared script and never uses releases/latest", () => {
    expect(artJob).toContain("node tools/package-module.mjs art");
    expect(codeJob).toContain("node tools/package-module.mjs code");
    // #3149: the dry-run job READS the latest-release pointer through the API; nothing in the workflow may download from it.
    expect(wf).not.toContain("releases/latest/download");
    expect(wf).not.toMatch(/releases\/download\/latest/);
    expect(wf).toContain("module.zip");
  });
});
