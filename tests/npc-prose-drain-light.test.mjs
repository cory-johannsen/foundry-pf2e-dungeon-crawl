import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash, validateProseEntry, validateProseTable } from "../scripts/npc-prose-table.mjs";

// #1956: Drain Light (Shimmerthief): 2 actions; a spell attack roll counteracts a light source within 30 ft;
// a success heals 2d8+10, a critical success 4d8+20.
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const HTML = "<p>The shimmerthief targets a light source within 30 feet.</p>";
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const shipped = table.find((e) => e.key === "drain-light|shimmerthief");
const entry = () => ({ ...structuredClone(shipped), fixture: { name: "Drain Light", cost: 2, descriptionHash: descriptionHash(HTML) } });

const magic = { id: "spell:s1", kind: "spellFire", magical: true, spellRank: 3, casterDc: 25, lit: true, position: { x: 700, y: 500 }, width: 1, height: 1 };
const torch = { id: "token:t1", kind: "torch", magical: false, lit: true, position: { x: 600, y: 500 }, width: 1, height: 1 };

function setup({ near = [], rng, hp = { value: 5, max: 60 }, rolls = {}, actions = 3, attack = 17 } = {}) {
  const item = { id: "i1", name: "Drain Light", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  // Level 7 NPC with an innate entry: attack +17 against DC 25 (the real Shimmerthief numbers).
  const actor = { name: "Shimmerthief", type: "npc", level: 7, system: { attributes: { hp }, details: { level: { value: 7 } } }, spellcasting: [{ id: "e1", statistic: { check: { mod: attack }, dc: { value: 25 } } }], getFlag: () => undefined, items: new Map() };
  const combatant = { id: "c1", actor, token: { id: "tk" } };
  const deps = {
    table: [entry()],
    actorActionItems: () => [item],
    actionItemSlug: () => "drain-light",
    isAbilityRecharged: () => true,
    fireSourcesNear: vi.fn(() => near),
    extinguishFire: vi.fn(async () => ({ extinguished: true })),
    rollTotal: vi.fn(async (formula) => rolls[formula] ?? 0),
    healActor: vi.fn(async () => {}),
    announce: vi.fn(async () => {}),
    rng,
  };
  return { item, actor, combatant, deps, combat: { scene: {} }, actions };
}
const vocab = (s) => buildNpcProseVocabulary(s.combat, s.combatant, s.actions, s.deps);
const cand = (source) => ({ type: "npcSelf", family: "prose", itemId: "i1", entryKey: "drain-light|shimmerthief", mode: "on", fireId: source.id, cost: 2 });

describe("Drain Light entry", () => {
  it("is shipped, valid and pinned to the real Shimmerthief text", () => {
    expect(shipped).toBeTruthy();
    expect(validateProseEntry(shipped)).toEqual([]);
    expect(shipped.fixture).toEqual({ name: "Drain Light", cost: 2, descriptionHash: "08bd99c393692e" });
    expect(shipped.steps).toEqual([{ op: "drainLight", rangeFeet: 30, heal: "2d8+10", critHeal: "4d8+20" }]);
  });
  it("hashes the real pack item (pf2e 8.7.2)", () => {
    const real = JSON.parse(readFileSync(`${PACKS}/season-of-ghosts-bestiary/book-3-no-breath-to-cry/shimmerthief.json`, "utf8"));
    const item = real.items.find((i) => i.name === "Drain Light");
    expect(descriptionHash(item.system.description.value)).toBe(shipped.fixture.descriptionHash);
    expect(item.system.actions.value).toBe(2);
  });
  it("a bad step is dropped by the validator", () => {
    for (const over of [{ rangeFeet: 0 }, { heal: "2d8 + 10" }, { critHeal: "x" }]) {
      const bad = structuredClone(shipped);
      Object.assign(bad.steps[0], over);
      expect(validateProseTable([bad]).entries).toEqual([]);
    }
  });
});

describe("Drain Light candidates", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  it("offers a magical lit fire with both numbers within 30 ft", () => {
    const s = setup({ near: [magic] });
    const out = vocab(s);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ family: "prose", cost: 2, entryKey: "drain-light|shimmerthief", mode: "on", fireId: "spell:s1" });
    expect(s.deps.fireSourcesNear).toHaveBeenCalledWith(s.combatant, 30);
  });
  it("does not offer a non-magical flame, a missing DC or rank, an unlit fire, or with fewer than 2 actions", () => {
    expect(vocab(setup({ near: [torch, { ...magic, id: "a", casterDc: undefined }, { ...magic, id: "b", spellRank: undefined }, { ...magic, id: "c", lit: false }] }))).toEqual([]);
    expect(vocab(setup({ near: [magic], actions: 1 }))).toEqual([]);
  });
  it("does not offer when nothing is within 30 ft", () => {
    expect(vocab(setup({ near: [] }))).toEqual([]);
  });
});

