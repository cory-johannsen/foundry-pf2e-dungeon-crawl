// #4353: the Juggernaut's Energy Projector. The texts are the real pf2e 8.7.2 pack texts (the live shape: the item's description html).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { POWER_SOURCES, readPowerSource, parsePowerSourceVariants } from "../scripts/power-source.mjs";
import { parseBreathWeaponEffect } from "../scripts/agent-candidates.mjs";
import { isBreathWeaponInScope } from "../scripts/combat-primitives.mjs";

const { packsDir } = requirePf2eDataDir();
const juggernaut = JSON.parse(readFileSync(join(packsDir, "pathfinder-npc-core/engineer/juggernaut.json"), "utf8"));
const projector = juggernaut.items.find((i) => i.name === "Energy Projector");
const HTML = projector.system.description.value;
// The live shape: a plain string on `flags.system` (pf2e aliases it to `flags.pf2e`); `item.actor` is the parent actor.
const actorWith = (powerSource, alias = "system") => ({ id: `a-${String(powerSource)}`, flags: { [alias]: { powerSource } } });
const itemOf = (actor, html = HTML) => ({ type: "action", actor, system: { category: "offensive", actions: { value: 2 }, description: { value: html } } });

describe("readPowerSource (#4353)", () => {
  it.each(POWER_SOURCES)("%s is read from flags.system", (s) => expect(readPowerSource(actorWith(s))).toBe(s));
  it("is lower-cased, and flags.pf2e (the alias) is read when flags.system has none", () => {
    expect(readPowerSource(actorWith("Fire"))).toBe("fire");
    expect(readPowerSource(actorWith("poison", "pf2e"))).toBe("poison");
  });
  it.each([undefined, null, "", "acid", 3, {}])("%j is not a power source", (v) => expect(readPowerSource(actorWith(v))).toBeNull());
  it("an actor with no flags, or none at all, is null", () => {
    expect(readPowerSource({})).toBeNull();
    expect(readPowerSource(null)).toBeNull();
  });
});

describe("parsePowerSourceVariants on the real text (#4353)", () => {
  it("reads the four bullets from their own template and check", () => {
    expect(parsePowerSourceVariants(HTML)).toEqual({
      cold: { areaType: "cone", distanceFeet: 30, save: "reflex", dc: 31 },
      electricity: { areaType: "line", distanceFeet: 60, save: "reflex", dc: 31 },
      fire: { areaType: "cone", distanceFeet: 30, save: "reflex", dc: 31 },
      poison: { areaType: "cone", distanceFeet: 30, save: "fortitude", dc: 31 },
    });
  });
  it("is null when a bullet is missing, or the text has no list", () => {
    expect(parsePowerSourceVariants(HTML.replace(/<li><strong>Fire<\/strong>.*?<\/li>/, ""))).toBeNull();
    expect(parsePowerSourceVariants("<p>no list</p>")).toBeNull();
  });
  it("is null when a bullet has no template or no check (no value is guessed)", () => {
    expect(parsePowerSourceVariants(HTML.replace(/@Template\[type:line\|distance:60\]/, "a line"))).toBeNull();
    expect(parsePowerSourceVariants(HTML.replace(/@Check\[fortitude\|basic\|dc:31[^\]]*\]/, "a save"))).toBeNull();
  });
});

describe("parseBreathWeaponEffect with the actor's power source (#4353)", () => {
  beforeEach(() => vi.restoreAllMocks());
  it.each([
    ["cold", "cone", 30, "reflex"],
    ["electricity", "line", 60, "reflex"],
    ["fire", "cone", 30, "reflex"],
    ["poison", "cone", 30, "fortitude"],
  ])("%s: literal type, %s %i ft, %s save, DC 31, recharge 1d4", (source, areaType, distanceFeet, save) => {
    expect(parseBreathWeaponEffect(HTML, { actor: actorWith(source) })).toEqual({
      damageFormula: "14d6", damageType: source, damage: [], areaType, distanceFeet, save, dc: 31, rechargeFormula: "1d4",
    });
  });
  it("the flags.pf2e alias works the same", () => {
    expect(parseBreathWeaponEffect(HTML, { actor: actorWith("poison", "pf2e") }).save).toBe("fortitude");
  });
  it.each([undefined, "", "acid"])("flag %j: not offered, and the warning is printed once per actor and text", (v) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const actor = actorWith(v);
    expect(parseBreathWeaponEffect(HTML, { actor })).toBeNull();
    expect(parseBreathWeaponEffect(HTML, { actor })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(String(warn.mock.calls[0][0])).toContain("powerSource");
  });
  it("no actor at all is not offered either", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseBreathWeaponEffect(HTML)).toBeNull();
  });
  it("the compendium shape (Power Source item rules, no flag on the actor) is not offered", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const actor = { id: "rules-only", flags: {}, items: [{ name: "Power Source", system: { rules: juggernaut.items.find((i) => i.name === "Power Source").system.rules } }] };
    expect(parseBreathWeaponEffect(HTML, { actor })).toBeNull();
  });
  it("a text with a missing bullet is not offered and the warning names it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(parseBreathWeaponEffect(HTML.replace(/<li><strong>Poison<\/strong>.*?<\/li>/, ""), { actor: actorWith("cold") })).toBeNull();
    expect(warn).toHaveBeenCalledTimes(1);
  });
  it("a literal breath text is unchanged, with or without an actor", () => {
    const literal = "<p>@Damage[10d6[fire]|options:area-damage] @Template[cone|distance:60] @Check[reflex|dc:30|basic] [[/gmr 1d4 #Recharge Breath]]</p>";
    const want = { damageFormula: "10d6", damageType: "fire", damage: [{ formula: "10d6", type: "fire" }], areaType: "cone", distanceFeet: 60, save: "reflex", dc: 30, rechargeFormula: "1d4" };
    expect(parseBreathWeaponEffect(literal)).toEqual(want);
    expect(parseBreathWeaponEffect(literal, { actor: actorWith("cold") })).toEqual(want);
  });
});

describe("isBreathWeaponInScope reads the item's own actor (#4353)", () => {
  it("is true for the Projector of a flagged Juggernaut and false without the flag", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(isBreathWeaponInScope(itemOf(actorWith("electricity")))).toBe(true);
    expect(isBreathWeaponInScope(itemOf(actorWith(undefined)))).toBe(false);
    expect(isBreathWeaponInScope(itemOf(undefined))).toBe(false);
  });
});
