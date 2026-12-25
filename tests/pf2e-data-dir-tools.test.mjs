import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { pf2eDataDirOrExit } from "../tools/lib/pf2e-data-dir.mjs";

// #1909: the audit tools resolve and version-check the pf2e data directory
// through tools/lib/pf2e-data-dir.mjs and fail loudly on a mismatch.
// #1922 adds the four tools that read the pack directories themselves.
const TOOLS = ["area-heals", "check-heals", "prose-abilities", "spell-outcomes", "strike-long-tail", "transformations", "archetype-feats", "character-reactions", "creature-environments", "toggle-marked-effects", "choice-effects", "build-creature-art-pack", "gen-npc-self-slice"];
// The audit tools are tools/audit-<name>.mjs; the art-pack build is tools/build-creature-art-pack.mjs; #3225: tools/gen-npc-self-slice.mjs.
const fileOf = (n) => (n.startsWith("build-") || n.startsWith("gen-") ? n : `audit-${n}`);
const toolPath = (n) => new URL(`../tools/${fileOf(n)}.mjs`, import.meta.url).pathname;

let tmp;
const fakeData = (name, version) => {
  const root = join(tmp, name);
  mkdirSync(join(root, "packs", "pf2e"), { recursive: true });
  writeFileSync(join(root, "package.json"), JSON.stringify({ name: "pf2e", version }));
  return join(root, "packs", "pf2e");
};
// PF2E_SYSTEM_PACKS_DIR points at a path that does not exist: PF2E_DATA_PACKS_DIR must win,
// and a tool that still read the alias would stop there instead of touching a real install.
const run = (tool, packs, extraEnv = {}, args = []) =>
  spawnSync(process.execPath, [toolPath(tool), ...args], { env: { ...process.env, PF2E_DATA_PACKS_DIR: packs, PF2E_SYSTEM_PACKS_DIR: join(tmp, "no-alias"), ...extraEnv }, encoding: "utf8" });

beforeAll(() => { tmp = mkdtempSync(join(tmpdir(), "pf2e-data-dir-tools-")); });
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

describe("audit tools use the shared pf2e data directory check", () => {
  for (const tool of TOOLS) {
    it(`${fileOf(tool)}: no inline PF2E_DATA_PACKS_DIR fallback; goes through the helper`, () => {
      const src = readFileSync(toolPath(tool), "utf8");
      expect(src).not.toMatch(/process\.env\.PF2E_DATA_PACKS_DIR\s*\?\?/);
      expect(src).toContain("lib/pf2e-data-dir.mjs");
    });

    it(`${fileOf(tool)}: no live-install default and no PF2E_SYSTEM_PACKS_DIR read of its own`, () => {
      const src = readFileSync(toolPath(tool), "utf8");
      expect(src).not.toContain("/srv/foundry");
      expect(src).not.toMatch(/process\.env\.PF2E_SYSTEM_PACKS_DIR/);
    });

    it(`${fileOf(tool)}: a wrong pf2e version exits non-zero naming the directory, found and expected`, () => {
      const packs = fakeData(`wrong-${tool}`, "7.11.3");
      const r = run(tool, packs);
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain(`${packs} is pf2e 7.11.3, expected 8.7.2`);
      expect(r.stderr).not.toMatch(/\n\s+at /); // a message, not a stack trace
    });

    it(`${fileOf(tool)}: a missing directory exits non-zero with a PF2E_DATA_PACKS_DIR hint`, () => {
      const r = run(tool, join(tmp, "absent", "packs", "pf2e"));
      expect(r.status).not.toBe(0);
      expect(r.stderr).toContain("PF2E_DATA_PACKS_DIR");
      expect(r.stderr).not.toMatch(/\n\s+at /);
    });
  }

  // audit-check-heals is the one tool that writes nothing, so it can run its
  // happy path against an empty fake 8.7.2 directory.
  it("audit-check-heals at the expected version prints 'pf2e data 8.7.2 at <dir>' first", () => {
    const packs = fakeData("ok-check-heals", "8.7.2");
    const r = run("check-heals", packs);
    expect(r.status).toBe(0);
    expect(r.stderr.split("\n")[0]).toBe(`pf2e data 8.7.2 at ${packs}`);
  });
});

