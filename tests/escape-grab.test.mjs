// #2968: the generic Escape for a creature held by a recorded grab. Fixtures carry the live shapes: the grab store is the list form
// ({ targets: [{ targetId, targetActorUuid, limb, round, escapeDc?, condition? }] }) written with Foundry's merge semantics (a removed key
// goes out as `-=<id>: null`), conditions are a Collection of items with a `slug`, traits are a Set, an npc's and a character's skills
// carry `mod` (npc: also `dc`), and the grabber's Athletics DC is read through getStatistic("athletics").dc.value as well as from the
// npc-shaped `skills.athletics.dc` (compendium/source shape has only `system.skills.athletics.base`, which the module never reads).
import { describe, it, expect, beforeEach, vi } from "vitest";
import { liveActor, liveCombatant, liveCombat, heldBy, slugsOf } from "./helpers/live-grab-combat.mjs";
import { escapeGrabCandidates, executeEscapeGrab } from "../scripts/escape-grab.mjs";
import { escapeBlockedThisRound, blockEscape } from "../scripts/escape-block.mjs";

const MODULE = "pf2e-dungeon-crawl";

/** An actor in the live shape for `type`: npc skills are keyed with `mod` and `dc`; a character's carry `mod` only. */
function dressed(actor, { type = "npc", athletics = 10, acrobatics = 4, owner = false, statistic = true } = {}) {
  actor.type = type;
  actor.hasPlayerOwner = owner;
  actor.skills = type === "npc"
    ? { athletics: { mod: athletics, dc: { value: 10 + athletics } }, acrobatics: { mod: acrobatics, dc: { value: 10 + acrobatics } } }
    : { athletics: { mod: athletics }, acrobatics: { mod: acrobatics } };
  if (statistic) actor.getStatistic = (slug) => (slug === "athletics" ? { mod: athletics, dc: { value: 10 + athletics } } : null);
  return actor;
}
const grabber = (id, opts) => { const c = liveCombatant(id, { traits: ["monster"] }); dressed(c.actor, opts); return c; };
const held = (id, { slugs = ["grabbed"], type = "npc", owner = false, athletics = 6, acrobatics = 4 } = {}) => {
  const c = liveCombatant(id, { conditions: slugs }); dressed(c.actor, { type, owner, athletics, acrobatics }); return c;
};
const entry = (targetId, extra = {}) => ({ targetId, targetActorUuid: `Actor.${targetId}`, limb: "claw", round: 1, condition: "grabbed", ...extra });
const board = (combatants, grabs) => liveCombat(combatants, grabs);
const dcs = (cands) => cands.map((c) => c.dc);

