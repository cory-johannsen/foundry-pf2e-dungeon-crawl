/**
 * #3708: say why a joined gallery hazard (the Poisoned Dart Gallery's Continuous Barrage, #3446) cannot fire. A leaf: pure `whyBarrageSkipped` reads
 * the combat and returns one cause per hazard combatant that has a real SETUP problem; `reportSkips` whispers each cause once per session. It never
 * changes what fires (hazard-action-trigger.mjs `barrageSources` is untouched) and never throws.
 *
 * Silent by design (not problems): a creature outside the room, an unjoined hazard, an unperformed action, a hazard's own action. The changed-text
 * case keeps its existing drift whisper (hazardReactionsFor `onDrift`) and is NOT a cause here; this file never calls `hazardReactionsFor`, whose
 * drift memo it would otherwise burn.
 *
 * `renamed` identity (VERIFIED LIVE, v0.134.541): a hazard actor has NO slug (`actor.slug` and `system.slug` are null, also for a renamed copy);
 * what survives a rename is `_stats.compendiumSource` (a `Compendium.pf2e.hazards.Actor.<id>` uuid). The gallery is recognised by exact name; a
 * renamed copy is an actor whose source resolves (`deps.sourceNameOf(uuid)`, default `fromUuidSync`) to a reviewed entry's hazard name while its own
 * name differs. An actor with no source (hand-made), or an unresolvable one, is never `renamed`; an exact-name actor whose source resolves to a
 * different hazard is not the module's gallery and is not diagnosed.
 */
import { getHazardReactionTable } from "./hazard-reactions.mjs";
import { hazardAreaFor } from "./hazard-area.mjs";
import { isHazardCombatant } from "./hazard-turn.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TRIGGER_KIND = "actionFinished";
export const DIAGNOSIS_CAUSES = Object.freeze(["no-token", "disabled", "destroyed", "renamed", "no-room"]);

const FALLBACK = Object.freeze({
  "no-token": "{hazard} is joined to the combat but its token is not on this scene, so it cannot fire. Put its token back on the scene.",
  disabled: "{hazard} is joined to the combat but is disabled, so it cannot fire. Re-enable it, or remove it from the combat.",
  destroyed: "{hazard} is joined to the combat but is destroyed (0 hit points), so it cannot fire. Restore its hit points, or remove it from the combat.",
  renamed: "{hazard} is named '{name}' but the module only recognises its compendium name '{expected}', so it cannot fire. Rename it back to '{expected}'.",
  "no-room": "{hazard} is joined to the combat but no dungeon room is under its token, so it cannot fire. Move its token into a room.",
});

const listOf = (c) => Array.from(c?.contents ?? c ?? []);

// ---- the gate trace (#3708) ----
// A live run that fires nothing looks the same whichever gate stopped it, so every early return on the action-finished path writes ONE console.info
// line (never chat, never a whisper) naming the gate and the values it compared, once per (gate, id) until reload. It never changes what fires.
const traced = new Set();
/** Test seam: forget what was already traced. */
export function resetTriggerTrace() {
  traced.clear();
}
/** A short, single-line rendering of any value for a trace line. */
export function describeValue(v) {
  if (v === null) return "null";
  if (v === undefined) return "undefined";
  if (typeof v === "string") return `'${v}'`;
  if (Array.isArray(v)) return `array(${v.length})`;
  if (typeof v === "object") return `{${Object.keys(v).slice(0, 6).join(",")}${"skipped" in v ? ` skipped=${describeValue(v.skipped)}` : ""}${"performed" in v ? ` performed=${v.performed}` : ""}}`;
  return String(v);
}
/** Report a stop once per (gate, id). `detail` (a string, or a function returning one) holds the values compared and is only evaluated for a stop not yet reported. */
export function traceTrigger(gate, id, detail) {
  const key = `${gate}|${id ?? ""}`;
  if (traced.has(key)) return;
  traced.add(key);
  try {
    const text = String(typeof detail === "function" ? detail() : detail).replace(/\s+/g, " ");
    console.info(`${MODULE_ID} | #3708 trigger-trace ${gate}: ${text}`);
  } catch {
    try { console.info(`${MODULE_ID} | #3708 trigger-trace ${gate}: (trace failed)`); } catch { /* a trace never changes what the trigger does */ }
  }
}
const rawSource = (actor) => actor?._stats?.compendiumSource ?? actor?.flags?.core?.sourceId ?? null;

