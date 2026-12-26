// #3581: the three hazard-family updateToken hooks judge where the mover WILL be (the payload's destination), not the document's
// position. v14 fires updateToken once when a move starts and the document keeps the old square until the animation lands.
import { describe, it, expect, vi, beforeEach } from "vitest";
import { readFileSync } from "node:fs";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const { handleTrapTokenMove } = await import("../scripts/trap-combat.mjs");
const dungeonRunner = await import("../scripts/dungeon-runner.mjs");
const runtime = await import("../scripts/hazard-reaction-runtime.mjs");
const { setHazardReactionTable, validateHazardReactionTable, resetHazardDriftWarnings } = await import("../scripts/hazard-reactions.mjs");
const { clearArrivals } = await import("../scripts/token-destination.mjs");
const { liveHazard } = await import("./helpers/hazard-pack.mjs");
const env = await import("./helpers/hazard-runtime-env.mjs");
const { installGlobals, creature, tokenDoc, makeScene, hazardToken } = env;

const TABLE = validateHazardReactionTable(JSON.parse(readFileSync(new URL("../data/hazard-reactions.json", import.meta.url), "utf8"))).entries;
const MODULE_ID = "pf2e-dungeon-crawl";

let g;
beforeEach(() => {
  g = installGlobals();
  clearArrivals();
  resetHazardDriftWarnings();
  setHazardReactionTable(TABLE);
  runtime.installHazardReactions();
  dungeonRunner.getRunState.mockReset();
});

// LIVE shape (#3492/#3581): a scripted or plain move reaches updateToken as { x, y, _id } while the document still holds the OLD square.
const diff = (gx, gy, id) => ({ x: gx * 100, y: gy * 100, _id: id });
const displaceDiff = (gx, gy, id) => ({ x: gx * 100, y: gy * 100, _id: id, _movementHistory: [{ x: gx * 100, y: gy * 100, action: "displace", movementId: "m1" }] });

describe("handleTrapTokenMove classifies from the move's destination", () => {
  const flagged = (initial = {}) => { const flags = { ...initial }; return { flags, getFlag: (m, k) => (m === MODULE_ID ? flags[k] : undefined), setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }) }; };
  function fixture(docAt) {
    const actor = Object.assign(flagged(), { id: "haz1", name: "Swarm Trap" });
    const hazard = Object.assign(flagged({ trapHazard: true }), { id: "t1", name: "Anchor", x: 600, y: 600, width: 1, height: 1, hidden: false, actor, update: vi.fn(async () => {}) });
    const scene = { grid: { size: 100, distance: 5 }, tokens: [hazard] };
    const mover = { id: "m1", x: docAt[0] * 100, y: docAt[1] * 100, width: 1, height: 1, elevation: 0, parent: scene, name: "zz P", actor: { id: "pc1", name: "zz P" }, object: { id: "o" } };
    const deps = { isGM: () => true, isPartyActor: () => true, isCombatActive: () => true, whisperGM: vi.fn(async () => {}), announce: vi.fn(async () => {}), triggerTrap: vi.fn(async () => {}), rollTrapDetection: vi.fn(async () => ({ detected: false })), playTrapSound: vi.fn(), joinHazard: vi.fn(async () => {}), trace: vi.fn() };
    return { mover, deps, actor };
  }
  it("fires when the diff lands on the trap while the document still holds the old square", async () => {
    const { mover, deps, actor } = fixture([2, 2]);
    await handleTrapTokenMove(mover, diff(6, 6, "m1"), deps);
    expect(deps.triggerTrap).toHaveBeenCalledOnce();
    expect(actor.flags.trapTriggered).toBe(true);
  });
  it("fires for a scripted displace move (the destination comes from its movement history)", async () => {
    const { mover, deps } = fixture([2, 2]);
    await handleTrapTokenMove(mover, displaceDiff(6, 6, "m1"), deps);
    expect(deps.triggerTrap).toHaveBeenCalledOnce();
  });
  it("still fires when the document has already landed", async () => {
    const { mover, deps } = fixture([6, 6]);
    await handleTrapTokenMove(mover, diff(6, 6, "m1"), deps);
    expect(deps.triggerTrap).toHaveBeenCalledOnce();
  });
  it("does not fire for a move AWAY from the trap while the document still holds the trap's square", async () => {
    const { mover, deps } = fixture([6, 6]);
    await handleTrapTokenMove(mover, diff(2, 2, "m1"), deps);
    expect(deps.triggerTrap).not.toHaveBeenCalled();
  });
  it("a mid-animation document position does not matter", async () => {
    const { mover, deps } = fixture([4, 4]);
    await handleTrapTokenMove(mover, diff(6, 6, "m1"), deps);
    expect(deps.triggerTrap).toHaveBeenCalledOnce();
  });
});

