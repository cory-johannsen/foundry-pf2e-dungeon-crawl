import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { takeSpellControl, spellSustainCandidates, withSpellSustainCandidates, executeSpellSustain, sweepSpellsInPlay } from "../scripts/spells-in-play-turn.mjs";
import { recordOf, writeRecord } from "../scripts/spells-in-play.mjs";
import { makeScene, FoundryCollection, MID } from "./helpers/spells-in-play-scene.mjs";

// #2346: the turn module. takeSpellControl is the dependency Manipulate Flames takes control through; the rest is the AI
// controller's per-turn Sustain and the lapse of a spell nobody sustains. Fixtures carry the live shapes: combatants and
// tokens as Collections beside plain Arrays, a Region's `flags.pf2e.origin`, token x/y in pixels and width/height in cells,
// `combatant.getFlag(MODULE_ID, "agentControlled")` a boolean, `system.duration` on the resolved spell item.
const GRID = 100;
const combatantOf = (id, { actorUuid = `Actor.${id}`, tokenId = `${id}Tok`, x = 0, y = 0, hp = 20, ai = true, disposition = -1, defeated = false } = {}) => ({
  id, name: `${id[0].toUpperCase()}${id.slice(1)}`, isDefeated: defeated,
  actor: { uuid: actorUuid, system: { attributes: { hp: { value: hp, max: 20 } } } },
  token: { id: tokenId, x, y, width: 1, height: 1, disposition },
  getFlag: (m, k) => (m === MID && k === "agentControlled" ? ai : undefined),
});
const regionOf = (id, { traits = ["fire"], x = 800, y = 500, cells = 1, name = "Wall of Fire" } = {}) => ({
  id, name, flags: { pf2e: { origin: { type: "spell", actor: "Actor.mage1", uuid: "Actor.mage1.Item.sp1", name, traits, castRank: 4 } } },
  bounds: { x, y, width: cells * GRID, height: GRID },
  testPoint: (p) => p.x >= x && p.x < x + cells * GRID && p.y >= y && p.y < y + GRID,
});
const baseRecord = (over = {}) => ({
  sourceId: "region:r1", regionId: "r1", name: "Wall of Fire", rank: 4, controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon",
  sustained: true, maxRounds: 10, beganRound: 2, sustainedRound: 3, until: { round: 5, turn: 1 }, takenFromEnemy: false, since: 3, ...over,
});

