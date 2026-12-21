/**
 * #2208: per-force loot lists. On a victory the encounter-wide list (#1562) and each fully defeated force's own list
 * (`forces.<id>.loot`) are paid with one `moveLootToParty` call per paying list and a single combined result for the
 * chat card. Pure planning (`planLootPayouts`) is separate from the payment (`payEncounterLoot`).
 *
 * Gear rule: a force that owns a list pays its defeated members' own gear only through its own "Also pay the NPCs' own
 * gear" checkbox, and only when the whole force is defeated; the encounter-wide checkbox never applies to it. Members of
 * forces without a list follow the #1562/#1309 rule (empty encounter-wide list: all their gear pays; a non-empty one:
 * its checkbox decides). With no force list anywhere the plan is exactly today's single call.
 */
import { COIN_KEYS, forceLootOf, isEmptyLoot, normalizeLoot } from "./encounter-loot.mjs";
import { isAlliedForce, forceIdOf, listNonPartyForces, readForces } from "./force-hostility.mjs";
import { moveLootToParty } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** The combatants that count as members of a force: a real actor, not a summoned minion, not a hazard. */
const isMemberCandidate = (c) => !!c?.actor?.id && !c.getFlag?.(MODULE_ID, "minionOf") && c.actor?.type !== "hazard";

/**
 * The payouts for one victory, in pay order: `[{ loot, gear, includeNpcGear }]`, `loot` a normalized list or null.
 * `defeated` is the victory branch's defeatedHostileCombatants; `combatants` every combatant in the combat (any iterable).
 */
export function planLootPayouts({ globalLoot, forces, combatants, defeated }) {
  const global = normalizeLoot(globalLoot);
  const globalListed = !isEmptyLoot(global);
  const defeatedList = Array.isArray(defeated) ? defeated : [...(defeated ?? [])];
  const table = forces && typeof forces === "object" && !Array.isArray(forces) ? forces : null;
  const owning = table ? listNonPartyForces(table).filter((id) => !isEmptyLoot(forceLootOf(table, id))) : [];

  if (!owning.length) {
    return [{ loot: globalListed ? global : null, gear: defeatedList, includeNpcGear: globalListed ? global.includeNpcGear : true }];
  }

  const all = [...(combatants ?? [])].filter(isMemberCandidate);
  const down = new Set(defeatedList);
  const payouts = [];
  const owned = new Set(); // defeated members of list-owning forces: their gear is theirs alone
  const forcePayouts = [];
  for (const id of owning) {
    const members = all.filter((c) => forceIdOf(c) === id);
    for (const m of members) if (down.has(m)) owned.add(m);
    if (isAlliedForce(table, id) || !members.length || !members.every((m) => down.has(m))) continue;
    const loot = forceLootOf(table, id);
    forcePayouts.push({ loot, gear: members, includeNpcGear: loot.includeNpcGear });
  }
  const listless = defeatedList.filter((c) => !owned.has(c));
  if (globalListed) payouts.push({ loot: global, gear: listless, includeNpcGear: global.includeNpcGear });
  else if (listless.length) payouts.push({ loot: null, gear: listless, includeNpcGear: true });
  return [...payouts, ...forcePayouts];
}

const COIN_TEXT = /(\d+)\s*(pp|gp|sp|cp)/g;

/** Sums coin texts ("2 gp, 4 sp") per coin key into one text in the same format `moveLootToParty` returns. */
function sumCoinText(texts) {
  const totals = {};
  for (const t of texts) for (const [, n, k] of String(t ?? "").matchAll(COIN_TEXT)) totals[k] = (totals[k] ?? 0) + Number(n);
  return COIN_KEYS.filter((k) => totals[k]).map((k) => `${totals[k]} ${k}`).join(", ");
}

/**
 * #3275: the payouts a victory in `combat` makes for `defeated`, read from the Combat's `loot` and `forces` flags: the one planner `payEncounterLoot` pays
 * from and the scratch-rewards preview counts from, so they cannot drift. Never throws: a combat without readable flags (none, or a throwing `getFlag`)
 * plans as if no list existed.
 */
export function lootPlanFor(combat, defeated) {
  let globalLoot = null;
  let forces = null;
  try {
    globalLoot = normalizeLoot(combat?.getFlag?.(MODULE_ID, "loot"));
    forces = readForces(combat);
  } catch (err) {
    console.error("pf2e-dungeon-crawl | #3275: the loot flags could not be read; planning without lists:", err);
  }
  return planLootPayouts({ globalLoot, forces, combatants: combat?.combatants ?? [], defeated });
}

/**
 * Pays the victory loot: reads the `loot` flag and the `forces` table, plans, and makes one `move` call per payout.
 * A failing payout is logged and skipped (the others still pay) and flags the result `failed` so the call site warns once.
 * Returns the summed `{ items, coins, coinText, failed }`.
 */
export async function payEncounterLoot(combat, defeated, party, { move = moveLootToParty } = {}) {
  const plan = lootPlanFor(combat, defeated);
  const results = [];
  let failed = false;
  for (const p of plan) {
    try {
      results.push(await move(p.gear, party, p.loot ? { loot: p.loot, includeNpcGear: p.includeNpcGear } : undefined));
    } catch (err) {
      failed = true;
      console.error("pf2e-dungeon-crawl | #1296: loot transfer failed:", err);
    }
  }
  const items = results.reduce((s, r) => s + (r?.items ?? 0), 0);
  const coins = results.some((r) => r?.coins);
  const coinText = results.length === 1 ? (results[0].coinText ?? "") : sumCoinText(results.map((r) => r?.coinText));
  return { items, coins, coinText, failed };
}

/**
 * Does a victory in this combat pay the loot lists at all? Mirrors the victory branch's own condition (#1296/#1309):
 * an encounter scene, or a combat that is not a dungeon room fight (no `dungeonSlot` flag). A dungeon-room fight on an
 * ordinary scene turns defeated hostiles into lootable corpses instead and never pays the lists.
 */
export function lootPaysOnVictory(combat) {
  const onEncounterScene = !!combat?.scene?.getFlag?.(MODULE_ID, "encounterScene");
  return onEncounterScene || (combat?.getFlag?.(MODULE_ID, "dungeonSlot") ?? null) == null;
}
