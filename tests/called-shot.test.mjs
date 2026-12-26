// #2281 Task 1: Called Shot's table entry, the pure part scorer and the readers that feed it, over real pf2e 8.7.2 data.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GUNSLINGER_FEATS, findGunslingerFeat, gunslingerAuditRows, scoreCalledShotPart, calledShotParts, isHeadless } from "../scripts/firearm-state.mjs";
import { calledShotFactsOf, calledShotPartFor, calledShotSummary } from "../scripts/called-shot.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { REAL, dressFoe, featItem } from "./helpers/called-shot-fixture.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { parseFeatRequirements } from "../scripts/marked-target-requirements.mjs";

beforeEach(() => installGlobals());
afterEach(() => vi.restoreAllMocks());

const foe = (key, opts = {}) => dressFoe(makeCombatant({ id: key, gx: 2, gy: 0, disposition: 1 }), key, opts);
const SHAPES = [["plain", false], ["live", true]];

describe("the table entry (the pin is verifiedText; the plan's eight pins plus the critical-hit durations)", () => {
  it("has the called-shot entry with kind calledShot and the reviewer note", () => {
    const entry = GUNSLINGER_FEATS.get("called-shot");
    expect(entry.kind).toBe("calledShot");
    expect(entry.reviewer).toBe("#2281 planner, read against pf2e 8.7.2 called-shot");
  });
  it("carries the eight verbatim pins from the plan", () => {
    const pins = GUNSLINGER_FEATS.get("called-shot").verifiedText;
    for (const pin of [
      "Declare a part of your foe's anatomy to target and make a ranged weapon Strike.",
      "If you hit and deal damage, the target takes one of the following effects, based on the body part you targeted.",
      "Enfeebled 2 until the end of your next turn",
      "On a critical hit, it's also",
      "Stupefied 2 until the end of your next turn",
      "status penalty to its Speeds until the end of your next turn",
      "it immediately falls 20 feet, or 40 feet on a critical hit",
      "it takes no damage from the fall",
    ]) expect(pins).toContain(pin);
  });
  it("matches the real compendium text", () => {
    expect(findGunslingerFeat(featItem())).toBe(GUNSLINGER_FEATS.get("called-shot"));
  });
  it.each([
    ["Declare a part", "Declare the part"],
    ["deal damage, the target takes", "deal damage, a target takes"],
    ["Enfeebled 2}", "Enfeebled 3}"],
    ["it's also", "it is also"],
    ["Stupefied 2}", "Stupefied 3}"],
    ["status penalty to its Speeds until", "status penalty to its Speed until"],
    ["Enfeebled 1}", "Enfeebled 2}"],
    ["Stupefied 1}", "Stupefied 2}"],
    ["falls 20 feet", "falls 10 feet"],
    ["takes no damage from the fall", "takes damage from the fall"],
    ["penalty to its Speeds for 1 minute", "penalty to its Speeds for 1 round"],
  ])("is disabled by a drift in the real text: %s", (from, to) => {
    const item = featItem();
    expect(item.system.description.value).toContain(from);
    item.system.description.value = item.system.description.value.replaceAll(from, to);
    expect(findGunslingerFeat(item)).toBeNull();
  });
  it("has no Requirements sentence, so the closed-set parse reads it as no requirement and no bypass is needed", () => {
    expect(parseFeatRequirements(featItem().system.description.value)).toEqual([]);
  });
  it("shows in the audit rows with its pin count", () => {
    const row = gunslingerAuditRows().find((r) => r.slug === "called-shot");
    expect(row).toMatchObject({ kind: "calledShot", verifiedTextCount: GUNSLINGER_FEATS.get("called-shot").verifiedText.length });
  });
  it("the real feat is a 2-action flourish (cost read from the item)", () => {
    expect(REAL.feat.system.actions.value).toBe(2);
    expect(REAL.feat.system.traits.value).toEqual(expect.arrayContaining(["flourish", "gunslinger"]));
  });
});

describe("scoreCalledShotPart is pure and ordered wings, head, arms, legs", () => {
  it("wings for a flier, whatever else it is", () => {
    expect(scoreCalledShotPart({ flying: true, caster: true, headless: false, meleeBest: true })).toBe("wings");
  });
  it("head for a caster that is not headless", () => {
    expect(scoreCalledShotPart({ flying: false, caster: true, headless: false, meleeBest: false })).toBe("head");
    expect(scoreCalledShotPart({ flying: false, caster: true, headless: false, meleeBest: true })).toBe("head");
  });
  it("a headless caster falls to arms when its best Strike is melee, else legs", () => {
    expect(scoreCalledShotPart({ flying: false, caster: true, headless: true, meleeBest: true })).toBe("arms");
    expect(scoreCalledShotPart({ flying: false, caster: true, headless: true, meleeBest: false })).toBe("legs");
  });
  it("arms for a melee-best creature, legs otherwise", () => {
    expect(scoreCalledShotPart({ flying: false, caster: false, headless: false, meleeBest: true })).toBe("arms");
    expect(scoreCalledShotPart({ flying: false, caster: false, headless: false, meleeBest: false })).toBe("legs");
    expect(scoreCalledShotPart({})).toBe("legs");
  });
  it("calledShotParts drops head for a headless target and wings for a non-flier, in arms, head, legs, wings order", () => {
    expect(calledShotParts({ flying: false, headless: false })).toEqual(["arms", "head", "legs"]);
    expect(calledShotParts({ flying: true, headless: false })).toEqual(["arms", "head", "legs", "wings"]);
    expect(calledShotParts({ flying: false, headless: true })).toEqual(["arms", "legs"]);
    expect(calledShotParts({ flying: true, headless: true })).toEqual(["arms", "legs", "wings"]);
    expect(calledShotParts({})).toEqual(["arms", "head", "legs"]);
  });
});

