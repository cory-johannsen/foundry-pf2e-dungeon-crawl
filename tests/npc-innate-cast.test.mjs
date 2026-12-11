import { describe, it, expect, vi, beforeEach } from "vitest";
import { findInnateSpell, castInnateSpell, innateSpellRank } from "../scripts/npc-innate-cast.mjs";

// #1047: pf2e shapes: `actor.spellcasting.contents` entries with `system.prepared.value`,
// `entry.spells.contents` spells carrying `slug`, `system.location.{heightenedLevel,uses}`.
function spell(slug, { rank = 8, uses = null } = {}) {
  return { id: `sp-${slug}`, slug, rank, system: { location: { heightenedLevel: rank, ...(uses ? { uses } : {}) }, level: { value: 2 } } };
}
function entry(id, kind, spells, { dc = 36, mod = 28, cast = vi.fn(async () => {}) } = {}) {
  return { id, system: { prepared: { value: kind } }, spells: { contents: spells }, statistic: { dc: { value: dc }, check: { mod } }, cast };
}
const actorOf = (...entries) => ({ spellcasting: { contents: entries } });
const target = { id: "t1", token: { uuid: "Scene.s.Token.t1" } };

let updates;
beforeEach(() => {
  updates = [];
  globalThis.game = {
    user: {
      flags: { pf2e: { settings: { showCheckDialogs: true, showDamageDialogs: true } } },
      update: vi.fn(async (changes) => {
        updates.push(changes);
      }),
    },
  };
});

describe("findInnateSpell", () => {
  it("finds the spell by slug in an innate entry", () => {
    const dispel = spell("dispel-magic");
    const e = entry("e1", "innate", [spell("dominate"), dispel]);
    expect(findInnateSpell(actorOf(e), "dispel-magic")).toEqual({ entry: e, spell: dispel });
  });
  it("ignores a non-innate entry and a missing spell", () => {
    expect(findInnateSpell(actorOf(entry("e1", "prepared", [spell("dispel-magic")])), "dispel-magic")).toBeNull();
    expect(findInnateSpell(actorOf(entry("e1", "innate", [spell("dominate")])), "dispel-magic")).toBeNull();
    expect(findInnateSpell({}, "dispel-magic")).toBeNull();
    expect(findInnateSpell(null, "dispel-magic")).toBeNull();
  });
});

describe("innateSpellRank", () => {
  it("prefers the heightened rank", () => {
    expect(innateSpellRank(spell("x", { rank: 6 }))).toBe(6);
    expect(innateSpellRank({ system: { level: { value: 2 }, location: {} } })).toBe(2);
  });
});

describe("castInnateSpell", () => {
  it("casts once with the target ref, dialogs suppressed then restored, and reports rank, dc and modifier", async () => {
    const dispel = spell("dispel-magic", { rank: 8 });
    const e = entry("e1", "innate", [dispel], { dc: 44, mod: 36 });
    const result = await castInnateSpell({ combatant: { actor: actorOf(e) }, spellSlug: "dispel-magic", target });
    expect(e.cast).toHaveBeenCalledTimes(1);
    expect(e.cast).toHaveBeenCalledWith(dispel, { target: { document: target.token }, createMessage: true });
    expect(result).toEqual({ cast: true, spell: dispel, rank: 8, dc: 44, attackMod: 36 });
    expect(updates[0]).toEqual({ "flags.pf2e.settings.showCheckDialogs": false, "flags.pf2e.settings.showDamageDialogs": false });
    expect(updates.at(-1)).toEqual({ "flags.pf2e.settings.showCheckDialogs": true, "flags.pf2e.settings.showDamageDialogs": true });
  });
  it("restores the dialogs and reports no cast when cast throws", async () => {
    const e = entry("e1", "innate", [spell("dispel-magic")], { cast: vi.fn(async () => { throw new Error("boom"); }) });
    const result = await castInnateSpell({ combatant: { actor: actorOf(e) }, spellSlug: "dispel-magic", target });
    expect(result.cast).toBe(false);
    expect(updates.at(-1)).toEqual({ "flags.pf2e.settings.showCheckDialogs": true, "flags.pf2e.settings.showDamageDialogs": true });
  });
  it("casts without a target ref when none is given (Translocate)", async () => {
    const e = entry("e1", "innate", [spell("translocate", { rank: 5 })]);
    const result = await castInnateSpell({ combatant: { actor: actorOf(e) }, spellSlug: "translocate" });
    expect(result.cast).toBe(true);
    expect(e.cast).toHaveBeenCalledWith(expect.anything(), { createMessage: true });
  });
  it("returns cast:false without casting when the innate use is spent", async () => {
    const e = entry("e1", "innate", [spell("dispel-magic", { uses: { value: 0, max: 1 } })]);
    const result = await castInnateSpell({ combatant: { actor: actorOf(e) }, spellSlug: "dispel-magic", target });
    expect(result).toMatchObject({ cast: false });
    expect(e.cast).not.toHaveBeenCalled();
    expect(updates).toHaveLength(0);
  });
  it("returns cast:false when the creature lacks the spell or the mode is unsupported", async () => {
    const e = entry("e1", "innate", [spell("dominate")]);
    expect(await castInnateSpell({ combatant: { actor: actorOf(e) }, spellSlug: "dispel-magic", target })).toMatchObject({ cast: false });
    const f = entry("e2", "innate", [spell("dispel-magic")]);
    expect(await castInnateSpell({ combatant: { actor: actorOf(f) }, spellSlug: "dispel-magic", target, mode: "save" })).toMatchObject({ cast: false });
    expect(f.cast).not.toHaveBeenCalled();
  });
});

