import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash, validateProseEntry, validateProseTable } from "../scripts/npc-prose-table.mjs";
import { adjacentRecordedEffects } from "../scripts/dungeon-combat.mjs";

// #1956: Arcane Consumption (Hexmoth +16, Hexworm +11): a counteract check against an adjacent magical effect
// the module recorded a rank and DC for; success ends it and heals 2d8.
const MID = "pf2e-dungeon-crawl";
const PACKS = process.env.PF2E_DATA_PACKS_DIR ?? `${process.env.HOME}/pf2e-data/packs/pf2e`;
const table = JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"));
const moth = table.find((e) => e.key === "arcane-consumption|hexmoth");
const worm = table.find((e) => e.key === "arcane-consumption|hexworm");
const realItem = (file, level) => JSON.parse(readFileSync(`${PACKS}/howl-of-the-wild-bestiary/${file}.json`, "utf8")).items.find((i) => i.name === "Arcane Consumption");

describe("Arcane Consumption entries", () => {
  it("are shipped, valid and pinned to the real Hexmoth / Hexworm texts", () => {
    expect(validateProseEntry(moth)).toEqual([]);
    expect(validateProseEntry(worm)).toEqual([]);
    expect(moth.fixture).toEqual({ name: "Arcane Consumption", cost: 1, descriptionHash: "0b960b3276c0e1" });
    expect(worm.fixture).toEqual({ name: "Arcane Consumption", cost: 1, descriptionHash: "1d8aaefa754361" });
    expect(moth.steps).toEqual([{ op: "consumeMagic", modifier: 16, heal: "2d8" }]);
    expect(worm.steps).toEqual([{ op: "consumeMagic", modifier: 11, heal: "2d8" }]);
    expect(moth.limitations.join(" ")).toMatch(/unattended magic item/);
  });
  it("the limitations state the item half, the unrulable DC and the heal reading (#2334)", () => {
    for (const e of [moth, worm]) {
      const text = e.limitations.join(" ");
      expect(text).not.toMatch(/not modeled \(#2334\)/);
      expect(text).toMatch(/GM-adjudicated/);
      expect(text).toMatch(/every outcome/);
      expect(e.summary).toMatch(/unattended magic item/);
    }
  });
  it("hash the real pack items (pf2e 8.7.2)", () => {
    expect(descriptionHash(realItem("hexmoth").system.description.value)).toBe(moth.fixture.descriptionHash);
    expect(descriptionHash(realItem("hexworm").system.description.value)).toBe(worm.fixture.descriptionHash);
  });
  it("a bad step is dropped by the validator", () => {
    for (const over of [{ modifier: 1.5 }, { heal: "2d8 + 1" }, { heal: undefined }]) {
      const bad = structuredClone(moth);
      Object.assign(bad.steps[0], over);
      expect(validateProseTable([bad]).entries).toEqual([]);
    }
  });
});

// An effect as the module records it: a Charm marker (source in the marker), a Sleep marker (source in the origin
// context only) and a curse (level + DC, no rank).
const charm = (id, over = {}) => ({ id, name: `Charm ${id}`, type: "effect", flags: { [MID]: { saveOutcome: { kind: "hostileActionBlock", sourceActorUuid: "Actor.pc", rank: 1, counteractDC: 21, counteractRank: 1, counteractLevel: 1, ...over } } }, system: { context: { origin: { actor: "Actor.pc" } } }, delete: vi.fn(async () => {}) });

const HTML = "<p>The hexmoth attempts to consume the magic.</p>";
const entryFor = (base) => ({ ...structuredClone(base), fixture: { name: "Arcane Consumption", cost: 1, descriptionHash: descriptionHash(HTML) } });

function setup({ base = moth, rows = [], rng, rolls = {}, hp = { value: 10, max: 60 }, level = 8, actions = 3 } = {}) {
  const item = { id: "i1", name: "Arcane Consumption", system: { description: { value: HTML }, frequency: null }, toMessage: vi.fn(async () => {}), update: vi.fn() };
  const actor = { name: "Hexmoth", type: "npc", level, system: { attributes: { hp }, details: { level: { value: level } } }, getFlag: () => undefined, items: new Map() };
  const combatant = { id: "c1", actor, token: { id: "tk" } };
  const deps = {
    table: [entryFor(base)],
    actorActionItems: () => [item],
    actionItemSlug: () => "arcane-consumption",
    isAbilityRecharged: () => true,
    adjacentRecordedEffects: vi.fn(() => rows),
    endRecordedEffect: vi.fn(async () => ({ removed: true })),
    rollTotal: vi.fn(async (f) => rolls[f] ?? 9),
    healActor: vi.fn(async () => {}),
    rng,
  };
  return { item, actor, combatant, deps, combat: { scene: {} }, actions };
}
const row = (effect, rank = 1, dc = 21, holder = "h1") => ({ effect, dc, rank, holderCombatantId: holder, holderName: "Hero", sourceActorUuid: "Actor.pc" });
const vocab = (s) => buildNpcProseVocabulary(s.combat, s.combatant, s.actions, s.deps);
const cand = (r, key = "arcane-consumption|hexmoth") => ({ type: "npcSelf", family: "prose", itemId: "i1", entryKey: key, mode: "on", effectId: r.effect.id, holderId: r.holderCombatantId, cost: 1 });

describe("Arcane Consumption candidates", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}));
  it("offers one candidate per resolvable adjacent effect, highest rank first, at most three", () => {
    const rows = [row(charm("a"), 1), row(charm("b"), 4), row(charm("c"), 2), row(charm("d"), 3)];
    const out = vocab(setup({ rows }));
    expect(out.map((c) => c.effectId)).toEqual(["b", "d", "c"]);
    expect(out[0]).toMatchObject({ family: "prose", cost: 1, entryKey: "arcane-consumption|hexmoth", mode: "on", holderId: "h1" });
  });
  it("offers nothing when no recorded effect is adjacent, or the dep is missing", () => {
    expect(vocab(setup({ rows: [] }))).toEqual([]);
    const s = setup({ rows: [row(charm("a"))] });
    delete s.deps.adjacentRecordedEffects;
    expect(vocab(s)).toEqual([]);
  });
  it("offers the Hexworm's own entry the same way", () => {
    expect(vocab(setup({ base: worm, rows: [row(charm("a"))] }))).toHaveLength(1);
  });
  it("a changed text drops the entry", () => {
    const s = setup({ rows: [row(charm("a"))] });
    s.item.system.description.value = HTML + "<p>edited</p>";
    expect(vocab(s)).toEqual([]);
  });
});

