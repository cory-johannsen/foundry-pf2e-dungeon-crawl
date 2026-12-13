import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat } from "../scripts/dungeon-combat.mjs";
import { firearmFacts, findGunslingerFeat, GUNSLINGER_FEATS } from "../scripts/firearm-state.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";

// #1880: Nightwave Springing Reload (gunslinger 6, one action): "You Leap and then Interact to reload, or Interact to
// reload and then Leap." The item is the real pf2e 8.7.2 text (tests/fixtures/gunslinger-triggered-feats-slice.json).
const SLICE = JSON.parse(readFileSync(new URL("./fixtures/gunslinger-triggered-feats-slice.json", import.meta.url), "utf8"));
const FEAT = SLICE.feats["nightwave-springing-reload"];
const feat = () => ({
  id: "id-nightwave", slug: "nightwave-springing-reload", name: FEAT.name, type: FEAT.type,
  system: { description: { ...FEAT.system.description }, actionType: { ...FEAT.system.actionType }, actions: { ...FEAT.system.actions }, traits: { value: [...FEAT.system.traits.value] } },
});

beforeEach(() => installGlobals());
afterEach(() => vi.restoreAllMocks());

const G = 100;
const foeAt = (id, gx, gy = 0) => makeCombatant({ id, gx, gy, disposition: 1 });
const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / G), distanceFeet: Math.abs(c.token.x / G) * 5, token: c.token, actor: c.actor });

function setup({ weapon = liveWeapon("flintlock-pistol"), foes = [foeAt("orc", 8)], speed = 30, actions = 3, filter = () => true, item = feat(), conditions = [] } = {}) {
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons: [weapon], stack: [ammoItem("rounds-flintlock-pistol", 5)], foes, picks: [], actionsRemaining: actions, feats: [item],
    strikes: [firearmStrike(weapon)],
  });
  actor.level = 6;
  actor.system.movement.speeds.land.value = speed;
  const held = new Set(conditions);
  Object.defineProperty(actor, "conditions", { get: () => [...held].map((slug) => ({ slug })), configurable: true });
  turnState(combat).mapIncrement = 0;
  const ctx = () => ({ featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false });
  const entries = () => computeGunslingerVocabularyEntries(actor, foes.map(asFoe), actions, ctx());
  const pick = (suffix) => entries().find((e) => e.slug.endsWith(suffix) && filter(e));
  const run = (entry) => {
    turnState(combat).maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
    return applyAgentDecision(combat, "gs", `feat:${entry.itemId}:${entry.targetId}:${entry.slug}`, "r");
  };
  const direct = (entry, over = {}) => executeGunslingerFeat(combat, gunslinger, { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost, ...over });
  return { gunslinger, combat, actor, weapon, foes, entries, pick, run, direct };
}

describe("Nightwave Springing Reload (#1880)", () => {
  it("the table pins the real item's text; a changed sentence disables it", () => {
    expect(GUNSLINGER_FEATS.get("nightwave-springing-reload").kind).toBe("nightwaveSpringingReload");
    expect(findGunslingerFeat(feat())).toBe(GUNSLINGER_FEATS.get("nightwave-springing-reload"));
    const drifted = feat();
    drifted.system.description.value = drifted.system.description.value.replace("and then Interact to reload", "and then Interact to refill");
    expect(findGunslingerFeat(drifted)).toBeNull();
  });

  it("offers both orders per (weapon, foe out of reach), at one action", () => {
    const s = setup();
    const entries = s.entries();
    expect(entries.map((e) => e.slug).sort()).toEqual([
      "gunslinger:nightwave-springing-reload:flintlock-pistol:leap-first",
      "gunslinger:nightwave-springing-reload:flintlock-pistol:reload-first",
    ]);
    expect(entries[0]).toMatchObject({ kind: "gunslinger", gunslingerKind: "nightwaveSpringingReload", cost: 1, targetId: "orc", itemId: "id-nightwave" });
    expect(entries.map((e) => e.weaponSlug).sort()).toEqual(["leap-first", "reload-first"]);
  });

  it.each([
    ["a loaded weapon", { weapon: liveWeapon("flintlock-pistol", { rounds: 1 }) }],
    ["a foe already in reach", { foes: [foeAt("orc", 1)] }],
    ["Speed under 15 (no Leap)", { speed: 10 }],
    ["no action left", { actions: 0 }],
    ["a reload that takes two Interacts", { weapon: liveWeapon("flintlock-pistol", { sys: { reload: { value: "2" } } }) }],
  ])("is not offered with %s", (_n, over) => {
    expect(setup(over).entries()).toEqual([]);
  });

  it("leap-first: Leaps toward the foe (10 ft at Speed 25, never into it), reloads, one action and no MAP", async () => {
    const s = setup({ speed: 25 });
    const entry = s.pick(":leap-first");
    await s.run(entry);
    expect(s.gunslinger.token.x).toBe(2 * G); // two squares = 10 ft
    expect(s.weapon.attach).toHaveBeenCalledTimes(1);
    const ts = turnState(s.combat);
    expect(ts.actionsRemaining).toBe(2);
    expect(ts.mapIncrement).toBe(0);
  });

  it("a Speed 30 Leap covers 15 ft, three squares", async () => {
    const s = setup({ speed: 30 });
    await s.run(s.pick(":leap-first"));
    expect(s.gunslinger.token.x).toBe(3 * G);
  });

  it("reload-first: reloads, then Leaps", async () => {
    const s = setup();
    await s.run(s.pick(":reload-first"));
    expect(s.weapon.attach).toHaveBeenCalledTimes(1);
    expect(s.gunslinger.token.x).toBe(3 * G);
    expect(turnState(s.combat).actionsRemaining).toBe(2);
  });

  it("if the Leap cannot be made (immobilized) nothing is spent, in either order", async () => {
    const s = setup({ conditions: ["immobilized"] });
    for (const suffix of [":leap-first", ":reload-first"]) {
      const result = await s.direct(s.pick(suffix));
      expect(result.performed).toBe(false);
    }
    expect(s.weapon.attach).not.toHaveBeenCalled();
    expect(s.gunslinger.token.x).toBe(0);
  });

  it("is stale when the weapon was loaded or the foe came into reach since the offer", async () => {
    const s = setup();
    const entry = s.pick(":leap-first");
    s.weapon.subitems.push(ammoItem("rounds-flintlock-pistol", 1));
    expect((await s.direct(entry)).performed).toBe(false);
    const t = setup();
    const e2 = t.pick(":reload-first");
    t.foes[0].token.x = 1 * G;
    expect((await t.direct(e2)).performed).toBe(false);
    expect(t.weapon.attach).not.toHaveBeenCalled();
  });

  it("reload-first with no ammunition left spends nothing and does not move", async () => {
    const s = setup();
    const entry = s.pick(":reload-first");
    s.actor.itemTypes.ammo[0].quantity = 0;
    expect((await s.direct(entry)).performed).toBe(false);
    expect(s.gunslinger.token.x).toBe(0);
  });

  it("returns the result shape the funnel reads", async () => {
    const s = setup();
    const result = await s.direct(s.pick(":leap-first"));
    expect(result).toMatchObject({ performed: true, attacks: 0, results: [], tone: "success" });
    expect(result.text).toMatch(/Nightwave Springing Reload: leapt toward orc, then reloaded the/);
  });
});
