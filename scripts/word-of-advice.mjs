/**
 * #2831: the Vizier dragons' Word of Advice (pf2e 8.7.2, Lost Omens Draconic Codex; four texts that differ only in the extra dice). Text:
 * "Frequency once per round. Effect The dragon is a skilled mentor, and commands its students like a general. An ally within 60 feet of the
 * dragon can Stride once and Strike once, in any order. If it hits, the Strike deals an additional Nd6 fire damage."
 *
 * The reviewed table (data/npc-word-of-advice.json) pins each item to its text by `descriptionHash`; a changed text or name disables its entry.
 * This file holds the table's validator, loader and matcher, the offer (one entry per legal ally) and the executor. The ally acts at once,
 * on the dragon's turn and outside its own actions. The multiple attack penalty counts the attacks one makes on one's OWN turn (Ready
 * names its own exception), so the ally's Strike is at variant 0 and never touches the ally's own turn-state counter. The extra dice are
 * the existing post-hit bonus-damage helper's (a hit only, doubled on a critical hit). The Stride and the Strike are the combat core's own;
 * they reach this file as `core` (#2388: this module never imports the combat core).
 *
 * `core`: combatantAllies(combat, combatant), actorHasCondition(actor, slug), detectableOpponents(combat, combatant), pf2eDistanceFeet(a, b,
 * gridSize, gridFeet), npcStrikeActions(actor, null, gridFeet), inStrikeReach(combat, combatant, target, squares, gridSize),
 * bestMoveMode(speeds), strideByPosture(combat, mover, "approach", foe, { mode }), npcStrikeSeries(combat, mover, foe, slug, variants),
 * applyMoveBonusDamage(bonus, { target, mover, outcome, fallbackType }, deps), afterDamage(target), DamageRoll (optional), isAbilityRecharged,
 * setAbilityRecharge, actionItemSlug(item), featGatingTraits(item).
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const WORD_OF_ADVICE_FAMILY = "wordOfAdvice";
const COST = 1;
const HITS = new Set(["success", "criticalSuccess"]);
const OUTCOME_LABEL = { criticalSuccess: "critical hit", success: "hit", failure: "miss", criticalFailure: "critical miss" };

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const noExtra = (o, keys, where, problems) => {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) problems.push(`${where}: unknown field ${extra.join(", ")}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "dice", "type", "rangeFeet", "reviewer", "fixture"], "entry", p);
  if (!/^word-of-advice\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be word-of-advice|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!/^[1-9]\d?d6$/.test(String(e.dice))) p.push("dice must be Nd6 (the text's additional fire damage)");
  if (e.type !== "fire") p.push("type must be fire");
  if (e.rangeFeet !== 60) p.push("rangeFeet must be 60 (the text's 'within 60 feet of the dragon')");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== COST || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost: 1, descriptionHash } with the entry's own name and hash");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-word-of-advice.schema.json. */
export function validateWordTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const keys = new Set();
  const pins = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.key ? ` (${e.key})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const pin = `${e.name}|${e.descriptionHash}`;
    if (keys.has(e.key)) return problems.push(`${where}: duplicate key`);
    if (pins.has(pin)) return problems.push(`${where}: duplicate name and descriptionHash`);
    keys.add(e.key);
    pins.add(pin);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries; failures are not cached. */
export async function loadWordTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-word-of-advice.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateWordTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2831: skipping Word of Advice table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2831: Word of Advice table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadWordTable` has resolved. */
export function getWordTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setWordTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function wordEntryFor(item, table = getWordTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

/** Whether the dragon may use `item` now: the one-round recharge (a once-per-round use counter is never restored by the system, so the
 * item's own `frequency.value` is deliberately not read, as for the other once-per-round self abilities) has run out. */
function usableNow(combat, combatant, item, core) {
  return core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item));
}

const sameKey = (a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id));

/** `combatant`'s standing foes with a token, nearest first (feet, then id). */
function foesNearestFirst(combat, mover, core, gridSize, gridFeet) {
  return (core.detectableOpponents(combat, mover) ?? [])
    .filter((foe) => foe?.token && !foe.isDefeated)
    .map((foe) => ({ c: foe, d: nearestSquares(mover, foe, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) })) // #4441
    .sort(sameKey)
    .map((x) => x.c);
}

/** The nearest foe `mover` can Strike from where it stands, with its first ready melee Strike that reaches it, or null. */
function strikeFromHere(combat, mover, foes, core, gridSize, gridFeet) {
  const strikes = core.npcStrikeActions(mover.actor, null, gridFeet) ?? [];
  for (const foe of foes) {
    const action = strikes.find((s) => core.inStrikeReach(combat, mover, foe, s.reachSquares, gridSize));
    if (action) return { foe, action };
  }
  return null;
}

/** An ally of `combatant` the dragon may command now (module-controlled, standing, within the entry's range, with a ready melee Strike and
 * something to do), most useful first: nearest to a foe, then by id. Never throws. */
export function wordAllies(combat, combatant, entry, core) {
  if (!entry) return [];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const ranked = [];
  for (const ally of core.combatantAllies(combat, combatant) ?? []) {
    if (!ally || ally.id === combatant.id || ally.isDefeated || !ally.token || !ally.actor) continue;
    if (!ally.getFlag?.(MODULE_ID, "agentControlled")) continue; // a player's character: the module cannot act for a player
    if (core.actorHasCondition(ally.actor, "dying") || core.actorHasCondition(ally.actor, "unconscious")) continue;
    if (nearestSquares(combatant, ally, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) > entry.rangeFeet) continue; // #4441
    if (!(core.npcStrikeActions(ally.actor, null, gridFeet) ?? []).length) continue;
    const foes = foesNearestFirst(combat, ally, core, gridSize, gridFeet);
    if (!foes.length) continue;
    const canStride = !!core.bestMoveMode(ally.actor.system?.movement?.speeds);
    if (!canStride && !strikeFromHere(combat, ally, foes, core, gridSize, gridFeet)) continue; // no Speed and nothing in reach: nothing would happen
    ranked.push({ c: ally, d: nearestSquares(ally, foes[0], gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) }); // #4534: the nearest segment on each end orders the allies
  }
  return ranked.sort(sameKey).map((x) => x.c);
}

