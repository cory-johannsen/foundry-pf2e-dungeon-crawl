/**
 * #2372: the Imperfect Automaton's Mortal Reflection (pf2e 8.7.2, 1 action, emotion trait): "Requirements The imperfect automaton has a creature
 * Grabbed or Restrained. Effect ... gaining a +5-foot status bonus to its Speed for 1 minute. If the grabbed or restrained creature has an
 * ongoing emotion or mental effect with a counteract rank of 4 or lower, the imperfect automaton can gain a copy of that effect that lasts for
 * 1 minute." One reviewed entry of #2023's grab-save table (data/npc-grab-save-abilities.json), pinned by `descriptionHash`.
 *
 * This is the PURE part, delegated to from npc-grab-save.mjs (validator, matcher, offer rule, summary) and npc-grab-save-apply.mjs (the
 * resolution). The only import is the pure reader of recorded counteract ranks (#1956). The live steps (the Speed effect, the copy, the
 * origin lookup) are injected; mortal-reflection-live.mjs builds them.
 *
 * Only ranks the module RECORDED are read (never guessed): a mental or emotion effect with no recorded rank is not copied and is named on
 * the card for the GM.
 */
import { variantMatches } from "./npc-drain-variants.mjs";
import { recordedEffectsOn } from "./npc-counteract-targets.mjs";
import { timedEffectDuration } from "./save-outcome-effects.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const REFLECTION_ABILITY = "mortalReflection";
/** `flags[MODULE_ID].mortalReflectionCopy` marks a copy; `mortalReflectionSpeed` marks the Speed effect this ability created. */
export const COPY_FLAG = "mortalReflectionCopy";
export const SPEED_FLAG = "mortalReflectionSpeed";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const FIELDS = ["key", "ability", "name", "descriptionHash", "requires", "effectUuid", "copy", "limitations", "reviewer", "fixture"];
const HELD_CONDITIONS = Object.freeze(["grabbed", "restrained"]);
const TRAITS = Object.freeze(["mental", "emotion"]);

/** The problems of one Mortal Reflection entry (empty when valid). */
export function reflectionProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!FIELDS.includes(k)) p.push(`entry: unknown field ${JSON.stringify(k)}`);
  if (!/^grab-save\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be grab-save|<slug>");
  if (e.ability !== REFLECTION_ABILITY) p.push(`ability must be ${REFLECTION_ABILITY}`);
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.requires !== "heldGrabbedOrRestrained") p.push("mortalReflection requires heldGrabbedOrRestrained");
  if (!/^Compendium\.pf2e\.[a-z0-9-]+\.Item\.[A-Za-z0-9]{16}$/.test(String(e.effectUuid))) p.push("effectUuid must be the system effect's compendium uuid");
  const c = e.copy;
  if (!isObj(c)) p.push("copy must be { traits, maxRank, durationSeconds }");
  else {
    for (const k of Object.keys(c)) if (!["traits", "maxRank", "durationSeconds"].includes(k)) p.push(`copy: unknown field ${JSON.stringify(k)}`);
    if (!Array.isArray(c.traits) || c.traits.length === 0 || !c.traits.every((t) => TRAITS.includes(t))) p.push("copy.traits must be a non-empty list of mental / emotion");
    if (!Number.isInteger(c.maxRank) || c.maxRank < 1) p.push("copy.maxRank must be a positive integer");
    if (c.durationSeconds !== 60) p.push("copy.durationSeconds must be 60");
  }
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** True when `item` is the item `entry` pins: name and hash equal, and the text carries no `@Check` and no `@Damage` (it has neither). */
export function reflectionMatches(item, entry) {
  return variantMatches(item, entry);
}

/** The traits of an effect itself: the item's `traits` Set (live), else `system.traits.value` (a plain object or the compendium shape). */
function ownTraitsOf(effect) {
  if (effect?.traits instanceof Set) return effect.traits;
  if (Array.isArray(effect?.traits)) return new Set(effect.traits);
  return new Set(effect?.system?.traits?.value ?? []);
}

const hasAny = (traits, wanted) => wanted.some((t) => traits.has(t));

