import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash, validateProseEntry, validateProseTable } from "../scripts/npc-prose-table.mjs";
import { fireSourcesOnScene, fireSourcesInEmanation } from "../scripts/fire-sources.mjs";
import { createLinkedEffectOnSelf } from "../scripts/dungeon-combat.mjs";

// #1956: Inhale Light (Torcheater): consumes a light source in reach (1 action) or within 30 ft (2 actions);
// a non-magical flame goes out, a magical one is counteracted at rank 2 with +8, and only a success grants the rider.
const MID = "pf2e-dungeon-crawl";
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const RIDER = "Compendium.pf2e.bestiary-effects.Item.ANZPiu3eb3byDRUk";
const HTML = "<p>The torcheater sharply inhales to consume a source of light within its reach.</p>";
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const shipped = table.find((e) => e.key === "inhale-light|torcheater");

// The entry as shipped, but hashed against the test text (the shipped hash is pinned to the real pack text elsewhere).
const entry = () => ({
  ...structuredClone(shipped),
  fixture: { name: "Inhale Light", cost: 1, descriptionHash: descriptionHash(HTML) },
});

const torch = { id: "token:t1", kind: "torch", magical: false, lit: true, position: { x: 600, y: 500 }, width: 1, height: 1, tokenId: "t1" };
const magic = { id: "spell:s1", kind: "spellFire", magical: true, spellRank: 3, casterDc: 25, lit: true, position: { x: 700, y: 500 }, width: 1, height: 1 };

function setup({ near = [], inReach = null, reach = 5, rng, actions = 2, spellRank } = {}) {
  const item = { id: "i1", name: "Inhale Light", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const actor = { name: "Torcheater", type: "npc", level: 2, system: { attributes: { reach: { base: reach, manipulate: reach } }, details: { level: { value: 2 } } }, getFlag: () => undefined, items: new Map(), itemTypes: { effect: [] } };
  const combatant = { id: "c1", actor, token: { id: "tk" } };
  const reachIds = inReach ?? near.filter((s) => s.__reach).map((s) => s.id);
  const deps = {
    table: [entry()],
    actorActionItems: () => [item],
    actionItemSlug: () => "inhale-light",
    isAbilityRecharged: () => true,
    // the live dep is fireSourcesNear(combatant, feet): everything lit inside `feet`.
    fireSourcesNear: vi.fn((_c, feet) => (feet <= reach ? near.filter((s) => reachIds.includes(s.id)) : near)),
    extinguishFire: vi.fn(async () => ({ extinguished: true })),
    createLinkedEffect: vi.fn(async () => true),
    linkedEffectName: vi.fn(async () => "Effect: Inhale Light"),
    announce: vi.fn(async () => {}),
    rng,
  };
  void spellRank;
  return { item, actor, combatant, deps, combat: { scene: {} }, actions };
}
const vocab = (s) => buildNpcProseVocabulary(s.combat, s.combatant, s.actions, s.deps);
const candidateFor = (source, cost) => ({ type: "npcSelf", family: "prose", itemId: "i1", entryKey: "inhale-light|torcheater", mode: "on", fireId: source.id, cost });

describe("Inhale Light entry", () => {
  it("is shipped, valid, and pinned to the real Torcheater text", () => {
    expect(shipped).toBeTruthy();
    expect(validateProseEntry(shipped)).toEqual([]);
    expect(shipped.fixture).toEqual({ name: "Inhale Light", cost: 1, descriptionHash: "12f5beb7831f5e" });
    expect(shipped.steps).toEqual([{ op: "counteractLight", modifier: 8, rank: 2, farFeet: 30, farCost: 2, riderEffect: RIDER }]);
    expect(shipped.limitations.join(" ")).toMatch(/perceive/);
  });
  it("hashes the real pack item (pf2e 8.7.2)", () => {
    const real = JSON.parse(readFileSync(`${PACKS}/myth-speaker-bestiary/book-1-the-acropolis-pyre/torcheater.json`, "utf8"));
    const item = real.items.find((i) => i.name === "Inhale Light");
    expect(descriptionHash(item.system.description.value)).toBe(shipped.fixture.descriptionHash);
    expect(item.system.actions.value).toBe(shipped.fixture.cost);
  });
  it("the rider effect is the pack's own Effect: Inhale Light", () => {
    const eff = JSON.parse(readFileSync(`${PACKS}/bestiary-effects/effect-inhale-light.json`, "utf8"));
    expect(eff._id).toBe("ANZPiu3eb3byDRUk");
    expect(eff.name).toBe("Effect: Inhale Light");
  });
  it("a changed text drops the entry (hash drift)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const s = setup({ near: [{ ...torch, __reach: true }] });
    s.item.system.description.value = HTML + "<p>edited</p>";
    expect(vocab(s)).toEqual([]);
  });
  it("a bad step is dropped by the validator", () => {
    const bad = structuredClone(shipped);
    bad.steps[0].riderEffect = "nope";
    expect(validateProseTable([bad]).entries).toEqual([]);
  });
});

