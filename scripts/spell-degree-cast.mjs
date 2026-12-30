import { descriptionHash } from "./npc-prose-table.mjs";
import { degreeRowProblems } from "./npc-save-overrides-table.mjs";
import { routineItemFor } from "./hazard-routine-save.mjs";
import { withModuleRoll } from "./module-roll-marker.mjs";
import { createCopiesOnEachSegment, troopCondition } from "./troop-segments.mjs"; // #3799

/**
 * #3685: a reviewed spell cast by a hazard (the Wheel of Misery's Sleep, Paralyze, Blindness and Enfeeble) with its per-degree conditions.
 * `data/spell-degree-rows.json` holds one row per spell, pinned to the pack spell's text by `descriptionHash` (a changed text disables the row, whole or
 * nothing). A row is `{ key, name, spellUuid, descriptionHash, save, area: { kind: "single" } | { kind: "burst", feet }, degrees, reviewer, fixture }`;
 * `degrees` is the vocabulary applyNpcAbilityDegree reads (conditions with `durationSeconds` as seconds, `targetNextTurnStart`, `actorNextTurnStart` or
 * null; timed penalties; `immuneSeconds`; `none`; a `gmNote`), validated by the one degree validator of npc-save-overrides-table.mjs (reused, not copied).
 * #3799: a degree may also carry `turnEndSave: { stat, reduceRounds }` (Paralyze's critical failure): the cast then writes a turn-end ongoing record on the
 * target (`writeTurnEndRecord`) that ongoing-schedule.mjs rolls at the end of each of the target's turns; the field is read here, not by the shared validator.
 * #3988: a degree may carry `hold: { condition: "immobilized" | "restrained", subject }` (Ranage's Circle: "can Escape ... with a check against your spell DC"): when the
 * target REALLY gained that condition the cast writes the Escape marker (Solidify Mist's token flag, `core.markHeld`, no zone Region; `core.heldMarker(target)` reads an existing one) with the cast's own spell DC,
 * so the existing Escape is offered and a success frees the creature. The DC is never stored in the row.
 *
 * `castSpellDegreeRow` casts the spell through the proxy caster's own entry (hazard-cast.mjs builds the proxy; hazard-routine-cast.mjs calls this inside it),
 * rolls each target's save and applies that target's degree row. #2388: this file never imports dungeon-combat.mjs; `core` (dungeon-combat.mjs
 * SPELL_DEGREE_CORE) supplies castSpellEntry(combatant, entry, spell, opts), rollSaveWithReactions(combat, caster, target, save, dc, { spell }),
 * applyDegree(combat, combatant, item, target, degree, { dc }) and getImmunityUntil(combat, itemId, targetId).
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const SAVES = ["fortitude", "reflex", "will"];
const DEGREE_KEYS = ["criticalSuccess", "success", "failure", "criticalFailure"];
const ROW_KEYS = ["key", "name", "spellUuid", "descriptionHash", "save", "area", "degrees", "reviewer", "fixture"];
const HOLD_CONDITIONS = ["immobilized", "restrained"];
const BANNED_DEGREE_KEYS = ["after", "effectItem", "effects"]; // other families' outcome kinds: a spell row is conditions, penalties, an immunity window and a GM note
const SPELL_UUID_RE = /^Compendium\.pf2e\.spells-srd\.Item\.[A-Za-z0-9]{16}$/;
const HASH_RE = /^[0-9a-f]{14}$/;
const ROUND_SECONDS = 6;
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nonEmpty = (s) => typeof s === "string" && s.trim().length > 0;
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const slugOf = (s) => String(s ?? "spell").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function areaProblems(a) {
  if (!isObj(a)) return ["area must be { kind: single } or { kind: burst, feet }"];
  if (a.kind === "single") return Object.keys(a).length === 1 ? [] : ["area: a single-creature area has no other field"];
  if (a.kind === "burst") return Number.isInteger(a.feet) && a.feet > 0 && Object.keys(a).length === 2 ? [] : ["area: a burst needs a positive whole number of feet"];
  return ["area.kind must be single or burst"];
}

/** #3799: the problems with a degree's `turnEndSave` ({ stat, reduceRounds }: a save, a positive whole number of rounds; the degree has a timed condition to shorten). */
function turnEndSaveProblems(d, where) {
  const t = d.turnEndSave;
  const p = [];
  const ok = isObj(t) && SAVES.includes(t.stat) && Number.isInteger(t.reduceRounds) && t.reduceRounds > 0 && Object.keys(t).length === 2;
  if (!ok) p.push(`${where}.turnEndSave must be { stat: one of ${SAVES.join("/")}, reduceRounds: a positive whole number }`);
  if (d.none === true || !(Array.isArray(d.conditions) && d.conditions.some((c) => Number.isInteger(c?.durationSeconds) && c.durationSeconds > 0))) {
    p.push(`${where}.turnEndSave needs a degree with a timed condition (a number of seconds) to shorten`);
  }
  return p;
}

