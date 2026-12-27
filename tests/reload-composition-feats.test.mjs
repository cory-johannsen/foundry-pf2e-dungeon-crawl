import { readFileSync } from "node:fs";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { applyAgentDecision, computeGunslingerVocabularyEntries, executeGunslingerFeat, getPendingAgentTurn } from "../scripts/dungeon-combat.mjs";
import { findGunslingerFeat, firearmFacts } from "../scripts/firearm-state.mjs";
import {
  clearAPathMapIncrement, reloadCompositionOffers, spinningCrushDamage, spinningCrushDice, weaponItemBonus,
} from "../scripts/reload-composition-feats.mjs";
import { makeCombatant } from "./helpers/feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, installGlobals, liveWeapon, turnState } from "./helpers/firearm-fixture.mjs";
import { FakeDamageRoll, formulas } from "./helpers/trick-shot-fixture.mjs";

// #3164: Clear a Path, Raconteur's Reload and Spinning Crush. Feat items are the real pf2e 8.7.2 text
// (tests/fixtures/magus-gunslinger-feat-audit.json); weapons are the real compendium data in the live shape
// (tests/fixtures/gunslinger-firearm-slice.json). Everything runs through the real vocabulary builder and applyAgentDecision.

const AUDIT = JSON.parse(readFileSync(new URL("./fixtures/magus-gunslinger-feat-audit.json", import.meta.url), "utf8")).entries;
const real = (slug) => {
  const e = AUDIT.find((x) => x.slug === slug);
  return {
    id: `id-${slug}`, slug, name: e.name, type: e.type,
    system: { description: { value: e.description }, actionType: { value: e.actionType }, actions: { value: e.actions }, traits: { value: [...e.traits] } },
  };
};
const G = 100;

class Modifier {
  constructor(data) { Object.assign(this, data); }
}

beforeEach(() => {
  installGlobals();
  globalThis.game.pf2e = { Modifier, actions: {} };
  globalThis.ChatMessage = { ...(globalThis.ChatMessage ?? {}), getSpeaker: () => ({}) };
  globalThis.CONFIG.Dice.rolls = [FakeDamageRoll];
  formulas.length = 0;
});
afterEach(() => vi.restoreAllMocks());

const post = (outcome) => globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome } } }, rolls: [{}] });
const asFoe = (c) => ({ id: c.id, name: c.id, hasLineOfSight: true, distanceSquares: Math.abs(c.token.x / G), distanceFeet: Math.abs(c.token.x / G) * 5, token: c.token, actor: c.actor });

function foeAt(id, gx, { size = "med", save = "failure" } = {}) {
  const c = makeCombatant({ id, gx, gy: 0, disposition: 1 });
  c.actor.system.traits = { ...(c.actor.system.traits ?? {}), size: { value: size } };
  c.actor.saves = { reflex: { roll: vi.fn(async () => post(save)) } };
  return c;
}

