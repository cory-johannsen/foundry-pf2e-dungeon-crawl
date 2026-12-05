import { describe, it, expect, vi } from "vitest";
import {
  aiRevealPolicy,
  handlePreDeleteItem,
  handlePreUpdateItem,
  isFrightenedLocked,
  markerOf,
  shouldBlockFrightenedChange,
  shouldBlockFrightenedDelete,
} from "../scripts/unveil-secret.mjs";

// #1612: the pure rules of Unveil Secret -- the Frightened lock and the AI reveal policy.
const MODULE = "pf2e-dungeon-crawl";
const marker = (over = {}) => ({
  id: "m1",
  type: "effect",
  isExpired: false,
  flags: { [MODULE]: { unveilSecret: { sourceTokenId: "d1", sourceActorUuid: "Actor.dragon", sourceCombatantId: "cd", lockedCondition: "frightened" } } },
  ...over,
});
const actorOf = (effects = []) => ({ itemTypes: { effect: effects } });
const frightened = (actor, value = 2) => ({ type: "condition", slug: "frightened", system: { value: { value } }, parent: actor, actor });

describe("markerOf / isFrightenedLocked (#1612)", () => {
  it("finds a live marker and ignores an expired one or unrelated effects", () => {
    const live = marker();
    expect(markerOf(actorOf([{ flags: {} }, live]))).toBe(live);
    expect(markerOf(actorOf([marker({ isExpired: true })]))).toBeNull();
    expect(markerOf(actorOf([]))).toBeNull();
    expect(markerOf(null)).toBeNull();
  });
  it("a marker naming another condition does not lock frightened", () => {
    const other = marker({ flags: { [MODULE]: { unveilSecret: { lockedCondition: "sickened" } } } });
    expect(isFrightenedLocked(actorOf([other]))).toBe(false);
    expect(isFrightenedLocked(actorOf([marker()]))).toBe(true);
  });
});

describe("shouldBlockFrightenedChange (#1612)", () => {
  const item = { type: "condition", slug: "frightened", system: { value: { value: 2 } } };
  it("blocks lowering the value (flat and nested change shapes), allows raising and holding", () => {
    expect(shouldBlockFrightenedChange({ item, changes: { "system.value.value": 1 }, markerLive: true })).toBe(true);
    expect(shouldBlockFrightenedChange({ item, changes: { system: { value: { value: 1 } } }, markerLive: true })).toBe(true);
    expect(shouldBlockFrightenedChange({ item, changes: { "system.value.value": 3 }, markerLive: true })).toBe(false);
    expect(shouldBlockFrightenedChange({ item, changes: { "system.value.value": 2 }, markerLive: true })).toBe(false);
  });
  it("never blocks without a live marker, an unrelated change, or another condition", () => {
    expect(shouldBlockFrightenedChange({ item, changes: { "system.value.value": 1 }, markerLive: false })).toBe(false);
    expect(shouldBlockFrightenedChange({ item, changes: { name: "x" }, markerLive: true })).toBe(false);
    expect(shouldBlockFrightenedChange({ item: { ...item, slug: "sickened" }, changes: { "system.value.value": 1 }, markerLive: true })).toBe(false);
    expect(shouldBlockFrightenedChange({ item: { ...item, type: "effect" }, changes: { "system.value.value": 1 }, markerLive: true })).toBe(false);
  });
});

describe("shouldBlockFrightenedDelete (#1612)", () => {
  const item = { type: "condition", slug: "frightened", system: { value: { value: 1 } } };
  it("blocks a non-GM deletion while the marker lives, never a GM's", () => {
    expect(shouldBlockFrightenedDelete({ item, markerLive: true, isGm: false })).toBe(true);
    expect(shouldBlockFrightenedDelete({ item, markerLive: true, isGm: true })).toBe(false);
    expect(shouldBlockFrightenedDelete({ item, markerLive: false, isGm: false })).toBe(false);
    expect(shouldBlockFrightenedDelete({ item: { ...item, slug: "sickened" }, markerLive: true, isGm: false })).toBe(false);
  });
});

describe("hook handlers (#1612)", () => {
  it("preUpdateItem cancels a reduction while the marker lives and tolerates a deleted or expired one", () => {
    const actor = actorOf([marker()]);
    expect(handlePreUpdateItem(frightened(actor, 2), { "system.value.value": 1 })).toBe(false);
    expect(handlePreUpdateItem(frightened(actor, 2), { "system.value.value": 3 })).toBeUndefined();
    expect(handlePreUpdateItem(frightened(actorOf([]), 2), { "system.value.value": 1 })).toBeUndefined();
    expect(handlePreUpdateItem(frightened(actorOf([marker({ isExpired: true })]), 2), { "system.value.value": 1 })).toBeUndefined();
    expect(handlePreUpdateItem({ type: "condition", slug: "frightened" }, { "system.value.value": 1 })).toBeUndefined();
  });
  it("preDeleteItem cancels a non-GM deletion, allows a GM's, resolved from the user id", () => {
    const actor = actorOf([marker()]);
    const users = { get: (id) => ({ isGM: id === "gm" }) };
    expect(handlePreDeleteItem(frightened(actor, 1), {}, "pc", { users })).toBe(false);
    expect(handlePreDeleteItem(frightened(actor, 1), {}, "gm", { users })).toBeUndefined();
    expect(handlePreDeleteItem(frightened(actorOf([]), 1), {}, "pc", { users })).toBeUndefined();
  });
  it("a throwing item never throws into Foundry", () => {
    const bad = { type: "condition", slug: "frightened", get parent() { throw new Error("x"); } };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(handlePreUpdateItem(bad, { "system.value.value": 0 })).toBeUndefined();
    expect(handlePreDeleteItem(bad, {}, "pc", { users: { get: () => null } })).toBeUndefined();
  });
});

describe("aiRevealPolicy (#1612)", () => {
  it("reveals on an attack roll or a saving throw", () => {
    expect(aiRevealPolicy({ type: "attack-roll" })).toBe(true);
    expect(aiRevealPolicy({ type: "saving-throw" })).toBe(true);
  });
  it("holds on skill, Perception, flat and unknown checks", () => {
    for (const type of ["skill-check", "perception-check", "flat-check", "initiative", "", undefined, null]) {
      expect(aiRevealPolicy({ type })).toBe(false);
    }
    expect(aiRevealPolicy(null)).toBe(false);
  });
});
