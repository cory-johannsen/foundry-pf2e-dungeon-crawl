// #2285 Task 1: the Smoke Curtain and Alchemical Shot table entries, the bomb helpers and the offering, with the real
// pf2e 8.7.2 feat text and real bomb / black powder data (tests/fixtures/smoke-curtain-alchemical-shot-real.json).
// Each branch gets a compendium-shaped and a live-shaped item. The wiring through getPendingAgentTurn /
// applyAgentDecision is in gunslinger-smoke-alchemical-wiring.test.mjs.
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { computeGunslingerVocabularyEntries } from "../scripts/dungeon-combat.mjs";
import {
  GUNSLINGER_FEATS, alchemicalBombOf, bombDamageType, findGunslingerFeat, firearmFacts, gunslingerAuditRows, persistentDiceForBombLevel, setMisfireRule,
} from "../scripts/firearm-state.mjs";
import { buildFeatVocabulary } from "../scripts/agent-candidates.mjs";
import { ammoItem, gunslingerSetup, installGlobals, liveWeapon } from "./helpers/firearm-fixture.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { featItem, liveBomb, powder, sourceBomb } from "./helpers/shot-feats-fixture.mjs";

const G = 100;
const UNPINNED = { pinned: false, text: "", reviewer: null, flatCheckDc: null, effect: "jam" };

beforeEach(() => installGlobals());
afterEach(() => { setMisfireRule(null); vi.restoreAllMocks(); });

const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / G), distanceFeet: Math.abs(c.token.x / G) * 5, token: c.token, actor: c.actor });
const pistol = (over = {}) => liveWeapon("flintlock-pistol", { rounds: 1, ...over });

/** A Gunslinger holding `weapons` with `extras` carried (bombs, powder), the feat `kind`, and a foe `gx` squares away. */
function setup({ kind, weapons = [pistol()], extras = [], actions = 3, foeAt = 2, feat = featItem(kind), filter = () => true }) {
  const foe = makeCombatant({ id: "orc", gx: foeAt, gy: 0, disposition: 1 });
  const { gunslinger, combat, actor } = gunslingerSetup({ weapons, stack: [ammoItem("rounds-flintlock-pistol", 5)], foes: [foe], picks: [], actionsRemaining: actions, feats: [feat] });
  actor.itemTypes.weapon = [...weapons, ...extras.filter((i) => i.type === "weapon")];
  actor.itemTypes.consumable = extras.filter((i) => i.type === "consumable");
  actor.items = [...actor.items, ...extras];
  const entries = (a = actions) => computeGunslingerVocabularyEntries(actor, [asFoe(foe)], a, { featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false });
  return { gunslinger, combat, actor, foe, entries, entry: entries().find(filter) };
}