/** A gunslinger at (0,0) holding `weapons` with the real feat `slug`; the pick is the first vocabulary entry matching `filter`. */
function setup({ slug, weapons, foes = [foeAt("orc", 1)], stack = null, actions = 3, map = 0, lastAction = null, skills = { athletics: { roll: vi.fn() } }, filter = () => true, allies = [], str = 3, classDc = 24 }) {
  const baseType = weapons[0]?.system?.ammo?.baseType ?? "rounds-arquebus";
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons, stack: stack ?? [ammoItem(baseType, 5)], foes: [...foes, ...allies], picks: [], actionsRemaining: actions, feats: [real(slug)],
    strikes: weapons.map(firearmStrike),
  });
  actor.name = "Gunslinger";
  actor.skills = skills;
  actor.classDC = { dc: { value: classDc } };
  actor.system.abilities = { str: { mod: str } };
  actor.system.details = { level: { value: 6 } };
  const all = [gunslinger, ...foes, ...allies];
  combat.combatants = Object.assign(all, { get: (id) => all.find((c) => c.id === id) });
  const ts = turnState(combat);
  ts.mapIncrement = map;
  if (lastAction) ts.lastAction = lastAction;
  const ctx = () => ({ featureCtx: { firearms: firearmFacts(actor) }, gridDistanceFt: 5, demoralizeImmune: () => false, adjacentAllies: allies.length });
  const entries = () => computeGunslingerVocabularyEntries(actor, foes.map(asFoe), actions, ctx());
  const entry = entries().find(filter);
  if (entry) ts.maneuverPicks = [{ type: "feat", slug: entry.slug, targetId: entry.targetId, rationale: "r" }];
  const id = entry ? `feat:${entry.itemId}:${entry.targetId}:${entry.slug}` : null;
  const candidate = entry ? { type: "feat", kind: "gunslinger", gunslingerKind: entry.gunslingerKind, slug: entry.baseSlug, itemId: entry.itemId, weaponId: entry.weaponId, weaponSlug: entry.weaponSlug, targetId: entry.targetId, cost: entry.cost } : null;
  return { gunslinger, combat, actor, entry, entries, id, candidate, foes, allies };
}
/** Applies the pick the way the model does: the candidate the real turn builder made for the picked entry. */
async function decide(s) {
  const candidate = (await getPendingAgentTurn(s.combat)).candidates.find((c) => c.gunslingerKind === s.entry.gunslingerKind);
  if (!candidate) throw new Error(`${s.entry.gunslingerKind} was not a candidate of the real turn`);
  return applyAgentDecision(s.combat, "gs", candidate.id, "r");
}
const direct = (s, over = {}) => executeGunslingerFeat(s.combat, s.gunslinger, { ...s.candidate, ...over });
const arquebus = (over = {}) => liveWeapon("arquebus", { handsHeld: 2, rounds: 0, ...over });
const loadedArquebus = (sys) => liveWeapon("arquebus", { handsHeld: 2, rounds: 1, ...(sys ? { sys: { runes: { potency: 0, property: [], striking: 0, ...sys } } } : {}) });

describe("the pinned feat text", () => {
  it.each(["clear-a-path", "raconteurs-reload", "spinning-crush"])("%s is accepted against the real pack text", (slug) => {
    expect(findGunslingerFeat(real(slug))).toBeTruthy();
  });
  it.each([
    ["clear-a-path", "you don't need a free hand", "you need a free hand"],
    ["raconteurs-reload", "Interact to reload and then", "Interact to reload or"],
    ["spinning-crush", "pushed 10 feet", "pushed 5 feet"],
  ])("%s is rejected when its text drifts", (slug, from, to) => {
    const item = real(slug);
    item.system.description.value = item.system.description.value.replace(from, to);
    expect(item.system.description.value).not.toBe(real(slug).system.description.value);
    expect(findGunslingerFeat(item)).toBeNull();
  });
});

describe("the helpers", () => {
  it("Spinning Crush dice follow the striking rune (live number and slug string) and add only Strength", () => {
    expect([0, 1, 2, 3].map((n) => spinningCrushDice({ system: { runes: { striking: n } } }))).toEqual([4, 6, 8, 10]);
    expect(["striking", "greaterStriking", "majorStriking"].map((n) => spinningCrushDice({ system: { runes: { striking: n } } }))).toEqual([6, 8, 10]);
    expect(spinningCrushDice({ system: {} })).toBe(4);
    expect(spinningCrushDamage({ system: { runes: { striking: 2 } } }, 3).formula).toBe("8d6+3");
    expect(spinningCrushDamage({ system: { runes: { striking: 0 } } }, -2).formula).toBe("4d6-2");
    expect(spinningCrushDamage({ system: { runes: { striking: 1 } } }, 0).formula).toBe("6d6");
  });
  it("the item bonus is the potency rune or a base weapon bonus", () => {
    expect(weaponItemBonus({ system: { runes: { potency: 2 } } })).toBe(2);
    expect(weaponItemBonus({ system: { runes: { potency: 0 }, bonus: { value: 1 } } })).toBe(1);
    expect(weaponItemBonus({ system: {} })).toBe(0);
  });
  it("the Shove's MAP step is the last Strike's own when the last action was a Strike with that weapon, else the turn's", () => {
    const weapon = { id: "w1" };
    const actor = { system: { actions: [{ item: { id: "w1", slug: "arquebus" } }, { item: { id: "w2", slug: "dagger" } }] } };
    const last = (limb, type = "strike") => ({ mapIncrement: 2, lastAction: { type, strike: { limb } } });
    expect(clearAPathMapIncrement(actor, weapon, last("arquebus"))).toBe(1);
    expect(clearAPathMapIncrement(actor, weapon, last("arquebus", "multiStrike"))).toBe(1);
    expect(clearAPathMapIncrement(actor, weapon, last("dagger"))).toBe(2);
    expect(clearAPathMapIncrement(actor, weapon, last("arquebus", "maneuver"))).toBe(2);
    expect(clearAPathMapIncrement(actor, weapon, { mapIncrement: 2, lastAction: null })).toBe(2);
    expect(clearAPathMapIncrement(actor, weapon, { mapIncrement: 0, lastAction: { type: "strike", strike: { limb: "arquebus" } } })).toBe(0);
  });
  it("reloadCompositionOffers never throws on junk", () => {
    expect(reloadCompositionOffers("clearAPath", { actor: null, itemName: "x", foes: [{}] })).toEqual([]);
    expect(reloadCompositionOffers("nonsense", { actor: {}, itemName: "x" })).toEqual([]);
  });
});

