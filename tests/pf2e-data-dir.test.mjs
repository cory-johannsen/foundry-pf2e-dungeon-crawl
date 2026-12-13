import { describe, it, expect } from "vitest";
import {
  EXPECTED_PF2E_VERSION,
  resolvePf2eDataDir,
  readPf2eVersion,
  checkPf2eDataDir,
  requirePf2eDataDir,
  describePf2eDataDir,
} from "../tools/lib/pf2e-data-dir.mjs";

// #1909: a fake fs is a map of path -> file content; a path is a directory
// when some key starts with it.
function fakeFs(files) {
  const keys = Object.keys(files);
  return {
    existsSync: (p) => p in files || keys.some((k) => k.startsWith(`${p}/`)),
    readFileSync: (p) => {
      if (!(p in files)) throw new Error(`ENOENT: ${p}`);
      return files[p];
    },
  };
}
const pkg = (version) => JSON.stringify({ name: "pf2e", version });
const HOME = "/home/test";
const DEFAULT_PACKS = `${HOME}/pf2e-data/packs/pf2e`;
const withVersion = (version, extra = {}) => ({
  [`${HOME}/pf2e-data/package.json`]: pkg(version),
  [`${DEFAULT_PACKS}/spells/a.json`]: "{}",
  ...extra,
});

describe("EXPECTED_PF2E_VERSION", () => {
  it("is pinned to 8.7.2", () => expect(EXPECTED_PF2E_VERSION).toBe("8.7.2"));
});

describe("resolvePf2eDataDir", () => {
  it("falls back to ~/pf2e-data/packs/pf2e", () => {
    expect(resolvePf2eDataDir({ env: {}, home: HOME })).toEqual({ packsDir: DEFAULT_PACKS, root: `${HOME}/pf2e-data` });
  });
  it("prefers PF2E_DATA_PACKS_DIR", () => {
    expect(resolvePf2eDataDir({ env: { PF2E_DATA_PACKS_DIR: "/x/data/packs/pf2e" }, home: HOME })).toEqual({
      packsDir: "/x/data/packs/pf2e",
      root: "/x/data",
    });
  });
  it("normalizes a trailing slash and a leading ~ to the same root", () => {
    const a = resolvePf2eDataDir({ env: { PF2E_DATA_PACKS_DIR: `${HOME}/pf2e-data/packs/pf2e/` }, home: HOME });
    const b = resolvePf2eDataDir({ env: { PF2E_DATA_PACKS_DIR: "~/pf2e-data/packs/pf2e" }, home: HOME });
    expect(a).toEqual({ packsDir: DEFAULT_PACKS, root: `${HOME}/pf2e-data` });
    expect(b).toEqual(a);
  });
});

describe("resolvePf2eDataDir: PF2E_SYSTEM_PACKS_DIR alias (#1922)", () => {
  it("is used when PF2E_DATA_PACKS_DIR is unset", () => {
    expect(resolvePf2eDataDir({ env: { PF2E_SYSTEM_PACKS_DIR: "/live/systems/pf2e/packs" }, home: HOME }).packsDir).toBe("/live/systems/pf2e/packs");
  });
  it("PF2E_DATA_PACKS_DIR wins over the alias, which wins over the default", () => {
    const both = { PF2E_DATA_PACKS_DIR: "/a/packs/pf2e", PF2E_SYSTEM_PACKS_DIR: "/b/packs" };
    expect(resolvePf2eDataDir({ env: both, home: HOME }).packsDir).toBe("/a/packs/pf2e");
    expect(resolvePf2eDataDir({ env: { PF2E_SYSTEM_PACKS_DIR: "" }, home: HOME }).packsDir).toBe(DEFAULT_PACKS);
  });
  it("a live install (system.json beside packs, no package.json) is version-checked", () => {
    const live = { "/srv/sys/pf2e/system.json": pkg("8.7.2"), "/srv/sys/pf2e/packs/feats/CURRENT": "x" };
    const env = { PF2E_SYSTEM_PACKS_DIR: "/srv/sys/pf2e/packs" };
    expect(checkPf2eDataDir({ env, home: HOME, fs: fakeFs(live) })).toMatchObject({ ok: true, version: "8.7.2", packsDir: "/srv/sys/pf2e/packs" });
    const stale = checkPf2eDataDir({ env, home: HOME, fs: fakeFs({ ...live, "/srv/sys/pf2e/system.json": pkg("7.11.3") }) });
    expect(stale.ok).toBe(false);
    expect(stale.reason).toContain("/srv/sys/pf2e/packs is pf2e 7.11.3, expected 8.7.2");
  });
});