describe("Drain Light execution", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const rolls = { "2d8+10": 22, "4d8+20": 44 };
  const run = (s, source = magic) => executeNpcProseCandidate(s.combat, s.combatant, cand(source), s.deps);

  it("a success (natural 8: 25 vs DC 25) extinguishes the fire and heals 2d8+10", async () => {
    const s = setup({ near: [magic], rolls, rng: () => 7 / 20 }); // roll 8 + 17 = 25: success; rank 4 vs 3
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).toHaveBeenCalledWith(expect.objectContaining({ id: "spell:s1" }));
    expect(s.deps.rollTotal).toHaveBeenCalledWith("2d8+10");
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 22);
  });
  it("a critical success heals 4d8+20", async () => {
    const s = setup({ near: [magic], rolls, rng: () => 0.99 }); // 20 + 17 = 37 vs 25: critical success
    await run(s);
    expect(s.deps.rollTotal).toHaveBeenCalledWith("4d8+20");
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 44);
  });
  it("a failure and a critical failure change nothing but still spend the action and report the roll", async () => {
    for (const rng of [() => 3 / 20, () => 0]) {
      const s = setup({ near: [magic], rolls, rng, attack: 7 }); // 4 + 7 = 11 and 1 + 7 = 8 vs 25: both critical failures; a critical failure never counteracts.
      const res = await run(s);
      expect(res.performed).toBe(true);
      expect(s.deps.extinguishFire).not.toHaveBeenCalled();
      expect(s.deps.healActor).not.toHaveBeenCalled();
      expect(res.gmNote).toMatch(/counteract/);
    }
  });
  it("uses the creature's counteract rank (half its level rounded up = 4): a failure still counteracts a rank-3 fire", async () => {
    const s = setup({ near: [magic], rolls, rng: () => 9 / 20, attack: 7 }); // 10 + 7 = 17 vs 25 = failure (within 10)... rank 3 < 4 counteracts
    await run(s);
    expect(s.deps.extinguishFire).toHaveBeenCalled();
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 22);
  });
  it("healing is capped at maximum Hit Points", async () => {
    const s = setup({ near: [magic], rolls, rng: () => 0.99, hp: { value: 58, max: 60 } });
    await run(s);
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 2);
  });
  it("at full Hit Points the fire still goes out and nothing is healed", async () => {
    const s = setup({ near: [magic], rolls, rng: () => 0.99, hp: { value: 60, max: 60 } });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.deps.extinguishFire).toHaveBeenCalled();
    expect(s.deps.healActor).not.toHaveBeenCalled();
  });
  it("a source that is gone, unlit, non-magical or unresolvable aborts unspent", async () => {
    for (const near of [[], [{ ...magic, lit: false }], [{ ...magic, magical: false }], [{ ...magic, casterDc: undefined }]]) {
      const s = setup({ near, rolls, rng: () => 0.99 });
      expect(await run(s)).toEqual({ performed: false });
      expect(s.item.toMessage).not.toHaveBeenCalled();
    }
  });
  it("an unreadable spell attack modifier aborts unspent", async () => {
    const s = setup({ near: [magic], rolls, rng: () => 0.99 });
    s.actor.spellcasting = [];
    expect(await run(s)).toEqual({ performed: false });
  });
  it("a fire that cannot be removed after a successful counteract still heals and tells the GM", async () => {
    const s = setup({ near: [magic], rolls, rng: () => 0.99 });
    s.deps.extinguishFire = vi.fn(async () => ({ extinguished: false, note: "the fire's Region is gone" }));
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 44);
    expect(res.gmNote).toMatch(/Region is gone/);
  });
});
