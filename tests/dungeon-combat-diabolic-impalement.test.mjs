// #2213: Diabolic Impalement through the REAL entries: the vocabulary (computeNpcSelfEntries -> buildNpcSelfVocabulary ->
// buildNpcSelfCandidates and getPendingAgentTurn), the dispatch (executeNpcSelfCandidate, applyAgentDecision) and the real
// runProximityTurnReactions for the turn-end spirit damage. The item is the real pf2e 8.7.2 text of both Diabolic Archdragon
// variants, the table the shipped one, the grab record written by the module's own recordGrab through a Foundry-style flag store.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeNpcSelfEntries, executeNpcSelfCandidate, getPendingAgentTurn, applyAgentDecision, runProximityTurnReactions } from "../scripts/dungeon-combat.mjs";
import { buildNpcSelfVocabulary, buildNpcSelfCandidates } from "../scripts/agent-candidates.mjs";
import { recordGrab, grabEntriesOf, carrierHasImpaled, currentGrabTargets, setGrabCarry, releaseGrab } from "../scripts/dungeon-strike-riders.mjs";
import { carryAllowance, setCarryTable } from "../scripts/npc-carry.mjs";
import { TABLE, REAL_TEXT, MODULE, installWorld, state, world, pick } from "./helpers/diabolic-impalement-world.mjs";

beforeEach(() => {
  installWorld();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  setCarryTable(null);
  vi.restoreAllMocks();
});

const SHAPES = [
  { name: "plain (Array conditions, list record)", live: false, recordForm: "list" },
  { name: "live-shaped (Collection conditions, old flat record)", live: true, recordForm: "flat" },
];
const diabolic = (entries) => entries.filter((e) => e.family === "diabolicImpalement");