// audit-character-reactions --check writes nothing, so it can run against a fake 8.7.2 directory.
describe("audit-character-reactions --check at the expected version (#1922)", () => {
  it("prints 'pf2e data 8.7.2 at <dir>' first and reads the JSON-source feats pack", () => {
    const packs = fakeData("ok-char-reactions", "8.7.2");
    mkdirSync(join(packs, "feats", "class"), { recursive: true });
    writeFileSync(join(packs, "feats", "class", "x.json"), JSON.stringify({ _id: "x", name: "X", type: "feat", system: { actionType: { value: "action" } } }));
    const r = run("character-reactions", packs, {}, ["--check"]);
    expect(r.stderr.split("\n")[0]).toBe(`pf2e data 8.7.2 at ${packs}`);
    expect(r.stdout).toMatch(/^offered now=0 fixture=\d+/);
    expect(r.stderr).not.toMatch(/\n\s+at /);
  });
});

describe("audit-creature-environments with a pack the directory lacks (#1922)", () => {
  it("exits 1 naming the pack and writes nothing, not a stack trace", () => {
    const packs = fakeData("ok-env-missing-pack", "8.7.2");
    const out = join(tmp, "env-out");
    const r = run("creature-environments", packs, {}, ["--out", out]);
    expect(r.status).toBe(1);
    expect(r.stderr).toMatch(/pack \S+ not found in /);
    expect(r.stderr).toContain(packs);
    expect(r.stderr).not.toMatch(/\n\s+at /);
    expect(existsSync(out)).toBe(false);
  });
});

describe("pf2eDataDirOrExit", () => {
  const fs = (version) => ({
    existsSync: () => true,
    readFileSync: () => JSON.stringify({ version }),
  });
  it("logs the description and returns the packs dir when ok", () => {
    const logs = [];
    const dir = pf2eDataDirOrExit({ env: { PF2E_DATA_PACKS_DIR: "/d/packs/pf2e" }, home: "/h", fs: fs("8.7.2"), log: (m) => logs.push(m), exit: () => { throw new Error("exit"); } });
    expect(dir).toBe("/d/packs/pf2e");
    expect(logs).toEqual(["pf2e data 8.7.2 at /d/packs/pf2e"]);
  });
  it("logs the reason and exits 1 on a mismatch", () => {
    const logs = [];
    let code;
    pf2eDataDirOrExit({ env: { PF2E_DATA_PACKS_DIR: "/d/packs/pf2e" }, home: "/h", fs: fs("7.11.3"), log: (m) => logs.push(m), exit: (c) => { code = c; } });
    expect(code).toBe(1);
    expect(logs.join("\n")).toContain("is pf2e 7.11.3, expected 8.7.2");
  });
});

