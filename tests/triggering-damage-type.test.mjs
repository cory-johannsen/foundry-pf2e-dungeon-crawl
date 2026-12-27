// #3336: the Facetbound Cascader's Energy Ward: resistance 15 to the TRIGGERING damage type, set before the hit lands.
// Item and effect come from the REAL pf2e 8.7.2 pack files (tools/lib/pf2e-data-dir.mjs fails loudly on a missing or wrong-version checkout).
// Live shapes (checked in the pf2e source, pf2e.mjs DamageRoll/DamageInstance): `roll.instances` is a GETTER returning an Array of DamageInstance
// (each a Roll: `.type` a damage-type slug, `.total` a number, `.persistent` a boolean); an effect item's compendium link is `_stats.compendiumSource`
// (older `sourceId`); `actor.items` is a Collection and `actor.itemTypes.effect` an Array.
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { readScriptText } from "./helpers/combat-source.mjs";

vi.mock("../scripts/audio.mjs", () => ({ playSound: vi.fn() }));
const {
  ENERGY_WARD_TYPES, ENERGY_WARD_HASH, ENERGY_WARD_EFFECT_UUID, triggeringEnergyType, damageAmountsOf, energyWardItemOf, setEnergyWard,
} = await import("../scripts/triggering-damage-type.mjs");
const { decideTriggeringTypeResist } = await import("../scripts/reaction-intercept-core.mjs");
const { reactionItemsFor } = await import("../scripts/npc-reactions.mjs");
const { collectDefensiveReactionOptions } = await import("../scripts/combat-leaves-4.mjs");
const { resolveReactions } = await import("../scripts/combat-leaves-3.mjs");
const { executeShieldBlock, postReactionConfirmCard, applyEnergyWardsAtStart } = await import("../scripts/combat-leaves-2.mjs");
const { getReactionUsed } = await import("../scripts/combat-leaves.mjs");
const { installGlobals, makeCombatant, makeCombat } = await import("./helpers/feat-execution-fixture.mjs");

const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const CASCADER = JSON.parse(readFileSync(`${check.packsDir}/blood-lords-bestiary/book-5-a-taste-of-ashes/facetbound-cascader.json`, "utf8"));
const EFFECT = JSON.parse(readFileSync(`${check.packsDir}/bestiary-effects/effect-energy-ward.json`, "utf8"));
const SORCERER_FEAT = JSON.parse(readFileSync(`${check.packsDir}/feats/class/sorcerer/level-6/energy-ward.json`, "utf8"));
const ward = () => structuredClone(CASCADER.items.find((i) => i.name === "Energy Ward"));

const inst = (type, total, persistent = false) => ({ type, total, persistent });
const roll = (...instances) => ({ total: instances.reduce((s, i) => s + i.total, 0), instances });

describe("triggeringEnergyType (pure)", () => {
  const T = ENERGY_WARD_TYPES;
  it("the five types in the text, in the text's order", () => expect(T).toEqual(["acid", "cold", "electricity", "fire", "poison"]));
  it("a single allowed type is that type", () => expect(triggeringEnergyType(["fire"], T, { fire: 9 })).toBe("fire"));
  it("none of the five (slashing only, empty, missing) is null: the reaction is not offered", () => {
    expect(triggeringEnergyType(["slashing"], T, { slashing: 12 })).toBeNull();
    expect(triggeringEnergyType([], T, {})).toBeNull();
    expect(triggeringEnergyType(undefined, T, undefined)).toBeNull();
  });
  it("an allowed type plus a non-listed one picks the allowed one (fire plus slashing), whatever the amounts", () => {
    expect(triggeringEnergyType(["slashing", "fire"], T, { slashing: 30, fire: 2 })).toBe("fire");
  });
  it("several allowed types: the larger amount; a tie goes to the order in the text", () => {
    expect(triggeringEnergyType(["fire", "poison"], T, { fire: 4, poison: 9 })).toBe("poison");
    expect(triggeringEnergyType(["poison", "fire"], T, { fire: 7, poison: 7 })).toBe("fire");
    expect(triggeringEnergyType(["electricity", "acid"], T, { electricity: 5, acid: 5 })).toBe("acid");
  });
  it("amounts missing for the candidates fall back to the order in the text; a repeated type is one candidate", () => {
    expect(triggeringEnergyType(["poison", "cold"], T, undefined)).toBe("cold");
    expect(triggeringEnergyType(["fire", "fire"], T, { fire: 3 })).toBe("fire");
  });
});

