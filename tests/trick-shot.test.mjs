// #2251 Task 1: Trick Shot's table entry (pinned to the real pf2e 8.7.2 text and its hash), the burst dice, the weapon gate and the
// explosive-object reader (barrel cover tokens and `explosive` Scene Marker Regions, in sight and range) over live- and plain-shaped data.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GUNSLINGER_FEATS, findGunslingerFeat, gunslingerAuditRows, setMisfireRule } from "../scripts/firearm-state.mjs";
import { easyDcForLevel } from "../scripts/skill-challenge-mechanics.mjs";
import { coverItemTokensForCombat, hasLineOfSight, pf2eDistanceFeet } from "../scripts/combat-leaves.mjs";
import {
  EXPLOSIVE_TYPE_FLAG, TRICK_SHOT_DEFAULT_DAMAGE_TYPE, trickShotDice, trickShotObjectsOf, trickShotSummary, trickShotWeapons,
} from "../scripts/trick-shot.mjs";
import { checkPf2eDataDir, resolvePf2eDataDir } from "../tools/lib/pf2e-data-dir.mjs";
import { installGlobals } from "./helpers/feat-execution-fixture.mjs";
import { REAL, G, MODULE_ID, featItem, liveWeapon, tsSetup } from "./helpers/trick-shot-fixture.mjs";

beforeEach(() => installGlobals());
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

const REACH_EPSILON = 1e-6;
const core = { coverItemTokensForCombat, hasLineOfSight, pf2eDistanceFeet, REACH_EPSILON };
const objectsOf = (s, range = 240) => trickShotObjectsOf(s.combat, s.gunslinger, range, core);

