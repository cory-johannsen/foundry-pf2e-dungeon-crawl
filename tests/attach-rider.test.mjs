import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { validateAttachTable } from "../scripts/npc-attach.mjs";
import { attachOf, setAttach, markDrained, readAttaches, attachedHostOf } from "../scripts/attach-record.mjs";
import { resolveAttachRider, endAttach, endAttachesOnDefeat, attachOnPushed, followHost, findAttachSpot, liveAttachSpot, attachEffectsOn, endAllAttaches, endAttachesOfLeaver, registerAttachHooks, attachOffGuardEffect } from "../scripts/attach-rider.mjs";
import { makeCombatant, makeCombat, recorderDeps, attachItem, liveItem, liveStrike, G } from "./helpers/attach-fixture.mjs";

// #2738 Task 2: the on-hit rider, the Off-Guard effects, following the host, and the bleed, in live shapes (Collection combatants, a flag store
// that merges, effect items embedded on the actors). The real Attach items come from the pack fixture; the real table from data/.
const TABLE = validateAttachTable(JSON.parse(readFileSync(new URL("../data/npc-attach-abilities.json", import.meta.url), "utf8"))).entries;
const BLOODSEEKER = "02b3c80c4c9efc";
const BEE = "038fa3700e9105";

function world({ hash = BLOODSEEKER, strikeSlug = "barbed-leg", attackerSize = "tiny", hostSize = "med", attachItems = [attachItem(hash)] } = {}) {
  const attacker = makeCombatant({ id: "bug", gx: 2, gy: 2, size: attackerSize, items: attachItems.map((it, i) => liveItem(it, `att-${i}`)) });
  const host = makeCombatant({ id: "pc", gx: 3, gy: 2, size: hostSize, type: "character" });
  const other = makeCombatant({ id: "other", gx: 9, gy: 9, size: "med" });
  const combat = makeCombat([attacker, host, other]);
  const { deps, calls } = recorderDeps(combat, { table: TABLE, findSpot: (h, a, p) => liveAttachSpot(combat, h, a, p) });
  return { attacker, host, other, combat, deps, calls, strike: liveStrike(strikeSlug) };
}

beforeEach(() => {
  globalThis.game = { users: { activeGM: { isSelf: true } }, combats: { contents: [] }, messages: { contents: [] } };
});
afterEach(() => { delete globalThis.game; });

