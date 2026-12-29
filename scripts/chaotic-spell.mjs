/**
 * #2163: Chaotic Spell (level 8 spellshape, pf2e 8.7.2): "If the next action you use is to Cast a Spell that deals acid, cold,
 * electricity, fire, or sonic damage, roll a d6. The spell's damage type changes to the type below associated with the result of
 * the roll, and each creature who is damaged by the spell takes the listed additional effect."
 *
 * This file holds the pure rules (the d6 row, the damage retype, the effect plan, the card line) and, below them, the Foundry-side
 * steps behind a `core` deps bag (`CHAOTIC_CORE` in dungeon-combat.mjs). It never imports dungeon-combat.mjs. The reviewed table and
 * the pinned feat text are in spellshape-pending.mjs / spellshape-state.mjs.
 */
import { CHAOTIC_FROM } from "./spellshape-pending.mjs";
import { rollForActor } from "./roll-for-actor.mjs"; // #2863: physical dice for a player-owned caster
import { createCopiesOnEachSegment } from "./troop-segments.mjs"; // #3479
import { withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #3507

const MODULE_ID = "pf2e-dungeon-crawl";
const warn = (what, err) => console.warn(`${MODULE_ID} | #2163: ${what}:`, err?.message ?? err);

/** The reading of "Deafened for 2 rounds": a round is 6 seconds (the same unit the Dizzying Spell rider uses). */
const DEAFENED_SECONDS_PER_ROUND = 6;

/** The row of `table` for a d6 result, or null for anything but the integers 1 to 6. */
export function rowFor(table, d6) {
  if (!Array.isArray(table) || !Number.isInteger(d6) || d6 < 1 || d6 > 6) return null;
  return table.find((r) => r?.roll === d6) ?? null;
}

/** Whether a damage instance (`{ type, persistent, precision }`) is retyped: its type is one of `from` and it is neither a persistent
 * nor a precision part (the table retypes the spell's own damage types, not a persistent or precision rider). */
export const isRetypable = (instance, from = CHAOTIC_FROM) => !!instance && from.includes(instance.type) && !instance.persistent && !instance.precision;

/** The instances with each retypable one taking the row's type. Order, dice, formula and totals are untouched; the input is not mutated. */
export function retypeInstances(instances, row, from = CHAOTIC_FROM) {
  return (instances ?? []).map((i) => (row && isRetypable(i, from) ? { ...i, type: row.type } : i));
}

/**
 * The added effect of a row as a plain description the executor runs: `{ kind: "condition", slug, value, durationSeconds? | until? }`,
 * `{ kind: "speedPenalty", feet, effectUuid }`, `{ kind: "persistent", type, formula }` or `{ kind: "none" }`. Persistent fire is a flat
 * number equal to the cast rank ("persistent fire damage equal to the spell's rank" gives no dice); an unreadable rank gives `none`.
 */
export function effectPlan(row, { castRank } = {}) {
  const e = row?.effect;
  switch (e?.kind) {
    case "condition":
      return {
        kind: "condition", slug: e.slug, value: e.value ?? null,
        ...(e.until ? { until: e.until } : {}),
        ...(e.durationRounds ? { durationSeconds: e.durationRounds * DEAFENED_SECONDS_PER_ROUND } : {}),
      };
    case "speedPenalty":
      return { kind: "speedPenalty", feet: e.feet, effectUuid: e.effectUuid };
    case "persistent":
      return Number.isInteger(castRank) && castRank >= 1 ? { kind: "persistent", type: e.type, formula: `${castRank}[persistent,${e.type}]` } : { kind: "none" };
    default:
      return { kind: "none" };
  }
}

/** The card line: the d6, the resulting type and, for a target, what it took (`applied` null/empty: it took no damage, so no effect). */
export function chaoticLine({ roll, row, target = null, applied = null } = {}) {
  const head = `Chaotic Spell: d6 ${roll}, damage becomes ${row?.type ?? "unchanged"}`;
  if (!target) return head;
  return applied ? `${head}; ${target}: ${applied}` : `${head}; ${target}: no added effect (took no damage)`;
}

// --- the Foundry-side steps -------------------------------------------------------------------------------------------

/** A creature's hit points plus temporary hit points (live: `system.attributes.hp` `{ value, max, temp }` numbers), or null when unreadable. */
export function hpTotal(actor) {
  const hp = actor?.system?.attributes?.hp;
  const value = Number(hp?.value);
  if (!Number.isFinite(value)) return null;
  const temp = Number(hp?.temp ?? 0);
  return value + (Number.isFinite(temp) ? temp : 0);
}

const tokensOf = (flavor) => String(flavor ?? "").split(",").map((t) => t.trim()).filter(Boolean);
const swapWord = (text, from, to) => (typeof text === "string" ? text.replace(new RegExp(`(?<![a-z])${from}(?![a-z])`, "g"), to) : text);
/** Rewrites every `flavor` and `formula` string of an instance's JSON subtree, `from` type to `to` type. */
function swapTypeIn(node, from, to) {
  if (Array.isArray(node)) return node.forEach((n) => swapTypeIn(n, from, to));
  if (!node || typeof node !== "object") return;
  for (const [k, v] of Object.entries(node)) {
    if ((k === "flavor" || k === "formula") && typeof v === "string") node[k] = swapWord(v, from, to);
    else swapTypeIn(v, from, to);
  }
}

/**
 * Pure: the JSON of a DamageRoll (`roll.toJSON()`: an InstancePool of DamageInstance rolls, each type derived by the system from its
 * `options.flavor`) with every retypable instance rewritten to the row's type, in the instance's flavor, formula and term flavors, in the
 * pool's own term list and in the roll's formula. Dice results and totals are untouched. Returns `{ json, changed: Set<index> }`; the
 * input is not mutated. A persistent, bleed or precision part is never retyped.
 */
export function retypeRollJson(json, row, from = CHAOTIC_FROM) {
  const out = JSON.parse(JSON.stringify(json));
  const changed = new Set();
  const pool = (out?.terms ?? []).find((t) => t?.class === "InstancePool" && Array.isArray(t.rolls));
  if (!pool || !row) return { json: out, changed };
  const original = Array.isArray(pool.terms) ? [...pool.terms] : null;
  pool.rolls.forEach((instance, i) => {
    const tokens = tokensOf(instance?.options?.flavor);
    const descriptor = { type: tokens.find((t) => from.includes(t)) ?? null, persistent: tokens.includes("persistent") || tokens.includes("bleed"), precision: tokens.includes("precision") };
    if (!isRetypable(descriptor, from)) return;
    if (descriptor.type !== row.type) {
      swapTypeIn(instance, descriptor.type, row.type);
      if (original) pool.terms[i] = instance.formula;
    }
    changed.add(i);
  });
  if (original && typeof out.formula === "string" && out.formula === `{${original.join(",")}}`) out.formula = `{${pool.terms.join(",")}}`;
  return { json: out, changed };
}

/**
 * The roll with its retypable parts retyped (mechanism (a), checked against the system source and a live in-memory round trip of an
 * unevaluated roll: `toJSON`, edit each instance's flavor, `DamageRoll.fromData`, which re-derives each instance's type from its flavor).
 * The rebuilt roll is verified (the instance types, the total) and the original returned, with a warning, on any difference or error.
 * The dice are never re-rolled.
 */
export function retypeRoll(roll, row, from = CHAOTIC_FROM) {
  try {
    const before = roll.instances.map((i) => i.type);
    const { json, changed } = retypeRollJson(roll.toJSON(), row, from);
    if (!changed.size) return roll;
    const back = roll.constructor.fromData(json);
    const expected = before.map((t, i) => (changed.has(i) ? row.type : t));
    const types = back.instances.map((i) => i.type);
    if (types.length !== expected.length || types.some((t, i) => t !== expected[i])) throw new Error(`rebuilt types ${types.join(",")} differ from ${expected.join(",")}`);
    if (back.total !== roll.total) throw new Error(`rebuilt total ${back.total} differs from ${roll.total}`);
    return back;
  } catch (err) {
    warn("could not retype the damage, the spell keeps its own type", err);
    return roll;
  }
}

/** Rolls the cast's one d6 (lazily, the first time a target's damage is shaped) and stores the row. A failure is stored too, so it is not retried per target. */
async function rollRow(chaotic, combatant, core) {
  chaotic.row = null;
  const d6 = await core.rollD6(combatant);
  const row = rowFor(chaotic.table, d6);
  if (!row) throw new Error(`the d6 gave ${d6}`);
  chaotic.d6 = d6;
  chaotic.row = row;
}

/**
 * The damage seam: called with a target's damage roll just before it is applied. Rolls the cast's d6 once (the first call of the cast,
 * stored on the shared `castOptions.chaotic`), records the target's HP plus temp HP, and returns the roll retyped. Without
 * `castOptions.chaotic`, with no roll, or on any failure it returns the roll it was given (a warning for a failure). Never throws.
 */
export async function shapeDamageRoll(roll, { castOptions, combatant, target, spell, core } = {}) {
  const chaotic = castOptions?.chaotic;
  if (!chaotic || !roll) return roll;
  try {
    if (chaotic.row === undefined) await rollRow(chaotic, combatant, core);
  } catch (err) {
    warn("the Chaotic Spell d6 failed, the damage keeps its type", err);
    return roll;
  }
  try {
    const hp = hpTotal(target?.actor);
    if (hp !== null && target?.id != null) (chaotic.hpBefore ??= {})[target.id] = hp;
  } catch (err) {
    warn(`could not read ${target?.name}'s HP`, err);
  }
  return chaotic.row ? retypeRoll(roll, chaotic.row, chaotic.from ?? CHAOTIC_FROM) : roll;
}

const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const SOURCE = Object.freeze({ name: "Chaotic Spell" }); // the `item` an applied condition's expiry record names

/** One condition through the shared timed-condition path (the Dizzying Spell rider's), flagged with the source family (#1784). */
function degreeFor(plan) {
  const duration = plan.until === "casterNextTurnEnd" ? "actorNextTurnEnd" : plan.durationSeconds;
  return { none: false, conditions: [{ slug: plan.slug, value: plan.value, ...(duration !== undefined ? { durationSeconds: duration } : {}), sourceFamily: "chaotic-spell" }], immuneSeconds: null, penalties: [] };
}

/**
 * The effect seam: called after a target's damage was applied. Gives the creature the rolled row's added effect when the spell lost it
 * hit points (HP plus temp HP below what `shapeDamageRoll` recorded); a creature that lost none (missed, saved, resisted or immune)
 * gets nothing and no card line. A GM-whispered card line says what was given. Never throws: a failure is logged and the spell stands.
 */
export async function applyChaoticEffect({ cast, combatant, target, spell, outcome, core } = {}) {
  const chaotic = cast?.chaotic;
  if (!chaotic?.row || !target) return;
  try {
    const before = chaotic.hpBefore?.[target.id];
    const after = hpTotal(target.actor);
    if (typeof before !== "number" || typeof after !== "number" || !(after < before)) return;
    const plan = effectPlan(chaotic.row, { castRank: core.castRank(spell) });
    let applied = null;
    if (plan.kind === "condition") {
      applied = await core.applyDegree(combatant?.combat, combatant, SOURCE, target, degreeFor(plan));
    } else if (plan.kind === "speedPenalty") {
      applied = (await core.createSpeedEffect(combatant, target, plan)) ? `-${plan.feet} ft Speed until the end of ${combatant?.name ?? "the caster"}'s next turn` : "Speed penalty FAILED -- apply by hand";
    } else if (plan.kind === "persistent") {
      applied = (await core.applyPersistent(target, plan, outcome)) ? `${plan.formula.split("[")[0]} persistent ${plan.type} damage` : "persistent damage FAILED -- apply by hand";
    }
    if (applied) await core.gmCard(`<p>${esc(chaoticLine({ roll: chaotic.d6, row: chaotic.row, target: target.name, applied }))}</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #2163: applying the Chaotic Spell effect to ${target?.name} failed:`, err?.message ?? err);
  }
}

/** The default `core.rollD6`: a visible 1d6 (physical dice for a player-owned caster, #2863), posted as a roll message. Returns the total. */
export async function rollChaoticD6(combatant, deps = {}) {
  const roll = await (deps.rollForActor ?? rollForActor)(combatant?.actor, new Roll("1d6"));
  await roll.toMessage({ speaker: ChatMessage.getSpeaker({ token: combatant?.token }), flavor: "Chaotic Spell: d6 for the damage type" });
  return roll.total;
}

/** The default `core.createSpeedEffect`: the system's `Effect: Chaotic Spell` on the target, ending at the end of the CASTER's next turn
 * (`system.start.initiative` is the caster's, the Clear as Air pattern). False when the effect cannot be built. */
export async function createChaoticSpeedEffect(combatant, target, plan) {
  const effect = await globalThis.fromUuid?.(plan?.effectUuid);
  if (typeof effect?.toObject !== "function" || !target?.actor) return false;
  const initiative = Number.isFinite(combatant?.initiative) ? combatant.initiative : null;
  // #3507: pf2e's EffectPF2e._preCreate overwrites `system.start` of an owned effect with the target's own initiative; only an effect that
  // carries this module's flag is re-stamped from the creation data (effect-start-stamp.mjs, #1762), so the pack effect gets the flag
  // (`chaoticSpell`, and `endsWithCombat` through the shared helper: 1 round, turn-end).
  const data = effect.toObject();
  const source = withModuleEndsWithCombat({ ...data, flags: { ...data.flags, [MODULE_ID]: { ...data.flags?.[MODULE_ID], chaoticSpell: true } } });
  source.system.start = { value: globalThis.game?.time?.worldTime ?? 0, initiative };
  return (await createCopiesOnEachSegment(target, source)).ok; // #3479: every troop segment, false when the own actor dropped it (immune)
}

/** The default `core.applyPersistent`: the flat persistent roll through the system's own `applyDamage`, which creates the
 * `persistent-damage` condition at its default DC 15 (the critical deck's path, #50). */
export async function applyChaoticPersistent(target, plan, outcome = null) {
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(plan.formula);
  await roll.evaluate();
  await target.actor.applyDamage({ damage: roll, token: target.token, outcome }); // dmg-reaction: persistent persistent damage of a chaotic spell
  return true;
}