/** #3988: the problems with a degree's `hold` ({ condition, subject }: a held condition the degree applies, and what holds the creature). */
function holdProblems(d, where) {
  const h = d.hold;
  const p = [];
  const ok = isObj(h) && HOLD_CONDITIONS.includes(h.condition) && nonEmpty(h.subject) && Object.keys(h).length === 2;
  if (!ok) p.push(`${where}.hold must be { condition: one of ${HOLD_CONDITIONS.join("/")}, subject: a non-empty string } and nothing else`);
  else if (d.none === true || !(Array.isArray(d.conditions) && d.conditions.some((c) => c?.slug === h.condition))) p.push(`${where}.hold names ${h.condition}, a condition the degree applies`);
  return p;
}

/** The problems with one table row (empty when valid). */
export function spellDegreeEntryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  for (const k of Object.keys(e)) if (!ROW_KEYS.includes(k)) p.push(`unknown field ${JSON.stringify(k)}`);
  if (!/^spell-degree\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be spell-degree|<slug>");
  if (!nonEmpty(e.name)) p.push("name required");
  if (!SPELL_UUID_RE.test(String(e.spellUuid))) p.push("spellUuid must be a Compendium.pf2e.spells-srd spell link by id");
  if (!HASH_RE.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!SAVES.includes(e.save)) p.push(`save must be one of ${SAVES.join("/")}`);
  p.push(...areaProblems(e.area));
  if (!isObj(e.degrees) || !DEGREE_KEYS.every((d) => d in e.degrees)) p.push(`degrees must hold ${DEGREE_KEYS.join(", ")}`);
  if (isObj(e.degrees)) {
    for (const k of Object.keys(e.degrees)) if (!DEGREE_KEYS.includes(k)) p.push(`unknown degree ${k}`);
    for (const k of DEGREE_KEYS) {
      if (!(k in e.degrees)) continue;
      const d = e.degrees[k];
      const where = `degrees.${k}`;
      const { turnEndSave, hold, ...shared } = isObj(d) ? d : {}; // #3799, #3988: the shared degree validator does not know turnEndSave or hold; they are checked here
      p.push(...degreeRowProblems(isObj(d) ? shared : d, where));
      if (!isObj(d)) continue;
      if ("turnEndSave" in d) p.push(...turnEndSaveProblems(d, where));
      if ("hold" in d) p.push(...holdProblems(d, where));
      for (const b of BANNED_DEGREE_KEYS) if (b in d) p.push(`${where}: unknown degree field ${b} (a spell row has conditions, penalties, immuneSeconds and a gmNote)`);
      if (d.none === true && ((d.conditions?.length ?? 0) > 0 || (d.penalties?.length ?? 0) > 0)) p.push(`${where}: a degree with no effect (none) has no conditions or penalties`);
      if (d.none === false && !(d.conditions?.length || d.penalties?.length)) p.push(`${where}: a degree that is not none needs a condition or a penalty`);
    }
  }
  if (!nonEmpty(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash || Object.keys(f).length !== 2) p.push("fixture must be { name, descriptionHash } equal to the row's own");
  return p;
}

/** The problems with the whole table (empty when valid), each prefixed with its row. Mirrors data/schema/spell-degree-rows.schema.json. */
export function validateSpellDegreeTable(raw) {
  if (!isObj(raw) || !Array.isArray(raw.entries)) return ["table must be an object with an entries array"];
  const p = [];
  if (raw.version !== 1) p.push("version must be 1");
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    p.push(...spellDegreeEntryProblems(e).map((m) => `${where}: ${m}`));
    if (!isObj(e)) return;
    if (keys.has(e.key)) p.push(`${where}: duplicate key`);
    keys.add(e.key);
    const pin = `${e.name}|${e.descriptionHash}`;
    if (pins.has(pin)) p.push(`${where}: duplicate name and descriptionHash`);
    pins.add(pin);
  });
  return p;
}

let TABLE_CACHE = null;