describe("Arcane Consumption execution", () => {
  beforeEach(() => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  const eff = charm("a");
  const run = (s, key) => executeNpcProseCandidate(s.combat, s.combatant, cand(row(eff), key), s.deps);

  it("a success ends the effect and heals 2d8 (Hexmoth +16: natural 5 + 16 = 21 vs DC 21)", async () => {
    const s = setup({ rows: [row(eff)], rng: () => 4 / 20, rolls: { "2d8": 9 } });
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.deps.endRecordedEffect).toHaveBeenCalledWith(eff);
    expect(s.deps.rollTotal).toHaveBeenCalledWith("2d8");
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 9);
  });
  // #2334 (dispatcher ruling, RAW-literal): "The hexmoth gains 2d8 healing Hit Points" is its own sentence with no
  // "on a success", so the creature heals on every outcome; only the effect's removal is success-only.
  it("a failure keeps the effect, still heals 2d8, reports the roll and spends the action", async () => {
    const s = setup({ rows: [row(eff)], rng: () => 0, rolls: { "2d8": 9 } }); // natural 1: critical failure
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(s.deps.endRecordedEffect).not.toHaveBeenCalled();
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 9);
    expect(res.gmNote).toMatch(/counteract 17 vs DC 21/);
  });
  for (const [name, rngv, degree, ends] of [["critical failure", 0 / 20, "criticalFailure", false], ["failure", 4 / 20, "failure", false], ["success", 9 / 20, "success", true], ["critical success", 0.99, "criticalSuccess", true]]) {
    it(`${name}: heals 2d8 and ${ends ? "ends" : "keeps"} the effect`, async () => {
      // DC 22, Hexmoth +16: natural 1 = 17 (failure, downgraded to critical failure), natural 5 = 21 (failure), natural 10 = 26, natural 20 = 36
      const hard = charm("h", { counteractDC: 22, counteractRank: 4 }); // rank 4 = the Hexmoth's own: a plain failure cannot counteract it
      const s = setup({ rows: [row(hard, 4, 22)], rng: () => rngv, rolls: { "2d8": 9 } });
      const res = await executeNpcProseCandidate(s.combat, s.combatant, cand(row(hard)), s.deps);
      expect(res.gmNote).toMatch(new RegExp(`\\(${degree}\\)`));
      expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 9);
      expect(s.deps.endRecordedEffect).toHaveBeenCalledTimes(ends ? 1 : 0);
    });
  }
  it("a failure's heal is capped at maximum Hit Points", async () => {
    const s = setup({ rows: [row(eff)], rng: () => 0, rolls: { "2d8": 12 }, hp: { value: 55, max: 60 } });
    await run(s);
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 5);
  });
  it("the Hexmoth rolls +16 and the Hexworm +11", async () => {
    // natural 10: Hexmoth 26 vs 21 (success), Hexworm 21 vs 21 (success)... use DC 30 to split them: 26 failure, 21 critical failure
    const hard = charm("z", { counteractDC: 26 });
    const a = setup({ rows: [row(hard, 1, 26)], rng: () => 9 / 20 });
    expect((await executeNpcProseCandidate(a.combat, a.combatant, cand(row(hard)), a.deps)).gmNote).toMatch(/counteract 26 vs DC 26 \(success\)/);
    const b = setup({ base: worm, level: 4, rows: [row(hard, 1, 26)], rng: () => 9 / 20 });
    expect((await executeNpcProseCandidate(b.combat, b.combatant, cand(row(hard), "arcane-consumption|hexworm"), b.deps)).gmNote).toMatch(/counteract 21 vs DC 26 \(failure\)/);
  });
  it("uses half the creature's level rounded up as its rank: a Hexworm (level 4, rank 2) cannot counteract a rank-4 effect on a failure", async () => {
    const e = charm("r", { counteractRank: 4 });
    const s = setup({ base: worm, level: 4, rows: [row(e, 4, 26)], rng: () => 9 / 20 }); // 10 + 11 = 21 vs 26: failure; rank 4 >= 2
    await executeNpcProseCandidate(s.combat, s.combatant, cand(row(e), "arcane-consumption|hexworm"), s.deps);
    expect(s.deps.endRecordedEffect).not.toHaveBeenCalled();
  });
  it("a curse (rank derived from its level) is consumed at the right rank", async () => {
    const curse = { id: "cu", name: "Curse", flags: { [MID]: { curse: { counteractLevel: 5, counteractDC: 24 } } }, system: {}, delete: vi.fn() };
    const s = setup({ rows: [row(curse, 3, 24)], rng: () => 0.99, rolls: { "2d8": 7 } });
    const res = await executeNpcProseCandidate(s.combat, s.combatant, cand(row(curse)), s.deps);
    expect(res.performed).toBe(true);
    expect(s.deps.endRecordedEffect).toHaveBeenCalledWith(curse);
  });
  it("an effect that is gone (or moved out of reach) aborts unspent", async () => {
    const s = setup({ rows: [] });
    expect(await run(s)).toEqual({ performed: false });
    expect(s.item.toMessage).not.toHaveBeenCalled();
    const other = setup({ rows: [row(charm("other"))] });
    expect(await run(other)).toEqual({ performed: false });
  });
  it("a failing delete is a GM note, never a throw, and the heal still happens", async () => {
    const s = setup({ rows: [row(eff)], rng: () => 0.99 });
    s.deps.endRecordedEffect = vi.fn(async () => ({ removed: false, note: "remove it by hand" }));
    const res = await run(s);
    expect(res.performed).toBe(true);
    expect(res.gmNote).toMatch(/remove it by hand/);
    expect(s.deps.healActor).toHaveBeenCalled();
  });
  it("healing is capped at maximum Hit Points", async () => {
    const s = setup({ rows: [row(eff)], rng: () => 0.99, rolls: { "2d8": 12 }, hp: { value: 55, max: 60 } });
    await run(s);
    expect(s.deps.healActor).toHaveBeenCalledWith(s.combatant, 5);
  });
});

