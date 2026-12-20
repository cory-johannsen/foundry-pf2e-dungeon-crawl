import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { takeoffOffered, takeoffCandidate, takeoffFor } from "../scripts/flyer-takeoff.mjs";
import { setDiveTable, diveDescriptor, diveEntryFor } from "../scripts/npc-powerful-dive.mjs";
import { planNpcMove } from "../scripts/combat-leaves-4.mjs";
import { buildMovementCandidates, buildCandidateList, extraActionPermits } from "../scripts/agent-candidates.mjs";
import { FLY_ELEVATION_FT } from "../scripts/combat-primitives.mjs";
import { installGlobals, makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { takeoffBoard, DIVE_TABLE } from "./helpers/flyer-takeoff-board.mjs";

// #2917: a grounded flyer with a reviewed Powerful Dive entry takes off (PF2e Fly, straight up to FLY_ELEVATION_FT in its own square) only when a legal dive follows.
const TAKEOFF = { id: "fly:takeoff", type: "stride", posture: "takeoff", targetId: null, cost: 1, summary: "Take off (fly to 10 ft) to dive" };
const ALL = { grounded: true, hasFlySpeed: true, hasDiveEntry: true, actionsRemaining: 3, diveLegalFromAir: true, unhindered: true };

beforeEach(() => { installGlobals(); setDiveTable(DIVE_TABLE); });
afterEach(() => { setDiveTable(null); vi.restoreAllMocks(); });

const targetsOf = (b) => [b.pc];
const offer = (b, over = {}) => takeoffFor(b.combat, b.carrier, { actionsRemaining: b.combat.getFlag("pf2e-dungeon-crawl", "agentTurnState").actionsRemaining, targets: targetsOf(b), ...over });

describe("takeoffOffered: every condition must hold", () => {
  it("offers when all hold", () => expect(takeoffOffered(ALL)).toBe(true));
  it.each([
    ["airborne", { grounded: false }],
    ["no fly Speed that can rise to the fly height", { hasFlySpeed: false }],
    ["no reviewed dive entry", { hasDiveEntry: false }],
    ["2 actions", { actionsRemaining: 2 }],
    ["1 action", { actionsRemaining: 1 }],
    ["no legal dive from the air", { diveLegalFromAir: false }],
    ["hindered (immobilized, holding a creature, or in an enemy's Reactive Strike reach)", { unhindered: false }],
    ["an unreadable fact", { unhindered: undefined }],
  ])("not offered: %s", (_name, over) => expect(takeoffOffered({ ...ALL, ...over })).toBe(false));
  it("offered with more than 3 actions", () => expect(takeoffOffered({ ...ALL, actionsRemaining: 4 })).toBe(true));
});

describe("takeoffCandidate", () => {
  it("is a one-action stride candidate, posture takeoff, no target", () => {
    expect(takeoffCandidate()).toEqual(TAKEOFF);
  });
});

describe("takeoffFor: the live board", () => {
  it("a grounded wyvern (LIVE speed shape) with 3 actions and a legal target is offered the take-off", () => {
    expect(offer(takeoffBoard())).toEqual(TAKEOFF);
  });
  it("the compendium speed shape (otherSpeeds only, no prepared movement.speeds.fly) is not a fly Speed here", () => {
    const b = takeoffBoard({ fly: null });
    b.carrier.actor.system.attributes.speed = { otherSpeeds: [{ type: "fly", value: 60 }] };
    expect(offer(b)).toBeNull();
  });
  it("an undefined token elevation is grounded", () => {
    expect(offer(takeoffBoard({ elevation: undefined }))).toEqual(TAKEOFF);
  });
  it("not offered to an airborne carrier (live elevation 10)", () => expect(offer(takeoffBoard({ elevation: 10 }))).toBeNull());
  it("not offered with 2 actions", () => expect(offer(takeoffBoard({ actionsRemaining: 2 }))).toBeNull());
  it("not offered without a fly Speed", () => expect(offer(takeoffBoard({ fly: null }))).toBeNull());
  it("not offered when the fly Speed cannot climb 10 feet (upward moves count as difficult terrain: 20 feet of Speed)", () => {
    expect(offer(takeoffBoard({ fly: 15 }))).toBeNull();
    expect(offer(takeoffBoard({ fly: 20, pcX: 5 }))).toEqual(TAKEOFF);
  });
  it("not offered without a Powerful Dive item", () => expect(offer(takeoffBoard({ withDive: false }))).toBeNull());
  it("not offered to a flyer whose only move ability is a different (parsed) one, not Powerful Dive", () => {
    const b = takeoffBoard({ withDive: false });
    const swoop = { id: "sw1", name: "Swoop", slug: null, type: "action", system: { actionType: { value: "action" }, actions: { value: 2 }, traits: { value: [] }, frequency: null, description: { value: "<p>The wyvern Flies up to double its fly Speed and makes a melee Strike at the end of that movement.</p>" } } };
    b.carrier.actor.items = [swoop];
    b.carrier.actor.itemTypes.action = [swoop];
    expect(offer(b)).toBeNull();
  });
  it("not offered when the item text no longer matches the reviewed hash", () => {
    const b = takeoffBoard();
    b.carrier.actor.items[0].system.description.value += " changed";
    expect(offer(b)).toBeNull();
  });
  it("not offered with no legal dive path: the only enemy is too large (size rule)", () => expect(offer(takeoffBoard({ pcSize: "huge" }))).toBeNull());
  it("not offered with no legal dive path: the only enemy is under 20 feet away", () => expect(offer(takeoffBoard({ pcX: 2 }))).toBeNull());
  it("not offered with no enemies", () => expect(offer(takeoffBoard(), { targets: [] })).toBeNull());
  it("offered when only one of several enemies is a legal dive target", () => {
    const b = takeoffBoard({ pcSize: "huge" });
    const gob = makeCombatant({ id: "gob", gx: 7, gy: 1, disposition: 1 });
    gob.token.elevation = 0;
    b.combat.combatants.push(gob);
    expect(offer(b, { targets: [b.pc, gob] })).toEqual(TAKEOFF);
  });
  it("not offered to an immobilized creature", () => {
    const b = takeoffBoard();
    b.carrier.actor.conditions = [{ slug: "immobilized" }];
    expect(offer(b)).toBeNull();
  });
  describe("hindered: RAW Reactive Strike triggers on a creature in reach using a move action (Fly has the move trait)", () => {
    const withGuard = (b, { x = 1, reactionUsed = false } = {}) => {
      const guard = makeCombatant({ id: "guard", gx: x, gy: 1, disposition: 1, type: "character", actions: [{ type: "strike", ready: true, slug: "sword", label: "Sword", traits: [], item: { slug: "sword", isRanged: false, system: {} } }] });
      guard.actor.items = [{ type: "action", name: "Reactive Strike", slug: "reactive-strike", system: { actionType: { value: "reaction" }, traits: { value: [] }, description: { value: "" } } }];
      guard.token.elevation = 0;
      b.combat.combatants.push(guard);
      if (reactionUsed) b.combat.getFlag("pf2e-dungeon-crawl", "reactionUsed")[guard.id] = 1;
      return guard;
    };
    it("control: the same board with the guard far away offers the take-off", () => {
      const b = takeoffBoard();
      withGuard(b, { x: 12 });
      expect(offer(b)).toEqual(TAKEOFF);
    });
    it("a foe with Reactive Strike in reach of the take-off square: not offered", () => {
      const b = takeoffBoard();
      expect(offer(b)).toEqual(TAKEOFF);
      withGuard(b);
      expect(offer(b)).toBeNull();
    });
    it("a foe whose reaction is already spent this round does not hinder it", () => {
      const b = takeoffBoard();
      withGuard(b, { reactionUsed: true });
      expect(offer(b)).toEqual(TAKEOFF);
    });
    it("a creature holding a grabbed foe is not offered it (moving ends the grab)", () => {
      const b = takeoffBoard();
      expect(offer(b)).toEqual(TAKEOFF);
      b.pc.actor.conditions = [{ slug: "grabbed" }];
      const flags = { grabs: { npc: { targets: [{ targetId: "pc" }] } } };
      const real = b.combat.getFlag;
      b.combat.getFlag = (m, k) => (k in flags ? flags[k] : real(m, k));
      expect(offer(b)).toBeNull();
    });
  });
  it("is read-only: nothing is written", () => {
    const b = takeoffBoard();
    offer(b);
    expect(b.carrier.token.update).not.toHaveBeenCalled();
    expect(b.carrier.token.elevation).toBe(0);
  });
});

describe("planNpcMove(opts.startElevation): the hypothetical dive check", () => {
  const descriptorOf = (b) => { const item = b.carrier.actor.items[0]; return diveDescriptor(diveEntryFor(item), item); };
  it("a grounded carrier cannot dive (no 10 ft descent)", () => {
    const b = takeoffBoard();
    expect(planNpcMove(b.combat, b.carrier, descriptorOf(b), "approach", b.pc)).toMatchObject({ ok: false, reason: "dive-path" });
  });
  it("asked from the fly height it plans a legal dive and moves nothing", () => {
    const b = takeoffBoard();
    const plan = planNpcMove(b.combat, b.carrier, descriptorOf(b), "approach", b.pc, { startElevation: FLY_ELEVATION_FT });
    expect(plan).toMatchObject({ ok: true, kind: "strike" });
    expect(b.carrier.token.elevation).toBe(0);
    expect(b.carrier.token.update).not.toHaveBeenCalled();
  });
  it("without the option an airborne carrier plans as before (token elevation)", () => {
    const b = takeoffBoard({ elevation: 10 });
    expect(planNpcMove(b.combat, b.carrier, descriptorOf(b), "approach", b.pc)).toMatchObject({ ok: true });
  });
  it("the option does not defeat the size rule", () => {
    const b = takeoffBoard({ pcSize: "huge" });
    expect(planNpcMove(b.combat, b.carrier, descriptorOf(b), "approach", b.pc, { startElevation: FLY_ELEVATION_FT })).toMatchObject({ ok: false, reason: "dive-target" });
  });
});

describe("a Stride-only extra action", () => {
  it("cannot pay for a Fly (take-off); a real Stride is still permitted", () => {
    const extra = { count: 1, restrictTo: ["strike", "stride"] };
    expect(extraActionPermits(extra, { type: "stride", posture: "approach", cost: 1 })).toBe(true);
    expect(extraActionPermits(extra, TAKEOFF)).toBe(false);
  });
});

describe("the candidate pipeline", () => {
  const opponents = [{ id: "pc", name: "PC", distanceSquares: 6 }];
  it("buildMovementCandidates adds the precomputed take-off candidate", () => {
    const list = buildMovementCandidates({ opponents, takeoff: TAKEOFF });
    expect(list.map((c) => c.id)).toContain("fly:takeoff");
  });
  it("and adds nothing without it", () => {
    expect(buildMovementCandidates({ opponents }).map((c) => c.id)).toEqual(["stride:approach:pc"]);
  });
  it("buildCandidateList passes it through", () => {
    const base = { opponents, readyActions: [], turnState: { actionsRemaining: 3, mapIncrement: 0 } };
    expect(buildCandidateList({ ...base, takeoff: TAKEOFF }).map((c) => c.id)).toContain("fly:takeoff");
    expect(buildCandidateList(base).map((c) => c.id)).not.toContain("fly:takeoff");
  });
});
