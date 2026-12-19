import { describe, it, expect } from "vitest";
import { ATTACH_FLAG, readAttaches, attachOf, attachersOf, attachedHostOf, setAttach, markDrained, clearAttach, clearAttachesInvolving, isLarger } from "../scripts/attach-record.mjs";
import { makeCombatant, makeCombat } from "./helpers/attach-fixture.mjs";

// #2738 Task 1: the attach record (a Combat flag keyed by attacker combatant id), in the live shapes: Collection combatants, a flag store that
// MERGES like Foundry's setFlag (so a missing `-=` key shows as a stale record), actors sized by system.traits.size.value.
const world = () => {
  const midge = makeCombatant({ id: "midge", gx: 2, gy: 2, size: "tiny" });
  const tick = makeCombatant({ id: "tick", gx: 5, gy: 5, size: "sm" });
  const pc = makeCombatant({ id: "pc", gx: 3, gy: 2, size: "med", type: "character" });
  const pc2 = makeCombatant({ id: "pc2", gx: 7, gy: 7, size: "med", type: "character" });
  return { midge, tick, pc, pc2, combat: makeCombat([midge, tick, pc, pc2]) };
};

describe("isLarger", () => {
  const a = (size) => ({ system: { traits: { size: { value: size } } } });
  it("is true only for a strictly larger host", () => {
    expect(isLarger(a("tiny"), a("med"))).toBe(true);
    expect(isLarger(a("sm"), a("med"))).toBe(true);
    expect(isLarger(a("med"), a("lg"))).toBe(true);
  });
  it("is false for an equal or smaller host", () => {
    expect(isLarger(a("med"), a("med"))).toBe(false);
    expect(isLarger(a("tiny"), a("tiny"))).toBe(false);
    expect(isLarger(a("lg"), a("med"))).toBe(false);
  });
  it("fails closed on an unreadable size, a missing actor or a null actor", () => {
    expect(isLarger(a("tiny"), a("bogus"))).toBe(false);
    expect(isLarger(a(undefined), a("med"))).toBe(false);
    expect(isLarger(null, a("med"))).toBe(false);
    expect(isLarger(a("tiny"), null)).toBe(false);
  });
});

describe("setAttach / attachOf / attachedHostOf", () => {
  it("stores one record per attacher in the combat flag", async () => {
    const { midge, pc, combat } = world();
    const entry = await setAttach(combat, midge, pc, { limb: "barbed-leg", bleedOnEnd: true });
    expect(entry).toMatchObject({ attackerId: "midge", hostId: "pc", hostActorUuid: "Actor.a-pc", limb: "barbed-leg", escapeDc: null, drained: false, round: 3, bleedOnEnd: true, offGuard: "attacker" });
    expect(combat.flags[ATTACH_FLAG].midge).toMatchObject({ hostId: "pc" });
    expect(attachOf(combat, "midge")).toMatchObject({ hostId: "pc" });
    expect(attachedHostOf(combat, "midge")).toBe(pc);
  });
  it("a second attach of the same attacher replaces the first, key by key", async () => {
    const { midge, pc, pc2, combat } = world();
    await setAttach(combat, midge, pc, { escapeDc: 19, offGuard: "both", bleedOnEnd: false });
    await markDrained(combat, "midge");
    await setAttach(combat, midge, pc2, { bleedOnEnd: true });
    const e = attachOf(combat, "midge");
    expect(e).toMatchObject({ hostId: "pc2", drained: false, escapeDc: null, offGuard: "attacker", bleedOnEnd: true });
    expect(Object.keys(readAttaches(combat))).toEqual(["midge"]);
  });
  it("is null with no record, a defeated or missing host, a defeated attacker, or a host whose actor changed", async () => {
    const { midge, pc, combat } = world();
    expect(attachedHostOf(combat, "midge")).toBeNull();
    await setAttach(combat, midge, pc, {});
    expect(attachedHostOf(combat, "midge")).toBe(pc);
    pc.isDefeated = true;
    expect(attachedHostOf(combat, "midge")).toBeNull();
    pc.isDefeated = false;
    midge.isDefeated = true;
    expect(attachedHostOf(combat, "midge")).toBeNull();
    midge.isDefeated = false;
    combat.combatants.delete("pc");
    expect(attachedHostOf(combat, "midge")).toBeNull();
    combat.combatants.add(pc);
    pc.actor.uuid = "Actor.someone-else";
    expect(attachedHostOf(combat, "midge")).toBeNull();
    pc.actor = null;
    expect(attachedHostOf(combat, "midge")).toBeNull();
  });
  it("reads a combatants Array as well as a Collection", async () => {
    const { midge, pc, combat } = world();
    await setAttach(combat, midge, pc, {});
    combat.combatants = [midge, pc];
    expect(attachedHostOf(combat, "midge")).toBe(pc);
  });
  it("drops a malformed stored entry", () => {
    const { combat } = world();
    combat.flags[ATTACH_FLAG] = { bad: { hostId: "pc" }, worse: "x", "-=old": null };
    expect(readAttaches(combat)).toEqual({});
  });
});

