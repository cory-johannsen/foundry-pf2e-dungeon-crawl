/**
 * #2799: Swarming Bites, the swarms' area bite against EVERY enemy in the swarm's own space: "Each enemy in the swarm's space takes 7d8 piercing
 * damage (basic Reflex save, DC 40, area-effect) and is exposed to mandragora swarm venom. A successful save negates the poison exposure." (the
 * Mandragora Swarm) and "... takes (2d4+7) piercing damage and must attempt a basic Reflex save (DC 22, area-effect). A creature that fails its save
 * is exposed to flea fever." (the Flea Swarm). The text has no @Template, so it was neither a save ability nor a breath weapon and was never offered.
 *
 * The reviewed table (data/npc-swarming-bites.json, schema in data/schema/) carries each row's damage, save, exposure (the affliction of
 * data/npc-afflictions.json and the save degrees that expose) and an optional follow-up (the Mandragora Swarm's Blood Drain, a `bloodDrain` entry of the
 * grab-save table whose requirement is this action), each row pinned to its pf2e item by `descriptionHash`, the carrier's name and the item's own
 * numbers; a changed text drops only its row (the npc-cost-scaled-area-save.mjs pattern).
 *
 * "The swarm's space" is the squares the swarm's token covers: an enemy whose token shares any of them is in it (a swarm may share a square; no line of
 * sight is needed). The damage is rolled once, each enemy rolls its own basic save, the exposure follows the row's degrees, and the creatures that
 * really lost Hit Points to it (not a critical success, damage dealt above 0) are returned in `damagedIds` for the creature event log: Suck Blood's
 * requirement ("its last action was Swarming Bites and it dealt damage") and Blood Drain's trigger read it. The module's combat machinery comes in
 * through `deps` (dungeon-combat.mjs builds them), so this file imports no combat module.
 *
 * `deps`: opponents(combat, combatant) -> combatants hostile to it; rollSave(combatant, target, item, descriptor) -> outcome | null (the NPC-ability save
 * funnel); applyBasicSaveDamage(roll, outcome, target, attacker); afflictions(combat) -> the affliction deps (dungeon-combat.mjs `afflictionDeps`);
 * applyBloodDrain(followUp, victim) -> { performed, text?, tone?, gmNote? } (runs the follow-up item's reviewed entry on one drained enemy).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { footprintGapSquares, REACH_EPSILON, actionItemSlug, FEAT_TURN_GATING_TRAITS } from "./combat-primitives.mjs";
import { applyExposure } from "./afflictions.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385
import { grabSaveEntryFor, loadGrabSaveTable } from "./npc-grab-save.mjs";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

const MODULE_ID = "pf2e-dungeon-crawl";
export const SWARMING_BITES_FAMILY = "swarmingBites";
const SAVES = Object.freeze(["reflex", "fortitude", "will"]);
const EXPOSURE_DEGREES = Object.freeze(["failure", "criticalFailure"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const FORMULA_RE = /^\d+d\d+(?:\+\d+)?$/;
const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const SAVE_LABEL = Object.freeze({ reflex: "Reflex", fortitude: "Fortitude", will: "Will" });

const noExtra = (o, allowed, where, p) => {
  for (const k of Object.keys(o)) if (!allowed.includes(k)) p.push(`${where}: unknown field ${JSON.stringify(k)}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "heldBy", "damage", "save", "exposure", "followUp", "limitations", "reviewer", "fixture"], "entry", p);
  if (!/^swarming-bites\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be swarming-bites|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer 1-3");
  if (!Array.isArray(e.heldBy) || !e.heldBy.length || !e.heldBy.every(isStr)) p.push("heldBy must be a non-empty list of creature names");
  if (!isObj(e.damage) || !FORMULA_RE.test(String(e.damage.formula)) || !/^[a-z]+(-[a-z]+)*$/.test(String(e.damage.type))) p.push("damage must be { formula, type }");
  else noExtra(e.damage, ["formula", "type"], "damage", p);
  if (!isObj(e.save) || !SAVES.includes(e.save.type) || !posInt(e.save.dc)) p.push("save must be { type: reflex/fortitude/will, dc }");
  else noExtra(e.save, ["type", "dc"], "save", p);
  const x = e.exposure;
  if (!isObj(x)) p.push("exposure must be { affliction, on }");
  else {
    noExtra(x, ["affliction", "on"], "exposure", p);
    if (!/^[a-z0-9][a-z0-9-]*$/.test(String(x.affliction))) p.push("exposure.affliction must be an affliction slug");
    if (!Array.isArray(x.on) || !x.on.length || !x.on.every((d) => EXPOSURE_DEGREES.includes(d))) p.push(`exposure.on must be a non-empty list of ${EXPOSURE_DEGREES.join("/")} (a success never exposes)`);
  }
  if (e.followUp !== undefined) {
    if (!isObj(e.followUp) || !isStr(e.followUp.name) || !/^[0-9a-f]{14}$/.test(String(e.followUp.descriptionHash))) p.push("followUp must be { name, descriptionHash }");
    else noExtra(e.followUp, ["name", "descriptionHash"], "followUp", p);
  }
  if (e.limitations !== undefined && !(Array.isArray(e.limitations) && e.limitations.every(isStr))) p.push("limitations must be an array of non-empty strings");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load. Mirrors the JSON schema. */