describe("readPf2eVersion", () => {
  it("reads package.json", () => {
    const fs = fakeFs(withVersion("8.7.2"));
    expect(readPf2eVersion({ root: `${HOME}/pf2e-data`, fs })).toMatchObject({ version: "8.7.2", source: `${HOME}/pf2e-data/package.json` });
  });
  it("throws naming package.json when it is missing", () => {
    const fs = fakeFs({ [`${DEFAULT_PACKS}/x.json`]: "{}" });
    expect(() => readPf2eVersion({ root: `${HOME}/pf2e-data`, fs })).toThrow(`${HOME}/pf2e-data/package.json`);
  });
  it("throws naming package.json when it is unparseable", () => {
    const fs = fakeFs({ [`${HOME}/pf2e-data/package.json`]: "{nope" });
    expect(() => readPf2eVersion({ root: `${HOME}/pf2e-data`, fs })).toThrow(/package\.json.*(parse|JSON)/s);
  });
  it("throws naming both files when system.json disagrees", () => {
    const fs = fakeFs(withVersion("8.7.2", { [`${HOME}/pf2e-data/system.json`]: pkg("8.7.1") }));
    expect(() => readPf2eVersion({ root: `${HOME}/pf2e-data`, fs })).toThrow(/package\.json.*8\.7\.2.*system\.json.*8\.7\.1/s);
  });
  it("accepts a system.pf2e.json that agrees", () => {
    const fs = fakeFs(withVersion("8.7.2", { [`${HOME}/pf2e-data/system.pf2e.json`]: pkg("8.7.2") }));
    expect(readPf2eVersion({ root: `${HOME}/pf2e-data`, fs }).version).toBe("8.7.2");
  });
});

describe("checkPf2eDataDir", () => {
  it("passes at the expected version", () => {
    const r = checkPf2eDataDir({ env: {}, home: HOME, fs: fakeFs(withVersion("8.7.2")) });
    expect(r).toMatchObject({ ok: true, packsDir: DEFAULT_PACKS, version: "8.7.2", expected: "8.7.2" });
  });
  it("reports a missing directory as missing, not an error", () => {
    const r = checkPf2eDataDir({ env: {}, home: HOME, fs: fakeFs({}) });
    expect(r).toMatchObject({ ok: false, missing: true, packsDir: DEFAULT_PACKS });
    expect(r.reason).toContain("PF2E_DATA_PACKS_DIR");
  });
  it("fails on a stale version with the exact message", () => {
    const r = checkPf2eDataDir({ env: {}, home: HOME, fs: fakeFs(withVersion("7.11.3")) });
    expect(r.ok).toBe(false);
    expect(r.missing).toBeFalsy();
    expect(r.version).toBe("7.11.3");
    expect(r.reason).toContain(`${DEFAULT_PACKS} is pf2e 7.11.3, expected 8.7.2`);
  });
  it("fails (not skips) when package.json is missing from a present directory", () => {
    const r = checkPf2eDataDir({ env: {}, home: HOME, fs: fakeFs({ [`${DEFAULT_PACKS}/a.json`]: "{}" }) });
    expect(r.ok).toBe(false);
    expect(r.missing).toBeFalsy();
    expect(r.reason).toContain("package.json");
  });
  it("PF2E_DATA_ALLOW_VERSION equal to the found version passes with a note", () => {
    const r = checkPf2eDataDir({ env: { PF2E_DATA_ALLOW_VERSION: "7.11.3" }, home: HOME, fs: fakeFs(withVersion("7.11.3")) });
    expect(r.ok).toBe(true);
    expect(r.note).toContain("PF2E_DATA_ALLOW_VERSION");
    expect(describePf2eDataDir(r)).toContain("7.11.3");
    expect(describePf2eDataDir(r)).toContain("PF2E_DATA_ALLOW_VERSION");
  });
  it("PF2E_DATA_ALLOW_VERSION for a different version still fails", () => {
    const r = checkPf2eDataDir({ env: { PF2E_DATA_ALLOW_VERSION: "7.11.3" }, home: HOME, fs: fakeFs(withVersion("7.9.0")) });
    expect(r.ok).toBe(false);
  });
  it("never throws on an unreadable package.json", () => {
    expect(() => checkPf2eDataDir({ env: {}, home: HOME, fs: fakeFs({ [`${HOME}/pf2e-data/package.json`]: "{", [`${DEFAULT_PACKS}/a.json`]: "{}" }) })).not.toThrow();
  });
  it("fails when system.json disagrees with package.json", () => {
    const r = checkPf2eDataDir({ env: {}, home: HOME, fs: fakeFs(withVersion("8.7.2", { [`${HOME}/pf2e-data/system.json`]: pkg("8.7.1") })) });
    expect(r.ok).toBe(false);
    expect(r.reason).toMatch(/package\.json.*system\.json/s);
  });
});

describe("requirePf2eDataDir / describePf2eDataDir", () => {
  it("returns the result when ok and describes it in one line", () => {
    const r = requirePf2eDataDir({ env: {}, home: HOME, fs: fakeFs(withVersion("8.7.2")) });
    expect(describePf2eDataDir(r)).toBe(`pf2e data 8.7.2 at ${DEFAULT_PACKS}`);
  });
  it("throws the failure message on a wrong version", () => {
    expect(() => requirePf2eDataDir({ env: {}, home: HOME, fs: fakeFs(withVersion("7.11.3")) })).toThrow(`${DEFAULT_PACKS} is pf2e 7.11.3, expected 8.7.2`);
  });
  it("throws on a missing directory", () => {
    expect(() => requirePf2eDataDir({ env: {}, home: HOME, fs: fakeFs({}) })).toThrow("PF2E_DATA_PACKS_DIR");
  });
});
