// #4140: a door-bound trap fires from its rules trigger (the door opening, the seal broken from outside, a Pick a Lock attempt), not from a party token stepping on its mouth cell.
// Live shapes (#4138, #2311): the trap is a hidden hazard TOKEN on the door's room-side cell carrying the module flags `trapHazard` and `trapDoorWallId` (new, this change);
// its actor carries `trapTriggered`/`trapDisabled`; a door Wall document has `id`, `ds` (0 closed, 1 open, 2 locked), `c` (a 4-number pixel segment) and `parent` the scene;
// `updateWall(wall, changes, options, userId)` carries the acting user id, not a token; a Pick a Lock card is a pf2e chat message whose `flags.pf2e.context` has
// `type: "skill-check"` and `options` holding `action:pick-a-lock`, with a `speaker` { scene, token, actor }. Made-up creature names; the hazard names are the pack's (hash-pinned precedent).
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn() }));

const MODULE = "pf2e-dungeon-crawl";
const TP = await import("../scripts/trap-placement.mjs");
const { handleTrapTokenMove, fireTrapOnce } = await import("../scripts/trap-combat.mjs");
const { handleDoorTrapUpdate, handleDoorTrapChat, openerSide, openerTokenFor } = await import("../scripts/door-trap-triggers.mjs");
const SHIPPED = JSON.parse(readFileSync(new URL("../data/trap-placement.json", import.meta.url), "utf8"));

const flagged = (initial = {}) => {
  const flags = { ...initial };
  return { flags, getFlag: (m, k) => (m === MODULE ? flags[k] : undefined), setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }) };
};
const SOUTH_WALL = [500, 1200, 600, 1200]; // a door on the south border of the room; the room is north of it (y < 1200)

function setup({ name = "Pharaoh's Ward", trigger = "outsideOpen", wallId = "w1", actorFlags = {}, wallDs = 1 } = {}) {
  const actor = Object.assign(flagged(actorFlags), { id: "haz1", name, items: [], system: { details: { description: "the trap" } } });
  const hazard = Object.assign(flagged({ trapHazard: true, ...(wallId ? { trapDoorWallId: wallId } : {}) }), {
    id: "ht1", name, x: 500, y: 1100, width: 1, height: 1, hidden: true, actor, update: vi.fn(async (u) => Object.assign(hazard, u)),
  });
  TP.setTrapPlacementTable({ [name]: { tag: "door", trigger, textHash: TP.trapTextHash(actor), reviewer: "reviewed by the test author" } });
  const scene = { id: "s1", grid: { size: 100, distance: 5 }, tokens: [hazard] };
  scene.tokens.get = (id) => scene.tokens.find((t) => t.id === id);
  const wall = { id: "w1", ds: wallDs, c: SOUTH_WALL, parent: scene };
  scene.walls = [wall];
  hazard.parent = scene;
  return { scene, hazard, actor, wall };
}
const pcActor = (id = "pc1") => ({ id, name: `Hero ${id}`, testUserPermission: (user, level) => user.id === "u-player" && level === "OWNER" });
function addToken(scene, { id, actor, x, y }) {
  const t = { id, name: actor.name, x, y, width: 1, height: 1, actor, parent: scene, object: { id: `obj-${id}` }, getFlag: () => undefined };
  scene.tokens.push(t);
  return t;
}

