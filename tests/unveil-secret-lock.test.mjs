import { describe, it, expect } from "vitest";
import {
  LOCK_MARKER_FLAGS,
  handlePreDeleteItem,
  handlePreUpdateItem,
  isConditionLocked,
  isFrightenedLocked,
  lockMarkerOf,
  markerOf,
  shouldBlockConditionChange,
  shouldBlockConditionDelete,
} from "../scripts/unveil-secret.mjs";

// #1663: the #1612 Frightened lock generalized to any condition named by a marker's `lockedCondition`
// (Unveil Secret locks Frightened, Flash Web locks Sickened), each only by its own marker.
const MODULE = "pf2e-dungeon-crawl";
const unveil = (over = {}) => ({
  id: "u1", type: "effect", isExpired: false,
  flags: { [MODULE]: { unveilSecret: { sourceTokenId: "d1", lockedCondition: "frightened" } } },
  ...over,
});
const web = (over = {}) => ({
  id: "w1", type: "effect", isExpired: false,
  flags: { [MODULE]: { flashWeb: { sourceTokenId: "s1", lockedCondition: "sickened", escapeDc: 20 } } },
  ...over,
});
const actorOf = (effects = []) => ({ itemTypes: { effect: effects } });
const cond = (actor, slug, value = 2) => ({ type: "condition", slug, system: { value: { value } }, parent: actor, actor });
const users = (isGM) => ({ get: () => ({ isGM }) });

describe("lock markers (#1663)", () => {
  it("both marker flags are lock sources", () => {
    expect([...LOCK_MARKER_FLAGS]).toEqual(["unveilSecret", "flashWeb", "affliction"]); // #1666 added "affliction"
    expect(Object.isFrozen(LOCK_MARKER_FLAGS)).toBe(true);
  });
  it("lockMarkerOf finds the live marker for a condition under either flag, ignoring expired ones", () => {
    const w = web();
    const u = unveil();
    expect(lockMarkerOf(actorOf([u, w]), "sickened")).toBe(w);
    expect(lockMarkerOf(actorOf([u, w]), "frightened")).toBe(u);
    expect(lockMarkerOf(actorOf([web({ isExpired: true })]), "sickened")).toBeNull();
    expect(lockMarkerOf(null, "sickened")).toBeNull();
  });
  it("each condition is locked only by its own marker", () => {
    expect(isConditionLocked(actorOf([web()]), "sickened")).toBe(true);
    expect(isConditionLocked(actorOf([web()]), "frightened")).toBe(false);
    expect(isConditionLocked(actorOf([unveil()]), "sickened")).toBe(false);
    expect(isFrightenedLocked(actorOf([unveil()]))).toBe(true);
    expect(isFrightenedLocked(actorOf([web()]))).toBe(false);
  });
  it("markerOf still finds only Unveil Secret markers", () => {
    expect(markerOf(actorOf([web()]))).toBeNull();
    const u = unveil();
    expect(markerOf(actorOf([web(), u]))).toBe(u);
  });
});

describe("shouldBlockConditionChange / shouldBlockConditionDelete (#1663)", () => {
  const item = cond(null, "sickened", 2);
  it("blocks lowering the named condition only while its marker lives", () => {
    expect(shouldBlockConditionChange({ item, changes: { "system.value.value": 1 }, markerLive: true, condition: "sickened" })).toBe(true);
    expect(shouldBlockConditionChange({ item, changes: { "system.value.value": 3 }, markerLive: true, condition: "sickened" })).toBe(false);
    expect(shouldBlockConditionChange({ item, changes: { "system.value.value": 1 }, markerLive: false, condition: "sickened" })).toBe(false);
    expect(shouldBlockConditionChange({ item, changes: { "system.value.value": 1 }, markerLive: true, condition: "frightened" })).toBe(false);
  });
  it("blocks a non-GM delete, never a GM delete", () => {
    expect(shouldBlockConditionDelete({ item, markerLive: true, isGm: false, condition: "sickened" })).toBe(true);
    expect(shouldBlockConditionDelete({ item, markerLive: true, isGm: true, condition: "sickened" })).toBe(false);
    expect(shouldBlockConditionDelete({ item, markerLive: false, isGm: false, condition: "sickened" })).toBe(false);
  });
});

describe("handlePreUpdateItem / handlePreDeleteItem with a Flash Web marker (#1663)", () => {
  it("cancels lowering Sickened and a non-GM delete of Sickened, but lets a GM delete it", () => {
    const actor = actorOf([web()]);
    const sick = cond(actor, "sickened", 2);
    expect(handlePreUpdateItem(sick, { "system.value.value": 1 })).toBe(false);
    expect(handlePreUpdateItem(sick, { "system.value.value": 3 })).toBeUndefined();
    expect(handlePreDeleteItem(sick, {}, "u", { users: users(false) })).toBe(false);
    expect(handlePreDeleteItem(sick, {}, "u", { users: users(true) })).toBeUndefined();
  });
  it("leaves Sickened alone with no marker and Frightened alone under a Flash Web marker", () => {
    const none = actorOf([]);
    expect(handlePreUpdateItem(cond(none, "sickened", 2), { "system.value.value": 1 })).toBeUndefined();
    const actor = actorOf([web()]);
    expect(handlePreUpdateItem(cond(actor, "frightened", 2), { "system.value.value": 1 })).toBeUndefined();
  });
  it("an Unveil Secret marker still locks only Frightened", () => {
    const actor = actorOf([unveil()]);
    expect(handlePreUpdateItem(cond(actor, "frightened", 2), { "system.value.value": 1 })).toBe(false);
    expect(handlePreUpdateItem(cond(actor, "sickened", 2), { "system.value.value": 1 })).toBeUndefined();
  });
  it("a creature with both markers is locked on each condition by its own marker", () => {
    const actor = actorOf([unveil(), web()]);
    expect(handlePreUpdateItem(cond(actor, "frightened", 2), { "system.value.value": 1 })).toBe(false);
    expect(handlePreUpdateItem(cond(actor, "sickened", 2), { "system.value.value": 1 })).toBe(false);
  });
  it("a non-lockable condition is never touched", () => {
    const actor = actorOf([unveil(), web()]);
    expect(handlePreUpdateItem(cond(actor, "clumsy", 2), { "system.value.value": 1 })).toBeUndefined();
  });
});
