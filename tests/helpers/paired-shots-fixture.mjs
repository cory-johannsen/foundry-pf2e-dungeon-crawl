// #2276: shared fixtures for Paired Shots. Real pf2e 8.7.2 data: the feat text (tests/fixtures/paired-shots-real.json, copied
// from packs/pf2e/feats/class/gunslinger/level-4/paired-shots.json) and real one-handed ranged weapons from the firearm slice
// (flintlock pistol, hand crossbow). Two identical pistols share one slug, so the Strikes are told apart by `item.id`.
//
// Live shapes checked against pf2e 8.7.2 (/srv/foundry/data/Data/systems/pf2e/pf2e.mjs, DamageInstance, ~line 1533): a
// damage instance's `componentTotal(flavor)` is a METHOD that throws unless the instance is evaluated, and it already includes
// a critical roll's doubling (deepFindTerms multiplies by the crit group); `critImmuneTotal` is a getter. A plain (compendium
// or hand-built) instance has no `componentTotal`, so its precision reads as 0. Both shapes are produced here.
import { readFileSync } from "node:fs";
import { vi } from "vitest";
import { applyResistancesOnce, combineHits } from "../../scripts/flurry-of-blows-logic.mjs";
import { makeCombatant } from "./feat-execution-fixture.mjs";
import { ammoItem, firearmStrike, gunslingerSetup, liveWeapon, turnState } from "./firearm-fixture.mjs";

export const REAL = JSON.parse(readFileSync(new URL("../fixtures/paired-shots-real.json", import.meta.url), "utf8"));
export { liveWeapon, turnState };

/** The Paired Shots feat item with its real compendium text. */
export function featItem() {
  return { id: "feat-paired-shots", slug: "paired-shots", name: REAL.feat.name, type: REAL.feat.type, system: structuredClone(REAL.feat.system) };
}

/** One damage instance in the live (method) or plain shape. `spec`: { type, total, precision?, persistent? }. */
function instance(spec, live) {
  if (!live) return { type: spec.type, total: spec.total, persistent: !!spec.persistent };
  return {
    type: spec.type, total: spec.total, persistent: !!spec.persistent, _evaluated: true, critImmuneTotal: spec.total,
    componentTotal(flavor) {
      if (!this._evaluated) throw new Error("Component totals may only be accessed from evaluated damage instances");
      return flavor === "precision" ? spec.precision ?? 0 : 0;
    },
  };
}

/** A held DamageRoll stand-in: `instances` in either shape and the roll total. */
export function damageRoll(specs, { live = true } = {}) {
  const instances = specs.map((s) => instance(s, live));
  return { instances, total: instances.reduce((sum, i) => sum + i.total, 0), options: { bypass: undefined, showBreakdown: false }, formula: JSON.stringify(specs) };
}

/** The system's DamageRoll class as the module builds the combined roll with it: parses the formula the module writes
 * (`{(main + p[precision] + s[splash])[type], n[type], n[persistent,type]}`) into one instance per term. */
export class FakeDamageRoll {
  constructor(formula, data, options) {
    this.formula = formula;
    this.options = options ?? {};
    this.instances = [];
  }
  async evaluate() {
    const body = this.formula.replace(/^\{/, "").replace(/\}$/, "");
    this.instances = body.split(", ").map((term) => {
      let m = /^\((-?\d+)(?: \+ (\d+)\[precision\])?(?: \+ (\d+)\[splash\])?\)\[(\w+)\]$/.exec(term);
      if (m) {
        const [main, precision, splash] = [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)];
        return { type: m[4], total: main + precision + splash, persistent: false, componentTotal: (f) => (f === "precision" ? precision : f === "splash" ? splash : 0) };
      }
      m = /^(-?\d+)\[persistent,(\w+)\]$/.exec(term);
      if (m) return { type: m[2], total: Number(m[1]), persistent: true, componentTotal: () => 0 };
      m = /^(-?\d+)\[(\w+)\]$/.exec(term);
      if (!m) throw new Error(`FakeDamageRoll cannot parse ${term}`);
      return { type: m[2], total: Number(m[1]), persistent: false, componentTotal: () => 0 };
    });
    this.total = this.instances.reduce((s, i) => s + i.total, 0);
    return this;
  }
}
Object.defineProperty(FakeDamageRoll, "name", { value: "DamageRoll" });

