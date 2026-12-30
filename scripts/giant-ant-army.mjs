/**
 * #2229: the Giant Ant Army's Grasping Mandibles and Overwhelm (pf2e 8.7.2 packs/battlecry-bestiary/giant-ant-army.json).
 *
 * Grasping Mandibles (1 action), grapple mode: "If used after [Mandible Frenzy], the army can attempt an Athletics check
 * to Grapple, comparing the result to the Fortitude DC of each creature who failed its saving throw, up to as many
 * creatures as the army has remaining segments." It is offered only while the army's last action was a Mandible Frenzy
 * that creatures failed (the failures record, mandible-frenzy-record.mjs, plus the creature event log), as one vocabulary
 * entry (family `armyGrab`, effect `grapple`) naming up to `troopSegments` of them, the lowest Fortitude DC first. One
 * Athletics check is rolled (with the turn's multiple attack penalty, Grapple being an attack) and compared with each DC;
 * the Grapple degrees apply to each (critical success Restrained, success Grabbed, failure releases a creature the army
 * already holds). Each held creature is recorded in the grab store (list form, `single: false`).
 *
 * NOT MODELLED, left off: the "extend" mode ("choose one creature it's grabbing or restraining to automatically extend
 * that condition to the end of the army's next turn"). The module's grabs have no end-of-next-turn timer (they last until
 * the grabber moves, the creature Escapes or either side is defeated), so there is nothing to extend, and setting the
 * grab store's expiry would instead shorten a grab to the START of the army's next turn.
 *
 * Overwhelm (2 actions): "swarms over a Large or larger creature that it has Grabbed ... causing it to become Restrained
 * until the start of the army's next turn or until it Escapes. A creature that begins its turn restrained by the army ...
 * automatically taking 2d6 piercing damage and suffering the effects of giant ant venom." Offered per Grabbed creature of
 * at least the entry's `minTargetSize` the army holds; the Restrained it applies is recorded (module flag `antArmyOverwhelm`:
 * `{ [armyId]: { [targetId]: { round, turn, conditionId } } }`) so exactly that condition comes off at the start of the
 * army's next turn, or when the grab ends (Escape, release, defeat). `runOverwhelmTurnStart` is the turn-start hook.
 *
 * The module's combat machinery (the affliction pipeline, the multiple attack penalty) comes in through `deps`
 * (dungeon-combat.mjs builds them), so this file imports nothing from the core.
 *
 * `deps`: mapModifier(combat, combatant) -> a Modifier | null (the Grapple's multiple attack penalty);
 * afflictions(combat) -> the afflictions.mjs deps (afflictionDeps); isActiveGm() -> boolean; isModuleCombat(combat) -> boolean.
 */
import { rollStatisticForActor } from "./roll-statistic-for-actor.mjs"; // #2863
import { descriptionHash } from "./npc-prose-table.mjs";
import { loadArmyGrabTable, armyGrabEntryFor } from "./npc-army-grab-table.mjs";
import { troopSegments } from "./troop-segments.mjs";
import { mandibleFrenzyFailures } from "./mandible-frenzy-record.mjs";
import { getCreatureLog, lastActionWas } from "./creature-events.mjs";
import { recordGrab, releaseGrab, currentGrabTargets } from "./dungeon-strike-riders.mjs";
import { sizeRank, actorSizeOf } from "./area-move.mjs";
import { applyExposure } from "./afflictions.mjs";
import { actionItemSlug, whisperGmContent, actorHasCondition, degreeVsDc, FEAT_TURN_GATING_TRAITS } from "./combat-primitives.mjs";
import { naturalD20 } from "./dungeon-critical-deck.mjs";
import { withDialogsSuppressed } from "./trap-combat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const ARMY_GRAB_FAMILY = "armyGrab";
export const OVERWHELM_FLAG = "antArmyOverwhelm";
export const OVERWHELM_LAST_FLAG = "antArmyOverwhelmLast";

const DEGREES = Object.freeze(["criticalFailure", "failure", "success", "criticalSuccess"]);
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;
const combatantsOf = (combat) => Array.from(combat?.combatants ?? []);
const findCombatant = (combat, id) => combatantsOf(combat).find((c) => c.id === id) ?? null;
const hpOf = (actor) => actor?.system?.attributes?.hp?.value;
const armyAlive = (combatant) => !!combatant?.actor && !combatant.isDefeated && !(hpOf(combatant.actor) <= 0);
const costOf = (item) => {
  const n = Number(item?.system?.actions?.value);
  return Number.isInteger(n) && n >= 1 && n <= 3 ? n : null;
};