describe("damageAmountsOf (live DamageRoll shape)", () => {
  it("sums the instances per type", () => {
    expect(damageAmountsOf(roll(inst("fire", 6), inst("fire", 3), inst("slashing", 5)))).toEqual({ fire: 9, slashing: 5 });
  });
  it("a getter-backed instances list (as on the live roll) reads the same", () => {
    const live = { get instances() { return [inst("cold", 8)]; } };
    expect(damageAmountsOf(live)).toEqual({ cold: 8 });
  });
  it("unreadable input is an empty map, never a throw", () => {
    expect(damageAmountsOf(null)).toEqual({});
    expect(damageAmountsOf({ get instances() { throw new Error("x"); } })).toEqual({});
    expect(damageAmountsOf({ instances: [{ type: "fire", total: NaN }] })).toEqual({});
  });
});

describe("the pinned row (real pack text)", () => {
  it("the Cascader's Energy Ward hashes to the pinned value and is found; a changed description is not", () => {
    const actor = { items: [ward()] };
    expect(energyWardItemOf(actor)?.name).toBe("Energy Ward");
    const changed = ward();
    changed.system.description.value = changed.system.description.value.replace("resistance 15", "resistance 20");
    expect(energyWardItemOf({ items: [changed] })).toBeNull();
    expect(ENERGY_WARD_HASH).toMatch(/^[0-9a-f]{14}$/);
  });
  it("the registry row is offered for the Cascader's item only: a changed text and the sorcerer feat of the same name are not", () => {
    const rows = (item) => reactionItemsFor({ type: "npc", items: [item] }).filter((r) => r.def.id === "energy-ward");
    expect(rows(ward())).toHaveLength(1);
    const changed = ward();
    changed.system.description.value += "<p>extra</p>";
    expect(rows(changed)).toHaveLength(0);
    expect(rows(structuredClone(SORCERER_FEAT))).toHaveLength(0);
  });
});

// ---- the executor, through the real collector and the real Shield Block dispatch -------------------------------------------------

let combat;
let cascader;
let attacker;
const effectsOn = (c) => c.actor.itemTypes.effect.filter((e) => e._stats?.compendiumSource === ENERGY_WARD_EFFECT_UUID);
const selectionOf = (e) => e.system.rules.find((r) => r.key === "ChoiceSet").selection;

function build() {
  installGlobals();
  globalThis.game.i18n = { format: (k, d) => `${k} ${d.name} ${d.reaction}`, localize: (k) => k };
  globalThis.game.packs = { get: () => ({ getIndex: async () => [{ _id: EFFECT._id, name: EFFECT.name }], getDocument: async () => ({ toObject: () => structuredClone(EFFECT) }) }) };
  cascader = makeCombatant({ id: "casc", gx: 2, gy: 1, disposition: -1 });
  const item = { ...ward(), id: "wardItem", uuid: "Item.wardItem" };
  item.system = { ...item.system, actionType: { value: "reaction" } };
  cascader.actor.items = [item];
  cascader.actor.itemTypes.action = [item];
  // live shape: createEmbeddedDocuments resolves the created docs and the actor then lists them; delete removes them
  cascader.actor.createEmbeddedDocuments = vi.fn(async (_t, sources) => {
    const docs = sources.map((s, i) => ({ ...s, id: `fx${cascader.actor.itemTypes.effect.length + i}`, type: "effect" }));
    cascader.actor.itemTypes.effect.push(...docs);
    return docs;
  });
  cascader.actor.deleteEmbeddedDocuments = vi.fn(async (_t, ids) => {
    cascader.actor.itemTypes.effect = cascader.actor.itemTypes.effect.filter((e) => !ids.includes(e.id));
    return ids;
  });
  attacker = makeCombatant({ id: "pc", gx: 1, gy: 1, disposition: 1 });
  combat = makeCombat(attacker, [cascader], { picks: [] });
  combat.round = 2;
}
const options = (damageTypes, damageAmounts) => collectDefensiveReactionOptions(combat, cascader, attacker, "damageIncoming", { incomingDamage: 20, damageTypes, damageAmounts, allowPlayers: true })
  .filter((o) => o.def.id === "energy-ward");