/**
 * The mental / emotion effects on `actor`, split by what the module can do with them:
 * `{ copyable: [{ effect, rank, dc }] (highest rank first, ties by name), unrecorded: effect[] (no recorded rank), tooHigh: [{ effect, rank }] }`.
 * An effect qualifies by its own traits, else (when those hold neither trait) by its origin item's: `opts.originTraits(effect) -> Set | null`
 * (effects the module creates carry no traits of their own). An effect flagged as a Mortal Reflection copy is never a candidate.
 * `opts`: `{ maxRank, traits, originTraits, recorded = recordedEffectsOn }`. Every unreadable reader fails closed (nothing copyable).
 */
export function copyableEffects(actor, { maxRank, traits = TRAITS, originTraits, recorded = recordedEffectsOn } = {}) {
  const result = { copyable: [], unrecorded: [], tooHigh: [] };
  if (!actor || !Number.isFinite(maxRank)) return result;
  const effects = Array.from(actor.itemTypes?.effect ?? []);
  const qualifies = (effect) => {
    if (effect?.flags?.[MODULE_ID]?.[COPY_FLAG]) return false;
    if (hasAny(ownTraitsOf(effect), traits)) return true;
    try {
      const origin = originTraits?.(effect);
      return origin instanceof Set ? hasAny(origin, traits) : Array.isArray(origin) ? hasAny(new Set(origin), traits) : false;
    } catch {
      return false;
    }
  };
  let records = [];
  try {
    records = recorded(actor) ?? [];
  } catch {
    records = [];
  }
  const byEffect = new Map(records.map((r) => [r.effect, r]));
  for (const effect of effects) {
    if (!qualifies(effect)) continue;
    const rec = byEffect.get(effect);
    if (!rec) result.unrecorded.push(effect);
    else if (rec.rank <= maxRank) result.copyable.push({ effect, rank: rec.rank, dc: rec.dc });
    else result.tooHigh.push({ effect, rank: rec.rank });
  }
  const nameOf = (x) => String(x.effect?.name ?? x.name ?? "");
  result.copyable.sort((a, b) => b.rank - a.rank || nameOf(a).localeCompare(nameOf(b)));
  return result;
}

/**
 * The creatures `combatant` can use Mortal Reflection on right now: held by THIS user (the live grab record), still Grabbed or Restrained and
 * within reach; a target carrying a copyable effect is listed first (the AI picks it). `deps`: `heldIds(combatant) -> id[]`,
 * `hasCondition(actor, slug)`, `inReach(combatant, target)`, `copyableCount(actor, entry) -> number`. Every missing or throwing reader fails closed
 * (an unreadable copy count only loses the ordering).
 */
export function reflectionTargets({ combatant, entry, pool, deps }) {
  if (!entry || !combatant || !Array.isArray(pool) || !deps) return [];
  const safe = (fn, ...args) => {
    try {
      return typeof fn === "function" ? fn(...args) : undefined;
    } catch {
      return undefined;
    }
  };
  const held = new Set(safe(deps.heldIds, combatant) ?? []);
  const found = pool.filter((target) => {
    if (!target?.actor || target.isDefeated || target.id === combatant.id) return false;
    if (!held.has(target.id)) return false;
    if (!HELD_CONDITIONS.some((slug) => safe(deps.hasCondition, target.actor, slug) === true)) return false;
    return safe(deps.inReach, combatant, target) === true;
  });
  const count = (t) => {
    const n = safe(deps.copyableCount, t.actor, entry);
    return Number.isFinite(n) ? n : 0;
  };
  return found.map((t, i) => ({ t, i, n: count(t) })).sort((a, b) => (b.n > 0) - (a.n > 0) || a.i - b.i).map((x) => x.t);
}

/** The one-line summary the reasoning model sees for an offered Mortal Reflection. */
export function describeReflectionOffer(entry, targetName) {
  return `Mortal Reflection on ${targetName}: gain a +5-foot status bonus to Speed for 1 minute and copy its highest-rank recorded mental or emotion effect of counteract rank ${entry.copy.maxRank} or lower for 1 minute (no save, no damage)`;
}