/** The Overwhelm records `{ [armyId]: { [targetId]: { round, turn, conditionId } } }` (malformed entries dropped). */
export function overwhelmRecords(combat) {
  try {
    const stored = combat?.getFlag?.(MODULE_ID, OVERWHELM_FLAG);
    if (!isObj(stored)) return {};
    const out = {};
    for (const [armyId, targets] of Object.entries(stored)) {
      if (!isObj(targets)) continue;
      const kept = Object.fromEntries(Object.entries(targets).filter(([, rec]) => isObj(rec)));
      if (Object.keys(kept).length) out[armyId] = kept;
    }
    return out;
  } catch {
    return {};
  }
}

async function writeOverwhelmRecord(combat, armyId, targetId, record) {
  await combat.setFlag(MODULE_ID, OVERWHELM_FLAG, { [armyId]: { [targetId]: record } });
}

async function clearOverwhelmRecord(combat, armyId, targetId) {
  const remaining = Object.keys(overwhelmRecords(combat)[armyId] ?? {}).filter((id) => id !== targetId);
  await combat.setFlag(MODULE_ID, OVERWHELM_FLAG, remaining.length ? { [armyId]: { [`-=${targetId}`]: null } } : { [`-=${armyId}`]: null });
}

/** The reviewed item of `actor` for `role`: `{ item, entry }` or null (no such item, or its text changed). */
function reviewedItem(actor, table, role) {
  for (const item of Array.from(actor?.items ?? [])) {
    const entry = armyGrabEntryFor(item, actor?.name, table);
    if (entry?.role === role) return { item, entry };
  }
  return null;
}

/**
 * The creatures Grasping Mandibles can grapple now, `[{ combatant, dc }]` (at most the army's remaining segments, the
 * lowest Fortitude DC first, then id), or null when it cannot be used: the army is not alive, its segments are unreadable,
 * it has no Athletics, the Mandible Frenzy item it follows is missing or changed, the Frenzy was not its last action, or
 * no creature failed it.
 */
function graspTargets(combat, combatant, entry) {
  const actor = combatant.actor;
  if (!armyAlive(combatant) || typeof actor.skills?.athletics?.roll !== "function") return null;
  const segments = troopSegments(actor);
  if (!(segments >= 1)) return null;
  const after = Array.from(actor.items ?? []).find((i) => i.name === entry.afterAbility.name && descriptionHash(i.system?.description?.value) === entry.afterAbility.descriptionHash);
  if (!after) return null;
  if (!lastActionWas(getCreatureLog(combat, combatant.id), { kind: "ability", name: entry.afterAbility.name })) return null;
  const failed = [];
  for (const id of mandibleFrenzyFailures(combat, combatant.id)) {
    const c = findCombatant(combat, id);
    const dc = c?.actor?.saves?.fortitude?.dc?.value;
    if (!c || c.id === combatant.id || c.isDefeated || !c.actor || !Number.isFinite(dc)) continue;
    failed.push({ combatant: c, dc });
  }
  failed.sort((a, b) => a.dc - b.dc || (a.combatant.id < b.combatant.id ? -1 : 1));
  return failed.length ? failed.slice(0, segments) : null;
}

/**
 * The held creatures Overwhelm can pin now, `[{ record, target }]`: Grabbed (and not Restrained), at least the entry's
 * `minTargetSize` (an unreadable size is never pinned), not already pinned by this army, and really held (grab record plus
 * the still-present condition). Null when the army cannot act (not alive, segments unreadable).
 */
function overwhelmTargets(combat, combatant, entry) {
  if (!armyAlive(combatant) || !(troopSegments(combatant.actor) >= 1)) return null;
  const pinned = overwhelmRecords(combat)[combatant.id] ?? {};
  const min = sizeRank(entry.minTargetSize);
  return currentGrabTargets(combat, combatant).filter(({ target }) => {
    const actor = target.actor;
    if (!actorHasCondition(actor, "grabbed") || actorHasCondition(actor, "restrained") || target.id in pinned) return false;
    const rank = sizeRank(actorSizeOf(actor));
    return rank >= 0 && rank >= min;
  });
}

