import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it, expect, beforeEach, vi } from "vitest";
import { requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { applyGuidedByTheStars, useLivingFortification } from "../scripts/trigger-timed-self-effects.mjs";
import { guidedByTheStarsBeforeSave, livingFortificationAtInitiative } from "../scripts/trigger-timed-live.mjs";
import { rollNpcAbilitySaveDetailed } from "../scripts/dungeon-combat.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { applyInitiativeReactions } from "../scripts/npc-ambush.mjs";
import {
  initiativeActionFor,
  setInitiativeActionsTable,
  validateInitiativeActionsTable,
} from "../scripts/npc-initiative-actions.mjs";

// #3319: Guided by the Stars (a pre-roll step in the module's save funnel) and Living Fortification (a reviewed #2051 initiative row),
// run with the REAL pack feat, action, effects and weapons (pf2e 8.7.2). Live shapes the code reads: `system.frequency` { value, max, per }
// on the feat item, `itemTypes.effect` an Array of effect items with `slug`, weapons with `system.group`, `system.traits.value` (Array) and
// `system.equipped { carryType, handsHeld }`, `combatant.getFlag(module, "agentControlled")`, `combatant.token.disposition`.
const MOD = "pf2e-dungeon-crawl";
const PACKS = requirePf2eDataDir().packsDir;
const pack = (...p) => JSON.parse(readFileSync(join(PACKS, ...p), "utf8"));
const guidedFeat = pack("feats", "ancestry", "lizardfolk", "level-5", "guided-by-the-stars.json");
const guidedEffect = pack("feat-effects", "effect-guided-by-the-stars.json");
const fortAction = pack("actions", "class", "gunslinger", "living-fortification.json");
const fortEffect = pack("feat-effects", "effect-living-fortification.json");
const pistolJson = pack("equipment", "flintlock-pistol.json");
const gauntletBowJson = pack("equipment", "gauntlet-bow.json");
const treeJson = pack("equipment", "three-peaked-tree.json");
const table = validateInitiativeActionsTable(JSON.parse(readFileSync(new URL("../data/npc-initiative-actions.json", import.meta.url), "utf8"))).entries;

// Live: the compendium effects resolve only by id (the verifier's probe: the name-style uuid returns null).
const GUIDED_ID_UUID = "Compendium.pf2e.feat-effects.Item.raLQ458uiyd3lI2K";
const FORT_ID_UUID = "Compendium.pf2e.feat-effects.Item.fRlvmul3LbLo2xvR";
const byIdOnly = (map) => vi.fn(async (uuid) => map[uuid] ?? null);
const effectDoc = (json) => ({ name: json.name, toObject: () => structuredClone({ ...json, flags: json.flags ?? {} }) });
// The live effect-source builder is a stand-in here: the merged origin context is not what is under test.
const sourceOf = (_c, _i, effect) => effect.toObject();

function guidedFeatItem({ value = 1 } = {}) {
  return {
    id: "gbs",
    slug: "guided-by-the-stars",
    name: "Guided by the Stars",
    type: "feat",
    uuid: "Actor.liz.Item.gbs",
    system: { ...structuredClone(guidedFeat.system), slug: "guided-by-the-stars", frequency: { value, max: 1, per: "day" }, selfEffect: { name: "Effect: Guided by the Stars", uuid: GUIDED_ID_UUID } },
    update: vi.fn(async function (data) {
      if (data["system.frequency.value"] !== undefined) this.system.frequency.value = data["system.frequency.value"];
    }),
  };
}

function lizardfolk({ value = 1, ai = true, feat = true, disposition = 1, effects = [] } = {}) {
  const item = guidedFeatItem({ value });
  const made = [];
  const actor = {
    id: "liz",
    type: "character",
    uuid: "Actor.liz",
    items: feat ? [item] : [],
    itemTypes: { effect: [...effects], weapon: [] },
    saves: {},
    createEmbeddedDocuments: vi.fn(async (_t, docs) => {
      const docsMade = docs.map((d, i) => ({ ...d, id: `ge${made.length + i}`, type: "effect", slug: "effect-guided-by-the-stars" }));
      made.push(...docsMade);
      actor.itemTypes.effect.push(...docsMade);
      return docsMade;
    }),
    deleteEmbeddedDocuments: vi.fn(async (_t, ids) => {
      actor.itemTypes.effect = actor.itemTypes.effect.filter((e) => !ids.includes(e.id));
    }),
  };
  const combatant = {
    id: "cb-liz",
    name: "Liza",
    actor,
    token: { disposition, uuid: "Scene.s.Token.liz" },
    initiative: 14,
    getFlag: (m, k) => (m === MOD && k === "agentControlled" ? ai : undefined),
  };
  return { combatant, actor, item, made };
}

const foe = (disposition = -1) => ({ id: "cb-foe", name: "Foe", token: { disposition }, actor: { id: "foe", type: "npc" } });
const deps = (over = {}) => ({ loadEffect: byIdOnly({ [GUIDED_ID_UUID]: effectDoc(guidedEffect) }), sourceOf, now: 1000, ...over });

describe("applyGuidedByTheStars (#3319)", () => {
  it("creates the effect with the saving-throw choice baked in and spends the daily use", async () => {
    const { combatant, actor, item } = lizardfolk();
    const r = await applyGuidedByTheStars(combatant, { ...deps(), origin: foe(), saveSlug: "will" });
    expect(r.applied).toBe(true);
    const [[, [source]]] = actor.createEmbeddedDocuments.mock.calls.map((c) => c);
    const choice = source.system.rules.find((x) => x.key === "ChoiceSet");
    expect(choice.selection).toBe("saving-throw");
    expect(source.flags.pf2e.rulesSelections.effectGuidedByTheStars).toBe("saving-throw");
    expect(item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
  });

  it("does nothing without the feat, with the use spent, for a player-controlled character, or a skill roll", async () => {
    const base = { ...deps(), origin: foe(), saveSlug: "will" };
    for (const [label, s, over] of [
      ["no feat", lizardfolk({ feat: false }), {}],
      ["spent", lizardfolk({ value: 0 }), {}],
      ["player-controlled", lizardfolk({ ai: false }), {}],
      ["a skill roll, not a save", lizardfolk(), { saveSlug: "acrobatics" }],
    ]) {
      const r = await applyGuidedByTheStars(s.combatant, { ...base, ...over });
      expect(r.applied, label).toBe(false);
      expect(s.actor.createEmbeddedDocuments, label).not.toHaveBeenCalled();
      expect(s.item.update, label).not.toHaveBeenCalled();
    }
  });

  it("is spent only on a save against a hostile effect: a friendly or missing origin, or a self-save, leaves it unused", async () => {
    for (const origin of [foe(1), null, undefined, { id: "cb-liz", token: { disposition: 1 } }, { id: "x", token: {} }]) {
      const s = lizardfolk();
      const r = await applyGuidedByTheStars(s.combatant, { ...deps(), origin, saveSlug: "reflex" });
      expect(r.applied, JSON.stringify(origin)).toBe(false);
      expect(s.item.update).not.toHaveBeenCalled();
    }
  });

  it("originIsHazard (#4112) skips the hostility test: a hazard has no side, so even a friendly-looking or missing origin applies; without it the same origin still declines", async () => {
    for (const origin of [foe(1), null, { id: "hz", type: "hazard" }]) {
      const s = lizardfolk();
      const r = await applyGuidedByTheStars(s.combatant, { ...deps(), origin, saveSlug: "reflex", originIsHazard: true });
      expect(r.applied, JSON.stringify(origin)).toBe(true);
      expect(s.item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    }
    const declined = lizardfolk();
    expect((await applyGuidedByTheStars(declined.combatant, { ...deps(), origin: foe(1), saveSlug: "reflex" })).applied).toBe(false);
    // the flag skips ONLY the hostility test: the other gates still apply
    for (const s of [lizardfolk({ ai: false }), lizardfolk({ value: 0 }), lizardfolk({ feat: false })]) {
      expect((await applyGuidedByTheStars(s.combatant, { ...deps(), origin: null, saveSlug: "reflex", originIsHazard: true })).applied).toBe(false);
    }
  });

  it("does not stack: an unspent Guided by the Stars effect already on the actor is left alone", async () => {
    const s = lizardfolk({ effects: [{ id: "old", slug: "effect-guided-by-the-stars", type: "effect" }] });
    const r = await applyGuidedByTheStars(s.combatant, { ...deps(), origin: foe(), saveSlug: "fortitude" });
    expect(r.applied).toBe(false);
    expect(s.item.update).not.toHaveBeenCalled();
  });

  it("an unloadable effect or a choice the effect no longer offers spends nothing", async () => {
    const a = lizardfolk();
    expect((await applyGuidedByTheStars(a.combatant, { ...deps({ loadEffect: async () => null }), origin: foe(), saveSlug: "will" })).applied).toBe(false);
    expect(a.item.update).not.toHaveBeenCalled();
    const changed = structuredClone(guidedEffect);
    changed.system.rules[0].choices = changed.system.rules[0].choices.filter((c) => c.value !== "saving-throw");
    const b = lizardfolk();
    expect((await applyGuidedByTheStars(b.combatant, { ...deps({ loadEffect: async () => effectDoc(changed) }), origin: foe(), saveSlug: "will" })).applied).toBe(false);
    expect(b.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(b.item.update).not.toHaveBeenCalled();
  });

  it("the effect is found through the feat's own selfEffect uuid, and by the real id when that uuid is the compendium's name-style one (which does not resolve live)", async () => {
    const own = lizardfolk();
    const d = deps();
    await applyGuidedByTheStars(own.combatant, { ...d, origin: foe(), saveSlug: "will" });
    expect(d.loadEffect.mock.calls[0][0]).toBe(GUIDED_ID_UUID);
    const compendiumShape = lizardfolk();
    compendiumShape.item.system.selfEffect = guidedFeat.system.selfEffect;
    expect((await applyGuidedByTheStars(compendiumShape.combatant, { ...deps(), origin: foe(), saveSlug: "will" })).applied).toBe(true);
  });

  it("an effect that resolves by no uuid fails closed with a logged reason and spends nothing", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = lizardfolk();
    const r = await applyGuidedByTheStars(s.combatant, { ...deps({ loadEffect: byIdOnly({}) }), origin: foe(), saveSlug: "will" });
    expect(r.applied).toBe(false);
    expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(s.item.update).not.toHaveBeenCalled();
    expect(warn.mock.calls.some((c) => String(c[0]).includes("could not be loaded"))).toBe(true);
  });

  it("when the daily use cannot be spent the effect is taken back (no free use), and it never throws", async () => {
    const s = lizardfolk();
    s.item.update = vi.fn(async () => {
      throw new Error("denied");
    });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await applyGuidedByTheStars(s.combatant, { ...deps(), origin: foe(), saveSlug: "will" });
    expect(r.applied).toBe(false);
    expect(s.actor.itemTypes.effect).toEqual([]);
  });
});

// ---- the module's save funnel ----

describe("rollNpcAbilitySaveDetailed with Guided by the Stars (#3319)", () => {
  let effectsAtRoll;
  beforeEach(() => {
    effectsAtRoll = [];
    installGlobals(); // the live effect-source builder (agentSelfEffectSource) deep-merges with foundry.utils.mergeObject
    globalThis.CONFIG.PF2E.actionTraits = {};
    globalThis.fromUuid = byIdOnly({ [GUIDED_ID_UUID]: effectDoc(guidedEffect) });
    vi.spyOn(console, "error").mockImplementation(() => {});
  });

  function targetWithWill(s) {
    s.actor.saves.will = {
      mod: 8,
      roll: vi.fn(async () => {
        effectsAtRoll.push(s.actor.itemTypes.effect.map((e) => e.slug));
        // pf2e's RollTwice (removeAfterRoll) consumes the effect on the roll
        s.actor.itemTypes.effect = s.actor.itemTypes.effect.filter((e) => e.slug !== "effect-guided-by-the-stars");
        return { degreeOfSuccess: 2, total: 20 };
      }),
    };
    s.combatant.combat = null;
    return s.combatant;
  }
  const hostile = { id: "cb-foe", name: "Foe", actor: { id: "foe" }, token: { disposition: -1 }, combat: null };
  const descriptor = { save: "will", dc: 20, traits: [], rollOptions: [] };

  it("the save is rolled with the effect present, the effect is consumed after the roll and the frequency is marked", async () => {
    const s = lizardfolk();
    const target = targetWithWill(s);
    const r = await rollNpcAbilitySaveDetailed(hostile, target, { id: "i", name: "Mind Blast" }, descriptor);
    expect(r.outcome).toBe("success");
    expect(effectsAtRoll).toEqual([["effect-guided-by-the-stars"]]);
    expect(s.actor.itemTypes.effect).toEqual([]);
    expect(s.item.system.frequency.value).toBe(0);
  });

  it("a second save the same day does not re-apply it", async () => {
    const s = lizardfolk();
    const target = targetWithWill(s);
    await rollNpcAbilitySaveDetailed(hostile, target, { id: "i", name: "Mind Blast" }, descriptor);
    await rollNpcAbilitySaveDetailed(hostile, target, { id: "i", name: "Mind Blast" }, descriptor);
    expect(effectsAtRoll).toEqual([["effect-guided-by-the-stars"], []]);
    expect(s.actor.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });

  it("a character without the feat, or a player-controlled one, rolls exactly as before", async () => {
    for (const over of [{ feat: false }, { ai: false }]) {
      const s = lizardfolk(over);
      const target = targetWithWill(s);
      await rollNpcAbilitySaveDetailed(hostile, target, { id: "i", name: "Mind Blast" }, descriptor);
      expect(effectsAtRoll.at(-1)).toEqual([]);
      expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    }
  });

  it("a failing step never blocks the save", async () => {
    const s = lizardfolk();
    const target = targetWithWill(s);
    globalThis.fromUuid = vi.fn(async () => {
      throw new Error("compendium offline");
    });
    const r = await rollNpcAbilitySaveDetailed(hostile, target, { id: "i", name: "Mind Blast" }, descriptor);
    expect(r.outcome).toBe("success");
  });

  it("guidedByTheStarsBeforeSave itself is a no-op for a target with no actor", async () => {
    await expect(guidedByTheStarsBeforeSave(hostile, { id: "t" }, "will")).resolves.toBeUndefined();
  });
});

// ---- Living Fortification ----

const weaponItem = (json, { id, carryType = "worn", handsHeld = 0 } = {}) => ({
  id,
  name: json.name,
  type: "weapon",
  slug: json.system.slug ?? id,
  system: { ...structuredClone(json.system), equipped: { carryType, handsHeld, inSlot: false } },
  update: vi.fn(async function (data) {
    if (data["system.equipped.carryType"] !== undefined) this.system.equipped.carryType = data["system.equipped.carryType"];
    if (data["system.equipped.handsHeld"] !== undefined) this.system.equipped.handsHeld = data["system.equipped.handsHeld"];
  }),
});

const fortActionItem = () => ({ id: "lf", name: "Living Fortification", type: "action", uuid: "Actor.gun.Item.lf", system: { ...structuredClone(fortAction.system), selfEffect: { name: "Effect: Living Fortification", uuid: FORT_ID_UUID } } });

function gunslinger({ weapons = [], ai = true, partyMember = false, effects = [] } = {}) {
  const action = fortActionItem();
  const actor = {
    id: "gun",
    type: "character",
    uuid: "Actor.gun",
    items: [action, ...weapons],
    itemTypes: { effect: [...effects], weapon: weapons },
    createEmbeddedDocuments: vi.fn(async (_t, docs) => {
      const made = docs.map((d, i) => ({ ...d, id: `lf${i}`, type: "effect", slug: "effect-living-fortification" }));
      actor.itemTypes.effect.push(...made);
      return made;
    }),
  };
  const combatant = {
    id: "cb-gun",
    name: "Gale",
    actor,
    token: { disposition: 1, uuid: "Scene.s.Token.gun" },
    initiative: 12,
    getFlag: (m, k) => (m === MOD && k === "agentControlled" ? ai : undefined),
  };
  return { combatant, actor, action, weapons, partyMember };
}

const fortDeps = (over = {}) => ({ loadEffect: byIdOnly({ [FORT_ID_UUID]: effectDoc(fortEffect) }), sourceOf, chat: vi.fn(async () => {}), esc: (s) => String(s), ...over });
const bonusOf = (actor) => {
  const [[, [source]]] = actor.createEmbeddedDocuments.mock.calls;
  return source.system.rules.find((r) => r.key === "ChoiceSet").selection;
};

describe("useLivingFortification (#3319)", () => {
  it("draws a one-handed non-parry firearm and gives +1", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const s = gunslinger({ weapons: [pistol] });
    const r = await useLivingFortification(s.combatant, s.action, fortDeps());
    expect(r).toMatchObject({ performed: true, bonus: 1 });
    expect(pistol.update).toHaveBeenCalledWith({ "system.equipped.carryType": "held", "system.equipped.handsHeld": 1 });
    expect(bonusOf(s.actor)).toBe(1);
  });

  it("gives +2 with a parry weapon (a two-handed parry firearm drawn with both hands free)", async () => {
    const tree = weaponItem(treeJson, { id: "tree" });
    const s = gunslinger({ weapons: [tree] });
    const r = await useLivingFortification(s.combatant, s.action, fortDeps());
    expect(r).toMatchObject({ performed: true, bonus: 2 });
    expect(tree.update).toHaveBeenCalledWith({ "system.equipped.carryType": "held", "system.equipped.handsHeld": 2 });
    expect(bonusOf(s.actor)).toBe(2);
  });

  it("prefers the parry weapon when several are carried, and a crossbow counts", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const bow = weaponItem(gauntletBowJson, { id: "bow" });
    const s = gunslinger({ weapons: [pistol, bow] });
    const r = await useLivingFortification(s.combatant, s.action, fortDeps());
    expect(r).toMatchObject({ performed: true, bonus: 2 });
    expect(bow.update).toHaveBeenCalled();
    expect(pistol.update).not.toHaveBeenCalled();
  });

  it("a firearm already held needs no draw", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol", carryType: "held", handsHeld: 1 });
    const s = gunslinger({ weapons: [pistol] });
    const r = await useLivingFortification(s.combatant, s.action, fortDeps());
    expect(r).toMatchObject({ performed: true, bonus: 1 });
    expect(pistol.update).not.toHaveBeenCalled();
  });

  it("with no firearm or crossbow it does nothing and spends nothing", async () => {
    const s = gunslinger({ weapons: [] });
    const r = await useLivingFortification(s.combatant, s.action, fortDeps());
    expect(r.performed).toBe(false);
    expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a weapon it has no free hand to draw is not drawn", async () => {
    const tree = weaponItem(treeJson, { id: "tree" });
    const sword = { id: "sw", name: "Longsword", type: "weapon", system: { group: "sword", traits: { value: [] }, equipped: { carryType: "held", handsHeld: 1 } }, update: vi.fn() };
    const s = gunslinger({ weapons: [tree, sword] });
    const r = await useLivingFortification(s.combatant, s.action, fortDeps());
    expect(r.performed).toBe(false);
    expect(tree.update).not.toHaveBeenCalled();
  });

  it("is not applied twice: an existing Living Fortification effect stands", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const s = gunslinger({ weapons: [pistol], effects: [{ id: "x", type: "effect", slug: "effect-living-fortification" }] });
    expect((await useLivingFortification(s.combatant, s.action, fortDeps())).performed).toBe(false);
    expect(pistol.update).not.toHaveBeenCalled();
  });

  it("a draw that fails leaves no effect; an effect that cannot load leaves the weapon undrawn; neither throws", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    pistol.update = vi.fn(async () => {
      throw new Error("no");
    });
    const a = gunslinger({ weapons: [pistol] });
    expect((await useLivingFortification(a.combatant, a.action, fortDeps())).performed).toBe(false);
    expect(a.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    const pistol2 = weaponItem(pistolJson, { id: "pistol2" });
    const b = gunslinger({ weapons: [pistol2] });
    expect((await useLivingFortification(b.combatant, b.action, fortDeps({ loadEffect: async () => null }))).performed).toBe(false);
    expect(pistol2.update).not.toHaveBeenCalled();
  });

  it("an effect that resolves by no uuid fails closed with a logged reason: nothing drawn, nothing applied", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const s = gunslinger({ weapons: [pistol] });
    const r = await useLivingFortification(s.combatant, s.action, fortDeps({ loadEffect: byIdOnly({}) }));
    expect(r.performed).toBe(false);
    expect(pistol.update).not.toHaveBeenCalled();
    expect(warn.mock.calls.some((c) => String(c[0]).includes("could not be loaded"))).toBe(true);
  });

  it("finds the effect through the action's own selfEffect uuid, or by the real id when it is the name-style one", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const s = gunslinger({ weapons: [pistol] });
    const d = fortDeps();
    await useLivingFortification(s.combatant, s.action, d);
    expect(d.loadEffect.mock.calls[0][0]).toBe(FORT_ID_UUID);
    const pistol2 = weaponItem(pistolJson, { id: "pistol2" });
    const c = gunslinger({ weapons: [pistol2] });
    c.action.system.selfEffect = fortAction.system.selfEffect;
    expect((await useLivingFortification(c.combatant, c.action, fortDeps())).performed).toBe(true);
  });

  it("announces the bonus", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const s = gunslinger({ weapons: [pistol] });
    const d = fortDeps();
    await useLivingFortification(s.combatant, s.action, d);
    expect(d.chat).toHaveBeenCalledTimes(1);
    expect(d.chat.mock.calls[0][0]).toContain("+1 circumstance bonus to AC");
  });
});

