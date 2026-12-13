import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  FATED_DUEL, FATED_DUEL_SLUG, FATED_DUEL_HASH, DUEL_RANGE_FEET, WEEK_SECONDS, DOOM_INTERVAL_SECONDS, ATTRIBUTION_WINDOW_MS,
  FATED_DUEL_ACCEPT_DEF, isFatedDuel, weeklyAvailable, makeDuel, duelOf, otherOf, damageAllowed, moveAllowed, doomedLevel,
  fatedDuelOption, moveBreaksDuel, attributeDamage,
} from "../scripts/fated-duel.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { checkPf2eDataDir, requirePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";

// #2175 Task 1: the pure rules. The pin is checked against the real pf2e 8.7.2 feat (a missing data directory skips, a wrong version fails).
// Rule text (feats/archetype/prophesied-monarch/fated-duel.json): "Spend a Mythic Point, and choose one opponent within 30 feet ... Neither you nor your
// opponent can move more than 30 feet from each other; you both can't be harmed by any creature other than each other; and you both can't harm any
// creature other than each other ... if neither you nor your opponent has defeated the other by the time 1 minute has passed, you both become Doomed 1.
// Your doomed conditions increase by 1 for each additional minute that passes until one or both of you die." Frequency once per week (P1W).
const data = checkPf2eDataDir();
const PACK = data.ok ? `${data.packsDir}/feats/archetype/prophesied-monarch/fated-duel.json` : null;

describe("the pinned feat", () => {
  it.skipIf(data.missing)("recomputes the pinned description hash from the real pf2e 8.7.2 pack feat", () => {
    requirePf2eDataDir();
    const feat = JSON.parse(readFileSync(PACK, "utf8"));
    expect(feat.name).toBe("Fated Duel");
    expect(feat.system.actions.value).toBe(1);
    expect(feat.system.frequency).toEqual({ max: 1, per: "P1W" });
    expect(feat.system.traits.value).toContain("mythic");
    expect(descriptionHash(feat.system.description.value)).toBe(FATED_DUEL_HASH);
    expect(isFatedDuel({ name: "Fated Duel", system: { description: { value: feat.system.description.value } } })).toBe(true);
    expect(isFatedDuel({ name: "Fated Duel", system: { description: { value: feat.system.description.value.replace("1 minute", "2 minutes") } } })).toBe(false);
  });
  it("names the pin and rejects another name, no item and no text", () => {
    expect(FATED_DUEL).toMatchObject({ name: "Fated Duel", slug: FATED_DUEL_SLUG, descriptionHash: "14f255d7cc12af" });
    expect(isFatedDuel(null)).toBe(false);
    expect(isFatedDuel({ name: "Other", system: { description: { value: "" } } })).toBe(false);
    expect(isFatedDuel({ name: "Fated Duel", system: {} })).toBe(false);
  });
  it("carries the numbers the rule text gives", () => {
    expect(DUEL_RANGE_FEET).toBe(30);
    expect(DOOM_INTERVAL_SECONDS).toBe(60);
    expect(WEEK_SECONDS).toBe(7 * 24 * 60 * 60);
    expect(ATTRIBUTION_WINDOW_MS).toBe(10_000); // OWNER APPROVAL NEEDED: not a rule number
  });
});

describe("weeklyAvailable", () => {
  const actor = (last) => ({ getFlag: (m, k) => (m === "pf2e-dungeon-crawl" && k === "fatedDuelLast" ? last : undefined) });
  it("is true with no record, false 1 s short of a week, true at a week", () => {
    expect(weeklyAvailable(actor(undefined), 5000)).toBe(true);
    expect(weeklyAvailable(actor(1000), 1000 + WEEK_SECONDS - 1)).toBe(false);
    expect(weeklyAvailable(actor(1000), 1000 + WEEK_SECONDS)).toBe(true);
  });
  it("treats a record from the future (a rewound clock) and an unreadable record as spent / absent respectively", () => {
    expect(weeklyAvailable(actor(9000), 1000)).toBe(false);
    expect(weeklyAvailable(actor("x"), 1000)).toBe(true);
    expect(weeklyAvailable({}, 1000)).toBe(true);
  });
});

describe("the duel record", () => {
  const a = { id: "ca", actorId: "aa" };
  const b = { id: "cb", actorId: "ab" };
  it("makeDuel names both combatants and actors, the start in world time and Doomed 0", () => {
    const d = makeDuel({ a, b, now: 1234, id: "d1" });
    expect(d).toEqual({ id: "d1", aId: "ca", bId: "cb", aActorId: "aa", bActorId: "ab", startWorldTime: 1234, doomed: 0 });
  });
  it("duelOf and otherOf work over an Array by combatant id or actor id", () => {
    const d = makeDuel({ a, b, now: 0, id: "d1" });
    expect(duelOf([d], "ca")).toBe(d);
    expect(duelOf([d], "ab")).toBe(d);
    expect(duelOf([d], "zz")).toBeNull();
    expect(duelOf(null, "ca")).toBeNull();
    expect(otherOf(d, "ca")).toBe("cb");
    expect(otherOf(d, "aa")).toBe("cb");
    expect(otherOf(d, "ab")).toBe("ca");
    expect(otherOf(d, "zz")).toBeNull();
  });
});