describe("adjacentRecordedEffects (the live dep)", () => {
  // combat.combatants is a Foundry Collection: a Map whose iterator yields values and which has filter().
  class Coll extends Map {
    constructor(list) { super(list.map((c) => [c.id, c])); }
    [Symbol.iterator]() { return this.values(); }
    filter(fn) { return Array.from(this.values()).filter(fn); }
  }
  const mk = (id, x, { disposition, uuid, effects = [], defeated = false } = {}) => ({
    id, name: id, isDefeated: defeated, token: { id: `t-${id}`, x: x * 100, y: 0, width: 1, height: 1, disposition },
    actor: { uuid: uuid ?? `Actor.${id}`, itemTypes: { effect: effects } },
  });
  const sleepByNpc = { id: "sl", name: "Sleep", flags: { [MID]: { saveOutcome: { kind: "spellEffect", rank: 3, counteractDC: 28, counteractRank: 3, counteractLevel: 5 } } }, system: { context: { origin: { actor: "Actor.moth2" } } } };
  const npcCharmOnPc = charm("npcCharm", { sourceActorUuid: "Actor.moth" }); // applied by the consumer itself
  npcCharmOnPc.system.context.origin.actor = "Actor.moth";
  const pcBuff = charm("pcBuff"); // applied by a PC (opposing side): consumable
  const noSource = { ...charm("anon", { sourceActorUuid: undefined }), system: {} };

  const world = () => {
    const me = mk("me", 0, { disposition: -1, uuid: "Actor.moth" });
    const ally = mk("ally", 5, { disposition: -1, uuid: "Actor.moth2" });
    const pcNear = mk("pcNear", 1, { disposition: 1, uuid: "Actor.pc", effects: [npcCharmOnPc, pcBuff, noSource] });
    const pcFar = mk("pcFar", 3, { disposition: 1, uuid: "Actor.pc2", effects: [charm("far")] });
    const allyHeld = mk("allyHeld", 1, { disposition: -1, uuid: "Actor.moth3", effects: [charm("onAlly")] });
    allyHeld.token.y = 100; // diagonal to me: still adjacent
    const dead = mk("dead", 1, { disposition: 1, defeated: true, effects: [charm("dead")] });
    dead.token.y = -100;
    const asleep = mk("sleeper", 1, { disposition: 1, effects: [sleepByNpc] });
    asleep.token.y = 0; asleep.token.x = 0; asleep.token.width = 1; // overlaps? use x=100 y=-100 instead
    asleep.token.x = 100; asleep.token.y = -100;
    const combat = { scene: { grid: { size: 100, distance: 5 } }, combatants: new Coll([me, ally, pcNear, pcFar, allyHeld, dead, asleep]), getFlag: () => undefined };
    return { combat, me };
  };

  it("returns the recorded effects on creatures within 5 ft, skipping the consumer's own side's effects, unknown sources and defeated holders", () => {
    const { combat, me } = world();
    const rows = adjacentRecordedEffects(combat, me);
    const ids = rows.map((r) => r.effect.id).sort();
    // pcBuff (opposing source), onAlly (applied by a PC: an opposing source on an ally) and the Sleep marker applied by Actor.moth2 (an ally) is excluded.
    expect(ids).toEqual(["onAlly", "pcBuff"]);
    expect(rows.find((r) => r.effect.id === "pcBuff")).toMatchObject({ holderCombatantId: "pcNear", dc: 21, rank: 1 });
  });
  it("works with combat.combatants as a plain array", () => {
    const { combat, me } = world();
    combat.combatants = Array.from(combat.combatants);
    expect(adjacentRecordedEffects(combat, me).map((r) => r.effect.id).sort()).toEqual(["onAlly", "pcBuff"]);
  });
});
