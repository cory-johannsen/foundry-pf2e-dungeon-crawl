// #4005: the one rule for the `area-effect` roll option on a module-rolled save. pf2e adds it to a save against an item with an area
// (pf2e.mjs getRollOptions: `area && r.push("area-effect")`) and an inline @Check carries `options:area-effect`; the module's own roll
// used to add it only for a Reflex save with `area`, so a Fortitude / Will area save (Yig's Erosion Aura) never got it.
// Items are the real pf2e 8.7.2 ones (tools/lib/pf2e-data-dir.mjs); a spell carries the live shape (`system.area` an object).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { areaEffectOptionsFor, AREA_EFFECT_OPTION } from "../scripts/area-effect-option.mjs";
import { rollNpcAbilitySave, rollSaveWithReactions } from "../scripts/dungeon-combat.mjs";

const data = checkPf2eDataDir();
if (!data.ok) throw new Error(data.reason);
const yig = JSON.parse(readFileSync(join(data.packsDir, "vaultlines-bestiary/chapter-9-rotten-to-the-core/avatar-of-yig.json"), "utf8"));
const erosion = yig.items.filter((i) => i.name === "Erosion Aura");
const withText = (text) => ({ system: { description: { value: text } } });

describe("areaEffectOptionsFor", () => {
  it("the real Erosion Aura (a Fortitude link with options:area-effect) gives the option for a Fortitude save and not for Reflex or Will", () => {
    expect(erosion.length).toBeGreaterThan(0);
    for (const item of erosion) {
      expect(areaEffectOptionsFor({ item, save: "fortitude" })).toEqual([AREA_EFFECT_OPTION]);
      expect(areaEffectOptionsFor({ item, save: "reflex" })).toEqual([]);
      expect(areaEffectOptionsFor({ item, save: "will" })).toEqual([]);
      expect(areaEffectOptionsFor({ item })).toEqual([AREA_EFFECT_OPTION]); // save unknown: any matching link
    }
  });
  it("reads the option among others and on non-basic links, and not a lookalike", () => {
    expect(areaEffectOptionsFor({ item: withText("@Check[will|dc:30|options:area-effect,inflicts:frightened]"), save: "will" })).toEqual(["area-effect"]);
    expect(areaEffectOptionsFor({ item: withText("@Check[will|dc:30|options:not-area-effect]"), save: "will" })).toEqual([]);
    expect(areaEffectOptionsFor({ item: withText("@Check[will|dc:30|basic]"), save: "will" })).toEqual([]);
    expect(areaEffectOptionsFor({ item: withText("@Damage[2d6[fire]|options:area-effect]"), save: "will" })).toEqual([]); // a damage link's options are not the save's
    expect(areaEffectOptionsFor({ text: "@Check[reflex|against:spell|basic|options:area-effect]", save: "reflex" })).toEqual(["area-effect"]);
  });
  it("an ability with no area link and no area is not an area save (not every save is area-effect)", () => {
    expect(areaEffectOptionsFor({ item: withText("<p>The creature must attempt a @Check[will|dc:30] save.</p>"), save: "will" })).toEqual([]);
    expect(areaEffectOptionsFor({})).toEqual([]);
    expect(areaEffectOptionsFor({ item: null, area: null, save: "fortitude" })).toEqual([]);
  });
  it("a caller's area (a shape string, or saveAreaFor's { origin, shape }) is an area save for every save type", () => {
    for (const save of ["fortitude", "reflex", "will"]) {
      expect(areaEffectOptionsFor({ area: "emanation", save })).toEqual(["area-effect"]);
      expect(areaEffectOptionsFor({ area: { origin: { x: 1, y: 1 }, shape: "burst" }, save })).toEqual(["area-effect"]);
    }
    expect(areaEffectOptionsFor({ area: "  " })).toEqual([]);
    expect(areaEffectOptionsFor({ area: {} })).toEqual([]);
  });
  it("a spell with an area (live shape: system.area an object, compendium shape the same) is an area save; one without is not", () => {
    expect(areaEffectOptionsFor({ item: { system: { area: { type: "burst", value: 20 } } }, save: "will" })).toEqual(["area-effect"]);
    expect(areaEffectOptionsFor({ item: { system: { area: null } }, save: "will" })).toEqual([]);
    expect(areaEffectOptionsFor({ item: { system: {} }, save: "will" })).toEqual([]);
  });
});

describe("the module's saves pass it for every save type", () => {
  beforeEach(() => {
    globalThis.game = { messages: { contents: [] }, time: { worldTime: 0 } };
    globalThis.CONFIG = { PF2E: { actionTraits: {} } };
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const roller = () => {
    const rolls = [];
    const stat = { roll: vi.fn(async (args) => { rolls.push(args); return { degreeOfSuccess: 1, total: 10, dice: [] }; }), mod: 5 };
    return { rolls, actor: { name: "Target", uuid: "Actor.t", saves: { fortitude: stat, reflex: stat, will: stat }, conditions: null, system: {} } };
  };
  it("rollNpcAbilitySave (the descriptor funnel): the real Erosion Aura with rollOptions [] gets area-effect on a Fortitude save", async () => {
    const { rolls, actor } = roller();
    const combatant = { id: "b", actor: { name: "Yig", uuid: "Actor.b" }, token: { uuid: "T.b" } };
    const target = { id: "t", name: "Target", actor, token: { uuid: "T.t" } };
    await rollNpcAbilitySave(combatant, target, erosion[0], { save: "fortitude", dc: 43, traits: [], rollOptions: [] });
    expect(rolls[0].extraRollOptions).toContain("area-effect");
  });
  it("rollNpcAbilitySave: an emanation `area` adds it on Fortitude and Will; no area and no link adds nothing", async () => {
    for (const save of ["fortitude", "will", "reflex"]) {
      const { rolls, actor } = roller();
      const combatant = { id: "b", actor: { name: "X", uuid: "Actor.b" }, token: { uuid: "T.b" } };
      const target = { id: "t", name: "Target", actor, token: { uuid: "T.t" } };
      await rollNpcAbilitySave(combatant, target, withText("<p>Plain.</p>"), { save, dc: 20, traits: [], rollOptions: [], area: { origin: { x: 0, y: 0 }, shape: "emanation" } });
      expect(rolls[0].extraRollOptions, save).toContain("area-effect");
      const plain = roller();
      await rollNpcAbilitySave(combatant, { id: "t", name: "T", actor: plain.actor, token: { uuid: "T.t" } }, withText("<p>Plain.</p>"), { save, dc: 20, traits: [], rollOptions: [] });
      expect(plain.rolls[0].extraRollOptions, save).not.toContain("area-effect");
    }
  });
  it("rollSaveWithReactions (the spell funnel): an `area` adds it on Will; no area leaves the roll exactly as before", async () => {
    const { rolls, actor } = roller();
    const caster = { id: "c", actor: { name: "C", uuid: "Actor.c" }, token: { uuid: "T.c" } };
    const target = { id: "t", name: "Target", actor, token: { uuid: "T.t" } };
    globalThis.game.messages.contents = [{ flags: { pf2e: { context: { outcome: "success" } } } }];
    await rollSaveWithReactions({ combatants: [] }, caster, target, "will", 20, { area: { origin: { x: 0, y: 0 }, shape: "burst" } });
    expect(rolls[0].extraRollOptions).toEqual(["area-effect"]);
    const again = roller();
    await rollSaveWithReactions({ combatants: [] }, caster, { id: "t", name: "T", actor: again.actor, token: { uuid: "T.t" } }, "will", 20, {});
    expect(again.rolls[0].extraRollOptions).toBeUndefined();
  });
});