export const attackRoll = (total = 20, natural = 12) => ({ total, dice: [{ faces: 20, results: [{ result: natural, active: true }] }] });

/** Two loaded one-handed pistols (identical, one slug), or the given weapons. */
export const twoPistols = () => [liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 }), liveWeapon("flintlock-pistol", { handsHeld: 1, rounds: 1 })];

/**
 * A Gunslinger at (0,0) with the feat, `weapons` (default two identical loaded pistols) and foes at (2,0) etc. Each Strike's
 * variant roll is scripted to its own outcome; its damage() / critical() return the scripted DamageRoll stand-ins.
 *
 * `outcomes`: one per Strike. `damage`: per Strike `{ normal: [specs], crit: [specs] }` (defaults 6 piercing / 12).
 * `foes`: `{ id, gx, hp, resistances, weaknesses }`.
 */
export function psSetup({
  weapons = twoPistols(), outcomes = ["success", "success"], damage = null, live = true, actions = 3, mapIncrement = 0,
  foes = [{ id: "orc", gx: 2, hp: 100 }], withFeat = true, feat = featItem(), picks = [],
} = {}) {
  const rolled = [];
  const strikes = weapons.map((w, i) => {
    const st = firearmStrike(w);
    st.variants.forEach((variant, v) => {
      variant.roll = vi.fn(async (args) => {
        rolled.push({ index: i, weaponId: w.id, variant: v, args });
        globalThis.game.messages.contents.push({ flags: { pf2e: { context: { outcome: outcomes[i] } } }, rolls: [attackRoll()] });
        if (w.system.range) await w.consumeAmmo();
      });
    });
    const d = damage?.[i] ?? {};
    st.damage = vi.fn(async () => damageRoll(d.normal ?? [{ type: "piercing", total: 6 }], { live }));
    st.critical = vi.fn(async () => damageRoll(d.crit ?? [{ type: "piercing", total: 12 }], { live }));
    return st;
  });
  const foeCombatants = foes.map((f) => {
    const c = makeCombatant({ id: f.id, gx: f.gx, gy: 0, disposition: 1 });
    c.initiative = 5;
    c.actor.name = f.id;
    c.actor.attributes = { hp: { value: f.hp ?? 100, temp: 0 }, resistances: f.resistances ?? [], immunities: f.immunities ?? [] };
    c.actor.system.attributes.hp = { value: f.hp ?? 100, max: f.hp ?? 100 };
    c.actor.applied = [];
    c.actor.applyDamage = vi.fn(async (args) => {
      const combined = combineHits([(args.damage.instances ?? []).map((i) => ({ type: i.type, total: i.total, persistent: !!i.persistent }))]);
      c.actor.applied.push(applyResistancesOnce(combined, { resistances: f.resistances ?? [], weaknesses: f.weaknesses ?? [] }));
    });
    return c;
  });
  const { gunslinger, combat, actor } = gunslingerSetup({
    weapons, stack: [ammoItem(weapons[0].system.ammo?.baseType ?? "rounds-flintlock-pistol", 5)], foes: foeCombatants, picks, actionsRemaining: actions,
    feats: withFeat ? [feat] : [], strikes,
  });
  actor.name = "Gunslinger";
  actor.level = 8;
  globalThis.CONFIG.Dice.rolls = [FakeDamageRoll];
  globalThis.game.userId = "u1";
  turnState(combat).mapIncrement = mapIncrement;
  return { gunslinger, combat, actor, weapons, strikes, rolled, foes: foeCombatants, feat };
}