describe.each(SHAPES)("the offer: $name", ({ live, recordForm }) => {
  const w = (extra = {}) => world({ live, recordForm, ...extra });
  const offered = async (board, remaining = 3) => diabolic(await computeNpcSelfEntries(board.combat, board.dragon, remaining));

  it("offers one option for a creature Grabbed in a claw, naming the creature and its Fortitude DC", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws", fortDc: 33 }] });
    const entries = await offered(board);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ family: "diabolicImpalement", cost: 1, targetId: "pc", itemId: "di1", slug: "diabolic-impalement", name: "Diabolic Impalement" });
    expect(entries[0].affectedIds).toEqual(["pc"]);
    expect(entries[0].summary).toContain("pc");
    expect(entries[0].summary).toContain("Fortitude DC 33");
    expect(entries[0].summary).toMatch(/7d10 piercing/);
    expect(entries[0].summary).toMatch(/2d10 spirit/);
  });

  it("offers a Restrained creature too", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws", conditions: ["restrained"] }] });
    expect(await offered(board)).toHaveLength(1);
  });

  it("matches the limb as a case-insensitive substring ('Claws', 'left-claw')", async () => {
    const a = await w({ victims: [{ id: "pc", limb: "Claws" }] });
    expect(await offered(a)).toHaveLength(1);
    const b = await w({ victims: [{ id: "pc", limb: "left-claw" }] });
    expect(await offered(b)).toHaveLength(1);
  });

  it("offers once per qualifying held creature (two in claws, one in the jaws)", async () => {
    if (recordForm === "flat") return; // the old flat record holds one creature; the list form holds several
    const board = await w({ victims: [{ id: "a", limb: "claws" }, { id: "b", limb: "claws", gy: 2 }, { id: "c", limb: "jaws", gy: 0 }] });
    const entries = await offered(board);
    expect(entries.map((e) => e.targetId).sort()).toEqual(["a", "b"]);
  });

  it("is not offered for a null limb (the spec's owner-review point)", async () => {
    expect(await offered(await w({ victims: [{ id: "pc", limb: null }] }))).toEqual([]);
  });

  it("is not offered for a non-claw limb", async () => {
    for (const limb of ["jaws", "tail", "wings"]) expect(await offered(await w({ victims: [{ id: "pc", limb }] })), limb).toEqual([]);
  });

  it("is not offered for a non-string limb", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws" }] });
    const entry = board.flags.grabs.dragon.targets?.[0] ?? board.flags.grabs.dragon;
    entry.limb = 7;
    expect(await offered(board)).toEqual([]);
  });

  it("is not offered when the target is neither Grabbed nor Restrained (a stale record)", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws", conditions: ["frightened"] }] });
    expect(await offered(board)).toEqual([]);
  });

  it("is not offered when the target is defeated or the dragon is", async () => {
    const a = await w();
    a.who("pc").isDefeated = true;
    expect(await offered(a)).toEqual([]);
    const b = await w();
    b.dragon.isDefeated = true;
    expect(await offered(b)).toEqual([]);
  });

  it("is not offered for a record that is already impaled", async () => {
    const board = await w();
    const entry = board.flags.grabs.dragon.targets?.[0] ?? board.flags.grabs.dragon;
    entry.impaled = true;
    expect(await offered(board)).toEqual([]);
  });

  it("is not offered while the dragon already carries an impaled creature (no second impale), for any other claw-held creature", async () => {
    if (recordForm === "flat") return;
    const board = await w({ victims: [{ id: "a", limb: "claws" }, { id: "b", limb: "claws", gy: 2 }] });
    board.flags.grabs.dragon.targets[0].impaled = true;
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(true);
    expect(await offered(board)).toEqual([]);
  });

  it("an impaled record whose creature is no longer Grabbed does not block a new impale", async () => {
    if (recordForm === "flat") return;
    const board = await w({ victims: [{ id: "a", limb: "claws" }, { id: "b", limb: "claws", gy: 2 }] });
    board.flags.grabs.dragon.targets[0].impaled = true;
    await board.who("a").actor.decreaseCondition("grabbed");
    expect((await offered(board)).map((e) => e.targetId)).toEqual(["b"]);
  });

  it("is not offered for drifted text (the hash no longer matches)", async () => {
    const board = await w({ itemOverrides: { text: REAL_TEXT.replace("7d10", "8d10") } });
    expect(await offered(board)).toEqual([]);
  });

  it("is not offered to a creature without the row (another name, or the table failed to load)", async () => {
    expect(await offered(await w({ withItem: false }))).toEqual([]);
    const board = await w();
    setCarryTable([]);
    expect(await offered(board)).toEqual([]);
  });

  it("is not offered when the Fortitude DC is unreadable (the compendium shape has no derived dc)", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws", saves: "compendium" }] });
    expect(await offered(board)).toEqual([]);
  });

  it("is not offered with no actions left", async () => {
    expect(await offered(await w(), 0)).toEqual([]);
  });

  it("is not offered with no grab at all", async () => {
    expect(await offered(await w({ victims: [{ id: "pc" }] }))).toEqual([]);
  });

  it("the spellcaster variant (same real text) is offered too", async () => {
    const board = await w({ variant: "Diabolic Archdragon (Spellcaster)" });
    expect(await offered(board)).toHaveLength(1);
  });
});

