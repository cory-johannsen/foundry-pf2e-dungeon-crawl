// #1876: a misfire jams the firearm. The jam stops it being reloaded or fired until an Interact clears it; only
// Scatter Blast's explosion breaks one. The misfire rule ships pinned (the owner's verbatim text), so the three
// misfire feats are on; an injected unpinned rule turns them off.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeReloadVocabularyEntries, executeReload, strikeUsable } from "../scripts/dungeon-combat.mjs";
import { setMisfireRule, isJammed } from "../scripts/firearm-state.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon } from "./helpers/firearm-fixture.mjs";

const PISTOL_ROUNDS = "rounds-flintlock-pistol";

beforeEach(() => installGlobals());
afterEach(() => {
  setMisfireRule(null);
  vi.restoreAllMocks();
});

const jam = (weapon) => weapon.setFlag("pf2e-dungeon-crawl", "jammed", true);

describe("the jam flag stops a firearm (#1876)", () => {
  it("a jammed firearm's Strike is not usable, and clearing the jam makes it usable again", async () => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 1 });
    const strike = firearmStrike(pistol);
    expect(strikeUsable(strike)).toBe(true);
    await jam(pistol);
    expect(isJammed(pistol)).toBe(true);
    expect(strikeUsable(strike)).toBe(false);
    await pistol.setFlag("pf2e-dungeon-crawl", "jammed", false);
    expect(strikeUsable(strike)).toBe(true);
  });

  it("a jammed firearm is offered the one-action clear-jam Interact and no ordinary Reload", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const { actor } = gunslingerSetup({ weapons: [pistol], stack: [ammoItem(PISTOL_ROUNDS, 3)] });
    expect(computeReloadVocabularyEntries(actor, 3).map((e) => e.baseSlug)).toEqual(["reload"]);
    await jam(pistol);
    const entries = computeReloadVocabularyEntries(actor, 3);
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({ kind: "reload", baseSlug: "clear-jam", clearJam: true, cost: 1, weaponId: pistol.id });
    expect(computeReloadVocabularyEntries(actor, 0)).toEqual([]);
  });

  it("a jammed firearm with a round in it is still offered the clear-jam Interact", async () => {
    const pistol = liveWeapon("flintlock-pistol", { rounds: 1 });
    const { actor } = gunslingerSetup({ weapons: [pistol], stack: [ammoItem(PISTOL_ROUNDS, 3)] });
    expect(computeReloadVocabularyEntries(actor, 3)).toEqual([]);
    await jam(pistol);
    expect(computeReloadVocabularyEntries(actor, 3).map((e) => e.clearJam)).toEqual([true]);
  });

  it("executing the clear-jam Interact clears the flag; a firearm that is not jammed is a no-op", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const { combat, gunslinger, actor } = gunslingerSetup({ weapons: [pistol], stack: [ammoItem(PISTOL_ROUNDS, 3)] });
    const candidate = { type: "feat", kind: "reload", clearJam: true, weaponId: pistol.id, cost: 1 };
    expect(await executeReload(combat, gunslinger, candidate)).toEqual({ performed: false });
    await jam(pistol);
    const result = await executeReload(combat, gunslinger, candidate);
    expect(result).toMatchObject({ performed: true, attacks: 0 });
    expect(isJammed(pistol)).toBe(false);
    expect(pistol.attach).not.toHaveBeenCalled();
    expect(computeReloadVocabularyEntries(actor, 3).map((e) => e.baseSlug)).toEqual(["reload"]);
  });

  it("a jammed firearm cannot be reloaded by an ordinary Reload candidate", async () => {
    const pistol = liveWeapon("flintlock-pistol");
    const { combat, gunslinger } = gunslingerSetup({ weapons: [pistol], stack: [ammoItem(PISTOL_ROUNDS, 3)] });
    await jam(pistol);
    const result = await executeReload(combat, gunslinger, { type: "feat", kind: "reload", weaponId: pistol.id, cost: 1 });
    expect(result).toEqual({ performed: false });
    expect(pistol.attach).not.toHaveBeenCalled();
  });

  it("a broken firearm is offered neither a Reload nor a clear-jam", () => {
    const pistol = liveWeapon("flintlock-pistol", { broken: true });
    const { actor } = gunslingerSetup({ weapons: [pistol], stack: [ammoItem(PISTOL_ROUNDS, 3)] });
    expect(computeReloadVocabularyEntries(actor, 3)).toEqual([]);
  });
});