describe("the table entry is pinned to the real text and its hash", () => {
  it("has the trick-shot entry with kind trickShot, pinned and matching the real item", () => {
    const entry = GUNSLINGER_FEATS.get("trick-shot");
    expect(entry.kind).toBe("trickShot");
    expect(findGunslingerFeat(featItem())).toBe(entry);
  });
  it("carries the verbatim pack pins and records the description hash in the reviewer note", () => {
    const entry = GUNSLINGER_FEATS.get("trick-shot");
    for (const pin of [
      "You're wielding a loaded crossbow or firearm.",
      "Make a Strike with your firearm against an AC equal to an easy DC for your level.",
      "On a success, instead of hitting your foe, your attack hits an object behind or to the side of your target",
      "Explosive Barrel",
      "The object explodes in a",
      "creatures in the area take",
      "damage type is chosen by the GM",
    ]) expect(entry.verifiedText).toContain(pin);
    const hash = createHash("sha256").update(REAL.feat.system.description.value).digest("hex").slice(0, 14);
    expect(entry.reviewer).toContain(`sha256:${hash}`);
    expect(entry.reviewer).toContain("#2251");
  });
  it.each([
    ["Make a Strike with your firearm", "Make a Strike with your pistol"],
    ["instead of hitting your foe", "instead of hitting your friend"],
    ["The object explodes in a", "The object smoulders in a"],
    ["damage type is chosen by the GM", "damage type is chosen by the player"],
    ["loaded crossbow or firearm", "loaded crossbow"],
  ])("a text that drifted (%s) disables the entry", (from, to) => {
    const item = featItem();
    item.system.description.value = item.system.description.value.replace(from, to);
    expect(item.system.description.value).not.toBe(featItem().system.description.value);
    expect(findGunslingerFeat(item)).toBeNull();
  });
  it("is listed in the audit rows, sorted, with its pin count", () => {
    const row = gunslingerAuditRows().find((r) => r.slug === "trick-shot");
    expect(row).toMatchObject({ kind: "trickShot", verifiedTextCount: GUNSLINGER_FEATS.get("trick-shot").verifiedText.length });
    expect(row.reviewer).toMatch(/#2251/);
  });
  it("the real feat costs 2 actions and carries no misfire (the rule gate does not apply to it)", () => {
    expect(REAL.feat.system.actions.value).toBe(2);
    expect(REAL.feat.system.description.value.toLowerCase()).not.toContain("misfire");
  });
});

describe("against the pf2e data checkout", () => {
  const data = checkPf2eDataDir();
  it.skipIf(!data.ok)("the fixture is the pack's feat and the recorded hash is the pack's description hash", () => {
    const pack = JSON.parse(readFileSync(`${resolvePf2eDataDir().packsDir}/feats/class/gunslinger/level-10/trick-shot.json`, "utf8"));
    expect(pack.system.description.value).toBe(REAL.feat.system.description.value);
    const hash = createHash("sha256").update(pack.system.description.value).digest("hex").slice(0, 14);
    expect(GUNSLINGER_FEATS.get("trick-shot").reviewer).toContain(`sha256:${hash}`);
    expect(pack.system.actions.value).toBe(2);
  });
});

describe("the easy DC and the burst dice", () => {
  it("easyDcForLevel is the level DC minus 2 (25 at level 10, 28 at 12)", () => {
    expect(easyDcForLevel(10)).toBe(25);
    expect(easyDcForLevel(12)).toBe(28);
  });
  it("trickShotDice is 6 + floor((level - 10) / 2): 6 at 10 and 11, 7 at 12 and 13, 11 at 20", () => {
    expect([10, 11, 12, 13, 14, 20].map(trickShotDice)).toEqual([6, 6, 7, 7, 8, 11]);
  });
});

describe("the weapon gate (a loaded firearm or crossbow; NOT gated on the misfire rule, the text has no misfire)", () => {
  const actorWith = (...weapons) => tsSetup({ weapons }).actor;
  it("offers a loaded firearm and a loaded crossbow", () => {
    const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    const crossbow = liveWeapon("hand-crossbow", { handsHeld: 1, rounds: 1 });
    expect(trickShotWeapons(actorWith(pistol)).map((w) => w.id)).toEqual([pistol.id]);
    expect(trickShotWeapons(actorWith(crossbow)).map((w) => w.id)).toEqual([crossbow.id]);
  });
  it("is the same with the misfire rule unpinned or pinned", () => {
    const pistol = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    const actor = actorWith(pistol);
    expect(trickShotWeapons(actor)).toHaveLength(1);
    setMisfireRule({ pinned: false });
    expect(trickShotWeapons(actor)).toHaveLength(1);
  });
  it("offers nothing for an unloaded firearm, a jammed one or a broken one", () => {
    expect(trickShotWeapons(actorWith(liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 })))).toEqual([]);
    const jammed = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    jammed.flags = { [MODULE_ID]: { jammed: true } };
    expect(trickShotWeapons(actorWith(jammed))).toEqual([]);
    expect(trickShotWeapons(actorWith(liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1, broken: true })))).toEqual([]);
  });
});

