// #4343: Self-Destruct never armed live: the cancel clause in pf2e 8.7.2's text is `[[/act disable-device dc=N]]`, not the @Check form.
// Texts are read from the pinned pf2e data checkout (the live shape: the item's description html).
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { parseDelayedBlast, resolveBlastDamageType } from "../scripts/npc-reactions-death.mjs";

const { packsDir } = requirePf2eDataDir();
function* jsonFiles(dir) {
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) yield* jsonFiles(p);
    else if (e.name.endsWith(".json")) yield p;
  }
}
const read = (rel) => JSON.parse(readFileSync(join(packsDir, rel), "utf8"));
const selfDestructOf = (rel) => read(rel).items.find((i) => i.name === "Self-Destruct");

const SPY = "pathfinder-monster-core-2/clockwork-spy.json";
const DRAGON = "pathfinder-monster-core-2/clockwork-dragon.json";
const JUGGERNAUT = "pathfinder-npc-core/engineer/juggernaut.json"; // #4348: power-source damage type, type:emanation
const SERPENT_SPY = "rusthenge-bestiary/clockwork-serpent-spy.json"; // the @Check form, from a real pack text

describe("parseDelayedBlast on the real pf2e 8.7.2 texts (#4343)", () => {
  it.each([
    ["Clockwork Spy", SPY, { damageFormula: "1d10", damageType: "piercing", distanceFeet: 5, save: "reflex", dc: 16, cancel: { statistic: "thievery", dc: 16 } }],
    ["Clockwork Dragon", DRAGON, { damageFormula: "12d10", damageType: "piercing", distanceFeet: 40, save: "reflex", dc: 37, cancel: { statistic: "thievery", dc: 37 } }],
    ["Clockwork Serpent Spy (the @Check form)", SERPENT_SPY, null],
  ])("%s parses with its own cancel DC and Thievery", (_n, rel, expected) => {
    const item = selfDestructOf(rel);
    const got = parseDelayedBlast({ name: item.name, system: item.system });
    expect(got).not.toBeNull();
    if (expected) expect(got).toEqual(expected);
    expect(got.cancel.statistic).toBe("thievery");
    const dc = Number(/(?:dc[=:])(\d+)/.exec(/(?:\[\[\/act disable-device[^\]]*\]\]|@Check\[thievery[^\]]*\])/.exec(item.system.description.value)[0])[1]);
    expect(got.cancel.dc).toBe(dc);
  });

  it("every pack REACTION named Self-Destruct whose text names a Disable a Device clause parses", () => {
    const failed = [];
    let checked = 0;
    for (const file of jsonFiles(packsDir)) {
      const text = readFileSync(file, "utf8");
      if (!text.includes("Self-Destruct")) continue;
      let actor;
      try { actor = JSON.parse(text); } catch { continue; }
      for (const it of Array.isArray(actor?.items) ? actor.items : []) {
        if (it.name !== "Self-Destruct" || it.system?.actionType?.value !== "reaction") continue;
        if (!/disable-(?:a-)?device/.test(it.system.description?.value ?? "")) continue;
        checked += 1;
        if (!parseDelayedBlast({ name: it.name, system: it.system })) failed.push(`${actor.name}`);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(4);
    // #4348: the Juggernaut (power-source damage type, `type:emanation`) parses too, so no pack Self-Destruct is an exception any more.
    expect(failed).toEqual([]);
  });

  it("the /act form takes its DC from dc=N, also when other options precede it, and a bare /act without a DC does not parse", () => {
    const base = (cancel) => ({ name: "Self-Destruct", system: { description: { value: `<p>@Damage[2d6[fire]|options:area-damage] damage in a @Template[emanation|distance:10] (@Check[reflex|dc:20|basic|options:area-effect] save).</p><p>${cancel}</p>` } } });
    expect(parseDelayedBlast(base("[[/act disable-device dc=25]]")).cancel).toEqual({ statistic: "thievery", dc: 25 });
    expect(parseDelayedBlast(base("[[/act disable-device skill=thievery dc=25]]")).cancel.dc).toBe(25);
    expect(parseDelayedBlast(base("[[/act disable-device]]"))).toBeNull();
    expect(parseDelayedBlast(base("[[/act feint dc=25]]"))).toBeNull();
    expect(parseDelayedBlast(base("@Check[thievery|dc:25|traits:action:disable-a-device]")).cancel).toEqual({ statistic: "thievery", dc: 25 });
  });
});

