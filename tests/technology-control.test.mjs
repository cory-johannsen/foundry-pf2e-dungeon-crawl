import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { readFileSync } from "node:fs";
import {
  isTechnological, controlTargets, controlPairs, pickControlPair, controlPenaltyApplies, controlMarker, markerLive, controlModifier, TECHNOLOGY_CONTROL_FLAG,
} from "../scripts/technology-control.mjs";
import { buildNpcProseVocabulary } from "../scripts/npc-prose-abilities.mjs";
import { executeNpcProseCandidate } from "../scripts/npc-prose-execute.mjs";
import { descriptionHash, matchProseEntry, validateProseEntry, validateProseTable } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// A Foundry Collection: iterates values, has `contents` and the array-style helpers (as scene.tokens does).
class FoundryCollection extends Map {
  constructor(docs = []) { super(docs.map((d) => [d.id, d])); }
  [Symbol.iterator]() { return this.values(); }
  get contents() { return [...this.values()]; }
  filter(fn) { return this.contents.filter(fn); }
  find(fn) { return this.contents.find(fn); }
}

// #2340: Technology Control (Synthetic Khismar 5-6 and 7-8): a free action, once per turn, 100 ft: it chooses the target of one
// technological construct or hazard; against a creature it would not normally attack, that creature takes a -2 circumstance
// penalty to attack rolls and DCs. Shapes: `actor.traits` a Set (live) beside `system.traits.value` an Array (source), the marker a
// plain object flag, `system.frequency { max, per, value }`, combat.combatants a Collection beside a plain Array.
const MID = "pf2e-dungeon-crawl";
const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = load("data/npc-prose-abilities.json");
const data = checkPf2eDataDir();
const KEYS = ["technology-control|synthetic-khismar-5-6", "technology-control|synthetic-khismar-7-8"];
const shipped = (key) => table.find((e) => e.key === key);
const realItem = (file) => JSON.parse(readFileSync(`${data.packsDir}/pfs-season-1-bestiary/1-24/${file}.json`, "utf8")).items.find((i) => i.name === "Technology Control");

const actorOf = (uuid, { type = "npc", traits = [], set = true, speed = 30, flags = {} } = {}) => ({
  uuid, type, name: uuid, system: { traits: { value: traits }, movement: { speeds: { land: { value: speed } } } },
  ...(set ? { traits: new Set(traits) } : {}), getFlag: (m, k) => (m === MID ? flags[k] : undefined), flags: { [MID]: flags },
});
const tokenOf = (id, gx, gy, disposition, actor, over = {}) => ({ id, name: id, x: gx * 100, y: gy * 100, width: 1, height: 1, disposition, actor, getFlag: () => undefined, ...over });
const combatantOf = (id, token, over = {}) => ({ id, name: id, token, actor: token.actor, isDefeated: false, getFlag: () => undefined, ...over });

function world({ construct = {}, tokens = [], extraCombatants = [], collection = true } = {}) {
  const khismarTok = tokenOf("khTok", 0, 0, -1, actorOf("Actor.khismar"));
  const khismar = combatantOf("kh", khismarTok);
  const conTok = tokenOf("conTok", construct.gx ?? 5, construct.gy ?? 0, construct.disposition ?? 1, actorOf("Actor.con", { traits: construct.traits ?? ["construct", "technological"], set: construct.set !== false, speed: construct.speed ?? 30 }));
  const con = combatantOf("con", conTok);
  const pcTok = tokenOf("pcTok", construct.pcGx ?? 8, construct.pcGy ?? 0, 1, actorOf("Actor.pc", { type: "character" }));
  const pc = combatantOf("pc", pcTok);
  const all = [khismar, con, pc, ...extraCombatants];
  const sceneTokens = [khismarTok, conTok, pcTok, ...tokens];
  const scene = { id: "sc1", grid: { size: 100, distance: 5 }, tokens: new FoundryCollection(sceneTokens) };
  const combat = { id: "cb", round: 3, turn: 0, scene, combatants: collection ? new FoundryCollection(all) : all, turns: all, getFlag: () => undefined };
  return { combat, khismar, con, pc, conTok, pcTok, khismarTok, scene };
}
const hazardToken = (id, gx, gy, { traits = ["mechanical", "technological", "trap"], flags = {}, tokenFlags = {} } = {}) =>
  tokenOf(id, gx, gy, -1, actorOf(`Actor.${id}`, { type: "hazard", traits, flags }), { getFlag: (m, k) => (m === MID ? tokenFlags[k] : undefined) });

