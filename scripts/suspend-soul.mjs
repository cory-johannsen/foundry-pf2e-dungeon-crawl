/**
 * #2766: the Quintessivore's Suspend Soul (pf2e 8.7.2, 1 action, arcane): "The quintessivore suspends the life processes of a dying creature within
 * 15 feet of it. The creature can't decrease or increase its HP or dying value for 10 minutes. The creature can attempt a Will save (DC 29) to avoid
 * this effect. If the creature receives magical healing, it can attempt a new save, ending the effect and being healed normally on a success. The effect
 * ends if the quintessivore uses Suspend Soul again." (The Balisse's Brand of the Impenitent shares this file's reviewed table: brand-of-impenitent.mjs.)
 *
 * The state is one module effect `Suspend Soul` on the target: a 10-minute world-time duration (pf2e's own expiry) and
 * `flags[MODULE].suspendSoul = { sourceActorId, sourceTokenId, frozenHp, frozenDying, expiresAtWorldTime, saveDc }`. NOT agent-tagged and NOT
 * `endsWithCombat`: ten minutes is world time and outlasts the fight (#2878/#2905). While the effect exists (and its stamp is above the clock):
 *  - `preUpdateActor` (`stashSuspendHp`) removes every write to `system.attributes.hp.value` / `dying.value` from the update before it lands (damage,
 *    healing, rest, recovery checks) and stashes the HP; `updateActor` (`handleSuspendRevert`, active GM) is the backstop that writes the frozen HP back
 *    if a write got through anyway. Dying is a CONDITION ITEM in pf2e (ConditionManager.updateConditionValue updates `system.value.value` or deletes the
 *    item), so `guardSuspendedItem` cancels an update, deletion or creation of the dying condition item (`preUpdateItem` / `preDeleteItem` /
 *    `preCreateItem`). Temp HP is not HP value and is left alone.
 *  - healing: `suspendedHealing` (called by `installSuspendHealingWrapper`, an `applyDamage` wrapper on every client, the cursed-healing.mjs pattern) rolls
 *    the new Will save when the heal is magical; a success deletes the effect and the heal applies normally, a failure blocks that heal. A non-magical
 *    heal is never rolled: the strip holds the HP. NAMED LIMIT: module-driven heals pass neither an item nor roll options, so their traits are unreadable;
 *    they are not rolled, are held by the strip, and the GM is told.
 *  - `sweepSuspensions` (`updateWorldTime`, active GM) deletes the effect once its stamp is reached.
 * Imports no combat module (#2388); the combat machinery (the save roll) arrives through `deps`.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { actionItemSlug, footprintGapSquares, REACH_EPSILON, FEAT_TURN_GATING_TRAITS } from "./combat-primitives.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const SUSPEND_FLAG = "suspendSoul";
export const SUSPEND_SOUL_FAMILY = "suspendSoul";
/** The update option the preUpdateActor half stashes the HP in, and the option that marks this module's own revert (until-healed.mjs ignores it: a revert up is not healing). */
export const SUSPEND_HP_BEFORE = "pf2edcSuspendHpBefore";
export const SUSPEND_REVERT = "pf2edcSuspendRevert";
/** The tradition traits that make a healing source magical, besides the `magical` trait itself. */
export const MAGICAL_TRAITS = Object.freeze(["magical", "arcane", "divine", "occult", "primal"]);

const TAG = `${MODULE_ID} | #2766:`;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const isNum = (v) => typeof v === "number" && Number.isFinite(v);
const worldNow = () => globalThis.game?.time?.worldTime ?? 0;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;

// --- the reviewed table (Suspend Soul and Brand of the Impenitent) -------------------------------------------------------------------------

const ENTRY_KEYS = ["key", "ability", "name", "descriptionHash", "cost", "heldBy", "save", "rangeFeet", "durationSeconds", "auraFeet", "frequency", "effect", "durations", "resistanceReduction", "reviewer", "fixture"];
const SUSPEND_ONLY = ["rangeFeet", "durationSeconds"];
const BRAND_ONLY = ["auraFeet", "frequency", "effect", "durations", "resistanceReduction"];
const DEGREES = ["criticalSuccess", "success", "failure", "criticalFailure"];
const UNITS = ["rounds", "minutes", "hours", "days", "unlimited"];