const baseEntry = (item, cost) => ({
  itemId: item.id, slug: actionItemSlug(item), name: item.name, family: ARMY_GRAB_FAMILY, cost,
  traits: (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t)),
  hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
});

/**
 * The vocabulary entries for `item` when it is a reviewed Giant Ant Army ability, else null (the caller then treats the
 * item as any other). `[]` when it is reviewed but not offered now; never falls through to the parser, so a drifted text
 * is simply not offered. Grasping Mandibles: one grapple entry; Overwhelm: one entry per pinnable creature.
 */
export async function armyGrabEntries(combat, combatant, item, actionsRemaining, deps = {}) {
  const table = await loadArmyGrabTable();
  const entry = armyGrabEntryFor(item, combatant?.actor?.name, table);
  if (!entry) return null;
  const cost = costOf(item);
  if (cost === null || cost > actionsRemaining) return [];
  if (entry.role === "grasp") {
    const targets = graspTargets(combat, combatant, entry);
    if (!targets) return [];
    const who = targets.map((t) => `${nameOf(t.combatant)} (Fortitude DC ${t.dc})`).join(", ");
    return [{
      ...baseEntry(item, cost), targetId: null, affectedIds: targets.map((t) => t.combatant.id), effect: "grapple",
      summary: `${item.name}: one Athletics check to Grapple, compared with the Fortitude DC of each creature that failed Mandible Frenzy, up to ${targets.length} (the army's remaining segments): ${who}`,
    }];
  }
  const targets = overwhelmTargets(combat, combatant, entry);
  if (!targets?.length) return [];
  return targets.map(({ target }) => ({
    ...baseEntry(item, cost), targetId: target.id, affectedIds: [target.id], effect: "overwhelm",
    summary: `${item.name}: swarm over ${nameOf(target)}, a ${entry.minTargetSize} or larger creature held Grabbed; it is Restrained until the start of the army's next turn or until it Escapes, and is stung for ${entry.sting.formula} ${entry.sting.type} and Giant Ant Venom at the start of its turns`,
  }));
}

async function postCard(item) {
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: posting ${item.name} failed:`, err?.message ?? err);
  }
}

/** One Athletics check without a DC (the Grapple is compared with every creature's DC afterwards): `{ total, natural }` or null. */
async function rollAthletics(actor, modifier) {
  try {
    const roll = await withDialogsSuppressed(() =>
      rollStatisticForActor(actor, "skill:athletics", { createMessage: true, extraRollOptions: ["action:grapple"], ...(modifier ? { modifiers: [modifier] } : {}) }), // #2863
    );
    return Number.isFinite(roll?.total) ? { total: roll.total, natural: naturalD20(roll) } : null;
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: the Athletics check failed:`, err?.message ?? err);
    return null;
  }
}

/** Applies one Grapple degree to one creature; returns `{ text, tone }`. A failure to apply throws. */
async function applyGrapple(combat, combatant, target, degree) {
  const name = nameOf(target);
  const held = currentGrabTargets(combat, combatant).some((g) => g.target.id === target.id);
  if (degree === "success" || degree === "criticalSuccess") {
    const slug = degree === "criticalSuccess" ? "restrained" : "grabbed";
    const already = actorHasCondition(target.actor, "restrained") || (slug === "grabbed" && actorHasCondition(target.actor, "grabbed"));
    if (!already) await target.actor.increaseCondition(slug);
    await recordGrab(combat, combatant, target, { limb: null, single: false, condition: slug });
    return { text: `${name} ${degree === "criticalSuccess" ? "is Restrained" : "is Grabbed"}${already ? " (already held)" : ""}`, tone: "success" };
  }
  // RAW Grapple: a failure ends the Grabbed or Restrained the army already had on the target.
  if (held) {
    await releaseGrab(combat, combatant, { targetId: target.id });
    return { text: `${name} breaks free`, tone: "failure" };
  }
  return { text: `${name} is not grabbed`, tone: "failure" };
}