describe("isTechnological", () => {
  it("reads the live Set, the source Array, and neither", () => {
    expect(isTechnological(actorOf("a", { traits: ["technological"] }))).toBe(true);
    expect(isTechnological(actorOf("a", { traits: ["technological"], set: false }))).toBe(true);
    expect(isTechnological(actorOf("a", { traits: ["construct"] }))).toBe(false);
    expect(isTechnological(actorOf("a", { traits: ["construct"], set: false }))).toBe(false);
    expect(isTechnological({})).toBe(false);
    expect(isTechnological(null)).toBe(false);
  });
  it("a live Set is the answer when there is one", () => {
    const a = actorOf("a", { traits: ["construct"] });
    a.system.traits.value = ["technological"];
    expect(isTechnological(a)).toBe(false);
  });
});

describe("controlTargets", () => {
  it("lists technological constructs and hazards within 100 ft, nearest first, with their kind", () => {
    const w = world({ tokens: [hazardToken("hz", 10, 0)] });
    const out = controlTargets(w.combat, w.khismar);
    expect(out.map((t) => [t.kind, t.tokenId, t.combatantId, t.distanceFeet])).toEqual([["construct", "conTok", "con", 25], ["hazard", "hz", null, 50]]);
    expect(out[0]).toMatchObject({ actorUuid: "Actor.con", name: "conTok" });
  });
  it("range is 100 ft inclusive: 95 and 100 in, 105 out", () => {
    for (const [gx, n] of [[19, 1], [20, 1], [21, 0]]) {
      const w = world({ construct: { gx } });
      expect(controlTargets(w.combat, w.khismar), `gx ${gx}`).toHaveLength(n);
    }
  });
  it("leaves out creatures without the trait, Khismar itself, defeated constructs and non-technological hazards", () => {
    const w = world({ construct: { traits: ["construct"] }, tokens: [hazardToken("hz", 10, 0, { traits: ["mechanical", "trap"] })] });
    expect(controlTargets(w.combat, w.khismar)).toEqual([]);
    const d = world({});
    d.con.isDefeated = true;
    expect(controlTargets(d.combat, d.khismar)).toEqual([]);
    const self = world({});
    self.khismarTok.actor.traits = new Set(["technological"]);
    expect(controlTargets(self.combat, self.khismar).map((t) => t.tokenId)).not.toContain("khTok");
  });
  it("skips a hazard that is disabled, already triggered or spent", () => {
    const w = world({ construct: { traits: [] }, tokens: [hazardToken("a", 10, 0, { flags: { trapDisabled: true } }), hazardToken("b", 11, 0, { flags: { trapTriggered: true } }), hazardToken("c", 12, 0, { tokenFlags: { trapSpent: true } }), hazardToken("d", 13, 0)] });
    expect(controlTargets(w.combat, w.khismar).map((t) => t.tokenId)).toEqual(["d"]);
  });
  it("reads a Collection and a plain Array of combatants alike, and a Set-less actor through its Array", () => {
    for (const collection of [true, false]) {
      const w = world({ collection, construct: { set: false } });
      expect(controlTargets(w.combat, w.khismar).map((t) => t.tokenId)).toEqual(["conTok"]);
    }
  });
  it("a hazard that is also a combatant is a hazard, and the list is sorted nearest first whatever the kind", () => {
    const hz = hazardToken("hz", 2, 0);
    const w = world({ tokens: [hz], extraCombatants: [combatantOf("hzc", hz)] });
    expect(controlTargets(w.combat, w.khismar).map((t) => [t.kind, t.tokenId])).toEqual([["hazard", "hz"], ["construct", "conTok"]]);
  });
  it("never throws on a missing scene or token", () => {
    expect(controlTargets({ combatants: [] }, null)).toEqual([]);
    expect(controlTargets(null, null)).toEqual([]);
  });
});

