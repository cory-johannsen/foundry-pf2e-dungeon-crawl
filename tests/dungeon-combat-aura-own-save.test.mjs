import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { installGlobals, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2145: the end-of-turn aura saves through the real dungeon-combat.mjs: the shipped table, the REAL rollNpcAbilitySave,
// applyBasicSaveDamage, applyConditionWithReactions (flags sourceFamily / sourceActorId), and the condition expiry store.
const data = checkPf2eDataDir();
const raw = readFileSync(new URL("../data/npc-aura-save-table.json", import.meta.url), "utf8");
const PACKS = { "Solar Flare": ["pathfinder-monster-core-2", "anguished-flame"], "Death-Stealing Gaze": ["pathfinder-monster-core", "vrolikai"], "Paralyzing Gaze": ["pfs-season-6-bestiary/6-19", "hatched-shemhazian"] };
const realItem = (name) => JSON.parse(readFileSync(`${data.packsDir}/${PACKS[name][0]}/${PACKS[name][1]}.json`, "utf8")).items.find((i) => i.name === name);

let api;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(raw) }));
  api = await import("../scripts/dungeon-combat.mjs");
});

/** A Foundry Collection of combatants: iterable, with get(). */
class Combatants extends Map {
  constructor(list) { super(list.map((c) => [c.id, c])); }
  [Symbol.iterator]() { return this.values(); }
}

function setup({ aura = "Solar Flare", degree = 1, creatureTraits = ["humanoid"], solar = true, gx = 6, activeGm = true } = {}) {
  installGlobals();
  vi.spyOn(console, "error").mockImplementation(() => {});
  globalThis.game.users = { activeGM: { isSelf: activeGm } };
  globalThis.game.i18n = { format: (key) => key, localize: (k) => k };
  class DamageRoll {
    constructor(formula) { this.formula = formula; this.total = 7; }
    async evaluate() { return this; }
    async alter() { return this; }
  }
  globalThis.CONFIG = { ...globalThis.CONFIG, Dice: { rolls: [DamageRoll] } };
  const item = { ...structuredClone(realItem(aura)), type: "action", id: "aura1" };
  const flags = { dungeonSlot: "slot-1" };
  const made = [];
  const token = (x) => ({ id: `t${x}`, x: x * 100, y: 0, width: 1, height: 1 });
  const bearer = {
    id: "bearer", name: "Bearer", isDefeated: false, token: token(0),
    actor: { id: "bearerActor", name: "Bearer", type: "npc", traits: new Set(["demon"]), system: { traits: { value: ["demon"] } }, rollOptions: { all: { "solar-flare": solar } }, itemTypes: { action: [item] }, items: [item] },
  };
  const creature = {
    id: "hero", name: "Hero", isDefeated: false, token: token(gx), getFlag: () => undefined,
    actor: {
      id: "heroActor", name: "Hero", type: "character", traits: new Set(creatureTraits), system: { traits: { value: creatureTraits }, attributes: { hp: { value: 30, max: 30 } } },
      conditions: [], itemTypes: { effect: [], action: [] }, items: [], attributes: { immunities: [] },
      saves: { fortitude: { mod: 10, roll: vi.fn(async () => ({ degreeOfSuccess: degree, total: 20, dice: [{ total: 10 }] })) } },
      getCondition: () => null,
      increaseCondition: vi.fn(async (slug) => { const m = { slug, setFlag: vi.fn(async () => {}) }; made.push(m); return m; }),
      applyDamage: vi.fn(async () => {}),
    },
  };
  const combatants = new Combatants([bearer, creature]);
  const combat = {
    id: "cmb", round: 2, turn: 3, turns: [bearer, creature], scene: { grid: { size: 100, distance: 5 }, tokens: [] },
    combatants, previous: { combatantId: "hero" },
    getFlag: (_m, k) => flags[k], setFlag: vi.fn(async (_m, k, v) => { flags[k] = v; }),
  };
  bearer.combat = combat;
  creature.combat = combat;
  return { bearer, creature, combat, made, flags, item };
}