describe("the real vocabulary pipeline and the pending turn", () => {
  it("buildNpcSelfVocabulary and buildNpcSelfCandidates carry one candidate per held creature, keyed by target", async () => {
    const board = await world({ victims: [{ id: "a", limb: "claws" }, { id: "b", limb: "claws", gy: 2 }] });
    const entries = await computeNpcSelfEntries(board.combat, board.dragon, 3);
    const vocabulary = buildNpcSelfVocabulary({ npcSelfEntries: entries, turnState: null });
    const picks = [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "a" }, { type: "npcSelf", slug: "diabolic-impalement", targetId: "b" }];
    const candidates = buildNpcSelfCandidates({ npcSelfVocabulary: vocabulary, picks });
    expect(candidates.map((c) => c.id).sort()).toEqual(["npcSelf:di1:a", "npcSelf:di1:b"]);
    expect(candidates.every((c) => c.family === "diabolicImpalement")).toBe(true);
  });

  it("getPendingAgentTurn offers it in the turn's npcSelf vocabulary, and nothing for a creature in the jaws", async () => {
    const claw = await world({ picks: [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "pc" }] });
    const pending = await getPendingAgentTurn(claw.combat);
    expect(pending.npcSelfVocabulary.filter((v) => v.family === "diabolicImpalement")).toEqual([
      expect.objectContaining({ type: "npcSelf", slug: "diabolic-impalement", targetId: "pc", cost: 1, itemId: "di1" }),
    ]);
    expect(pending.candidates.map((c) => c.id)).toContain("npcSelf:di1:pc");
    const jaws = await world({ victims: [{ id: "pc", limb: "jaws" }], picks: [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "pc" }] });
    expect((await getPendingAgentTurn(jaws.combat)).npcSelfVocabulary.filter((v) => v.family === "diabolicImpalement")).toEqual([]);
  });
});