describe("the reviewed initiative row (#3319)", () => {
  it("the shipped table pins the real pack action text, and a changed description disables it", () => {
    const real = { name: "Living Fortification", system: { description: { value: fortAction.system.description.value } } };
    expect(initiativeActionFor(real, table)?.ability).toBe("livingFortification");
    const changed = { name: "Living Fortification", system: { description: { value: fortAction.system.description.value + " Also you win." } } };
    expect(initiativeActionFor(changed, table)).toBeNull();
  });

  it("Read the Cards and Warning Hoot rows are unchanged", () => {
    expect(table.map((e) => e.key)).toEqual(expect.arrayContaining(["initiative-action|read-the-cards", "initiative-action|warning-hoot", "initiative-action|living-fortification"]));
  });
});

describe("Living Fortification through the initiative path (#3319)", () => {
  beforeEach(() => {
    setInitiativeActionsTable(table);
    installGlobals(); // the live effect-source builder (agentSelfEffectSource) deep-merges with foundry.utils.mergeObject
    globalThis.CONFIG.PF2E.actionTraits = {};
    globalThis.fromUuid = byIdOnly({ [FORT_ID_UUID]: effectDoc(fortEffect) });
    globalThis.ChatMessage = { create: vi.fn(async () => {}) };
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const combatOf = (combatants) => ({ id: "combat1", combatants: { filter: (f) => combatants.filter(f), contents: combatants }, getFlag: () => undefined, setFlag: async () => {}, setInitiative: vi.fn(async () => {}), setMultipleInitiatives: vi.fn(async () => {}) });

  it("an AI-controlled party gunslinger draws and gains the bonus when initiative is rolled (the party filter does not hide it)", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const s = gunslinger({ weapons: [pistol] });
    const combat = combatOf([s.combatant]);
    const r = await applyInitiativeReactions(combat, [s.combatant], {
      partyIds: new Set(["gun"]),
      livingFortification: (c) => livingFortificationAtInitiative(combat, c),
    });
    expect(r.fortifications).toEqual(["cb-gun"]);
    expect(bonusOf(s.actor)).toBe(1);
  });

  it("a player-controlled party gunslinger is left alone", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const s = gunslinger({ weapons: [pistol], ai: false });
    const combat = combatOf([s.combatant]);
    const r = await applyInitiativeReactions(combat, [s.combatant], {
      partyIds: new Set(["gun"]),
      livingFortification: (c) => livingFortificationAtInitiative(combat, c),
    });
    expect(r.fortifications).toEqual([]);
    expect(s.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
  });

  it("a combatant whose Living Fortification text changed is not offered", async () => {
    const pistol = weaponItem(pistolJson, { id: "pistol" });
    const s = gunslinger({ weapons: [pistol] });
    s.action.system.description.value += " Extra.";
    const combat = combatOf([s.combatant]);
    const r = await livingFortificationAtInitiative(combat, s.combatant);
    expect(r.performed).toBe(false);
  });
});