export function validateSwarmingBitesTable(raw) {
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

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing is offered); failures are not cached. */
export async function loadSwarmingBitesTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-swarming-bites.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateSwarmingBitesTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2799: skipping swarming-bites ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: swarming-bites table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadSwarmingBitesTable` has resolved. */
export function getSwarmingBitesTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setSwarmingBitesTable(entries) {
  TABLE_CACHE = entries;
}

const DAMAGE_ENRICHER_RE = /@Damage\[\(?(\d+d\d+(?:\+\d+)?)\)?\[([a-z]+)\]/;
const CHECK_RE = /@Check\[([a-z]+)\|dc:(\d+)\|basic/;

/**
 * The row whose name and description hash match `item`, whose `heldBy` names `actor`, and whose damage formula/type and basic-save type/DC are the
 * numbers the item's own `@Damage` and `@Check` enrichers carry; null otherwise (a changed number or text drops the row).
 */
export function swarmingBitesEntryFor(actor, item, table = getSwarmingBitesTable()) {
  if (!actor || !item || !Array.isArray(table) || !table.length) return null;
  const html = String(item.system?.description?.value ?? "");
  const hash = descriptionHash(html);
  const entry = table.find((e) => e.name === item.name && e.descriptionHash === hash && e.heldBy.includes(actor.name));
  if (!entry) return null;
  const dmg = html.match(DAMAGE_ENRICHER_RE);
  const check = html.match(CHECK_RE);
  if (!dmg || dmg[1] !== entry.damage.formula || dmg[2] !== entry.damage.type) return null;
  if (!check || check[1] !== entry.save.type || Number(check[2]) !== entry.save.dc) return null;
  return entry;
}

/** The one-line description the reasoning model sees: the creatures in the space, the save, the damage, the exposure and the follow-up. */
export function describeSwarmingBitesOffer(entry, names = []) {
  const who = names.length ? `${names.length} ${names.length === 1 ? "enemy" : "enemies"} in its space (${names.join(", ")})` : "each enemy in its space";
  const failing = entry.exposure.on.includes("criticalFailure") ? "failure or critical failure" : "failure";
  const affliction = entry.exposure.affliction.split("-").map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join(" ");
  const drain = entry.followUp ? `; ${entry.followUp.name} then follows for each enemy that takes damage` : "";
  return `${entry.name}: each of ${who} makes a basic ${SAVE_LABEL[entry.save.type] ?? entry.save.type} save (DC ${entry.save.dc}) against ${entry.damage.formula} ${entry.damage.type} damage; a ${failing} also exposes it to ${affliction}${drain}`;
}

/**
 * The living enemies in the swarm's own space: opponents with an actor and a token, not defeated, whose token shares at least one square with the
 * swarm's token (no line of sight: the creature is in the swarm's space). Allies and defeated creatures never count. A missing or throwing reader
 * is no enemies.
 */
export function enemiesInOwnSpace(combat, combatant, deps) {
  try {
    if (!combatant?.token || typeof deps?.opponents !== "function") return [];
    const gridSize = combat?.scene?.grid?.size ?? 100;
    return deps.opponents(combat, combatant).filter((c) => {
      if (!c?.actor || !c.token || c.isDefeated || c.id === combatant.id) return false;
      const { dx, dy } = footprintGapSquares(combatant.token, c.token, gridSize);
      return dx <= REACH_EPSILON && dy <= REACH_EPSILON;
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: reading the creatures in the swarm's space failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * The vocabulary entries for `item` when it is a reviewed Swarming Bites row, else null (the caller treats the item as any other). `[]` when it is
 * reviewed but not offered now (no action left, no enemy in the space); a drifted text is simply not a row and never reaches here.
 */
export async function swarmingBitesEntries(combat, combatant, item, actionsRemaining, deps) {
  const entry = swarmingBitesEntryFor(combatant?.actor, item, await loadSwarmingBitesTable());
  if (!entry) return null;
  if (!(actionsRemaining >= entry.cost)) return [];
  const enemies = enemiesInOwnSpace(combat, combatant, deps);
  if (!enemies.length) return [];
  return [{
    itemId: item.id, slug: actionItemSlug(item), name: item.name, family: SWARMING_BITES_FAMILY, cost: entry.cost, traits: (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t)),
    hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
    targetId: null, affectedIds: enemies.map((c) => c.id),
    summary: describeSwarmingBitesOffer(entry, enemies.map(nameOf)),
  }];
}

/** `hp.value + hp.temp`, the pool applyDamage lowers (temporary HP first), or null when unreadable. */
function hitPointsOf(actor) {
  const hp = actor?.system?.attributes?.hp;
  if (!hp || !Number.isFinite(Number(hp.value))) return null;
  return Number(hp.value) + (Number(hp.temp) || 0);
}

/**
 * The Blood Drain item and reviewed entry the row's follow-up names, found on the swarm: the item by name and hash, its entry through the grab-save
 * table's own matcher (so the item's text, DC and damage are re-checked). `{ item, entry }` or null.
 */
export function followUpFor(combatant, followUp, grabTable) {
  if (!followUp) return null;
  for (const item of Array.from(combatant?.actor?.items ?? [])) {
    if (item?.name !== followUp.name || descriptionHash(item?.system?.description?.value) !== followUp.descriptionHash) continue;
    const entry = grabSaveEntryFor(item, grabTable);
    if (entry) return { item, entry };
  }
  return null;
}

/**
 * Runs the follow-up on one drained enemy through `apply(item, entry)` (the grab-save apply of dungeon-combat.mjs, bound to the swarm and the enemy).
 * Posts the follow-up's usage card once per drained enemy. Never throws: `{ performed: false }` when the item is gone or its text drifted.
 */
export async function runFollowUp(combatant, followUp, victim, apply) {
  const found = followUpFor(combatant, followUp, await loadGrabSaveTable());
  if (!found) return { performed: false, gmNote: `${followUp?.name ?? "The follow-up"} could not be run (its item is missing or its text changed); resolve it for ${nameOf(victim)} by hand.` };
  try {
    await found.item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: posting ${found.item.name} failed:`, err?.message ?? err);
  }
  return apply(found.item, found.entry);
}