async function executeGrasp(combat, combatant, candidate, item, entry, deps) {
  const targets = graspTargets(combat, combatant, entry);
  if (!targets) return { performed: false };
  await postCard(item);
  const gm = [];
  const roll = await rollAthletics(combatant.actor, deps.mapModifier?.(combat, combatant) ?? null);
  if (!roll) {
    gm.push(`${item.name}: the Athletics check produced no result; resolve the Grapple by hand against ${targets.map((t) => `${nameOf(t.combatant)} (Fortitude DC ${t.dc})`).join(", ")}.`);
    return { performed: true, attacks: 1, text: `${item.name}: no Athletics result; the GM resolves it by hand`, tone: "neutral", results: [], gmNote: gm.join("\n") };
  }
  const results = [];
  const lines = [];
  for (const { combatant: target, dc } of targets) {
    try {
      const outcome = DEGREES[degreeVsDc(roll.total, dc, roll.natural)];
      const applied = await applyGrapple(combat, combatant, target, outcome);
      results.push({ targetId: target.id, outcome, dc, text: applied.text, tone: applied.tone });
    } catch (err) {
      console.error(`${MODULE_ID} | #2229: ${item.name} on ${nameOf(target)} failed:`, err?.message ?? err);
      gm.push(`${nameOf(target)}: could not be grappled (${err?.message ?? err}); apply Grabbed by hand.`);
      results.push({ targetId: target.id, text: `${nameOf(target)}: could not be resolved; apply it by hand`, tone: "neutral" });
    }
  }
  lines.push(...results.map((r) => r.text));
  const any = results.some((r) => r.tone === "success");
  return {
    performed: true, attacks: 1, tone: any ? "success" : "failure", results,
    text: `${item.name} (Athletics ${roll.total}): ${lines.join("; ")}`,
    gmNote: gm.length ? gm.join("\n") : undefined,
  };
}

async function executeOverwhelm(combat, combatant, candidate, item, entry) {
  const live = (overwhelmTargets(combat, combatant, entry) ?? []).find((t) => t.target.id === candidate.targetId);
  if (!live) return { performed: false };
  const { target } = live;
  await postCard(item);
  let applied = null;
  try {
    applied = await target.actor.increaseCondition("restrained");
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: Restraining ${nameOf(target)} failed:`, err?.message ?? err);
  }
  if (!applied) {
    const gmNote = `${item.name}: ${nameOf(target)} could not be Restrained; apply Restrained by hand and remove it at the start of ${nameOf(combatant)}'s next turn.`;
    return { performed: true, attacks: 0, text: `${item.name}: ${nameOf(target)} could not be Restrained; the GM applies it by hand`, tone: "neutral", results: [], gmNote };
  }
  try {
    await writeOverwhelmRecord(combat, combatant.id, target.id, { round: combat.round ?? 0, turn: combat.turn ?? 0, conditionId: applied.id ?? null });
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: recording the Overwhelm failed:`, err?.message ?? err);
    return { performed: true, attacks: 0, text: `${item.name}: ${nameOf(target)} is Restrained`, tone: "success", results: [{ targetId: target.id, text: "Restrained", tone: "success" }], gmNote: `${item.name}: the pin could not be recorded; remove ${nameOf(target)}'s Restrained at the start of ${nameOf(combatant)}'s next turn and apply the sting by hand.` };
  }
  return {
    performed: true, attacks: 0, tone: "success",
    text: `${item.name}: ${nameOf(target)} is Restrained until the start of ${nameOf(combatant)}'s next turn or until it Escapes`,
    results: [{ targetId: target.id, text: "Restrained", tone: "success" }],
    gmNote: `${entry.sting.formula} ${entry.sting.type} and Giant Ant Venom at the start of ${nameOf(target)}'s turns`,
  };
}

/**
 * Executes a chosen Grasping Mandibles / Overwhelm candidate. Re-resolves the entry, the creatures and the army's state
 * from the live board; `{ performed: false }` (nothing spent) when the text drifted, the use is no longer legal or the
 * creature is gone. Returns `{ performed, attacks, text, tone, results, gmNote }`.
 */
export async function executeArmyGrab(combat, combatant, candidate, item, deps = {}) {
  const entry = armyGrabEntryFor(item, combatant?.actor?.name, await loadArmyGrabTable());
  if (!entry) return { performed: false };
  if (costOf(item) !== candidate.cost) return { performed: false };
  if (entry.role === "grasp") return candidate.effect === "grapple" ? executeGrasp(combat, combatant, candidate, item, entry, deps) : { performed: false };
  return candidate.effect === "overwhelm" ? executeOverwhelm(combat, combatant, candidate, item, entry) : { performed: false };
}