describe.each(SHAPES)("the readers over real creatures (%s shape)", (_name, live) => {
  it("a flying wyvern with its token above the ground is flying and gets wings", () => {
    const c = foe("wyvern", { live, elevation: 30 });
    expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ flying: true });
    expect(calledShotPartFor(c)).toBe("wings");
  });
  it("a rule-granted fly Speed (live prepared value only, no base) with the token raised is flying (#3775)", () => {
    const c = foe("ogre-warrior", { live, elevation: 10 });
    if (live) c.actor.system.movement.speeds.fly = { value: 25 };
    else c.actor._source = { system: { attributes: { speed: { value: 25, otherSpeeds: [{ type: "fly", value: 25 }] } } } };
    expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ flying: true });
  });
  it("a harpy on the ground (elevation 0) has a fly Speed but is not flying: no wings", () => {
    const c = foe("harpy", { live, elevation: 0 });
    expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ flying: false });
    expect(calledShotPartFor(c)).not.toBe("wings");
  });
  it("a harpy in the air gets wings", () => {
    const c = foe("harpy", { live, elevation: 20 });
    expect(calledShotPartFor(c)).toBe("wings");
  });
  it("a walker with a token above the ground (a ledge) is not flying: no fly Speed", () => {
    const c = foe("ogre-warrior", { live, elevation: 10 });
    expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ flying: false });
  });
  it("a kobold cavern mage (a spellcasting entry) gets head", () => {
    const c = foe("kobold-cavern-mage", { live });
    expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ caster: true, headless: false });
    expect(calledShotPartFor(c)).toBe("head");
  });
  it("an ogre warrior (a melee Strike is its best) gets arms", () => {
    const c = foe("ogre-warrior", { live });
    expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ caster: false, meleeBest: true });
    expect(calledShotPartFor(c)).toBe("arms");
  });
  it("a creature whose best Strike is thrown (ranged) and which casts nothing gets legs", () => {
    const c = foe("ogre-warrior", { live });
    // Raise the Javelin (thrown-30) above the hook: the best Strike is now ranged.
    const item = (live ? c.actor.system.actions.map((a) => a.item) : c.actor.items).find((i) => (i.name ?? i.slug) === "Javelin" || i.slug === "javelin");
    if (live) c.actor.system.actions.find((a) => a.item.slug === "javelin").totalModifier = 30;
    else c.actor.items.find((i) => i.name === "Javelin").system.bonus.value = 30;
    expect(item).toBeTruthy();
    expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ meleeBest: false });
    expect(calledShotPartFor(c)).toBe("legs");
  });
  it("a headless creature (ooze trait) that casts is not offered head: the dullahan and the cube read headless", () => {
    for (const key of ["dullahan", "gelatinous-cube"]) {
      const c = foe(key, { live });
      expect(isHeadless(c.actor), key).toBe(true);
      expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ headless: true });
    }
    const mage = foe("kobold-cavern-mage", { live, traits: ["humanoid", "ooze"] });
    expect(calledShotFactsOf(mage.actor, mage.token)).toMatchObject({ caster: true, headless: true });
    expect(calledShotPartFor(mage)).toBe("arms");
  });
  it("a spell-like action (an action item with the spell trait) counts as a caster", () => {
    const c = foe("ogre-warrior", { live, extraItems: [{ type: "action", name: "Fire Gout", id: "fg", system: { range: null, traits: { value: ["spell", "fire"] }, bonus: { value: null } } }] });
    if (live) c.actor.itemTypes.action.push({ type: "action", name: "Fire Gout", system: { traits: { value: ["spell", "fire"] } } });
    expect(calledShotFactsOf(c.actor, c.token)).toMatchObject({ caster: true });
    expect(calledShotPartFor(c)).toBe("head");
  });
  it("an unreadable actor falls through to legs and never throws", () => {
    expect(() => calledShotFactsOf(null, null)).not.toThrow();
    expect(calledShotPartFor({ actor: null, token: null })).toBe("legs");
  });
});

describe("the summary line", () => {
  it("names the part and the Strike", () => {
    const text = calledShotSummary({ itemName: "Called Shot", foeLabel: "Orc", weaponName: "Flintlock Pistol", part: "head" });
    expect(text).toMatch(/Called Shot \(2 actions\)/);
    expect(text).toMatch(/head/);
    expect(text).toMatch(/Orc/);
    expect(text).toMatch(/Flintlock Pistol/);
  });
});