describe("Inhale Light candidates", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  it("offers a lit non-magical torch in reach at 1 action", () => {
    const out = vocab(setup({ near: [{ ...torch, __reach: true }] }));
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "npcSelf", family: "prose", cost: 1, entryKey: "inhale-light|torcheater", mode: "on", fireId: "token:t1", point: { x: 600, y: 500 } });
  });
  it("offers a resolvable magical fire 20 ft away at 2 actions, and not with only 1 action left", () => {
    const s = setup({ near: [magic], actions: 2 });
    expect(vocab(s)).toHaveLength(1);
    expect(vocab(s)[0].cost).toBe(2);
    const one = setup({ near: [magic], actions: 1 });
    expect(vocab(one)).toEqual([]);
  });
  it("does not offer: a magical fire with no DC or no rank, an unlit fire, an oversized non-magical fire", () => {
    const noDc = { ...magic, id: "spell:a", casterDc: undefined };
    const noRank = { ...magic, id: "spell:b", spellRank: undefined };
    const unlit = { ...torch, id: "token:u", lit: false, __reach: true };
    const big = { ...torch, id: "token:big", kind: "campfire", width: 2, height: 2, __reach: true };
    expect(vocab(setup({ near: [noDc, noRank, unlit, big] }))).toEqual([]);
  });
  it("does not offer a fire beyond 30 ft (the dep only returns sources within the asked distance)", () => {
    const s = setup({ near: [] });
    expect(vocab(s)).toEqual([]);
    expect(s.deps.fireSourcesNear).toHaveBeenCalledWith(s.combatant, 30);
  });
  it("reads the creature's reach from system.attributes.reach.base (a Large creature reaches 10 ft)", () => {
    const s = setup({ near: [{ ...torch, __reach: true }], reach: 10 });
    vocab(s);
    expect(s.deps.fireSourcesNear).toHaveBeenCalledWith(s.combatant, 10);
  });
  it("falls back to 5 ft when the reach is not a number", () => {
    const s = setup({ near: [{ ...torch, __reach: true }] });
    s.actor.system.attributes.reach = undefined;
    vocab(s);
    expect(s.deps.fireSourcesNear).toHaveBeenCalledWith(s.combatant, 5);
  });
  it("is hidden when the deps cannot see fires", () => {
    const s = setup({ near: [torch] });
    delete s.deps.fireSourcesNear;
    expect(vocab(s)).toEqual([]);
  });
});

