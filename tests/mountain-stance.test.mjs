import { readFileSync } from "node:fs";
import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isMountainStance, isUnarmoredForStance, touchingGround, mountainStanceRequirement, companionEffectSource, syncCompanionEffect,
  handleMountainStanceEffectChange, mountainStanceNote, MOUNTAIN_STANCE_EFFECT_SLUG, COMPANION_SLUG,
} from "../scripts/mountain-stance.mjs";

// #2587: the parts of Mountain Stance the system's own effect lacks (pf2e 8.7.2): "unarmored and touching the ground" and the +2
// against Reposition and other forced movement. Fixture: the real feat and effect from the pack.
const MODULE = "pf2e-dungeon-crawl";
const REAL = JSON.parse(readFileSync(new URL("./fixtures/mountain-stance-real.json", import.meta.url), "utf8"));
const feat = (over = {}) => ({ slug: "mountain-stance", name: "Mountain Stance", system: structuredClone(REAL.feat.system), ...over });
// Live shape: actor.wornArmor is the prepared equipped armor or null; armor items carry system.category and system.equipped.
const armor = (category, slug = "x") => ({ type: "armor", slug, system: { category, equipped: { carryType: "worn", inSlot: true } } });
const actorOf = ({ worn = null, items, noArmorData = false } = {}) => (noArmorData ? { itemTypes: {} } : { wornArmor: worn, itemTypes: { armor: items ?? (worn ? [worn] : []) } });
const token = (over = {}) => ({ elevation: 0, movementAction: "walk", ...over });

describe("isMountainStance", () => {
  it("is true for the real text and false for a one-word change or another feat", () => {
    expect(isMountainStance(feat())).toBe(true);
    const drifted = feat();
    drifted.system.description.value = drifted.system.description.value.replace("avalanche", "landslide");
    expect(isMountainStance(drifted)).toBe(false);
    expect(isMountainStance(feat({ slug: "crane-stance" }))).toBe(false);
    expect(isMountainStance(null)).toBe(false);
  });
});

describe("isUnarmoredForStance", () => {
  it("no armor, unarmored-category armor (explorer's clothing, bracers) and the three exceptions are unarmored", () => {
    expect(isUnarmoredForStance(actorOf())).toBe(true);
    expect(isUnarmoredForStance(actorOf({ worn: armor("unarmored", "explorers-clothing") }))).toBe(true);
    expect(isUnarmoredForStance(actorOf({ worn: armor("light", "explorers-clothing") }))).toBe(true);
    expect(isUnarmoredForStance(actorOf({ worn: armor("light", "bracers-of-armor") }))).toBe(true);
    expect(isUnarmoredForStance(actorOf({ worn: armor("light", "bands-of-force") }))).toBe(true);
  });
  it("light, medium and heavy armor is armored", () => {
    for (const c of ["light", "medium", "heavy"]) expect(isUnarmoredForStance(actorOf({ worn: armor(c, "chain-shirt") }))).toBe(false);
  });
  it("falls back to the item list when wornArmor is absent (pack shape); unreadable is null", () => {
    expect(isUnarmoredForStance({ itemTypes: { armor: [armor("medium", "breastplate")] } })).toBe(false);
    expect(isUnarmoredForStance({ itemTypes: { armor: [{ ...armor("medium", "breastplate"), system: { category: "medium", equipped: { carryType: "dropped" } } }] } })).toBe(true);
    expect(isUnarmoredForStance(actorOf({ noArmorData: true }))).toBe(null);
    expect(isUnarmoredForStance(null)).toBe(null);
  });
});

describe("touchingGround", () => {
  it("true at elevation 0 walking, false flying, swimming or elevated, null when elevation is unreadable", () => {
    expect(touchingGround(token())).toBe(true);
    expect(touchingGround(token({ movementAction: undefined }))).toBe(true);
    expect(touchingGround(token({ movementAction: "travel" }))).toBe(true); // the live default (read on the live world)
    expect(touchingGround(token({ movementAction: "fly" }))).toBe(false);
    expect(touchingGround(token({ movementAction: "swim" }))).toBe(false);
    expect(touchingGround(token({ elevation: 10 }))).toBe(false);
    expect(touchingGround(token({ elevation: undefined }))).toBe(null);
    expect(touchingGround(null)).toBe(null);
  });
});

describe("mountainStanceRequirement", () => {
  it("ok true when both hold, false when either fails, null when a value cannot be read", () => {
    expect(mountainStanceRequirement(actorOf(), token())).toEqual({ ok: true, unarmored: true, grounded: true });
    expect(mountainStanceRequirement(actorOf({ worn: armor("heavy") }), token()).ok).toBe(false);
    expect(mountainStanceRequirement(actorOf(), token({ movementAction: "fly" })).ok).toBe(false);
    expect(mountainStanceRequirement(actorOf({ worn: armor("heavy") }), token({ elevation: undefined })).ok).toBe(false); // a known failure wins
    expect(mountainStanceRequirement(actorOf(), token({ elevation: undefined })).ok).toBe(null);
    expect(mountainStanceRequirement(actorOf({ noArmorData: true }), token()).ok).toBe(null);
  });
  it("mountainStanceNote words each case and is empty when ok", () => {
    expect(mountainStanceNote({ ok: true })).toBe("");
    expect(mountainStanceNote({ ok: false, unarmored: false, grounded: true })).toContain("armor");
    expect(mountainStanceNote({ ok: false, unarmored: true, grounded: false })).toContain("ground");
    expect(mountainStanceNote({ ok: null })).toContain("could not be read");
  });
});

