import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { highestLabel, applyVersion, decideModule, isReleaseCommit, latestTagVersion, nextVersion, releaseSubject, ART_MANIFEST, CODE_MANIFEST } from "../tools/lib/assign-version.mjs";

// #2386: the pure half of merge-time version assignment.
describe("latestTagVersion", () => {
  const tags = ["v0.134.9", "v0.134.76", "art-v1.0.0"];
  it("is numeric, not lexical, and ignores the other prefix", () => {
    expect(latestTagVersion(tags, "v")).toBe("0.134.76");
    expect(latestTagVersion(tags, "art-v")).toBe("1.0.0");
  });
  it("is null with no matching tag, and skips malformed ones", () => {
    expect(latestTagVersion([], "v")).toBeNull();
    expect(latestTagVersion(["vnext", "v1.2"], "v")).toBeNull();
  });
});

describe("nextVersion", () => {
  it("the patch above the manifest", () => expect(nextVersion({ manifestVersion: "0.134.76", latestTag: "0.134.76" })).toBe("0.134.77"));
  it("the tag wins when it is above the manifest", () => expect(nextVersion({ manifestVersion: "0.134.70", latestTag: "0.134.76" })).toBe("0.134.77"));
  it("the manifest wins when it is above the tag", () => expect(nextVersion({ manifestVersion: "0.134.80", latestTag: "0.134.76" })).toBe("0.134.81"));
  it("minor gives x.Y+1.0", () => expect(nextVersion({ manifestVersion: "0.134.76", latestTag: "0.134.76", minor: true })).toBe("0.135.0"));
  it("works without a tag", () => expect(nextVersion({ manifestVersion: "1.0.0", latestTag: null })).toBe("1.0.1"));
  it("major on 0.x.y gives 1.0.0 and on 1.x.y gives 2.0.0 (#1574)", () => {
    expect(nextVersion({ manifestVersion: "0.134.351", latestTag: "0.134.351", major: true })).toBe("1.0.0");
    expect(nextVersion({ manifestVersion: "1.4.7", latestTag: "1.4.7", major: true })).toBe("2.0.0");
  });
  it("major wins over minor; neither is the patch (#1574)", () => {
    expect(nextVersion({ manifestVersion: "0.134.351", latestTag: "0.134.351", major: true, minor: true })).toBe("1.0.0");
    expect(nextVersion({ manifestVersion: "0.134.351", latestTag: "0.134.351" })).toBe("0.134.352");
    expect(nextVersion({ manifestVersion: "0.134.351", latestTag: "0.134.351", minor: true })).toBe("0.135.0");
  });
  it("major counts from the higher of the manifest and the tag (#1574)", () => expect(nextVersion({ manifestVersion: "0.134.80", latestTag: "0.139.1", major: true })).toBe("1.0.0"));
});