const hit = async (...instances) => {
  const r = roll(...instances);
  const opts = options(instances.map((i) => i.type), damageAmountsOf(r));
  // the real dispatcher (policy decides) and the call sites' own executor lambda: anything but Electric Reflexes goes to executeShieldBlock
  const ran = await resolveReactions(combat, { trigger: "damageIncoming", mover: attacker, options: opts }, (chosen, decision) => executeShieldBlock(combat, chosen, attacker, decision));
  return ran.length ? ran[0].result : null;
};

beforeEach(build);

describe("Energy Ward in a fight", () => {
  it("a fire hit: the effect is created BEFORE the damage with the type baked into its ChoiceSet, and the reaction is spent", async () => {
    const result = await hit(inst("fire", 20));
    expect(result).toMatchObject({ energyWard: "fire" });
    expect(result.shieldBlock).toBeUndefined(); // the hit is not a Shield Block: the caller applies it normally
    const [fx] = effectsOn(cascader);
    expect(selectionOf(fx)).toBe("fire");
    const resist = fx.system.rules.find((r) => r.key === "Resistance");
    expect(resist).toMatchObject({ type: "{item|flags.system.rulesSelections.energy}", value: 15 }); // resolves from the ChoiceSet's flag
    expect(fx.system.rules.find((r) => r.key === "ChoiceSet").flag).toBe("energy");
    expect(getReactionUsed(combat, "casc", 2)).toBe(true);
  });
  it("a later cold hit (next round) REPLACES it: one Energy Ward effect, set to cold", async () => {
    await hit(inst("fire", 20));
    combat.round = 3;
    await hit(inst("cold", 11));
    const fx = effectsOn(cascader);
    expect(fx).toHaveLength(1);
    expect(selectionOf(fx[0])).toBe("cold");
  });
  it("a slashing-only hit does not offer the reaction and creates nothing", async () => {
    expect(await hit(inst("slashing", 20))).toBeNull();
    expect(effectsOn(cascader)).toHaveLength(0);
    expect(getReactionUsed(combat, "casc", 2)).toBe(false);
  });
  it("fire plus poison picks the larger amount; fire plus slashing picks fire", async () => {
    await hit(inst("fire", 4), inst("poison", 9));
    expect(selectionOf(effectsOn(cascader)[0])).toBe("poison");
    combat.round = 3;
    await hit(inst("slashing", 30), inst("fire", 2));
    expect(selectionOf(effectsOn(cascader)[0])).toBe("fire");
  });
  it("a second reaction in the same round is refused (one reaction per round)", async () => {
    await hit(inst("fire", 20));
    expect(options(["cold"], { cold: 5 })).toEqual([]);
  });
  it("a changed description disables the row: nothing is offered", async () => {
    cascader.actor.items[0].system.description.value += "<p>changed</p>";
    expect(options(["fire"], { fire: 9 })).toEqual([]);
  });
  it("an unlinked token's synthetic actor works the same (no flag is written on the actor; items only)", async () => {
    cascader.actor.isToken = true;
    cascader.actor.unsetFlag = vi.fn(async () => { throw new Error("unsetFlag must not be used"); });
    await hit(inst("acid", 20));
    expect(selectionOf(effectsOn(cascader)[0])).toBe("acid");
    expect(cascader.actor.unsetFlag).not.toHaveBeenCalled();
  });
  it("the player-attacker confirm path runs it at once instead of posting a GM card (the damage then lands resisted)", async () => {
    const r = roll(inst("electricity", 20));
    const [opt] = options(["electricity"], damageAmountsOf(r));
    const result = await postReactionConfirmCard(combat, opt, attacker, undefined, { damageMessageId: "m1" });
    expect(result.confirmPending).toBeUndefined();
    expect(selectionOf(effectsOn(cascader)[0])).toBe("electricity");
  });
  it("a failing effect creation reports no ward and still returns normally (the hit lands unresisted, the reaction is spent)", async () => {
    cascader.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("no"); });
    const result = await hit(inst("fire", 20));
    expect(result.energyWard).toBeNull();
  });
});

