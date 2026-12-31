import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";
import { applyInitiativeReactions } from "../scripts/npc-ambush.mjs";
import { castInitiativeSpell } from "../scripts/dungeon-combat.mjs";
import { calmEffectsOf, calmMarkersOf, loadSpellEquivalents, configureSpellOutcome } from "../scripts/npc-spell-outcome.mjs";
import { reactionItemsFor, reactionDefById, REACTION_TRIGGERS } from "../scripts/npc-reactions.mjs";
import { parseSaveAbility } from "../scripts/npc-ability-parse.mjs";
import { parseSelfAbility } from "../scripts/npc-self-parse.mjs";
import {
  validateInitiativeSpellTable,
  setInitiativeSpellTable,
  initiativeSpellItemFor,
  executeInitiativeSpell,
} from "../scripts/npc-initiative-spells.mjs";

// #1903 Task 3. Where the step runs (the gate, Step 1): dungeon-combat.mjs
// startCombat -> rollStealthInitiativeAndDetect -> initiativeReactions() ->
// applyInitiativeReactions(combat, combatants, initiativeReactionDeps(...)).
// It runs after every plain roll and Stealth roll has been made (combat.rollInitiative
// and setMultipleInitiatives have resolved), for the non-party combatants of the
// created combat, whose tokens are already placed on the scene (startCombat
// runs after createCombat); the dragon is found from `combatants` by its own items.
// Everything below runs the REAL item text of the Whisper Dragon family.
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const { entries: slice } = load("tests/fixtures/npc-diplomatic-solution-slice.json");
const { entries: table } = validateInitiativeSpellTable(load("data/npc-initiative-spells.json"));

const liveItem = (e) => ({ id: e.item._id, name: e.item.name, type: e.item.type, system: structuredClone(e.item.system) });
class Collection extends Map {
  [Symbol.iterator]() {
    return this.values();
  }
}
const dragonOf = (e, id = "d1") => ({
  id: `cb-${id}`,
  name: e.actor,
  isDefeated: false,
  initiative: 18,
  token: { id: `tok-${id}`, x: 0, y: 0, disposition: -1 },
  actor: { id: id, uuid: `Actor.${id}`, type: "npc", level: e.level, items: new Collection([[e.item._id, liveItem(e)]]) },
});
const foe = (id, over = {}) => ({ id: `cb-${id}`, name: id, isDefeated: false, token: { id: `tok-${id}`, disposition: 1 }, actor: { id, type: "character" }, ...over });