describe("Clear a Path", () => {
  const cap = (over = {}) => {
    const weapon = over.weapon ?? arquebus();
    const s = setup({ slug: "clear-a-path", weapons: [weapon], ...over });
    const shove = vi.fn(({ callback }) => callback({ outcome: over.outcome ?? "success" }));
    globalThis.game.pf2e.actions.shove = shove;
    return { ...s, weapon, shove };
  };

  it("is offered for a two-handed firearm with an empty chamber and a foe in reach, at 1 action", () => {
    const s = cap();
    expect(s.entry).toMatchObject({ gunslingerKind: "clearAPath", cost: 1, targetId: "orc", weaponId: s.weapon.id });
  });
  it.each([
    ["a one-handed firearm", () => ({ weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 }) })],
    ["a loaded weapon (nothing to reload)", () => ({ weapon: loadedArquebus() })],
    ["a foe past reach", () => ({ foes: [foeAt("orc", 2)] })],
    ["a foe more than one size larger", () => ({ foes: [foeAt("orc", 1, { size: "huge" })] })],
    ["no Athletics", () => ({ skills: {} })],
    ["no ammunition to reload with", () => ({ stack: [] })],
  ])("is not offered with %s", (_n, over) => {
    expect(cap(over()).entry).toBeUndefined();
  });

  it("Shoves with the weapon (no free hand), adds the item bonus, then reloads; the Shove counts as one attack", async () => {
    const s = cap({ weapon: arquebus({ sys: { runes: { potency: 2, property: [], striking: 0 } } }), map: 0 });
    await decide(s);
    expect(s.shove).toHaveBeenCalledTimes(1);
    const options = s.shove.mock.calls[0][0];
    expect(options.actors).toEqual([s.actor]);
    expect(options.target().actor).toBe(s.foes[0].actor);
    expect(options.modifiers.map((m) => [m.slug, m.type, m.modifier])).toEqual([["clear-a-path-item-bonus", "item", 2]]);
    expect(s.weapon.attach).toHaveBeenCalledTimes(1);
    const ts = turnState(s.combat);
    expect(ts.actionsRemaining).toBe(2);
    expect(ts.mapIncrement).toBe(1);
  });
  it("uses the turn's MAP, and the last ranged Strike's own MAP when the last action was a Strike with the weapon", async () => {
    const turnMap = cap({ map: 2 });
    await direct(turnMap);
    expect(turnMap.shove.mock.calls[0][0].modifiers.map((m) => m.modifier)).toEqual([-10]);
    const afterStrike = cap({ map: 2 });
    turnState(afterStrike.combat).lastAction = { type: "strike", index: 1, strike: { limb: "arquebus", hit: true } };
    await direct(afterStrike);
    expect(afterStrike.shove.mock.calls[0][0].modifiers.map((m) => m.modifier)).toEqual([-5]);
  });
  it("a failed Shove still reloads", async () => {
    const s = cap({ outcome: "failure" });
    expect(await direct(s)).toMatchObject({ performed: true, attacks: 1 });
    expect(s.weapon.attach).toHaveBeenCalledTimes(1);
  });
  it("a Shove with no result spends and reloads nothing", async () => {
    const s = cap();
    globalThis.game.pf2e.actions.shove = vi.fn(({ callback }) => callback({ outcome: null }));
    vi.useFakeTimers();
    const run = direct(s);
    await Promise.resolve();
    expect(await run).toEqual({ performed: false });
    expect(s.weapon.attach).not.toHaveBeenCalled();
    vi.useRealTimers();
  });
  it("is stale when the foe moved out of reach or the weapon was loaded since the offer", async () => {
    const away = cap();
    away.foes[0].token.x = 3 * G;
    expect(await direct(away)).toEqual({ performed: false });
    expect(away.shove).not.toHaveBeenCalled();
    const loaded = cap();
    loaded.weapon.subitems = [ammoItem("rounds-arquebus", 1)];
    expect(await direct(loaded)).toEqual({ performed: false });
    expect(loaded.shove).not.toHaveBeenCalled();
  });
  it("a Shove on a foe with a size gap is refused at execution too", async () => {
    const s = cap();
    s.foes[0].actor.system.traits.size = { value: "grg" };
    expect(await direct(s)).toEqual({ performed: false });
  });
});

