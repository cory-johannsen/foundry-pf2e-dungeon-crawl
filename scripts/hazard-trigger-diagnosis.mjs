/**
 * #3708: say why a joined gallery hazard (the Poisoned Dart Gallery's Continuous Barrage, #3446) cannot fire. A leaf: pure `whyBarrageSkipped` reads
 * the combat and returns one cause per hazard combatant that has a real SETUP problem; `reportSkips` whispers each cause once per session. It never
 * changes what fires (hazard-action-trigger.mjs `barrageSources` is untouched) and never throws.
 *
 * Silent by design (not problems): a creature outside the room, an unjoined hazard, an unperformed action, a hazard's own action. The changed-text
 * case keeps its existing drift whisper (hazardReactionsFor `onDrift`) and is NOT a cause here; this file never calls `hazardReactionsFor`, whose
 * drift memo it would otherwise burn.
 *
 * `renamed` identity (UNVERIFIED LIVE, #3708 Task 1): pf2e 8.7.2 gives a hazard actor NO `slug` (no ActorPF2e getter; the pack hazard has no
 * `system.slug`). The module's gallery is recognised by exact name (a name match is "not renamed"), and a renamed one by the first of: `deps.slugOf`,
 * `actor.slug`, `actor.system.slug`, the sluggified name of its compendium source (`deps.sourceNameOf(sourceId)`), or the reviewed Continuous Barrage
 * item (name, free action, text hash) still on the actor.
 */
import { getHazardReactionTable } from "./hazard-reactions.mjs";
import { hazardAreaFor } from "./hazard-area.mjs";
import { isHazardCombatant } from "./hazard-turn.mjs";
import { descriptionHash } from "./npc-prose-table.mjs";
import { sluggify } from "./choice-resolvers.mjs";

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
const flagOf = (doc, key) => doc?.getFlag?.(MODULE_ID, key) ?? doc?.flags?.[MODULE_ID]?.[key];
const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const fill = (text, data) => text.replace(/\{(\w+)\}/g, (_, k) => esc(data[k] ?? ""));

const isDisabled = (actor) => Boolean(flagOf(actor, "trapDisabled"));
const isDestroyed = (actor) => {
  const hp = actor?.system?.attributes?.hp;
  return Boolean(actor?.system?.attributes?.hasHealth) && Number.isFinite(hp?.value) && hp.value <= 0;
};

/** The actor's slug if any source carries one; each read is tolerated to be absent. */
function slugFromActor(actor, deps) {
  const direct = deps.slugOf ? deps.slugOf(actor) : (actor.slug ?? actor.system?.slug);
  if (direct) return String(direct);
  const sourceId = actor._stats?.compendiumSource ?? actor.flags?.core?.sourceId ?? null;
  if (!sourceId) return null;
  const name = deps.sourceNameOf ? deps.sourceNameOf(sourceId) : globalThis.fromUuidSync?.(sourceId)?.name;
  return name ? sluggify(name) : null;
}

/** The `actionFinished` table entry whose hazard `actor` is a RENAMED copy of, or null. */
function renamedEntry(actor, entries, deps) {
  let slug = null;
  try { slug = slugFromActor(actor, deps); } catch { /* an unreadable source is no signal */ }
  const items = listOf(actor.items);
  for (const entry of entries) {
    if (actor.name === entry.hazard) return null;
    if (slug && slug === sluggify(entry.hazard)) return entry;
    const item = items.find((i) => i?.type === "action" && i.name === entry.reaction && i.system?.actionType?.value === "free");
    if (item && descriptionHash(item.system?.description?.value) === entry.descriptionHash) return entry;
  }
  return null;
}

/**
 * `[{ hazardCombatant, cause }]`: for each joined hazard combatant of `combat` that is the module's own gallery (by name, or a renamed copy) and has a
 * setup problem, the first cause that applies (renamed, no-token, disabled, destroyed, no-room). Pure; `[]` for a hazard, a combatant with no token
 * or an unreadable combat. `deps = { table?, hazardArea?, slugOf?, sourceNameOf?, isHazardCombatant? }`.
 */
export function whyBarrageSkipped(combat, combatant, deps = {}) {
  const out = [];
  try {
    const isHazard = deps.isHazardCombatant ?? isHazardCombatant;
    if (!combat || !combatant?.token || isHazard(combatant) || combatant.actor?.type === "hazard") return out;
    const table = (deps.table ?? getHazardReactionTable()).filter((e) => e.trigger?.kind === TRIGGER_KIND && e.status === "on");
    if (!table.length) return out;
    const all = listOf(combat.combatants);
    const live = all.filter((c) => !isHazard(c));
    for (const h of all.filter(isHazard)) {
      try {
        const actor = h.actor;
        if (!actor) continue;
        let cause = null;
        if (table.some((e) => e.hazard === actor.name)) {
          if (!h.token) cause = "no-token";
          else if (isDisabled(actor)) cause = "disabled";
          else if (isDestroyed(actor)) cause = "destroyed";
          else if (((deps.hazardArea ?? hazardAreaFor)(combat.scene, h.token, { combatants: live })) === null) cause = "no-room";
        } else {
          const entry = renamedEntry(actor, table, deps);
          if (entry) { out.push({ hazardCombatant: h, cause: "renamed", expected: entry.hazard }); continue; }
        }
        if (cause) out.push({ hazardCombatant: h, cause });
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
      if (!actor || !DIAGNOSIS_CAUSES.includes(skip.cause)) continue;
      const key = `${actor.id ?? skip.hazardCombatant.id}|${skip.cause}`;
      if (seen.has(key)) continue;
      const expected = skip.cause === "renamed" ? (skip.expected ?? "") : "";
      const data = { hazard: expected || actor.name, name: actor.name, expected };
      await deps.whisper(`<p>${textFor(skip.cause, data)}</p>`);
      seen.add(key);
      posted.push(skip.cause);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3708: the trigger diagnosis whisper failed:`, err?.message ?? err);
    }
  }
  return posted;
}