/** Takes off the Restrained the module applied (when it is still there) and forgets the record. Never throws. */
async function endPin(combat, armyId, targetId, record, target) {
  try {
    const id = record?.conditionId;
    const item = id ? Array.from(target?.actor?.conditions ?? []).find((c) => c.id === id) : null;
    if (item) await target.actor.deleteEmbeddedDocuments("Item", [id]);
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: removing Restrained from ${nameOf(target)} failed:`, err?.message ?? err);
    await whisperGmContent(`<p>Overwhelm: could not remove Restrained from ${esc(nameOf(target))}; remove it by hand.</p>`).catch(() => {});
  }
  try {
    await clearOverwhelmRecord(combat, armyId, targetId);
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: clearing the Overwhelm record failed:`, err?.message ?? err);
  }
}

/** The sting: 2d6 piercing, automatically, then Giant Ant Venom through the affliction pipeline. Once per creature per turn start. */
async function sting(combat, army, target, deps) {
  const stamp = `${combat.round ?? 0}:${combat.turn ?? 0}:${target.id}`;
  if (combat.getFlag?.(MODULE_ID, OVERWHELM_LAST_FLAG) === stamp) return;
  const found = reviewedItem(army.actor, await loadArmyGrabTable(), "overwhelm");
  if (!found) {
    console.error(`${MODULE_ID} | #2229: ${nameOf(army)}'s Overwhelm text changed since review; no sting`);
    return;
  }
  await combat.setFlag?.(MODULE_ID, OVERWHELM_LAST_FLAG, stamp);
  const { item, entry } = found;
  const afflictions = await deps.afflictions(combat);
  try {
    await afflictions.applyDamage(target, { formula: entry.sting.formula, type: entry.sting.type }, { by: { combat, combatant: army } }); // dmg-reaction: dep the sting is offered reactions by the supplier through `by`
    await afflictions.post?.(`<p><strong>${esc(nameOf(target))}</strong> is stung by the ants clinging to it (${esc(item.name)}): ${esc(entry.sting.formula)} ${esc(entry.sting.type)} damage.</p>`);
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: the Overwhelm sting on ${nameOf(target)} failed:`, err?.message ?? err);
    await whisperGmContent(`<p>${esc(item.name)}: apply ${esc(entry.sting.formula)} ${esc(entry.sting.type)} damage to ${esc(nameOf(target))} by hand.</p>`).catch(() => {});
  }
  if (target.isDefeated || hpOf(target.actor) <= 0) return;
  try {
    await applyExposure({ combatant: army, item, target, afflictions }, { affliction: entry.sting.affliction });
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: the Overwhelm venom exposure of ${nameOf(target)} failed:`, err?.message ?? err);
    await whisperGmContent(`<p>${esc(item.name)}: expose ${esc(nameOf(target))} to Giant Ant Venom by hand.</p>`).catch(() => {});
  }
}

/**
 * The turn-start hook (module.mjs, beside Erosion Aura's). For every recorded pin: it ends (the Restrained the module
 * applied comes off, the record goes) when the army's turn starts, the army is defeated or no longer holds the creature,
 * or the creature is no longer Restrained (it Escaped); otherwise, when the creature whose turn starts is the pinned one,
 * it is stung once for this turn start. Active GM only, module combats only; one pin's failure never stops the rest and
 * nothing is thrown.
 */
export async function runOverwhelmTurnStart(combat, deps) {
  try {
    if (!combat || !deps.isActiveGm() || !deps.isModuleCombat(combat)) return;
    const records = overwhelmRecords(combat);
    if (!Object.keys(records).length) return;
    const current = combat.combatant ?? null;
    for (const [armyId, targets] of Object.entries(records)) {
      for (const [targetId, record] of Object.entries(targets)) {
        try {
          const army = findCombatant(combat, armyId);
          const target = findCombatant(combat, targetId);
          const holding = !!army && armyAlive(army) && !!target && !target.isDefeated && currentGrabTargets(combat, army).some((g) => g.target.id === targetId);
          const restrained = !!target?.actor && actorHasCondition(target.actor, "restrained");
          if (!holding || !restrained || current?.id === armyId) {
            await endPin(combat, armyId, targetId, record, target);
          } else if (current?.id === targetId) {
            await sting(combat, army, target, deps);
          }
        } catch (err) {
          console.error(`${MODULE_ID} | #2229: Overwhelm turn start for ${targetId} failed:`, err?.message ?? err);
        }
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2229: Overwhelm turn start failed:`, err?.message ?? err);
  }
}
