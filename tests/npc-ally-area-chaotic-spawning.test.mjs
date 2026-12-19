import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { executeNpcSelfCandidate, seedRestrictedExtraActions } from "../scripts/dungeon-combat.mjs";
import { validateAllyAreaTable, setAllyAreaTable, allyAreaEntryFor, descriptorFromEntry } from "../scripts/npc-ally-area-table.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { restrictedExtraFlag, withRestrictedExtra } from "../scripts/hear-and-understand.mjs";
import { extraActionPermits } from "../scripts/agent-candidates.mjs";
import { installGlobals, makeCombatant, makeCombat, MODULE_ID } from "./helpers/feat-execution-fixture.mjs";

// #1967: Chaotic Spawning (Vescavor Queen, Monster Core) through #1758's ally-area table: the pack's own
// "Effect: Chaotic Spawning" (Huge, in-memory Quickened, 1 minute) on every unaffected vescavor swarm within
// 100 ft, stamped with the recurring named-restriction flag. Real pf2e 8.7.2 item, effect and swarms
// (tests/fixtures/npc-ally-area-slice.json).
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const slice = load("tests/fixtures/npc-ally-area-slice.json");
const { entries } = validateAllyAreaTable(load("data/npc-ally-area-effects.json"));
const real = slice.entries.find((f) => f.name === "Chaotic Spawning");
const EFFECT_ID = "jhPkOUdLPSQ46vkU";
const entry = entries.find((e) => e.name === "Chaotic Spawning");
const FLAG = { restrictTo: [], restrictToActions: ["Ravenous Bites"], recurring: true };

describe("the entry (8.7.2)", () => {
  it("is pinned to the real queen text, 3 actions, 100 ft, the queen not included, the pack effect, and names the two swarms", () => {
    expect(entry).toMatchObject({
      key: "ally-area|chaotic-spawning", cost: 3, distanceFeet: 100, includeSelf: false, descriptionHash: "01a6e914d654d8",
      effectUuid: `Compendium.pf2e.bestiary-effects.Item.${EFFECT_ID}`, restrictedExtra: { restrictToActions: ["Ravenous Bites"] },
      filters: [{ type: "nameMatches", value: ["Vescavor Swarm", "Damned Vescavor Swarm", "ksJuhQGIyTejZYWS", "Kz35FBcrdy5ej0Lr"] }], // #2468: + the two pack ids
    });
    expect(descriptionHash(real.item.system.description.value)).toBe(entry.descriptionHash);
    expect(real.item.system.actions.value).toBe(3);
    expect(allyAreaEntryFor(real.item, entries)).toBe(entry);
  });
  it("a changed text, another name or no table drops it", () => {
    const changed = real.item.system.description.value.replace("100 feet", "120 feet");
    expect(allyAreaEntryFor({ ...real.item, system: { ...real.item.system, description: { value: changed } } }, entries)).toBeNull();
    expect(allyAreaEntryFor({ ...real.item, name: "Chaotic Spawning!" }, entries)).toBeNull();
    expect(allyAreaEntryFor(real.item, [])).toBeNull();
  });
  it("both reviewed swarms really carry a 1-action Ravenous Bites and the generic swarm trait", () => {
    for (const f of slice.ravenousBites) {
      expect(f.item.system.actions.value, f.actors[0]).toBe(1);
      const a = Object.entries(slice.actors).find(([k]) => k.startsWith(`${f.actors[0]} (`))[1];
      expect(a.traits, f.actors[0]).toContain("swarm");
    }
    expect(slice.actors["Vescavor Queen (pathfinder-monster-core)"].traits).not.toContain("swarm");
  });
  it("the descriptor carries the restriction", () => {
    expect(descriptorFromEntry(entry).params.restrictedExtra).toEqual({ restrictToActions: ["Ravenous Bites"] });
  });
});

describe("the recurring flag helpers (pure)", () => {
  it("restrictedExtraFlag is the recurring named flag", () => {
    expect(restrictedExtraFlag({ restrictToActions: ["Ravenous Bites"] })).toEqual(FLAG);
  });
  it("withRestrictedExtra merges the flag beside agentSelfEffect, keeps the rest and never mutates; no restriction leaves the source as is", () => {
    const source = { name: "E", flags: { [MODULE_ID]: { agentSelfEffect: true }, other: { a: 1 } }, system: { rules: [] } };
    const out = withRestrictedExtra(source, { restrictToActions: ["Ravenous Bites"] });
    expect(out.flags[MODULE_ID]).toEqual({ agentSelfEffect: true, restrictedQuickened: FLAG });
    expect(out.flags.other).toEqual({ a: 1 });
    expect(source.flags[MODULE_ID]).toEqual({ agentSelfEffect: true });
    expect(withRestrictedExtra(source, undefined)).toBe(source);
  });
});