describe.each(SHAPES)("the dispatch (executeNpcSelfCandidate): $name", ({ live, recordForm }) => {
  const w = (extra = {}) => world({ live, recordForm, ...extra });
  const run = (board, target = "pc") => executeNpcSelfCandidate(board.combat, board.dragon, pick(target));
  const record = (board, id = "pc") => grabEntriesOf(board.combat, "dragon").find((e) => e.targetId === id);

  it("success: the usage card posts first, an Athletics check against the Fortitude DC, 7d10 piercing once, then the record converts in place", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws", fortDc: 33 }] });
    const result = await run(board);
    expect(result).toMatchObject({ performed: true, attacks: 1, degree: "success", tone: "success", target: { id: "pc" } });
    expect(board.item.toMessage.mock.invocationCallOrder[0]).toBeLessThan(board.dragon.actor.skills.athletics.roll.mock.invocationCallOrder[0]);
    expect(board.dragon.actor.skills.athletics.roll).toHaveBeenCalledWith(expect.objectContaining({ dc: { value: 33 } }));
    const pc = board.who("pc");
    expect(pc.actor.applyDamage).toHaveBeenCalledTimes(1);
    const call = pc.actor.applyDamage.mock.calls[0][0];
    expect(call.rollOptions, "#3385: the one impaled creature is not an area-damage target").toBeUndefined();
    expect(call.damage.formula).toBe("(7d10)[piercing]");
    expect(call.damage.multiplier).toBe(1);
    expect(call.outcome).toBe("failure");
    expect(pc.actor.system.attributes.hp.value).toBe(65);
    // converted in place
    const rec = record(board);
    expect(rec).toMatchObject({ targetId: "pc", impaled: true, escapeDc: 44 });
    expect(rec.limb ?? null).toBeNull();
    expect(rec.expiresOnGrabberTurn).toBeUndefined();
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(true);
    expect(currentGrabTargets(board.combat, board.dragon)).toHaveLength(1);
    expect(pc.actor.increaseCondition).not.toHaveBeenCalled(); // already Grabbed: no second condition
  });

  it("critical success: the damage is doubled (a basic-save critical failure doubles) and the record converts", async () => {
    state.degree = 3;
    const board = await w();
    const result = await run(board);
    expect(result).toMatchObject({ performed: true, degree: "criticalSuccess", tone: "success" });
    const call = board.who("pc").actor.applyDamage.mock.calls[0][0];
    expect(call.damage.multiplier).toBe(2);
    expect(call.outcome).toBe("criticalFailure");
    expect(board.who("pc").actor.system.attributes.hp.value).toBe(30);
    expect(record(board).impaled).toBe(true);
  });

  it("a Restrained creature converts as well and stays Restrained", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws", conditions: ["restrained"] }] });
    await run(board);
    expect(record(board)).toMatchObject({ impaled: true });
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(true);
  });

  it("failure: nothing changes, the record and the claw hold stay, the action is spent", async () => {
    state.degree = 1;
    const board = await w();
    const before = structuredClone(grabEntriesOf(board.combat, "dragon"));
    const result = await run(board);
    expect(result).toMatchObject({ performed: true, attacks: 1, degree: "failure", tone: "failure" });
    expect(board.who("pc").actor.applyDamage).not.toHaveBeenCalled();
    expect(grabEntriesOf(board.combat, "dragon")).toEqual(before);
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(false);
    expect(result.gmNote).toBeUndefined();
  });

  it("critical failure: nothing changes but a GM note", async () => {
    state.degree = 0;
    const board = await w();
    const before = structuredClone(grabEntriesOf(board.combat, "dragon"));
    const result = await run(board);
    expect(result).toMatchObject({ performed: true, attacks: 1, degree: "criticalFailure", tone: "failure" });
    expect(result.gmNote).toMatch(/Diabolic Impalement/);
    expect(result.gmNote).toMatch(/pc/);
    expect(board.who("pc").actor.applyDamage).not.toHaveBeenCalled();
    expect(grabEntriesOf(board.combat, "dragon")).toEqual(before);
  });

  it("a check that cannot be rolled (null or a throw) performs nothing and changes nothing", async () => {
    state.athleticsThrows = true;
    const board = await w();
    expect(await run(board)).toEqual({ performed: false });
    expect(board.who("pc").actor.applyDamage).not.toHaveBeenCalled();
    expect(record(board).impaled).toBeUndefined();
    const noRoll = await w();
    noRoll.dragon.actor.skills.athletics.roll = undefined;
    expect(await run(noRoll)).toEqual({ performed: false });
  });

  it("a target defeated by the damage is not converted and its grab ends", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws", type: "npc", hp: 20 }] });
    const result = await run(board);
    expect(result.performed).toBe(true);
    expect(board.who("pc").isDefeated).toBe(true);
    expect(grabEntriesOf(board.combat, "dragon")).toEqual([]);
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(false);
  });

  it("a creature dropped to 0 Hit Points but still on the board (a dying character) is not converted", async () => {
    const board = await w({ victims: [{ id: "pc", limb: "claws", hp: 20 }] });
    await run(board);
    expect(board.who("pc").actor.system.attributes.hp.value).toBe(0);
    expect(record(board)?.impaled).toBeUndefined();
  });

  it("a target that lost its grab condition after the damage is not converted", async () => {
    const board = await w();
    board.who("pc").actor.applyDamage = vi.fn(async () => { await board.who("pc").actor.decreaseCondition("grabbed"); });
    await run(board);
    expect(record(board)?.impaled).toBeUndefined();
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(false);
  });

  it("refuses a stale option: a target no longer Grabbed, a jaw-held one, or a dragon already impaling, without rolling", async () => {
    const gone = await w();
    await gone.who("pc").actor.decreaseCondition("grabbed");
    expect(await run(gone)).toEqual({ performed: false });
    const jaws = await w({ victims: [{ id: "pc", limb: "jaws" }] });
    expect(await run(jaws)).toEqual({ performed: false });
    if (recordForm === "list") {
      const second = await w({ victims: [{ id: "a", limb: "claws" }, { id: "b", limb: "claws", gy: 2 }] });
      expect(await run(second, "a")).toMatchObject({ performed: true });
      expect(await run(second, "b")).toEqual({ performed: false });
      expect(second.dragon.actor.skills.athletics.roll).toHaveBeenCalledTimes(1);
    }
    for (const b of [gone, jaws]) expect(b.dragon.actor.skills.athletics.roll).not.toHaveBeenCalled();
  });

  it("a candidate naming a creature the dragon does not qualify to impale performs nothing (the option is re-resolved live)", async () => {
    if (recordForm === "flat") return;
    const board = await w({ victims: [{ id: "a", limb: "claws" }, { id: "b", limb: "jaws", gy: 2 }] });
    expect(await run(board, "b")).toEqual({ performed: false });
    expect(await run(board, "nobody")).toEqual({ performed: false });
    expect(board.dragon.actor.skills.athletics.roll).not.toHaveBeenCalled();
  });

  it("the conversion keeps the carry block (the creature keeps moving with the dragon) and frees the claw for another Grab", async () => {
    if (recordForm === "flat") return;
    const board = await w({ victims: [{ id: "pc", limb: "claws" }, { id: "other", limb: undefined, gy: 2 }] });
    await setGrabCarry(board.combat, "dragon", { mode: "land", restoreElevation: 0, encumberedApplied: false }, { targetId: "pc" });
    await run(board);
    expect(record(board).carry).toMatchObject({ mode: "land", restoreElevation: 0 });
    // the claw is free: a second Grab (recordGrab's default single-creature rule) keeps the impaled record
    await board.who("other").actor.increaseCondition("grabbed");
    await recordGrab(board.combat, board.dragon, board.who("other"), { limb: "claws" });
    expect(grabEntriesOf(board.combat, "dragon").map((e) => e.targetId).sort()).toEqual(["other", "pc"]);
    expect(record(board, "pc").impaled).toBe(true);
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(true);
    // and the carry rule still carries the impaled creature (and only it) on a Stride
    const impaled = carryAllowance({ actor: board.dragon.actor, grabRecord: record(board, "pc"), targetActor: board.who("pc").actor, mode: "stride", table: TABLE });
    expect(impaled.carry).toBe(true);
    const plain = carryAllowance({ actor: board.dragon.actor, grabRecord: record(board, "other"), targetActor: board.who("other").actor, mode: "stride", table: TABLE });
    expect(plain.carry).toBe(false);
  });

  it("an impaled creature that Escapes (the record releases) leaves the dragon free to impale again", async () => {
    const board = await w();
    await run(board);
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(true);
    await releaseGrab(board.combat, board.dragon);
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(false);
  });
});

