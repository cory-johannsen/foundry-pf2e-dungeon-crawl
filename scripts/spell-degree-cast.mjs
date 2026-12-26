import { descriptionHash } from "./npc-prose-table.mjs";
import { degreeRowProblems } from "./npc-save-overrides-table.mjs";
import { routineItemFor } from "./hazard-routine-save.mjs";
import { withModuleRoll } from "./module-roll-marker.mjs";

/**
 * #3685: a reviewed spell cast by a hazard (the Wheel of Misery's Sleep, Paralyze, Blindness and Enfeeble) with its per-degree conditions.
 * `data/spell-degree-rows.json` holds one row per spell, pinned to the pack spell's text by `descriptionHash` (a changed text disables the row, whole or
 * nothing). A row is `{ key, name, spellUuid, descriptionHash, save, area: { kind: "single" } | { kind: "burst", feet }, degrees, reviewer, fixture }`;
 * `degrees` is the vocabulary applyNpcAbilityDegree reads (conditions with `durationSeconds` as seconds, `targetNextTurnStart`, `actorNextTurnStart` or
 * null; timed penalties; `immuneSeconds`; `none`; a `gmNote`), validated by the one degree validator of npc-save-overrides-table.mjs (reused, not copied).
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
const BANNED_DEGREE_KEYS = ["after", "effectItem", "effects"]; // other families' outcome kinds: a spell row is conditions, penalties, an immunity window and a GM note
const SPELL_UUID_RE = /^Compendium\.pf2e\.spells-srd\.Item\.[A-Za-z0-9]{16}$/;
const HASH_RE = /^[0-9a-f]{14}$/;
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
      p.push(...degreeRowProblems(d, where));
      if (!isObj(d)) continue;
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
function degreeItemFor(hazard, spellName, spell) {
  const base = routineItemFor(hazard, { traits: [...(spell?.system?.traits?.value ?? [])] });
  return { ...base, id: `${base.id}:${slugOf(spellName)}`, name: spellName };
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
 * Casts the proxy's spell (`handle = { entryId, spellId }`, the proxy caster's own entry and spell) and applies `row`'s degree to each of `targets`: a target
 * inside its temporary-immunity window is skipped; the rest roll their own save (DC from the entry) and get their own degree through `core.applyDegree`,
 * attributed to the real hazard combatant (`opts.hazard`, never the discarded proxy). One target's failure is a note and never stops the next.
 * `opts = { hazard, post?, whisper?, worldTime? }`. Resolves `{ results: [{ targetId, name, outcome, applied }], notes, dc }`, or null when the entry or the spell
 * is not on the caster. A throw from the cast itself reaches the caller (hazard-routine-cast.mjs turns it into a GM card).
 */
export async function castSpellDegreeRow(core, caster, targets, handle, row, opts = {}) {
  const entry = caster?.actor?.spellcasting?.contents?.find((e) => e.id === handle?.entryId);
  const spell = entry?.spells?.contents?.find((s) => s.id === handle?.spellId);
  if (!entry || !spell) return null;
  const hazard = opts.hazard ?? caster;
  const combat = caster.combat ?? hazard.combat;
  return withModuleRoll(() => withDialogsOff(async () => {
    await core.castSpellEntry(caster, entry, spell, { createMessage: true });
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
        const outcome = await core.rollSaveWithReactions(combat, caster, target, row.save, dc, { spell });
        const degree = outcome ? row.degrees[outcome] : null;
        if (!degree) {
          notes.push(`${target.name}: no save result; resolve ${row.name} by hand`);
          continue;
        }
        const { gmNote, ...apply } = structuredClone(degree);
        const applied = await core.applyDegree(combat, hazard, item, target, apply, { dc });
        results.push({ targetId: target.id, name: target.name, outcome, applied });
        lines.push(`${esc(target.name)}: ${outcome} (${applied})`);
        if (gmNote) notes.push(`${target.name}: ${gmNote.replaceAll("{dc}", String(dc))}`);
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
