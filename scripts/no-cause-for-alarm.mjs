/**
 * #2589: No Cause for Alarm (pf2e 8.7.2, general and skill feat, 3 actions, no rule elements; auditory, concentrate, emotion, linguistic, mental):
 * "You attempt to reduce panic. Attempt a Diplomacy check, comparing it to the Will DC of creatures in a 10-foot emanation around you who are
 * Frightened. Each of them is temporarily immune for 1 hour. Critical Success: Reduce the creature's frightened value by 2. Success: Reduce the
 * creature's frightened value by 1."
 *
 * One Diplomacy roll (`rollSkillTotal`, #1761: no DC, so the card does not judge it against one target) is judged against each Frightened creature's
 * own Will DC; every creature compared, ally or enemy, gets a flagged one-hour immunity whatever its result, and a creature already carrying it is
 * skipped. A feat whose text no longer matches the pinned hash is ignored (and the GM is told once).
 *
 * Never imports dungeon-combat.mjs (#2388): the AI wiring in the core is a thin call into this module.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { degreeOfSuccess } from "./npc-reactions.mjs";
import { pf2eDistanceFeet, rollSkillTotal } from "./combat-leaves.mjs";

export const MODULE_ID = "pf2e-dungeon-crawl";
export const TAG = `${MODULE_ID} | #2589:`;

export const NO_CAUSE_FOR_ALARM = Object.freeze({ name: "No Cause for Alarm", slug: "no-cause-for-alarm", descriptionHash: "0d82cf4254354f" });
export const EMANATION_FEET = 10;
export const IMMUNITY_SLUG = "effect-no-cause-for-alarm-immunity";
/** `flags.pf2e-dungeon-crawl.noCauseForAlarmImmunity = true` on the immunity effect: the only identity read. */
export const IMMUNITY_FLAG = "noCauseForAlarmImmunity";

const itemsOf = (actor) => Array.from(actor?.items ?? []);
/** The actor's items of one type: the prepared per-type array on a live actor, else a filter over `items`. */
const itemsOfType = (actor, type) => (Array.isArray(actor?.itemTypes?.[type]) ? actor.itemTypes[type] : itemsOf(actor).filter((i) => i?.type === type));
const slugOf = (item) => item?.system?.slug ?? item?.slug ?? null;
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

/** True for the real No Cause for Alarm text (name and description hash); a drifted text is false. */
export function isNoCauseForAlarm(item) {
  if (!item || item.name !== NO_CAUSE_FOR_ALARM.name) return false;
  return descriptionHash(item.system?.description?.value) === NO_CAUSE_FOR_ALARM.descriptionHash;
}

/** The frightened value after a degree: a critical success lowers it by 2, a success by 1, anything else leaves it; never below 0. */
export function frightenedAfter(value, degree) {
  const v = Math.max(0, Number(value) || 0);
  const drop = degree === "criticalSuccess" ? 2 : degree === "success" ? 1 : 0;
  return Math.max(0, v - drop);
}

/** The degree of `total` against `dc` (10 or more is a critical, a natural 20 or 1 shifts one step; `natural` null when unreadable). */
export function degreeAgainstDc(total, dc, natural = null) {
  return degreeOfSuccess(total, dc, Number.isInteger(natural) ? natural : null);
}

/** `actor`'s Frightened value, 0 when none: live `getCondition()` (the item's `.value`), else a `conditions` list, else the condition items' `system.value.value`. */
export function frightenedValueOf(actor) {
  const num = (c) => Number(c?.value ?? c?.system?.value?.value ?? 1) || 0;
  const live = actor?.getCondition?.("frightened");
  if (live) return num(live);
  const listed = Array.from(actor?.conditions ?? []).find((c) => (c?.slug ?? slugOf(c)) === "frightened");
  if (listed) return num(listed);
  const item = itemsOfType(actor, "condition").find((c) => slugOf(c) === "frightened");
  return item ? num(item) : 0;
}

/** True when `actor` carries a No Cause for Alarm immunity (the flagged effect). */
export function isImmune(actor) {
  return itemsOfType(actor, "effect").some((e) => e?.type === "effect" && slugOf(e) === IMMUNITY_SLUG && e?.flags?.[MODULE_ID]?.[IMMUNITY_FLAG] === true);
}

/** The hand-built one-hour immunity (no pack effect exists), shaped like the pack's immunity effects (Effect: Battle Medicine Immunity). */
export function buildImmunityEffect() {
  return {
    name: "Effect: No Cause for Alarm Immunity", type: "effect", img: "systems/pf2e/icons/features/feats/treat-wounds.webp",
    system: {
      slug: IMMUNITY_SLUG, description: { value: "<p>You are temporarily immune to No Cause for Alarm for 1 hour.</p>" }, rules: [], level: { value: 1 },
      duration: { value: 1, unit: "hours", expiry: "turn-start", sustained: false }, start: { value: 0, initiative: null }, tokenIcon: { show: true },
      traits: { rarity: "common", value: [] },
    },
    flags: { [MODULE_ID]: { [IMMUNITY_FLAG]: true } },
  };
}

