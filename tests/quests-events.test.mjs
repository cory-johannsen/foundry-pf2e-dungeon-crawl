// #4270 Task 3: the pure reducer `recordQuestEvent(quests, event)`. Live shape: the plan as buildQuestPlan stores it (state.quests), plain JSON. Made-up names.
import { describe, it, expect } from "vitest";
import { recordQuestEvent } from "../scripts/quests.mjs";

const plan = () => ({
  version: 1,
  main: { title: "T", giver: "G", story: "S", beats: [{ id: "beat-0", roomId: "room-1", text: "a", gathered: false }, { id: "beat-1", roomId: "room-3", text: "b", gathered: false }], rewardPaid: false },
  side: [
    { id: "side-0", type: "foe", roomId: "room-2", text: "f", done: false, paidGp: null },
    { id: "side-1", type: "ally", roomId: "room-1", text: "a", done: false, paidGp: null },
    { id: "side-2", type: "puzzle", roomId: "room-3", text: "p", done: false, paidGp: null },
    { id: "side-3", type: "item", roomId: "room-4", text: "i", done: false, paidGp: null },
    { id: "side-4", type: "item", roomId: "room-5", text: "i", done: false, paidGp: null },
  ],
});
const run = (q, event) => recordQuestEvent(q, event);

describe("recordQuestEvent (#4270)", () => {
  it("a successful room resolution gathers its beat and completes an ally or puzzle goal in that room, once", () => {
    const a = run(plan(), { type: "roomResolved", roomId: "room-1", succeeded: true, kind: "narrative" });
    expect(a.changes).toEqual([{ kind: "beat", id: "beat-0" }, { kind: "side", id: "side-1" }]);
    expect(a.quests.main.beats[0].gathered).toBe(true);
    expect(a.quests.side[1].done).toBe(true);
    const again = run(a.quests, { type: "roomResolved", roomId: "room-1", succeeded: true, kind: "narrative" });
    expect(again.changes).toEqual([]);
    const b = run(a.quests, { type: "roomResolved", roomId: "room-3", succeeded: true, kind: "puzzle" });
    expect(b.changes).toEqual([{ kind: "beat", id: "beat-1" }, { kind: "side", id: "side-2" }]);
  });
  it("a FAILED resolution never gathers a beat or completes a goal", () => {
    const r = run(plan(), { type: "roomResolved", roomId: "room-1", succeeded: false, kind: "narrative" });
    expect(r.changes).toEqual([]);
    expect(r.quests).toEqual(plan());
  });
  it("an unrelated room's event is ignored, and the input is never mutated", () => {
    const q = plan();
    const r = run(q, { type: "roomResolved", roomId: "room-99", succeeded: true, kind: "combat" });
    expect(r.changes).toEqual([]);
    expect(r.quests).toEqual(plan());
    run(q, { type: "roomResolved", roomId: "room-1", succeeded: true, kind: "narrative" });
    expect(q).toEqual(plan()); // pure
  });
  it("a no-op event returns the SAME plan object (so nothing is persisted for it)", () => {
    const q = plan();
    for (const e of [{ type: "roomResolved", roomId: "room-99", succeeded: true, kind: "combat" }, { type: "roomResolved", roomId: "room-1", succeeded: false }, { type: "foeDefeated", roomId: "room-9" }, { type: "itemTaken", roomId: "room-9" }]) expect(run(q, e).quests).toBe(q);
    const done = run(q, { type: "roomResolved", roomId: "room-1", succeeded: true, kind: "narrative" }).quests;
    expect(run(done, { type: "roomResolved", roomId: "room-1", succeeded: true, kind: "narrative" }).quests).toBe(done);
  });
  it("a foe goal completes only on foeDefeated for its room (never on the room resolving)", () => {
    expect(run(plan(), { type: "roomResolved", roomId: "room-2", succeeded: true, kind: "combat" }).changes).toEqual([]);
    const r = run(plan(), { type: "foeDefeated", roomId: "room-2", tokenId: "tk" });
    expect(r.changes).toEqual([{ kind: "side", id: "side-0" }]);
    expect(run(r.quests, { type: "foeDefeated", roomId: "room-2", tokenId: "tk" }).changes).toEqual([]);
    expect(run(plan(), { type: "foeDefeated", roomId: "room-9", tokenId: "tk" }).changes).toEqual([]);
  });
  it("an item goal completes on itemTaken, or on a non-treasure room resolving; a treasure room resolving alone does not", () => {
    expect(run(plan(), { type: "itemTaken", roomId: "room-4", itemId: "x" }).changes).toEqual([{ kind: "side", id: "side-3" }]);
    expect(run(plan(), { type: "roomResolved", roomId: "room-4", succeeded: true, kind: "treasure" }).changes).toEqual([]);
    expect(run(plan(), { type: "roomResolved", roomId: "room-5", succeeded: true, kind: "combat" }).changes).toEqual([{ kind: "side", id: "side-4" }]);
  });
  it("puzzleSolved and trapDisarmed gather the beat and complete the puzzle goal of that room", () => {
    for (const type of ["puzzleSolved", "trapDisarmed"]) {
      const r = run(plan(), { type, roomId: "room-3" });
      expect(r.changes).toEqual([{ kind: "beat", id: "beat-1" }, { kind: "side", id: "side-2" }]);
    }
  });
  it("bossDefeated asks for the main reward once: nothing when the main quest is absent or already paid", () => {
    expect(run(plan(), { type: "bossDefeated" }).changes).toEqual([{ kind: "main", id: "boss" }]);
    const paid = plan(); paid.main.rewardPaid = true;
    expect(run(paid, { type: "bossDefeated" }).changes).toEqual([]);
    expect(run({ ...plan(), main: null }, { type: "bossDefeated" }).changes).toEqual([]);
  });
  it("tolerates no plan, a missing event or an unknown type (an old run, a bad caller)", () => {
    for (const q of [undefined, null, {}, { version: 1 }]) expect(run(q, { type: "roomResolved", roomId: "r", succeeded: true }).changes).toEqual([]);
    expect(run(plan(), undefined).changes).toEqual([]);
    expect(run(plan(), { type: "nope" }).changes).toEqual([]);
    expect(run(undefined, { type: "bossDefeated" }).quests).toBeUndefined();
  });
  it("survives a JSON round trip between events (the plan lives in a setting)", () => {
    const r = run(plan(), { type: "roomResolved", roomId: "room-1", succeeded: true, kind: "narrative" });
    const back = JSON.parse(JSON.stringify(r.quests));
    expect(run(back, { type: "roomResolved", roomId: "room-1", succeeded: true, kind: "narrative" }).changes).toEqual([]);
    expect(run(back, { type: "roomResolved", roomId: "room-3", succeeded: true, kind: "puzzle" }).changes.length).toBe(2);
  });
});