function durationProblem(d) {
  if (d === null) return null;
  if (!isObj(d) || !Number.isInteger(d.value) || !UNITS.includes(d.unit) || Object.keys(d).some((k) => !["value", "unit"].includes(k))) return "must be null or { value, unit }";
  return null;
}

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  for (const k of Object.keys(e)) if (!ENTRY_KEYS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^suspend-brand\|[a-z-]+$/.test(String(e.key))) p.push("key must be suspend-brand|<slug>");
  if (!["suspendSoul", "brand"].includes(e.ability)) p.push("ability must be suspendSoul or brand");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every(isStr)) p.push("heldBy must be a non-empty list of creature names");
  const s = e.save;
  if (!isObj(s) || s.type !== "will" || !Number.isInteger(s.dc) || s.dc < 1 || !Array.isArray(s.traits) || !s.traits.every((t) => /^[a-z-]+$/.test(String(t)))) p.push("save must be { type: will, dc, traits }");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || f.cost !== e.cost) p.push("fixture must be { name, descriptionHash, cost } equal to the entry's own");
  if (e.ability === "suspendSoul") {
    if (e.cost !== 1) p.push("cost must be 1");
    if (!Number.isInteger(e.rangeFeet) || e.rangeFeet < 1) p.push("rangeFeet must be a positive integer");
    if (!Number.isInteger(e.durationSeconds) || e.durationSeconds < 1) p.push("durationSeconds must be a positive integer");
    for (const k of BRAND_ONLY) if (e[k] !== undefined) p.push(`${k} is only for a brand entry`);
  } else if (e.ability === "brand") {
    if (e.cost !== 2) p.push("cost must be 2");
    if (!Number.isInteger(e.auraFeet) || e.auraFeet < 1) p.push("auraFeet must be a positive integer");
    if (!isObj(e.frequency) || !Number.isInteger(e.frequency.max) || e.frequency.max < 1 || e.frequency.per !== "day") p.push("frequency must be { max, per: day }");
    if (!isObj(e.effect) || !/^Compendium\.pf2e\.[a-z-]+\.Item\.[A-Za-z0-9]+$/.test(String(e.effect.uuid)) || !isStr(e.effect.name)) p.push("effect must be { uuid: a pf2e compendium item uuid, name }");
    if (!isObj(e.durations) || DEGREES.some((d) => !(d in e.durations)) || Object.keys(e.durations).some((k) => !DEGREES.includes(k))) p.push("durations must name the four degrees");
    else for (const d of DEGREES) { const m = durationProblem(e.durations[d]); if (m) p.push(`durations.${d} ${m}`); }
    if (!Number.isInteger(e.resistanceReduction) || e.resistanceReduction < 1) p.push("resistanceReduction must be a positive integer");
    for (const k of SUSPEND_ONLY) if (e[k] !== undefined) p.push(`${k} is only for a suspendSoul entry`);
  }
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateSuspendBrandTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const key = `${e.name}|${e.descriptionHash}`;
    if (seen.has(key)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing is offered); failures are not cached. */