describe("the pairing and the penalty", () => {
  it("a construct hostile to Khismar is paired with an opponent of Khismar within its reach (Speed + 5 ft); the -2 applies", () => {
    const w = world({});
    const pairs = controlPairs(w.combat, w.khismar);
    expect(pairs).toHaveLength(1);
    expect(pairs[0]).toMatchObject({ penalty: true, distanceFeet: 15, target: { kind: "construct", tokenId: "conTok" }, chosen: { tokenId: "pcTok", combatantId: "pc", actorUuid: "Actor.pc" } });
  });
  it("never chooses a creature on Khismar's own side, and a construct on Khismar's side is not paired", () => {
    const w = world({});
    w.conTok.disposition = -1;
    expect(controlPairs(w.combat, w.khismar)).toEqual([]);
    const ally = world({ extraCombatants: [combatantOf("gob", tokenOf("gobTok", 6, 0, -1, actorOf("Actor.gob")))] });
    expect(controlPairs(ally.combat, ally.khismar).map((p) => p.chosen.tokenId)).toEqual(["pcTok"]);
  });
  it("a creature beyond the construct's reach is not chosen", () => {
    // reach = Speed 30 + 5 ft = 7 squares, edge to edge: the construct is at gx 5
    expect(controlPairs(world({ construct: { pcGx: 13, speed: 30 } }).combat, world({}).khismar)).toEqual([]);
    const far = world({ construct: { pcGx: 13, speed: 30 } });
    expect(controlPairs(far.combat, far.khismar)).toEqual([]);
    const near = world({ construct: { pcGx: 12, speed: 30 } });
    expect(controlPairs(near.combat, near.khismar)).toHaveLength(1);
  });
  it("reach reads the prepared Speed, else attributes.speed.total", () => {
    const w = world({ construct: { pcGx: 10 } });
    w.conTok.actor.system.movement = {};
    w.conTok.actor.system.attributes = { speed: { total: 30 } };
    expect(controlPairs(w.combat, w.khismar)).toHaveLength(1);
    w.conTok.actor.system.attributes = {};
    expect(controlPairs(w.combat, w.khismar)).toEqual([]);
  });
  it("uses the opponents the caller injects: a construct that is not Khismar's opponent is skipped, a pick the construct would attack anyway is not chosen", () => {
    const w = world({});
    const by = (khismarOpps, constructOpps) => (combat, c) => combat.combatants.filter((x) => (c.id === "kh" ? khismarOpps : constructOpps).includes(x.id));
    expect(controlPairs(w.combat, w.khismar, { opponentsOf: by(["pc"], ["kh"]) })).toEqual([]);
    expect(controlPairs(w.combat, w.khismar, { opponentsOf: by(["con", "pc"], ["pc"]) })).toEqual([]);
    expect(controlPairs(w.combat, w.khismar, { opponentsOf: by(["con", "pc"], ["kh"]) })).toHaveLength(1);
  });
  it("a hazard is paired with the nearest opponent of Khismar within 100 ft", () => {
    const w = world({ construct: { traits: [], gx: 12 }, tokens: [hazardToken("hz", 4, 0)] });
    const pairs = controlPairs(w.combat, w.khismar);
    expect(pairs[0]).toMatchObject({ target: { kind: "hazard", tokenId: "hz" }, chosen: { tokenId: "pcTok" }, penalty: true });
  });
  it("pickControlPair prefers a construct over a hazard, then the nearer pair, then the id; null when empty", () => {
    const pair = (kind, tokenId, distanceFeet) => ({ target: { kind, tokenId }, chosen: { tokenId: "c" }, distanceFeet, penalty: true });
    expect(pickControlPair([pair("hazard", "h", 5), pair("construct", "z", 50)]).target.tokenId).toBe("z");
    expect(pickControlPair([pair("construct", "b", 20), pair("construct", "a", 10)]).target.tokenId).toBe("a");
    expect(pickControlPair([pair("construct", "b", 10), pair("construct", "a", 10)]).target.tokenId).toBe("a");
    expect(pickControlPair([pair("construct", "a", 20), pair("construct", "z", 10)]).target.tokenId).toBe("z");
    expect(pickControlPair([])).toBeNull();
    expect(pickControlPair(null)).toBeNull();
  });
  it("controlPenaltyApplies: true for a creature the construct would not have picked, false for one already among its opponents", () => {
    expect(controlPenaltyApplies({ chosenId: "pc", opponentIds: new Set(["kh"]) })).toBe(true);
    expect(controlPenaltyApplies({ chosenId: "kh", opponentIds: new Set(["kh"]) })).toBe(false);
    expect(controlPenaltyApplies({ chosenId: "pc", opponentIds: ["kh"] })).toBe(true);
    expect(controlPenaltyApplies({ chosenId: "pc" })).toBe(true);
  });
});

