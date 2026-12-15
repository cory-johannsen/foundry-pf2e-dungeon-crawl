// #2284 Task 1: Siegebreaker and Blast Tackle's table entries, requirement reader, effect source and summaries, over the real
// pf2e 8.7.2 item text (tests/fixtures/siegebreaker-real.json) and the real firearm/crossbow slice (gunslinger-firearm-slice.json).
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { GUNSLINGER_FEATS, findGunslingerFeat, gunslingerAuditRows } from "../scripts/firearm-state.mjs";
import {
  executeBlastTackle, siegebreakerWeapons, qualifiesForSiegebreaker, hasParry, landSpeedFeet, siegebreakerEffectSource, siegebreakerSummary, blastTackleSummary,
  SIEGEBREAKER_OPTION, BLAST_TACKLE_OPTION,
} from "../scripts/siegebreaker.mjs";
import { conditionItemUuid } from "../scripts/condition-uuid.mjs";
import { liveWeapon } from "./helpers/firearm-fixture.mjs";
import { readFileSync } from "node:fs";

const REAL = JSON.parse(readFileSync(new URL("./fixtures/siegebreaker-real.json", import.meta.url), "utf8"));
const item = (key, slug) => ({ id: `i-${slug}`, slug, name: REAL[key].name, type: REAL[key].type, system: structuredClone(REAL[key].system) });
const siege = () => item("siegebreaker", "siegebreaker");
const tackle = () => item("blastTackle", "blast-tackle");
let warn;
beforeEach(() => { warn = vi.spyOn(console, "warn").mockImplementation(() => {}); });
afterEach(() => vi.restoreAllMocks());

describe("the table entries (the pin is verifiedText)", () => {
  it("both entries exist with their kinds and reviewer notes", () => {
    expect(GUNSLINGER_FEATS.get("siegebreaker")).toMatchObject({ kind: "siegebreaker", reviewer: "#2284 planner, read against pf2e 8.7.2 siegebreaker" });
    expect(GUNSLINGER_FEATS.get("blast-tackle")).toMatchObject({ kind: "blastTackle", reviewer: "#2284 planner, read against pf2e 8.7.2 blast-tackle" });
  });
  it("match the real compendium text (Siegebreaker is a class action, Blast Tackle a level 14 feat)", () => {
    expect(REAL.siegebreaker.type).toBe("action");
    expect(REAL.blastTackle.type).toBe("feat");
    expect(findGunslingerFeat(siege())).toBe(GUNSLINGER_FEATS.get("siegebreaker"));
    expect(findGunslingerFeat(tackle())).toBe(GUNSLINGER_FEATS.get("blast-tackle"));
  });
  it("pin the extra dice, the Hardness, the stance and its duration; the limitations name the Hardness note", () => {
    const pins = GUNSLINGER_FEATS.get("siegebreaker").verifiedText;
    for (const p of ["or Stride, then make a Strike with the required firearm or crossbow against an adjacent target.", "This Strike deals an additional 3d8 bludgeoning damage and ignores 10 points of the target's Hardness", "you become", "Immobilized", "a +1 circumstance bonus to AC, or a +2 circumstance bonus if the chosen weapon has the parry trait", "Both effects last until the start of your next turn."]) expect(pins).toContain(p);
    const tp = GUNSLINGER_FEATS.get("blast-tackle").verifiedText;
    for (const p of ["Attempt to", "Grapple; if you're wielding your weapon in both hands, you Release one hand to do so.", "If your Grapple succeeds, you can immediately Strike the target of the Grapple with the required weapon", "This Strike deals an additional 3d6 precision damage."]) expect(tp).toContain(p);
    expect(GUNSLINGER_FEATS.get("siegebreaker").limitations.join(" ")).toMatch(/Hardness/);
  });
  it.each([
    ["siegebreaker", siege, "an additional 3d8 bludgeoning", "an additional 3d6 bludgeoning"],
    ["siegebreaker", siege, "ignores 10 points", "ignores 5 points"],
    ["siegebreaker", siege, "+2 circumstance bonus if the chosen weapon", "+3 circumstance bonus if the chosen weapon"],
    ["siegebreaker", siege, "until the start of your next turn", "until the end of your next turn"],
    ["blast-tackle", tackle, "an additional 3d6 precision", "an additional 3d4 precision"],
    ["blast-tackle", tackle, "If your Grapple succeeds", "If your Grapple fails"],
  ])("%s is disabled by a drift in the real text: %s", (slug, make, from, to) => {
    const it_ = make();
    const text = it_.system.description.value;
    expect(text.replace(/<[^>]+>/g, "")).toContain(from.replace("+", "+"));
    it_.system.description.value = text.replaceAll(from, to).replaceAll(from.replace(/^\+/, "+"), to);
    expect(findGunslingerFeat(it_)).toBeNull();
  });
  it("show in the audit rows", () => {
    const rows = gunslingerAuditRows();
    expect(rows.find((r) => r.slug === "siegebreaker").verifiedTextCount).toBe(GUNSLINGER_FEATS.get("siegebreaker").verifiedText.length);
    expect(rows.find((r) => r.slug === "blast-tackle").kind).toBe("blastTackle");
  });
  it("the pack items carry the roll options the executors switch on", () => {
    const sb = REAL.siegebreaker.system.rules.find((r) => r.key === "RollOption");
    expect(sb).toMatchObject({ option: SIEGEBREAKER_OPTION, toggleable: true });
    expect(sb.domain).toBeUndefined();
    const bt = REAL.blastTackle.system.rules.find((r) => r.key === "RollOption");
    expect(bt).toMatchObject({ option: BLAST_TACKLE_OPTION, domain: "strike-damage", toggleable: true });
  });
});