async function fetchShipped() {
  const res = await fetch(`modules/${MODULE_ID}/data/spell-degree-rows.json`);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** The validated shipped rows. A bad row is logged and dropped, the rest load; never rejects (a failure is not cached). `fetchJson` is the test seam. */
export async function loadSpellDegreeTable(fetchJson = fetchShipped, { log = (m) => console.error(m), fresh = false } = {}) {
  if (TABLE_CACHE && !fresh) return TABLE_CACHE;
  try {
    const raw = await fetchJson();
    if (!isObj(raw) || !Array.isArray(raw.entries)) throw new Error("table must be an object with an entries array");
    const keys = new Set();
    const rows = [];
    for (const e of raw.entries) {
      const bad = spellDegreeEntryProblems(e);
      if (!bad.length && keys.has(e.key)) bad.push("duplicate key");
      if (bad.length) { log(`${MODULE_ID} | #3685: skipping spell-degree row ${isObj(e) && e.name ? e.name : "(unnamed)"}: ${bad.join("; ")}`); continue; }
      keys.add(e.key);
      rows.push(e);
    }
    TABLE_CACHE = rows;
    return rows;
  } catch (err) {
    log(`${MODULE_ID} | #3685: spell-degree table unavailable: ${err?.message ?? err}`);
    return [];
  }
}

/** The loaded table, or [] before `loadSpellDegreeTable` has resolved. */
export const getSpellDegreeTable = () => TABLE_CACHE ?? [];

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSpellDegreeTable(rows) {
  TABLE_CACHE = rows;
}

/** `{ row, reason }`: the row whose name and text hash both match `spell`, or null with the plain-words reason a card gives the GM. */
export function lookupSpellDegreeRow(table, spell, hashOf = descriptionHash) {
  if (!spell || typeof spell !== "object") return { row: null, reason: "there is no spell to read" };
  const name = spell.name;
  const named = (Array.isArray(table) ? table : []).filter((r) => r.name === name);
  if (!named.length) return { row: null, reason: `${name} has no reviewed row in the spell-degree table` };
  const hash = hashOf(spell.system?.description?.value);
  const row = named.find((r) => r.descriptionHash === hash) ?? null;
  return row ? { row, reason: null } : { row: null, reason: `${name}'s text has changed since it was reviewed, so the module no longer knows what it says` };
}

/** The reviewed row for `spell` (name and text hash both match), or null. */
export function spellDegreeRowFor(table, spell, hashOf = descriptionHash) {
  return lookupSpellDegreeRow(table, spell, hashOf).row;
}

/** The ability item a hazard's cast degree is attributed to: a stand-in (a hazard has no item for its spell) whose id keys the immunity window by hazard AND spell. */
export function degreeItemFor(hazard, spellName, spell) {
  const base = routineItemFor(hazard, { traits: [...(spell?.system?.traits?.value ?? [])] });
  return { ...base, id: `${base.id}:${slugOf(spellName)}`, name: spellName };
}

/**
 * #3799: writes the turn-end ongoing record a degree's `turnEndSave` asks for: one effect on `target` (and on every segment of a troop) holding the record
 * ongoing-schedule.mjs reads (`resolveTurnEndSave`'s reducing branch): `save { stat, dc }` with the caster's spell DC at cast time (`ctx.dc`), `expiresAt`
 * the longest timed condition the degree applied (world seconds from `ctx.now`), `turnEndReduceSeconds` (`reduceRounds` x 6), `sourceAbility` the row name,
 * `grantedItemIds` the condition items this cast made (the ones `ctx.applied`, applyDegree's text, names as applied and not negated or already there).
 * `ctx = { dc, now, applied, hazard, row }`: the source is the real hazard combatant (the proxy caster is never persisted). A target the condition did not
 * reach gets no record. Never throws; resolves whether a record was written (false when there was nothing to shorten or the effect could not be created).
 */
export async function writeTurnEndRecord(target, item, degree, { dc, now, applied, hazard, row }) {
  const save = degree?.turnEndSave;
  if (!save) return false;
  const took = new Set(String(applied ?? "").split(", "));
  const conditions = (degree.conditions ?? []).filter((c) => Number.isInteger(c.durationSeconds) && took.has(c.value != null ? `${c.slug} ${c.value}` : c.slug));
  if (!conditions.length) return false;
  const ids = conditions.map((c) => troopCondition(target.actor, c.slug)?.id).filter((id) => id != null);
  const record = {
    key: row.key, sourceAbility: row.name, sourceCombatantId: hazard?.id ?? null, sourceActorId: hazard?.actor?.id ?? null,
    save: { stat: save.stat, dc },
    grants: conditions.map((c) => ({ slug: c.slug, value: c.value ?? null })),
    expiresAt: now + Math.max(...conditions.map((c) => c.durationSeconds)), nextSaveAt: null, decay: null,
    maxValue: null, extendRounds: 0, immuneUntil: null,
    traits: [...(item?.system?.traits?.value ?? [])], outcome: "criticalFailure", grantedItemIds: ids,
    turnEndSave: true, turnEndReduceSeconds: save.reduceRounds * ROUND_SECONDS,
  };
  const source = {
    name: `${row.name} (turn-end save)`, type: "effect", img: item?.img ?? "icons/svg/downgrade.svg",
    system: {
      description: { value: `<p>${esc(row.name)}: at the end of each of its turns the creature can attempt a new ${esc(save.stat)} DC ${dc} save: a success shortens it by ${save.reduceRounds} round${save.reduceRounds === 1 ? "" : "s"}, a critical success ends it.</p>` },
      duration: { value: -1, unit: "unlimited", sustained: false, expiry: null },
      level: { value: target.actor?.level ?? 0 }, rules: [], tokenIcon: { show: false }, traits: { value: [] },
      context: { origin: { actor: hazard?.actor?.uuid ?? null, token: hazard?.token?.uuid ?? null, item: null, spellcasting: null, rollOptions: [] }, target: { actor: target.actor?.uuid ?? null, token: target.token?.uuid ?? null }, roll: null },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, ongoing: record } },
  };
  try {
    return (await createCopiesOnEachSegment(target, source)).ok === true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3799: recording ${row.name}'s turn-end save for ${target?.name} failed:`, err?.message ?? err);
    return false;
  }
}