let whispers;
beforeEach(() => {
  whispers = [];
  globalThis.game = { user: { isGM: true }, users: {} };
  globalThis.ChatMessage = { create: vi.fn(async (d) => { whispers.push(d); }), getWhisperRecipients: () => [{ id: "gm1" }] };
  globalThis.foundry = { ...(globalThis.foundry ?? {}), utils: { ...(globalThis.foundry?.utils ?? {}), escapeHTML: (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;") } };
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); });

function world({ records = { "region:r1": baseRecord() }, regions = [regionOf("r1")], dragon = {}, others = [], round = 4, turn = 0, tokens } = {}) {
  const d = combatantOf("dragon", { x: 0, y: 0, ...dragon });
  const all = [d, ...others];
  const scene = makeScene({ flags: { spellsInPlay: records }, regions, tokens: tokens ?? all.map((c) => ({ id: c.token.id, actor: c.actor })) });
  const combat = { id: "cb", round, turn, scene, turns: all, combatants: new FoundryCollection(all) };
  return { d, scene, combat, all };
}
const enemyAt = (id, gx, gy) => combatantOf(id, { x: gx * GRID, y: gy * GRID, disposition: 1 });

describe("takeSpellControl", () => {
  const dragon = combatantOf("dragon");
  const goblin = combatantOf("goblin");
  it("transfers control to the combatant: its token and actor, this round, until the end of its next turn", async () => {
    const scene = makeScene();
    const combat = { id: "cb", round: 4, turn: 1, scene, turns: [dragon, goblin], combatants: [dragon, goblin] };
    const rec = await takeSpellControl(combat, { id: "token:bz" }, dragon, { takenFromEnemy: true });
    expect(rec).toMatchObject({ sourceId: "token:bz", controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon", sustainedRound: 4, until: { round: 5, turn: 1 }, takenFromEnemy: true });
    expect(recordOf(scene, "token:bz")).toEqual(rec);
  });
  it("an unknown or missing flag counts as not taken from an enemy", async () => {
    const scene = makeScene();
    const combat = { id: "cb", round: 2, turn: 0, scene, turns: [dragon], combatants: [dragon] };
    expect((await takeSpellControl(combat, { id: "token:bz" }, dragon)).takenFromEnemy).toBe(false);
  });
});

describe("the AI controller's Sustain candidate", () => {
  const cands = (w, over = {}) => spellSustainCandidates(w.combat, w.d, over.actions ?? 3, over.opponents ?? w.all.filter((c) => c !== w.d));

  it("is offered with an opponent in the area, with its shape", () => {
    const w = world({ others: [enemyAt("orc", 8, 5)] });
    const [c] = cands(w);
    expect(c).toMatchObject({ id: "sustain:spell:region:r1", type: "sustain", cost: 1, spellSourceId: "region:r1", abilitySlug: "spell:region:r1", affectedCount: 1 });
    expect(c.name).toContain("Wall of Fire");
    expect(c.summary).toContain("Wall of Fire");
    expect(c.score).toBeGreaterThanOrEqual(1);
  });
  it("is offered with an opponent within 1 square of the area, and not 2 squares away", () => {
    expect(cands(world({ others: [enemyAt("orc", 9, 6)] }))).toHaveLength(1);
    expect(cands(world({ others: [enemyAt("orc", 7, 4)] }))).toHaveLength(1);
    expect(cands(world({ others: [enemyAt("orc", 10, 5)] }))).toEqual([]);
    expect(cands(world({ others: [enemyAt("orc", 8, 7)] }))).toEqual([]);
  });
  it("counts a large opponent by every square it covers", () => {
    // origin (6,5) is 2 squares from the area at (8,5); its second column (7,5) is adjacent to it
    const ogre = enemyAt("ogre", 6, 5);
    ogre.token.width = 2; ogre.token.height = 2;
    expect(cands(world({ others: [ogre] }))).toHaveLength(1);
    const small = enemyAt("imp", 6, 5);
    expect(cands(world({ others: [small] }))).toEqual([]);
    const tall = enemyAt("giant", 8, 3);
    tall.token.width = 1; tall.token.height = 2;
    expect(cands(world({ others: [tall] }))).toHaveLength(1);
  });
  it("is offered for a spell taken from an enemy even with nobody near, and not otherwise", () => {
    expect(cands(world({ records: { "region:r1": baseRecord({ takenFromEnemy: true }) }, others: [enemyAt("orc", 14, 9)] }))).toHaveLength(1);
    expect(cands(world({ records: { "region:r1": baseRecord({ takenFromEnemy: false }) }, others: [enemyAt("orc", 14, 9)] }))).toEqual([]);
  });
  it("reads a non-fire spell Region's area through testPoint (a 3-square line)", () => {
    const w = (gx) => world({ records: { "region:r2": baseRecord({ sourceId: "region:r2", regionId: "r2", name: "Wall of Force" }) }, regions: [regionOf("r2", { traits: ["force"], cells: 3, name: "Wall of Force" })], others: [enemyAt("orc", gx, 5)] });
    expect(cands(w(10))).toHaveLength(1);
    expect(cands(w(11))).toHaveLength(1);
    expect(cands(w(12))).toEqual([]);
  });
  it("ignores a defeated opponent", () => {
    const orc = enemyAt("orc", 8, 5);
    orc.isDefeated = true;
    expect(cands(world({ others: [orc] }))).toEqual([]);
  });
  it("uses the squares the Region really covers, not its whole bounding box", () => {
    const r = regionOf("r1", { cells: 3 });
    r.testPoint = (p) => p.x >= 800 && p.x < 900; // only the first of three squares
    const w = (gx) => world({ regions: [r], others: [enemyAt("orc", gx, 5)] });
    expect(cands(w(9))).toHaveLength(1);
    expect(cands(w(11))).toEqual([]);
  });
  it("uses the whole box for a non-fire Region that cannot test a point", () => {
    const r = regionOf("r2", { traits: ["force"], cells: 3, name: "Wall of Force" });
    delete r.testPoint;
    const w = (gx) => world({ records: { "region:r2": baseRecord({ sourceId: "region:r2", regionId: "r2" }) }, regions: [r], others: [enemyAt("orc", gx, 5)] });
    expect(cands(w(10))).toHaveLength(1);
    expect(cands(w(12))).toEqual([]);
  });
  it("a token whose actor uuid differs still controls by its token id", () => {
    const orc = enemyAt("orc", 8, 5);
    expect(cands(world({ others: [orc], records: { "region:r1": baseRecord({ controllerActorUuid: "Actor.elsewhere" }) } }))).toHaveLength(1);
  });
  it("reads a hand-registered or tagged fire's area from its own square", () => {
    const records = { "token:bz": baseRecord({ sourceId: "token:bz", regionId: null }) };
    const brazier = { id: "bz", x: 800, y: 500, width: 1, height: 1, flags: {}, getFlag: (m, k) => (m === MID && k === "fireSource" ? { kind: "brazier", magical: true } : undefined), light: { dim: 0, bright: 0 } };
    const w = world({ records, regions: [], others: [enemyAt("orc", 9, 5)] });
    w.scene.tokens.set("bz", brazier);
    expect(cands(w)).toHaveLength(1);
    const far = world({ records, regions: [], others: [enemyAt("orc", 11, 5)] });
    far.scene.tokens.set("bz", brazier);
    expect(cands(far)).toEqual([]);
  });
  it("is not offered without an action, to a player-controlled combatant, to a non-controller, or for an unsustained spell", () => {
    const orc = enemyAt("orc", 8, 5);
    expect(cands(world({ others: [orc] }), { actions: 0 })).toEqual([]);
    expect(cands(world({ others: [orc], dragon: { ai: false } }))).toEqual([]);
    const w = world({ others: [orc, combatantOf("goblin", { x: 0, y: 100 })] });
    expect(spellSustainCandidates(w.combat, w.all[2], 3, [orc])).toEqual([]);
    expect(cands(world({ records: { "region:r1": baseRecord({ sustained: false }) }, others: [enemyAt("orc", 8, 5)] }))).toEqual([]);
    expect(cands(world({ records: {}, others: [enemyAt("orc", 8, 5)] }))).toEqual([]);
  });
  it("is not offered once the spell has run its full duration", () => {
    expect(cands(world({ round: 12, records: { "region:r1": baseRecord({ beganRound: 2, maxRounds: 10 }) }, others: [enemyAt("orc", 8, 5)] }))).toEqual([]);
    expect(cands(world({ round: 11, records: { "region:r1": baseRecord({ beganRound: 2, maxRounds: 10 }) }, others: [enemyAt("orc", 8, 5)] }))).toHaveLength(1);
  });
  it("matches the controller by actor uuid when the token id differs (an unlinked token), and by token id first", () => {
    const orc = enemyAt("orc", 8, 5);
    expect(cands(world({ others: [orc], records: { "region:r1": baseRecord({ controllerTokenId: "otherTok" }) } }))).toHaveLength(1);
    expect(cands(world({ others: [orc], records: { "region:r1": baseRecord({ controllerTokenId: "otherTok", controllerActorUuid: "Actor.elsewhere" }) } }))).toEqual([]);
  });
  it("never throws on a missing scene, a Region that is gone or a record with no area", () => {
    const orc = enemyAt("orc", 8, 5);
    const w = world({ others: [orc], regions: [] });
    expect(() => cands(w)).not.toThrow();
    expect(spellSustainCandidates({ scene: null }, w.d, 3, [orc])).toEqual([]);
    expect(spellSustainCandidates(null, w.d, 3, [orc])).toEqual([]);
  });
  it("withSpellSustainCandidates puts the candidates before endTurn and leaves the list alone with none", () => {
    const w = world({ others: [enemyAt("orc", 8, 5)] });
    const list = [{ id: "a", type: "npcStrike" }, { id: "end", type: "endTurn" }];
    const out = withSpellSustainCandidates(list, w.combat, w.d, 3, [w.all[1]]);
    expect(out.map((c) => c.id)).toEqual(["a", "sustain:spell:region:r1", "end"]);
    expect(withSpellSustainCandidates(list, world({ records: {} }).combat, w.d, 3, [])).toBe(list);
    expect(withSpellSustainCandidates([{ id: "a" }], w.combat, w.d, 3, [w.all[1]]).map((c) => c.id)).toEqual(["a", "sustain:spell:region:r1"]);
  });
});

describe("executing the Sustain", () => {
  const candidate = { type: "sustain", spellSourceId: "region:r1", abilitySlug: "spell:region:r1" };
  it("marks this round sustained and moves until to the end of the controller's next turn", async () => {
    const w = world({ round: 5, turn: 0, others: [enemyAt("orc", 8, 5)] });
    const res = await executeSpellSustain(w.combat, w.d, candidate);
    expect(res).toMatchObject({ performed: true, tone: "success" });
    expect(res.text).toContain("Wall of Fire");
    expect(recordOf(w.scene, "region:r1")).toMatchObject({ sustainedRound: 5, until: { round: 6, turn: 1 }, controllerTokenId: "dragonTok", beganRound: 2 });
  });
  it("performs nothing for a missing record, a non-controller, an unsustained spell, or a failed write", async () => {
    const w = world({ others: [enemyAt("orc", 8, 5)] });
    expect(await executeSpellSustain(w.combat, w.d, { ...candidate, spellSourceId: "region:zz" })).toEqual({ performed: false });
    expect(await executeSpellSustain(w.combat, w.all[1], candidate)).toEqual({ performed: false });
    const u = world({ records: { "region:r1": baseRecord({ sustained: false }) } });
    expect(await executeSpellSustain(u.combat, u.d, candidate)).toEqual({ performed: false });
    w.scene.setFlag = vi.fn(async () => { throw new Error("db"); });
    expect(await executeSpellSustain(w.combat, w.d, candidate)).toEqual({ performed: false });
  });
});

describe("the lapse sweep", () => {
  const note = () => whispers.map((m) => m.content).join("\n");

  it("an unsustained fire Region ends at the controller's turn end: the Region is removed, the record dropped, the GM told why", async () => {
    const w = world({ round: 5, turn: 1 });
    await sweepSpellsInPlay(w.combat);
    expect(w.scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Region", ["r1"]);
    expect(recordOf(w.scene, "region:r1")).toBeNull();
    expect(whispers).toHaveLength(1);
    expect(whispers[0].whisper).toEqual(["gm1"]);
    expect(note()).toMatch(/Wall of Fire/);
    expect(note()).toMatch(/Dragon/);
    expect(note()).toMatch(/did not Sustain/);
  });
  it("keeps it before until, and when it was sustained again (until moved)", async () => {
    const early = world({ round: 5, turn: 0 });
    await sweepSpellsInPlay(early.combat);
    expect(recordOf(early.scene, "region:r1")).not.toBeNull();
    expect(early.scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    const moved = world({ round: 5, turn: 1, records: { "region:r1": baseRecord({ until: { round: 6, turn: 1 } }) } });
    await sweepSpellsInPlay(moved.combat);
    expect(recordOf(moved.scene, "region:r1")).not.toBeNull();
    expect(whispers).toEqual([]);
  });
  it("a later round than until also ends it", async () => {
    const w = world({ round: 7, turn: 0 });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).toBeNull();
  });
  it("a non-fire Region is removed the same way", async () => {
    const w = world({ round: 5, turn: 1, records: { "region:r2": baseRecord({ sourceId: "region:r2", regionId: "r2", name: "Wall of Force" }) }, regions: [regionOf("r2", { traits: ["force"], name: "Wall of Force" })] });
    await sweepSpellsInPlay(w.combat);
    expect(w.scene.deleteEmbeddedDocuments).toHaveBeenCalledWith("Region", ["r2"]);
    expect(recordOf(w.scene, "region:r2")).toBeNull();
    expect(note()).toMatch(/Wall of Force/);
  });
  it("a fire is put out through extinguish (the Region deleted, and the older controller entry cleared too)", async () => {
    const w = world({ round: 5, turn: 1, regions: [regionOf("r1")] });
    w.scene.flags[MID].fireControllers = { "region:r1": { controllerTokenId: "dragonTok", controllerActorUuid: "Actor.dragon", since: 3 } };
    await sweepSpellsInPlay(w.combat);
    expect(w.scene.update).toHaveBeenCalledWith({ [`flags.${MID}.spellsInPlay.-=region:r1`]: null });
    expect(w.scene.regions.get("r1")).toBeUndefined();
  });
  it("a dead controller ends it at once, and only once", async () => {
    const w = world({ round: 4, turn: 0, dragon: { hp: 0 } });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).toBeNull();
    expect(note()).toMatch(/is gone|no longer|dead|down/i);
    await sweepSpellsInPlay(w.combat);
    expect(whispers).toHaveLength(1);
    expect(w.scene.deleteEmbeddedDocuments).toHaveBeenCalledTimes(1);
  });
  it("a defeated controller counts as lost too", async () => {
    const w = world({ dragon: { defeated: true } });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).toBeNull();
  });
  it("a controller whose token is gone from the combat and the scene ends it at once; one still on the scene (not in this combat) is left alone", async () => {
    const gone = world({ records: { "region:r1": baseRecord({ controllerTokenId: "vanishedTok", controllerActorUuid: "Actor.vanished" }) }, tokens: [] });
    await sweepSpellsInPlay(gone.combat);
    expect(recordOf(gone.scene, "region:r1")).toBeNull();
    const elsewhere = world({ records: { "region:r1": baseRecord({ controllerTokenId: "pcTok", controllerActorUuid: "Actor.pc" }) }, tokens: [{ id: "pcTok", actor: { uuid: "Actor.pc" } }] });
    await sweepSpellsInPlay(elsewhere.combat);
    expect(recordOf(elsewhere.scene, "region:r1")).not.toBeNull();
  });
  it("a record with no controller token at all is left alone (nobody to call gone)", async () => {
    const w = world({ round: 5, turn: 1, records: { "region:r1": baseRecord({ controllerTokenId: null, controllerActorUuid: null }) } });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).not.toBeNull();
  });
  it("a throw while ending one spell (a non-fire Region that will not delete) does not stop the next", async () => {
    const records = { "region:r2": baseRecord({ sourceId: "region:r2", regionId: "r2", name: "Wall of Force" }), "region:r3": baseRecord({ sourceId: "region:r3", regionId: "r3", name: "Wall of Stone" }) };
    const w = world({ round: 5, turn: 1, records, regions: [regionOf("r2", { traits: ["force"] }), regionOf("r3", { traits: ["earth"] })] });
    const real = w.scene.deleteEmbeddedDocuments;
    w.scene.deleteEmbeddedDocuments = vi.fn(async (t, ids) => { if (ids[0] === "r2") throw new Error("locked"); return real(t, ids); });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r3")).toBeNull();
    expect(recordOf(w.scene, "region:r2")).not.toBeNull();
  });
  it("a player-controlled record is never ended, past until, past maxRounds or with the controller down", async () => {
    const w = world({ round: 30, turn: 1, dragon: { ai: false, hp: 0 }, records: { "region:r1": baseRecord({ beganRound: 1 }) } });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).not.toBeNull();
    expect(w.scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(whispers).toEqual([]);
  });
  it("a spell that is not sustained is untouched", async () => {
    const w = world({ round: 30, turn: 1, records: { "region:r1": baseRecord({ sustained: false, beganRound: 1 }) }, dragon: { hp: 0 } });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).not.toBeNull();
    expect(w.scene.deleteEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("a sustained spell past its maxRounds ends even when it was sustained this round", async () => {
    const w = world({ round: 12, turn: 0, records: { "region:r1": baseRecord({ beganRound: 2, maxRounds: 10, until: { round: 13, turn: 1 } }) } });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).toBeNull();
    expect(note()).toMatch(/full duration/);
    const within = world({ round: 11, turn: 0, records: { "region:r1": baseRecord({ beganRound: 2, maxRounds: 10, until: { round: 13, turn: 1 } }) } });
    await sweepSpellsInPlay(within.combat);
    expect(recordOf(within.scene, "region:r1")).not.toBeNull();
  });
  it("a record with no until is not lapsed on the turn clock", async () => {
    const w = world({ round: 9, turn: 1, records: { "region:r1": baseRecord({ until: null }) } });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).not.toBeNull();
  });
  it("a Region that is already gone drops the record without throwing", async () => {
    const w = world({ round: 5, turn: 1, regions: [] });
    await expect(sweepSpellsInPlay(w.combat)).resolves.toBeUndefined();
    expect(recordOf(w.scene, "region:r1")).toBeNull();
  });
  it("one failing record does not stop the others, and a failed GM note does not throw", async () => {
    const records = { "region:r1": baseRecord(), "region:r2": baseRecord({ sourceId: "region:r2", regionId: "r2", name: "Wall of Force" }) };
    const w = world({ round: 5, turn: 1, records, regions: [regionOf("r1"), regionOf("r2", { traits: ["force"], name: "Wall of Force" })] });
    const real = w.scene.deleteEmbeddedDocuments;
    w.scene.deleteEmbeddedDocuments = vi.fn(async (t, ids) => { if (ids[0] === "r1") throw new Error("locked"); return real(t, ids); });
    await expect(sweepSpellsInPlay(w.combat)).resolves.toBeUndefined();
    expect(recordOf(w.scene, "region:r2")).toBeNull();
    globalThis.ChatMessage.create = vi.fn(async () => { throw new Error("chat down"); });
    const v = world({ round: 5, turn: 1 });
    await expect(sweepSpellsInPlay(v.combat)).resolves.toBeUndefined();
    expect(recordOf(v.scene, "region:r1")).toBeNull();
  });
  it("only the active GM sweeps; a missing scene or combat is a no-op", async () => {
    globalThis.game = { user: { isGM: false }, users: {} };
    const w = world({ round: 5, turn: 1 });
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).not.toBeNull();
    globalThis.game = { user: { isGM: true }, users: {} };
    await expect(sweepSpellsInPlay({ round: 1, turn: 0, combatants: [] })).resolves.toBeUndefined();
    await expect(sweepSpellsInPlay(null)).resolves.toBeUndefined();
  });
  it("controllers are found in a Collection and in a plain Array of combatants", async () => {
    const w = world({ round: 5, turn: 1 });
    w.combat.combatants = w.all;
    await sweepSpellsInPlay(w.combat);
    expect(recordOf(w.scene, "region:r1")).toBeNull();
  });
});