describe("combat start applies cold", () => {
  it("applyEnergyWardsAtStart sets each Cascader to cold (and nothing else)", async () => {
    const other = makeCombatant({ id: "orc", gx: 4, gy: 1, disposition: -1 });
    await applyEnergyWardsAtStart([cascader, other]);
    expect(selectionOf(effectsOn(cascader)[0])).toBe("cold");
    expect(other.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a Cascader with a changed description starts without a ward", async () => {
    cascader.actor.items[0].system.description.value += "<p>changed</p>";
    await applyEnergyWardsAtStart([cascader]);
    expect(effectsOn(cascader)).toHaveLength(0);
  });
  it("a throwing actor never breaks the combat start", async () => {
    cascader.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    await expect(applyEnergyWardsAtStart([cascader])).resolves.toBeUndefined();
  });
  it("setEnergyWard: the new effect is created first, then the earlier ones are deleted (never without a ward)", async () => {
    const calls = [];
    const fx = { id: "old", _stats: { compendiumSource: ENERGY_WARD_EFFECT_UUID } };
    const deps = { effectsOf: () => [fx, { id: "other", _stats: { compendiumSource: "Compendium.x.y.Item.z" } }], createEffect: async () => { calls.push("create"); return true; }, deleteEffects: async (_a, ids) => { calls.push(`delete:${ids}`); } };
    expect(await setEnergyWard({ actor: {} }, {}, "fire", deps)).toBe(true);
    expect(calls).toEqual(["create", "delete:old"]);
  });
});

describe("the applyDamage-wrapper decision (decideTriggeringTypeResist)", () => {
  it("picks the ward when the roll carries one of its types, whatever the attacking item", async () => {
    const [opt] = options(["fire"], { fire: 9 });
    expect(decideTriggeringTypeResist([opt], { incomingDamage: 9, damageTypes: ["fire"], damageAmounts: { fire: 9 } })?.def.id).toBe("energy-ward");
  });
  it("a slashing-only roll, other kinds of option and no options all decide nothing", async () => {
    const [opt] = options(["fire"], { fire: 9 });
    expect(decideTriggeringTypeResist([opt], { incomingDamage: 9, damageTypes: ["slashing"], damageAmounts: { slashing: 9 } })).toBeNull();
    expect(decideTriggeringTypeResist([{ ...opt, def: { ...opt.def, kind: "damageReduction" } }], { damageTypes: ["fire"] })).toBeNull();
    expect(decideTriggeringTypeResist([], { damageTypes: ["fire"] })).toBeNull();
    expect(decideTriggeringTypeResist(undefined, undefined)).toBeNull();
  });
});

describe("setEnergyWard keeps the old ward when the new one could not be created", () => {
  it("createEffect false: nothing is deleted and false is returned", async () => {
    const deleteEffects = vi.fn();
    const fx = { id: "old", _stats: { compendiumSource: ENERGY_WARD_EFFECT_UUID } };
    expect(await setEnergyWard({ actor: {} }, {}, "fire", { effectsOf: () => [fx], createEffect: async () => false, deleteEffects })).toBe(false);
    expect(deleteEffects).not.toHaveBeenCalled();
  });
});

describe("source pins", () => {
  const read = (f) => readScriptText(new URL(`../${f}`, import.meta.url), "utf8");
  it("createCombat runs the start step; the intercept and both collector call sites carry the roll's amounts", () => {
    expect(read("scripts/combat-leaves-2.mjs")).toMatch(/await applyEnergyWardsAtStart\(combatants\)/);
    expect(read("scripts/reaction-intercept.mjs")).toMatch(/const damageAmounts = damageAmountsOf\(args\.damage\);/);
    expect(read("scripts/reaction-intercept.mjs")).toMatch(/decideTriggeringTypeResist\(/);
    expect((read("scripts/dungeon-combat.mjs").match(/damageAmounts: damageAmountsOf\(/g) ?? []).length).toBe(2);
    expect(read("scripts/combat-leaves-2.mjs")).toMatch(/if \(def\.kind === "resistTriggeringType"\) return executeEnergyWardReaction/);
  });
});
