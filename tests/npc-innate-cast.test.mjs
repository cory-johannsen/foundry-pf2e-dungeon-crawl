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