describe.skipIf(data.missing)("aura own saves at the end of a turn (#2145), through the real dungeon-combat", () => {
  beforeEach(() => { vi.restoreAllMocks(); });

  it("Solar Flare: the real save at DC 33, the full 2d6 fire on a failure, Dazzled flagged with its source and timed", async () => {
    const s = setup();
    await api.runAuraOwnSaves(s.combat, { turn: 3 });
    const roll = s.creature.actor.saves.fortitude.roll;
    expect(roll).toHaveBeenCalledTimes(1);
    expect(roll.mock.calls[0][0].dc).toEqual({ value: 33 });
    expect(s.creature.actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(s.creature.actor.applyDamage.mock.calls[0][0]).toMatchObject({ outcome: "failure", damage: { formula: "2d6[fire]" } });
    expect(s.creature.actor.increaseCondition).toHaveBeenCalledWith("dazzled");
    const [dazzled] = s.made;
    expect(dazzled.setFlag).toHaveBeenCalledWith(MODULE_ID, "sourceFamily", "solarFlare");
    expect(dazzled.setFlag).toHaveBeenCalledWith(MODULE_ID, "sourceActorId", "bearerActor");
    expect(s.flags.npcAbilityExpiry).toEqual([expect.objectContaining({ targetId: "hero", conditionSlug: "dazzled", source: "Solar Flare" })]);
    expect(globalThis.ChatMessage.create).toHaveBeenCalledWith(expect.objectContaining({ content: "PF2EDC.Dungeon.Combat.AuraOwnSaveChat" }));
  });

  it("a second call for the same turn end does not roll again", async () => {
    const s = setup();
    await api.runAuraOwnSaves(s.combat, { turn: 3 });
    await api.runAuraOwnSaves(s.combat, { turn: 3 });
    expect(s.creature.actor.saves.fortitude.roll).toHaveBeenCalledTimes(1);
  });

  it("Paralyzing Gaze on a critical failure: Slowed 1 and Paralyzed, each flagged paralyzingGaze", async () => {
    const s = setup({ aura: "Paralyzing Gaze", degree: 0 });
    await api.runAuraOwnSaves(s.combat, { turn: 3 });
    expect(s.creature.actor.increaseCondition.mock.calls.map((c) => c[0])).toEqual(["slowed", "paralyzed"]);
    for (const m of s.made) expect(m.setFlag).toHaveBeenCalledWith(MODULE_ID, "sourceFamily", "paralyzingGaze");
    expect(s.creature.actor.applyDamage).not.toHaveBeenCalled();
  });

  it("Death-Stealing Gaze: Drained 1 flagged deathStealingGaze; a demon is skipped", async () => {
    const hit = setup({ aura: "Death-Stealing Gaze" });
    await api.runAuraOwnSaves(hit.combat, { turn: 3 });
    expect(hit.creature.actor.increaseCondition).toHaveBeenCalledWith("drained", { value: 1 });
    expect(hit.made[0].setFlag).toHaveBeenCalledWith(MODULE_ID, "sourceFamily", "deathStealingGaze");
    const demon = setup({ aura: "Death-Stealing Gaze", creatureTraits: ["demon"] });
    await api.runAuraOwnSaves(demon.combat, { turn: 3 });
    expect(demon.creature.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("nothing runs without a turn change, for a non-GM client, outside the radius or with Solar Flare toggled off", async () => {
    const none = setup();
    await api.runAuraOwnSaves(none.combat, {});
    expect(none.creature.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    const player = setup({ activeGm: false });
    await api.runAuraOwnSaves(player.combat, { turn: 3 });
    expect(player.creature.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    const far = setup({ gx: 8 });
    await api.runAuraOwnSaves(far.combat, { turn: 3 });
    expect(far.creature.actor.saves.fortitude.roll).not.toHaveBeenCalled();
    const off = setup({ solar: false });
    await api.runAuraOwnSaves(off.combat, { turn: 3 });
    expect(off.creature.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });

  it("the previous combatant falls back to nothing when it is unknown", async () => {
    const s = setup();
    s.combat.previous = null;
    await api.runAuraOwnSaves(s.combat, { turn: 3 });
    expect(s.creature.actor.saves.fortitude.roll).not.toHaveBeenCalled();
  });
});
