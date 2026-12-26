// #3581: a diagnostic trace of the walk-over trap path. One console.info line per (stop, hazard), never chat, never a whisper.
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

vi.mock("../scripts/dungeon-runner.mjs", () => ({ applyTrapRoomState: vi.fn(), getRunState: vi.fn() }));

const { traceTrap, resetTrapTrace } = await import("../scripts/trap-trace.mjs");
const { handleTrapTokenMove } = await import("../scripts/trap-combat.mjs");

const MODULE_ID = "pf2e-dungeon-crawl";

function flagged(initial = {}) {
  const flags = { ...initial };
  return { flags, getFlag: (m, k) => (m === MODULE_ID ? flags[k] : undefined), setFlag: vi.fn(async (m, k, v) => { flags[k] = v; }) };
}
function makeHazard({ actorFlags = {}, actor } = {}) {
  const a = actor === undefined ? Object.assign(flagged(actorFlags), { id: "haz1", name: "Telekinetic Swarm Trap" }) : actor;
  return Object.assign(flagged({ trapHazard: true }), { id: "t1", name: "Anchor", x: 100, y: 100, width: 1, height: 1, hidden: false, actor: a, update: vi.fn(async () => {}) });
}
function makeMover(hazard, extra = {}) {
  const scene = { grid: { size: 100, distance: 5 }, tokens: [hazard] };
  return { x: 100, y: 100, width: 1, height: 1, elevation: 0, parent: scene, name: "zz P", actor: { id: "pc1", name: "zz P" }, object: { id: "o" }, ...extra };
}

let lines, deps, memo;
beforeEach(() => {
  resetTrapTrace();
  lines = [];
  memo = new Set();
  deps = {
    isGM: () => true, isPartyActor: () => true, isCombatActive: () => false,
    whisperGM: vi.fn(async () => {}), announce: vi.fn(async () => {}), triggerTrap: vi.fn(async () => {}),
    rollTrapDetection: vi.fn(async () => ({ detected: false })), playTrapSound: vi.fn(), joinHazard: vi.fn(async () => {}),
    trace: (code, hazard, detail) => { const k = `${code}|${hazard?.id}`; if (!memo.has(k)) { memo.add(k); lines.push([code, hazard, detail]); } },
  };
});
afterEach(() => vi.restoreAllMocks());

describe("traceTrap", () => {
  it("writes one console.info line naming the stop, the hazard and the value", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    traceTrap("5b", { id: "h", name: "Swarm" }, "trapTriggered=true");
    expect(info).toHaveBeenCalledTimes(1);
    const text = String(info.mock.calls[0].join(" "));
    expect(text).toContain("#3581");
    expect(text).toContain("5b");
    expect(text).toContain("Swarm");
    expect(text).toContain("trapTriggered=true");
  });
  it("is memoised per (stop, hazard id): a repeat is silent, another stop or hazard is not", () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    traceTrap("6", { id: "h", name: "A" }, "x");
    traceTrap("6", { id: "h", name: "A" }, "y");
    traceTrap("7", { id: "h", name: "A" }, "x");
    traceTrap("6", { id: "g", name: "B" }, "x");
    expect(info).toHaveBeenCalledTimes(3);
  });
});

describe("handleTrapTokenMove reports the stop that matters", () => {
  it("a trigger that passes every exit reports the three steps in order", async () => {
    const h = makeHazard();
    await handleTrapTokenMove(makeMover(h), { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["enter", "step:flag", "step:announce", "step:trigger", "step:join"]);
  });
  it("5a: a hazard token with no actor", async () => {
    await handleTrapTokenMove(makeMover(makeHazard({ actor: null })), { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["enter", "5a"]);
  });
  it("5b: trapTriggered already set on the hazard actor", async () => {
    await handleTrapTokenMove(makeMover(makeHazard({ actorFlags: { trapTriggered: true } })), { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["enter", "5b"]);
  });
  it("5c: a check already in flight for the actor id", async () => {
    const h = makeHazard();
    let release;
    h.actor.setFlag = vi.fn(() => new Promise((r) => { release = r; })); // a setFlag that has not resolved yet
    const first = handleTrapTokenMove(makeMover(h), { x: 100 }, deps);
    await new Promise((r) => setTimeout(r, 0));
    await handleTrapTokenMove(makeMover(h), { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toContain("5c");
    release();
    await first;
    expect(lines.map((l) => l[0])).toEqual(["enter", "5c", "step:flag", "step:announce", "step:trigger", "step:join"]);
  });
  it("6: the footprints do not overlap, with the live footprints in the line", async () => {
    const h = makeHazard();
    await handleTrapTokenMove(makeMover(h, { x: 500, y: 500 }), { x: 500 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["enter", "6"]);
    expect(lines.find((l) => l[0] === "6")[2]).toContain("\"gx\":5");
  });
  it("7: a mover flying at or above 5 ft", async () => {
    await handleTrapTokenMove(makeMover(makeHazard(), { elevation: 10 }), { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["enter", "7"]);
  });
  it("a normal move over an untriggered trap with no stop writes nothing but the steps (no 6 spam far away)", async () => {
    const h = makeHazard();
    await handleTrapTokenMove(makeMover(h, { x: 900, y: 900 }), { x: 900 }, deps);
    await handleTrapTokenMove(makeMover(h, { x: 900, y: 900 }), { x: 900 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["enter", "6"]);
  });
  it("a hazard that throws in announce still reports the flag step and not the later ones", async () => {
    const h = makeHazard();
    deps.announce = vi.fn(async () => { throw new Error("boom"); });
    await expect(handleTrapTokenMove(makeMover(h), { x: 100 }, deps)).rejects.toThrow("boom");
    expect(lines.map((l) => l[0])).toEqual(["enter", "step:flag"]);
  });
  it("2: this client is not the active GM", async () => {
    deps.isGM = () => false;
    await handleTrapTokenMove(makeMover(makeHazard()), { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["2"]);
  });
  it("3: the mover is not a party actor, reported once per token", async () => {
    deps.isPartyActor = () => false;
    const m = makeMover(makeHazard());
    await handleTrapTokenMove(m, { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["3"]);
  });
  it("4: no trapHazard token on the scene", async () => {
    const h = makeHazard();
    h.flags.trapHazard = false;
    await handleTrapTokenMove(makeMover(h), { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["4"]);
  });
  it("enter: reaching a hazard with every entry gate open is reported before the exits", async () => {
    await handleTrapTokenMove(makeMover(makeHazard({ actorFlags: { trapTriggered: true } })), { x: 100 }, deps);
    expect(lines.map((l) => l[0])).toEqual(["enter", "5b"]);
  });
});