describe("the explosive objects (a barrel cover item or an `explosive` Region, in sight and range)", () => {
  it("lists a barrel token with its position, a default fire damage type and the defaulted marker", () => {
    const s = tsSetup({ covers: [{ id: "b1", gx: 4 }] });
    expect(objectsOf(s)).toMatchObject([{ kind: "cover", id: "cover:b1", name: "Barrel", damageType: TRICK_SHOT_DEFAULT_DAMAGE_TYPE, defaulted: true, feet: 20 }]);
  });
  it("never lists a crate or a rubble pile", () => {
    const s = tsSetup({ covers: [{ id: "c1", type: "crate", gx: 3 }, { id: "r1", type: "rubble", gx: 4 }, { id: "b1", gx: 5 }] });
    expect(objectsOf(s).map((o) => o.id)).toEqual(["cover:b1"]);
  });
  it("needs the flag on the token (the actor-data shape alone is not a placed cover item) and the encounter's room tag", () => {
    expect(objectsOf(tsSetup({ covers: [{ id: "b1", gx: 4, actorOnly: true }] }))).toEqual([]);
    expect(objectsOf(tsSetup({ covers: [{ id: "b1", gx: 4, slot: "slot-9" }] }))).toEqual([]);
  });
  it("skips a barrel that is already destroyed (no hit points left)", () => {
    expect(objectsOf(tsSetup({ covers: [{ id: "b1", gx: 4, hp: 0 }] }))).toEqual([]);
  });
  it("lists an `explosive` Region at its centre, in the Collection shape and the plain Array shape", () => {
    for (const live of [true, false]) {
      const s = tsSetup({ covers: [], regions: [{ id: "reg1", gx: 4, gy: 0, w: 1, h: 1 }], liveRegions: live });
      expect(objectsOf(s)).toMatchObject([{ kind: "region", id: "region:reg1", name: "Alchemy Stores", damageType: "fire", defaulted: true, feet: 20 }]);
    }
  });
  it("ignores a Region with another label or a disabled marker", () => {
    expect(objectsOf(tsSetup({ covers: [], regions: [{ id: "x", gx: 4, slugs: ["wax-cauldron"] }] }))).toEqual([]);
    expect(objectsOf(tsSetup({ covers: [], regions: [{ id: "x", gx: 4, disabled: true }] }))).toEqual([]);
  });
  it("lists both kinds, nearest first (ties by id)", () => {
    const s = tsSetup({ covers: [{ id: "b2", gx: 6 }, { id: "b1", gx: 4 }], regions: [{ id: "reg1", gx: 4, gy: 1 }] });
    expect(objectsOf(s).map((o) => o.id)).toEqual(["cover:b1", "region:reg1", "cover:b2"]);
  });
  it("reads the damage type from the object's own flag, the token's or the actor's, or the Region's", () => {
    const s = tsSetup({
      covers: [{ id: "t", gx: 3, flags: { [EXPLOSIVE_TYPE_FLAG]: "acid" } }, { id: "a", gx: 4, actorFlags: { [EXPLOSIVE_TYPE_FLAG]: "electricity" } }],
      regions: [{ id: "reg1", gx: 5, flags: { [EXPLOSIVE_TYPE_FLAG]: "poison" } }],
    });
    expect(objectsOf(s).map((o) => [o.id, o.damageType, o.defaulted])).toEqual([["cover:t", "acid", false], ["cover:a", "electricity", false], ["region:reg1", "poison", false]]);
  });
  it("falls back to fire (defaulted) for a flag that is not a damage type", () => {
    const s = tsSetup({ covers: [{ id: "t", gx: 3, flags: { [EXPLOSIVE_TYPE_FLAG]: "pizza" } }] });
    expect(objectsOf(s)).toMatchObject([{ damageType: "fire", defaulted: true }]);
  });
  it("is out of range beyond the weapon's maximum range, and in range at it", () => {
    const s = tsSetup({ covers: [{ id: "far", gx: 49 }, { id: "edge", gx: 48 }] }); // pistol 240 ft = 48 squares
    expect(objectsOf(s, 240).map((o) => o.id)).toEqual(["cover:edge"]);
  });
  it("is not in sight behind a wall", () => {
    const s = tsSetup({ covers: [{ id: "b1", gx: 4 }], walls: [{ move: 20, door: 0, ds: 0, c: [2 * G, -G, 2 * G, G] }] });
    expect(objectsOf(s)).toEqual([]);
  });
});

describe("the summary line", () => {
  it("names the object, the weapon, the easy DC and the burst", () => {
    const line = trickShotSummary({ itemName: "Trick Shot", weaponName: "Flintlock Pistol", object: { name: "Barrel", damageType: "fire", defaulted: true }, dc: 25, dice: 6, caught: ["Ogre"] });
    expect(line).toContain("Trick Shot (2 actions)");
    expect(line).toContain("Barrel");
    expect(line).toContain("DC 25");
    expect(line).toContain("6d6 fire");
    expect(line).toContain("Ogre");
  });
});