let svc, users;
beforeEach(() => {
  users = { "u-player": { id: "u-player", isGM: false }, "u-gm": { id: "u-gm", isGM: true } };
  globalThis.game = { users: { get: (id) => users[id], activeGM: { isSelf: true } }, scenes: { get: () => null }, actors: { party: { members: [{ id: "pc1" }, { id: "pc2" }] } }, i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}` } };
  globalThis.ChatMessage = { create: vi.fn(async () => {}), getWhisperRecipients: () => ["gm"], getSpeaker: () => ({}) };
  globalThis.CONST = { WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 }, DOCUMENT_OWNERSHIP_LEVELS: { OWNER: 3 } };
  svc = {
    isGM: () => true,
    isPartyActor: (a) => ["pc1", "pc2"].includes(a?.id),
    announce: vi.fn(async () => {}),
    triggerTrap: vi.fn(async () => "success"),
    playTrapSound: vi.fn(async () => {}),
    whisperGM: vi.fn(async () => {}),
    joinHazard: vi.fn(async () => {}),
    rollTrapDetection: vi.fn(async () => ({ detected: false })), // the proximity detection still runs for a trap whose walk trigger is off
    isCombatActive: () => false,
  };
});

describe("the trigger of each door trap (the shipped table)", () => {
  it("the five door traps map as in the spec; every other trap walks", () => {
    const t = (n) => SHIPPED.traps[n].trigger;
    expect([t("Electric Latch Rune"), t("Hallucination Powder Trap"), t("Pharaoh's Ward"), t("Hammer Of Forbiddance"), t("Poisoned Lock")]).toEqual(["open", "open", "outsideOpen", "walk", "pickLock"]);
    for (const [n, e] of Object.entries(SHIPPED.traps)) if (!["Electric Latch Rune", "Hallucination Powder Trap", "Pharaoh's Ward", "Poisoned Lock"].includes(n)) expect(e.trigger, n).toBe("walk");
  });
  it("triggerOf: the entry's trigger; walk for no entry or a drifted hash", () => {
    const { actor } = setup({ trigger: "open", name: "Electric Latch Rune" });
    expect(TP.triggerOf(actor)).toBe("open");
    actor.system.details.description = "edited";
    expect(TP.triggerOf(actor)).toBe("walk");
    expect(TP.triggerOf({ name: "Nothing Here", items: [], system: { details: {} } })).toBe("walk");
  });
  it("a missing or unknown trigger fails the validator", () => {
    const base = { tag: "door", textHash: "0123456789abcd", reviewer: "reviewed by the test author" };
    expect(TP.validateTrapPlacementTable({ version: 1, traps: { A: base } }).ok).toBe(false);
    expect(TP.validateTrapPlacementTable({ version: 1, traps: { A: { ...base, trigger: "sneeze" } } }).ok).toBe(false);
    expect(TP.validateTrapPlacementTable({ version: 1, traps: { A: { ...base, trigger: "open" } } }).ok).toBe(true);
    expect(TP.TRAP_TRIGGERS).toEqual(["open", "outsideOpen", "pickLock", "walk"]);
  });
});

describe("the walk trigger is off for the event traps and on for walk traps", () => {
  const walkOnto = async (s) => {
    const mover = addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 100, y: 100 });
    mover.x = 500; mover.y = 1100; // onto the mouth cell
    await handleTrapTokenMove(mover, { x: 500, y: 1100 }, svc);
    return mover;
  };
  it.each(["open", "outsideOpen", "pickLock"])("a %s trap does not fire when a party token steps on its cell", async (trigger) => {
    const s = setup({ trigger });
    await walkOnto(s);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    expect(s.actor.getFlag(MODULE, "trapTriggered")).toBeUndefined();
  });
  it("a walk trap (Hammer Of Forbiddance) still fires on the mouth cell", async () => {
    const s = setup({ name: "Hammer Of Forbiddance", trigger: "walk" });
    await walkOnto(s);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
  });
  it("a trap with no door link (an older scene) or no table entry keeps today's walk behaviour", async () => {
    const unlinked = setup({ wallId: null }); // the table says outsideOpen, but nothing links the token to a door
    await walkOnto(unlinked);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
    svc.triggerTrap.mockClear();
    const noEntry = setup();
    TP.setTrapPlacementTable({});
    await walkOnto(noEntry);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
  });
});

describe("classification does not follow the trigger", () => {
  it("an event trap stays automatable: only its own text decides, so the strike and basic-save branches still run", async () => {
    const { classifyTrap } = await import("../scripts/trap-combat.mjs");
    const s = setup({ trigger: "open", name: "Electric Latch Rune" });
    s.actor.system.details.disable = "<p>@Check[thievery|dc:20] to disable</p>";
    s.actor.system.details.isComplex = false;
    s.actor.system.actions = [];
    s.actor.items = [{ type: "action", name: "Zap", system: { description: { value: "<p><strong>Effect</strong> The trap deals @Damage[3d12[electricity]] damage (@Check[reflex|dc:22|basic] save).</p>" } } }];
    s.actor.name = "Electric Latch Rune";
    TP.setTrapPlacementTable({ "Electric Latch Rune": { tag: "door", trigger: "open", textHash: TP.trapTextHash(s.actor), reviewer: "reviewed by the test author" } });
    expect(TP.triggerOf(s.actor)).toBe("open");
    expect(classifyTrap(s.actor).automatable).toBe(true);
  });
});

describe("fireTrapOnce", () => {
  it("fires once through trapTriggered; a disabled trap spends without effect", async () => {
    const s = setup({ trigger: "open", name: "Electric Latch Rune" });
    const mover = addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1300 });
    const args = { hazardToken: s.hazard, hazardActor: s.actor, scene: s.scene, mover: { actor: mover.actor, token: mover, name: mover.name }, deps: svc };
    expect(await fireTrapOnce(args)).toBe(true);
    expect(await fireTrapOnce(args)).toBe(false);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
    expect(s.hazard.getFlag(MODULE, "trapSpent")).toBe(true);
    const s2 = setup({ trigger: "open", name: "Electric Latch Rune", actorFlags: { trapDisabled: true } });
    const m2 = addToken(s2.scene, { id: "pt2", actor: pcActor("pc1"), x: 500, y: 1300 });
    svc.triggerTrap.mockClear();
    await fireTrapOnce({ hazardToken: s2.hazard, hazardActor: s2.actor, scene: s2.scene, mover: { actor: m2.actor, token: m2, name: m2.name }, deps: svc });
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    expect(s2.actor.setFlag).toHaveBeenCalledWith(MODULE, "trapTriggered", true);
  });
});

describe("opening the door (updateWall)", () => {
  const open = (s, userId = "u-player", prev = 0) => handleDoorTrapUpdate(s.wall, { ds: 1 }, prev, userId, svc);
  it("opening fires an open trap linked to that wall (Electric Latch, Hallucination shapes)", async () => {
    for (const name of ["Electric Latch Rune", "Hallucination Powder Trap"]) {
      const s = setup({ name, trigger: "open" });
      addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1300 }); // outside, south
      svc.triggerTrap.mockClear();
      await open(s);
      expect(svc.triggerTrap, name).toHaveBeenCalledTimes(1);
      expect(s.actor.getFlag(MODULE, "trapTriggered")).toBe(true);
    }
  });
  it("Pharaoh's Ward fires from outside, not from inside; an opener on the wall line (side unknown) fires", async () => {
    const outside = setup();
    addToken(outside.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1300 });
    await open(outside);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
    svc.triggerTrap.mockClear();
    const inside = setup();
    addToken(inside.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1000 }); // north: the trap's own room
    await open(inside);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    expect(inside.actor.getFlag(MODULE, "trapTriggered")).toBeUndefined();
    const onLine = setup();
    addToken(onLine.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1150 }); // centre exactly on the wall line
    await open(onLine);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
  });
  it("openerSide: the side of the wall a token's centre is on, relative to the trap's room", () => {
    const { scene, hazard, wall } = setup();
    const south = addToken(scene, { id: "a", actor: pcActor("pc1"), x: 500, y: 1300 });
    const north = addToken(scene, { id: "b", actor: pcActor("pc1"), x: 500, y: 1000 });
    expect(openerSide(wall, south, hazard)).toBe("outside");
    expect(openerSide(wall, north, hazard)).toBe("inside");
  });
  it("a GM open with no party token near fires nothing; a non-party opener whispers the GM and does not fire", async () => {
    const gm = setup({ trigger: "open", name: "Electric Latch Rune" });
    await open(gm, "u-gm");
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    expect(svc.whisperGM).not.toHaveBeenCalled();
    const np = setup({ trigger: "open", name: "Electric Latch Rune" });
    const stranger = { id: "npc9", name: "Goblin Scout", testUserPermission: (u) => u.id === "u-player" };
    addToken(np.scene, { id: "gt1", actor: stranger, x: 500, y: 1300 });
    await open(np);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    expect(svc.whisperGM).toHaveBeenCalledTimes(1);
    expect(np.actor.getFlag(MODULE, "trapTriggered")).toBeUndefined();
  });
  it("the opener is the acting user's own party token nearest the door within two squares; a farther token does not count", async () => {
    const near = setup({ trigger: "open", name: "Electric Latch Rune" });
    addToken(near.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1500 }); // 3.5 squares from the wall line: too far
    await open(near);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    const s = setup({ trigger: "open", name: "Electric Latch Rune" });
    const far = addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1330 });
    const close = addToken(s.scene, { id: "pt2", actor: pcActor("pc2"), x: 500, y: 1210 });
    expect(openerTokenFor(s.scene, s.wall, users["u-player"], svc).token).toBe(close);
    expect(far).not.toBe(close);
  });
  it("a GM open with a monster (not a party token) beside the door fires nothing and whispers nothing", async () => {
    const s = setup({ trigger: "open", name: "Electric Latch Rune" });
    addToken(s.scene, { id: "gt1", actor: { id: "npc9", name: "Goblin Scout", testUserPermission: () => false }, x: 500, y: 1210 });
    await open(s, "u-gm");
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    expect(svc.whisperGM).not.toHaveBeenCalled();
  });
  it("only a CLOSED/LOCKED to OPEN change counts: an OPEN to OPEN (or a close) fires nothing", async () => {
    const s = setup({ trigger: "open", name: "Electric Latch Rune" });
    addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1300 });
    await handleDoorTrapUpdate(s.wall, { ds: 0 }, 1, "u-player", svc);
    await handleDoorTrapUpdate(s.wall, { ds: 1 }, 1, "u-player", svc);
    await handleDoorTrapUpdate(s.wall, { hidden: true }, 0, "u-player", svc);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    await handleDoorTrapUpdate(s.wall, { ds: 1 }, undefined, "u-player", svc); // a remote client's update: the previous state is unknown
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
  });
  it("once-only holds across a second open; only the active GM client acts", async () => {
    const s = setup({ trigger: "open", name: "Electric Latch Rune" });
    addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1300 });
    await handleDoorTrapUpdate(s.wall, { ds: 1 }, 0, "u-player", { ...svc, isGM: () => false });
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    await open(s);
    await open(s);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
  });
  it("a trap with no trapDoorWallId, or linked to another wall, is untouched; a walk trap is not fired by opening", async () => {
    for (const patch of [{ wallId: null }, { wallId: "w9" }, { name: "Hammer Of Forbiddance", trigger: "walk" }]) {
      const s = setup({ trigger: "open", name: "Electric Latch Rune", ...patch });
      addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1300 });
      await open(s);
      expect(svc.triggerTrap, JSON.stringify(patch)).not.toHaveBeenCalled();
    }
  });
  it("never throws on a malformed wall or scene", async () => {
    await expect(handleDoorTrapUpdate(null, { ds: 1 }, 0, "u", svc)).resolves.toBeUndefined();
    await expect(handleDoorTrapUpdate({ id: "w", parent: null }, { ds: 1 }, 0, "u", svc)).resolves.toBeUndefined();
  });
});

describe("a Pick a Lock card (Poisoned Lock)", () => {
  const card = (s, over = {}) => ({
    flags: { pf2e: { context: { type: "skill-check", options: ["action:pick-a-lock", "skill:thievery"], ...over.context } } },
    speaker: { scene: "s1", token: "pt1", actor: "pc1", ...over.speaker },
  });
  const lockSetup = () => {
    const s = setup({ name: "Poisoned Lock", trigger: "pickLock", wallDs: 2 });
    game.scenes.get = (id) => (id === "s1" ? s.scene : null);
    return s;
  };
  it("a card from a party actor within 5 ft of the linked locked door fires it; farther does not", async () => {
    const s = lockSetup();
    addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1210 });
    await handleDoorTrapChat(card(s), svc);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
    const far = lockSetup();
    addToken(far.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1500 });
    svc.triggerTrap.mockClear();
    await handleDoorTrapChat(card(far), svc);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
  });
  it("the spine fires whatever the check's outcome: a success, a critical success, a failure and a critical failure all spring Poisoned Lock", async () => {
    for (const outcome of ["criticalSuccess", "success", "failure", "criticalFailure"]) {
      const s = lockSetup();
      addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1210 });
      svc.triggerTrap.mockClear();
      await handleDoorTrapChat(card(s, { context: { outcome } }), svc);
      expect(svc.triggerTrap, outcome).toHaveBeenCalledTimes(1);
    }
  });
  it("only a Pick a Lock skill-check card counts (another check, a secret card, a non-party speaker, an unlocked door)", async () => {
    const s = lockSetup();
    addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1210 });
    await handleDoorTrapChat(card(s, { context: { options: ["skill:thievery"] } }), svc);
    await handleDoorTrapChat(card(s, { context: { type: "attack-roll" } }), svc);
    await handleDoorTrapChat(card(s, { speaker: { token: "none", actor: "none" } }), svc);
    s.wall.ds = 0;
    await handleDoorTrapChat(card(s), svc);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
  });
  it("the module's own LOCKED to CLOSED unlock fires nothing (the door update path ignores pickLock traps)", async () => {
    const s = lockSetup();
    addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1210 });
    await handleDoorTrapUpdate(s.wall, { ds: 0 }, 2, "u-gm", svc);
    await handleDoorTrapUpdate(s.wall, { ds: 1 }, 2, "u-player", svc);
    expect(svc.triggerTrap).not.toHaveBeenCalled();
  });
  it("only the active GM client acts, once only", async () => {
    const s = lockSetup();
    addToken(s.scene, { id: "pt1", actor: pcActor("pc1"), x: 500, y: 1210 });
    await handleDoorTrapChat(card(s), { ...svc, isGM: () => false });
    expect(svc.triggerTrap).not.toHaveBeenCalled();
    await handleDoorTrapChat(card(s), svc);
    await handleDoorTrapChat(card(s), svc);
    expect(svc.triggerTrap).toHaveBeenCalledTimes(1);
  });
});
