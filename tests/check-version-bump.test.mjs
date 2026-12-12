import { describe, it, expect } from "vitest";
import { parseVersion, compareVersions, nextFreeVersion, evaluateVersion, requiredManifests } from "../tools/check-version-bump.mjs";

// #2064: the pure version-uniqueness rule.
const M = "module.json";
const ok = (extra) => evaluateVersion({ manifest: M, head: "0.131.6", base: "0.131.5", ...extra });

describe("parseVersion / compareVersions", () => {
  it("accepts x.y.z only", () => {
    expect(parseVersion("0.131.5")).toEqual([0, 131, 5]);
    for (const bad of ["1.2", "v1.2.3", "1.2.3-beta", "", null]) expect(parseVersion(bad)).toBeNull();
  });
  it("compares numerically per part", () => {
    expect(compareVersions("0.131.9", "0.131.10")).toBe(-1);
    expect(compareVersions("0.132.0", "0.131.99")).toBe(1);
    expect(compareVersions("1.0.0", "1.0.0")).toBe(0);
  });
});

describe("nextFreeVersion", () => {
  it("skips taken versions", () => expect(nextFreeVersion("0.131.220", new Set(["0.131.221"]))).toBe("0.131.222"));
});

describe("evaluateVersion", () => {
  it("passes a higher unused version", () => expect(ok()).toEqual({ ok: true }));
  it("the same as main fails naming the version, main and the next free one", () => {
    const r = ok({ head: "0.131.5" });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/0\.131\.5.*main.*0\.131\.6/);
  });
  it("lower than main fails", () => expect(ok({ head: "0.131.4" }).ok).toBe(false));
  it("main higher (a squash-merge race) fails and names a free version above main", () => {
    const r = evaluateVersion({ manifest: M, head: "0.131.6", base: "0.131.6" });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/0\.131\.7/);
  });
  it("malformed versions fail", () => {
    for (const head of ["1.2", "v1.2.3", "1.2.3-beta", ""]) expect(ok({ head }).ok).toBe(false);
  });
  it("a released tag fails naming the tag", () => {
    const r = ok({ head: "0.131.9", tags: new Map([["0.131.9", "v0.131.9"]]) });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/v0\.131\.9/);
    expect(r.reason).toMatch(/0\.131\.10/);
    expect(evaluateVersion({ manifest: "modules/art/module.json", head: "0.1.0", base: null, tags: new Map([["0.1.0", "art-v0.1.0"]]) }).reason).toMatch(/art-v0\.1\.0/);
  });
  it("a version main once had fails naming the commit", () => {
    const r = ok({ head: "0.131.8", history: new Map([["0.131.8", "abc1234"]]) });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/abc1234/);
  });
  it("no base passes when nothing clashes", () => expect(evaluateVersion({ manifest: M, head: "0.1.0", base: null })).toEqual({ ok: true }));
});

describe("requiredManifests", () => {
  it("docs-only and empty need none", () => {
    expect(requiredManifests(["docs/a.md", "README.md"])).toEqual([]);
    expect(requiredManifests([])).toEqual([]);
  });
  it("a code file needs the code manifest", () => expect(requiredManifests(["scripts/a.mjs"])).toEqual(["module.json"]));
  it("art only needs the art manifest", () => expect(requiredManifests(["modules/art/x.json"])).toEqual(["modules/art/module.json"]));
  it("a mix needs both", () => expect(requiredManifests(["scripts/a.mjs", "modules/art/x.json"])).toEqual(["module.json", "modules/art/module.json"]));
  it(".github needs the code manifest", () => expect(requiredManifests([".github/workflows/a.yml"])).toEqual(["module.json"]));
  it("docs next to art need only the art manifest", () => expect(requiredManifests(["docs/a.md", "modules/art/x.json"])).toEqual(["modules/art/module.json"]));
});