// #4348: the Juggernaut's text reads its damage type from the actor's power source.
const synth = (damage, template) => ({ name: "Self-Destruct", system: { description: { value: `<p>${damage} damage in a ${template} (@Check[reflex|dc:20|basic|options:area-effect] save).</p><p>[[/act disable-device dc=20]]</p>` } } });
describe("the Juggernaut's Self-Destruct text (#4348)", () => {
  it("the real pack text parses to the power-source placeholder with its own template, save and cancel", () => {
    const item = selfDestructOf(JUGGERNAUT);
    expect(parseDelayedBlast({ name: item.name, system: item.system })).toEqual({
      damageFormula: "10d6", damageType: null, damageTypeFrom: "powerSource", distanceFeet: 30, save: "reflex", dc: 33, cancel: { statistic: "thievery", dc: 33 },
    });
  });
  it("type:emanation parses with a literal type (no damageTypeFrom key), the old template shape still parses, and the placeholder without a template does not", () => {
    const lit = parseDelayedBlast(synth("@Damage[2d6[fire]|options:area-damage]", "@Template[type:emanation|distance:15]"));
    expect(lit).toEqual({ damageFormula: "2d6", damageType: "fire", distanceFeet: 15, save: "reflex", dc: 20, cancel: { statistic: "thievery", dc: 20 } });
    expect("damageTypeFrom" in lit).toBe(false);
    expect(parseDelayedBlast(synth("@Damage[2d6[fire]|options:area-damage]", "@Template[emanation|distance:15]")).distanceFeet).toBe(15);
    expect(parseDelayedBlast(synth("@Damage[2d6[@actor.flags.system.powerSource]|options:area-damage]", "a burst"))).toBeNull();
  });
});

describe("resolveBlastDamageType (#4348)", () => {
  const params = { damageFormula: "10d6", damageType: null, damageTypeFrom: "powerSource", distanceFeet: 30, save: "reflex", dc: 33, cancel: { statistic: "thievery", dc: 33 } };
  const actor = (powerSource) => ({ flags: { system: { powerSource } } });
  it.each(["cold", "electricity", "fire", "poison", "Fire", "COLD"])("%s resolves to a literal type and drops damageTypeFrom", (v) => {
    const got = resolveBlastDamageType(params, actor(v));
    expect(got).toEqual({ ...params, damageType: v.toLowerCase(), damageTypeFrom: undefined });
    expect("damageTypeFrom" in got).toBe(false);
    expect(params.damageTypeFrom).toBe("powerSource"); // the input is not mutated
  });
  it("reads the pf2e alias when only flags.pf2e is present", () => {
    expect(resolveBlastDamageType(params, { flags: { pf2e: { powerSource: "poison" } } }).damageType).toBe("poison");
  });
  it.each([undefined, "", "acid", 7, null, {}, ["fire"]])("an unusable flag value %j does not arm", (v) => {
    expect(resolveBlastDamageType(params, actor(v))).toBeNull();
  });
  it("no flags at all, or no actor, does not arm", () => {
    expect(resolveBlastDamageType(params, {})).toBeNull();
    expect(resolveBlastDamageType(params, null)).toBeNull();
  });
  it("params without damageTypeFrom come back as the same object, whatever the actor", () => {
    const lit = { damageFormula: "1d10", damageType: "piercing", distanceFeet: 5, save: "reflex", dc: 16, cancel: { statistic: "thievery", dc: 16 } };
    expect(resolveBlastDamageType(lit, actor("fire"))).toBe(lit);
    expect(resolveBlastDamageType(lit, null)).toBe(lit);
  });
});
