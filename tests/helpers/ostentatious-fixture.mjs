// #2277: shared fixtures for Ostentatious Reload and the dropped-weapon loot token. Real pf2e 8.7.2 data
// (tests/fixtures/ostentatious-reload-real.json, copied verbatim from packs/pf2e: feats/class/gunslinger/level-4/ostentatious-reload,
// equipment/flintlock-pistol, equipment/rounds-flintlock-pistol), on top of the firearm fixture's live-shaped weapons.
//
// Two shapes where the code branches: a plain compendium item (`system.equipped` absent or `{ carryType, handsHeld }`, the items
// as an Array) and the live prepared item (`handsHeld` getter, `subitems`, `isAmmoFor`, `attach`, `consumeAmmo`).
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { makeCombatant } from "./feat-execution-fixture.mjs";
import { ammoItem, gunslingerSetup, liveWeapon, turnState } from "./firearm-fixture.mjs";

export const REAL = JSON.parse(readFileSync(new URL("../fixtures/ostentatious-reload-real.json", import.meta.url), "utf8"));
export { ammoItem, liveWeapon, turnState };
export const MODULE_ID = "pf2e-dungeon-crawl";

/** The Ostentatious Reload feat item with its real compendium text. */
export function featItem() {
  return { id: "feat-ostentatious-reload", slug: "ostentatious-reload", name: REAL.feat.name, type: REAL.feat.type, system: structuredClone(REAL.feat.system) };
}

let seq = 0;
/** A live-shaped flintlock pistol carrying the real compendium image, loaded with `rounds` rounds. */
export function pistol({ rounds = 0, carryType = "held", handsHeld = 1, name = null, sys = null } = {}) {
  const w = liveWeapon("flintlock-pistol", { carryType, handsHeld, rounds, sys });
  w.id = `pistol${++seq}`;
  w.img = REAL.pistol.img;
  if (name) w.name = name;
  return w;
}

/** The degree numbers `rollSkillAgainstDc` maps (0 critical failure .. 3 critical success). */
export const DEGREE_NUMBER = { criticalFailure: 0, failure: 1, success: 2, criticalSuccess: 3 };

/** A Performance statistic whose roll returns the scripted degrees in turn (the last repeats); `calls` records the arguments. */
export function performanceStat(degrees = ["success"], total = 20) {
  const calls = [];
  return {
    calls,
    roll: vi.fn(async (args) => {
      calls.push(args);
      const degree = degrees[Math.min(calls.length - 1, degrees.length - 1)];
      return { degreeOfSuccess: DEGREE_NUMBER[degree], total };
    }),
  };
}

/**
 * A Gunslinger (level `level`) holding `weapons` (default two flintlock pistols, one loaded one empty) with `stack` ammo in the
 * pack, the real Ostentatious Reload feat and a Performance statistic that rolls `degrees`.
 */
export function osSetup({
  weapons = [pistol({ rounds: 1 }), pistol({ rounds: 0 })], stack = [ammoItem("rounds-flintlock-pistol", 5)], actions = 3, withFeat = true,
  feat = featItem(), degrees = ["success"], performance = true, level = 10, picks = [], foeGx = 2,
} = {}) {
  const foe = makeCombatant({ id: "orc", gx: foeGx, gy: 0, disposition: 1 });
  foe.initiative = 5;
  const { gunslinger, combat, actor } = gunslingerSetup({ weapons, stack, foes: [foe], picks, actionsRemaining: actions, feats: withFeat ? [feat] : [] });
  actor.name = "Gunslinger";
  actor.level = level;
  actor.system.details = { level: { value: level } };
  const perf = performanceStat(degrees);
  if (performance) actor.skills = { performance: perf };
  gunslinger.initiative = 17;
  combat.started = true;
  return { gunslinger, combat, actor, weapons, stack, feat, perf, foe };
}
