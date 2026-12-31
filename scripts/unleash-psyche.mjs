/**
 * #2845: Tisbah's two Unleash Psyche texts (pf2e 8.7.2, pfs-season-5-bestiary; free action, no traits, no frequency). Trigger "Tisbah's starts her turn
 * with half or less Hit Points remaining". Level 2: "surrounded by a swirl of psychic energy ... gaining a +2 status bonus to damage when casting
 * telekinetic projectile or telekinetic rend. This effect remains for 2 rounds or until Tisbah is Unconscious". Level 4 (3-4): "She deals 2d6 force damage
 * to all creatures in a 20-foot emanation (DC 21 Reflex save) and is Stunned 1. She gains a +4 status bonus ...".
 *
 * The reviewed rows (data/npc-trigger-abilities.json, `psyche`) pin each text by `descriptionHash`. This file is the pure part: the row's validator, the
 * gate, the option builder for the own-event collector and the module-built effect; the execution is the `unleashPsyche` executor of
 * turn-start-feat-trigger.mjs, which runs `executeUnleashPsyche` here. The save names no `basic` and lists no degrees, so by the rules' reading of a
 * save with a single stated effect a failure or critical failure takes the 2d6 force damage in full and a success or critical success takes none.
 * #2388: this file never imports the combat core; the core's collaborators arrive as `deps`.
 */
import { onceRoll } from "./area-damage-once.mjs"; // #4485
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2905

const MODULE_ID = "pf2e-dungeon-crawl";
export const PSYCHE_SLUG = "unleash-psyche";
export const PSYCHE_SPELL_SLUGS = Object.freeze(["telekinetic-projectile", "telekinetic-rend"]);
const FLAG_ENDS_UNCONSCIOUS = "endsWhenUnconscious";
const SAVE_STATS = ["fortitude", "reflex", "will"];

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

/** Problems with a row's `psyche` block (mirrors the schema): `{ bonus: 2|4, damage?: { formula, type, feet, save: { stat, dc } }, selfCondition?: { slug, value } }`. */
export function psycheProblems(psy) {
  const p = [];
  if (!isObj(psy)) return ["psyche must be an object"];
  noExtra(psy, ["bonus", "damage", "selfCondition"], "psyche", p);
  if (![2, 4].includes(psy.bonus)) p.push("psyche.bonus must be 2 or 4");
  if (psy.damage !== undefined) {
    const d = psy.damage;
    if (!isObj(d)) p.push("psyche.damage must be an object");
    else {
      noExtra(d, ["formula", "type", "feet", "save"], "psyche.damage", p);
      if (!/^\d+d\d+$/.test(String(d.formula))) p.push("psyche.damage.formula must be dice like 2d6");
      if (typeof d.type !== "string" || !d.type) p.push("psyche.damage.type required");
      if (!posInt(d.feet)) p.push("psyche.damage.feet must be a positive integer");
      if (!isObj(d.save)) p.push("psyche.damage.save must be an object");
      else {
        noExtra(d.save, ["stat", "dc"], "psyche.damage.save", p);
        if (!SAVE_STATS.includes(d.save.stat)) p.push("psyche.damage.save.stat must be fortitude, reflex or will");
        if (!posInt(d.save.dc)) p.push("psyche.damage.save.dc must be a positive integer");
      }
    }
  }
  if (psy.selfCondition !== undefined) {
    const c = psy.selfCondition;
    if (!isObj(c)) p.push("psyche.selfCondition must be an object");
    else {
      noExtra(c, ["slug", "value"], "psyche.selfCondition", p);
      if (typeof c.slug !== "string" || !c.slug) p.push("psyche.selfCondition.slug required");
      if (!posInt(c.value)) p.push("psyche.selfCondition.value must be a positive integer");
    }
  }
  return p;
}