describe("handleHazardRoomEntry reads the destination", () => {
  function setup(docAt) {
    const furnace = liveHazard("spew-toxins");
    furnace.system.actions = [{ type: "strike", ready: true, slug: "boiling-toxin", variants: [{ roll: vi.fn(async () => { g.messages.push({ flags: { pf2e: { context: { outcome: "success" } } } }); }) }], damage: vi.fn(async () => ({ total: 12 })), critical: vi.fn(async () => ({ total: 24 })) }];
    const furnaceTok = hazardToken(furnace, 12, 2, { flags: { dungeonSlot: "room-a" } });
    const pc = creature("pc1", "Valeros");
    const pcTok = tokenDoc(pc, docAt[0], docAt[1]);
    makeScene([furnaceTok, pcTok]);
    dungeonRunner.getRunState.mockReturnValue({ seed: "s", layoutPositionByRoomId: { "room-a": { rank: 0, col: 0 } } });
    const deps = { isPartyActor: () => true, roomRect: () => ({ gx: 10, gy: 0, gw: 8, gh: 8 }) };
    return { furnace, pcTok, deps };
  }
  it("fires when the diff enters the room while the document still holds a square outside it", async () => {
    const { furnace, pcTok, deps } = setup([3, 3]);
    await runtime.handleHazardRoomEntry(pcTok, diff(11, 3, pcTok.id), deps);
    expect(furnace.system.actions[0].variants[0].roll).toHaveBeenCalledOnce();
  });
  it("fires for a scripted displace payload", async () => {
    const { furnace, pcTok, deps } = setup([3, 3]);
    await runtime.handleHazardRoomEntry(pcTok, displaceDiff(11, 3, pcTok.id), deps);
    expect(furnace.system.actions[0].variants[0].roll).toHaveBeenCalledOnce();
  });
  it("does not fire for a diff that leaves the room while the document still holds a square inside it", async () => {
    const { furnace, pcTok, deps } = setup([11, 3]);
    await runtime.handleHazardRoomEntry(pcTok, diff(3, 3, pcTok.id), deps);
    expect(furnace.system.actions[0].variants[0].roll).not.toHaveBeenCalled();
  });
  it("still fires when the document has already landed", async () => {
    const { furnace, pcTok, deps } = setup([11, 3]);
    await runtime.handleHazardRoomEntry(pcTok, diff(11, 3, pcTok.id), deps);
    expect(furnace.system.actions[0].variants[0].roll).toHaveBeenCalledOnce();
  });
});

describe("handleHazardApproach reads the destination", () => {
  function setup(docAt) {
    const haunt = liveHazard("dance-of-death");
    const hTok = hazardToken(haunt, 10, 5, { id: "htok-dance" });
    const pc = creature("pc1", "pc1", { outcome: "failure", mods: { will: 5 }, conditions: [] });
    Object.assign(pc, { getFlag: () => undefined, setFlag: vi.fn(async () => {}), unsetFlag: vi.fn(async () => {}), itemTypes: { condition: [], effect: [] }, createEmbeddedDocuments: vi.fn(async (_t, d) => d) });
    const tok = tokenDoc(pc, docAt[0], docAt[1]);
    makeScene([hTok, tok]);
    const join = vi.fn(async () => ({ joined: true }));
    return { tok, pc, join, deps: { joinHazard: join, lockReactions: vi.fn(async () => true), isGM: () => true } };
  }
  it("fires when the diff settles within 30 feet while the document still holds a far square", async () => {
    const { tok, pc, join, deps } = setup([1, 1]);
    await runtime.handleHazardApproach(tok, diff(14, 5, tok.id), deps);
    expect(pc.saves.will.roll).toHaveBeenCalled();
    expect(join).toHaveBeenCalledOnce();
  });
  it("does not fire for a diff that moves out of range while the document still holds a near square", async () => {
    const { tok, pc, join, deps } = setup([14, 5]);
    await runtime.handleHazardApproach(tok, diff(1, 1, tok.id), deps);
    expect(pc.saves.will.roll).not.toHaveBeenCalled();
    expect(join).not.toHaveBeenCalled();
  });
  it("still fires when the document has already landed", async () => {
    const { tok, join, deps } = setup([14, 5]);
    await runtime.handleHazardApproach(tok, diff(14, 5, tok.id), deps);
    expect(join).toHaveBeenCalledOnce();
  });
});