describe("escapeGrabCandidates (#2968)", () => {
  it("an npc held by one grabber gets one candidate at the grabber's Athletics DC", () => {
    const g = grabber("g", { athletics: 12 }); const v = held("v");
    const combat = board([g, v], { g: { targets: [entry("v")] } });
    const out = escapeGrabCandidates(v, { combat });
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ type: "escapeGrab", slug: "escape-grab-g", cost: 1, dc: 22, grabberId: "g", attacks: 1 });
    expect(out[0].name).toBe("Escape g");
    expect(out[0].summary).toContain("DC 22");
  });
  it("the entry's own escapeDc wins over the grabber's Athletics DC", () => {
    const g = grabber("g", { athletics: 12 }); const v = held("v");
    const combat = board([g, v], { g: { targets: [entry("v", { escapeDc: 31, impaled: true })] } });
    expect(dcs(escapeGrabCandidates(v, { combat }))).toEqual([31]);
  });
  it("a stored escapeDc of null (an expiring grab) or 0 falls back to the grabber's Athletics DC, not DC 0", () => {
    const g = grabber("g", { athletics: 12 }); const v = held("v");
    for (const escapeDc of [null, 0]) {
      const combat = board([g, v], { g: { targets: [entry("v", { escapeDc })] } });
      expect(dcs(escapeGrabCandidates(v, { combat }))).toEqual([22]);
    }
  });
  it("reads the DC from skills when the actor has no getStatistic (npc shape) and from the statistic when it has one (character shape)", () => {
    const g1 = grabber("g1", { athletics: 9, statistic: false }); const g2 = grabber("g2", { type: "character", athletics: 5 }); const v = held("v", { slugs: ["restrained"] });
    const combat = board([g1, g2, v], { g1: { targets: [entry("v", { condition: "restrained" })] }, g2: { targets: [entry("v", { condition: "restrained" })] } });
    expect(dcs(escapeGrabCandidates(v, { combat }))).toEqual([15, 19]);
  });
  it("two holders give two candidates, lowest DC first, with distinct slugs", () => {
    const hi = grabber("hi", { athletics: 20 }); const lo = grabber("lo", { athletics: 8 }); const v = held("v");
    const combat = board([hi, lo, v], { hi: { targets: [entry("v")] }, lo: { targets: [entry("v")] } });
    const out = escapeGrabCandidates(v, { combat });
    expect(out.map((c) => c.slug)).toEqual(["escape-grab-lo", "escape-grab-hi"]);
    expect(dcs(out)).toEqual([18, 30]);
  });
  it("an AI-controlled character (no player owner) is offered it, whatever its actor type", () => {
    const g = grabber("g"); const v = held("v", { type: "character", owner: false });
    const combat = board([g, v], { g: { targets: [entry("v")] } });
    expect(escapeGrabCandidates(v, { combat })).toHaveLength(1);
  });
  it("a player-owned character gets nothing (the GM adjudicates)", () => {
    const g = grabber("g"); const v = held("v", { type: "character", owner: true });
    const combat = board([g, v], { g: { targets: [entry("v")] } });
    expect(escapeGrabCandidates(v, { combat })).toEqual([]);
  });
  it("Restrained and Grabbed-with-a-record both count; Restrained alone with no record, Immobilized alone, and an unheld creature get nothing", () => {
    const g = grabber("g");
    const restrained = held("r", { slugs: ["restrained", "off-guard"] });
    const noRecord = held("n", { slugs: ["restrained"] });
    const immobile = held("i", { slugs: ["immobilized"] });
    const free = held("f", { slugs: [] });
    const combat = board([g, restrained, noRecord, immobile, free], { g: { targets: [entry("r", { condition: "restrained" })] } });
    expect(escapeGrabCandidates(restrained, { combat })).toHaveLength(1);
    for (const c of [noRecord, immobile, free]) expect(escapeGrabCandidates(c, { combat })).toEqual([]);
  });
  it("a grabbed condition from another source (a spell) with no module record offers nothing", () => {
    const g = grabber("g"); const v = held("v");
    const combat = board([g, v], {});
    expect(escapeGrabCandidates(v, { combat })).toEqual([]);
  });
  it("a stale record offers nothing: the grabber defeated or gone, or the creature no longer Grabbed/Restrained", () => {
    const g = grabber("g"); const v = held("v");
    const combat = board([g, v], { g: { targets: [entry("v")] } });
    g.isDefeated = true;
    expect(escapeGrabCandidates(v, { combat })).toEqual([]);
    g.isDefeated = false;
    v.actor.conditions.clear();
    expect(escapeGrabCandidates(v, { combat })).toEqual([]);
    const gone = board([v], { ghost: { targets: [entry("v")] } });
    v.actor.conditions.set("c-grabbed", { id: "c-grabbed", slug: "grabbed", value: 1 });
    expect(escapeGrabCandidates(v, { combat: gone })).toEqual([]);
  });
  it("a non-finite DC offers nothing", () => {
    const g = grabber("g"); g.actor.skills = {}; g.actor.getStatistic = () => null; const v = held("v");
    const combat = board([g, v], { g: { targets: [entry("v")] } });
    expect(escapeGrabCandidates(v, { combat })).toEqual([]);
  });
  it("a null actor, a null combatant or a null combat never throws", () => {
    expect(escapeGrabCandidates(null, { combat: board([], null) })).toEqual([]);
    expect(escapeGrabCandidates({ id: "x", actor: null }, { combat: board([], null) })).toEqual([]);
    expect(escapeGrabCandidates(held("v"), { combat: null })).toEqual([]);
  });
  it("works with combatants as a Collection (live) and as a plain array", () => {
    const g = grabber("g"); const v = held("v");
    const combat = board([g, v], { g: { targets: [entry("v")] } });
    expect(escapeGrabCandidates(v, { combat })).toHaveLength(1);
    combat.combatants = [g, v];
    expect(escapeGrabCandidates(v, { combat })).toHaveLength(1);
  });
});