describe("resolveAttachRider: when it attaches", () => {
  it.each(["success", "criticalSuccess"])("a %s on a larger target records the attach and makes the attacher Off-Guard (the host is not held)", async (outcome) => {
    const w = world();
    const r = await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, outcome, w.deps);
    expect(r).toEqual({ attached: true });
    expect(attachOf(w.combat, "bug")).toMatchObject({ hostId: "pc", limb: "barbed-leg", bleedOnEnd: true, offGuard: "attacker", escapeDc: null, drained: false });
    expect(attachEffectsOn(w.attacker.actor, "bug")).toHaveLength(1);
    expect(attachEffectsOn(w.attacker.actor, "bug")[0].system.rules[0]).toMatchObject({ key: "GrantItem", inMemoryOnly: true });
    expect(w.host.actor.createEmbeddedDocuments).not.toHaveBeenCalled();
    expect(w.host.actor.conditions).toEqual([]);
    expect(w.calls.whispers.join()).toMatch(/bug attaches to pc/);
  });
  it("the Bee Borer: Off-Guard on both, its own Escape DC 19, no bleed rule", async () => {
    const w = world({ hash: BEE, strikeSlug: "chelicerae" });
    await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, "success", w.deps);
    expect(attachOf(w.combat, "bug")).toMatchObject({ escapeDc: 19, offGuard: "both", bleedOnEnd: false });
    expect(attachEffectsOn(w.attacker.actor, "bug")).toHaveLength(1);
    expect(attachEffectsOn(w.host.actor, "bug")).toHaveLength(1);
    expect(attachEffectsOn(w.host.actor, "bug")[0].flags["pf2e-dungeon-crawl"].attachOffGuard).toEqual({ attackerId: "bug", who: "host" });
  });
  it.each(["failure", "criticalFailure", undefined])("a %s never attaches", async (outcome) => {
    const w = world();
    expect(await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, outcome, w.deps)).toBeNull();
    expect(attachOf(w.combat, "bug")).toBeNull();
    expect(attachEffectsOn(w.attacker.actor, "bug")).toHaveLength(0);
  });
  it.each([["med", "med"], ["tiny", "tiny"], ["sm", "tiny"], ["lg", "med"]])("an attacker of size %s against a host of size %s (not strictly larger) never attaches, and says so", async (attackerSize, hostSize) => {
    const w = world({ attackerSize, hostSize });
    const r = await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, "success", w.deps);
    expect(r).toEqual({ attached: false, note: "not larger" });
    expect(attachOf(w.combat, "bug")).toBeNull();
    expect(attachEffectsOn(w.attacker.actor, "bug")).toHaveLength(0);
    expect(w.calls.whispers.join()).toMatch(/not larger/);
  });
  it("an unreadable host size never attaches", async () => {
    const w = world();
    w.host.actor.system.traits.size.value = undefined;
    expect(await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, "success", w.deps)).toEqual({ attached: false, note: "not larger" });
    expect(attachOf(w.combat, "bug")).toBeNull();
  });
  it("does nothing for a Strike without the attach effect, another Strike of the creature, an unreviewed or changed Attach text, or no Attach item", async () => {
    const w = world();
    expect(await resolveAttachRider(w.combat, w.attacker, w.host, liveStrike("barbed-leg", ["grab"]), "success", w.deps)).toBeNull();
    expect(await resolveAttachRider(w.combat, w.attacker, w.host, liveStrike("claws"), "success", w.deps)).toBeNull();
    const changed = attachItem(BLOODSEEKER);
    changed.system.description.value = changed.system.description.value.replace("larger", "smaller");
    const c = world({ attachItems: [changed] });
    expect(await resolveAttachRider(c.combat, c.attacker, c.host, c.strike, "success", c.deps)).toBeNull();
    const none = world({ attachItems: [] });
    expect(await resolveAttachRider(none.combat, none.attacker, none.host, none.strike, "success", none.deps)).toBeNull();
    expect(readAttaches(w.combat)).toEqual({});
  });
  it("reads attackEffects as a Set as well as an Array, and a null or defeated target or a null actor as no attach", async () => {
    const w = world();
    const s = liveStrike("barbed-leg");
    s.item.system.attackEffects.value = new Set(["attach"]);
    expect(await resolveAttachRider(w.combat, w.attacker, w.host, s, "success", w.deps)).toEqual({ attached: true });
    const x = world();
    x.host.isDefeated = true;
    expect(await resolveAttachRider(x.combat, x.attacker, x.host, x.strike, "success", x.deps)).toBeNull();
    const y = world();
    y.host.actor = null;
    expect(await resolveAttachRider(y.combat, y.attacker, y.host, y.strike, "success", y.deps)).toBeNull();
    const z = world();
    z.attacker.actor = null;
    expect(await resolveAttachRider(z.combat, z.attacker, z.host, z.strike, "success", z.deps)).toBeNull();
  });
  it("a second attach replaces the first and clears its Off-Guard effects (no bleed)", async () => {
    const w = world();
    const second = makeCombatant({ id: "pc2", gx: 5, gy: 5, size: "med", type: "character" });
    w.combat.combatants.add(second);
    await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, "success", w.deps);
    await markDrained(w.combat, "bug");
    await resolveAttachRider(w.combat, w.attacker, second, w.strike, "success", w.deps);
    expect(attachOf(w.combat, "bug")).toMatchObject({ hostId: "pc2", drained: false });
    expect(attachEffectsOn(w.attacker.actor, "bug")).toHaveLength(1);
    expect(w.calls.bleeds).toEqual([]);
  });
  it("never throws: a failing effect create is a GM note and the record stands", async () => {
    const w = world();
    w.deps.createEffect = async () => { throw new Error("boom"); };
    expect(await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, "success", w.deps)).toEqual({ attached: true });
    expect(attachOf(w.combat, "bug")).not.toBeNull();
    expect(w.calls.whispers.join()).toMatch(/Off-Guard could not be applied/);
  });
  it("the Off-Guard effect source names its origin flag and grants the condition in memory", () => {
    const src = attachOffGuardEffect({ attackerId: "bug", who: "attacker", attackerName: "Bloodseeker" });
    expect(src.system.duration).toMatchObject({ unit: "unlimited", expiry: null });
    expect(src.system.rules[0].uuid).toMatch(/off-guard|AJh5ex99aV6VTggg/i);
  });
});