const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fill = (text, data) => text.replace(/\{(\w+)\}/g, (_, k) => esc(data[k] ?? ""));

const isDisabled = (actor) => Boolean(flagOf(actor, "trapDisabled"));
const isDestroyed = (actor) => {
  const hp = actor?.system?.attributes?.hp;
  return Boolean(actor?.system?.attributes?.hasHealth) && Number.isFinite(hp?.value) && hp.value <= 0;
};

/** The pack name of the compendium actor `actor` was made from, or null (no source, or one that does not resolve). */
function sourceNameOf(actor, deps) {
  try {
    const sourceId = actor._stats?.compendiumSource ?? actor.flags?.core?.sourceId ?? null;
    if (!sourceId) return null;
    const name = deps.sourceNameOf ? deps.sourceNameOf(sourceId) : globalThis.fromUuidSync?.(sourceId)?.name;
    return name ? String(name) : null;
  } catch {
    return null;
  }
}

/**
 * `[{ hazardCombatant, cause }]`: for each joined hazard combatant of `combat` that is the module's own gallery (by name, or a renamed copy) and has a
 * setup problem, the first cause that applies (renamed, no-token, disabled, destroyed, no-room). Pure; `[]` for a hazard, a combatant with no token
 * or an unreadable combat. `deps = { table?, hazardArea?, sourceNameOf?, isHazardCombatant? }`.
 */
export function whyBarrageSkipped(combat, combatant, deps = {}) {
  const out = [];
  try {
    const isHazard = deps.isHazardCombatant ?? isHazardCombatant;
    if (!combat || !combatant?.token || isHazard(combatant) || combatant.actor?.type === "hazard") {
      traceTrigger("why-skip-combatant", combatant?.id, () => `combat=${combat?.id ?? "?"} combatant=${combatant?.name ?? "?"} hasToken=${Boolean(combatant?.token)} isHazardCombatant=${Boolean(combatant && isHazard(combatant))} actorType=${combatant?.actor?.type ?? "?"}: the diagnosis only reads a creature with a token`);
      return out;
    }
    const full = deps.table ?? getHazardReactionTable();
    const table = full.filter((e) => e.trigger?.kind === TRIGGER_KIND && e.status === "on");
    if (!table.length) {
      traceTrigger("why-empty-table", combat.id, () => `rows=${table.length} loadedRows=${full.length}: no on actionFinished row (the table is [] until it has loaded)`);
      return out;
    }
    const all = listOf(combat.combatants);
    const live = all.filter((c) => !isHazard(c));
    const hazards = all.filter(isHazard);
    if (!hazards.length) {
      const typed = all.filter((c) => c.actor?.type === "hazard");
      traceTrigger("why-no-flagged-hazard", combat.id, () => `combatants=${all.length} hazardTyped=${typed.length} flagged=0 names=[${typed.map((c) => c.name).join("|")}]: no combatant carries the module's hazardCombatant flag`);
    }
    for (const h of hazards) {
      try {
        const actor = h.actor;
        if (!actor) { traceTrigger("why-no-actor", h.id, () => `combatant=${h.name ?? "?"}: the hazard combatant has no actor`); continue; }
        const hid = actor.id ?? h.id;
        let cause = null;
        const source = sourceNameOf(actor, deps);
        const byName = table.some((e) => e.hazard === actor.name);
        if (byName && source && source !== actor.name) { // same name, a different hazard's source: not the module's gallery
          traceTrigger("why-other-source", hid, () => `name='${actor.name}' source='${rawSource(actor)}' resolves to '${source}': not the module's gallery`);
          continue;
        }
        if (byName) {
          if (!h.token) cause = "no-token";
          else if (isDisabled(actor)) cause = "disabled";
          else if (isDestroyed(actor)) cause = "destroyed";
          else if (((deps.hazardArea ?? hazardAreaFor)(combat.scene, h.token, { combatants: live })) === null) cause = "no-room";
        } else {
          const entry = source ? table.find((e) => e.hazard === source) : null;
          if (entry) {
            traceTrigger("why-cause", hid, () => `name='${actor.name}' cause=renamed expected='${entry.hazard}' source='${rawSource(actor)}'`);
            out.push({ hazardCombatant: h, cause: "renamed", expected: entry.hazard }); continue;
          }
          traceTrigger("why-unresolved-source", hid, () => `name='${actor.name}' source=${describeValue(rawSource(actor))} resolved=${describeValue(source)} rows=[${table.map((e) => e.hazard).join("|")}]: not a gallery by name and no reviewed row matches its source`);
        }
        if (cause) {
          traceTrigger("why-cause", hid, () => `name='${actor.name}' cause=${cause}`);
          out.push({ hazardCombatant: h, cause });
        } else if (byName) {
          traceTrigger("why-no-cause", hid, () => `name='${actor.name}' hasToken=${Boolean(h.token)} disabled=${isDisabled(actor)} destroyed=${isDestroyed(actor)}: no setup problem, nothing to report`);
        }
      } catch { /* one unreadable hazard never hides another */ }
    }
  } catch { /* diagnosing never throws */ }
  return out;
}

