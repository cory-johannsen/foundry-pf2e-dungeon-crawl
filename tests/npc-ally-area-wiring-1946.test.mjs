import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable } from "../scripts/npc-ally-area-table.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1946 wiring: the REAL vocabulary builder, target resolver and executor. Stay in the Fight! buffs exactly the allies carrying the user's own
// Inspiring Aura effect (live shape: an effect item in actor.itemTypes.effect with flags.pf2e.aura = { slug, origin, removeOnExit }, origin the
// aura source's actor uuid); Prepare Fangs buffs the user and the allies within 30 feet with the counter badge the text names.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));
const STAY = "0c3868cf5ad899";
const FANGS = { enforcer: ["02adefba5a59a3", 3], oppressor: ["0cb5e6addc24ed", 4], usurper: ["0a1c3f8f11d632", 2] };

beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  globalThis.Roll = class {
    constructor(formula) { this.formula = formula; }
    async evaluate() { this.total = 5; return this; }
    async toMessage() {}
  };
  const docs = {};
  for (const [id, e] of Object.entries(slice.effects)) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
      slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""), name: e.name, system: { rules: e.rules, duration: e.duration },
      toObject() { return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...e.duration }, ...(e.badge ? { badge: { ...e.badge } } : {}) } }; },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

const itemOf = (hash, id, patch = (t) => t) => {
  const f = slice.entries.find((x) => x.descriptionHash === hash);
  const item = structuredClone(f.item);
  item.system.description.value = patch(item.system.description.value);
  return { ...item, id, slug: null, uuid: `Actor.npc.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
};
function creature(id, gx, gy, { disposition = -1 } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition, actions: [] });
  c.actor.flags = {};
  c.actor.system.details = { level: { value: 5 } };
  return c;
}
const aura = (origin, slug = "inspiring-aura") => ({ id: `aura-${origin}`, name: "Effect: Inspiring Aura", type: "effect", flags: { pf2e: { aura: { slug, origin, removeOnExit: true } } } });
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, d]) => d);
const sceneOf = (npc, others) => {
  const combat = makeCombat(npc, others, { picks: [], actionsRemaining: 3, width: 40 });
  combat.turns = [npc, ...others];
  return combat;
};
const withItem = (npc, item) => {
  npc.actor.itemTypes.action = [item];
  npc.actor.items = [item];
};

describe("Stay in the Fight!: only the allies carrying the user's own Inspiring Aura (#1946)", () => {
  const setup = (patch) => {
    const item = itemOf(STAY, "sf1", patch);
    const npc = creature("npc", 1, 1);
    withItem(npc, item);
    npc.actor.itemTypes.effect.push(aura("Actor.npc")); // the bearer's own aura effect (includesSelf): not an ally, so not buffed
    const inAura = creature("inAura", 3, 1);
    inAura.actor.itemTypes.effect.push(aura("Actor.npc"));
    const inAura2 = creature("inAura2", 4, 1); // a second ally in the aura; itemTypes.effect is an Array on live actors
    inAura2.actor.itemTypes.effect.push(aura("Actor.npc"));
    const bystander = creature("bystander", 5, 1); // in range, no aura effect
    const otherBearer = creature("otherBearer", 6, 1); // another Standard Bearer's Inspiring Aura
    otherBearer.actor.itemTypes.effect.push(aura("Actor.someoneElse"));
    const unreadable = creature("unreadable", 7, 1); // an effect of the right name with no aura flag (compendium shape)
    unreadable.actor.itemTypes.effect.push({ id: "x", name: "Effect: Inspiring Aura", type: "effect", system: { slug: "inspiring-aura" } });
    const foe = creature("foe", 20, 1, { disposition: 1 });
    foe.actor.itemTypes.effect.push(aura("Actor.npc"));
    const all = [inAura, inAura2, bystander, otherBearer, unreadable, foe];
    return { item, npc, all, combat: sceneOf(npc, all) };
  };
  const offerOf = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.slug === "stay-in-the-fight");

  it("is offered for exactly the aura-carrying allies, and applies the TempHP effect once to each and to nobody else", async () => {
    const { npc, all, combat } = setup();
    const offer = await offerOf(combat);
    expect(offer).toMatchObject({ family: "allyEffectArea", cost: 2 });
    expect(offer.affectedIds).toEqual(["inAura", "inAura2"]);
    const r = await executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: "sf1" });
    expect(r.performed).toBe(true);
    for (const id of ["inAura", "inAura2"]) {
      const docs = created(all.find((c) => c.id === id));
      expect(docs, id).toHaveLength(1);
      expect(docs[0].name).toBe("Effect: Stay in the Fight!");
      expect(docs[0].system.rules).toEqual([{ key: "TempHP", value: 10 }]); // pf2e applies the rule when the effect item is created (events.onCreate)
      expect(docs[0].system.duration).toMatchObject({ unit: "minutes", value: 1 });
      expect(docs[0].system.badge).toBeUndefined();
    }
    for (const c of [npc, ...all.filter((x) => !["inAura", "inAura2"].includes(x.id))]) expect(c.actor.createEmbeddedDocuments, c.id).not.toHaveBeenCalled();
  });
  it("applies temporary HP through the effect only: no separate temp HP write", async () => {
    const { npc, all, combat } = setup();
    for (const c of all) c.actor.update = vi.fn(async () => {});
    await executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: "sf1" });
    for (const c of all) expect(c.actor.update, c.id).not.toHaveBeenCalled();
  });
  it("is not offered when no ally carries the user's aura", async () => {
    const { combat, all } = setup();
    for (const c of all) c.actor.itemTypes.effect = [];
    expect(await offerOf(combat)).toBeUndefined();
  });
  it("a changed text disables the entry (hash mismatch): nothing is offered", async () => {
    const { combat } = setup((t) => t.replace("10 temporary Hit Points", "12 temporary Hit Points"));
    expect(await offerOf(combat)).toBeUndefined();
  });
  it("a creature with unreadable aura data on every ally buffs nobody", async () => {
    const { combat, all } = setup();
    for (const c of all) c.actor.itemTypes = { ...c.actor.itemTypes, effect: [{ name: "Effect: Inspiring Aura" }] };
    expect(await offerOf(combat)).toBeUndefined();
  });
});

describe.each(Object.entries(FANGS))("Prepare Fangs (%s) (#1946)", (who, [hash, n]) => {
  const setup = (patch) => {
    const item = itemOf(hash, "pf1", patch);
    const npc = creature("npc", 1, 1);
    withItem(npc, item);
    const near = creature("near", 5, 1); // 20 ft
    const edge = creature("edge", 7, 1); // 30 ft
    const far = creature("far", 12, 1); // 55 ft
    const foe = creature("foe", 4, 1, { disposition: 1 });
    const all = [near, edge, far, foe];
    return { npc, all, combat: sceneOf(npc, all) };
  };
  const offerOf = async (combat) => (await getPendingAgentTurn(combat)).npcSelfVocabulary.find((v) => v.slug === "prepare-fangs");

  it(`buffs the user and the allies within 30 feet with the counter at ${n}, for 1 round, flagged to end with the combat`, async () => {
    const { npc, all, combat } = setup();
    const offer = await offerOf(combat);
    expect(offer).toMatchObject({ family: "allyEffectArea", cost: 2 });
    expect(offer.affectedIds).toEqual(["npc", "near", "edge"]);
    const r = await executeNpcSelfCandidate(combat, npc, { type: "npcSelf", family: "allyEffectArea", itemId: "pf1" });
    expect(r.performed).toBe(true);
    for (const c of [npc, ...all.filter((x) => ["near", "edge"].includes(x.id))]) {
      const docs = created(c);
      expect(docs, c.id).toHaveLength(1);
      expect(docs[0].name).toBe("Effect: Prepare Fangs");
      expect(docs[0].system.badge).toEqual({ type: "counter", value: n });
      expect(docs[0].system.duration).toMatchObject({ unit: "rounds", value: 1 });
      expect(docs[0].system.rules).toEqual([{ damageType: "poison", key: "FlatModifier", selector: "dagger-damage", value: "@item.badge.value" }]);
      expect(docs[0].flags[MODULE_ID].agentSelfEffect, c.id).toBe(true);
      expect(docs[0].flags[MODULE_ID].endsWithCombat, c.id).toBe(true); // the existing combat-end sweep removes it (cleanupAgentSelfEffectsPass)
    }
    for (const id of ["far", "foe"]) expect(all.find((c) => c.id === id).actor.createEmbeddedDocuments, id).not.toHaveBeenCalled();
  });
  it("a changed text disables the entry", async () => {
    const { combat } = setup((t) => t.replace("30 feet", "40 feet"));
    expect(await offerOf(combat)).toBeUndefined();
  });
});