describe("damageAllowed", () => {
  const d = makeDuel({ a: { id: "ca", actorId: "aa" }, b: { id: "cb", actorId: "ab" }, now: 0, id: "d1" });
  const other = makeDuel({ a: { id: "cx", actorId: "ax" }, b: { id: "cy", actorId: "ay" }, now: 0, id: "d2" });
  it("allows one duelist hurting the other, by combatant or actor id", () => {
    expect(damageAllowed({ duels: [d], victimId: "cb", sourceId: "ca" })).toBe(true);
    expect(damageAllowed({ duels: [d], victimId: "aa", sourceId: "ab" })).toBe(true);
  });
  it("blocks a third party hurting a duelist and a duelist hurting a third party", () => {
    expect(damageAllowed({ duels: [d], victimId: "ca", sourceId: "t1" })).toBe(false);
    expect(damageAllowed({ duels: [d], victimId: "t1", sourceId: "ca" })).toBe(false);
  });
  it("blocks a duelist of a different duel", () => {
    expect(damageAllowed({ duels: [d, other], victimId: "ca", sourceId: "cx" })).toBe(false);
  });
  it("allows two non-duelists, no duels, and damage with no attributable source", () => {
    expect(damageAllowed({ duels: [d], victimId: "t1", sourceId: "t2" })).toBe(true);
    expect(damageAllowed({ duels: [], victimId: "ca", sourceId: "t2" })).toBe(true);
    expect(damageAllowed({ duels: [d], victimId: "ca", sourceId: null })).toBe(true);
  });
  it("leaves a duelist's damage to itself alone (not harm by another creature)", () => {
    expect(damageAllowed({ duels: [d], victimId: "ca", sourceId: "ca" })).toBe(true);
  });
});

describe("moveAllowed / moveBreaksDuel", () => {
  it("allows up to 30 ft and refuses beyond it", () => {
    expect(moveAllowed({ distanceFeetAfter: 30 })).toBe(true);
    expect(moveAllowed({ distanceFeetAfter: 31 })).toBe(false);
    expect(moveBreaksDuel({ distanceFeetAfter: 35 })).toBe(true);
    expect(moveBreaksDuel({ distanceFeetAfter: 25 })).toBe(false);
  });
  it("fails closed on an unreadable distance", () => {
    expect(moveAllowed({ distanceFeetAfter: NaN })).toBe(false);
    expect(moveAllowed({})).toBe(false);
  });
});

describe("doomedLevel", () => {
  it("is 0 below a minute, 1 at a minute, 1 until two, then 1 more per further minute", () => {
    expect(doomedLevel(0)).toBe(0);
    expect(doomedLevel(59)).toBe(0);
    expect(doomedLevel(60)).toBe(1);
    expect(doomedLevel(119)).toBe(1);
    expect(doomedLevel(120)).toBe(2);
    expect(doomedLevel(300)).toBe(5);
    expect(doomedLevel(-5)).toBe(0);
    expect(doomedLevel(NaN)).toBe(0);
  });
});

describe("attributeDamage", () => {
  const now = 1_000_000;
  const msg = (actor, ts, target = "Actor.v1", token = "Scene.s.Token.tv") => ({ timestamp: ts, speaker: { actor, token: `tok-${actor}` }, flags: { pf2e: { context: { type: "damage-roll", target: { actor: target, token } } } } });
  const victim = { actorId: "v1", tokenIds: ["tv"] };
  it("prefers the noted source's combatant", () => {
    expect(attributeDamage({ noted: { attackerCombatantId: "ca" }, messages: [msg("zz", now)], victim, now })).toEqual({ kind: "combatant", id: "ca" });
  });
  it("else uses the speaker of the newest damage roll that targets the victim within the window", () => {
    expect(attributeDamage({ noted: null, messages: [msg("old", now - 5000), msg("newer", now - 1000)], victim, now })).toEqual({ kind: "actor", id: "newer" });
  });
  it("ignores a stale message, one aimed at another creature and a non-damage roll", () => {
    expect(attributeDamage({ noted: null, messages: [msg("a", now - ATTRIBUTION_WINDOW_MS - 1)], victim, now })).toBeNull();
    expect(attributeDamage({ noted: null, messages: [msg("a", now - 10, "Actor.other", "Scene.s.Token.tother")], victim, now })).toBeNull();
    const roll = msg("a", now - 10);
    roll.flags.pf2e.context.type = "attack-roll";
    expect(attributeDamage({ noted: null, messages: [roll], victim, now })).toBeNull();
  });
  it("has no source with nothing noted and no messages", () => {
    expect(attributeDamage({ noted: null, messages: [], victim, now })).toBeNull();
  });
});

describe("the accept decision row", () => {
  it("is a free decision row whose policy never auto-accepts", () => {
    expect(FATED_DUEL_ACCEPT_DEF).toMatchObject({ id: "fated-duel-accept", kind: "fatedDuelAccept", free: true, decision: true });
    expect(FATED_DUEL_ACCEPT_DEF.policy()).toBe(false);
    expect(Object.isFrozen(FATED_DUEL_ACCEPT_DEF)).toBe(true);
  });
  it("names the opponent as the reactor and carries a summary", () => {
    const opt = fatedDuelOption({ duelist: { id: "ca", name: "Queen" }, opponent: { id: "cb", name: "Orc" } });
    expect(opt.reactor).toMatchObject({ id: "cb" });
    expect(opt.def).toBe(FATED_DUEL_ACCEPT_DEF);
    expect(opt.ctx.summary).toContain("Queen");
    expect(opt.ctx.summary).toContain("30 feet");
  });
});
