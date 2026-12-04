import { describe, it, expect, beforeEach, vi } from "vitest";
import { findMagicalDarknessAt } from "../scripts/magical-darkness.mjs";
import { spellAreaRegion, installCaster, GRID } from "./helpers/reaction-wiring-stubs.mjs";

// #1422: recognizing a darkness-trait spell area (a Region carrying
// flags.pf2e.origin) at a point. Fixture shapes are copied from the live
// capture in docs/superpowers/notes/2026-12-02-darkness-area-origin-flags.md.
// #1424 extends findMagicalDarknessAt, so its `{ name, rank, dc, remove } | null`
// contract is pinned here.

const scene = (...regions) => ({ grid: { size: GRID, distance: 5 }, regions });
const inside = { x: 250, y: 250, elevation: 0 };

describe("findMagicalDarknessAt", () => {
  beforeEach(() => installCaster({ dc: 30 }));

  it("returns exactly { name, rank, dc, remove } for a darkness-trait area containing the point", async () => {
    const region = spellAreaRegion({ castRank: 2 });
    const found = findMagicalDarknessAt(scene(region), inside);
    expect(Object.keys(found).sort()).toEqual(["dc", "name", "rank", "remove"]);
    expect(found.name).toBe("Darkness");
    expect(found.rank).toBe(2);
    expect(found.dc).toBe(30);
    expect(typeof found.remove).toBe("function");
    await found.remove();
    expect(region.deleted).toBe(true);
  });

  it("is null when the point is outside the area, the scene has no regions, or the scene is missing", () => {
    expect(findMagicalDarknessAt(scene(spellAreaRegion({ x0: 10, y0: 10 })), inside)).toBeNull();
    expect(findMagicalDarknessAt(scene(), inside)).toBeNull();
    expect(findMagicalDarknessAt(null, inside)).toBeNull();
    expect(findMagicalDarknessAt({}, inside)).toBeNull();
  });

  it("ignores a non-darkness spell area, a GM-placed Region without origin flags, and a non-spell origin", () => {
    const fireball = spellAreaRegion({ name: "Fireball", slug: "fireball", traits: ["fire"], castRank: 3 });
    const gmRegion = { id: "gm", name: "Dark room", behaviors: [], flags: {}, testPoint: () => true };
    const hazard = spellAreaRegion({ type: "hazard" });
    expect(findMagicalDarknessAt(scene(fireball), inside)).toBeNull();
    expect(findMagicalDarknessAt(scene(gmRegion), inside)).toBeNull();
    expect(findMagicalDarknessAt(scene(hazard), inside)).toBeNull();
  });

  it("recognizes the darkness trait, not the spell's name (Deeper Darkness and similar)", () => {
    const deeper = spellAreaRegion({ name: "Deeper Darkness", slug: "deeper-darkness", castRank: 4 });
    expect(findMagicalDarknessAt(scene(deeper), inside)).toMatchObject({ name: "Deeper Darkness", rank: 4 });
    const renamed = spellAreaRegion({ name: "Gloom", slug: "gloom" });
    expect(findMagicalDarknessAt(scene(renamed), inside)).toMatchObject({ name: "Gloom" });
  });

  it("rank is the cast rank (a heightened cast keeps its heightened rank)", () => {
    expect(findMagicalDarknessAt(scene(spellAreaRegion({ castRank: 5 })), inside).rank).toBe(5);
  });

  it("falls back to the rank roll option, then the spell item's level (a spell's rank IS its level)", () => {
    const viaOptions = spellAreaRegion({ castRank: null, rollOptions: ["origin:item:darkness", "origin:item:rank:3"] });
    expect(findMagicalDarknessAt(scene(viaOptions), inside).rank).toBe(3);
    installCaster({ dc: 30, level: 2 });
    const viaItem = spellAreaRegion({ castRank: null, rollOptions: ["origin:item:darkness"] });
    expect(findMagicalDarknessAt(scene(viaItem), inside).rank).toBe(2);
  });

  it("dc is the caster's spellcasting-entry DC for that spell", () => {
    installCaster({ dc: 37 });
    expect(findMagicalDarknessAt(scene(spellAreaRegion()), inside).dc).toBe(37);
  });

  it("dc is null (area still recognized) when the caster or its entry cannot be resolved", () => {
    installCaster({ actor: false });
    expect(findMagicalDarknessAt(scene(spellAreaRegion()), inside)).toMatchObject({ rank: 2, dc: null });
    installCaster({ entry: false });
    expect(findMagicalDarknessAt(scene(spellAreaRegion()), inside)).toMatchObject({ rank: 2, dc: null });
    installCaster({ dc: Number.NaN });
    expect(findMagicalDarknessAt(scene(spellAreaRegion()), inside).dc).toBeNull();
    delete globalThis.fromUuidSync;
    expect(findMagicalDarknessAt(scene(spellAreaRegion()), inside)).toMatchObject({ rank: 2, dc: null });
  });

  it("dc is null when no rank can be resolved at all", () => {
    installCaster({ actor: false });
    const region = spellAreaRegion({ castRank: null, rollOptions: ["origin:item:darkness"] });
    expect(findMagicalDarknessAt(scene(region), inside)).toMatchObject({ dc: null });
  });

  it("passes the point (with elevation) to the Region and ignores a Region that throws", () => {
    const seen = [];
    const spy = spellAreaRegion();
    const real = spy.testPoint;
    spy.testPoint = (p) => {
      seen.push(p);
      return real(p);
    };
    const broken = spellAreaRegion({ id: "bad" });
    broken.testPoint = () => {
      throw new Error("no canvas");
    };
    expect(findMagicalDarknessAt(scene(broken, spy), { x: 250, y: 250, elevation: 15 })).not.toBeNull();
    expect(seen[0]).toEqual({ x: 250, y: 250, elevation: 15 });
  });

  it("with several overlapping areas, prefers the first whose DC resolves", () => {
    const first = spellAreaRegion({ id: "a", name: "A", actor: "Actor.gone", uuid: "Actor.gone.Item.x" });
    const second = spellAreaRegion({ id: "b", name: "B" });
    installCaster({ dc: 28 });
    expect(findMagicalDarknessAt(scene(first, second), inside)).toMatchObject({ name: "B", dc: 28 });
  });

  it("remove deletes the area; a failing delete rejects so the executor can report it", async () => {
    const failing = spellAreaRegion({ deleteImpl: async () => { throw new Error("denied"); } });
    const found = findMagicalDarknessAt(scene(failing), inside);
    await expect(found.remove()).rejects.toThrow("denied");
  });

  it("never throws on a malformed Region", () => {
    const spy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const bad = { id: "x", flags: { pf2e: { origin: { traits: "darkness" } } }, testPoint: () => true };
    expect(findMagicalDarknessAt(scene(bad), inside)).toBeNull();
    spy.mockRestore();
  });
});