describe("Inhale Light with the live registry shapes", () => {
  // The fire registry as the module builds it from a live scene: tokens as a Collection (iterates values),
  // a tagged token (flags plain object AND getFlag), an untagged torch light, and a placed fire spell Region.
  class FoundryCollection extends Map {
    constructor(docs) { super(docs.map((d) => [d.id, d])); }
    [Symbol.iterator]() { return this.values(); }
  }
  const tagged = { id: "tg", x: 600, y: 500, width: 1, height: 1, flags: { [MID]: { fireSource: { kind: "brazier", magical: true, spellRank: 3, casterDc: 25 } } }, light: { dim: 20, bright: 10 } };
  const taggedViaGetFlag = { id: "tg2", x: 700, y: 500, width: 1, height: 1, flags: {}, getFlag: (m, k) => (m === MID && k === "fireSource" ? { kind: "torch", magical: false } : undefined), light: { dim: 0, bright: 0 } };
  const scene = () => ({ id: "sc", grid: { size: 100, distance: 5 }, tokens: new FoundryCollection([tagged, taggedViaGetFlag]), tiles: new FoundryCollection([]), regions: new FoundryCollection([]), getFlag: () => undefined });
  const nearOf = (feet) => fireSourcesInEmanation(fireSourcesOnScene(scene()), { x: 500, y: 500, width: 1, height: 1 }, feet, { gridSize: 100, gridDistanceFt: 5 });

  it("a registry-built magical source (both numbers) and a getFlag-tagged torch are offered at 1 and 2 actions", () => {
    const s = setup({});
    s.deps.fireSourcesNear = (_c, feet) => nearOf(feet);
    const out = vocab(s);
    // the torch 2 squares away (10 ft) costs 2; the brazier next to the creature costs 1.
    expect(out.map((c) => [c.fireId, c.cost]).sort()).toEqual([["token:tg", 1], ["token:tg2", 2]]);
  });
});

describe("Inhale Light execution", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const run = (s, source, cost = 1) => executeNpcProseCandidate(s.combat, s.combatant, candidateFor(source, cost), s.deps);

  it("a non-magical torch is extinguished automatically and no rider is created", async () => {
    const s = setup({ near: [{ ...torch, __reach: true }] });
    const res = await run(s, torch);
    expect(res).toMatchObject({ performed: true, tone: "success" });
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "token:t1" }));
    expect(s.deps.createLinkedEffect).not.toHaveBeenCalled();
    expect(s.item.toMessage).toHaveBeenCalled();
  });

  it("a magical fire whose counteract succeeds is extinguished and the rider lasts 1 + its rank rounds (rank 3 -> 4)", async () => {
    const f = { ...magic, __reach: true };
    const s = setup({ near: [f], rng: () => 0.99 }); // natural 20 + 8 = 28 vs DC 25: success; rank 2 vs 3 ok
    const res = await run(s, f);
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "spell:s1" }));
    expect(s.deps.createLinkedEffect).toHaveBeenCalledWith(s.combatant, s.item, RIDER, { durationRounds: 4 });
  });

  it("a rank-1 fire gives a 2-round rider; a recast replaces an older rider found by source or name", async () => {
    const f = { ...magic, spellRank: 1, __reach: true };
    const s = setup({ near: [f], rng: () => 0.99 });
    const del = vi.fn(async () => {});
    s.actor.itemTypes.effect = [
      { name: "Effect: Inhale Light", _stats: { compendiumSource: RIDER }, flags: {}, delete: del },
      { name: "Effect: Inhale Light", flags: {}, delete: del }, // a name-only copy
      { name: "Effect: Other", flags: {}, delete: vi.fn() },
    ];
    await run(s, f);
    expect(del).toHaveBeenCalledTimes(2);
    expect(s.deps.createLinkedEffect).toHaveBeenCalledWith(s.combatant, s.item, RIDER, { durationRounds: 2 });
  });

  it("a failed counteract extinguishes nothing, creates no rider, reports the roll and still spends the action", async () => {
    const f = { ...magic, __reach: true };
    const s = setup({ near: [f], rng: () => 0 }); // natural 1
    const res = await run(s, f);
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).not.toHaveBeenCalled();
    expect(s.deps.createLinkedEffect).not.toHaveBeenCalled();
    expect(res.gmNote).toMatch(/counteract 9 vs DC 25/);
    expect(res.text).toMatch(/holds/);
  });

  it("a magical fire without a recorded DC or rank aborts unspent", async () => {
    const f = { ...magic, casterDc: undefined, __reach: true };
    const s = setup({ near: [f] });
    expect(await run(s, f)).toEqual({ performed: false });
    expect(s.item.toMessage).not.toHaveBeenCalled();
  });

  it("a source that is gone, unlit or out of 30 ft aborts unspent", async () => {
    const gone = setup({ near: [] });
    expect(await run(gone, torch)).toEqual({ performed: false });
    const unlit = setup({ near: [{ ...torch, lit: false, __reach: true }] });
    expect(await run(unlit, torch)).toEqual({ performed: false });
  });

  it("a far source (needs 2 actions) paid with a 1-action candidate aborts unspent", async () => {
    const s = setup({ near: [magic], rng: () => 0.99 }); // not in reach
    expect(await run(s, magic, 1)).toEqual({ performed: false });
    const ok = await run(s, magic, 2);
    expect(ok.performed).toBe(true);
  });

  it("a torch that cannot be put out (a hazard) aborts unspent with no rider", async () => {
    const s = setup({ near: [{ ...torch, __reach: true }] });
    s.deps.extinguishFire = vi.fn(async () => ({ extinguished: false, note: "adjudicate by hand" }));
    expect(await run(s, torch)).toEqual({ performed: false });
    expect(s.deps.createLinkedEffect).not.toHaveBeenCalled();
  });

  it("the counteract succeeded but the rider could not be created: the action is spent and the GM is told", async () => {
    const f = { ...magic, __reach: true };
    const s = setup({ near: [f], rng: () => 0.99 });
    s.deps.createLinkedEffect = vi.fn(async () => false);
    const res = await run(s, f);
    expect(res.performed).toBe(true);
    expect(res.gmNote).toMatch(/counteractLight/);
  });

  it("an NPC rank other than 2 is not used: the step's stated rank 2 is", async () => {
    // Level 12 NPC (rank 6 by level) still counteracts at the stated rank 2: rank-4 fire needs a critical success.
    const f = { ...magic, spellRank: 4, __reach: true };
    const s = setup({ near: [f], rng: () => 0.7 }); // natural 15 + 8 = 23 vs DC 25: failure (not crit): rank 4 > 2 -> not counteracted
    s.actor.system.details.level.value = 12;
    const res = await run(s, f);
    expect(s.deps.extinguishFire).not.toHaveBeenCalled();
    expect(res.performed).toBe(true);
  });
});