describe("Raconteur's Reload", () => {
  const rr = (over = {}) => {
    const weapon = over.weapon ?? liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 0 });
    const s = setup({ slug: "raconteurs-reload", weapons: [weapon], stack: [ammoItem("rounds-flintlock-pistol", 5)], foes: [foeAt("orc", 4)], ...over });
    const order = [];
    weapon.attach.mockImplementation(async (ammo) => { order.push("reload"); ammo.quantity -= 1; });
    const demoralize = vi.fn(({ callback }) => { order.push("demoralize"); callback({ outcome: over.outcome === undefined ? "success" : over.outcome }); });
    globalThis.game.pf2e.actions.demoralize = demoralize;
    return { ...s, weapon, demoralize, order };
  };

  it("is offered at 1 action for an unloaded held firearm and a foe within 30 feet", () => {
    expect(rr().entry).toMatchObject({ gunslingerKind: "raconteursReload", cost: 1, targetId: "orc" });
  });
  it.each([
    ["a loaded weapon", () => ({ weapon: liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }) })],
    ["a foe past 30 feet", () => ({ foes: [foeAt("orc", 7)] })],
    ["no ammunition", () => ({ stack: [] })],
  ])("is not offered with %s", (_n, over) => {
    expect(rr(over()).entry).toBeUndefined();
  });
  it("reloads first, then Demoralizes (Intimidation, no MAP); one action, no attack", async () => {
    const s = rr();
    await decide(s);
    expect(s.order).toEqual(["reload", "demoralize"]);
    expect(s.demoralize.mock.calls[0][0].modifiers).toBeUndefined();
    expect(s.foes[0].actor.increaseCondition).toHaveBeenCalledWith("frightened", { value: 1 });
    const ts = turnState(s.combat);
    expect(ts.actionsRemaining).toBe(2);
    expect(ts.mapIncrement).toBe(0);
  });
  it("a failed Demoralize still reloads", async () => {
    const s = rr({ outcome: "failure" });
    expect(await direct(s)).toMatchObject({ performed: true, attacks: 0 });
    expect(s.weapon.attach).toHaveBeenCalledTimes(1);
    expect(s.foes[0].actor.increaseCondition).not.toHaveBeenCalled();
  });
  it("a target that became immune keeps the reload and tells the GM", async () => {
    const s = rr();
    await s.combat.setFlag("pf2e-dungeon-crawl", "demoralizeImmunity", { gs: { orc: 999999 } });
    const result = await direct(s);
    expect(result).toMatchObject({ performed: true });
    expect(result.results[0].text).toMatch(/cannot be Demoralized now/);
    expect(result.gmNote).toBeTruthy();
    expect(s.weapon.attach).toHaveBeenCalledTimes(1);
    expect(s.demoralize).not.toHaveBeenCalled();
  });
  it("is stale when the foe moved past 30 feet since the offer: nothing is spent", async () => {
    const s = rr();
    s.foes[0].token.x = 8 * G;
    expect(await direct(s)).toEqual({ performed: false });
    expect(s.weapon.attach).not.toHaveBeenCalled();
    expect(s.demoralize).not.toHaveBeenCalled();
  });
  it("is stale when the weapon cannot be reloaded now: nothing is spent", async () => {
    const s = rr();
    s.weapon.subitems = [ammoItem("rounds-flintlock-pistol", 1)];
    expect(await direct(s)).toEqual({ performed: false });
    expect(s.demoralize).not.toHaveBeenCalled();
  });
});