/* ---- execution ---- */
beforeEach(() => {
  installGlobals();
  globalThis.game.settings = { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : undefined) };
  const docs = {};
  for (const [id, e] of Object.entries(slice.effects)) {
    docs[`Compendium.pf2e.bestiary-effects.Item.${id}`] = {
      slug: e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, ""),
      name: e.name,
      system: { rules: e.rules, duration: e.duration },
      toObject() {
        return { _id: "orig", name: this.name, type: "effect", system: { rules: structuredClone(this.system.rules), duration: { ...e.duration } } };
      },
    };
  }
  globalThis.fromUuid = vi.fn(async (uuid) => docs[uuid] ?? null);
  setAllyAreaTable(entries);
});
afterEach(() => setAllyAreaTable(null));

function realItem(id = "cs1") {
  return { ...structuredClone(real.item), id, slug: null, uuid: `Actor.queen.Item.${id}`, getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
}

// The queen's side has disposition -1, the other side +1.
function member(id, gx, gy, { disposition = -1, name = id, traits = ["fiend", "swarm", "unholy"], effects = [], slug } = {}) {
  const c = makeCombatant({ id, gx, gy, disposition });
  const a = c.actor;
  a.name = name;
  if (slug) a.slug = slug;
  a.system.traits.value = traits;
  a.system.details = { level: { value: 5 } };
  a.system.attributes.hp = { value: 10, max: 20 };
  a.attributes.immunities = [];
  a.conditions = [];
  a.flags = {};
  a.itemTypes.effect = effects;
  return c;
}

function setup(item, { allies = [], foes = [] } = {}) {
  const queen = member("queen", 1, 1, { name: "Vescavor Queen", traits: ["fiend", "unholy"] });
  queen.actor.itemTypes.action = [item];
  queen.actor.items = [item];
  const combat = makeCombat(queen, [...allies, ...foes], { picks: [], actionsRemaining: 3, width: 40 });
  combat.turns = [queen, ...allies, ...foes];
  return { queen, combat };
}
const run = (combat, queen, item) => executeNpcSelfCandidate(combat, queen, { type: "npcSelf", family: "allyEffectArea", itemId: item.id });
const created = (c) => c.actor.createEmbeddedDocuments.mock.calls.flatMap(([, docs]) => docs);

describe("Chaotic Spawning gives the effect to the vescavor swarms in 100 ft only", () => {
  it("reaches both swarm names (compendium shape and a suffixed world copy with its slug), not the queen, another swarm, a foe or one at 105 ft", async () => {
    const item = realItem();
    const swarm = member("swarm", 3, 1, { name: "Vescavor Swarm" });
    const damned = member("damned", 4, 1, { name: "Damned Vescavor Swarm" });
    const copy = member("copy", 5, 1, { name: "Vescavor Swarm 2", slug: "vescavor-swarm" });
    const edge = member("edge", 21, 1, { name: "Vescavor Swarm" }); // 100 ft
    const far = member("far", 22, 1, { name: "Vescavor Swarm" }); // 105 ft
    const spider = member("spider", 6, 1, { name: "Spider Swarm" });
    const foe = member("foe", 7, 1, { name: "Vescavor Swarm", disposition: 1 });
    const { queen, combat } = setup(item, { allies: [swarm, damned, copy, edge, far, spider], foes: [foe] });
    const r = await run(combat, queen, item);
    expect(r).toMatchObject({ performed: true, tone: "success" });
    for (const c of [swarm, damned, copy, edge]) expect(created(c), c.id).toHaveLength(1);
    for (const c of [queen, far, spider, foe]) expect(created(c), c.id).toHaveLength(0);
  });
  it("each created effect is the pack's own, tagged for cleanup, with the recurring named restriction", async () => {
    const item = realItem();
    const swarm = member("swarm", 3, 1, { name: "Vescavor Swarm" });
    const { queen, combat } = setup(item, { allies: [swarm] });
    await run(combat, queen, item);
    const [doc] = created(swarm);
    expect(doc).toMatchObject({
      name: "Effect: Chaotic Spawning",
      flags: { [MODULE_ID]: { agentSelfEffect: true, restrictedQuickened: FLAG } },
      system: { rules: [{ key: "CreatureSize", value: "huge" }, { inMemoryOnly: true, key: "GrantItem", uuid: "Compendium.pf2e.conditionitems.Item.Quickened" }], duration: { unit: "minutes", value: 1 } },
    });
    expect(doc.system.context.origin.actor).toBe("Actor.queen");
    expect(doc.system.context.target.actor).toBe("Actor.swarm");
  });
  it("the flagged effect then seeds the swarm's extra action every round, for Ravenous Bites only", async () => {
    const item = realItem();
    const swarm = member("swarm", 3, 1, { name: "Vescavor Swarm" });
    const { queen, combat } = setup(item, { allies: [swarm] });
    await run(combat, queen, item);
    const [doc] = created(swarm);
    swarm.actor.itemTypes.effect = [{ slug: "effect-chaotic-spawning", flags: doc.flags }]; // live shape: flags on the Item
    for (const round of [1, 2, 3]) {
      const c = { round, turn: 2, combatants: [swarm] };
      const [extra] = seedRestrictedExtraActions(c, "swarm", { extraActions: [] }).extraActions;
      expect(extra).toMatchObject({ count: 1, restrictToActions: ["Ravenous Bites"], expiresAt: { round, turn: 2 } });
      expect(extraActionPermits(extra, { type: "npcAbility", name: "Ravenous Bites", cost: 1 })).toBe(true);
      expect(extraActionPermits(extra, { type: "strike", cost: 1 })).toBe(false);
    }
  });
  it("skips a swarm that already carries the effect (by slug, or by this item as origin) and spends nothing when none is left", async () => {
    const item = realItem();
    const bySlug = member("bySlug", 3, 1, { name: "Vescavor Swarm", effects: [{ slug: "effect-chaotic-spawning" }] });
    const byOrigin = member("byOrigin", 4, 1, { name: "Damned Vescavor Swarm", effects: [{ slug: "x", system: { context: { origin: { item: item.uuid } } } }] });
    const fresh = member("fresh", 5, 1, { name: "Vescavor Swarm" });
    const { queen, combat } = setup(item, { allies: [bySlug, byOrigin, fresh] });
    await run(combat, queen, item);
    expect([bySlug, byOrigin, fresh].map((c) => created(c).length)).toEqual([0, 0, 1]);
    const again = setup(item, { allies: [member("a", 3, 1, { name: "Vescavor Swarm", effects: [{ slug: "effect-chaotic-spawning" }] })] });
    expect(await run(again.combat, again.queen, item)).toMatchObject({ performed: false });
    expect(item.toMessage).toHaveBeenCalledTimes(1);
  });
  it("one failing creation never stops the others and adds a GM note", async () => {
    const item = realItem();
    const a = member("a", 3, 1, { name: "Vescavor Swarm" });
    const b = member("b", 4, 1, { name: "Vescavor Swarm" });
    a.actor.createEmbeddedDocuments = vi.fn(async () => { throw new Error("boom"); });
    const { queen, combat } = setup(item, { allies: [a, b] });
    const r = await run(combat, queen, item);
    expect(r.performed).toBe(true);
    expect(created(b)).toHaveLength(1);
    expect(r.gmNote).toContain("a");
  });
  it("another table entry's effect (Scraping Clamor) carries no restricted-Quickened flag", async () => {
    const clamor = slice.entries.find((f) => f.name === "Scraping Clamor");
    const item = { ...structuredClone(clamor.item), id: "sc", slug: null, uuid: "Actor.queen.Item.sc", getOriginData: () => ({ rollOptions: [] }), update: vi.fn(async () => {}), toMessage: vi.fn(async () => {}) };
    const ally = member("ally", 3, 1, { name: "Bystander", traits: ["humanoid"] });
    const { queen, combat } = setup(item, { allies: [ally] });
    await run(combat, queen, item);
    expect(created(ally)[0].flags[MODULE_ID]).toEqual({ agentSelfEffect: true, endsWithCombat: true });
  });
});