/** #3799: whether `applied` (applyDegree's text) says one of `degree`'s conditions was newly applied (not negated, not already there). */
function conditionTaken(degree, applied) {
  const took = new Set(String(applied ?? "").split(", "));
  return (degree.conditions ?? []).some((c) => took.has(c.value != null ? `${c.slug} ${c.value}` : c.slug));
}

/**
 * #3988: records the Escape for a degree's `hold` when the target REALLY gained the condition (applyDegree's text names it bare: not negated, not already
 * there, not failed). The marker is the burst's (#3718 recordHolds) without a zone Region: `endsWhen: ["escape"]` only, so the Region hooks never free it. A
 * creature already held (a Solidify Mist or burst marker on its token) keeps that marker. A failure to record is a GM note and never stops the cast.
 */
async function recordHold(core, hazard, target, hold, dc, applied, row, notes) {
  if (!String(applied ?? "").split(", ").includes(hold.condition)) return;
  const label = `${hold.condition[0].toUpperCase()}${hold.condition.slice(1)}`;
  try {
    if (core.heldMarker?.(target)) { // area-move.mjs reaches this file through trap-combat.mjs, so the flag read is the core's, not an import
      notes.push(`${target.name}: already held by another effect, so ${row.name}'s ${label} has no Escape record; it can Escape ${hold.subject} (DC ${dc}) by hand`);
      return;
    }
    if (typeof core.markHeld !== "function") throw new Error("no way to record a hold");
    await core.markHeld(target, { escapeDC: dc, sourceId: hazard.id, endsWhen: ["escape"], subject: hold.subject, ...(hold.condition === "immobilized" ? {} : { condition: hold.condition }) });
  } catch (err) {
    console.error(`${MODULE_ID} | #3988: recording ${row.name}'s hold on ${target?.name} failed:`, err?.message ?? err);
    notes.push(`${target?.name}: ${row.name}'s hold could not be recorded (${err?.message ?? err}); remove ${label} by hand when ${hold.subject} let go`);
  }
}

/** Runs `fn` with pf2e's check and damage dialogs off (the cast and the saves are the module's own), restoring the user's settings after, also when `fn` throws. */
async function withDialogsOff(fn) {
  const user = globalThis.game?.user;
  if (typeof user?.update !== "function") return fn();
  const prevCheck = user.flags?.pf2e?.settings?.showCheckDialogs;
  const prevDamage = user.flags?.pf2e?.settings?.showDamageDialogs;
  await user.update({ "flags.pf2e.settings.showCheckDialogs": false, "flags.pf2e.settings.showDamageDialogs": false });
  try {
    return await fn();
  } finally {
    await user.update({ "flags.pf2e.settings.showCheckDialogs": prevCheck, "flags.pf2e.settings.showDamageDialogs": prevDamage });
  }
}

/**
 * #4298: applies one reviewed degree to one target: the degree's conditions through `core.applyDegree` (attributed to `hazard`, the real caster combatant), then its
 * `gmNote`, its Escape `hold` and its `turnEndSave` record. The one body `castSpellDegreeRow` runs per target, shared with a player's plain spell on an AI target
 * (reaction-intercept.mjs). Results, lines and notes accumulate in the arrays passed in; a throw reaches the caller.
 */