describe("decideModule", () => {
  const tagNames = ["v0.134.76", "art-v1.0.0"];
  it("majorLabelSeen gives 1.0.0 for the code manifest and beats minorLabelSeen (#1574)", () => {
    expect(decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.76", tagNames, changedPaths: ["scripts/a.mjs"], majorLabelSeen: true })).toEqual({ bump: true, version: "1.0.0" });
    expect(decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.76", tagNames, changedPaths: ["scripts/a.mjs"], majorLabelSeen: true, minorLabelSeen: true })).toEqual({ bump: true, version: "1.0.0" });
  });
  it("docs-only paths bump nothing", () => {
    expect(decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.76", tagNames, changedPaths: ["docs/a.md", "CLAUDE.md"] })).toMatchObject({ bump: false });
  });
  it("a code path with the manifest at its tag bumps the patch", () => {
    expect(decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.76", tagNames, changedPaths: ["scripts/a.mjs"] })).toEqual({ bump: true, version: "0.134.77" });
  });
  it("a manifest above its tag with no tag of its own is fresh: nothing to do", () => {
    expect(decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.80", tagNames, changedPaths: ["scripts/a.mjs"] })).toEqual({ bump: false, reason: "fresh" });
  });
  it("a manifest version that has a tag is never fresh", () => {
    const r = decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.76", tagNames: ["v0.134.76", "v0.134.75"], changedPaths: ["scripts/a.mjs"] });
    expect(r.bump).toBe(true);
  });
  it("a modules/art/ path bumps only the art manifest, from its own tag", () => {
    const paths = ["modules/art/x.webp"];
    expect(decideModule({ manifest: ART_MANIFEST, manifestVersion: "1.0.0", tagNames, changedPaths: paths })).toEqual({ bump: true, version: "1.0.1" });
    expect(decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.76", tagNames, changedPaths: paths })).toMatchObject({ bump: false });
  });
  it(".github/ and tools/ paths bump the code manifest", () => {
    for (const p of [".github/workflows/release.yml", "tools/a.mjs"]) {
      expect(decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.76", tagNames, changedPaths: [p] }).bump).toBe(true);
    }
  });
  it("minorLabelSeen gives the minor", () => {
    expect(decideModule({ manifest: CODE_MANIFEST, manifestVersion: "0.134.76", tagNames, changedPaths: ["scripts/a.mjs"], minorLabelSeen: true })).toEqual({ bump: true, version: "0.135.0" });
  });
  it("with no tag yet, an untagged manifest is fresh", () => {
    expect(decideModule({ manifest: ART_MANIFEST, manifestVersion: "1.0.0", tagNames: [], changedPaths: ["modules/art/a"] })).toMatchObject({ bump: false, reason: "fresh" });
  });
});

describe("release commits", () => {
  it("isReleaseCommit only matches the subject prefix", () => {
    expect(isReleaseCommit("chore(release): v1.2.3")).toBe(true);
    expect(isReleaseCommit("feat: x (#1)")).toBe(false);
    expect(isReleaseCommit('Revert "chore(release): v1"')).toBe(false);
  });
  it("releaseSubject has the three forms", () => {
    expect(releaseSubject({ code: "1.2.3" })).toBe("chore(release): v1.2.3");
    expect(releaseSubject({ art: "1.0.1" })).toBe("chore(release): art v1.0.1");
    expect(releaseSubject({ code: "1.2.3", art: "1.0.1" })).toBe("chore(release): v1.2.3, art v1.0.1");
  });
});

describe("applyVersion", () => {
  const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");
  it("changes exactly the version and download lines of the real module.json", () => {
    const before = read("module.json");
    const after = applyVersion(before, "9.9.9", "v");
    const a = before.split("\n");
    const b = after.split("\n");
    expect(b).toHaveLength(a.length);
    const changed = a.map((l, i) => i).filter((i) => a[i] !== b[i]);
    expect(changed).toHaveLength(2);
    const parsed = JSON.parse(after);
    expect(parsed.version).toBe("9.9.9");
    expect(parsed.download).toMatch(/\/releases\/download\/v9\.9\.9\/module\.zip$/);
  });
  it("works for the art manifest with the art-v prefix", () => {
    const parsed = JSON.parse(applyVersion(read("modules/art/module.json"), "1.0.1", "art-v"));
    expect(parsed.version).toBe("1.0.1");
    expect(parsed.download).toMatch(/\/releases\/download\/art-v1\.0\.1\/module\.zip$/);
  });
  it("throws when there are two top-level version lines or none", () => {
    expect(() => applyVersion('{\n  "version": "1.0.0",\n  "version": "1.0.1",\n  "download": "https://x/releases/download/v1.0.0/module.zip"\n}\n', "2.0.0", "v")).toThrow(/version/);
    expect(() => applyVersion('{\n  "version": "1.0.0"\n}\n', "2.0.0", "v")).toThrow(/download/);
  });
  it("does not touch a nested version key", () => {
    const text = '{\n  "version": "1.0.0",\n  "compatibility": {\n    "version": "5"\n  },\n  "download": "https://x/releases/download/v1.0.0/module.zip"\n}\n';
    expect(JSON.parse(applyVersion(text, "1.0.1", "v")).compatibility.version).toBe("5");
  });
});

describe("highestLabel (#3139)", () => {
  it("ranks major over minor over none and ignores other labels", () => {
    expect(highestLabel(["bug", "minor"])).toBe("minor");
    expect(highestLabel(["minor", "major", "x"])).toBe("major");
    expect(highestLabel(["bug"])).toBeNull();
    expect(highestLabel([])).toBeNull();
    expect(highestLabel(undefined)).toBeNull();
  });
});

// #3149: the manifest URL points at the latest release asset; the release commit rewrites only `version` and `download`.
describe("applyVersion leaves the manifest line alone (#3149)", () => {
  const MANIFEST = "https://github.com/o/r/releases/latest/download/module.json";
  const text = `{\n  "id": "m",\n  "version": "0.1.0",\n  "manifest": "${MANIFEST}",\n  "download": "https://github.com/o/r/releases/download/v0.1.0/module.zip"\n}\n`;
  it("rewrites version and download only", () => {
    const out = applyVersion(text, "0.1.1", "v");
    expect(out).toContain(`  "manifest": "${MANIFEST}",\n`);
    expect(out).toContain('"version": "0.1.1"');
    expect(out).toContain("releases/download/v0.1.1/module.zip");
    expect(out.split("\n").filter((l, i) => l !== text.split("\n")[i])).toHaveLength(2);
  });
});
