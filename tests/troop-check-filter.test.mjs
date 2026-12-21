import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { troopImmune, dropTroopImmune } from "../scripts/troop-segments.mjs";
import { validateCheckTable } from "../scripts/npc-check-abilities.mjs";
import { checkAbilityEntry } from "../scripts/combat-leaves-2.mjs";

// #3491: Troop Defenses: "Troops are typically immune to non-damaging effects that target a single creature". A `checkVsDc` offer whose effect lands ON
// the target (Demoralize, a condition, a penalty) is dropped against a troop; one whose benefit stays with the user (a Recall Knowledge mark such as
// Sage's Analysis, a Step and AC bonus) puts nothing on the creature and stays; an AREA row (Call to Halt) is never "a single creature".
// LIVE shapes: the troop is a token-less combatant with ONE entry in `tokens`, traits an Array containing `troop`, other segments on `actor.otherSegments`.

const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
const table = validateCheckTable(load("data/npc-check-abilities.json")).entries;
const row = (slug) => table.find((e) => e.key === `check-vs-dc|${slug}`);

const segment = (id) => ({ id, type: "npc", system: { traits: { value: ["animal", "troop"] }, attributes: { hp: { value: 120, max: 120, thresholds: [{ hp: 120, segments: 4 }, { hp: 80, segments: 3 }, { hp: 40, segments: 2 }] } } } });
const troop = () => ({ ...segment("ant1"), otherSegments: [segment("ant2"), segment("ant3"), segment("ant4")] });
const plain = () => ({ id: "pc", type: "character", system: { traits: { value: ["human"] }, attributes: { hp: { value: 30, max: 30 } } } });
const combat = { combatants: [{ id: "cT", actor: troop(), tokens: [{ id: "tk" }], token: { id: "tk" } }, { id: "cP", actor: plain(), tokens: [{ id: "tp" }], token: { id: "tp" } }] };

const item = (name) => ({ id: `i-${name}`, name, system: { traits: { value: [] } } });
const targets = (...ids) => ids.map((id) => ({ id, name: id }));
/** The candidate the real `checkAbilityEntry` builds for a table row, as the AI sees it (the vocabulary adds `type`). */
const candidate = (slug, ids = ["cT"]) => { const r = row(slug); return { type: "npcSelf", ...checkAbilityEntry(item(r.name), { entry: r, targets: targets(...ids) }) }; };

describe("checkAbilityEntry carries what the filter reads (#3491)", () => {
  it("copies the check kind, the target mode and effectOnTarget from the row", () => {
    expect(candidate("pyres-mercy")).toMatchObject({ checkKind: "demoralize", targetMode: "one", effectOnTarget: true });
    expect(candidate("sages-analysis")).toMatchObject({ checkKind: "recallKnowledge", targetMode: "one", effectOnTarget: false });
    expect(candidate("call-to-halt")).toMatchObject({ checkKind: "skill", targetMode: "area", effectOnTarget: true });
    expect(candidate("fiery-rhetoric")).toMatchObject({ checkKind: null, targetMode: "one", effectOnTarget: true });
  });
  it("leaves effectOnTarget undefined for a row that has none", () => {
    const r = { ...row("pyres-mercy") }; delete r.effectOnTarget;
    expect(checkAbilityEntry(item(r.name), { entry: r, targets: targets("cT") }).effectOnTarget).toBeUndefined();
  });
});

describe("troopImmune on the real check rows (#3491)", () => {
  const troopActor = () => combat.combatants[0].actor;
  it.each(["pyres-mercy", "unbelievable-connection", "goblin-song", "remember-youre-under-oath", "fiery-rhetoric"])("%s: the effect lands on the target, so a troop is immune", (slug) => {
    expect(troopImmune(candidate(slug), troopActor()), slug).toBe(true);
    expect(troopImmune(candidate(slug, ["cP"]), plain()), `${slug} control`).toBe(false);
  });
  it.each(["sages-analysis", "accelerating-inquest", "conduct-the-experiment", "medical-malpractice", "devrins-cunning-stance", "strategist-stance"])("%s: nothing lands on the creature, so it stays offered", (slug) => {
    expect(troopImmune(candidate(slug), troopActor()), slug).toBe(false);
  });
  it("Call to Halt (an area row) is never dropped, however few creatures are in reach", () => {
    expect(troopImmune(candidate("call-to-halt", ["cT", "cP"]), troopActor())).toBe(false);
    expect(troopImmune(candidate("call-to-halt", ["cT"]), troopActor())).toBe(false);
  });
  it("a single-creature row that reaches 5 or more creatures stays (a segment is targetable)", () => {
    expect(troopImmune({ ...candidate("pyres-mercy"), affectedIds: ["cT", "a", "b", "c", "d"] }, troopActor())).toBe(false);
    expect(troopImmune({ ...candidate("pyres-mercy"), affectedIds: ["cT", "a", "b", "c"] }, troopActor())).toBe(true);
  });
  it("a candidate with no effectOnTarget (a row without the field) is offered", () => {
    const c = candidate("pyres-mercy"); delete c.effectOnTarget;
    expect(troopImmune(c, troopActor())).toBe(false);
  });
});

describe("dropTroopImmune on a list of the real check offers (#3491)", () => {
  it("drops exactly the effect-on-target offers against the troop and keeps the control's", () => {
    const slugs = ["pyres-mercy", "unbelievable-connection", "sages-analysis", "call-to-halt", "goblin-song", "fiery-rhetoric"];
    const list = [...slugs.map((s) => candidate(s, ["cT"])), ...slugs.map((s) => candidate(s, ["cP"]))];
    const out = dropTroopImmune(list, combat);
    const gone = list.filter((c) => !out.includes(c)).map((c) => `${c.slug}:${c.targetId}`).sort();
    expect(gone).toEqual(["fiery-rhetoric:cT", "goblin-song:cT", "pyre-s-mercy:cT", "unbelievable-connection:cT"]);
    expect(out.filter((c) => c.targetId === "cP")).toHaveLength(slugs.length);
  });
});
