import { descriptionHash } from "./npc-prose-table.mjs";
import { inBattleForm, hugeFootprintFits, SIZE_SQUARES, squaresOfSize as squaresOf } from "./battle-form.mjs";
import { applyChoice, weaponAverageDamage } from "./feat-effect-choices.mjs";
import { currentForm } from "./form-state.mjs"; // #4013
import { applyNpcBattleForm, npcFormRefusal, npcOwnBestStrikeDamage } from "./npc-battle-form.mjs"; // #4013: NPC casters take the form through the module's own rules (BattleForm is character-only)
import { hasSpellUsesRemaining, hasSpellSlotRemaining } from "./agent-candidates.mjs";

/**
 * #3958: the reviewed table of battle-form spells (Animal Form, Insect Form, ... Primal Herd) the AI may cast on itself. `data/battle-form-spells.json` holds
 * one row per spell, pinned to the pack spell text by `descriptionHash` (a changed text drops only its own row). A row is for an AI-controlled CHARACTER-type
 * actor ONLY: pf2e's BattleFormRuleElement.validActorTypes is ["character"], so on an NPC the BattleForm does nothing (the NPC offer gate is the caller's).
 * A row carries the spell's effect uuids explicitly (the pack's description links them by name), and per form (a ChoiceSet choice, or the whole effect when it
 * has none) the facts the offer policy reads: speeds, whether the form has a land speed (`usable`, with a `reason` when not), and per cast-rank tier the size
 * and each Strike's attack modifier and damage. Those facts are computed from the pack effect rules by a script, never typed; the tests recompute them.
 * Loaded like the never-offered table: `loadBattleFormSpells` fills a module-level cache on `ready`; before that, or when the file cannot be read, the
 * table is empty. Mirrors data/schema/battle-form-spells.schema.json.
 *
 * Below the table, the offer and the self cast (Task 3). `battleFormOfferFor(combatant, ctx)` is the closure buildCandidateList calls with the candidates it
 * has built (agent-candidates.mjs cannot import this leaf: battle-form.mjs reaches it, so the offer is injected); it returns the `castBattleForm` candidates.
 * `executeBattleFormSpell` casts the spell on its caster and creates the chosen form's effect on the caster's own actor, through an injected `core`
 * (dungeon-combat.mjs's BATTLE_FORM_SPELL_CORE; this leaf never imports it). OFFER POLICY (the specifier's named reading, not a rule from the text): a battle form
 * removes spellcasting, so it is offered only to an AI-controlled CHARACTER (pf2e's BattleForm rule is character-only), only while no battle form is active, only
 * with no ready spell candidate this turn (so a caster keeps casting), and only when the form's best Strike beats the actor's own best Strike.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const SPELL_UUID_RE = /^Compendium\.pf2e\.spells-srd\.Item\.[A-Za-z0-9]{16}$/;
const EFFECT_UUID_RE = /^Compendium\.pf2e\.spell-effects\.Item\.[A-Za-z0-9]{16}$/;
const HASH_RE = /^[0-9a-f]{14}$/;
const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;
const isInt = (v) => Number.isInteger(v);
const orNull = (f) => (v) => v === null || f(v);
const arrayOf = (f) => (v) => Array.isArray(v) && v.every(f);

/** A field spec is a predicate and the message it fails with. */
const S = (test, msg) => ({ test, msg });
const STRIKE = {
  name: S(nonEmpty, "name required"), modifier: S(orNull(isInt), "modifier must be an integer or null"), dice: S(orNull(isInt), "dice must be an integer or null"),
  die: S(orNull((v) => /^d\d+$/.test(v)), "die must be dN or null"), bonus: S(orNull(isInt), "bonus must be an integer or null"),
  damageType: S(orNull(nonEmpty), "damageType must be a string or null"), traits: S(arrayOf(nonEmpty), "traits must be an array of strings"),
  averageDamage: S(orNull((v) => typeof v === "number" && Number.isFinite(v)), "averageDamage must be a number or null"),
};
const TIER = {
  from: S((v) => isInt(v) && v >= 1 && v <= 10, "from must be a rank 1-10"), size: S(orNull((v) => SIZES.includes(v)), `size must be one of ${SIZES.join(", ")} or null`),
  armorClass: S(orNull((v) => nonEmpty(v) || typeof v === "number"), "armorClass must be a formula, a number or null"), tempHP: S(orNull(isInt), "tempHP must be an integer or null"),
  strikes: S(Array.isArray, "strikes must be an array"), bestStrike: S(orNull(nonEmpty), "bestStrike must be a strike name or null"),
};
const EXTRA = {
  selector: S((v) => nonEmpty(v) || arrayOf(nonEmpty)(v), "selector required"), dice: S(orNull((v) => isInt(v) || nonEmpty(v)), "dice must be an integer, a formula or null"),
  die: S(orNull((v) => /^d\d+$/.test(v)), "die must be dN or null"), damageType: S(orNull(nonEmpty), "damageType must be a string or null"),
  category: S(orNull(nonEmpty), "category must be a string or null"), conditional: S((v) => typeof v === "boolean", "conditional must be a boolean"),
};
const FORM = {
  value: S(orNull(nonEmpty), "value must be a string or null"), rollOption: S(orNull(nonEmpty), "rollOption must be a string or null"),
  speeds: S((v) => isObj(v) && Object.values(v).every((n) => Number.isFinite(n)), "speeds must map a speed to a number"),
  landSpeed: S((v) => typeof v === "boolean", "landSpeed must be a boolean"), hasHands: S((v) => typeof v === "boolean", "hasHands must be a boolean"),
  canCast: S((v) => typeof v === "boolean", "canCast must be a boolean"), usable: S((v) => typeof v === "boolean", "usable must be a boolean"),
  reason: S(nonEmpty, "reason must be a string"), tiers: S(Array.isArray, "tiers must be an array"), extraDamage: S(Array.isArray, "extraDamage must be an array"),
};
const FORM_REQUIRED = Object.keys(FORM).filter((k) => k !== "reason");

