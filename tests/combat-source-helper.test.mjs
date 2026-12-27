// #2728: the helper the source-pin tests read the combat core through.  Each extraction PR of the
// series appends its module's file name to SERIES_MODULES; a pin then keeps seeing the code it pins.
import { describe, it, expect } from "vitest";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, dirname, join } from "node:path";
import { SERIES_MODULES, readCombatSource, readScriptText } from "./helpers/combat-source.mjs";

const SCRIPTS = fileURLToPath(new URL("../scripts/", import.meta.url));
const CORE = join(SCRIPTS, "dungeon-combat.mjs");
const coreText = () => readFileSync(CORE, "utf8");

describe("SERIES_MODULES manifest (#2728)", () => {
  it("is a frozen array of plain file names", () => {
    expect(Array.isArray(SERIES_MODULES)).toBe(true);
    expect(Object.isFrozen(SERIES_MODULES)).toBe(true);
    for (const name of SERIES_MODULES) {
      expect(typeof name).toBe("string");
      expect(name).toBe(basename(name));
      expect(name.endsWith(".mjs")).toBe(true);
    }
  });

  it("every entry exists directly under scripts/ and none is the core itself", () => {
    expect(SERIES_MODULES).not.toContain("dungeon-combat.mjs");
    for (const name of SERIES_MODULES) {
      expect(existsSync(join(SCRIPTS, name)), `${name} exists in scripts/`).toBe(true);
      expect(dirname(join(SCRIPTS, name)) + "/").toBe(SCRIPTS);
    }
  });

  it("has no duplicate entry", () => {
    expect(new Set(SERIES_MODULES).size).toBe(SERIES_MODULES.length);
  });
});

describe("readCombatSource (#2728)", () => {
  it("with the manifest empty (day one) is exactly the core text", () => {
    expect(readCombatSource([])).toBe(coreText());
  });

  it("with no argument reads the real manifest: the core, then each series module, newline-joined", () => {
    const expected = [coreText(), ...SERIES_MODULES.map((m) => readFileSync(join(SCRIPTS, m), "utf8"))].join("\n");
    expect(readCombatSource()).toBe(expected);
  });

  it("appends the text of an explicit module list after the core", () => {
    const mods = ["combat-leaves.mjs", "combat-leaves-2.mjs"];
    const text = readCombatSource(mods);
    const expected = [coreText(), ...mods.map((m) => readFileSync(join(SCRIPTS, m), "utf8"))].join("\n");
    expect(text).toBe(expected);
    expect(text.startsWith(coreText() + "\n")).toBe(true);
    expect(text.length).toBeGreaterThan(coreText().length);
  });

  it("refuses a manifest entry that is not a plain scripts/ file name", () => {
    expect(() => readCombatSource(["dungeon-combat.mjs"])).toThrow();
    expect(() => readCombatSource(["../module.json"])).toThrow();
    expect(() => readCombatSource(["ui/dungeon-app.mjs"])).toThrow();
  });
});

describe("readScriptText (#2728): the path-resolved read for pins that name a file", () => {
  it("returns the combined source for the core, however the path is spelled", () => {
    const want = readCombatSource();
    expect(readScriptText(new URL("../scripts/dungeon-combat.mjs", import.meta.url))).toBe(want);
    expect(readScriptText(CORE)).toBe(want);
    expect(readScriptText("scripts/dungeon-combat.mjs")).toBe(want);
    expect(readScriptText(`${process.cwd()}/scripts/dungeon-combat.mjs`)).toBe(want);
  });

  it("takes the encoding argument a migrated readFileSync call still passes (added late: the first full run showed it was read as the module list)", () => {
    expect(readScriptText(CORE, "utf8")).toBe(readCombatSource());
    expect(readScriptText(new URL("../scripts/dungeon-combat.mjs", import.meta.url), "utf8")).toBe(readCombatSource());
    expect(readScriptText(CORE, "utf8", ["combat-leaves.mjs"])).toBe(readCombatSource(["combat-leaves.mjs"]));
  });

  it("reads any other file verbatim", () => {
    const other = join(SCRIPTS, "combat-leaves.mjs");
    expect(readScriptText(other)).toBe(readFileSync(other, "utf8"));
    expect(readScriptText(new URL("../scripts/combat-leaves.mjs", import.meta.url))).toBe(readFileSync(other, "utf8"));
  });
});