/** Puts the immunity on `actor`. Idempotent; never throws: `{ applied: true }`, `{ applied: false, reason: "already-immune" | "error" }`. */
export async function applyImmunity(actor) {
  try {
    if (isImmune(actor)) return { applied: false, reason: "already-immune" };
    await actor.createEmbeddedDocuments("Item", [buildImmunityEffect()]);
    return { applied: true };
  } catch (err) {
    console.error(`${TAG} applying the No Cause for Alarm immunity failed:`, err?.message ?? err);
    return { applied: false, reason: "error" };
  }
}

/**
 * The combatants a use by `actorCombatant` compares: standing creatures other than the actor, ally or enemy, that are Frightened and not immune,
 * within `feet` of the actor's space (PF2e distance, edge to edge: every second diagonal square counts double).
 */
export function emanationTargets(combat, actorCombatant, { feet = EMANATION_FEET } = {}) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const gridDistance = combat?.scene?.grid?.distance ?? 5;
  const origin = actorCombatant?.token;
  if (!origin) return [];
  return Array.from(combat?.combatants ?? []).filter((c) => {
    if (!c || c.id === actorCombatant.id || c.isDefeated || !c.actor || !c.token) return false;
    if (frightenedValueOf(c.actor) <= 0 || isImmune(c.actor)) return false;
    return pf2eDistanceFeet(origin, c.token, gridSize, gridDistance) <= feet;
  });
}

const willDcOf = (actor) => {
  const dc = Number(actor?.saves?.will?.dc?.value);
  return Number.isFinite(dc) ? dc : null;
};

const DEGREE_LABEL = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };
const defaultPost = (html) => globalThis.ChatMessage?.create?.({ content: html });

async function lowerFrightened(actor, from, to) {
  if (to <= 0) return void (await actor.decreaseCondition("frightened", { forceRemove: true }));
  for (let i = 0; i < from - to; i += 1) await actor.decreaseCondition("frightened");
}

/**
 * Judges the one rolled `{ total, natural }` against each target's own Will DC, lowers Frightened by degree, puts the immunity on every creature
 * compared and posts one card. `{ total, natural, results: [{ targetId, name, dc, degree, from, to, immune }] }`; a target whose Will DC cannot be
 * read is not compared. `deps`: post(html). Never throws.
 */
export async function applyNoCauseForAlarm(combat, combatant, rolled, deps = {}) {
  const out = { total: rolled?.total ?? null, natural: rolled?.natural ?? null, results: [] };
  try {
    const natural = Number.isInteger(rolled?.natural) ? rolled.natural : null;
    for (const target of emanationTargets(combat, combatant)) {
      const dc = willDcOf(target.actor);
      if (dc === null) continue;
      const from = frightenedValueOf(target.actor);
      const degree = degreeAgainstDc(rolled.total, dc, natural);
      const to = frightenedAfter(from, degree);
      if (to < from) await lowerFrightened(target.actor, from, to);
      const imm = await applyImmunity(target.actor);
      out.results.push({ targetId: target.id, name: target.name ?? target.actor.name ?? target.id, dc, degree, from, to, immune: imm.applied || imm.reason === "already-immune" });
    }
    if (out.results.length) {
      const lines = out.results.map((r) => `${esc(r.name)} (Will DC ${r.dc}): ${DEGREE_LABEL[r.degree] ?? r.degree}, frightened ${r.from === r.to ? `stays ${r.from}` : r.to === 0 ? `${r.from} to removed` : `${r.from} to ${r.to}`}; immune for 1 hour`);
      await (deps.post ?? defaultPost)(`<p><strong>${NO_CAUSE_FOR_ALARM.name}:</strong> ${esc(combatant.name ?? combatant.actor?.name)} rolls Diplomacy ${esc(rolled.total)}${natural === null ? "" : ` (d20 ${natural})`}.</p><ul>${lines.map((l) => `<li>${l}</li>`).join("")}</ul>`);
    }
  } catch (err) {
    console.error(`${TAG} No Cause for Alarm failed:`, err?.message ?? err);
  }
  return out;
}

/** One Diplomacy roll by `combatant`'s actor, judged against every target: rolls nothing when no creature is a target. `deps`: rollTotal(actor, skill), post. */
export async function resolveNoCauseForAlarm(combat, combatant, deps = {}) {
  const empty = { total: null, natural: null, results: [] };
  try {
    if (!emanationTargets(combat, combatant).length) return empty;
    const rolled = await (deps.rollTotal ?? rollSkillTotal)(combatant.actor, "diplomacy");
    if (!Number.isFinite(rolled?.total)) return empty;
    return await applyNoCauseForAlarm(combat, combatant, rolled, deps);
  } catch (err) {
    console.error(`${TAG} No Cause for Alarm failed:`, err?.message ?? err);
    return empty;
  }
}