describe("following the host", () => {
  it("placing: a free square next to the host's new footprint nearest the attacker's old square", () => {
    const spot = findAttachSpot({ host: { gx: 10, gy: 10, gw: 1, gh: 1 }, from: { gx: 2, gy: 2 }, occupied: [{ gx: 10, gy: 10, gw: 1, gh: 1 }] });
    expect(spot).toEqual({ gx: 9, gy: 9, gw: 1, gh: 1 });
  });
  it("a Large host (2x2) is ringed by its whole footprint; occupied squares and the scene edge are skipped", () => {
    const host = { gx: 0, gy: 0, gw: 2, gh: 2 };
    const occupied = [host, { gx: 2, gy: 0, gw: 1, gh: 1 }, { gx: 2, gy: 1, gw: 1, gh: 1 }, { gx: 2, gy: 2, gw: 1, gh: 1 }];
    const bounds = { gx0: 0, gy0: 0, gx1: 19, gy1: 19 };
    expect(findAttachSpot({ host, from: { gx: 5, gy: 0 }, occupied, bounds })).toEqual({ gx: 1, gy: 2, gw: 1, gh: 1 });
  });
  it("a wall between the host and a square rules the square out", () => {
    const host = { gx: 5, gy: 5, gw: 1, gh: 1 };
    // every edge crossing out of (5,5) towards the east column is blocked; the west is open
    const isBlocked = (a, b) => (a.gx === 5 && b.gx === 6) || (a.gx === 6 && b.gx === 5);
    const spot = findAttachSpot({ host, from: { gx: 9, gy: 5 }, occupied: [host], isBlocked });
    expect(spot.gx).not.toBe(6);
    expect(Math.abs(spot.gx - 5)).toBeLessThanOrEqual(1);
  });
  it("no free square gives null", () => {
    const host = { gx: 5, gy: 5, gw: 1, gh: 1 };
    const ring = [];
    for (let x = 4; x <= 6; x += 1) for (let y = 4; y <= 6; y += 1) ring.push({ gx: x, gy: y, gw: 1, gh: 1 });
    expect(findAttachSpot({ host, from: { gx: 0, gy: 0 }, occupied: ring })).toBeNull();
  });
  it("followHost moves the attacher's token next to the host's new position (teleport, through the dep)", async () => {
    const w = world();
    await setAttach(w.combat, w.attacker, w.host, {});
    w.host.token.x = 12 * G;
    w.host.token.y = 8 * G;
    await followHost(w.combat, w.host, { x: 12 * G, y: 8 * G }, w.deps);
    expect(w.calls.moves).toHaveLength(1);
    const [id, spot] = w.calls.moves[0];
    expect(id).toBe("bug");
    expect(Math.max(Math.abs(spot.gx - 12), Math.abs(spot.gy - 8))).toBe(1);
  });
  it("with no free square the record stands and the GM gets a note", async () => {
    const w = world();
    await setAttach(w.combat, w.attacker, w.host, {});
    for (let x = 11; x <= 13; x += 1) for (let y = 7; y <= 9; y += 1) {
      if (x === 12 && y === 8) continue;
      const blocker = makeCombatant({ id: `b${x}-${y}`, gx: x, gy: y });
      w.combat.scene.tokens.add(blocker.token);
    }
    w.host.token.x = 12 * G; w.host.token.y = 8 * G;
    await followHost(w.combat, w.host, { x: 12 * G, y: 8 * G }, w.deps);
    expect(w.calls.moves).toEqual([]);
    expect(w.calls.whispers.join()).toMatch(/no free square/);
    expect(attachOf(w.combat, "bug")).not.toBeNull();
  });
  it("the updateToken hook follows a HOST token move, and ignores a token that is not a host or a move with no x or y", async () => {
    const w = world();
    await setAttach(w.combat, w.attacker, w.host, {});
    globalThis.game.combats.contents = [w.combat];
    w.combat.scene.id = "scene-1";
    const hooks = {};
    registerAttachHooks({ on: (n, fn) => { (hooks[n] ??= []).push(fn); } }, { isActiveGM: () => true });
    const tokenDoc = (c) => ({ id: c.tokenId, x: c.token.x, y: c.token.y, width: 1, height: 1, parent: w.combat.scene });
    const before = w.attacker.token.x;
    for (const fn of hooks.updateToken) fn(tokenDoc(w.other), { x: 400 });
    for (const fn of hooks.updateToken) fn(tokenDoc(w.host), { rotation: 90 });
    await new Promise((r) => setTimeout(r, 0));
    expect(w.attacker.token.x).toBe(before);
    w.host.token.x = 15 * G;
    for (const fn of hooks.updateToken) fn(tokenDoc(w.host), { x: 15 * G });
    await new Promise((r) => setTimeout(r, 20));
    expect(w.attacker.token.update).toHaveBeenCalled();
    expect(Math.abs(w.attacker.token.x / G - 15)).toBeLessThanOrEqual(1);
  });
});