/** The npcSelf vocabulary entries `item` offers `combatant` (one per legal ally), for computeNpcSelfEntries. */
export function wordOfAdviceEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (!entry || COST > actionsRemaining || !usableNow(combat, combatant, item, core)) return [];
    return wordAllies(combat, combatant, entry, core).map((ally) => ({
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: WORD_OF_ADVICE_FAMILY, cost: COST, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: ally.id, affectedIds: [ally.id],
      summary: `${item.name}: ${ally.name ?? ally.actor?.name ?? ally.id} Strides once and Strikes once, +${entry.dice} ${entry.type} on a hit`,
    }));
  } catch (err) {
    console.warn(`${MODULE_ID} | #2831: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;

/**
 * Runs Word of Advice: everything is re-read now and a use that no longer holds returns `{ performed: false }` with nothing spent. The ally
 * Strikes first when a foe is already in its reach (a Stride is "can", not required); otherwise it Strides toward the nearest foe and then
 * Strikes if a foe is in reach. The Strike is at variant 0 (no multiple attack penalty: it is not the ally's turn) and a hit adds the
 * entry's dice through the post-hit bonus-damage helper (doubled on a critical hit). A Stride that fails is a note; the one-round recharge is
 * recorded only for a use that did something. Never throws.
 */
export async function executeWordOfAdvice(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  try {
    const entry = wordEntryFor(item);
    if (!entry || !usableNow(combat, combatant, item, core)) return noop;
    const ally = wordAllies(combat, combatant, entry, core).find((a) => a.id === candidate?.targetId);
    if (!ally) return noop;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    const notes = [];
    const foes = foesNearestFirst(combat, ally, core, gridSize, gridFeet);
    let strike = strikeFromHere(combat, ally, foes, core, gridSize, gridFeet);
    let strode = false;
    let strideTarget = null;
    if (!strike) {
      const mode = core.bestMoveMode(ally.actor.system?.movement?.speeds);
      strideTarget = foes[0] ?? null;
      if (mode && strideTarget) {
        try {
          const status = await core.strideByPosture(combat, ally, "approach", strideTarget, { mode });
          if (status === "moved" || status === "disrupted") strode = true;
          else notes.push(`${nameOf(ally)}: ${status}, did not Stride`);
        } catch (err) {
          notes.push(`${nameOf(ally)}: the Stride failed`);
          console.error(`${MODULE_ID} | #2831: ${item.name} Stride for ${nameOf(ally)} failed:`, err?.message ?? err);
        }
        if (strode && !ally.isDefeated) strike = strikeFromHere(combat, ally, foesNearestFirst(combat, ally, core, gridSize, gridFeet), core, gridSize, gridFeet);
      }
    }
    let outcome = null;
    let extra = null;
    if (strike && !ally.isDefeated) {
      try {
        const outcomes = await core.npcStrikeSeries(combat, ally, strike.foe, strike.action.slug, [0]); // variant 0: the ally's own turn counter is not read or written
        outcome = outcomes?.[0] ?? null;
      } catch (err) {
        notes.push(`${nameOf(ally)}: the Strike failed`);
        console.error(`${MODULE_ID} | #2831: ${item.name} Strike for ${nameOf(ally)} failed:`, err?.message ?? err);
      }
      if (outcome && HITS.has(outcome)) {
        try {
          extra = await core.applyMoveBonusDamage(
            { dice: entry.dice, precision: false },
            { target: strike.foe, mover: ally, outcome, fallbackType: entry.type },
            { afterDamage: core.afterDamage, ...(core.DamageRoll ? { DamageRoll: core.DamageRoll } : {}) },
          );
        } catch (err) {
          notes.push(`${nameOf(ally)}: the extra ${entry.type} damage failed; add ${entry.dice} ${entry.type} by hand`);
          console.error(`${MODULE_ID} | #2831: ${item.name} extra damage failed:`, err?.message ?? err);
        }
      }
    }
    const struck = outcome !== null;
    if (!strode && !struck) return notes.length ? { performed: false, gmNote: `${item.name}: ${notes.join("; ")}.` } : noop;
    try {
      await core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), "1"); // once per round: back next round
    } catch (err) {
      console.warn(`${MODULE_ID} | #2831: recording ${item.name}'s recharge failed:`, err?.message ?? err);
    }
    const gm = [...notes, extra?.gmNote].filter(Boolean);
    const base = struck
      ? `${nameOf(ally)} ${strode ? "Strides and " : ""}Strikes ${nameOf(strike.foe)}: ${OUTCOME_LABEL[outcome] ?? outcome}${extra?.note ? `, +${entry.dice} ${entry.type}` : ""}`
      : `${nameOf(ally)} Strides toward ${nameOf(strideTarget)}`;
    return {
      performed: true,
      text: base,
      tone: struck && HITS.has(outcome) ? "success" : "neutral",
      ...(gm.length ? { gmNote: `${item.name}: ${gm.join("; ")}.` } : {}),
    };
  } catch (err) {
    console.error(`${MODULE_ID} | #2831: ${item?.name} failed:`, err?.message ?? err);
    return noop;
  }
}