describe("the agent funnel (applyAgentDecision)", () => {
  it("runs a picked Diabolic Impalement end to end: the action is spent, the log names it, the record converts", async () => {
    const board = await world({ variant: "Diabolic Archdragon (Spellcaster)", picks: [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "pc" }] });
    await applyAgentDecision(board.combat, "dragon", "npcSelf:di1:pc", "impale it");
    expect(board.dragon.actor.skills.athletics.roll).toHaveBeenCalledTimes(1);
    expect(board.who("pc").actor.applyDamage).toHaveBeenCalledTimes(1);
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(true);
    expect(board.combat.getFlag(MODULE, "agentTurnState")).toMatchObject({ actionsRemaining: 2 });
    expect(board.combat.getFlag(MODULE, "agentLog").at(-1)).toMatchObject({ type: "npcSelf", result: { text: "impales pc", tone: "success" } });
  });

  it("a second pick while the dragon already carries an impaled creature is not a candidate", async () => {
    const board = await world({ victims: [{ id: "a", limb: "claws" }, { id: "b", limb: "claws", gy: 2 }], picks: [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "a" }] });
    await applyAgentDecision(board.combat, "dragon", "npcSelf:di1:a", "x");
    board.flags.agentTurnState.maneuverPicks = [{ type: "npcSelf", slug: "diabolic-impalement", targetId: "b" }];
    const pending = await getPendingAgentTurn(board.combat);
    expect(pending.candidates.map((c) => c.id)).not.toContain("npcSelf:di1:b");
  });
});

// ---- the turn-end spirit damage (Task 3) ----

import { convertToImpaled } from "../scripts/dungeon-strike-riders.mjs";
import { applyImpaleTurnEnd } from "../scripts/diabolic-impalement.mjs";
import { addDragon, addMedusa } from "./helpers/diabolic-impalement-world.mjs";