describe("createLinkedEffectOnSelf durationRounds", () => {
  const ID = "ANZPiu3eb3byDRUk";
  class FoundryCollection extends Map {
    constructor(entries) { super(entries.map((e) => [e._id, e])); }
    [Symbol.iterator]() { return this.values(); }
  }
  let created;
  beforeEach(() => {
    created = [];
    const entries = [{ _id: ID, name: "Effect: Inhale Light", type: "effect" }];
    const pack = {
      getIndex: async () => new FoundryCollection(entries),
      getDocument: async () => ({ id: ID, toObject: () => ({ _id: ID, name: "Effect: Inhale Light", type: "effect", system: { rules: [], duration: { expiry: "turn-start", sustained: false, unit: "rounds", value: 6 } }, flags: {} }) }),
    };
    globalThis.game = { packs: { get: (id) => (id === "pf2e.bestiary-effects" ? pack : undefined) } };
    globalThis.foundry = { utils: { mergeObject: (a, b) => ({ ...a, ...b }) } };
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => { delete globalThis.game; delete globalThis.foundry; vi.restoreAllMocks(); });
  const combatant = () => ({ id: "c", token: { uuid: "T" }, actor: { uuid: "A", createEmbeddedDocuments: async (_t, [src]) => { created.push(src); return [src]; } } });

  it("overrides the pack duration with the given rounds, expiring at turn end", async () => {
    expect(await createLinkedEffectOnSelf(combatant(), { uuid: "I" }, `Compendium.pf2e.bestiary-effects.Item.${ID}`, { durationRounds: 4 })).toBe(true);
    expect(created[0].system.duration).toEqual({ value: 4, unit: "rounds", expiry: "turn-end", sustained: false });
  });
  it("keeps the pack duration when no option is given", async () => {
    await createLinkedEffectOnSelf(combatant(), { uuid: "I" }, `Compendium.pf2e.bestiary-effects.Item.${ID}`);
    expect(created[0].system.duration).toEqual({ expiry: "turn-start", sustained: false, unit: "rounds", value: 6 });
  });
  it("ignores a non-positive or non-finite durationRounds", async () => {
    await createLinkedEffectOnSelf(combatant(), { uuid: "I" }, `Compendium.pf2e.bestiary-effects.Item.${ID}`, { durationRounds: 0 });
    expect(created[0].system.duration.value).toBe(6);
  });
});