describe("companionEffectSource", () => {
  const stance = { id: "s1", slug: MOUNTAIN_STANCE_EFFECT_SLUG };
  it("adds the +2 circumstance bonus against Reposition (Fortitude) and forced movement (all three saves), flagged with the stance id", () => {
    const src = companionEffectSource(stance);
    expect(src).toMatchObject({ type: "effect", name: "Effect: Mountain Stance (Reposition and forced movement)" });
    expect(src.system.slug).toBe(COMPANION_SLUG);
    expect(src.system.duration).toMatchObject({ unit: "unlimited" });
    expect(src.flags[MODULE].mountainStanceCompanion).toEqual({ stanceEffectId: "s1" });
    const rows = src.system.rules;
    expect(rows.every((r) => r.key === "FlatModifier" && r.type === "circumstance" && r.value === 2)).toBe(true);
    expect(rows.filter((r) => r.predicate.includes("action:reposition")).map((r) => r.selector)).toEqual(["fortitude"]);
    expect(rows.filter((r) => r.predicate.includes("forced-movement")).map((r) => r.selector).sort()).toEqual(["fortitude", "reflex", "will"]);
  });
  it("never repeats what the system effect already gives (Shove, Trip)", () => {
    const src = companionEffectSource(stance);
    expect(JSON.stringify(src.system.rules)).not.toMatch(/action:shove|action:trip/);
  });
});

describe("syncCompanionEffect", () => {
  const stanceEffect = { id: "s1", type: "effect", slug: MOUNTAIN_STANCE_EFFECT_SLUG, system: { slug: MOUNTAIN_STANCE_EFFECT_SLUG } };
  const companion = { id: "c1", type: "effect", slug: COMPANION_SLUG, system: { slug: COMPANION_SLUG }, delete: vi.fn(async () => {}) };
  const actorWith = (effects) => ({ id: "a", itemTypes: { effect: effects }, createEmbeddedDocuments: vi.fn(async () => []), deleteEmbeddedDocuments: vi.fn(async () => []) });
  it("adds the companion once when the stance is on, never doubles it", async () => {
    const a = actorWith([stanceEffect]);
    expect(await syncCompanionEffect(a)).toBe("added");
    expect(a.createEmbeddedDocuments).toHaveBeenCalledTimes(1);
    const b = actorWith([stanceEffect, companion]);
    expect(await syncCompanionEffect(b)).toBe("none");
    expect(b.createEmbeddedDocuments).not.toHaveBeenCalled();
  });
  it("removes it when the stance is gone and leaves an unrelated actor alone", async () => {
    const a = actorWith([companion]);
    expect(await syncCompanionEffect(a)).toBe("removed");
    expect(a.deleteEmbeddedDocuments).toHaveBeenCalledWith("Item", ["c1"]);
    const other = actorWith([]);
    expect(await syncCompanionEffect(other)).toBe("none");
    expect(other.deleteEmbeddedDocuments).not.toHaveBeenCalled();
    expect(await syncCompanionEffect(null)).toBe("none");
  });
  it("never throws into a hook", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const a = actorWith([stanceEffect]);
    a.createEmbeddedDocuments.mockRejectedValueOnce(new Error("nope"));
    expect(await syncCompanionEffect(a)).toBe("failed");
  });
});

describe("handleMountainStanceEffectChange (createItem / deleteItem hook body)", () => {
  beforeEach(() => { globalThis.game = { users: { activeGM: { isSelf: true } } }; });
  const eff = (slug, parent) => ({ type: "effect", slug, system: { slug }, parent });
  it("syncs on the stance effect only, on the active GM client only, and not for a deleted actor", async () => {
    const sync = vi.fn(async () => "none");
    const actor = { id: "a" };
    await handleMountainStanceEffectChange(eff(MOUNTAIN_STANCE_EFFECT_SLUG, actor), { sync });
    expect(sync).toHaveBeenCalledWith(actor);
    sync.mockClear();
    await handleMountainStanceEffectChange(eff("effect-rage", actor), { sync });
    await handleMountainStanceEffectChange(eff(MOUNTAIN_STANCE_EFFECT_SLUG, { id: "a", _deleting: true }), { sync });
    globalThis.game.users.activeGM.isSelf = false;
    await handleMountainStanceEffectChange(eff(MOUNTAIN_STANCE_EFFECT_SLUG, actor), { sync });
    expect(sync).not.toHaveBeenCalled();
  });
});

describe("module wiring", () => {
  it("module.mjs registers the stance-effect hooks and the card note", () => {
    const src = readFileSync(new URL("../scripts/module.mjs", import.meta.url), "utf8");
    expect(src).toContain('from "./mountain-stance.mjs"');
    expect(src).toMatch(/Hooks\.on\("createItem",\s*\(item\)\s*=>\s*handleMountainStanceEffectChange\(item\)\)/);
    expect(src).toMatch(/Hooks\.on\("deleteItem",\s*\(item\)\s*=>\s*handleMountainStanceEffectChange\(item\)\)/);
    expect(src).toContain("handleMountainStanceCard(message");
  });
});