/**
 * #3249: whether a victim at 0 HP is dead (so nothing more can be done to it) rather than alive and dying. An NPC at 0 HP is defeated
 * (applyDefeatIfReducedToZero toggles `isDefeated` for it). A player character goes dying instead: its combatant is normally not flagged
 * defeated, and one that is flagged but still dying is alive, so a character is dead only with pf2e's `dead` status (a live Set of slugs
 * on `actor.statuses`) or the `dead` condition. A dying character is exposed and Blood Drained like any living creature.
 */
export function isDeadVictim(victim) {
  const actor = victim?.actor;
  if (actor?.type !== "character") return victim?.isDefeated === true;
  try {
    if (actor.statuses?.has?.("dead")) return true;
    return troopHasCondition(actor, "dead");
  } catch {
    return false;
  }
}

/**
 * Executes a chosen Swarming Bites. Re-resolves the row and the enemies in the swarm's space from the live board; `{ performed: false }` (nothing
 * spent) when the row drifted or no enemy is in the space. Otherwise the item card is posted, the damage rolled once, and each enemy saves and takes
 * that degree's share independently (one failure never stops the others); a creature that failed (per the row) is exposed; then the follow-up runs once
 * for each enemy that took damage. Returns `{ performed, attacks: 0, text, tone, results, damagedIds, gmNote? }`; never throws.
 */