export async function loadSuspendBrandTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-suspend-brand.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSuspendBrandTable(await res.json());
    for (const problem of problems) console.error(`${TAG} skipping suspend/brand ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${TAG} suspend/brand table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadSuspendBrandTable` has resolved. */
export const getSuspendBrandTable = () => TABLE_CACHE ?? [];
/** Test seam: replaces (or clears, with null) the cached table. */
export function setSuspendBrandTable(entries) { TABLE_CACHE = entries; }

const CHECK_RE = /@Check\[(fortitude|reflex|will)\|dc:(\d+)/;

/**
 * The table entry for `item` held by `actor`: name and description hash match, the actor's name is in `heldBy`, and the item's own first `@Check`
 * carries the entry's save type and DC (a changed number drops the entry). Null otherwise.
 */
export function suspendBrandEntryFor(actor, item, table = getSuspendBrandTable()) {
  if (!actor || !item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash && e.heldBy.includes(actor.name));
  if (!entry) return null;
  const check = html.match(CHECK_RE);
  if (!check || check[1] !== entry.save.type || Number(check[2]) !== entry.save.dc) return null;
  return entry;
}

// --- reads on actors -----------------------------------------------------------------------------------------------------------------

export function effectsOf(actor) {
  try {
    const typed = actor?.itemTypes?.effect;
    if (typed && typeof typed[Symbol.iterator] === "function") return Array.from(typed);
    const items = actor?.items;
    if (items && typeof items[Symbol.iterator] === "function") return Array.from(typeof items.values === "function" ? items.values() : items).filter((i) => i?.type === "effect");
  } catch { /* unreadable: no effects */ }
  return [];
}

const suspendFlagOf = (effect) => {
  const f = effect?.flags?.[MODULE_ID]?.[SUSPEND_FLAG];
  return isObj(f) ? f : null;
};

/** The Suspend Soul effects on `actor` whose stamp is still above `now` (an effect with no numeric stamp counts as active). */
export function suspensionsOn(actor, now = worldNow()) {
  return effectsOf(actor).filter((e) => {
    const flag = suspendFlagOf(e);
    if (!flag) return false;
    return !isNum(flag.expiresAtWorldTime) || flag.expiresAtWorldTime > now;
  });
}

function conditionItems(actor) {
  try {
    const typed = actor?.itemTypes?.condition;
    if (typed && typeof typed[Symbol.iterator] === "function") return Array.from(typed);
    const items = actor?.items;
    if (items && typeof items[Symbol.iterator] === "function") return Array.from(typeof items.values === "function" ? items.values() : items).filter((i) => i?.type === "condition");
  } catch { /* unreadable */ }
  return [];
}

/** The actor's dying value: pf2e's derived `attributes.dying.value` first, else the dying condition item's value (0 when neither reads). */
export function dyingValue(actor) {
  const derived = actor?.attributes?.dying?.value ?? actor?.system?.attributes?.dying?.value;
  if (isNum(derived)) return derived;
  const item = conditionItems(actor).find((i) => (i?.slug ?? i?.system?.slug) === "dying");
  const v = item?.system?.value?.value;
  return isNum(v) ? v : 0;
}
export const isDying = (actor) => dyingValue(actor) >= 1;
const hpValueOf = (actor) => {
  const v = actor?.system?.attributes?.hp?.value ?? actor?.attributes?.hp?.value;
  return isNum(v) ? v : null;
};

/** PF2e distance in feet between two tokens (every second diagonal counts double), footprint-aware. */
function feetBetween(a, b, gridSize, step) {
  const { dx, dy } = footprintGapSquares(a, b, gridSize);
  const diagonal = Math.min(dx, dy);
  const straight = Math.max(dx, dy) - diagonal;
  return (straight + diagonal + Math.floor(diagonal / 2)) * step;
}
export const gapFeet = (combat, a, b) => feetBetween(a, b, combat?.scene?.grid?.size ?? 100, combat?.scene?.grid?.distance ?? 5);
const withinFeet = (combat, a, b, feet) => gapFeet(combat, a, b) <= feet + REACH_EPSILON;

const members = (combat) => Array.from(combat?.combatants ?? []);
const sourceOf = (combatant) => ({ actorId: combatant?.actor?.id ?? combatant?.actorId ?? null, tokenId: combatant?.tokenId ?? combatant?.token?.id ?? null, name: combatant?.name ?? combatant?.actor?.name ?? null });
const sameSource = (flag, source) => {
  if (!flag || !source) return false;
  if (flag.sourceTokenId && source.tokenId) return flag.sourceTokenId === source.tokenId;
  return flag.sourceActorId != null && flag.sourceActorId === source.actorId;
};

// --- the effect --------------------------------------------------------------------------------------------------------------------------

/** The effect source putting `frozenHp` / `frozenDying` on a creature for the entry's `durationSeconds` from `now`. */
export function suspendSoulEffect({ source, hp, dying, now, entry }) {
  const seconds = entry?.durationSeconds ?? 600;
  const minutes = Math.round(seconds / 60);
  return {
    name: "Suspend Soul",
    type: "effect",
    img: "icons/svg/aura.svg",
    system: {
      slug: "suspend-soul",
      description: { value: `<p>${esc(source?.name ?? "A quintessivore")} has suspended this dying creature's life processes. For ${minutes} minutes it can't decrease or increase its HP or dying value. If it receives magical healing it can attempt a new Will save (DC ${entry?.save?.dc ?? 29}), ending the effect and being healed normally on a success. The effect ends if the quintessivore uses Suspend Soul again.</p>` },
      duration: { value: minutes, unit: "minutes", expiry: null, sustained: false },
      rules: [],
    },
    flags: { [MODULE_ID]: { [SUSPEND_FLAG]: { sourceActorId: source?.actorId ?? null, sourceTokenId: source?.tokenId ?? null, frozenHp: hp, frozenDying: dying, expiresAtWorldTime: now + seconds, saveDc: entry?.save?.dc ?? 29 } } },
  };
}

async function deleteEffects(actor, effects) {
  const ids = effects.map((e) => e.id).filter(Boolean);
  if (!ids.length) return 0;
  await actor.deleteEmbeddedDocuments("Item", ids);
  return ids.length;
}

// --- offer and execution -----------------------------------------------------------------------------------------------------------------

const describeOffer = (entry, target, feet) => `${entry.name} (${entry.cost} action): ${target.name ?? target.actor?.name} is dying (${dyingValue(target.actor)}) ${feet} feet away; it rolls a Will DC ${entry.save.dc} save or its HP (${hpValueOf(target.actor)}) and dying value are frozen for ${Math.round(entry.durationSeconds / 60)} minutes: it can't be hurt, recover or die until it takes magical healing and passes a new save, and the effect ends if the quintessivore uses Suspend Soul again`;

/** The combatants Suspend Soul can target: not the user, with an actor and a token, dying, not already suspended, within the entry's range. */
export function suspendTargets(combat, combatant, entry) {
  return members(combat).filter((c) => c?.id !== combatant?.id && c?.actor && c?.token && isDying(c.actor) && !suspensionsOn(c.actor).length && withinFeet(combat, combatant.token, c.token, entry.rangeFeet));
}

/**
 * The vocabulary entries for `item` when it is the reviewed Suspend Soul, else null (the caller then treats the item as any other). `[]` when it is
 * reviewed but not offered now (no action left, no dying creature in range that is not already suspended).
 */
export async function suspendSoulEntries(combat, combatant, item, actionsRemaining) {
  const table = await loadSuspendBrandTable();
  const entry = suspendBrandEntryFor(combatant?.actor, item, table);
  if (!entry || entry.ability !== "suspendSoul") return null;
  if (!(actionsRemaining >= entry.cost)) return [];
  const traits = (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t));
  return suspendTargets(combat, combatant, entry).map((t) => ({
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: SUSPEND_SOUL_FAMILY, cost: entry.cost, traits,
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: `${Math.round(entry.durationSeconds / 60)} minutes`, frequencyLabel: null,
    targetId: t.id, affectedIds: [t.id], effect: SUSPEND_SOUL_FAMILY,
    summary: describeOffer(entry, t, gapFeet(combat, combatant.token, t.token)),
  }));
}

const failedSave = (o) => o === "failure" || o === "criticalFailure";

/**
 * Executes Suspend Soul. Re-resolves the entry and the target live; `{ performed: false }` (nothing spent) when the text drifted or the target is no
 * longer dying, in range or unsuspended. Otherwise the usage card is posted, every earlier Suspend Soul from this creature ends ("ends if the
 * quintessivore uses Suspend Soul again"), the target rolls Will (DC from the entry) and a failure or critical failure freezes its HP and dying
 * value for 10 minutes; a success or critical success avoids it (the text has no degree table). A missing save result spends the action and tells
 * the GM. Never throws.
 */
export async function executeSuspendSoul(combat, combatant, candidate, item, deps = {}) {
  try {
    const entry = suspendBrandEntryFor(combatant?.actor, item, await loadSuspendBrandTable());
    if (!entry || entry.ability !== "suspendSoul" || candidate?.cost !== entry.cost) return { performed: false };
    const target = suspendTargets(combat, combatant, entry).find((c) => c.id === candidate.targetId);
    if (!target) return { performed: false };
    const now = (deps.worldTime ?? worldNow)();
    try {
      await item.toMessage?.();
    } catch (err) {
      console.error(`${TAG} posting ${item.name} failed:`, err?.message ?? err);
    }
    const source = sourceOf(combatant);
    const lines = [];
    // "The effect ends if the quintessivore uses Suspend Soul again": on every use, wherever the earlier effect is.
    for (const c of members(combat)) {
      const earlier = suspensionsOn(c.actor, -Infinity).filter((e) => sameSource(suspendFlagOf(e), source));
      if (!earlier.length) continue;
      try {
        await deleteEffects(c.actor, earlier);
      } catch (err) {
        console.error(`${TAG} ending the earlier Suspend Soul on ${nameOf(c)} failed:`, err?.message ?? err);
        lines.push(`${nameOf(c)}: the earlier Suspend Soul could not be removed; delete it by hand.`);
      }
    }
    const label = `${item.name}: ${nameOf(target)} Will DC ${entry.save.dc}`;
    let outcome = null;
    try {
      outcome = await deps.rollSave?.(combatant, target, item, { save: "will", dc: entry.save.dc, traits: [...new Set([...entry.save.traits, ...(item.system?.traits?.value ?? [])])], rollOptions: [] });
    } catch (err) {
      console.error(`${TAG} ${item.name}'s save failed:`, err?.message ?? err);
      lines.push(`${item.name}: the save failed (${err?.message ?? err}) -- resolve it by hand`);
    }
    if (!outcome) {
      lines.push(`${nameOf(target)}: Will DC ${entry.save.dc}: no save result -- resolve by hand (on a failure freeze its HP and dying value for ${Math.round(entry.durationSeconds / 60)} minutes with the Suspend Soul effect)`);
      return { performed: true, attacks: 0, text: `${label}: no save result`, tone: "neutral", results: [{ targetId: target.id, text: "no save result -- resolve by hand", tone: "neutral" }], gmNote: lines.join("\n") };
    }
    if (!failedSave(outcome)) {
      const text = `${label}: ${outcome}; ${nameOf(target)} avoids the effect`;
      return { performed: true, attacks: 0, text, tone: "failure", results: [{ targetId: target.id, outcome, text, tone: "failure" }], ...(lines.length ? { gmNote: lines.join("\n") } : {}) };
    }
    const hp = hpValueOf(target.actor) ?? 0;
    const dying = dyingValue(target.actor);
    try {
      await target.actor.createEmbeddedDocuments("Item", [suspendSoulEffect({ source, hp, dying, now, entry })]);
    } catch (err) {
      console.error(`${TAG} suspending ${nameOf(target)} failed:`, err?.message ?? err);
      lines.push(`${nameOf(target)}: the Suspend Soul effect could not be added; add it by hand (HP ${hp} and dying ${dying} frozen for ${Math.round(entry.durationSeconds / 60)} minutes).`);
    }
    const text = `${label}: ${outcome}; ${nameOf(target)}'s HP (${hp}) and dying value (${dying}) are frozen for ${Math.round(entry.durationSeconds / 60)} minutes`;
    return { performed: true, attacks: 0, text, tone: "success", results: [{ targetId: target.id, outcome, text, tone: "success" }], gmNote: lines.length ? lines.join("\n") : `Will DC ${entry.save.dc}, ${entry.rangeFeet}-foot range` };
  } catch (err) {
    console.error(`${TAG} Suspend Soul failed:`, err?.message ?? err);
    return { performed: false };
  }
}

// --- the guard ---------------------------------------------------------------------------------------------------------------------------

/** Removes every write to the HP value and the dying value from `changes` (nested, dotted-flat, whatever their value: a v14 ForcedDeletion operator is an object, not a number). True when something was removed. */
function stripWrites(changes) {
  let stripped = false;
  const attrs = changes?.system?.attributes;
  if (isObj(attrs)) {
    if (isObj(attrs.hp) && "value" in attrs.hp) { delete attrs.hp.value; stripped = true; }
    if (isObj(attrs.dying) && "value" in attrs.dying) { delete attrs.dying.value; stripped = true; }
  }
  if (isObj(changes)) {
    for (const key of ["system.attributes.hp.value", "system.attributes.dying.value", "-=system.attributes.hp.value"]) if (key in changes) { delete changes[key]; stripped = true; }
  }
  return stripped;
}

/**
 * preUpdateActor: while `actor` carries an active Suspend Soul, removes the writes to its HP value and dying value from the update, and stashes the HP in
 * `options` for the backstop. Anything else in the update is kept. Never throws.
 */
export function stashSuspendHp(actor, changes, options) {
  try {
    if (!options || typeof options !== "object" || !isObj(changes)) return;
    if (options[SUSPEND_REVERT] || !suspensionsOn(actor).length) return;
    const hp = hpValueOf(actor);
    if (hp !== null) options[SUSPEND_HP_BEFORE] = hp;
    stripWrites(changes);
  } catch (err) {
    console.error(`${TAG} guarding the suspended HP failed:`, err?.message ?? err);
  }
}

const isGm = (deps) => (deps?.isActiveGm ?? (() => !!globalThis.game?.users?.activeGM?.isSelf))() === true;

/**
 * updateActor (active GM): the backstop. When a write to the HP got through while the effect is active (the diff carries an HP value or a damage
 * amount) the frozen HP is written back with `options[SUSPEND_REVERT]`, so the revert is not processed again. `{ reverted }`; never throws.
 */
export async function handleSuspendRevert({ actor, changes, options, deps = {} } = {}) {
  const none = { reverted: false };
  try {
    if (!actor || options?.[SUSPEND_REVERT] || !isGm(deps)) return none;
    const active = suspensionsOn(actor);
    if (!active.length) return none;
    const signal = changes?.system?.attributes?.hp?.value !== undefined || changes?.["system.attributes.hp.value"] !== undefined || isNum(options?.damageTaken);
    if (!signal) return none;
    const frozen = suspendFlagOf(active[0])?.frozenHp;
    const hp = hpValueOf(actor);
    if (!isNum(frozen) || hp === null || hp === frozen) return none;
    const max = actor?.system?.attributes?.hp?.max;
    const to = isNum(max) ? Math.min(frozen, max) : frozen;
    await actor.update({ "system.attributes.hp.value": to }, { [SUSPEND_REVERT]: true });
    try {
      await deps.post?.(`<p><strong>Suspend Soul:</strong> ${esc(actor.name)}'s HP cannot change while its life processes are suspended; the change is undone.</p>`);
    } catch { /* the note is a courtesy */ }
    return { reverted: true };
  } catch (err) {
    console.error(`${TAG} the Suspend Soul backstop failed:`, err?.message ?? err);
    return none;
  }
}

const isDyingCondition = (item) => item?.type === "condition" && (item?.slug ?? item?.system?.slug) === "dying";
const touchesDyingValue = (changes) => isObj(changes) && (changes?.system?.value !== undefined || "system.value.value" in changes || "system.value" in changes);

/**
 * preUpdateItem / preDeleteItem / preCreateItem: `false` (cancel) for the dying condition item of an actor with an active Suspend Soul: its value can't
 * change, it can't be removed and it can't be added. `kind` is "update" | "delete" | "create". Anything else, undefined. Never throws.
 */
export function guardSuspendedItem(kind, item, changes) {
  try {
    if (!isDyingCondition(item)) return undefined;
    const actor = item.parent ?? item.actor ?? null;
    if (!actor || !suspensionsOn(actor).length) return undefined;
    if (kind === "update") return touchesDyingValue(changes) ? false : undefined;
    return false;
  } catch (err) {
    console.error(`${TAG} guarding the dying condition failed:`, err?.message ?? err);
    return undefined;
  }
}

// --- magical healing ---------------------------------------------------------------------------------------------------------------------

const asList = (v) => (v instanceof Set ? [...v] : Array.isArray(v) ? v : null);

/**
 * Whether the healing application `args` comes from a magical source: `true` (the item has the magical trait or a tradition trait, or is a spell),
 * `false` (traits read, none magical) or null (nothing readable: module-driven heals pass neither an item nor roll options). Spell tradition traits
 * live in `system.traits.traditions` (pf2e 8.7.2), not in `traits.value`.
 */
export function isMagicalHealing(args) {
  try {
    const item = args?.item;
    let seen = false;
    const found = new Set();
    for (const list of [item?.system?.traits?.value, item?.system?.traits?.traditions, item?.traits, item?.traditions]) {
      const l = asList(list);
      if (l) { seen = true; for (const t of l) if (typeof t === "string") found.add(t); }
    }
    const options = asList(args?.rollOptions);
    if (options) for (const o of options) if (typeof o === "string" && o.startsWith("item:trait:")) { seen = true; found.add(o.slice("item:trait:".length)); }
    if (item?.type === "spell") return true;
    if (!seen) return null;
    return MAGICAL_TRAITS.some((t) => found.has(t));
  } catch {
    return null;
  }
}

const healAmount = (args) => {
  const d = args?.damage;
  if (isNum(d)) return d;
  return isNum(d?.total) ? d.total : 0;
};

/**
 * The healing seam. `args` of an `applyDamage` call on `actor`; resolves `args` (let it proceed: the strip holds the HP for a non-magical heal) or null
 * (the heal is blocked). A MAGICAL heal on a creature with an active Suspend Soul rolls the new Will save (`deps.rollSave(actor, dc) -> { outcome }`):
 * a success or critical success deletes the effect and the heal applies normally; a failure or no result blocks that heal. `deps.whisper(html)` tells
 * the GM. Anything unexpected lets the call proceed (the strip still holds). Never throws.
 */
export async function suspendedHealing(actor, args, deps = {}) {
  try {
    if (!(healAmount(args) < 0)) return args;
    const active = suspensionsOn(actor);
    if (!active.length) return args;
    const magical = isMagicalHealing(args);
    if (magical === null) {
      await deps.whisper?.(`<p>${esc(actor?.name)} is under Suspend Soul and received healing whose traits could not be read (a module-driven heal passes no item): it was treated as non-magical and the HP did not change. If the source was magical, roll the new Will save by hand and delete the Suspend Soul effect on a success.</p>`);
      return args;
    }
    if (!magical) return args;
    const dc = suspendFlagOf(active[0])?.saveDc ?? 29;
    const rolled = await deps.rollSave?.(actor, dc);
    const outcome = rolled?.outcome ?? null;
    if (outcome === "success" || outcome === "criticalSuccess") {
      try {
        await deleteEffects(actor, active);
      } catch (err) {
        console.error(`${TAG} ending Suspend Soul on ${actor?.name} failed:`, err?.message ?? err);
        await deps.whisper?.(`<p>${esc(actor?.name)} passed the new Will save against Suspend Soul but the effect could not be removed; delete it by hand. The healing was held.</p>`);
        return null;
      }
      await deps.whisper?.(`<p>${esc(actor?.name)} passed the new Will save (DC ${dc}) against Suspend Soul: the effect ends and the healing applies normally.</p>`);
      return args;
    }
    await deps.whisper?.(outcome
      ? `<p>${esc(actor?.name)} failed the new Will save (DC ${dc}) against Suspend Soul: the magical healing is blocked and the effect stays.</p>`
      : `<p>${esc(actor?.name)} received magical healing while under Suspend Soul but no save result came back: the healing was blocked. Roll the new Will save (DC ${dc}) by hand and delete the effect on a success.</p>`);
    return null;
  } catch (err) {
    console.error(`${TAG} the magical healing check failed:`, err?.message ?? err);
    return args;
  }
}

/**
 * Wraps `documentClass.prototype.applyDamage` once (own marker), on every client (a player's own Heal click runs there). A blocked heal never reaches
 * the original and the wrapper resolves the actor; every other call, and any failure here, calls the original with the original arguments. Returns
 * whether it is installed. `documentClass` is injected for tests.
 */
export function installSuspendHealingWrapper({ documentClass = globalThis.CONFIG?.Actor?.documentClass, whisper = null, rollSave = null } = {}) {
  const proto = documentClass?.prototype;
  if (typeof proto?.applyDamage !== "function") return false;
  if (proto.applyDamage.__pf2edcSuspendHealing) return true;
  const original = proto.applyDamage;
  async function wrapped(args, ...rest) {
    let adjusted = args;
    try {
      const result = await suspendedHealing(this, args, { whisper, rollSave });
      if (result === null) return this;
      adjusted = result;
    } catch (err) {
      adjusted = args;
      console.error(`${TAG} Suspend Soul's healing wrapper failed:`, err?.message ?? err);
    }
    return original.call(this, adjusted, ...rest);
  }
  wrapped.__pf2edcSuspendHealing = true;
  wrapped.__pf2edcOriginal = original;
  proto.applyDamage = wrapped;
  return true;
}

// --- expiry ------------------------------------------------------------------------------------------------------------------------------

/**
 * Deletes every Suspend Soul effect on `actors` whose stamp is at or below `worldTime` (pf2e's own 10-minute expiry normally removes it first;
 * this covers the automation setting being off). Active GM only. Resolves `{ removed }`; never throws.
 */
export async function sweepSuspensions(actors, worldTime, deps = {}) {
  const tally = { removed: 0 };
  try {
    if (!(deps.isGm ?? (() => globalThis.game?.users?.activeGM?.isSelf === true))()) return tally;
  } catch { return tally; }
  const seen = new Set();
  for (const actor of actors ?? []) {
    if (!actor || seen.has(actor)) continue;
    seen.add(actor);
    try {
      const due = effectsOf(actor).filter((e) => { const f = suspendFlagOf(e); return f && isNum(f.expiresAtWorldTime) && f.expiresAtWorldTime <= worldTime; });
      tally.removed += await deleteEffects(actor, due);
    } catch (err) {
      console.error(`${TAG} ending Suspend Soul on ${actor?.name} failed:`, err?.message ?? err);
    }
  }
  return tally;
}

function liveActors() {
  const out = new Set();
  try {
    for (const t of globalThis.canvas?.scene?.tokens ?? []) if (t?.actor) out.add(t.actor);
    for (const a of globalThis.game?.actors ?? []) out.add(a);
  } catch { /* unreadable: scan what was read */ }
  return [...out];
}

/** Registers the guard pair, the dying-condition guards and the expiry sweep. module.mjs calls this through safeRegister; `deps` default to the live world. */
export function registerSuspendHooks(hooks = globalThis.Hooks, deps = {}) {
  hooks.on("preUpdateActor", (actor, changes, options) => { stashSuspendHp(actor, changes, options); });
  hooks.on("updateActor", (actor, changes, options) => handleSuspendRevert({ actor, changes, options, deps }));
  hooks.on("preUpdateItem", (item, changes) => guardSuspendedItem("update", item, changes));
  hooks.on("preDeleteItem", (item) => guardSuspendedItem("delete", item));
  hooks.on("preCreateItem", (item) => guardSuspendedItem("create", item));
  hooks.on("updateWorldTime", async (worldTime) => {
    try {
      await sweepSuspensions((deps.actors ?? liveActors)(), worldTime, deps);
    } catch (err) {
      console.error(`${TAG} the Suspend Soul expiry hook failed:`, err?.message ?? err);
    }
  });
}