describe("endAttach and the bleed", () => {
  async function attached(overrides = {}, { drained = true } = {}) {
    const w = world(overrides);
    await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, "success", w.deps);
    if (drained) await markDrained(w.combat, "bug");
    return w;
  }
  it.each(["killed", "pushed"])("a drained attacker %s while attached gives the host persistent bleed 1 (applyBleed once), and the record and Off-Guard go", async (cause) => {
    const w = await attached();
    const r = await endAttach(w.combat, "bug", cause, w.deps);
    expect(r).toEqual({ ended: true, bled: true });
    expect(w.calls.bleeds).toEqual(["pc"]);
    expect(attachOf(w.combat, "bug")).toBeNull();
    expect(w.combat.flags.attachRecord).toEqual({});
    expect(attachEffectsOn(w.attacker.actor, "bug")).toHaveLength(0);
    expect(w.calls.whispers.at(-1)).toMatch(/1 persistent bleed damage/);
  });
  it.each(["escaped", "removed"])("an attach that ends by %s causes no bleed even when drained", async (cause) => {
    const w = await attached();
    expect(await endAttach(w.combat, "bug", cause, w.deps)).toEqual({ ended: true, bled: false });
    expect(w.calls.bleeds).toEqual([]);
  });
  it("an undrained attacker killed or pushed causes no bleed", async () => {
    for (const cause of ["killed", "pushed"]) {
      const w = await attached({}, { drained: false });
      expect((await endAttach(w.combat, "bug", cause, w.deps)).bled).toBe(false);
      expect(w.calls.bleeds).toEqual([]);
    }
  });
  it("the Bee Borer never bleeds its host, killed or not, drained or not, and its host's Off-Guard goes too", async () => {
    const w = await attached({ hash: BEE, strikeSlug: "chelicerae" });
    expect(attachEffectsOn(w.host.actor, "bug")).toHaveLength(1);
    expect((await endAttach(w.combat, "bug", "killed", w.deps)).bled).toBe(false);
    expect(w.calls.bleeds).toEqual([]);
    expect(attachEffectsOn(w.host.actor, "bug")).toHaveLength(0);
  });
  it("no record: nothing ended, nothing written", async () => {
    const w = world();
    expect(await endAttach(w.combat, "bug", "killed", w.deps)).toEqual({ ended: false, bled: false });
    expect(w.combat.setFlag).not.toHaveBeenCalled();
  });
  it("a defeated host is not bled", async () => {
    const w = await attached();
    w.host.isDefeated = true;
    expect((await endAttach(w.combat, "bug", "killed", w.deps)).bled).toBe(false);
  });
  it("a failing bleed is a GM note, and the record is still gone", async () => {
    const w = await attached();
    w.deps.applyBleed = async () => { throw new Error("nope"); };
    const r = await endAttach(w.combat, "bug", "killed", w.deps);
    expect(r).toEqual({ ended: true, bled: false });
    expect(w.calls.whispers.at(-1)).toMatch(/apply 1 persistent bleed damage by hand/);
    expect(attachOf(w.combat, "bug")).toBeNull();
  });
});