/** The Trigger: "starts her turn with half or less Hit Points remaining". False for a creature with no numeric HP. */
export function psycheGate(actor) {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || typeof hp.value !== "number" || typeof hp.max !== "number" || !(hp.max > 0)) return false;
  return hp.value <= hp.max / 2;
}

/** The module-built effect: a +`bonus` status modifier to the damage of the two named spells, 2 rounds, ending at the start of her turn. It also ends
 * when she becomes Unconscious (flagged for `handleUnconsciousCreated`). The pack has no effect item for this ability. */
export function buildPsycheEffect(entry, item) {
  const bonus = entry.psyche.bonus;
  return withModuleEndsWithCombat({ // #2905: 2 rounds, turn-start
    type: "effect",
    name: "Effect: Unleash Psyche",
    img: item?.img ?? "icons/svg/aura.svg",
    system: {
      slug: PSYCHE_SLUG,
      description: { value: `<p>A swirl of psychic energy: +${bonus} status bonus to damage when casting telekinetic projectile or telekinetic rend.</p>` },
      duration: { value: 2, unit: "rounds", expiry: "turn-start", sustained: false },
      rules: PSYCHE_SPELL_SLUGS.map((slug) => ({ key: "FlatModifier", selector: "spell-damage", type: "status", value: bonus, predicate: [`item:slug:${slug}`] })),
    },
    flags: { [MODULE_ID]: { unleashPsyche: true, [FLAG_ENDS_UNCONSCIOUS]: true } },
  });
}

/** The one option Unleash Psyche offers `reactor` for the `turnStart` event: the matched reviewed `entry` (a `psyche` row for this trigger) and the gate. */
export function unleashPsycheOptions({ reactor, def, item, trigger, ctx = {} }, entry) {
  if (!entry?.psyche || entry.trigger !== trigger || !psycheGate(reactor?.actor)) return [];
  return [{ reactor, def, ctx: { ...ctx, trigger, item, entry } }];
}

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const FULL_DAMAGE_OUTCOMES = new Set(["failure", "criticalFailure"]);

/**
 * Runs Unleash Psyche. Re-reads everything now: a row that no longer matches, a gate that no longer holds (Tisbah above half HP) or a defeated Tisbah
 * returns `{ performed: false }`. The (3-4) row rolls the save for every creature in the emanation (allies too, never Tisbah): a failure or critical
 * failure takes the damage in full, a success or critical success none (the text names no basic save). Then Stunned 1 on Tisbah, then the effect: an
 * earlier Unleash Psyche effect is deleted first, so a repeat use replaces it rather than stacking.
 * `deps`: emanation(combat, reactor, feet) -> { allies, enemies }, rollSave(reactor, target, item, descriptor), applyFullDamage(roll, target, reactor),
 * applyCondition(combat, target, condition, { source }), postUsage(item). `applyFullDamage` also defeats a creature taken to 0 HP.
 */