const seenSet = new Set();
/** Test seam: forget what this session already reported. */
export function resetDiagnosisSession() {
  seenSet.clear();
}

const textFor = (cause, data) => {
  const key = `PF2EDC.Dungeon.Trap.Diagnosis.${cause}`;
  const t = globalThis.game?.i18n?.format?.(key, data);
  return t && t !== key ? t : fill(FALLBACK[cause], data);
};

/**
 * Whispers one plain sentence per skip, once per `<hazardActorId>|<cause>` per session. Returns the causes posted. A throwing whisper is caught and
 * leaves the cause unreported (so it is retried). `deps = { whisper, seen? }`.
 */
export async function reportSkips(skips, deps = {}) {
  const posted = [];
  const seen = deps.seen ?? seenSet;
  for (const skip of Array.isArray(skips) ? skips : []) {
    try {
      const actor = skip?.hazardCombatant?.actor;
      if (!actor || !DIAGNOSIS_CAUSES.includes(skip.cause)) {
        traceTrigger("report-bad-skip", actor?.id ?? skip?.cause, () => `actor=${Boolean(actor)} cause=${describeValue(skip?.cause)}`);
        continue;
      }
      const key = `${actor.id ?? skip.hazardCombatant.id}|${skip.cause}`;
      if (seen.has(key)) {
        traceTrigger("report-seen", key, () => `${key} was already whispered this session`);
        continue;
      }
      const expected = skip.cause === "renamed" ? (skip.expected ?? "") : "";
      const data = { hazard: expected || actor.name, name: actor.name, expected };
      await deps.whisper(`<p>${textFor(skip.cause, data)}</p>`);
      seen.add(key);
      posted.push(skip.cause);
      traceTrigger("report-whispered", `${actor.id ?? skip.hazardCombatant.id}|${skip.cause}`, () => `cause=${skip.cause} hazard='${actor.name}'`);
    } catch (err) {
      traceTrigger("report-failed", skip?.hazardCombatant?.actor?.id, () => `cause=${skip?.cause} error=${err?.message ?? err}`);
      console.warn(`${MODULE_ID} | #3708: the trigger diagnosis whisper failed:`, err?.message ?? err);
    }
  }
  return posted;
}