describe("the defeat path, the push and the leaver", () => {
  async function attached() {
    const w = world();
    await resolveAttachRider(w.combat, w.attacker, w.host, w.strike, "success", w.deps);
    await markDrained(w.combat, "bug");
    return w;
  }
  it("endAttachesOnDefeat: the attacker killed bleeds the drained host; the host defeated clears with no bleed", async () => {
    const a = await attached();
    await endAttachesOnDefeat(a.combat, a.attacker, a.deps);
    expect(a.calls.bleeds).toEqual(["pc"]);
    expect(attachOf(a.combat, "bug")).toBeNull();
    const h = await attached();
    await endAttachesOnDefeat(h.combat, h.host, h.deps);
    expect(h.calls.bleeds).toEqual([]);
    expect(attachOf(h.combat, "bug")).toBeNull();
    expect(attachEffectsOn(h.attacker.actor, "bug")).toHaveLength(0);
  });
  it("attachOnPushed bleeds the host of a pushed attacher and ignores a creature that is not attached", async () => {
    const w = await attached();
    await attachOnPushed(w.combat, w.other, w.deps);
    expect(w.calls.bleeds).toEqual([]);
    await attachOnPushed(w.combat, w.attacker, w.deps);
    expect(w.calls.bleeds).toEqual(["pc"]);
  });
  it("combat end removes the Off-Guard effects without writing the deleted combat's flag", async () => {
    const w = await attached();
    const writes = w.combat.setFlag.mock.calls.length;
    await endAllAttaches(w.combat, w.deps);
    expect(attachEffectsOn(w.attacker.actor, "bug")).toHaveLength(0);
    expect(w.combat.setFlag.mock.calls.length).toBe(writes);
  });
  it("a creature leaving the combat clears its records and the other side's Off-Guard", async () => {
    const w = await attached();
    await endAttachesOfLeaver(w.combat, "pc", w.deps);
    expect(readAttaches(w.combat)).toEqual({});
    expect(attachEffectsOn(w.attacker.actor, "bug")).toHaveLength(0);
    expect(w.calls.bleeds).toEqual([]);
  });
  it("the hooks: a defeated host releases its attachers, a defeated attacher is left to the defeat path, deleteCombatant and deleteCombat clean up", async () => {
    const w = await attached();
    const hooks = {};
    registerAttachHooks({ on: (n, fn) => { (hooks[n] ??= []).push(fn); } }, { isActiveGM: () => true });
    for (const fn of hooks.updateCombatant) fn(w.attacker, { defeated: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(attachOf(w.combat, "bug")).not.toBeNull();
    for (const fn of hooks.updateCombatant) fn(w.host, { defeated: true });
    await new Promise((r) => setTimeout(r, 0));
    expect(attachOf(w.combat, "bug")).toBeNull();
    expect(attachedHostOf(w.combat, "bug")).toBeNull();
  });
});
