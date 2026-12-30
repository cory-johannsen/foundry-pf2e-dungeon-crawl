// #4328: the shared harness of the real-driver tests for the wired applyBasicSaveDamage callers (#4318).
// It builds an enemy attacker, an opposing defender, a same-side ally and an Iron Command-type reactor on the LIVE shapes (a Combat with getFlag, a Combatant that
// knows its Combat, unlinked tokens with a disposition and their own synthetic actor), installs spies on the #4236 damage-reaction seam and asserts what a caller did.
import { readFileSync } from "node:fs";
import { vi, expect } from "vitest";
import { setDamageReactionsCore } from "../../scripts/damage-reactions.mjs";

/** The wired rows of docs/basic-save-damage-reaction-inventory.md as "file n" keys (`wire` and `wire (pass attacker)`). */
export function wiredRows(md = readFileSync(new URL("../../docs/basic-save-damage-reaction-inventory.md", import.meta.url), "utf8")) {
  return md.split("\n").filter((l) => /^\|\s*[\w.-]+\.mjs\s*\|/.test(l)).map((l) => l.split("|").map((x) => x.trim())).filter((c) => /^wire\b/.test(c[4])).map((c) => `${c[1]} ${c[2]}`);
}
export const WIRED_ROWS = wiredRows();

const hpOf = (value = 60) => ({ value, max: value, temp: 0 });
export function actorOf(id, type = "npc", over = {}) {
  return { id, uuid: `Actor.${id}`, name: id, type, flags: {}, items: [], system: { attributes: { hp: hpOf() }, traits: { value: [] } }, applyDamage: vi.fn(async () => {}), ...over };
}
export function tokenOf(id, disposition, over = {}) {
  return { id: `tok-${id}`, x: 0, y: 0, width: 1, height: 1, disposition, uuid: `Scene.s.Token.${id}`, getFlag: () => undefined, setFlag: vi.fn(async () => {}), ...over };
}
export function combatantOf(id, disposition, { type = "npc", at = [0, 0] } = {}) {
  const c = { id, name: id, isDefeated: false, actor: actorOf(id, type), token: tokenOf(id, disposition, { x: at[0] * 100, y: at[1] * 100 }), getFlag: () => undefined };
  return c;
}
export function combatOf(...cs) {
  const combat = { id: "cb", round: 1, turn: 0, scene: { id: "s1", grid: { size: 100, distance: 5 } }, combatants: cs, getFlag: () => undefined, setFlag: vi.fn(async () => {}) };
  for (const c of cs) c.combat = combat; // live: a Combatant knows its Combat
  return combat;
}

/** Spies on the damage-reaction seam: asking the reaction is `resolveAllyProtection`, applying the surviving damage `applyDamageWithProtection`. */
export function installReactionSpies() {
  const spies = {
    resolveAllyProtection: vi.fn(async () => ({})),
    applyDamageWithProtection: vi.fn(async (actor, args) => actor.applyDamage(args)),
  };
  setDamageReactionsCore(spies);
  return spies;
}
export const uninstallReactionSpies = () => setDamageReactionsCore(null);

/** The defender's damage actor's spy (the one `applyDamage` runs on). */
const damageSpy = (target) => target.actor.applyDamage;

/** The reaction was asked ONCE with this attacker and target, and the target's applyDamage ran once with the plain call's args. */
export function expectOfferedOnce(spies, { attacker, target, args = {} }) {
  expect(spies.resolveAllyProtection, "the damaged creature's reaction is asked once").toHaveBeenCalledTimes(1);
  const call = spies.resolveAllyProtection.mock.calls[0];
  expect(call[1], "the enemy attacker").toBe(attacker);
  expect(call[2], "the damaged target").toBe(target);
  expect(spies.applyDamageWithProtection).toHaveBeenCalledTimes(1);
  expect(damageSpy(target), "the damage lands once").toHaveBeenCalledTimes(1);
  expect(damageSpy(target).mock.calls[0][0]).toMatchObject({ token: target.token, ...args });
  expect(damageSpy(target).mock.calls[0][0].damage, "the roll rides unchanged").toBeDefined();
}

/** The reaction was never asked and the target's applyDamage ran once, plainly. */
export function expectPlainOnce(spies, { target }) {
  expect(spies.resolveAllyProtection, "no reaction for this pairing").not.toHaveBeenCalled();
  expect(damageSpy(target), "the damage lands once").toHaveBeenCalledTimes(1);
}

/**
 * The default world: `attacker` (npc, side -1) and `defender` (side 1) with `ally` (side -1) and `reactor` (side 1, the defender's Iron Command holder).
 * `sameSide` makes the defender the attacker's own side. `install()` also installs the reaction spies.
 */
export function makeReactionWorld({ sameSide = false, attackerType = "npc" } = {}) {
  const attacker = combatantOf("attacker", -1, { type: attackerType, at: [0, 0] });
  const defender = combatantOf("defender", sameSide ? -1 : 1, { at: [1, 0] });
  const ally = combatantOf("ally", -1, { at: [0, 1] });
  const reactor = combatantOf("reactor", sameSide ? -1 : 1, { at: [2, 0] });
  const combat = combatOf(attacker, defender, ally, reactor);
  combat.combatants.get = (id) => combat.combatants.find((c) => c.id === id);
  const world = {
    combat, attacker, defender, ally, reactor, spies: null,
    install() { world.spies = installReactionSpies(); return world.spies; },
    uninstall: uninstallReactionSpies,
    expectOfferedOnce: (args) => expectOfferedOnce(world.spies, { attacker, target: defender, args }),
    expectPlainOnce: () => expectPlainOnce(world.spies, { target: defender }),
  };
  return world;
}