// #1424: findMagicalDarknessAt also recognizes a native ambient light that the
// GM flagged Magical with negative luminosity (no spell DC: dc is null, so
// Overwhelming Light is not offered; remove deletes the light document).
describe("findMagicalDarknessAt: GM-placed magical darkness lights (#1424)", () => {
  const FLAGS = "pf2e-dungeon-crawl";
  const lightDoc = ({ x = 250, y = 250, luminosity = -1, negative = false, magical = true, rank = 3, bright = 20, dim = 20, hidden = false } = {}) => ({
    id: "gmDark",
    x,
    y,
    hidden,
    config: { bright, dim, luminosity, negative },
    flags: magical === undefined ? {} : { [FLAGS]: { magical, rank } },
    deleted: false,
    async delete() {
      this.deleted = true;
    },
  });
  const withLights = (lights, regions = []) => ({ grid: { size: GRID, distance: 5 }, regions, lights, tokens: [], environment: { darknessLevel: 0 } });

  it("returns { name, rank, dc: null, remove } for a flagged negative-luminosity light covering the point", async () => {
    const doc = lightDoc({ rank: 3 });
    const found = findMagicalDarknessAt(withLights([doc]), inside);
    expect(Object.keys(found).sort()).toEqual(["dc", "name", "rank", "remove"]);
    expect(found).toMatchObject({ rank: 3, dc: null });
    await found.remove();
    expect(doc.deleted).toBe(true);
  });
  it("config.negative also marks darkness; an unranked light reads rank 0", () => {
    expect(findMagicalDarknessAt(withLights([lightDoc({ luminosity: 0.5, negative: true, rank: null })]), inside)).toMatchObject({ rank: 0, dc: null });
  });
  it("ignores a non-magical darkness light, a positive light, a hidden light and a point outside its radius", () => {
    expect(findMagicalDarknessAt(withLights([lightDoc({ magical: false })]), inside)).toBeNull();
    expect(findMagicalDarknessAt(withLights([lightDoc({ luminosity: 0.5 })]), inside)).toBeNull();
    expect(findMagicalDarknessAt(withLights([lightDoc({ hidden: true })]), inside)).toBeNull();
    expect(findMagicalDarknessAt(withLights([lightDoc({ x: 5000, y: 5000 })]), inside)).toBeNull();
  });
  it("a spell area still wins (with its DC) over a flagged light at the same point", () => {
    installCaster({ dc: 33 });
    const found = findMagicalDarknessAt(withLights([lightDoc()], [spellAreaRegion({ castRank: 2 })]), inside);
    expect(found).toMatchObject({ name: "Darkness", rank: 2, dc: 33 });
  });
});