describe("the marker and the modifier", () => {
  const chosen = { tokenId: "pcTok", actorUuid: "Actor.pc" };
  it("a construct's marker has the plan's shape and lasts until the end of its next turn", () => {
    const m = controlMarker({ sourceActorUuid: "Actor.khismar", chosen, combatId: "cb", round: 3, worldTime: 100, until: { round: 4, turn: 2 }, kind: "construct" });
    expect(m).toEqual({ chosenActorUuid: "Actor.pc", chosenTokenId: "pcTok", sourceActorUuid: "Actor.khismar", combatId: "cb", round: 3, expiresWorldTime: null, until: { round: 4, turn: 2 } });
    const now = (round, turn) => markerLive(m, { combatId: "cb", round, turn, worldTime: 100 });
    expect(now(3, 0)).toBe(true);
    expect(now(4, 1)).toBe(true);
    expect(now(4, 2)).toBe(false);
    expect(now(5, 0)).toBe(false);
    expect(markerLive(m, { combatId: "other", round: 3, turn: 0, worldTime: 100 })).toBe(false);
  });
  it("a hazard's marker lasts 1 round: 6 seconds of world time, in the round it was chosen", () => {
    const m = controlMarker({ sourceActorUuid: "Actor.khismar", chosen, combatId: "cb", round: 3, worldTime: 100, until: null, kind: "hazard" });
    expect(m).toMatchObject({ expiresWorldTime: 106, until: null, round: 3 });
    expect(markerLive(m, { combatId: "cb", round: 3, turn: 1, worldTime: 105 })).toBe(true);
    expect(markerLive(m, { combatId: "cb", round: 3, turn: 1, worldTime: 106 })).toBe(false);
    expect(markerLive(m, { combatId: "cb", round: 4, turn: 0, worldTime: 101 })).toBe(false);
    expect(markerLive(m, { combatId: "gone", round: 3, turn: 0, worldTime: 101 })).toBe(false);
  });
  it("a hazard's marker never carries a construct clock", () => {
    expect(controlMarker({ sourceActorUuid: "x", chosen, combatId: "cb", round: 3, worldTime: 100, until: { round: 9, turn: 0 }, kind: "hazard" }).until).toBeNull();
    expect(controlMarker({ sourceActorUuid: "x", chosen, combatId: "cb", round: 3, worldTime: 100, until: { round: 9, turn: 0 }, kind: "construct" }).expiresWorldTime).toBeNull();
  });
  it("a missing, malformed or clockless marker is not live", () => {
    expect(markerLive(null, { combatId: "cb", round: 1, turn: 0 })).toBe(false);
    expect(markerLive({ combatId: "cb", round: 3 }, { combatId: "cb", round: 3, turn: 0, worldTime: 0 })).toBe(false);
    expect(markerLive(controlMarker({ sourceActorUuid: "x", chosen, combatId: "cb", round: 3, worldTime: 100, until: null, kind: "hazard" }), { combatId: "cb", round: 3, turn: 0 })).toBe(false);
  });
  it("controlModifier is a -2 circumstance Modifier named Technology Control, or null without the system class", () => {
    class Modifier { constructor(d) { Object.assign(this, d); } }
    const m = controlModifier(Modifier);
    expect(m).toBeInstanceOf(Modifier);
    expect(m).toMatchObject({ label: "Technology Control", slug: "technology-control", modifier: -2, type: "circumstance" });
    expect(controlModifier(null)).toBeNull();
    expect(TECHNOLOGY_CONTROL_FLAG).toBe("technologyControl");
  });
});

