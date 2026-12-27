// @vitest-environment jsdom
// #3336: the applyDamage-wrapper path (a human PC's damage card on the Cascader): Energy Ward is created BEFORE pf2e applies the damage.
// Harness shapes copied from tests/reaction-intercept-damage.test.mjs (live shapes checked there against pf2e 8.7.2): the card's args carry a
// DamageRoll with a numeric `total` and `instances` (type, total), `item.actor` the attacker, a Set of rollOptions.
import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import { checkPf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import * as mod from "../scripts/reaction-intercept.mjs";
import { ENERGY_WARD_EFFECT_UUID } from "../scripts/triggering-damage-type.mjs";

const check = checkPf2eDataDir();
if (!check.ok) throw new Error(check.reason);
const CASCADER = JSON.parse(readFileSync(`${check.packsDir}/blood-lords-bestiary/book-5-a-taste-of-ashes/facetbound-cascader.json`, "utf8"));
const EFFECT = JSON.parse(readFileSync(`${check.packsDir}/bestiary-effects/effect-energy-ward.json`, "utf8"));
const GRID = 100;

function installStubs() {
  // live: foundry.utils.mergeObject merges plain objects recursively (applyBestiaryEffect merges the module flags into the source's)
  const merge = (a, b) => { for (const [k, v] of Object.entries(b)) a[k] = v && typeof v === "object" && !Array.isArray(v) && a[k] && typeof a[k] === "object" ? merge(a[k], v) : v; return a; };
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => s, mergeObject: merge } };
  globalThis.ChatMessage = { create: async () => ({}), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.ui = { notifications: { warn: vi.fn() } };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (key, data) => `${key}|${JSON.stringify(data)}`, localize: (key) => key },
    messages: { contents: [], get() { return null; } },
    combats: { contents: [], get() { return null; } },
    actors: { party: { members: [{ id: "pc-actor" }] } },
    settings: { get: (_m, key) => (key === "reactionInterception" ? true : ({ movementStepDelayMs: 0, agentServiceUrl: "", dungeonRuns: {} })[key]) },
    packs: { get: () => ({ getIndex: async () => [{ _id: EFFECT._id, name: EFFECT.name }], getDocument: async () => ({ toObject: () => structuredClone(EFFECT) }) }) },
    system: { version: "8.7.2" },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
  mod.resetInterceptionState({ verified: true });
}

function creature({ id, x, y, disposition, items = [], agentControlled, actorId, hasPlayerOwner = false, type = "npc" }) {
  const flags = { agentControlled };
  const created = [];
  return {
    id, name: id, tokenId: `${id}-token`, isDefeated: false,
    token: { id: `${id}-token`, uuid: `Token.${id}`, x, y, width: 1, height: 1, disposition, move: async function (c) { Object.assign(this, c); } },
    getFlag: (_m, key) => flags[key],
    actor: {
      id: actorId, uuid: `Actor.${actorId}`, type, level: 16, items, itemTypes: { effect: [] }, conditions: [], hasPlayerOwner, hasCondition: () => false, attributes: { shield: null },
      system: { details: { level: { value: 16 } }, actions: [], attributes: { hp: { value: 200 } }, movement: { speeds: { land: { value: 30 } } } },
      applyDamage: async () => {},
      createEmbeddedDocuments: async (_t, docs) => { created.push(...docs); return docs.map((d, i) => ({ id: `fx${i}`, ...d })); },
      deleteEmbeddedDocuments: async () => [],
    },
    created,
  };
}

function scene() {
  const wardItem = structuredClone(CASCADER.items.find((i) => i.name === "Energy Ward"));
  const cascader = creature({ id: "casc", x: 100, y: 100, disposition: -1, items: [wardItem], agentControlled: true, actorId: "casc-actor" });
  const pc = creature({ id: "pc", x: 100, y: 0, disposition: 1, agentControlled: false, actorId: "pc-actor", hasPlayerOwner: true, type: "character" });
  const flags = { dungeonSlot: 1 };
  const combat = {
    id: "combat1", round: 1, turn: 0, started: true,
    combatants: Object.assign([pc, cascader], { get: (id) => [pc, cascader].find((c) => c.id === id) }),
    combatant: null,
    scene: { id: "scene1", grid: { size: GRID, distance: 5 }, tokens: [] },
    getFlag: (_m, key) => flags[key],
    setFlag: async (_m, key, value) => { flags[key] = value; },
    flags,
  };
  game.combats.contents.push(combat);
  return { cascader, pc, combat };
}
const roll = (...instances) => ({ total: instances.reduce((s, i) => s + i.total, 0), instances });
const args = (pc, damage) => ({ damage, token: { id: "casc-token" }, item: { type: "weapon", actor: pc.actor }, skipIWR: false, rollOptions: new Set(["origin:item:type:weapon"]), shieldBlockRequest: false, outcome: "success" });
const wardSelection = (c) => c.created.map((s) => s.system?.rules?.find((r) => r.key === "ChoiceSet")?.selection);

describe("interceptDamage and Energy Ward (#3336)", () => {
  beforeEach(() => installStubs());

  it("a fire damage card: the ward effect is created set to fire and the reaction is spent; the damage args are untouched (pf2e resists it)", async () => {
    const { cascader, pc, combat } = scene();
    const damage = roll({ type: "fire", total: 20 });
    const out = await mod.interceptDamage(cascader.actor, args(pc, damage));
    expect(wardSelection(cascader)).toEqual(["fire"]);
    expect(cascader.created[0]._stats.compendiumSource).toBe(ENERGY_WARD_EFFECT_UUID);
    expect(combat.flags.reactionUsed).toEqual({ casc: 1 });
    expect(out?.damage ?? damage).toBe(damage); // never subtracted by the module
    expect(out?.shieldBlockRequest).toBeUndefined();
  });
  it("fire plus poison: the larger amount", async () => {
    const { cascader, pc } = scene();
    await mod.interceptDamage(cascader.actor, args(pc, roll({ type: "fire", total: 4 }, { type: "poison", total: 9 })));
    expect(wardSelection(cascader)).toEqual(["poison"]);
  });
  it("a slashing-only card creates nothing and spends nothing", async () => {
    const { cascader, pc, combat } = scene();
    await mod.interceptDamage(cascader.actor, args(pc, roll({ type: "slashing", total: 20 })));
    expect(cascader.created).toEqual([]);
    expect(combat.flags.reactionUsed).toBeUndefined();
  });
  it("a plain-number damage (an HP-bar edit shape) offers nothing", async () => {
    const { cascader, pc } = scene();
    await mod.interceptDamage(cascader.actor, args(pc, 12));
    expect(cascader.created).toEqual([]);
  });
});