describe("executeEscapeGrab (#2968)", () => {
  let say;
  beforeEach(() => {
    say = vi.fn(async () => {});
    globalThis.game = { ...(globalThis.game ?? {}), pf2e: { Modifier: class { constructor(o) { Object.assign(this, o); } } }, user: { isGM: true } };
  });
  const setup = (grabs = null) => {
    const a = grabber("a", { athletics: 10 }); const b = grabber("b", { athletics: 14 }); const v = held("v", { athletics: 9, acrobatics: 3 });
    const combat = board([a, b, v], grabs ?? { a: { targets: [entry("v")] } });
    return { a, b, v, combat };
  };
  const roll = (degree) => vi.fn(async () => degree);

  it("a success frees the chosen holder: the record is gone and Grabbed leaves", async () => {
    const { v, combat } = setup();
    const [cand] = escapeGrabCandidates(v, { combat });
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("success"), say });
    expect(r).toMatchObject({ performed: true, freed: true, attacks: 1 });
    expect(heldBy(combat, "a")).toEqual([]);
    expect(slugsOf(v.actor)).not.toContain("grabbed");
    expect(combat.setFlag).toHaveBeenCalled();
    expect(combat.getFlag(MODULE, "grabs")).toEqual({}); // `-=a: null` deleted the key (Foundry merge)
  });
  it("rolls the better of Athletics and Acrobatics against the DC and names it on the card", async () => {
    const { v, combat } = setup();
    const [cand] = escapeGrabCandidates(v, { combat });
    const rollSkill = roll("failure");
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill, say });
    expect(rollSkill.mock.calls[0].slice(1, 3)).toEqual(["athletics", 20]);
    expect(r.text).toContain("tries to Escape a (athletics vs DC 20)");
  });
  it("two holders: freeing one leaves the other's record and the Grabbed condition", async () => {
    const { v, combat } = setup({ a: { targets: [entry("v")] }, b: { targets: [entry("v")] } });
    const cand = escapeGrabCandidates(v, { combat }).find((c) => c.grabberId === "a");
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("success"), say });
    expect(r.freed).toBe(true);
    expect(heldBy(combat, "a")).toEqual([]);
    expect(heldBy(combat, "b")).toEqual(["v"]);
    expect(slugsOf(v.actor)).toContain("grabbed");
  });
  it("a critical success frees it and the text carries the Stride note", async () => {
    const { v, combat } = setup();
    const [cand] = escapeGrabCandidates(v, { combat });
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("criticalSuccess"), say });
    expect(r.freed).toBe(true);
    expect(r.text).toMatch(/It can Stride up to 5 feet\.$/);
    expect(heldBy(combat, "a")).toEqual([]);
  });
  it("a failure changes nothing and still spends the attack", async () => {
    const { v, combat } = setup();
    const [cand] = escapeGrabCandidates(v, { combat });
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("failure"), say });
    expect(r).toMatchObject({ performed: true, freed: false, attacks: 1 });
    expect(heldBy(combat, "a")).toEqual(["v"]);
    expect(slugsOf(v.actor)).toContain("grabbed");
    expect(escapeBlockedThisRound(combat, "v")).toBe(false);
  });
  it("at mapIncrement 2 the roll takes -10 (multiple-attack-penalty), at 0 no modifier", async () => {
    const { v, combat } = setup();
    const [cand] = escapeGrabCandidates(v, { combat });
    const at2 = roll("failure");
    await executeEscapeGrab(combat, v, cand, { mapIncrement: 2, rollSkill: at2, say });
    const mods = at2.mock.calls[0][3];
    expect(mods).toHaveLength(1);
    expect(mods[0]).toMatchObject({ slug: "multiple-attack-penalty", modifier: -10 });
    const at0 = roll("failure");
    await executeEscapeGrab(combat, v, cand, { mapIncrement: 0, rollSkill: at0, say });
    expect(at0.mock.calls[0][3]).toEqual([]);
    const at1 = roll("failure");
    await executeEscapeGrab(combat, v, cand, { mapIncrement: 1, rollSkill: at1, say });
    expect(at1.mock.calls[0][3][0].modifier).toBe(-5);
  });
  it("a critical failure blocks Escape for the rest of the round; it returns next round", async () => {
    const { v, combat } = setup();
    const [cand] = escapeGrabCandidates(v, { combat });
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("criticalFailure"), say });
    expect(r).toMatchObject({ performed: true, freed: false, attacks: 1 });
    expect(heldBy(combat, "a")).toEqual(["v"]);
    expect(escapeBlockedThisRound(combat, "v")).toBe(true);
    expect(escapeGrabCandidates(v, { combat })).toEqual([]);
    combat.round += 1;
    expect(escapeBlockedThisRound(combat, "v")).toBe(false);
    expect(escapeGrabCandidates(v, { combat })).toHaveLength(1);
  });
  it("blockEscape is per creature and survives a second write (Foundry merge)", async () => {
    const { v, combat } = setup();
    await blockEscape(combat, "v");
    await blockEscape(combat, "other");
    expect(escapeBlockedThisRound(combat, "v")).toBe(true);
    expect(escapeBlockedThisRound(combat, "other")).toBe(true);
    expect(escapeBlockedThisRound(combat, "nobody")).toBe(false);
  });
  it("a stale candidate performs nothing and spends no attack: the holder defeated or the entry gone", async () => {
    const { a, v, combat } = setup();
    const [cand] = escapeGrabCandidates(v, { combat });
    a.isDefeated = true;
    const r1 = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("success"), say });
    expect(r1).toEqual({ performed: false });
    a.isDefeated = false;
    await combat.setFlag(MODULE, "grabs", { "-=a": null });
    const rollSkill = roll("success");
    const r2 = await executeEscapeGrab(combat, v, cand, { rollSkill, say });
    expect(r2).toEqual({ performed: false });
    expect(rollSkill).not.toHaveBeenCalled();
  });
  it("a candidate for a grabber that does not hold this creature performs nothing, even if another grabber does", async () => {
    const { v, combat } = setup();
    const rollSkill = roll("success");
    const r = await executeEscapeGrab(combat, v, { type: "escapeGrab", grabberId: "b", slug: "escape-grab-b" }, { rollSkill, say });
    expect(r).toEqual({ performed: false });
    expect(rollSkill).not.toHaveBeenCalled();
    expect(heldBy(combat, "a")).toEqual(["v"]);
  });
  it("a creature with neither Athletics nor Acrobatics performs but is not freed", async () => {
    const { v, combat } = setup();
    v.actor.skills = {};
    const [cand] = escapeGrabCandidates(v, { combat });
    const r = await executeEscapeGrab(combat, v, cand, { rollSkill: roll("success"), say });
    expect(r).toMatchObject({ performed: true, freed: false });
    expect(heldBy(combat, "a")).toEqual(["v"]);
  });
  it("an actor with no Modifier class still rolls (without MAP) and says so on the console only", async () => {
    const { v, combat } = setup();
    delete globalThis.game.pf2e;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const [cand] = escapeGrabCandidates(v, { combat });
    const rs = roll("failure");
    await executeEscapeGrab(combat, v, cand, { mapIncrement: 2, rollSkill: rs, say });
    expect(rs.mock.calls[0][3]).toEqual([]);
    warn.mockRestore();
  });
  it("posts the card line once", async () => {
    const { v, combat } = setup();
    const [cand] = escapeGrabCandidates(v, { combat });
    await executeEscapeGrab(combat, v, cand, { rollSkill: roll("failure"), say });
    expect(say).toHaveBeenCalledTimes(1);
    expect(String(say.mock.calls[0][0])).toContain("tries to Escape a (athletics vs DC 20)");
  });
});