describe("the requirement: a kickback or scatter firearm, or a two-handed crossbow", () => {
  const SHAPES = [["plain Array traits", false], ["live Set traits", true]];
  const w = (slug, opts = {}, live = false) => {
    const weapon = liveWeapon(slug, { handsHeld: 2, rounds: 1, ...opts });
    if (live) weapon.traits = new Set(weapon.system.traits.value);
    return weapon;
  };
  describe.each(SHAPES)("%s", (_n, live) => {
    it.each([["arquebus", true], ["blunderbuss", true], ["crossbow", true], ["flintlock-pistol", false], ["hand-crossbow", false], ["repeating-hand-crossbow", false], ["slide-pistol", false], ["longsword", false]])("%s -> %s", (slug, ok) => {
      expect(qualifiesForSiegebreaker(w(slug, { handsHeld: slug === "flintlock-pistol" ? 1 : 2 }, live))).toBe(ok);
    });
    it("a scatter-N trait counts (Dragon Mouth Pistol scatter-5) and so does a bare scatter trait", () => {
      const a = w("flintlock-pistol", { sys: { traits: { value: ["scatter-5"] } } }, live);
      if (live) a.traits = new Set(["scatter-5"]);
      expect(qualifiesForSiegebreaker(a)).toBe(true);
      const b = w("flintlock-pistol", { sys: { traits: { value: ["scatter"] } } }, live);
      if (live) b.traits = new Set(["scatter"]);
      expect(qualifiesForSiegebreaker(b)).toBe(true);
    });
  });
  it("a broken weapon does not qualify", () => {
    expect(qualifiesForSiegebreaker(liveWeapon("arquebus", { handsHeld: 2, rounds: 1, broken: true }))).toBe(false);
  });
  it("siegebreakerWeapons: wielded, qualifying and loaded only", () => {
    const loaded = liveWeapon("arquebus", { handsHeld: 2, rounds: 1 });
    const empty = liveWeapon("blunderbuss", { handsHeld: 2, rounds: 0 });
    const stowed = liveWeapon("crossbow", { carryType: "stowed", handsHeld: 0, rounds: 1 });
    const plain = liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 });
    const actor = { itemTypes: { weapon: [loaded, empty, stowed, plain] } };
    expect(siegebreakerWeapons(actor).map((x) => x.id)).toEqual([loaded.id]);
    expect(siegebreakerWeapons({ itemTypes: { weapon: [] } })).toEqual([]);
    expect(siegebreakerWeapons(null)).toEqual([]);
  });
  it("hasParry reads the trait from the Array and the Set", () => {
    const a = liveWeapon("arquebus", { handsHeld: 2, rounds: 1, sys: { traits: { value: ["kickback", "parry"] } } });
    expect(hasParry(a)).toBe(true);
    const b = liveWeapon("arquebus", { handsHeld: 2, rounds: 1 });
    expect(hasParry(b)).toBe(false);
    b.traits = new Set(["parry"]);
    expect(hasParry(b)).toBe(true);
  });
});

describe("landSpeedFeet", () => {
  it("reads the live movement speed, else the source speed, else 0", () => {
    expect(landSpeedFeet({ system: { movement: { speeds: { land: { value: 25 } } } } })).toBe(25);
    expect(landSpeedFeet({ system: { attributes: { speed: { value: 30 } } } })).toBe(30);
    expect(landSpeedFeet({ system: {} })).toBe(0);
  });
});