export async function applyRowDegreeTo(core, { hazard, combat, target, row, outcome, degree, dc, item, now, results, lines, notes }) {
  const { gmNote, turnEndSave, hold, ...apply } = structuredClone(degree);
  const applied = await core.applyDegree(combat, hazard, item, target, apply, { dc });
  results.push({ targetId: target.id, name: target.name, outcome, applied });
  lines.push(`${esc(target.name)}: ${outcome} (${applied})`);
  if (gmNote) notes.push(`${target.name}: ${gmNote.replaceAll("{dc}", String(dc))}`);
  if (hold) await recordHold(core, hazard, target, hold, dc, applied, row, notes); // #3988
  if (turnEndSave && !(await writeTurnEndRecord(target, item, degree, { dc, now, applied, hazard, row })) && conditionTaken(degree, applied)) {
    notes.push(`${target.name}: at the end of each of its turns it can attempt a new ${turnEndSave.stat[0].toUpperCase()}${turnEndSave.stat.slice(1)} DC ${dc} save to reduce the remaining duration by ${turnEndSave.reduceRounds} round${turnEndSave.reduceRounds === 1 ? "" : "s"}; a critical success ends it. The module could not record this; apply it by hand.`);
  }
}

/**
 * Casts the proxy's spell (`handle = { entryId, spellId }`, the proxy caster's own entry and spell) and applies `row`'s degree to each of `targets`: a target
 * inside its temporary-immunity window is skipped; the rest roll their own save (DC from the entry) and get their own degree through `core.applyDegree`,
 * attributed to the real hazard combatant (`opts.hazard`, never the discarded proxy). One target's failure is a note and never stops the next.
 * `opts = { hazard, post?, whisper?, worldTime?, castOptions?, skipTarget? }` (#3900: castOptions go to the cast, e.g. an NPC caster's target; #4132: `skipTarget(target) -> Promise<boolean>`, true leaves that target unaffected with no save, after the cast and the immunity-window skip). Resolves `{ results: [{ targetId, name, outcome, applied }], notes, dc }`, or null when the entry or the spell
 * is not on the caster. A throw from the cast itself reaches the caller (hazard-routine-cast.mjs turns it into a GM card).
 */
export async function castSpellDegreeRow(core, caster, targets, handle, row, opts = {}) {
  const entry = caster?.actor?.spellcasting?.contents?.find((e) => e.id === handle?.entryId);
  const spell = entry?.spells?.contents?.find((s) => s.id === handle?.spellId);
  if (!entry || !spell) return null;
  const hazard = opts.hazard ?? caster;
  const combat = caster.combat ?? hazard.combat;
  return withModuleRoll(() => withDialogsOff(async () => {
    await core.castSpellEntry(caster, entry, spell, { createMessage: true, ...opts.castOptions }); // #3900: castOptions (the target) for an NPC's cast; a hazard passes none
    const dc = entry.statistic?.dc?.value ?? 10;
    const item = degreeItemFor(hazard, row.name, spell);
    const now = opts.worldTime?.() ?? globalThis.game?.time?.worldTime ?? 0;
    const results = [];
    const notes = [];
    const lines = [];
    for (const target of Array.from(targets ?? [])) {
      try {
        if (now < (core.getImmunityUntil?.(combat, item.id, target.id) ?? 0)) {
          lines.push(`${esc(target.name)}: temporarily immune`);
          continue;
        }
        if (await opts.skipTarget?.(target)) { // #4132: an NPC caster's flat check (Hidden DC 11, Concealed DC 5) failed: the target is unaffected, no save is rolled; a hazard's cast passes none
          lines.push(`${esc(target.name)}: unaffected`);
          continue;
        }
        const outcome = await core.rollSaveWithReactions(combat, caster, target, row.save, dc, { spell });
        const degree = outcome ? row.degrees[outcome] : null;
        if (!degree) {
          notes.push(`${target.name}: no save result; resolve ${row.name} by hand`);
          continue;
        }
        await applyRowDegreeTo(core, { hazard, combat, target, row, outcome, degree, dc, item, now, results, lines, notes });
      } catch (err) {
        console.warn(`${MODULE_ID} | #3685: ${row.name} against ${target?.name} failed:`, err?.message ?? err);
        notes.push(`${target?.name}: ${row.name} failed (${err?.message ?? err}); resolve it by hand`);
      }
    }
    if (lines.length) await opts.post?.(`<p><strong>${esc(row.name)}</strong>: ${lines.join("; ")}.</p>`);
    if (notes.length) await (opts.whisper ?? opts.post)?.(`<p>${notes.map(esc).join("</p><p>")}</p>`);
    return { results, notes, dc };
  }));
}