describe("the two reviewed entries", () => {
  it.each([[KEYS[0], "0d35d65a621710"], [KEYS[1], "1db7e449a8ad59"]])("%s is shipped, valid and pinned to its text hash", (key, hash) => {
    const e = shipped(key);
    expect(e).toBeTruthy();
    expect(validateProseEntry(e)).toEqual([]);
    expect(e).toMatchObject({ name: "Technology Control", cost: 0, source: "pfs-season-1-bestiary", requirements: [] });
    expect(e.fixture).toEqual({ name: "Technology Control", cost: 0, descriptionHash: hash });
    expect(e.steps).toEqual([{ op: "chooseControlTarget", rangeFeet: 100 }]);
    expect(e.limitations.join(" ")).toMatch(/hazard/);
    expect(validateProseTable(table).problems).toEqual([]);
  });
  it.skipIf(data.missing)("both hashes verify against the real pack items, and a changed text disables the entry", () => {
    requirePf2eDataDir();
    for (const [key, file] of [[KEYS[0], "synthetic-khismar-5-6"], [KEYS[1], "synthetic-khismar-7-8"]]) {
      const real = realItem(file);
      expect(matchProseEntry(table, real).entry?.key, key).toBe(key);
      const drifted = structuredClone(real);
      drifted.system.description.value = drifted.system.description.value.replace("-2", "-3");
      const r = matchProseEntry(table, drifted);
      expect(r.entry).toBeNull();
      expect(r.stale?.name).toBe("Technology Control");
    }
  });
  it("a bad step is dropped by the validator", () => {
    const e = structuredClone(shipped(KEYS[0]));
    e.steps = [{ op: "chooseControlTarget", rangeFeet: 0 }];
    expect(validateProseEntry(e).join(" ")).toMatch(/rangeFeet/);
    e.steps = [{ op: "chooseControlTarget" }];
    expect(validateProseEntry(e).join(" ")).toMatch(/rangeFeet/);
  });
});