describe("markDrained", () => {
  it("sets only that attacher's record", async () => {
    const { midge, tick, pc, combat } = world();
    await setAttach(combat, midge, pc, {});
    await setAttach(combat, tick, pc, {});
    expect(await markDrained(combat, "midge")).toBe(true);
    expect(attachOf(combat, "midge").drained).toBe(true);
    expect(attachOf(combat, "tick").drained).toBe(false);
  });
  it("does nothing without a record, and writes nothing twice", async () => {
    const { midge, pc, combat } = world();
    expect(await markDrained(combat, "midge")).toBe(false);
    await setAttach(combat, midge, pc, {});
    await markDrained(combat, "midge");
    const writes = combat.setFlag.mock.calls.length;
    expect(await markDrained(combat, "midge")).toBe(false);
    expect(combat.setFlag.mock.calls.length).toBe(writes);
  });
});

describe("clearing", () => {
  it("clearAttach removes the record from the STORED flag (a `-=` key), and returns the entry", async () => {
    const { midge, tick, pc, combat } = world();
    await setAttach(combat, midge, pc, {});
    await setAttach(combat, tick, pc, {});
    const gone = await clearAttach(combat, "midge");
    expect(gone).toMatchObject({ attackerId: "midge" });
    expect(Object.keys(combat.flags[ATTACH_FLAG])).toEqual(["tick"]);
    expect(await clearAttach(combat, "midge")).toBeNull();
  });
  it("clearing the last record leaves an empty stored flag, not the old record", async () => {
    const { midge, pc, combat } = world();
    await setAttach(combat, midge, pc, {});
    await clearAttach(combat, "midge");
    expect(combat.flags[ATTACH_FLAG]).toEqual({});
    expect(attachOf(combat, "midge")).toBeNull();
  });
  it("clearAttachesInvolving removes records where the id is the attacker or the host, and returns them", async () => {
    const { midge, tick, pc, pc2, combat } = world();
    await setAttach(combat, midge, pc, {});
    await setAttach(combat, tick, pc2, {});
    expect((await clearAttachesInvolving(combat, "pc")).map((e) => e.attackerId)).toEqual(["midge"]);
    expect(Object.keys(readAttaches(combat))).toEqual(["tick"]);
    expect((await clearAttachesInvolving(combat, "tick")).map((e) => e.attackerId)).toEqual(["tick"]);
    expect(await clearAttachesInvolving(combat, "nobody")).toEqual([]);
    expect(readAttaches(combat)).toEqual({});
  });
  it("attachersOf lists every record on a host", async () => {
    const { midge, tick, pc, combat } = world();
    await setAttach(combat, midge, pc, {});
    await setAttach(combat, tick, pc, {});
    expect(attachersOf(combat, "pc").map((e) => e.attackerId).sort()).toEqual(["midge", "tick"]);
    expect(attachersOf(combat, "pc2")).toEqual([]);
  });
});
