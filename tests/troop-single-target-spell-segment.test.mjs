// #4486 (live fail, 0.134.825): a single-target save spell (Gnome Bard's Daze) at a troop was OFFERED by the near segment's range, and the cast card named it, but the
// Will save and the damage landed on the LEAD segment: castSpellAndApplySave aimed the cast at the nearest seen segment (spellTargetToken) and then rolled the save and
// applied the damage through the combatant, whose own token and actor are the lead's. The target is now the near segment's VIEW (segmentViewOf), as the area spells
// already use. Troop shape: live (`tokens` repeats the own token then each segment; one base actor id in flags.pf2e.troop.id; each segment token has its OWN actor).
import { describe, it, expect, beforeEach } from "vitest";
import { castSpellAndApplySave } from "../scripts/dungeon-combat.mjs";

const G = 100;
const token = (id, gx, actor, { troop = false } = {}) => ({ id, x: gx * G, y: 0, width: 2, height: 2, disposition: -1, actor, flags: { pf2e: troop ? { troop: { id: "base-troop", linked: false } } : {} } });

function segmentActor(name, calls, outcome = "failure") {
  return {
    id: "base-troop", uuid: `Actor.${name}`, name, type: "npc",
    system: { traits: { value: ["troop"] }, attributes: { hp: { value: 120, thresholds: [{ hp: 80, segments: 3 }] } } },
    saves: { will: { dc: { value: 20 }, roll: async () => { calls.saves.push(name); globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } } }); } } },
    applyDamage: async (args) => { calls.damage.push({ name, token: args?.token?.id ?? null }); },
  };
}

function setup() {
  const calls = { saves: [], damage: [], cast: [] };
  const leadActor = segmentActor("lead-actor", calls);
  const nearActor = segmentActor("near-actor", calls);
  const lead = token("seg-lead", 10, leadActor, { troop: true });
  const near = token("seg-near", 3, nearActor, { troop: true });
  const flags = {};
  const troop = { id: "troop", name: "Giant Ant Army", isDefeated: false, token: lead, actor: leadActor, get tokens() { return [lead, lead, near]; }, getFlag: (_m, k) => flags[k] };
  const damage = { total: 5, alter: async (m) => ({ total: 5 * m }) };
  const spell = { id: "spell1", system: { damage: { d1: { type: "mental" } }, area: null }, damageKinds: new Set(["damage"]), rollDamage: async () => damage };
  const caster = {
    id: "bard", name: "Bard", token: token("bard-t", 0, null), isDefeated: false, getFlag: () => undefined,
    actor: { spellcasting: { contents: [{ id: "entry1", statistic: { dc: { value: 20 } }, cast: async (_s, opts) => { calls.cast.push(opts?.target?.document?.id ?? null); }, spells: { contents: [spell] } }] } },
  };
  const combat = { id: "c1", round: 1, scene: { grid: { size: G, distance: 5 }, walls: { contents: [] }, tokens: [] }, getFlag: () => undefined, combatants: [caster, troop] };
  caster.combat = combat;
  return { caster, troop, calls, combat };
}

beforeEach(() => {
  globalThis.foundry = { utils: {} };
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.ChatMessage = { create: async () => {} };
  globalThis.game = { user: { isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} }, i18n: { format: (k) => k }, messages: { contents: [] }, packs: { get: () => undefined }, settings: { get: () => 0 } };
});

describe("a single-target save spell at a troop: the save and the damage use the near segment", () => {
  it("the cast, the cast and the Will save name the near segment, not the lead; the damage stays on the troop's own HP pool", async () => {
    const { caster, troop, calls } = setup();
    await castSpellAndApplySave(caster, troop, "spell1", "entry1", "will");
    expect(calls.cast).toEqual(["seg-near"]);
    expect(calls.saves).toEqual(["near-actor"]);
    // damage lands on the combatant's OWN actor, the troop's single HP pool, by design (DAMAGE_VIA_SEGMENT_ACTOR = false, #2530), as for the area spells
    expect(calls.damage.map((d) => d.name)).toEqual(["lead-actor"]);
  });
  it("a non-troop target is unchanged: its own actor saves and takes the damage", async () => {
    const { caster, calls } = setup();
    const calls2 = { saves: [], damage: [] };
    const plainActor = segmentActor("plain", calls2);
    plainActor.system.traits.value = ["humanoid"]; delete plainActor.system.attributes.hp.thresholds;
    const plain = { id: "plain", name: "plain", isDefeated: false, token: token("plain-t", 3, plainActor), actor: plainActor, getFlag: () => undefined };
    await castSpellAndApplySave(caster, plain, "spell1", "entry1", "will");
    expect(calls.cast).toEqual(["plain-t"]);
    expect(calls2.saves).toEqual(["plain"]);
    expect(calls2.damage.map((d) => d.name)).toEqual(["plain"]);
  });
});