// #1748: the Don Mask executor casts a spell it embedded on a temporary entry: it names that entry (the creature may
// own the same spell elsewhere) and may ask for a spell variant (Blazing Bolt's 3-action overlay).
describe("findInnateSpell with an entry id (#1748)", () => {
  it("looks only in the named entry", () => {
    const own = spell("slither");
    const temp = spell("slither");
    const e1 = entry("e1", "innate", [own]);
    const e2 = entry("e2", "innate", [temp]);
    expect(findInnateSpell(actorOf(e1, e2), "slither")).toEqual({ entry: e1, spell: own });
    expect(findInnateSpell(actorOf(e1, e2), "slither", "e2")).toEqual({ entry: e2, spell: temp });
    expect(findInnateSpell(actorOf(e1), "slither", "e2")).toBeNull();
  });
});

describe("castInnateSpell with an entry id and cast options (#1748)", () => {
  it("casts the spell of the named entry, and the default call is unchanged", async () => {
    const own = spell("slither");
    const temp = spell("slither", { rank: 5 });
    const e1 = entry("e1", "innate", [own]);
    const e2 = entry("e2", "innate", [temp]);
    const result = await castInnateSpell({ combatant: { actor: actorOf(e1, e2) }, spellSlug: "slither", entryId: "e2" });
    expect(e2.cast).toHaveBeenCalledWith(temp, { createMessage: true });
    expect(e1.cast).not.toHaveBeenCalled();
    expect(result).toMatchObject({ cast: true, spell: temp, rank: 5 });
  });
  it("casts the loaded variant when overlay ids are asked for, and returns the base spell", async () => {
    const bolt = spell("blazing-bolt", { rank: 5 });
    const variant = { ...bolt, variant: true };
    bolt.loadVariant = vi.fn(() => variant);
    const e = entry("e1", "innate", [bolt]);
    const result = await castInnateSpell({ combatant: { actor: actorOf(e) }, spellSlug: "blazing-bolt", castOptions: { overlayIds: ["ov1"] } });
    expect(bolt.loadVariant).toHaveBeenCalledWith({ overlayIds: ["ov1"], entryId: "e1" });
    expect(e.cast).toHaveBeenCalledWith(variant, { createMessage: true });
    expect(result).toMatchObject({ cast: true, spell: bolt });
  });
  it("does not cast the base spell when the variant cannot be loaded", async () => {
    const bolt = spell("blazing-bolt", { rank: 5 });
    bolt.loadVariant = vi.fn(() => null);
    const e = entry("e1", "innate", [bolt]);
    expect(await castInnateSpell({ combatant: { actor: actorOf(e) }, spellSlug: "blazing-bolt", castOptions: { overlayIds: ["ov1"] } })).toMatchObject({ cast: false });
    expect(e.cast).not.toHaveBeenCalled();
    const plain = spell("blazing-bolt");
    const f = entry("e2", "innate", [plain]);
    expect(await castInnateSpell({ combatant: { actor: actorOf(f) }, spellSlug: "blazing-bolt", castOptions: { overlayIds: ["ov1"] } })).toMatchObject({ cast: false });
    expect(f.cast).not.toHaveBeenCalled();
  });
});

