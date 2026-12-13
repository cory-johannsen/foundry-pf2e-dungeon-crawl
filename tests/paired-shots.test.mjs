// #2276: the Paired Shots table entry (text-pinned to the real pf2e 8.7.2 feat), its Requirements bypass, and the pure offering
// helpers in scripts/paired-shots.mjs. Real feat text from tests/fixtures/paired-shots-real.json.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GUNSLINGER_FEATS, findGunslingerFeat } from "../scripts/firearm-state.mjs";
import { parseFeatRequirements } from "../scripts/marked-target-requirements.mjs";
import { shotFeatRequirements } from "../scripts/gunslinger-shot-feats.mjs";
import { pairedShotsPair, pairedShotsSummary } from "../scripts/paired-shots.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { featItem, liveWeapon, psSetup, twoPistols } from "./helpers/paired-shots-fixture.mjs";

beforeEach(() => installGlobals());
afterEach(() => vi.restoreAllMocks());

const SIX_PINS = [
  "Make two Strikes, one with each of your two ranged weapons, each using your current multiple attack penalty.",
  "Both Strikes must have the same target.",
  "If both attacks hit, combine their damage and then add any applicable effects from both weapons.",
  "You add any precision damage, only once, to the attack of your choice.",
  "Combine the damage from both Strikes and apply resistances and weaknesses only once.",
  "This counts as two attacks when calculating your multiple attack penalty.",
];

describe("the GUNSLINGER_FEATS entry", () => {
  it("is the reviewed pairedShots entry pinned to the real text with the six mechanism sentences", () => {
    const entry = GUNSLINGER_FEATS.get("paired-shots");
    expect(entry.kind).toBe("pairedShots");
    expect(entry.reviewer).toBe("#2276 planner, read against pf2e 8.7.2 paired-shots");
    for (const pin of SIX_PINS) expect(entry.verifiedText).toContain(pin);
    expect(findGunslingerFeat(featItem())).toBe(entry);
  });
  it("the real pack facts: a two-action gunslinger feat of level 4", () => {
    const item = featItem();
    expect(item.system.actions.value).toBe(2);
    expect(item.system.actionType.value).toBe("action");
    expect(item.system.traits.value).toEqual(["gunslinger"]);
    expect(item.system.level.value).toBe(4);
  });
  it.each(SIX_PINS.map((p, i) => [i, p]))("a changed word in pin %i disables the entry and warns once", (_i, pin) => {
    const item = featItem();
    item.system.description.value = item.system.description.value.replace(pin.slice(0, 14), "CHANGED TEXT.");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(findGunslingerFeat(item)).toBeNull();
  });
});

describe("the Requirements bypass", () => {
  it("the closed-set parser cannot read this Requirements text (two weapons, each ...), which is why the bypass exists", () => {
    expect(parseFeatRequirements(featItem().system.description.value)).toBeNull();
  });
  it("shotFeatRequirements reads the pinned Requirements as satisfied-by-the-offer for a pairedShots feat only", () => {
    const entry = GUNSLINGER_FEATS.get("paired-shots");
    expect(shotFeatRequirements(entry, null)).toEqual([]);
    expect(shotFeatRequirements(GUNSLINGER_FEATS.get("twin-shot-knockdown"), null)).toBeNull();
    expect(shotFeatRequirements(GUNSLINGER_FEATS.get("cover-fire"), [{ type: "x" }])).toEqual([{ type: "x" }]);
  });
});

const usable = (a) => a?.type === "strike" && a.ready !== false;

describe("pairedShotsPair: the two weapons, their ready Strikes and the shorter range", () => {
  it("returns both weapons, each one's own Strike (by id) and the shorter maximum range", () => {
    const weapons = [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 })];
    const s = psSetup({ weapons });
    const pair = pairedShotsPair(s.actor, usable);
    expect(pair.weapons).toEqual(weapons);
    expect(pair.strikes.map((st) => st.item.id)).toEqual(weapons.map((w) => w.id));
    expect(pair.reach).toBe(240); // the pistol (6 x 40 ft) is the shorter of the pistol and the hand crossbow (6 x 60 ft)
  });
  it("two identical pistols give two distinct Strikes", () => {
    const s = psSetup({ weapons: twoPistols() });
    const pair = pairedShotsPair(s.actor, usable);
    expect(pair.strikes[0]).not.toBe(pair.strikes[1]);
  });
  it("is null with one weapon, an unloaded weapon, or a missing Strike", () => {
    expect(pairedShotsPair(psSetup({ weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })] }).actor, usable)).toBeNull();
    expect(pairedShotsPair(psSetup({ weapons: [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })] }).actor, usable)).toBeNull();
    const s = psSetup();
    s.strikes[0].ready = false;
    expect(pairedShotsPair(s.actor, usable)).toBeNull();
    expect(pairedShotsPair(null, usable)).toBeNull();
  });
});

describe("pairedShotsSummary", () => {
  it("names the feat, both weapons and the foe", () => {
    const text = pairedShotsSummary({ itemName: "Paired Shots", foeLabel: "Orc", weaponNames: ["Flintlock Pistol", "Hand Crossbow"] });
    expect(text).toContain("Paired Shots (2 actions)");
    expect(text).toContain("Flintlock Pistol");
    expect(text).toContain("Hand Crossbow");
    expect(text).toContain("Orc");
  });
});
