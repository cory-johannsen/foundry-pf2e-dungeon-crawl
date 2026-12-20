import { describe, it, expect } from "vitest";
import { notePendingDamager, pendingDamagersFor, settlePendingDamager, PENDING_DAMAGER_TTL_MS } from "../scripts/pending-damagers.mjs";

let n = 0;
const cid = () => `combat${++n}`; // each test its own combat: the map is module-global

describe("pending damagers (#2302)", () => {
  it("a noted attacker is returned for its target", () => {
    const c = cid();
    notePendingDamager(c, "t1", "a1", 1000);
    expect(pendingDamagersFor(c, "t1", 1000)).toEqual(["a1"]);
  });
  it("two attackers both return, a repeat is not duplicated", () => {
    const c = cid();
    notePendingDamager(c, "t1", "a1", 1000);
    notePendingDamager(c, "t1", "a2", 1000);
    notePendingDamager(c, "t1", "a1", 1000);
    expect(pendingDamagersFor(c, "t1", 1000).sort()).toEqual(["a1", "a2"]);
  });
  it("another target or combat returns []", () => {
    const c = cid();
    notePendingDamager(c, "t1", "a1", 1000);
    expect(pendingDamagersFor(c, "t2", 1000)).toEqual([]);
    expect(pendingDamagersFor(cid(), "t1", 1000)).toEqual([]);
  });
  it("settle removes only that pair", () => {
    const c = cid();
    notePendingDamager(c, "t1", "a1", 1000);
    notePendingDamager(c, "t1", "a2", 1000);
    notePendingDamager(c, "t2", "a1", 1000);
    settlePendingDamager(c, "t1", "a1", 1000);
    expect(pendingDamagersFor(c, "t1", 1000)).toEqual(["a2"]);
    expect(pendingDamagersFor(c, "t2", 1000)).toEqual(["a1"]);
  });
  it("an entry older than the TTL is pruned, one at the limit is kept", () => {
    const c = cid();
    expect(PENDING_DAMAGER_TTL_MS).toBe(60000);
    notePendingDamager(c, "t1", "a1", 1000);
    expect(pendingDamagersFor(c, "t1", 1000 + 60000)).toEqual(["a1"]);
    expect(pendingDamagersFor(c, "t1", 1000 + 60001)).toEqual([]);
  });
  it("prune also runs on note and settle (no leak without reads)", () => {
    const c = cid();
    notePendingDamager(c, "t1", "a1", 1000);
    notePendingDamager(cid(), "tx", "ax", 1000 + 60001); // prunes a1
    expect(pendingDamagersFor(c, "t1", 1000 + 60001)).toEqual([]);
    notePendingDamager(c, "t3", "a3", 5000);
    settlePendingDamager("other", "t", "a", 5000 + 60001); // prunes a3
    expect(pendingDamagersFor(c, "t3", 5000 + 1)).toEqual([]);
  });
  it("missing ids are ignored without throwing", () => {
    const c = cid();
    expect(() => notePendingDamager(undefined, "t", "a")).not.toThrow();
    expect(() => notePendingDamager(c, null, "a")).not.toThrow();
    expect(() => notePendingDamager(c, "t", undefined)).not.toThrow();
    expect(() => settlePendingDamager(undefined, undefined, undefined)).not.toThrow();
    expect(pendingDamagersFor(undefined, "t")).toEqual([]);
    expect(pendingDamagersFor(c, "t")).toEqual([]);
  });
});