// #1922: a future file that reads the pf2e data directory must go through the
// shared helper. The scan finds every file under tools/ and tests/ that names
// the data directory or its environment variables; each must import the helper,
// or sit on this allowlist of single-file lookups that still resolve the
// directory themselves with `process.env.PF2E_DATA_PACKS_DIR ?? ~/pf2e-data/...`
// and read one file or pack slice (no version check yet; the allowlist only
// shrinks: moving a file onto the helper requires removing it here).
const REPO = new URL("..", import.meta.url).pathname;
const UNVERSIONED_SINGLE_FILE_READERS = new Set([
  "tests/bond-lifecycle-table.test.mjs",
  "tests/bond-retaliate.test.mjs",
  "tests/build-creature-art-pack.test.mjs",
  "tests/cat-fall-callers.test.mjs",
  "tests/cat-fall.test.mjs",
  "tests/dungeon-combat.catchy-slogan-wiring.test.mjs",
  "tests/dungeon-combat.claim-wealth-wiring.test.mjs",
  "tests/dungeon-combat.manipulate-flames-wiring.test.mjs",
  "tests/dungeon-combat-rocketing-strafe-pistol.test.mjs",
  "tests/dungeon-combat-skill-boost.test.mjs",
  "tests/dungeon-combat-targeted-action.test.mjs",
  "tests/dungeon-combat-troop-immunity.test.mjs",
  "tests/effect-start-stamp.test.mjs",
  "tests/feat-action-allowlist.test.mjs",
  "tests/feat-action-shapes.test.mjs",
  "tests/helpers/hazard-pack.mjs",
  "tests/kinetic-elemental-transformation.test.mjs",
  "tests/npc-ally-area-apply.test.mjs",
  "tests/npc-army-grab-table.test.mjs",
  "tests/npc-corpse-table.test.mjs",
  "tests/npc-cost-scaled-area-save.test.mjs",
  "tests/npc-glide-fall.test.mjs",
  "tests/npc-nearby-creature-table.test.mjs",
  "tests/npc-own-state-scene-heals.test.mjs",
  "tests/npc-prose-arcane-consumption.test.mjs",
  "tests/npc-prose-direct-halo-effect.test.mjs",
  "tests/npc-prose-drain-light.test.mjs",
  "tests/npc-prose-inhale-light.test.mjs",
  "tests/npc-prose-manipulate-flames.test.mjs",
  "tests/npc-rage-table.test.mjs",
  "tests/npc-self-vocabulary-pipeline.test.mjs",
  "tests/npc-skill-reactions.test.mjs",
  "tests/npc-trigger-abilities-bloodletting.test.mjs",
  "tests/strike-exposure-rider.test.mjs",
  "tests/surgical-wound.test.mjs",
  "tests/trap-mechanics-basic-save.test.mjs",
  "tests/troop-segments.test.mjs",
  "tools/lib/pf2e-pack-docs.mjs",
]);
const MENTIONS_DATA_DIR = /PF2E_DATA_PACKS_DIR|PF2E_SYSTEM_PACKS_DIR|pf2e-data/;
const HELPER = "lib/pf2e-data-dir.mjs";
function filesUnder(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules" || name === "fixtures" || name.startsWith(".")) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) filesUnder(p, out);
    else if (/\.(mjs|js)$/.test(name)) out.push(p);
  }
  return out;
}
const mentioning = [...filesUnder(join(REPO, "tools")), ...filesUnder(join(REPO, "tests"))]
  .map((f) => relative(REPO, f))
  .filter((f) => f !== "tools/lib/pf2e-data-dir.mjs" && MENTIONS_DATA_DIR.test(readFileSync(join(REPO, f), "utf8")));

describe("every pf2e data reader is version-checked or listed (#1922)", () => {
  it("each file naming the data directory imports the helper or is on the allowlist", () => {
    const unlisted = mentioning.filter((f) => !readFileSync(join(REPO, f), "utf8").includes(HELPER) && !UNVERSIONED_SINGLE_FILE_READERS.has(f));
    expect(unlisted).toEqual([]);
  });
  it("the allowlist holds no file that was migrated or deleted", () => {
    const stale = [...UNVERSIONED_SINGLE_FILE_READERS].filter((f) => !mentioning.includes(f) || readFileSync(join(REPO, f), "utf8").includes(HELPER));
    expect(stale).toEqual([]);
  });
  it("the seven files of #1922 and the scouts-charge test use the helper", () => {
    for (const f of [
      "tools/audit-archetype-feats.mjs", "tools/audit-character-reactions.mjs", "tools/audit-creature-environments.mjs",
      "tools/audit-toggle-marked-effects.mjs", "tools/build-creature-art-pack.mjs",
      "tests/feat-audit-report.test.mjs", "tests/character-reaction-coverage.test.mjs", "tests/scouts-charge-feint-text.test.mjs",
    ]) {
      expect(readFileSync(join(REPO, f), "utf8"), f).toContain(HELPER);
    }
  });
});