export async function executeSwarmingBites(combat, combatant, candidate, item, deps) {
  const entry = swarmingBitesEntryFor(combatant?.actor, item, await loadSwarmingBitesTable());
  if (!entry) return { performed: false };
  const victims = enemiesInOwnSpace(combat, combatant, deps);
  if (!victims.length) return { performed: false };

  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: posting ${item.name} failed:`, err?.message ?? err);
  }

  const label = `${item.name} (${entry.cost} ${entry.cost === 1 ? "action" : "actions"})`;
  const notes = [];
  const results = [];
  const damagedIds = [];
  let damageRoll = null;
  try {
    const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
    if (DamageRollClass) {
      damageRoll = new DamageRollClass(`(${entry.damage.formula})[${entry.damage.type}]`);
      await damageRoll.evaluate();
      try {
        await damageRoll.toMessage?.({ flavor: `${esc(label)}: ${entry.damage.formula} ${entry.damage.type}`, speaker: globalThis.ChatMessage?.getSpeaker?.({ actor: combatant.actor, token: combatant.token }) });
      } catch (err) {
        console.warn(`${MODULE_ID} | #2799: posting ${item.name}'s damage roll failed:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2799: rolling ${item.name}'s damage failed:`, err?.message ?? err);
    damageRoll = null;
  }
  if (!damageRoll) {
    notes.push(`${label}: the ${entry.damage.formula} ${entry.damage.type} damage roll failed; resolve it by hand for ${victims.map(nameOf).join(", ")}.`);
    return { performed: true, attacks: 0, text: `${label}: the damage roll failed; the GM resolves it by hand`, tone: "neutral", results, damagedIds, gmNote: notes.join("\n") };
  }

  const descriptor = { save: entry.save.type, dc: entry.save.dc, traits: [...(item.system?.traits?.value ?? [])], rollOptions: ["area-effect"] };
  let afflictionDeps = null;
  const described = [];
  for (const victim of victims) {
    const who = nameOf(victim);
    try {
      const outcome = await deps.rollSave(combatant, victim, item, descriptor);
      if (!outcome) {
        notes.push(`${who}: no save result -- resolve ${item.name} for it by hand`);
        results.push({ targetId: victim.id, text: "no save result -- resolve by hand", tone: "neutral" });
        continue;
      }
      const before = hitPointsOf(victim.actor);
      await deps.applyBasicSaveDamage(damageRoll, outcome, victim, combatant, { rollOptions: areaDamageOptionsFor({ item }) }); // #3248/#3385: area iff the ability text says options:area-damage (a few swarms have none)
      const after = hitPointsOf(victim.actor);
      const lost = before !== null && after !== null ? before - after : 0;
      const damaged = outcome !== "criticalSuccess" && lost > 0;
      if (damaged) damagedIds.push(victim.id);
      const row = { targetId: victim.id, outcome, text: `${who} ${outcome.replace(/([A-Z])/g, " $1").toLowerCase()}s the save${damaged ? `, takes ${lost} damage` : ", takes no damage"}`, tone: damaged ? "success" : "failure" };
      if (entry.exposure.on.includes(outcome)) {
        if (isDeadVictim(victim)) notes.push(`${who} was reduced to 0 HP; if it is still alive, expose it to ${entry.exposure.affliction} by hand.`);
        else {
          try {
            afflictionDeps ??= await deps.afflictions(combat);
            row.exposure = await applyExposure({ combatant, item, target: victim, afflictions: afflictionDeps }, { affliction: entry.exposure.affliction });
            row.text += `; ${row.exposure}`;
          } catch (err) {
            console.error(`${MODULE_ID} | #2799: exposing ${who} failed:`, err?.message ?? err);
            notes.push(`${item.name}: expose ${who} to ${entry.exposure.affliction} by hand (${err?.message ?? err}).`);
          }
        }
      }
      described.push(row.text);
      results.push(row);
    } catch (err) {
      console.error(`${MODULE_ID} | #2799: ${item.name} on ${who} failed:`, err?.message ?? err);
      notes.push(`${who}: failed (${err?.message ?? err}) -- resolve by hand`);
      results.push({ targetId: victim.id, text: "could not be resolved -- resolve by hand", tone: "neutral" });
    }
  }

  // The follow-up (Blood Drain) is a free action triggered by each enemy that took damage from this action: once per damaged enemy, after the bites.
  const drained = [];
  if (entry.followUp && typeof deps.applyBloodDrain === "function") {
    for (const id of damagedIds) {
      const victim = victims.find((v) => v.id === id);
      if (!victim) continue;
      if (isDeadVictim(victim)) {
        notes.push(`${nameOf(victim)} was reduced to 0 HP by ${item.name}: ${entry.followUp.name} triggers for it; resolve it by hand if it is still alive.`);
        continue;
      }
      try {
        const out = await deps.applyBloodDrain(entry.followUp, victim);
        if (out?.performed) drained.push(out.text ?? `${nameOf(victim)} is drained`);
        if (out?.gmNote) notes.push(out.gmNote);
      } catch (err) {
        console.error(`${MODULE_ID} | #2799: ${entry.followUp.name} on ${nameOf(victim)} failed:`, err?.message ?? err);
        notes.push(`${entry.followUp.name} on ${nameOf(victim)}: failed (${err?.message ?? err}) -- resolve by hand`);
      }
    }
  }

  const text = [`${label}: ${described.join("; ") || "no creature resolved"}`, ...(drained.length ? [`${entry.followUp.name}: ${drained.join("; ")}`] : [])].join(". ");
  return { performed: true, attacks: 0, text, tone: damagedIds.length ? "success" : "neutral", results, damagedIds, ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
