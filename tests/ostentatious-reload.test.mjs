// #2277 Task 1: the Ostentatious Reload table entry, its offer reader and its summary line, over the real pf2e 8.7.2 feat text.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GUNSLINGER_FEATS, findGunslingerFeat } from "../scripts/firearm-state.mjs";
import { shotFeatRequirements } from "../scripts/gunslinger-shot-feats.mjs";
import { featActionCost } from "../scripts/combat-primitives.mjs";
import { parseFeatRequirements } from "../scripts/marked-target-requirements.mjs";
import { ostentatiousOffer, ostentatiousSummary } from "../scripts/ostentatious-reload.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { REAL, featItem, osSetup, pistol } from "./helpers/ostentatious-fixture.mjs";

beforeEach(() => installGlobals());
afterEach(() => vi.restoreAllMocks());

const PINS = [
  "You're wielding two one-handed firearms.",
  "Make a",
  "check against an easy DC for your level",
  "You Interact to reload up to two firearms you are currently wielding.",
  "You Interact to reload a single firearm you are currently wielding.",
  "You drop one of the required firearms and a round of ammunition on the ground in your space.",
  "You drop both firearms and two rounds on the ground in your space.",
];

describe("the GUNSLINGER_FEATS entry", () => {
  it("is the ostentatiousReload kind, text-pinned with the seven plan pins and reviewed against 8.7.2", () => {
    const entry = GUNSLINGER_FEATS.get("ostentatious-reload");
    expect(entry.kind).toBe("ostentatiousReload");
    expect(entry.verifiedText).toEqual(PINS);
    expect(entry.reviewer).toBe("#2277 planner, read against pf2e 8.7.2 ostentatious-reload");
  });
  it("matches the real pack text and the real pack facts: 1 action, gunslinger trait, level 4, the performance check with adjustment -2", () => {
    expect(findGunslingerFeat(featItem())).toBe(GUNSLINGER_FEATS.get("ostentatious-reload"));
    expect(REAL.feat.system.description.value).toContain("@Check[performance|dc:@self.level|adjustment:-2]");
    expect(REAL.feat.system.actions.value).toBe(1);
    expect(REAL.feat.system.traits.value).toEqual(["gunslinger"]);
    expect(REAL.feat.system.level.value).toBe(4);
    expect(featActionCost(featItem())).toBe(1);
  });
  it.each([
    [0, "two one-handed firearms", "two firearms"],
    [1, "Make a", "Take a"],
    [2, "easy DC", "hard DC"],
    [3, "reload up to two firearms", "reload up to three firearms"],
    [4, "reload a single firearm", "reload every firearm"],
    [5, "drop one of the required firearms", "drop all of the required firearms"],
    [6, "drop both firearms and two rounds", "drop both firearms and one round"],
  ])("a changed text disables the entry: pin %i (%s)", (_i, from, to) => {
    const item = featItem();
    const before = item.system.description.value;
    item.system.description.value = before.replace(from, to);
    expect(item.system.description.value).not.toBe(before);
    expect(findGunslingerFeat(item)).toBeNull();
  });
  it("the real Requirements text parses to a 'wielding' predicate the generic check cannot evaluate, so the shot-feat bypass clears it", () => {
    const parsed = parseFeatRequirements(featItem().system.description.value);
    expect(parsed).toEqual([{ type: "wielding", name: "two one-handed firearms" }]);
    expect(shotFeatRequirements(GUNSLINGER_FEATS.get("ostentatious-reload"), parsed)).toEqual([]);
    expect(shotFeatRequirements({ kind: "headshot" }, parsed)).toBe(parsed);
  });
});

describe("ostentatiousOffer: the pair, the actions and a readable Performance skill", () => {
  it("offers the two held one-handed firearms at cost 1, loaded or not", () => {
    for (const rounds of [[1, 1], [1, 0], [0, 0]]) {
      const s = osSetup({ weapons: [pistol({ rounds: rounds[0] }), pistol({ rounds: rounds[1] })] });
      const offer = ostentatiousOffer(s.actor, 3);
      expect(offer?.weapons.map((w) => w.id)).toEqual(s.weapons.map((w) => w.id));
    }
  });
  it("is null with one weapon, three held, a two-handed weapon, no actions or no readable Performance", () => {
    expect(ostentatiousOffer(osSetup({ weapons: [pistol({ rounds: 1 })] }).actor, 3)).toBeNull();
    expect(ostentatiousOffer(osSetup({ weapons: [pistol(), pistol(), pistol()] }).actor, 3)).toBeNull();
    expect(ostentatiousOffer(osSetup({ weapons: [pistol(), pistol({ handsHeld: 2 })] }).actor, 3)).toBeNull();
    expect(ostentatiousOffer(osSetup().actor, 0)).toBeNull();
    expect(ostentatiousOffer(osSetup({ performance: false }).actor, 3)).toBeNull();
    const noRoll = osSetup();
    noRoll.actor.skills = { performance: {} };
    expect(ostentatiousOffer(noRoll.actor, 3)).toBeNull();
  });
});

describe("ostentatiousSummary", () => {
  it("says what the check does, names both firearms, and says the drop risk when both are loaded", () => {
    const line = ostentatiousSummary({ itemName: "Ostentatious Reload", weaponNames: ["Flintlock Pistol", "Flintlock Pistol"], bothLoaded: true });
    expect(line).toContain("Ostentatious Reload (1 action)");
    expect(line).toMatch(/Performance/);
    expect(line).toMatch(/easy DC/);
    expect(line).toMatch(/drop/);
    expect(line).toMatch(/both .*loaded/);
  });
  it("does not warn about a pointless use when one weapon needs a reload", () => {
    const line = ostentatiousSummary({ itemName: "Ostentatious Reload", weaponNames: ["a", "b"], bothLoaded: false });
    expect(line).not.toMatch(/both .*loaded/);
  });
});