describe("Spinning Crush", () => {
  const sc = (over = {}) => {
    const weapon = over.weapon ?? loadedArquebus();
    const s = setup({ slug: "spinning-crush", weapons: [weapon], foes: [foeAt("orc", 1), foeAt("imp", 1, { save: "success" })], ...over });
    if (s.foes[1]) s.foes[1].token.y = G; // diagonal: still adjacent
    return { ...s, weapon };
  };

  it("is offered at 3 actions for a loaded firearm with an adjacent foe, naming the damage", () => {
    const s = sc({ weapon: loadedArquebus({ striking: 1 }) });
    expect(s.entry).toMatchObject({ gunslingerKind: "spinningCrush", cost: 3, targetId: null });
    expect(s.entry.effectSummary ?? s.entry.summary).toMatch(/6d6\+3/);
  });
  it.each([
    ["an unloaded weapon", () => ({ weapon: arquebus() })],
    ["no adjacent foe", () => ({ foes: [foeAt("orc", 2)] })],
    ["fewer actions than three", () => ({ actions: 2 })],
  ])("is not offered with %s", (_n, over) => {
    expect(sc(over()).entry).toBeUndefined();
  });
  it("is not offered when it would hit as many allies as foes", () => {
    expect(sc({ allies: [foeAt("ally", 1)] , foes: [foeAt("orc", 1)] }).entry).toBeUndefined();
    expect(sc({ allies: [foeAt("ally", 1)] }).entry).toBeTruthy();
  });

  it("the real turn builder withholds it when an adjacent ally would be hit as often as a foe", async () => {
    const offered = async (allies) => {
      const s = sc({ weapon: loadedArquebus(), foes: [foeAt("orc", 1)], allies });
      return (await getPendingAgentTurn(s.combat)).featVocabulary.filter((e) => e.gunslingerKind === "spinningCrush");
    };
    const friend = () => { const c = foeAt("friend", 1); c.disposition = -1; c.token.disposition = -1; return c; };
    expect(await offered([])).toHaveLength(1);
    expect(await offered([friend()])).toHaveLength(0);
  });
  it("spends one round, rolls one damage roll, a basic Reflex save against the class DC for each adjacent creature and pushes a failure 10 feet", async () => {
    const s = sc({ weapon: loadedArquebus({ striking: 1 }) });
    const x0 = s.foes[0].token.x;
    const result = await decide(s);
    expect(s.weapon.consumeAmmo).toHaveBeenCalledTimes(1);
    expect(formulas).toEqual(["(6d6+3)[bludgeoning]"]);
    expect(s.foes[0].actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    const rollArgs = s.foes[0].actor.saves.reflex.roll.mock.calls[0][0];
    expect(rollArgs.dc.value).toBe(24);
    expect(rollArgs.extraRollOptions).toEqual(["area-effect"]);
    expect(s.foes[1].actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(s.foes[0].actor.applyDamage).toHaveBeenCalledTimes(1);
    expect([...s.foes[0].actor.applyDamage.mock.calls[0][0].rollOptions]).toEqual(["area-damage"]);
    expect(s.foes[0].token.x).toBe(x0 + 2 * G); // the failed save is pushed two squares directly away
    expect(s.foes[1].token.y).toBe(G); // the success is not
    const ts = turnState(s.combat);
    expect(ts.actionsRemaining).toBe(0);
    expect(ts.mapIncrement).toBe(0);
  });
  it("hits allies and the dead are skipped", async () => {
    const dead = foeAt("dead", 1);
    dead.isDefeated = true;
    const s = sc({ allies: [foeAt("ally", 1, { save: "success" })], foes: [foeAt("orc", 1), foeAt("imp", 1)] });
    s.combat.combatants.push(dead);
    await direct(s);
    expect(s.allies[0].actor.saves.reflex.roll).toHaveBeenCalledTimes(1);
    expect(dead.actor.saves.reflex.roll).not.toHaveBeenCalled();
  });
  it("is stale, and fires nothing, when the weapon was emptied or nobody is adjacent now", async () => {
    const emptied = sc();
    emptied.weapon.subitems[0].quantity = 0;
    expect(await direct(emptied)).toEqual({ performed: false });
    const alone = sc();
    alone.foes[0].token.x = 4 * G;
    alone.foes[1].token.x = 4 * G;
    expect(await direct(alone)).toEqual({ performed: false });
    expect(alone.weapon.consumeAmmo).not.toHaveBeenCalled();
  });
  it("runs nothing without a readable class DC", async () => {
    const s = sc();
    s.actor.classDC = null;
    expect(await direct(s)).toEqual({ performed: false });
    expect(s.weapon.consumeAmmo).not.toHaveBeenCalled();
  });
});