/** Problems of `o` against a field spec: unknown fields, missing required ones, failed predicates. */
function shape(o, spec, required, where, p) {
  if (!isObj(o)) { p.push(`${where}: must be an object`); return false; }
  for (const k of Object.keys(o)) if (!(k in spec)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
  for (const k of required) if (!(k in o)) p.push(`${where}: ${k} required`);
  for (const [k, v] of Object.entries(o)) if (k in spec && !spec[k].test(v)) p.push(`${where}: ${spec[k].msg}`);
  return true;
}

const slugOf = (name) => String(name).toLowerCase().replace(/ /g, "-");

function formProblems(f, cs, where, p) {
  if (!shape(f, FORM, FORM_REQUIRED, where, p)) return;
  if (cs) {
    if (f.value === null) p.push(`${where}: a ChoiceSet form needs a value`);
    else if (f.rollOption !== `${cs.rollOption}:${f.value}`) p.push(`${where}: rollOption must be <ChoiceSet rollOption>:<value>`);
  } else if (f.value !== null || f.rollOption !== null) p.push(`${where}: a form with no ChoiceSet has a null value and rollOption`);
  if (f.usable === false && !nonEmpty(f.reason)) p.push(`${where}: an unusable form needs a reason`);
  if (f.usable === true && "reason" in f) p.push(`${where}: a usable form has no reason`);
  if (f.usable === true && f.landSpeed === false) p.push(`${where}: a form with no land speed is not usable`);
  if (!Array.isArray(f.tiers) || !f.tiers.length) p.push(`${where}: tiers must be a non-empty array`);
  else f.tiers.forEach((t, i) => {
    if (!shape(t, TIER, Object.keys(TIER), `${where}.tiers[${i}]`, p)) return;
    if (Array.isArray(t.strikes)) t.strikes.forEach((s, j) => shape(s, STRIKE, Object.keys(STRIKE), `${where}.tiers[${i}].strikes[${j}]`, p));
  });
  if (Array.isArray(f.extraDamage)) f.extraDamage.forEach((x, i) => shape(x, EXTRA, Object.keys(EXTRA), `${where}.extraDamage[${i}]`, p));
}

const EFFECT = {
  uuid: S((v) => EFFECT_UUID_RE.test(String(v)), "effect uuid must be a Compendium.pf2e.spell-effects item link by id"), name: S(nonEmpty, "name required"),
  choiceSet: S(orNull((v) => isObj(v) && Object.keys(v).every((k) => ["flag", "rollOption", "prompt"].includes(k)) && nonEmpty(v.rollOption) && (v.flag === null || nonEmpty(v.flag)) && (v.prompt === null || nonEmpty(v.prompt))), "choiceSet must be { flag, rollOption, prompt } or null"),
  forms: S(Array.isArray, "forms must be an array"),
};
const ROW = {
  key: S(nonEmpty, "key required"), name: S(nonEmpty, "name required"), spellUuid: S((v) => SPELL_UUID_RE.test(String(v)), "spellUuid must be a Compendium.pf2e.spells-srd spell link by id"),
  descriptionHash: S((v) => HASH_RE.test(String(v)), "descriptionHash must be 14 hex digits"), rank: S((v) => isInt(v) && v >= 1 && v <= 10, "rank must be 1-10"),
  actions: S((v) => isInt(v) && v >= 1 && v <= 3, "actions must be 1-3"), duration: S(nonEmpty, "duration required"), effects: S((v) => Array.isArray(v) && v.length > 0, "effects must be a non-empty array"),
  reviewer: S(nonEmpty, "reviewer required"), fixture: S((v) => isObj(v) && Object.keys(v).every((k) => ["name", "descriptionHash"].includes(k)) && nonEmpty(v.name) && HASH_RE.test(String(v.descriptionHash)), "fixture must be { name, descriptionHash }"),
  note: S(nonEmpty, "note must be a string"),
};

/** The problems with one row (empty when valid). */
function rowProblems(e) {
  const p = [];
  if (!shape(e, ROW, Object.keys(ROW).filter((k) => k !== "note"), "row", p)) return ["entry must be an object"];
  if (nonEmpty(e.name) && e.key !== `battle-form|${slugOf(e.name)}`) p.push("key must be battle-form|<slug of the name>");
  if (Array.isArray(e.effects)) e.effects.forEach((x, i) => {
    const where = `effects[${i}]`;
    if (!shape(x, EFFECT, Object.keys(EFFECT), where, p)) return;
    if (!Array.isArray(x.forms) || !x.forms.length) p.push(`${where}: forms must be a non-empty array`);
    else {
      if (x.choiceSet === null && x.forms.length !== 1) p.push(`${where}: an effect with no ChoiceSet has exactly one form`);
      x.forms.forEach((f, j) => formProblems(f, x.choiceSet, `${where}.forms[${j}]`, p));
    }
  });
  return p.map((m) => m.replace(/^row: /, ""));
}

/** The problems with the whole table (empty when valid), each prefixed with its row. Mirrors data/schema/battle-form-spells.schema.json. */
export function validateBattleFormTable(raw) {
  if (!isObj(raw) || !Array.isArray(raw.entries)) return ["table must be an object with an entries array"];
  const p = [];
  if (raw.version !== 1) p.push("version must be 1");
  const keys = new Set();
  raw.entries.forEach((e, i) => {
    p.push(...rowProblems(e).map((m) => `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}: ${m}`));
    if (!isObj(e)) return;
    if (keys.has(e.key)) p.push(`entries[${i}] (${e.name}): duplicate key`);
    keys.add(e.key);
  });
  return p;
}

let TABLE_CACHE = null;

async function fetchShipped() {
  const res = await fetch(`modules/${MODULE_ID}/data/battle-form-spells.json`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The validated shipped rows. A bad row is logged and dropped, the rest load; never rejects (a failure logs, yields [] and is not cached). `fetchJson` is the test seam. */
export async function loadBattleFormSpells(fetchJson = fetchShipped, { log = (m) => console.error(m), fresh = false } = {}) {
  if (TABLE_CACHE && !fresh) return TABLE_CACHE;
  try {
    const raw = await fetchJson();
    if (!isObj(raw) || !Array.isArray(raw.entries)) throw new Error("table must be an object with an entries array");
    const keys = new Set();
    const rows = [];
    for (const e of raw.entries) {
      const bad = rowProblems(e);
      if (!bad.length && keys.has(e.key)) bad.push("duplicate key");
      if (bad.length) { log(`${MODULE_ID} | #3958: skipping battle-form row ${isObj(e) && e.name ? e.name : "(unnamed)"}: ${bad.join("; ")}`); continue; }
      keys.add(e.key);
      rows.push(e);
    }
    TABLE_CACHE = rows;
    return rows;
  } catch (err) {
    log(`${MODULE_ID} | #3958: battle-form table unavailable: ${err?.message ?? err}`);
    return [];
  }
}

/** The loaded table, or [] before `loadBattleFormSpells` has resolved. */
export const getBattleFormSpells = () => TABLE_CACHE ?? [];

/** Test seam: replaces (or clears, with null) the cached table. */
export function setBattleFormSpells(rows) {
  TABLE_CACHE = rows;
}

/** The row for `spell`: its name AND the hash of its current description text (a changed text has no row), or null. */
export function findBattleFormRow(spell, hashOf = descriptionHash) {
  const table = TABLE_CACHE;
  if (!table?.length || !spell || typeof spell !== "object") return null;
  const named = table.filter((r) => r.name === spell.name);
  if (!named.length) return null;
  const hash = hashOf(spell.system?.description?.value);
  return named.find((r) => r.descriptionHash === hash) ?? null;
}

// --- #3958 Task 3: the offer policy, the candidates and the self cast ------------------------------------------------------------------------------

export const BATTLE_FORM_CANDIDATE_TYPE = "castBattleForm";
/**
 * The candidate types that are a spell cast the actor would rather make (agent-candidates.mjs builders; CANDIDATE_TYPE_CLASS in form-state.mjs says "spell" for each,
 * and a test pins this set to that table): a form is not offered while any of them is on the list. `castBuff` counts: a ready buff spell is still a spell the form
 * would take away.
 */
export const READY_SPELL_CANDIDATE_TYPES = Object.freeze(["cast", "castArea", "castAreaTier", "castAttack", "castAutoHitAreaTier", "castBuff", "castChain", "castDebuff", "castDualArea", "castDualHarm", "castDualHeal", "castHeal", "castTargetCount"]);
// Squares per side of a form's size come from battle-form.mjs's single source (#4012); re-exported for the tests and callers.
export { SIZE_SQUARES };
const effectLabel = (name) => String(name ?? "").replace(/^Spell Effect:\s*/i, "");

/** The rank a form's tier applies at: the tier with the highest `from` not above `rank`, or null. */
export function tierAt(form, rank) {
  const tiers = (form?.tiers ?? []).filter((t) => t.from <= rank);
  return tiers.length ? tiers.reduce((a, b) => (b.from > a.from ? b : a)) : null;
}

/** The tier's best Strike (by `bestStrike`'s name) or null. */
export const bestStrikeOf = (tier) => tier?.strikes?.find((s) => s.name === tier.bestStrike) ?? null;

/** The actor's own best ready Strike's expected damage: weapon dice (striking runes included) plus the Strength modifier on a melee Strike; 0 with none. Runes' property dice and class features are not counted (named limit). */
export function ownBestStrikeDamage(actor) {
  let best = 0;
  for (const a of Array.from(actor?.system?.actions ?? [])) {
    if (!a || a.ready === false || !a.item) continue;
    const melee = a.item.isRanged ? false : true;
    const damage = weaponAverageDamage(a.item) + (melee ? Number(actor?.system?.abilities?.str?.mod) || 0 : 0);
    if (damage > best) best = damage;
  }
  return best;
}

/**
 * The rank `spell` would be cast at from `entry` (the slot it spends), or null when it cannot be cast now: a prepared entry casts from a prepared, unexpended instance
 * (the spell's own rank first, then the lowest rank holding one; a heightened prepared spell carries the higher rank); a spontaneous entry from its own rank's pool;
 * an innate one by `location.uses`. A focus, ritual or item entry is never used (null). Mirrors hasSpellSlotRemaining/hasSpellUsesRemaining, which must also pass.
 */
export function castRankOf(spell, entry) {
  const kind = entry?.system?.prepared?.value;
  if (kind !== "prepared" && kind !== "spontaneous" && kind !== "innate") return null;
  if (!hasSpellUsesRemaining(spell) || !hasSpellSlotRemaining(spell, entry)) return null;
  const base = spell?.system?.location?.heightenedLevel ?? spell?.system?.level?.value;
  if (!Number.isInteger(base) || base < 1) return null;
  if (kind !== "prepared") return base;
  const slots = entry.system?.slots ?? {};
  const holds = (n) => (slots[`slot${n}`]?.prepared ?? []).some((p) => p?.id === spell.id && !p.expended);
  if (holds(base)) return base;
  for (let n = base + 1; n <= 10; n += 1) if (holds(n)) return n;
  for (let n = 1; n < base; n += 1) if (holds(n)) return n;
  return null;
}

/** Why no form is offered to `actor` with `spellCandidates` (the cast candidates already built) and `actionsRemaining`; null when the policy allows it. */
export function formOfferRefusal(actor, spellCandidates, actionsRemaining) {
  if (!actor || (actor.type !== "character" && actor.type !== "npc")) return "not a character"; // #4013: an NPC is offered through npc-battle-form.mjs
  if (inBattleForm(actor) || (actor.type === "npc" && currentForm(actor))) return "already in a battle form";
  if (!(actionsRemaining >= 2)) return "fewer than 2 actions";
  if ((spellCandidates ?? []).some((c) => READY_SPELL_CANDIDATE_TYPES.includes(c?.type))) return "a ready spell candidate";
  return null;
}

/** The offer policy: whether any form may be offered to `actor` this decision (`ctx`: { spellCandidates, actionsRemaining }). */
export function shouldOfferForm(actor, ctx) {
  return formOfferRefusal(actor, ctx?.spellCandidates, ctx?.actionsRemaining) === null;
}

/**
 * The best usable form of `row` at `castRank` whose size fits (`fits(squares)`), by the tier's best Strike average damage; ties by table order. Null when none.
 * `{ effect, form, tier, strike, damage }`.
 */
export function chooseForm(row, castRank, fits = () => true) {
  let best = null;
  for (const effect of row?.effects ?? []) {
    for (const form of effect.forms ?? []) {
      if (form.usable !== true) continue;
      const tier = tierAt(form, castRank);
      const strike = bestStrikeOf(tier);
      if (!tier || !strike || typeof strike.averageDamage !== "number") continue;
      const squares = squaresOf(tier.size);
      if (squares && !fits(squares)) continue;
      if (!best || strike.averageDamage > best.damage) best = { effect, form, tier, strike, damage: strike.averageDamage };
    }
  }
  return best;
}

const tokenDocOf = (combatant) => combatant?.token?.document ?? combatant?.token ?? combatant?.actor?.getActiveTokens?.()?.[0]?.document ?? null;

/** The card label of a pick: "Animal Form (bear)", or the spell's own name when the effect's name adds nothing. */
const nameOfPick = (spell, pick) => {
  if (pick.form.value) return `${spell.name} (${pick.form.value})`;
  const label = effectLabel(pick.effect.name);
  return label.startsWith(spell.name) ? label : `${spell.name} (${label})`;
};

function summaryOf(spell, row, pick, ownDamage) {
  const label = pick.form.value ?? effectLabel(pick.effect.name);
  const name = nameOfPick(spell, pick);
  const strikes = pick.tier.strikes.map((s) => `${s.name} ${s.averageDamage ?? "?"}`).join(", ");
  const tmp = pick.tier.tempHP ? `, ${pick.tier.tempHP} temp HP` : "";
  const size = pick.tier.size ? `${pick.tier.size} ` : "";
  return `${name}: ${row.actions} actions, become a ${size}${label} for ${row.duration}; Strikes (average damage) ${strikes}${tmp}${pick.form.canCast ? "" : "; no spellcasting in the form"}; your own best Strike averages ${ownDamage}`;
}

/**
 * The `castBattleForm` candidates for `actor` (one per ready battle-form spell, never per choice): `ctx` is { spellCandidates, actionsRemaining, tokenDoc, scene }.
 * Empty unless the policy allows (shouldOfferForm), the actor can cast the spell now (a ready slot or use), a usable form fits where it stands and its best Strike
 * beats the actor's own. The form is the usable one with the best tier at the cast rank (ties by table order).
 */
export function battleFormCandidates(actor, ctx) {
  if (!shouldOfferForm(actor, ctx)) return [];
  const out = [];
  const isNpc = actor.type === "npc";
  const ownDamage = isNpc ? npcOwnBestStrikeDamage(actor) : ownBestStrikeDamage(actor);
  const scene = ctx.scene ?? ctx.tokenDoc?.parent ?? null;
  const fits = (squares) => !!ctx.tokenDoc && hugeFootprintFits(ctx.tokenDoc, scene, squares);
  for (const entry of actor.spellcasting?.contents ?? []) {
    for (const spell of entry.spells?.contents ?? []) {
      const row = findBattleFormRow(spell);
      if (!row || row.actions > ctx.actionsRemaining) continue;
      const castRank = castRankOf(spell, entry);
      if (castRank === null || castRank < row.rank) continue;
      const pick = chooseForm(row, castRank, fits);
      if (!pick || !(pick.damage > ownDamage)) continue;
      if (isNpc && npcFormRefusal(actor, { form: pick.form, tier: pick.tier, castRank })) continue; // #4013: the NPC's level, AC or Strikes cannot be read
      out.push({
        id: `${BATTLE_FORM_CANDIDATE_TYPE}:${spell.slug ?? row.key}`, type: BATTLE_FORM_CANDIDATE_TYPE, cost: row.actions,
        label: nameOfPick(spell, pick), spellId: spell.id, entryId: entry.id, rowKey: row.key, effectUuid: pick.effect.uuid, formValue: pick.form.value, castRank,
        summary: summaryOf(spell, row, pick, ownDamage),
      });
    }
  }
  return out;
}

/** The closure buildCandidateList calls with its built candidates and the actions left: the form candidates for `combatant`, [] on any error (an offer never breaks a turn). */
export function battleFormOfferFor(combatant) {
  return (spellCandidates, actionsRemaining) => {
    try {
      const tokenDoc = tokenDocOf(combatant);
      return battleFormCandidates(combatant?.actor, { spellCandidates, actionsRemaining, tokenDoc, scene: tokenDoc?.parent ?? combatant?.combat?.scene ?? null });
    } catch (err) {
      console.error(`${MODULE_ID} | #3958: offering a battle form failed:`, err?.message ?? err);
      return [];
    }
  };
}

/**
 * Casts the picked battle-form spell on its caster and gives the caster the chosen form's effect: the cast (one slot, spent by pf2e inside entry.cast; no target) through
 * `core.castSpellEntry` with the check dialogs off (restored after, as castBuffSpellAndApply does), then `core.fromUuid(effect uuid)`, its copy with the ChoiceSet pick baked
 * in (applyChoice) and `system.level.value` set to the CAST rank (every BattleForm bracket compares to the effect's level; the pack effect carries the base rank), created on
 * the caster's own actor. `core`: { castSpellEntry, fromUuid, user }. Returns `{ performed, attacks: 0, text, tone, gmNote? }`; `performed: false` only when nothing was cast
 * (the pick no longer holds). Never throws: a failure after the cast is a GM note to create the form by hand (the slot is spent).
 */
export async function executeBattleFormSpell(combat, combatant, candidate, core) {
  const noop = { performed: false };
  let cast = false;
  try {
    const actor = combatant?.actor;
    if (!actor || (actor.type !== "character" && actor.type !== "npc") || inBattleForm(actor) || (actor.type === "npc" && currentForm(actor))) return noop;
    const entry = actor.spellcasting?.contents?.find((e) => e.id === candidate.entryId);
    const spell = entry?.spells?.contents?.find((s) => s.id === candidate.spellId);
    const row = spell ? findBattleFormRow(spell) : null;
    if (!entry || !spell || !row || row.key !== candidate.rowKey) return noop;
    const castRank = castRankOf(spell, entry);
    if (castRank === null || castRank < row.rank) return noop;
    const effectRow = row.effects.find((e) => e.uuid === candidate.effectUuid);
    const form = effectRow?.forms.find((f) => f.value === candidate.formValue && f.usable === true);
    const tier = tierAt(form, castRank);
    if (!effectRow || !form || !tier) return noop;
    const tokenDoc = tokenDocOf(combatant);
    const squares = squaresOf(tier.size);
    if (squares && !(tokenDoc && hugeFootprintFits(tokenDoc, tokenDoc.parent ?? combat?.scene, squares))) return noop;
    if (actor.type === "npc" && npcFormRefusal(actor, { form, tier, castRank })) return noop; // #4013: nothing is cast when the NPC cannot take the form

    const user = core.user?.();
    const prev = user?.flags?.pf2e?.settings?.showCheckDialogs;
    await user?.update?.({ "flags.pf2e.settings.showCheckDialogs": false });
    try {
      await core.castSpellEntry(combatant, entry, spell, { createMessage: true, rank: castRank });
      cast = true;
      const label = form.value ?? effectLabel(effectRow.name);
      const done = (extra = {}) => ({ performed: true, attacks: 0, text: `${spell.name}: becomes ${label} (rank ${castRank})`, tone: "success", ...extra });
      const hand = (why) => done({ text: `${spell.name} cast at rank ${castRank}, but ${why}`, tone: "failure", gmNote: `${spell.name}: the slot is spent but the ${label} form was not applied (${why}) -- create "${effectRow.name}" on ${actor.name} by hand and pick ${label}` });
      if (actor.type === "npc") {
        // #4013: pf2e's BattleForm rule skips NPCs, so the module applies the form itself (npc-battle-form.mjs); a failure here is a GM note, the slot is spent.
        const applied = await applyNpcBattleForm(combat, combatant, { spell, row, effectUuid: candidate.effectUuid, formValue: candidate.formValue, castRank }, core);
        return applied.performed ? done({ text: applied.text }) : hand(applied.text);
      }
      const effectDoc = await core.fromUuid(effectRow.uuid);
      if (typeof effectDoc?.toObject !== "function") return hand("the effect could not be found");
      let source = effectDoc.toObject();
      source = { ...source, system: { ...source.system, level: { ...source.system?.level, value: castRank } } };
      if (effectRow.choiceSet) {
        const ruleIndex = (source.system?.rules ?? []).findIndex((r) => r?.key === "ChoiceSet");
        source = ruleIndex < 0 ? null : applyChoice(source, actor, { ruleIndex, value: form.value }, (k) => k);
        if (!source) return hand("the form could not be chosen");
      }
      const made = await actor.createEmbeddedDocuments("Item", [source]);
      if (!Array.isArray(made) || !made.length) return hand("the actor did not take the effect");
      return done();
    } finally {
      await user?.update?.({ "flags.pf2e.settings.showCheckDialogs": prev });
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #3958: casting a battle form failed:`, err?.message ?? err);
    if (!cast) return noop;
    return { performed: true, attacks: 0, text: `${candidate?.summary ?? "A battle-form spell"}: cast, but the form was not applied`, tone: "failure", gmNote: `Battle form: the slot is spent but the effect was not applied (${err?.message ?? err}) -- create the form by hand` };
  }
}