describe("siegebreakerEffectSource mirrors the pack effect", () => {
  const pack = REAL.effect.system;
  const sb = (over = {}) => siegebreakerEffectSource({ parry: false, initiative: 17, worldTime: 4242, item: siege(), ...over });
  it("has the pack's duration and its Immobilized grant, and is tagged for combat-end removal", () => {
    expect(REAL.effect._id).toBe("mXn36jST9Qu1u0zD");
    const e = sb();
    expect(e.type).toBe("effect");
    expect(e.name).toBe("Effect: Siegebreaker");
    expect(e.system.duration).toEqual(pack.duration);
    // the pack names the condition by name (resolves to nothing, #1105): the hand-built grant names it by id
    expect(e.system.rules[0]).toEqual({ ...pack.rules[0], uuid: conditionItemUuid("immobilized") });
    expect(e.flags["pf2e-dungeon-crawl"].agentSelfEffect).toBe(true);
  });
  it("is +1 circumstance AC without parry and +2 with it (the pack's ChoiceSet values 1 and 2)", () => {
    expect(pack.rules[1].choices.map((c) => c.value).sort()).toEqual([1, 2]);
    const packMod = pack.rules[2];
    for (const [parry, value] of [[false, 1], [true, 2]]) {
      const mod = sb({ parry }).system.rules.find((r) => r.key === "FlatModifier");
      expect(mod).toEqual({ key: "FlatModifier", selector: packMod.selector, type: packMod.type, value });
    }
  });
  it("counts the expiry from the Gunslinger's initiative, none without one", () => {
    expect(sb().system.start).toEqual({ value: 4242, initiative: 17 });
    expect(sb({ initiative: null }).system.start).toBeUndefined();
  });
});

describe("the summaries", () => {
  it("name the foe, the weapon and the stance", () => {
    const a = siegebreakerSummary({ itemName: "Siegebreaker", foeLabel: "Orc", weaponName: "Arquebus" });
    expect(a).toContain("Siegebreaker (2 actions)");
    expect(a).toContain("Orc");
    expect(a).toMatch(/3d8 bludgeoning/);
    expect(a).toMatch(/Immobilized/);
    const b = blastTackleSummary({ itemName: "Blast Tackle", foeLabel: "Orc", weaponName: "Arquebus" });
    expect(b).toContain("Grapple");
    expect(b).toMatch(/3d6 precision/);
  });
});

describe("the requirement reads the weapon group", () => {
  it("a non-firearm with the kickback trait does not qualify", () => {
    expect(qualifiesForSiegebreaker(liveWeapon("longsword", { handsHeld: 1, rounds: 0, sys: { traits: { value: ["kickback"] } } }))).toBe(false);
  });
});

describe("executeBlastTackle against a stub core (the Grapple call and the attack penalty)", () => {
  const stub = (grapple) => {
    const weapon = liveWeapon("arquebus", { handsHeld: 2, rounds: 1 });
    const strike = { type: "strike", ready: true, slug: "arquebus", label: "arquebus", item: weapon };
    const actor = { itemTypes: { weapon: [weapon] }, system: { actions: [strike] }, toggleRollOption: vi.fn(async () => true) };
    const combatant = { id: "gs", actor, token: {}, isDefeated: false };
    const target = { id: "orc", token: {}, isDefeated: false };
    const core = {
      executeManeuverCandidate: vi.fn(async () => grapple),
      rollAndApplyStrikeAtVariant: vi.fn(async () => "success"),
      getAgentTurnState: () => ({ mapIncrement: 1 }),
      strikeUsable: () => true,
      chebyshevSquares: () => 1,
    };
    const noop = { performed: false };
    const candidate = { weaponId: weapon.id, weaponSlug: "arquebus" };
    return { combat: { scene: { grid: { size: 100 } } }, combatant, target, core, noop, candidate, now: { item: { id: "bt", name: "Blast Tackle" } }, strike };
  };
  it("rolls an Athletics Grapple against the target, then the Strike one step further down the penalty", async () => {
    const s = stub({ outcome: "success", text: "grabbed" });
    const r = await executeBlastTackle(s.combat, s.combatant, s.candidate, s.now, { target: s.target, noop: s.noop }, s.core);
    expect(s.core.executeManeuverCandidate).toHaveBeenCalledWith(s.combat, s.combatant, { slug: "grapple", targetId: "orc", skill: "athletics" });
    expect(s.core.rollAndApplyStrikeAtVariant).toHaveBeenCalledWith(s.combat, s.combatant, s.target, "arquebus", 2, { strikeAction: s.strike });
    expect(r.attacks).toBe(2);
  });
  it("a Grapple that cannot be made (the target is gone) spends nothing", async () => {
    const s = stub(null);
    expect(await executeBlastTackle(s.combat, s.combatant, s.candidate, s.now, { target: s.target, noop: s.noop }, s.core)).toBe(s.noop);
    expect(s.core.rollAndApplyStrikeAtVariant).not.toHaveBeenCalled();
  });
});