beforeEach(() => {
  setInitiativeSpellTable(table);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("the trigger row and the real items (#1903)", () => {
  it("rolledInitiative is a known trigger and a diplomatic-solution row answers only it", () => {
    expect(REACTION_TRIGGERS).toContain("rolledInitiative");
    const def = reactionDefById("diplomatic-solution");
    expect(def).toMatchObject({ kind: "initiativeSpell", triggers: ["rolledInitiative"], free: true });
    expect(def.match.test("Diplomatic Solution")).toBe(true);
    expect(def.match.test("Diplomatic Immunity")).toBe(false);
  });
  it("reactionItemsFor finds the real item of every one of the eight stat blocks under that row (free action, live Collection)", () => {
    for (const e of slice) {
      const found = reactionItemsFor(dragonOf(e).actor).filter((f) => f.def.id === "diplomatic-solution");
      expect(found, e.actor).toHaveLength(1);
      expect(found[0].item.name).toBe("Diplomatic Solution");
    }
  });
  it("the real items are not in-turn save or self abilities: neither parser offers them (no double use as a free action each round)", () => {
    for (const e of slice) {
      expect(parseSaveAbility({ ...e.item, name: e.item.name }), e.actor).toBeNull();
      expect(parseSelfAbility(e.item), e.actor).toBeNull();
    }
  });
});

describe("executeInitiativeSpell (stubbed executors)", () => {
  const young = slice.find((e) => e.actor === "Whisper Dragon (Young)");
  const setup = (over = {}) => {
    const dragon = dragonOf(young);
    const { item, row } = initiativeSpellItemFor(dragon.actor);
    const sight = { near: true, edge: true, far: true, blind: false, down: true, ...(over.sight ?? {}) };
    const foes = over.foes ?? [foe("near"), foe("edge"), foe("far"), foe("blind"), foe("down", { isDefeated: true })];
    const dist = { near: 30, edge: 60, far: 65, blind: 20, down: 10, ...(over.dist ?? {}) };
    const outcomes = { near: "failure", edge: "success", far: "failure", blind: "failure", down: "failure", ...(over.outcomes ?? {}) };
    const deps = {
      enemies: vi.fn(() => foes),
      distanceFeet: vi.fn((_d, f) => dist[f.actor.id]),
      canSee: vi.fn((_d, f) => sight[f.actor.id]),
      rollWill: vi.fn(async (f) => outcomes[f.actor.id]),
      applyCalm: vi.fn(async () => ({ applied: true })),
      isPlayerCharacter: vi.fn((f) => f.actor.type === "character"),
      chat: vi.fn(async () => {}),
      whisper: vi.fn(async () => {}),
      esc: (s) => s,
      ...(over.deps ?? {}),
    };
    return { dragon, item, row, deps };
  };

  it("targets exactly the enemies it can see within 60 feet (60 itself included), alive", async () => {
    const { dragon, item, row, deps } = setup();
    const result = await executeInitiativeSpell(dragon, row, item, deps);
    expect(result.cast).toBe(true);
    expect(deps.rollWill.mock.calls.map((c) => c[0].actor.id)).toEqual(["near", "edge"]);
    expect(deps.rollWill.mock.calls[0][1]).toBe(23); // the entry's own DC
    expect(result.targets.map((t) => t.id)).toEqual(["cb-near", "cb-edge"]);
  });
  it("each degree gets its own outcome: failure and critical failure and success apply, critical success does not", async () => {
    const { dragon, item, row, deps } = setup({
      foes: [foe("a"), foe("b"), foe("c"), foe("d")],
      dist: { a: 5, b: 5, c: 5, d: 5 },
      sight: { a: true, b: true, c: true, d: true },
      outcomes: { a: "criticalFailure", b: "failure", c: "success", d: "criticalSuccess" },
    });
    const result = await executeInitiativeSpell(dragon, row, item, deps);
    expect(deps.applyCalm.mock.calls.map((c) => [c[0].actor.id, c[1]])).toEqual([["a", "criticalFailure"], ["b", "failure"], ["c", "success"]]);
    expect(result.targets.map((t) => [t.name, t.degree])).toEqual([["a", "criticalFailure"], ["b", "failure"], ["c", "success"], ["d", "criticalSuccess"]]);
  });
  it("the rank is half the dragon's level rounded up: 4, 6, 8, 10 for the four real dragons", async () => {
    const seen = {};
    for (const e of slice) {
      const { dragon, item, row, deps } = setup();
      dragon.actor.level = e.level;
      dragon.actor.items = new Collection([[e.item._id, liveItem(e)]]);
      const found = initiativeSpellItemFor(dragon.actor);
      await executeInitiativeSpell(dragon, found.row, found.item, deps);
      seen[e.level] = deps.applyCalm.mock.calls[0][2];
      expect(deps.rollWill.mock.calls[0][1], e.actor).toBe(found.row.dc);
    }
    expect(seen).toEqual({ 7: 4, 11: 6, 16: 8, 20: 10 });
  });
  it("with nobody to calm it casts nothing, says nothing", async () => {
    const { dragon, item, row, deps } = setup({ foes: [] });
    expect(await executeInitiativeSpell(dragon, row, item, deps)).toMatchObject({ cast: false });
    expect(deps.chat).not.toHaveBeenCalled();
    const none = setup({ sight: { near: false, edge: false } });
    expect(await executeInitiativeSpell(none.dragon, none.row, none.item, none.deps)).toMatchObject({ cast: false });
  });
  it("one target failing never stops the others, and the failure is logged", async () => {
    const { dragon, item, row, deps } = setup({ deps: { rollWill: vi.fn(async (f) => { if (f.actor.id === "near") throw new Error("boom"); return "failure"; }) } });
    const result = await executeInitiativeSpell(dragon, row, item, deps);
    expect(result.targets.map((t) => t.id)).toEqual(["cb-edge"]);
    expect(deps.applyCalm).toHaveBeenCalledTimes(1);
    expect(console.error).toHaveBeenCalled();
  });
  it("an unreadable level or no save result casts nothing for that target", async () => {
    const lvl = setup();
    lvl.dragon.actor.level = undefined;
    expect(await executeInitiativeSpell(lvl.dragon, lvl.row, lvl.item, lvl.deps)).toMatchObject({ cast: false });
    expect(lvl.deps.rollWill).not.toHaveBeenCalled();
    const nosave = setup({ deps: { rollWill: vi.fn(async () => null) } });
    const r = await executeInitiativeSpell(nosave.dragon, nosave.row, nosave.item, nosave.deps);
    expect(nosave.deps.applyCalm).not.toHaveBeenCalled();
    expect(r.targets).toEqual([]);
  });
  it("a player character who failed carries a GM note that Calm is not enforced for them; a success or an AI target gets none", async () => {
    const { dragon, item, row, deps } = setup({
      foes: [foe("pc1"), foe("pc2"), foe("goblin", { actor: { id: "goblin", type: "npc" } })],
      dist: { pc1: 5, pc2: 5, goblin: 5 },
      sight: { pc1: true, pc2: true, goblin: true },
      outcomes: { pc1: "failure", pc2: "success", goblin: "failure" },
    });
    await executeInitiativeSpell(dragon, row, item, deps);
    expect(deps.whisper).toHaveBeenCalledTimes(1);
    expect(deps.whisper.mock.calls[0][0]).toMatch(/Calm is not enforced for player characters; remind pc1/);
  });
  it("one chat line names the dragon and who was calmed, by degree", async () => {
    const { dragon, item, row, deps } = setup();
    await executeInitiativeSpell(dragon, row, item, deps);
    expect(deps.chat).toHaveBeenCalledTimes(1);
    const html = deps.chat.mock.calls[0][0];
    expect(html).toMatch(/Whisper Dragon \(Young\)/);
    expect(html).toMatch(/Calm/);
    expect(html).toMatch(/near/);
    expect(html).toMatch(/edge/);
    expect(html).not.toMatch(/far|blind/);
  });
});

describe("applyInitiativeReactions runs the new step (#1903)", () => {
  const young = slice.find((e) => e.actor === "Whisper Dragon (Young)");
  const combatStub = () => ({ getFlag: () => undefined, setFlag: vi.fn(), setInitiative: vi.fn() });

  it("calls deps.initiativeSpell once per non-party combatant and records who cast", async () => {
    const dragon = dragonOf(young);
    const goblin = { id: "g", actor: { id: "g", items: [] } };
    const party = { id: "p", actor: { id: "p", items: [] } };
    const initiativeSpell = vi.fn(async (c) => ({ cast: c.id === dragon.id }));
    const result = await applyInitiativeReactions(combatStub(), [dragon, goblin, party], { partyIds: new Set(["p"]), initiativeSpell });
    expect(initiativeSpell.mock.calls.map((c) => c[0].id)).toEqual([dragon.id, "g"]);
    expect(result.diplomats).toEqual([dragon.id]);
  });
  it("a step that throws never stops the others or the other reactions", async () => {
    const a = { id: "a", actor: { id: "a", items: [] } };
    const b = { id: "b", actor: { id: "b", items: [] } };
    const initiativeSpell = vi.fn(async (c) => { if (c.id === "a") throw new Error("boom"); return { cast: true }; });
    const result = await applyInitiativeReactions(combatStub(), [a, b], { initiativeSpell });
    expect(result.diplomats).toEqual(["b"]);
  });
  it("without the dep nothing changes", async () => {
    const result = await applyInitiativeReactions(combatStub(), [{ id: "a", actor: { id: "a", items: [] } }], {});
    expect(result.diplomats).toEqual([]);
  });
  it("the real dragon item through the whole step: found from the combatant's own items, cast through the executor", async () => {
    const dragon = dragonOf(young);
    const target = foe("pc1");
    const applyCalm = vi.fn(async () => ({ applied: true }));
    const initiativeSpell = async (c) => {
      const found = initiativeSpellItemFor(c.actor);
      if (!found) return { cast: false };
      return executeInitiativeSpell(c, found.row, found.item, {
        enemies: () => [target], distanceFeet: () => 30, canSee: () => true, rollWill: async () => "failure", applyCalm,
        isPlayerCharacter: () => false, chat: async () => {}, whisper: async () => {}, esc: (s) => s,
      });
    };
    const other = { id: "g", actor: { id: "g", items: [] } };
    const result = await applyInitiativeReactions(combatStub(), [dragon, other], { partyIds: new Set(), initiativeSpell });
    expect(result.diplomats).toEqual([dragon.id]);
    expect(applyCalm).toHaveBeenCalledWith(target, "failure", 4);
  });
});

describe("castInitiativeSpell: the live wiring through the real pipeline (#1903)", () => {
  // The REAL executors: combatantOpponents, wall line of sight, pf2e footprint distance, rollNpcAbilitySave,
  // applySpellEffects -> applyOutcomeEffects -> createTimedEffectFromRules; only Foundry's own objects are stubbed
  // in their live shape (a Collection of combatants, scene.walls.contents, saves.will.roll -> degreeOfSuccess).
  const fixture = load("tests/fixtures/spell-calm-8.7.2.json");
  const young = slice.find((e) => e.actor === "Whisper Dragon (Young)");
  const CALM_EFFECT_UUID = "Compendium.pf2e.spell-effects.Item.Qr5rgoZvI4KmFY0N";
  class Coll extends Collection {
    filter(fn) {
      return Array.from(this.values()).filter(fn);
    }
  }
  function creature(id, { type = "character", degree = null, hostile = true, gx = 0, gy = 0, defeated = false } = {}) {
    const store = [];
    const actor = {
      id, uuid: `Actor.${id}`, type, level: 3,
      get itemTypes() { return { effect: store.filter((i) => i.type === "effect"), action: [], weapon: [], feat: [] }; },
      items: [],
      conditions: [],
      createEmbeddedDocuments: vi.fn(async (_t, data) => data.map((d) => { const doc = { id: `${id}-${store.length}`, ...structuredClone(d) }; store.push(doc); return doc; })),
      deleteEmbeddedDocuments: vi.fn(async () => {}),
      getRollOptions: () => [],
      saves: { will: { roll: vi.fn(async () => ({ degreeOfSuccess: degree })) } },
    };
    return { id: `cb-${id}`, name: id, isDefeated: defeated, actor, token: { id: `tok-${id}`, uuid: `Scene.s1.Token.tok-${id}`, x: gx * 100, y: gy * 100, width: 1, height: 1, disposition: hostile ? 1 : -1 } };
  }
  let chats;
  beforeEach(() => {
    chats = [];
    globalThis.CONST = { WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 }, WALL_DOOR_TYPES: { NONE: 0 }, WALL_DOOR_STATES: { OPEN: 1 } };
    globalThis.foundry = { utils: { escapeHTML: (v) => String(v) } };
    globalThis.ChatMessage = { create: vi.fn(async (d) => { chats.push(d); }), getWhisperRecipients: () => [{ id: "gm1" }] };
    globalThis.fromUuid = vi.fn(async (uuid) => (uuid === CALM_EFFECT_UUID ? { ...structuredClone(fixture.effect), toObject: () => structuredClone(fixture.effect) } : null));
    globalThis.game = { combat: null, messages: { contents: [] }, packs: new Map() };
    // Calm's spell document as the resolver reads it (the pack source has no system.slug; pf2e derives it).
    configureSpellOutcome({
      equivalents: loadSpellEquivalents(load("data/npc-spell-equivalents.json")),
      getDocument: async () => fixture.spells.calm,
      parse: null,
    });
  });

  function scene({ walls = [] } = {}) {
    const dragon = { ...dragonOf(young), token: { id: "tok-d1", uuid: "Scene.s1.Token.tok-d1", x: 0, y: 0, width: 1, height: 1, disposition: -1 } };
    const near = creature("near", { degree: 1, gx: 4 }); // failure
    const ok = creature("ok", { degree: 2, gx: 5 }); // success
    const crit = creature("crit", { degree: 3, gx: 6 }); // critical success
    const far = creature("far", { degree: 1, gx: 20 }); // out of range
    const down = creature("down", { degree: 1, gx: 3, defeated: true });
    const ally = creature("ally", { type: "npc", degree: 1, gx: 2, hostile: false });
    const behind = creature("behind", { degree: 1, gx: 8 });
    const all = [dragon, near, ok, crit, far, down, ally, behind];
    const combat = {
      id: "c1",
      getFlag: () => undefined,
      scene: { grid: { size: 100, distance: 5 }, walls: { contents: walls } },
      combatants: new Coll(all.map((c) => [c.id, c])),
    };
    globalThis.game.combat = combat;
    return { combat, dragon, near, ok, crit, far, down, ally, behind };
  }

  it("casts Calm at rank 4 on every visible enemy within 60 feet: failure marks, success -1, critical success nothing; allies, the defeated and the far are untouched", async () => {
    const s = scene();
    const result = await castInitiativeSpell(s.combat, s.dragon, new Set(["near", "ok", "crit", "far", "down", "behind"]));
    expect(result.cast).toBe(true);
    expect(result.rank).toBe(4);
    expect(result.targets.map((t) => [t.name, t.degree]).sort()).toEqual([["behind", "failure"], ["crit", "criticalSuccess"], ["near", "failure"], ["ok", "success"]]);
    expect(calmMarkersOf(s.near.actor)).toHaveLength(1);
    expect(calmMarkersOf(s.near.actor)[0].flags["pf2e-dungeon-crawl"].saveOutcome).toMatchObject({ spell: "calm", sourceTokenId: "tok-d1", scope: "all", counteractDC: 23, rank: 4 });
    expect(calmEffectsOf(s.ok.actor).map((e) => e.name)).toEqual(["Spell Effect: Calm"]);
    expect(calmMarkersOf(s.ok.actor)).toHaveLength(0);
    expect(calmEffectsOf(s.crit.actor)).toHaveLength(0);
    for (const untouched of [s.far, s.down, s.ally]) expect(calmEffectsOf(untouched.actor), untouched.name).toHaveLength(0);
    expect(s.far.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(s.down.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(s.ally.actor.saves.will.roll).not.toHaveBeenCalled();
    // the entry's own DC reached the save
    expect(s.near.actor.saves.will.roll.mock.calls[0][0].dc.value).toBe(23);
    // one public line, and a GM whisper per player character who failed
    expect(chats.filter((c) => !c.whisper)).toHaveLength(1);
    expect(chats.filter((c) => c.whisper).map((c) => c.content).join(" ")).toMatch(/remind near/);
  });

  it("a creature behind a wall is not seen, so it is not targeted", async () => {
    const wall = { move: 20, door: 0, ds: 0, c: [300, -500, 300, 500] }; // between gx 2 and 3
    const s = scene({ walls: [wall] });
    const result = await castInitiativeSpell(s.combat, s.dragon, new Set());
    expect(result.targets).toEqual([]);
    expect(result.cast).toBe(false);
    expect(s.near.actor.saves.will.roll).not.toHaveBeenCalled();
  });

  // #4431: a troop is one combatant with several segment tokens (live: `tokens` = [lead, lead, other], every segment's synthetic actor shares the base actor's id).
  it("a troop segment in range is Calmed on its own actor and saves by itself; the far lead is not rolled for (#4431)", async () => {
    const s = scene();
    const mk = (tid, gx) => {
      const c = creature("troop", { type: "npc", degree: 1, gx }); // actor id "troop" for BOTH segments (shared base id)
      c.actor.system = { traits: { value: ["troop"] } };
      return { ...c.token, id: tid, actor: c.actor };
    };
    const lead = mk("tok-lead", 30);
    const other = mk("tok-other", 4);
    const troop = { id: "cb-troop", name: "troop", isDefeated: false, actor: lead.actor, token: lead };
    Object.defineProperty(troop, "tokens", { get: () => [lead, lead, other], configurable: true });
    s.combat.combatants.set(troop.id, troop);
    const result = await castInitiativeSpell(s.combat, s.dragon, new Set());
    expect(other.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(lead.actor.saves.will.roll).not.toHaveBeenCalled();
    expect(calmMarkersOf(other.actor)).toHaveLength(1);
    expect(calmMarkersOf(lead.actor)).toHaveLength(0);
    expect(result.targets.filter((t) => t.id === "cb-troop")).toHaveLength(1);
  });
  it("both troop segments in range: two saves, one Calm marker on each segment's own actor (#4431)", async () => {
    const s = scene();
    const mk = (tid, gx) => {
      const c = creature("troop", { type: "npc", degree: 1, gx });
      c.actor.system = { traits: { value: ["troop"] } };
      return { ...c.token, id: tid, actor: c.actor };
    };
    const a = mk("tok-a", 3);
    const b = mk("tok-b", 4);
    const troop = { id: "cb-troop", name: "troop", isDefeated: false, actor: a.actor, token: a };
    Object.defineProperty(troop, "tokens", { get: () => [a, a, b], configurable: true });
    s.combat.combatants.set(troop.id, troop);
    await castInitiativeSpell(s.combat, s.dragon, new Set());
    expect(a.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(b.actor.saves.will.roll).toHaveBeenCalledTimes(1);
    expect(calmMarkersOf(a.actor)).toHaveLength(1);
    expect(calmMarkersOf(b.actor)).toHaveLength(1);
  });

  // #4492: live, every segment actor reaches the others through `actor.otherSegments` (an Array, own excluded), and the effect create fans out to ALL segments, so one create per segment VIEW left N copies on each segment.
  it("each troop segment actor holds exactly ONE Calm marker when two segments both fail (otherSegments, the live shape) (#4492)", async () => {
    const s = scene();
    const mk = (tid, gx) => {
      const c = creature("troop", { type: "npc", degree: 1, gx });
      c.actor.system = { traits: { value: ["troop"] } };
      c.actor.uuid = `Scene.s1.Token.${tid}.Actor.troop`; // live: every segment's synthetic actor shares the base id but has its own uuid
      return { ...c.token, id: tid, actor: c.actor };
    };
    const segs = [mk("tok-a", 3), mk("tok-b", 4), mk("tok-c", 5)];
    for (const x of segs) x.actor.otherSegments = segs.filter((y) => y !== x).map((y) => y.actor);
    const troop = { id: "cb-troop", name: "troop", isDefeated: false, actor: segs[0].actor, token: segs[0] };
    Object.defineProperty(troop, "tokens", { get: () => [segs[0], segs[0], segs[1], segs[2]], configurable: true });
    s.combat.combatants.set(troop.id, troop);
    const result = await castInitiativeSpell(s.combat, s.dragon, new Set());
    for (const x of segs) {
      expect(x.actor.saves.will.roll, x.id).toHaveBeenCalledTimes(1); // the saves stay separate per segment
      expect(calmMarkersOf(x.actor), x.id).toHaveLength(1);
    }
    expect(result.targets.filter((t) => t.id === "cb-troop")).toHaveLength(3);
    expect(result.targets.filter((t) => t.id === "cb-troop").every((t) => t.applied)).toBe(true);
  });

  it("an actor without the item, or whose text drifted, casts nothing and never loads the table", async () => {
    const s = scene();
    expect(await castInitiativeSpell(s.combat, s.near, new Set())).toMatchObject({ cast: false });
    const items = Array.from(s.dragon.actor.items);
    items[0].system.description.value += "<p>Edited.</p>";
    expect(await castInitiativeSpell(s.combat, s.dragon, new Set())).toMatchObject({ cast: false });
    expect(s.near.actor.saves.will.roll).not.toHaveBeenCalled();
  });
});