/** The copy of `effect` as a plain source object for the automaton: 1 minute (turn-start), the automaton as holder, flagged with its source. */
export function copySource({ effect, combatant, target, entry, worldTime = 0 }) {
  const source = typeof effect.toObject === "function" ? effect.toObject() : structuredClone(effect);
  delete source._id;
  source._id = null;
  const initiative = Number.isFinite(combatant?.initiative) ? combatant.initiative : null;
  source.system = {
    ...(source.system ?? {}),
    duration: timedEffectDuration(entry.copy.durationSeconds),
    start: { value: worldTime, initiative },
    context: {
      ...(source.system?.context ?? {}),
      target: { actor: combatant?.actor?.uuid ?? null, token: combatant?.token?.uuid ?? null },
    },
  };
  source.flags = {
    ...(source.flags ?? {}),
    [MODULE_ID]: { ...(source.flags?.[MODULE_ID] ?? {}), [COPY_FLAG]: { sourceEffectId: effect.id ?? null, sourceActorUuid: target?.actor?.uuid ?? null, name: effect.name ?? null } },
  };
  return source;
}

/**
 * `ctx`: { combatant, item, entry, target }. `deps`: createSpeedEffect(entry) -> boolean (replaces an existing Speed effect of this ability);
 * createCopy(source, existing) -> boolean (replaces `existing`, an earlier copy of the same source effect, when given);
 * existingCopy(actor, effect) -> effect | null; originTraits(effect) -> Set | null; recorded(actor); worldTime() -> number.
 * No save is rolled, so the use is always performed. Returns `{ performed, text, tone, target, gmNote? }`. Never throws.
 */
export async function applyMortalReflection(ctx, deps) {
  const { combatant, entry, target } = ctx;
  const victim = target?.name ?? target?.actor?.name ?? target?.id ?? "a creature";
  const base = { target: { id: target?.id, name: victim } };
  try {
    const parts = [];
    const notes = [];

    let speed = false;
    try {
      speed = (await deps.createSpeedEffect(entry)) === true;
      if (!speed) notes.push("Mortal Reflection: the Speed effect did not take; give the automaton the +5-foot status bonus to Speed for 1 minute by hand.");
    } catch (err) {
      notes.push(`Mortal Reflection: could not apply the Speed effect (${err?.message ?? err}); give the automaton the +5-foot status bonus to Speed for 1 minute by hand.`);
    }
    if (speed) parts.push("gains a +5-foot status bonus to its Speed for 1 minute");

    const found = copyableEffects(target?.actor, { maxRank: entry.copy.maxRank, traits: entry.copy.traits, originTraits: deps.originTraits, recorded: deps.recorded });
    const chosen = found.copyable[0] ?? null;
    if (chosen) {
      try {
        const source = copySource({ effect: chosen.effect, combatant, target, entry, worldTime: deps.worldTime?.() ?? 0 });
        const existing = deps.existingCopy?.(combatant?.actor, chosen.effect) ?? null;
        const made = (await deps.createCopy(source, existing)) === true;
        if (made) parts.push(`copies ${chosen.effect.name} (counteract rank ${chosen.rank}) from ${victim} for 1 minute`);
        else notes.push(`Mortal Reflection: the copy of ${chosen.effect.name} did not take; add it to the automaton by hand for 1 minute.`);
      } catch (err) {
        notes.push(`Mortal Reflection: could not copy ${chosen.effect.name} (${err?.message ?? err}); add it to the automaton by hand for 1 minute.`);
      }
    } else {
      parts.push("nothing to copy (no mental or emotion effect of counteract rank " + entry.copy.maxRank + " or lower is recorded on " + victim + ")");
    }
    if (found.unrecorded.length) {
      const names = found.unrecorded.map((e) => e.name).join(", ");
      parts.push(`${victim} also has ${names} (no recorded counteract rank, not copied)`);
      notes.push(`Mortal Reflection: ${names} on ${victim} is mental or emotion but its counteract rank was not recorded; rule by hand whether the automaton copies it (rank ${entry.copy.maxRank} or lower).`);
    }
    return { performed: true, tone: "success", ...base, text: `${combatant?.name ?? combatant?.actor?.name ?? "The imperfect automaton"} ${parts.join("; ")}`, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
  } catch (err) {
    console.error(`${MODULE_ID} | #2372: Mortal Reflection failed:`, err?.message ?? err);
    return { performed: false };
  }
}
