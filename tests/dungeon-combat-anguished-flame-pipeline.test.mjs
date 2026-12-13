import { describe, it, expect, vi, beforeAll, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #1795 + #2145: the Anguished Flame end to end, starting from the REAL producer. The Solar Flare aura's own save runs
// through runAuraOwnSaves (the shipped data/npc-aura-save-table.json, the real item text from the pf2e pack, the real
// applyConditionWithReactions flagging), the Dazzled it leaves on the target is whatever that run wrote (never a hand-built
// flag), and then Focus Gaze on the same target runs through applyAgentDecision. Live shapes (pf2e 8.7.2, pf2e.mjs): an
// action item's `system.slug` is null in the pack and the `slug` getter returns it (line 46916), so the aura is found by
// name and text hash, never by slug; `actor.getRollOptions()` reads `actor.rollOptions[domain]` (line 34164); a condition
// item's flags are `flags["pf2e-dungeon-crawl"].sourceFamily / sourceActorId`, written by item.setFlag.
const data = checkPf2eDataDir();
const MODULE = "pf2e-dungeon-crawl";
const TABLE = readFileSync(new URL("../data/npc-aura-save-table.json", import.meta.url), "utf8");
const PACK = `${data.packsDir}/pathfinder-monster-core-2/anguished-flame.json`;
const packItem = (name) => JSON.parse(readFileSync(PACK, "utf8")).items.find((i) => i.name === name);
const G = 100;
const DEGREES = ["criticalFailure", "failure", "success", "criticalSuccess"];

class Combatants extends Map {
  constructor(list) { super(list.map((c) => [c.id, c])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
  filter(f) { return this.contents.filter(f); }
  find(f) { return this.contents.find(f); }
  some(f) { return this.contents.some(f); }
  map(f) { return this.contents.map(f); }
}

let api;
let damageRolls;
beforeAll(async () => {
  globalThis.fetch = vi.fn(async () => ({ ok: true, json: async () => JSON.parse(TABLE) }));
  api = await import("../scripts/dungeon-combat.mjs");
});

const flaggedItem = (slug, flags = {}) => {
  const item = { slug, value: null, flags: { [MODULE]: { ...flags } }, setFlag: vi.fn(async (_m, k, v) => { item.flags[MODULE][k] = v; }) };
  return item;
};

/** An Anguished Flame carrying the REAL Solar Flare and Focus Gaze items (pack JSON, `system.slug` null as on disk). */
function flame(id, x, { solar = true } = {}) {
  const wrap = (name, itemId) => ({ ...structuredClone(packItem(name)), id: itemId, _id: itemId, type: "action", slug: null, uuid: `Actor.${id}.Item.${itemId}`, img: "x.webp", update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) });
  const focus = wrap("Focus Gaze", `${id}-focus`);
  const aura = wrap("Solar Flare", `${id}-aura`);
  const actor = {
    id: `Actor.${id}`, type: "npc", level: 20, name: "Anguished Flame", conditions: [], items: [focus, aura],
    itemTypes: { weapon: [], action: [focus, aura], feat: [], effect: [] }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn(() => null), increaseCondition: vi.fn(async () => {}), createEmbeddedDocuments: vi.fn(async (_t, d) => d),
    uuid: `Actor.${id}`, traits: new Set(["elemental", "fire", "light"]), isImmuneTo: vi.fn(() => false),
    rollOptions: { all: { "solar-flare": solar } },
    getRollOptions(domains = []) { const out = []; for (const d of new Set(["all", ...domains])) for (const [k, v] of Object.entries(this.rollOptions[d] ?? {})) if (v) out.push(k); return out; },
    saves: {}, applyDamage: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}), update: vi.fn(async () => {}),
    system: { actions: [], traits: { size: { value: "lg" }, value: ["elemental", "fire", "light"] }, attributes: { hp: { value: 300, max: 300 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  focus.actor = actor; aura.actor = actor;
  const flags = { agentControlled: true };
  return { id, name: id, isDefeated: false, token: { id: `tok-${id}`, x: x * G, y: 0, disposition: -1, width: 1, height: 1, update: vi.fn(), move: vi.fn() }, getFlag: (_m, k) => flags[k], actor, focus };
}

function setup({ bearers = [flame("hag", 0)], conditions = [], saves = ["failure", "failure"] } = {}) {
  const queue = [...saves];
  const made = [];
  const pcActor = {
    type: "npc", level: 5, name: "Hero", conditions: [], items: [], itemTypes: { weapon: [], action: [], feat: [], effect: [], condition: conditions }, skills: {}, attributes: { immunities: [] },
    getCondition: vi.fn((slug) => conditions.find((c) => c.slug === slug) ?? null),
    increaseCondition: vi.fn(async (slug) => { const item = flaggedItem(slug); made.push(item); conditions.push(item); return item; }),
    createEmbeddedDocuments: vi.fn(async (_t, d) => d), uuid: "Actor.pc1", id: "pcActor", traits: new Set(["humanoid"]), isImmuneTo: vi.fn(() => false),
    saves: { fortitude: { mod: 10, roll: vi.fn(async () => ({ degreeOfSuccess: DEGREES.indexOf(queue.shift() ?? "success"), total: 20, dice: [{ total: 10 }] })) } },
    applyDamage: vi.fn(async () => {}), decreaseCondition: vi.fn(async () => {}), deleteEmbeddedDocuments: vi.fn(async () => {}),
    system: { actions: [], traits: { size: { value: "med" }, value: ["humanoid"] }, attributes: { hp: { value: 40, max: 40 } }, movement: { speeds: { land: { value: 30 } } } },
  };
  const pc = { id: "pc1", name: "pc1", isDefeated: false, token: { id: "tok-pc", x: G, y: 0, disposition: 1, width: 1, height: 1, update: vi.fn(), move: vi.fn() }, getFlag: (_m, k) => ({ agentControlled: true })[k], actor: pcActor };
  const cflags = { dungeonSlot: "slot-1" };
  const list = [...bearers, pc];
  const combat = {
    id: "combat-1", round: 1, turn: 0, combatant: bearers[0], combatants: new Combatants(list), turns: list, previous: { combatantId: "pc1" },
    getFlag: (_m, k) => cflags[k], setFlag: vi.fn(async (_m, k, v) => { cflags[k] = v; }),
    scene: { id: "s", grid: { size: G, distance: 5 }, width: 8 * G, height: 4 * G, walls: { contents: [] }, tokens: [], regions: [], createEmbeddedDocuments: vi.fn(async (_t, d) => d), deleteEmbeddedDocuments: vi.fn(async () => {}) },
  };
  for (const c of list) c.combat = combat;
  return { combat, pc, pcActor, made, conditions, cflags, bearers };
}

/** The aura's end-of-turn save (real producer), then Focus Gaze by `bearer` on the same target (real consumer). */
async function auraThenGaze(s, bearer = s.bearers[0]) {
  await api.runAuraOwnSaves(s.combat, { turn: 1 });
  const afterAura = s.pcActor.increaseCondition.mock.calls.map((c) => c[0]);
  s.cflags.agentTurnState = { combatantId: bearer.id, round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "npcAbility", slug: "focus-gaze", targetId: "pc1", rationale: "r" }], counter: 1 };
  s.combat.combatant = bearer;
  s.pcActor.increaseCondition.mockClear();
  await api.applyAgentDecision(s.combat, bearer.id, `npcAbility:${bearer.focus.id}:pc1`, "r");
  return { afterAura, afterGaze: s.pcActor.increaseCondition.mock.calls.map((c) => c[0]) };
}

beforeEach(() => {
  vi.restoreAllMocks();
  damageRolls = [];
  globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 }, WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 } };
  globalThis.foundry = { utils: {} };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => [{ id: "gm1" }] };
  class DamageRoll {
    constructor(f) { this.f = f; this.scale = 1; damageRolls.push(this); }
    async evaluate() { this.total = 7; return this; }
    async alter(mult) { const r = new DamageRoll(this.f); r.scale = mult; r.total = 7 * mult; return r; }
  }
  globalThis.CONFIG = { PF2E: { actionTraits: { concentrate: "x", divine: "x", visual: "x" } }, Dice: { rolls: [DamageRoll] } };
  globalThis.Roll = class { constructor(f) { this.f = f; } async evaluate() { this.total = 2; return this; } };
  globalThis.fromUuid = vi.fn(async () => null);
  globalThis.canvas = { templates: { get: () => ({ shape: { contains: () => true } }) } };
  globalThis.game = {
    i18n: { format: (k) => k, localize: (k) => k }, user: { isGM: true, flags: { pf2e: { settings: {} } }, update: vi.fn(async () => {}) }, users: { activeGM: { isSelf: true } },
    combats: { has: () => false }, messages: { contents: [] }, time: { worldTime: 1000 }, scenes: { viewed: { id: "s" } }, packs: new Map(),
  };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "debug").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe.skipIf(data.missing)("Solar Flare then Focus Gaze, from the real producer (#1795, #2145)", () => {
  it("the pack's Solar Flare has a null system.slug (so the aura is matched by name and hash, not slug)", () => {
    expect(packItem("Solar Flare").system.slug).toBeNull();
  });

  it("a Dazzled the aura applied counts as already Dazzled by solar flare: the failed Focus Gaze also Blinds", async () => {
    const s = setup({ saves: ["failure", "failure"] });
    const { afterAura, afterGaze } = await auraThenGaze(s);
    expect(afterAura).toEqual(["dazzled"]);
    expect(s.made[0].flags[MODULE]).toEqual({ sourceFamily: "solarFlare", sourceActorId: "Actor.hag" });
    expect(afterGaze).toContain("blinded");
  });

  it("an aura save that is passed leaves no Dazzled, so a failed Focus Gaze only Dazzles", async () => {
    const s = setup({ saves: ["success", "failure"] });
    const { afterAura, afterGaze } = await auraThenGaze(s);
    expect(afterAura).toEqual([]);
    expect(afterGaze).toEqual(["dazzled"]);
  });

  it("a Dazzled from another source (a spell, unflagged) does not count", async () => {
    const s = setup({ conditions: [flaggedItem("dazzled")], saves: ["success", "failure"] });
    const { afterGaze } = await auraThenGaze(s);
    expect(afterGaze).not.toContain("blinded");
  });

  it("a Dazzled from a DIFFERENT Anguished Flame's Solar Flare does not count", async () => {
    const hag = flame("hag", 0, { solar: true });
    const other = flame("other", 2, { solar: true });
    const s = setup({ bearers: [hag, other], saves: ["failure", "success", "failure"] });
    // The hero ends its turn between two flames; the first save (hag's aura) fails, hag's Dazzled is then removed so only the
    // other flame's Dazzled is on the hero before hag's Focus Gaze.
    hag.actor.rollOptions.all["solar-flare"] = false;
    await api.runAuraOwnSaves(s.combat, { turn: 1 });
    expect(s.made.map((m) => m.flags[MODULE].sourceActorId)).toEqual(["Actor.other"]);
    hag.actor.rollOptions.all["solar-flare"] = true;
    s.cflags.agentTurnState = { combatantId: "hag", round: 1, turn: 0, actionsRemaining: 3, mapIncrement: 0, maneuverPicks: [{ type: "npcAbility", slug: "focus-gaze", targetId: "pc1", rationale: "r" }], counter: 1 };
    s.combat.combatant = hag;
    s.pcActor.increaseCondition.mockClear();
    await api.applyAgentDecision(s.combat, "hag", `npcAbility:${hag.focus.id}:pc1`, "r");
    expect(s.pcActor.increaseCondition.mock.calls.map((c) => c[0])).not.toContain("blinded");
  });

  it("the live flag shape: reading the condition by the slug getter, flags under the module id", async () => {
    const s = setup({ saves: ["failure"] });
    await api.runAuraOwnSaves(s.combat, { turn: 1 });
    const [dazzled] = s.made;
    expect(dazzled.slug).toBe("dazzled");
    expect(Object.keys(dazzled.flags)).toEqual([MODULE]);
  });
});