export async function executeUnleashPsyche({ combat, reactor, item, entry }, deps) {
  const noop = { performed: false };
  if (!reactor?.actor || reactor.isDefeated || !entry?.psyche || !psycheGate(reactor.actor)) return noop;
  const psy = entry.psyche;
  const lines = [];
  const notes = [];
  if (psy.damage) {
    const feet = psy.damage.feet;
    const { allies = [], enemies = [] } = deps.emanation(combat, reactor, feet) ?? {};
    const DamageRoll = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
    const descriptor = { save: psy.damage.save.stat, dc: psy.damage.save.dc, traits: item?.system?.traits?.value ?? [], rollOptions: [] };
    // #4485: ONE damage roll for the emanation (owner ruling), made when the first creature takes full damage; each creature saves separately
    const sharedRoll = onceRoll(async () => {
      const r = new DamageRoll(`(${psy.damage.formula})[${psy.damage.type}]`);
      await r.evaluate();
      return r;
    });
    for (const target of [...allies, ...enemies]) {
      try {
        const outcome = await deps.rollSave(reactor, target, item, descriptor);
        if (!outcome) {
          notes.push(`${nameOf(target)}: no ${psy.damage.save.stat} save result; apply ${psy.damage.formula} ${psy.damage.type} by hand if it fails`);
          continue;
        }
        if (!FULL_DAMAGE_OUTCOMES.has(outcome)) continue;
        const roll = await sharedRoll();
        if (!roll) {
          notes.push(`${nameOf(target)}: the ${psy.damage.formula} ${psy.damage.type} roll failed; apply it by hand`);
          continue;
        }
        await deps.applyFullDamage(roll, target, reactor, item);
        lines.push(nameOf(target));
      } catch (err) {
        console.error(`${MODULE_ID} | #2845: ${item?.name} against ${nameOf(target)} failed:`, err?.message ?? err);
        notes.push(`${nameOf(target)}: ${item?.name} failed (${err?.message ?? err}); resolve it by hand`);
      }
    }
  }
  if (psy.selfCondition) {
    try {
      await deps.applyCondition(combat, reactor, { slug: psy.selfCondition.slug, value: psy.selfCondition.value, durationSeconds: null }, { source: reactor });
    } catch (err) {
      console.error(`${MODULE_ID} | #2845: ${psy.selfCondition.slug} on ${nameOf(reactor)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(reactor)}: could not apply ${psy.selfCondition.slug} ${psy.selfCondition.value} (${err?.message ?? err}); apply it by hand`);
    }
  }
  try {
    const old = Array.from(reactor.actor.itemTypes?.effect ?? []).filter((e) => e?.slug === PSYCHE_SLUG || e?.flags?.[MODULE_ID]?.unleashPsyche === true).map((e) => e.id);
    if (old.length) await reactor.actor.deleteEmbeddedDocuments("Item", old);
    await reactor.actor.createEmbeddedDocuments("Item", [buildPsycheEffect(entry, item)]);
  } catch (err) {
    console.error(`${MODULE_ID} | #2845: the Unleash Psyche effect failed:`, err?.message ?? err);
    notes.push(`${nameOf(reactor)}: could not create the +${psy.bonus} spell damage effect (${err?.message ?? err}); apply it by hand`);
  }
  await deps.postUsage(item);
  const hit = psy.damage ? (lines.length ? `; ${psy.damage.formula} ${psy.damage.type} damage to ${lines.join(", ")}` : "; nobody took damage") : "";
  return {
    performed: true, tone: "success",
    text: `unleashes a swirl of psychic energy${hit}${psy.selfCondition ? `; ${nameOf(reactor)} is ${psy.selfCondition.slug} ${psy.selfCondition.value}` : ""}; +${psy.bonus} status bonus to telekinetic projectile and telekinetic rend damage for 2 rounds`,
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

/** createItem (active GM only): a creature that becomes Unconscious loses its Unleash Psyche effect ("until Tisbah is Unconscious"). Never throws. */
export async function handleUnconsciousCreated(item, deps = {}) {
  try {
    if (!deps.isActiveGm?.()) return;
    if (item?.type !== "condition" || item.slug !== "unconscious") return;
    const actor = item.parent;
    if (!actor || typeof actor.deleteEmbeddedDocuments !== "function") return;
    const ids = Array.from(actor.itemTypes?.effect ?? []).filter((e) => e?.flags?.[MODULE_ID]?.[FLAG_ENDS_UNCONSCIOUS] === true).map((e) => e.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
  } catch (err) {
    console.error(`${MODULE_ID} | #2845: ending Unleash Psyche at Unconscious failed:`, err?.message ?? err);
  }
}

/** Registers the createItem hook (module.mjs, through safeRegister). `deps.isActiveGm` is the live world's active-GM test (injected: this file never
 * imports combat-primitives.mjs, which imports npc-own-event.mjs, which imports this file). */
export function registerUnleashPsycheHooks(hooks, deps) {
  hooks.on("createItem", (item) => handleUnconsciousCreated(item, { isActiveGm: deps.isActiveGm }));
}