describe("the offer and the execution", () => {
  const HTML = (key) => realTextOf(key);
  function realTextOf(key) {
    if (data.missing) return "";
    return realItem(key === KEYS[0] ? "synthetic-khismar-5-6" : "synthetic-khismar-7-8").system.description.value;
  }
  const entryFor = (key) => { const html = HTML(key); return { ...structuredClone(shipped(key)), fixture: { name: "Technology Control", cost: 0, descriptionHash: descriptionHash(html) } }; };
  function setup(key, { frequency = { max: 1, per: "turn", value: 1 }, wo = {} } = {}) {
    const w = world(wo);
    const item = { id: "i1", name: "Technology Control", type: "action", system: { description: { value: HTML(key) }, frequency }, toMessage: vi.fn(async () => {}), update: vi.fn(async () => {}) };
    w.khismar.actor.items = [item];
    const written = [];
    const deps = {
      table: [entryFor(key)], actorActionItems: () => [item], actionItemSlug: () => "technology-control", isAbilityRecharged: () => true,
      controlPairs: vi.fn((combat, khismar, range) => controlPairs(combat, khismar, { rangeFeet: range })),
      writeControlMarker: vi.fn(async (actor, marker) => { written.push([actor, marker]); }),
      endOfNextTurn: vi.fn(() => ({ round: 4, turn: 2 })), worldTime: () => 1000,
    };
    return { ...w, item, deps, written };
  }
  const vocab = (s, actions = 3) => buildNpcProseVocabulary(s.combat, s.khismar, actions, s.deps);
  const run = (s, c) => executeNpcProseCandidate(s.combat, s.khismar, c, s.deps);

  describe.skipIf(data.missing).each(KEYS)("%s", (key) => {
    it("is offered with one technological construct in range, as a free action, naming the pair", () => {
      const s = setup(key);
      const out = vocab(s, 0);
      expect(out).toHaveLength(1);
      expect(out[0]).toMatchObject({ type: "npcSelf", family: "prose", mode: "on", cost: 0, entryKey: key, targetTokenId: "conTok", chosenTokenId: "pcTok" });
      expect(out[0].summary).toContain("conTok");
      expect(out[0].summary).toContain("pcTok");
      expect(out[0].summary).toMatch(/-2/);
    });
    it("is not offered with no technological target, with no pair, or once its use this turn is spent", () => {
      expect(vocab(setup(key, { wo: { construct: { traits: ["construct"] } } }))).toEqual([]);
      expect(vocab(setup(key, { wo: { construct: { pcGx: 30 } } }))).toEqual([]);
      expect(vocab(setup(key, { frequency: { max: 1, per: "turn", value: 0 } }))).toEqual([]);
    });
    it("is not offered when the deps cannot see targets", () => {
      const s = setup(key);
      delete s.deps.controlPairs;
      expect(vocab(s)).toEqual([]);
    });
    it("writes the construct's marker (until its next turn ends), posts the card, uses its frequency, and names the -2", async () => {
      const s = setup(key);
      const [c] = vocab(s);
      const res = await run(s, c);
      expect(res).toMatchObject({ performed: true });
      expect(res.text).toMatch(/conTok/);
      expect(res.text).toMatch(/pcTok/);
      expect(res.text).toMatch(/-2/);
      expect(s.written).toHaveLength(1);
      expect(s.written[0][0].uuid).toBe("Actor.con");
      expect(s.written[0][1]).toEqual({ chosenActorUuid: "Actor.pc", chosenTokenId: "pcTok", sourceActorUuid: "Actor.khismar", combatId: "cb", round: 3, expiresWorldTime: null, until: { round: 4, turn: 2 } });
      expect(s.deps.endOfNextTurn).toHaveBeenCalledWith(s.combat, "con");
      expect(s.item.toMessage).toHaveBeenCalled();
      expect(s.item.update).toHaveBeenCalledWith({ "system.frequency.value": 0 });
    });
    it("a hazard's marker is a 6-second clock in the chosen round", async () => {
      const s = setup(key, { wo: { construct: { traits: [], gx: 12 }, tokens: [hazardToken("hz", 4, 0)] } });
      const [c] = vocab(s);
      expect(c.targetTokenId).toBe("hz");
      await run(s, c);
      expect(s.written[0][1]).toMatchObject({ chosenTokenId: "pcTok", expiresWorldTime: 1006, until: null, round: 3 });
      expect(s.deps.endOfNextTurn).not.toHaveBeenCalled();
    });
    it("a new pick replaces the old one (the write is the whole marker)", async () => {
      const s = setup(key);
      const [c] = vocab(s);
      await run(s, c);
      await run(s, c);
      expect(s.deps.writeControlMarker).toHaveBeenCalledTimes(2);
    });
    it("the pair is re-read live: a target that moved out of reach, or a pick no longer offered, aborts unspent", async () => {
      const s = setup(key);
      const [c] = vocab(s);
      s.pcTok.x = 3000;
      const res = await run(s, c);
      expect(res).toEqual({ performed: false });
      expect(s.written).toEqual([]);
      expect(s.item.update).not.toHaveBeenCalled();
    });
    it("a failed marker write is reported and spends nothing", async () => {
      const s = setup(key);
      s.deps.writeControlMarker.mockRejectedValueOnce(new Error("locked"));
      const [c] = vocab(s);
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(await run(s, c)).toEqual({ performed: false });
      expect(s.item.update).not.toHaveBeenCalled();
    });
  });
});

describe("the pair survives the candidate builder (CI caught the fields being dropped)", () => {
  it("targetTokenId and chosenTokenId are carried from the served entry onto the candidate", async () => {
    const { NPC_SELF_TARGET_FIELDS } = await import("../scripts/agent-candidates.mjs");
    expect(NPC_SELF_TARGET_FIELDS).toEqual(expect.arrayContaining(["targetTokenId", "chosenTokenId"]));
  });
});
