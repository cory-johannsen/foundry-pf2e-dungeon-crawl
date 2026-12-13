// #2213: convertToImpaled turns a held grab record into an impaling one in place (Diabolic Impalement), and a later single-creature
// Grab never drops an impaled record (the claw is free to Grab again).
import { describe, it, expect, beforeEach, vi } from "vitest";
import { recordGrab, convertToImpaled, grabEntriesOf, carrierHasImpaled, setGrabCarry } from "../scripts/dungeon-strike-riders.mjs";
import { installWorld, world } from "./helpers/diabolic-impalement-world.mjs";

beforeEach(() => {
  installWorld();
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const entryOf = (board, id) => grabEntriesOf(board.combat, "dragon").find((e) => e.targetId === id);

describe("convertToImpaled (#2213)", () => {
  it("clears the limb, marks the record impaled, sets the Escape DC and leaves round, carry and expiry as they were", async () => {
    const board = await world();
    await setGrabCarry(board.combat, "dragon", { mode: "land", restoreElevation: 5 }, { targetId: "pc" });
    const before = entryOf(board, "pc");
    expect(before.limb).toBe("claws");
    expect(await convertToImpaled(board.combat, "dragon", "pc", { escapeDc: 44 })).toBe(true);
    const after = entryOf(board, "pc");
    expect(after).toMatchObject({ targetId: "pc", targetActorUuid: before.targetActorUuid, round: before.round, impaled: true, escapeDc: 44, carry: { mode: "land", restoreElevation: 5 } });
    expect(after.limb).toBeNull();
    expect("expiresOnGrabberTurn" in after).toBe(false);
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(true);
  });

  it("leaves a timed record's expiresOnGrabberTurn untouched", async () => {
    const board = await world({ victims: [{ id: "pc" }] });
    await recordGrab(board.combat, board.dragon, board.who("pc"), { limb: "claws", expiresOnGrabberTurn: true, escapeDc: 20, single: false });
    await convertToImpaled(board.combat, "dragon", "pc", { escapeDc: 44 });
    expect(entryOf(board, "pc")).toMatchObject({ expiresOnGrabberTurn: true, impaled: true });
  });

  it("only the named creature converts; another held creature keeps its limb", async () => {
    const board = await world({ victims: [{ id: "a", limb: "claws" }, { id: "b", limb: "claws", gy: 2 }] });
    await convertToImpaled(board.combat, "dragon", "a", { escapeDc: 44 });
    expect(entryOf(board, "a").impaled).toBe(true);
    expect(entryOf(board, "b")).toMatchObject({ limb: "claws" });
    expect(entryOf(board, "b").impaled).toBeUndefined();
  });

  it("an Escape DC that is not a positive number is left off (the record then uses the grabber's Athletics DC)", async () => {
    const board = await world();
    await convertToImpaled(board.combat, "dragon", "pc", { escapeDc: null });
    expect(entryOf(board, "pc").impaled).toBe(true);
    expect("escapeDc" in entryOf(board, "pc")).toBe(false);
  });

  it("returns false and writes nothing for a creature the dragon does not hold, or without a combat", async () => {
    const board = await world();
    const setFlag = board.combat.setFlag.mock.calls.length;
    expect(await convertToImpaled(board.combat, "dragon", "nobody", { escapeDc: 44 })).toBe(false);
    expect(await convertToImpaled(board.combat, "ghost", "pc", { escapeDc: 44 })).toBe(false);
    expect(await convertToImpaled(null, "dragon", "pc", { escapeDc: 44 })).toBe(false);
    expect(board.combat.setFlag.mock.calls.length).toBe(setFlag);
  });

  it("a write that throws is logged and returns false", async () => {
    const board = await world();
    board.combat.setFlag = vi.fn(async () => { throw new Error("nope"); });
    expect(await convertToImpaled(board.combat, "dragon", "pc", { escapeDc: 44 })).toBe(false);
    expect(console.error).toHaveBeenCalled();
  });
});

describe("a single-creature Grab keeps an impaled record (#2213)", () => {
  it("recordGrab's default rule replaces a plain grab but not an impaled one", async () => {
    const board = await world({ victims: [{ id: "a", limb: "claws" }, { id: "b" }, { id: "c" }] });
    await convertToImpaled(board.combat, "dragon", "a", { escapeDc: 44 });
    await board.who("b").actor.increaseCondition("grabbed");
    await recordGrab(board.combat, board.dragon, board.who("b"), { limb: "claws" });
    await board.who("c").actor.increaseCondition("grabbed");
    await recordGrab(board.combat, board.dragon, board.who("c"), { limb: "claws" });
    // b was replaced by c; the impaled a stays; the newest grab is read first
    expect(grabEntriesOf(board.combat, "dragon").map((e) => e.targetId)).toEqual(["c", "a"]);
    expect(entryOf(board, "a").impaled).toBe(true);
  });

  it("with no impaled record the single rule is unchanged (a different target replaces the record)", async () => {
    const board = await world({ victims: [{ id: "a", limb: "claws" }, { id: "b" }] });
    await recordGrab(board.combat, board.dragon, board.who("b"), { limb: "claws" });
    expect(grabEntriesOf(board.combat, "dragon").map((e) => e.targetId)).toEqual(["b"]);
  });

  it("re-grabbing the impaled creature itself keeps it impaled with its Escape DC", async () => {
    const board = await world();
    await convertToImpaled(board.combat, "dragon", "pc", { escapeDc: 44 });
    await recordGrab(board.combat, board.dragon, board.who("pc"), { limb: "claws" });
    expect(entryOf(board, "pc")).toMatchObject({ impaled: true, escapeDc: 44 });
  });
});

describe("Impaling Charge and Tail Impalement record with single:false, which the #2213 storeGrab change does not touch", () => {
  it("an impaled record written with single:false appends beside a plain grab and refreshes in place (as before the change)", async () => {
    const board = await world({ victims: [{ id: "a", limb: "claws" }, { id: "b" }] });
    await board.who("b").actor.increaseCondition("grabbed");
    await recordGrab(board.combat, board.dragon, board.who("b"), { limb: "tail", escapeDc: 40, impaled: true, single: false });
    expect(grabEntriesOf(board.combat, "dragon").map((e) => e.targetId).sort()).toEqual(["a", "b"]);
    expect(entryOf(board, "b")).toMatchObject({ impaled: true, escapeDc: 40, limb: "tail" });
    await recordGrab(board.combat, board.dragon, board.who("b"), { limb: "tail", escapeDc: 40, impaled: true, single: false });
    expect(grabEntriesOf(board.combat, "dragon").filter((e) => e.targetId === "b")).toHaveLength(1);
    expect(entryOf(board, "a").impaled).toBeUndefined();
  });
  it("the carrier that already holds an impaled creature is blocked from a second impale by carrierHasImpaled, so single:true never has to choose between two", async () => {
    const board = await world();
    await convertToImpaled(board.combat, "dragon", "pc", { escapeDc: 44 });
    expect(carrierHasImpaled(board.combat, "dragon")).toBe(true);
  });
});