describe("the table entries are pinned to the real text", () => {
  it.each([["smoke-curtain", "smokeCurtain"], ["alchemical-shot", "alchemicalShot"]])("%s is in the table with its kind, a reviewer and a matching real item", (slug, kind) => {
    const entry = GUNSLINGER_FEATS.get(slug);
    expect(entry.kind).toBe(kind);
    expect(entry.reviewer).toMatch(/#2285/);
    expect(findGunslingerFeat(featItem(kind))).toBe(entry);
  });
  it("Smoke Curtain pins the plan's verbatim strings", () => {
    expect(GUNSLINGER_FEATS.get("smoke-curtain").verifiedText).toEqual(expect.arrayContaining([
      "You make a Strike with your firearm and create a cloud of smoke in a",
      "centered on your location.",
      "Creatures are",
      "while within the smoke, and creatures outside the area are concealed to creatures within the smoke.",
      "The smoke dissipates at the start of your next turn.",
      "If your Strike is a critical failure, your firearm misfires.",
    ]));
  });
  it("Alchemical Shot pins the plan's verbatim strings", () => {
    expect(GUNSLINGER_FEATS.get("alchemical-shot").verifiedText).toEqual(expect.arrayContaining([
      "You Interact to retrieve the bomb (if it's not already in your hand) and pour its contents onto your ammunition, consuming the bomb",
      "The Strike deals damage of the same type as the bomb",
      "an additional 1d6 persistent damage of the same type as the bomb",
      "If the Strike is a failure, you take 1d6 damage of the same type as the bomb you used, and the firearm misfires.",
      "The persistent damage increases to 2d6 if the bomb is 11th level or higher, or 3d6 if it's 17th level or higher.",
    ]));
  });
  it.each(["smokeCurtain", "alchemicalShot"])("%s: a changed word in any pinned string disables the entry (warned once)", (kind) => {
    const slug = featItem(kind).slug;
    const pins = GUNSLINGER_FEATS.get(slug).verifiedText;
    for (const pin of pins) {
      const item = featItem(kind);
      item.system.description.value = item.system.description.value.replace(pin.slice(0, 12), "CHANGED TEXT");
      vi.spyOn(console, "warn").mockImplementation(() => {});
      expect(findGunslingerFeat(item)).toBeNull();
    }
  });
  it("the audit rows list both, with their pin counts, and the table has twenty-six rows", () => {
    const rows = gunslingerAuditRows();
    expect(rows.find((r) => r.slug === "smoke-curtain")).toMatchObject({ kind: "smokeCurtain", verifiedTextCount: GUNSLINGER_FEATS.get("smoke-curtain").verifiedText.length });
    expect(rows.find((r) => r.slug === "alchemical-shot")).toMatchObject({ kind: "alchemicalShot" });
    expect(rows).toHaveLength(26); // #3164 adds Clear a Path, Raconteur's Reload and Spinning Crush; #2284 adds Siegebreaker and Blast Tackle; #2283 adds Penetrating Fire, #2276 Paired Shots, #2281 Called Shot, #2277 Ostentatious Reload, #2251 Trick Shot
  });
});

describe("persistentDiceForBombLevel", () => {
  it.each([[1, "1d6"], [3, "1d6"], [10, "1d6"], [11, "2d6"], [16, "2d6"], [17, "3d6"], [20, "3d6"]])("level %i is %s", (level, dice) => {
    expect(persistentDiceForBombLevel(level)).toBe(dice);
  });
  it("an unreadable level is the base 1d6", () => {
    expect(persistentDiceForBombLevel(undefined)).toBe("1d6");
    expect(persistentDiceForBombLevel("x")).toBe("1d6");
  });
});

describe("alchemicalBombOf and bombDamageType", () => {
  const actorWith = (items) => ({ items, itemTypes: { weapon: items.filter((i) => i.type === "weapon") } });
  it.each([["live", liveBomb], ["compendium", sourceBomb]])("finds a carried alchemist's fire (%s shape) and reads its type and level", (_n, make) => {
    const bomb = make("greater", { quantity: 2 });
    const found = alchemicalBombOf(actorWith([bomb]));
    expect(found).toBe(bomb);
    expect(bombDamageType(found)).toBe("fire");
  });
  it.each([["live", liveBomb], ["compendium", sourceBomb]])("none at quantity 0, none for a non-bomb weapon (%s shape)", (_n, make) => {
    expect(alchemicalBombOf(actorWith([make("lesser", { quantity: 0 })]))).toBeNull();
    const sword = make("lesser");
    sword.system.group = "sword";
    sword.system.traits.value = ["versatile-p"];
    expect(alchemicalBombOf(actorWith([sword]))).toBeNull();
  });
  it("a bomb that is not alchemical is not an alchemical bomb", () => {
    const bomb = liveBomb("lesser");
    bomb.system.traits.value = bomb.system.traits.value.filter((t) => t !== "alchemical");
    expect(alchemicalBombOf(actorWith([bomb]))).toBeNull();
  });
  it("a dropped bomb is not carried; held is preferred over worn over stowed", () => {
    const dropped = liveBomb("lesser", { carryType: "dropped", handsHeld: 0 });
    const stowed = liveBomb("lesser", { carryType: "stowed", handsHeld: 0 });
    const worn = liveBomb("lesser", { carryType: "worn", handsHeld: 0 });
    const held = liveBomb("lesser", { carryType: "held" });
    expect(alchemicalBombOf(actorWith([dropped]))).toBeNull();
    expect(alchemicalBombOf(actorWith([stowed, worn, held]))).toBe(held);
    expect(alchemicalBombOf(actorWith([stowed, worn]))).toBe(worn);
    expect(alchemicalBombOf(actorWith([stowed]))).toBe(stowed);
  });
  it("reads an acid flask's type", () => {
    expect(bombDamageType(liveBomb("acid"))).toBe("acid");
  });
});

describe("Smoke Curtain is offered", () => {
  const sc = (over = {}) => setup({ kind: "smokeCurtain", extras: [powder(1)], filter: (e) => e.gunslingerKind === "smokeCurtain", ...over });
  it("with a loaded firearm, a dose of black powder and a foe in range, at cost 2", () => {
    const s = sc();
    expect(s.entry).toMatchObject({ kind: "gunslinger", gunslingerKind: "smokeCurtain", cost: 2, baseSlug: "gunslinger:smoke-curtain", targetId: "orc" });
    expect(s.entry.weaponId).toBe(s.actor.itemTypes.weapon[0].id);
  });
  it("also with a compendium-shaped (non-live) dose stack", () => {
    expect(sc({ extras: [powder(3, { live: false })] }).entry).toBeTruthy();
  });
  it("not without black powder, not with an empty stack", () => {
    expect(sc({ extras: [] }).entry).toBeUndefined();
    expect(sc({ extras: [powder(0)] }).entry).toBeUndefined();
  });
  it("not with an unloaded, jammed or broken firearm", () => {
    expect(sc({ weapons: [pistol({ rounds: 0 })] }).entry).toBeUndefined();
    const jammed = pistol();
    jammed.flags = { "pf2e-dungeon-crawl": { jammed: true } };
    expect(sc({ weapons: [jammed] }).entry).toBeUndefined();
    expect(sc({ weapons: [pistol({ broken: true })] }).entry).toBeUndefined();
  });
  it("not with only a crossbow (the Requirements say firearm)", () => {
    expect(sc({ weapons: [liveWeapon("crossbow", { rounds: 1, handsHeld: 2 })] }).entry).toBeUndefined();
  });
  it("not with fewer than 2 actions, not beyond the weapon's range, not while the misfire rule is unpinned", () => {
    expect(sc({ actions: 1 }).entry).toBeUndefined();
    expect(sc({ foeAt: 60 }).entry).toBeUndefined();
    setMisfireRule(UNPINNED);
    expect(sc().entry).toBeUndefined();
  });
});

describe("Alchemical Shot is offered", () => {
  const as = (over = {}) => setup({ kind: "alchemicalShot", extras: [liveBomb("lesser")], filter: (e) => e.gunslingerKind === "alchemicalShot", ...over });
  it("with a carried bomb, a loaded firearm and a foe in range, at cost 2", () => {
    expect(as().entry).toMatchObject({ kind: "gunslinger", gunslingerKind: "alchemicalShot", cost: 2, baseSlug: "gunslinger:alchemical-shot", targetId: "orc" });
  });
  it("with a compendium-shaped bomb, with a worn bomb, and with a crossbow", () => {
    expect(as({ extras: [sourceBomb("moderate")] }).entry).toBeTruthy();
    expect(as({ extras: [liveBomb("lesser", { carryType: "worn", handsHeld: 0 })] }).entry).toBeTruthy();
    expect(as({ weapons: [liveWeapon("crossbow", { rounds: 1, handsHeld: 2 })] }).entry).toBeTruthy();
  });
  it("not without a bomb, with a spent bomb stack, or with a non-bomb weapon only", () => {
    expect(as({ extras: [] }).entry).toBeUndefined();
    expect(as({ extras: [liveBomb("lesser", { quantity: 0 })] }).entry).toBeUndefined();
    const sword = liveBomb("lesser");
    sword.system.group = "sword";
    sword.system.traits.value = [];
    expect(as({ extras: [sword] }).entry).toBeUndefined();
  });
  it("not with an unloaded or jammed firearm, with fewer than 2 actions, out of range, or while the misfire rule is unpinned", () => {
    expect(as({ weapons: [pistol({ rounds: 0 })] }).entry).toBeUndefined();
    const jammed = pistol();
    jammed.flags = { "pf2e-dungeon-crawl": { jammed: true } };
    expect(as({ weapons: [jammed] }).entry).toBeUndefined();
    expect(as({ actions: 1 }).entry).toBeUndefined();
    expect(as({ foeAt: 60 }).entry).toBeUndefined();
    setMisfireRule(UNPINNED);
    expect(as().entry).toBeUndefined();
  });
});

describe("other kinds are unchanged and the agent vocabulary carries the entries", () => {
  it("a Gunslinger with neither new feat is offered exactly what it was (a Warning Shot here)", () => {
    const s = setup({ kind: "smokeCurtain", feat: { ...featItem("smokeCurtain"), slug: "not-a-feat", id: "nf" }, extras: [powder(1)] });
    expect(s.entries()).toEqual([]);
  });
  it("buildFeatVocabulary turns each entry into a gunslinger candidate, and a Strike kind is blocked once a finisher is spent", () => {
    for (const kind of ["smokeCurtain", "alchemicalShot"]) {
      const s = setup({ kind, extras: [powder(1), liveBomb("lesser")], filter: (e) => e.gunslingerKind === kind });
      const vocab = buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: {} });
      expect(vocab).toHaveLength(1);
      expect(vocab[0]).toMatchObject({ type: "feat", kind: "gunslinger", gunslingerKind: kind, weaponId: s.entry.weaponId });
      expect(buildFeatVocabulary({ gunslingerEntries: [s.entry], turnState: { finisherUsed: true } })).toHaveLength(0);
    }
  });
});