describe.each(SHAPES)("the turn-end spirit damage through the real runProximityTurnReactions: $name", ({ live, recordForm }) => {
  /** An impaled board whose pc's turn just ended (the dragon is the current combatant). */
  async function impaled(extra = {}) {
    const board = await world({ live, recordForm, ...extra });
    await convertToImpaled(board.combat, "dragon", extra.victimId ?? "pc", { escapeDc: 44 });
    board.combat.previous = { combatantId: "pc" };
    return board;
  }
  const endTurn = (board, changes = { turn: 1 }) => runProximityTurnReactions(board.combat, changes);
  // Only the spirit rider's own damage (a reaction's Strike may also hurt the creature).
  const spirit = (board, id = "pc") => board.who(id).actor.applyDamage.mock.calls.map((c) => c[0]).filter((d) => d.damage?.formula === "(2d10)[spirit]");

  it("deals 2d10 spirit damage once at the end of the impaled creature's turn, stamped on the combat flag", async () => {
    const board = await impaled();
    await endTurn(board);
    const hits = spirit(board);
    expect(hits).toHaveLength(1);
    expect(hits[0].damage.formula).toBe("(2d10)[spirit]");
    expect(hits[0].damage.multiplier).toBe(1);
    expect(hits[0].outcome).toBe("failure");
    expect(board.who("pc").actor.system.attributes.hp.value).toBe(65);
    expect(board.flags.impaleTurnEnd).toBe("2:0:pc");
  });

  it("does not double on a second call for the same round, turn and creature", async () => {
    const board = await impaled();
    await endTurn(board);
    await endTurn(board);
    await endTurn(board, { round: 2 });
    expect(spirit(board)).toHaveLength(1);
  });

  it("applies again at the creature's next turn end (a new round)", async () => {
    const board = await impaled();
    await endTurn(board);
    board.combat.round = 3;
    await endTurn(board);
    expect(spirit(board)).toHaveLength(2);
    expect(board.flags.impaleTurnEnd).toBe("3:0:pc");
  });

  it("does nothing at another creature's turn end, and writes no stamp", async () => {
    const board = await impaled({ victims: [{ id: "pc", limb: "claws" }, { id: "other", limb: undefined, gy: 2 }] });
    board.combat.previous = { combatantId: "other" };
    await endTurn(board);
    board.combat.previous = { combatantId: "dragon" };
    await endTurn(board, { turn: 2 });
    expect(spirit(board)).toHaveLength(0);
    expect(spirit(board, "other")).toHaveLength(0);
    expect(board.flags.impaleTurnEnd).toBeUndefined();
  });

  it("a plain (not impaled) grab never triggers it", async () => {
    const board = await world({ live, recordForm });
    board.combat.previous = { combatantId: "pc" };
    await endTurn(board);
    expect(spirit(board)).toHaveLength(0);
    expect(board.flags.impaleTurnEnd).toBeUndefined();
  });

  it("stops once the record clears: Escape or release, the dragon's defeat, or the creature losing its grab condition", async () => {
    const released = await impaled();
    await releaseGrab(released.combat, released.dragon);
    await endTurn(released);
    expect(spirit(released)).toHaveLength(0);

    const dragonDown = await impaled();
    dragonDown.dragon.isDefeated = true;
    await endTurn(dragonDown);
    expect(spirit(dragonDown)).toHaveLength(0);

    const freed = await impaled();
    await freed.who("pc").actor.decreaseCondition("grabbed");
    await endTurn(freed);
    expect(spirit(freed)).toHaveLength(0);
  });

  it("a defeated creature takes nothing", async () => {
    const board = await impaled();
    board.who("pc").isDefeated = true;
    await endTurn(board);
    expect(spirit(board)).toHaveLength(0);
  });

  it("a creature the spirit damage defeats posts the condemned-to-Hell GM note and its record ends", async () => {
    const board = await impaled({ victims: [{ id: "pc", limb: "claws", type: "npc", hp: 20 }] });
    await endTurn(board);
    expect(board.who("pc").isDefeated).toBe(true);
    expect(grabEntriesOf(board.combat, "dragon")).toEqual([]);
    const notes = ChatMessage.create.mock.calls.map((c) => c[0]).filter((m) => /condemned to Hell/.test(m.content ?? ""));
    expect(notes).toHaveLength(1);
    expect(notes[0].whisper).toEqual(["gm1"]);
    expect(notes[0].content).toMatch(/pc/);
    expect(notes[0].content).toMatch(/Wish/);
  });

  it("a character dropped to 0 Hit Points (dying, not dead) gets no condemnation note", async () => {
    const board = await impaled({ victims: [{ id: "pc", limb: "claws", hp: 20 }] });
    await endTurn(board);
    expect(board.who("pc").actor.system.attributes.hp.value).toBe(0);
    expect(ChatMessage.create.mock.calls.map((c) => c[0]).filter((m) => /condemned/.test(m.content ?? ""))).toHaveLength(0);
  });

  it("two dragons impaling the same creature each deal their damage, under one stamp", async () => {
    const board = await impaled();
    const d2 = addDragon(board);
    await recordGrab(board.combat, d2, board.who("pc"), { limb: "claws", single: false });
    await convertToImpaled(board.combat, "dragon2", "pc", { escapeDc: 40 });
    await endTurn(board);
    expect(spirit(board)).toHaveLength(2);
  });

  it("a holder of an impale row without an end-of-turn damage (or a drifted Diabolic Impalement) deals nothing", async () => {
    const board = await impaled({ itemOverrides: { text: REAL_TEXT.replace("2d10", "3d10") } });
    await endTurn(board);
    expect(spirit(board)).toHaveLength(0);
    const horned = await impaled({ withItem: false });
    console.error.mockClear();
    await endTurn(horned);
    expect(spirit(horned)).toHaveLength(0);
    expect(horned.flags.impaleTurnEnd).toBeUndefined(); // a holder without the row is not even a candidate: no stamp, no error
    expect(console.error).not.toHaveBeenCalled();
  });

  it("an error is logged, the stamp still guards a retry, and the end-of-turn reactions still run", async () => {
    const board = await impaled();
    const { rollCalls } = addMedusa(board);
    board.who("pc").actor.applyDamage = vi.fn(async () => { throw new Error("boom"); });
    await expect(endTurn(board)).resolves.toBeUndefined();
    expect(console.error.mock.calls.some((c) => String(c[0]).includes("#2213"))).toBe(true);
    expect(rollCalls).toHaveLength(1); // the medusa's Biting Snakes still fired at the end of the pc's turn
    await endTurn(board);
    expect(spirit(board)).toHaveLength(1);
  });

  it("one dragon's failing damage does not stop another's", async () => {
    const board = await impaled();
    const d2 = addDragon(board);
    await recordGrab(board.combat, d2, board.who("pc"), { limb: "claws", single: false });
    await convertToImpaled(board.combat, "dragon2", "pc", { escapeDc: 40 });
    const apply = board.who("pc").actor.applyDamage;
    let first = true;
    board.who("pc").actor.applyDamage = vi.fn(async (arg) => { if (first) { first = false; throw new Error("boom"); } return apply(arg); });
    await endTurn(board);
    expect(spirit(board)).toHaveLength(2); // both attempted
    expect(apply).toHaveBeenCalledTimes(1); // the second landed
  });

  it("the end-of-turn reactions of others are unaffected when the spirit damage succeeds", async () => {
    const board = await impaled();
    const { rollCalls } = addMedusa(board);
    await endTurn(board);
    expect(spirit(board)).toHaveLength(1);
    expect(rollCalls).toHaveLength(1);
    expect(spirit(board)[0].rollOptions, "#3385: the end-of-turn spirit damage hits the one impaled creature, not an area").toBeUndefined();
  });

  it("only the active GM deals it (through the handler and through the function itself)", async () => {
    const board = await impaled();
    globalThis.game.users.activeGM = { isSelf: false };
    await endTurn(board);
    await applyImpaleTurnEnd(board.combat, board.who("pc"), { applyBasicSaveDamage: vi.fn(), whisperGmContent: vi.fn() });
    expect(spirit(board)).toHaveLength(0);
    expect(board.flags.impaleTurnEnd).toBeUndefined();
  });
});
