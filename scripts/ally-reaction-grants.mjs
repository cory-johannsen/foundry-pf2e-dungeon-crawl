/**
 * #1949: abilities that let ALLIES use a reaction at once (pf2e 8.7.2). Three reviewed texts, each pinned by `descriptionHash`:
 *   - I Am the Law! (Grand Inquisitor, 2 actions, auditory and linguistic): "Up to three lower-level allies within 60 feet ... can use their
 *     reaction to Grapple, Strike, or Trip with a +2 status bonus." Modelled: the Strike only (Grapple and Trip are the listed missing part).
 *   - Bark Orders (Laslunn; the Kholo Sergeant; 1 action, auditory and linguistic): "Allies who hear and understand this order can use a reaction
 *     to Step." (The Hold Sergeant's and Chief Sootscale's Bark Orders are status-bonus buffs: different texts, not entries here.)
 * The reviewed table (data/npc-ally-reaction-grants.json) is modelled on word-of-advice.mjs (#2831): a validator and loader, the offer (one
 * vocabulary entry for the use, naming the allies), an executor that re-reads everything, and a `core` of injected collaborators so this file never
 * imports the combat core (#2388).
 *
 * Who: AI-controlled allies only (`agentControlled`), same force, standing (not defeated, Dying or Unconscious), whose reaction is not spent this round
 * (getReactionUsed); a player-controlled ally that would qualify is named on the card and never granted a reaction (the module cannot act for a
 * player). Both texts are auditory and linguistic, so an ally must hear and understand (a Deafened one, or one with no shared language, or a
 * silenced user: none). The ally acts at once, during the user's action, outside its own actions; a decline records nothing.
 *   - strike: up to `maxAllies` allies of strictly lower level within `rangeFeet`, each with a ready melee Strike and a foe in its reach, ranked best Strike
 *     modifier, then distance to the user, then name. Each takes its best Strike at the nearest foe it reaches, at variant 0 (it is not the ally's turn),
 *     with the entry's status bonus as a status Modifier on that one attack roll (nothing to remove afterwards).
 *   - step: every ally that hears and understands, has no foe in its reach and a land Speed of at least 10 feet takes a 5-foot Step toward the nearest foe
 *     (Step: Speed at least 10 feet, land Speed only, triggers no reactions). An ally with a foe already in reach, or with no room to Step, declines.
 *   - useAbility (#3735, Dance, Puppets, Dance!): every AI-controlled ally named exactly `allyName` (a troop) that hears and understands uses, as a reaction,
 *     the best of the entry's named `abilities` (each pinned by its own `descriptionHash`, at its stated action count) that its own builder offers now
 *     (`core.allyAbilityEntries`, ranked by `core.rankAbilities`; table order breaks a tie), run by `core.runAllyAbility`; only its reaction is spent.
 *
 * `core`: combatantAllies(combat, combatant), actorHasCondition(actor, slug), actorIsSilenced(actor), detectableOpponents(combat, combatant),
 * pf2eDistanceFeet(a, b, gridSize, gridFeet), npcStrikeActions(actor, null, gridFeet), inStrikeReach(combat, combatant, target, squares, gridSize),
 * getReactionUsed(combat, id, round), markReactionUsed(combat, id, round), hearsAndUnderstands({ ... }) (#1772), strideByPosture(combat, mover, posture,
 * foe, { mode, maxSquares, suppressReactions }), npcStrikeSeries(combat, mover, foe, slug, variants, extras), statusModifier(slug, label, value),
 * actionItemSlug(item), featGatingTraits(item); useAbility: allyAbilityEntries(combat, ally, actions), runAllyAbility(combat, ally, candidate), rankAbilities(entries).
 */
import { nearestSquares } from "./troop-reach.mjs"; // #4441
import { descriptionHash } from "./npc-prose-table.mjs";
import { STEP_FEET, STEP_MIN_SPEED_FEET, stepToward } from "./npc-step.mjs";
import { traceOffer } from "./offer-trace.mjs"; // #3735

const MODULE_ID = "pf2e-dungeon-crawl";
export const ALLY_REACTION_GRANT_FAMILY = "allyReactionGrant";
const KINDS = ["strike", "step", "useAbility"];
/** #3735: the one command whose silent exits are traced (grantEntryFor runs for every action item of every NPC, so the item name gates the trace). */
const TRACED_COMMAND = "Dance, Puppets, Dance!";
/** The reach, in squares, of an ally with no melee Strike when deciding whether a foe is "already in reach" (every creature threatens its adjacent squares). AI tuning or reading, dispatcher to accept. */
const NO_STRIKE_REACH_SQUARES = 1;
/** Step: "You carefully move 5 feet" and "Requirements: Your Speed is at least 10 feet", land Speed only (pf2e 8.7.2 actions/basic/step); the constants and the one-square stride are npc-step.mjs's (#3267, shared with the check family). */
const HITS = new Set(["success", "criticalSuccess"]);
const OUTCOME_LABEL = { criticalSuccess: "critical hit", success: "hit", failure: "miss", criticalFailure: "critical miss" };

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const posInt = (v) => Number.isInteger(v) && v > 0;
const noExtra = (o, keys, where, problems) => {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) problems.push(`${where}: unknown field ${extra.join(", ")}`);
};

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "kind", "maxAllies", "rangeFeet", "hears", "statusBonus", "allyName", "abilities", "noLanguageCheck", "reviewer", "fixture"], "entry", p);
  if (!/^ally-reaction\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be ally-reaction|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!(Number.isInteger(e.cost) && e.cost >= 1 && e.cost <= 3)) p.push("cost must be an integer 1-3 (the text's action count)");
  if (!KINDS.includes(e.kind)) p.push(`kind must be ${KINDS.join(" or ")}`);
  if (typeof e.hears !== "boolean") p.push("hears must be a boolean (the item is auditory and linguistic)");
  if (e.kind === "strike") {
    if (!(Number.isInteger(e.maxAllies) && e.maxAllies >= 1 && e.maxAllies <= 3)) p.push("a strike entry needs maxAllies, an integer 1-3 (the text's 'up to three')");
    if (!posInt(e.rangeFeet)) p.push("a strike entry needs rangeFeet, a positive integer (the text's 'within 60 feet')");
    if (!posInt(e.statusBonus)) p.push("a strike entry needs statusBonus, a positive integer (the text's status bonus)");
  } else if (e.kind === "step") {
    if (e.maxAllies !== undefined) p.push("a step entry has no maxAllies (every qualifying ally steps)");
    if (e.rangeFeet !== null) p.push("a step entry has no range (the text names no distance): rangeFeet must be null");
    if (e.statusBonus !== null) p.push("a step entry has no bonus: statusBonus must be null");
  }
  else if (e.kind === "useAbility") { // #3735
    if (e.maxAllies !== undefined) p.push("a useAbility entry has no maxAllies (every troop of that name acts)");
    if (e.rangeFeet !== null) p.push("a useAbility entry has no range (the text names none): rangeFeet must be null");
    if (e.statusBonus !== null) p.push("a useAbility entry has no bonus: statusBonus must be null");
    if (!isStr(e.allyName)) p.push("a useAbility entry needs allyName, the exact name of the creature that uses the ability");
    if (!Array.isArray(e.abilities) || !e.abilities.length) p.push("a useAbility entry needs abilities, a non-empty list of { name, actions?, descriptionHash }");
    else {
      e.abilities.forEach((a, i) => {
        if (!isObj(a)) return p.push(`abilities[${i}] must be an object`);
        noExtra(a, ["name", "actions", "descriptionHash"], `abilities[${i}]`, p);
        if (!isStr(a.name)) p.push(`abilities[${i}].name required`);
        if (!/^[0-9a-f]{14}$/.test(String(a.descriptionHash))) p.push(`abilities[${i}].descriptionHash must be 14 hex digits`);
        if (a.actions !== undefined && !(Number.isInteger(a.actions) && a.actions >= 1 && a.actions <= 3)) p.push(`abilities[${i}].actions must be an integer 1-3 (the stated action count)`);
      });
    }
  }
  if (e.noLanguageCheck !== undefined && typeof e.noLanguageCheck !== "boolean") p.push("noLanguageCheck must be a boolean");
  if (e.kind !== "useAbility" && e.noLanguageCheck !== undefined) p.push("noLanguageCheck belongs to a useAbility entry only (the owner's ruling for the leader's own named troop, #3735)");
  if (e.kind !== "useAbility" && (e.allyName !== undefined || e.abilities !== undefined)) p.push("allyName and abilities belong to a useAbility entry only");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== e.cost || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost, descriptionHash } equal to the entry's own");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest still load.
 * Mirrors data/schema/npc-ally-reaction-grants.schema.json. */
export function validateGrantTable(raw) {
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
export async function loadGrantTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-ally-reaction-grants.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateGrantTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #1949: skipping ally reaction-grant table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #1949: ally reaction-grant table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadGrantTable` has resolved. */
export function getGrantTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setGrantTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function grantEntryFor(item, table = getGrantTable()) {
  if (!item || !Array.isArray(table) || !table.length) {
    if (item?.name === TRACED_COMMAND) traceOffer("table-not-loaded", null, null, `${item.name}: the ally reaction-grant table is empty (${Array.isArray(table) ? table.length : typeof table} rows)`); // #3735
    return null;
  }
  const hash = descriptionHash(item?.system?.description?.value);
  const found = table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
  if (!found && item.name === TRACED_COMMAND) traceOffer("item-hash-mismatch", null, null, `${item.name}: expected=${table.filter((e) => e.name === item.name).map((e) => e.descriptionHash).join("|") || "(no row)"} actual=${hash}`); // #3735
  return found;
}

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;
const levelOf = (actor) => {
  const n = Number(actor?.system?.details?.level?.value ?? actor?.level);
  return Number.isFinite(n) ? n : null;
};
const byName = (a, b) => String(nameOf(a)).localeCompare(String(nameOf(b))) || String(a.id).localeCompare(String(b.id));
const byDistance = (a, b) => a.d - b.d || String(a.c.id).localeCompare(String(b.c.id));

/** `mover`'s standing foes with a token, nearest first (feet, then id). */
function foesNearestFirst(combat, mover, core, gridSize, gridFeet) {
  return (core.detectableOpponents(combat, mover) ?? [])
    .filter((foe) => foe?.token && !foe.isDefeated)
    .map((foe) => ({ c: foe, d: nearestSquares(mover, foe, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)) })) // #4441
    .sort(byDistance)
    .map((x) => x.c);
}

const modOf = (strike) => {
  const n = Number(strike?.action?.totalModifier ?? strike?.action?.variants?.[0]?.modifier);
  return Number.isFinite(n) ? n : null;
};
const byModDesc = (a, b) => (modOf(b) ?? -Infinity) - (modOf(a) ?? -Infinity) || 0;

/** The nearest foe `mover` can Strike from where it stands, with its best ready melee Strike that reaches it, or null. */
function strikeFromHere(combat, mover, foes, core, gridSize, gridFeet) {
  const strikes = core.npcStrikeActions(mover.actor, null, gridFeet) ?? [];
  for (const foe of foes) {
    const reaching = strikes.filter((s) => core.inStrikeReach(combat, mover, foe, s.reachSquares, gridSize)).sort((a, b) => byModDesc(a, b) || String(a.slug).localeCompare(String(b.slug)));
    if (reaching.length) return { foe, action: reaching[0], mod: modOf(reaching[0]) };
  }
  return null;
}

/** Whether any foe is within `mover`'s reach: its longest ready melee Strike's reach, or the adjacent square when it has none. */
function foeInReach(combat, mover, foes, core, gridSize, gridFeet) {
  const squares = Math.max(NO_STRIKE_REACH_SQUARES, ...(core.npcStrikeActions(mover.actor, null, gridFeet) ?? []).map((s) => s.reachSquares ?? 0));
  return foes.some((foe) => core.inStrikeReach(combat, mover, foe, squares, gridSize));
}

function heardBy(ally, combatant, entry, distanceFeet, core, understand = true) {
  return core.hearsAndUnderstands({
    distanceFeet,
    rangeFeet: entry.rangeFeet ?? Infinity, // a step entry names no distance: it is not measured (the one named limit of Bark Orders)
    understand, // #3735: false (hearing alone: not deafened, not silenced, in range) only for an entry that skips the language check
    userSilenced: core.actorIsSilenced(combatant.actor),
    userLanguages: combatant.actor?.system?.details?.languages?.value ?? null,
    allyDeafened: ally.actor?.conditions == null ? null : core.actorHasCondition(ally.actor, "deafened"),
    allyLanguages: ally.actor?.system?.details?.languages?.value ?? null,
  });
}

/** Everything the offer and the executor read: `{ chosen: [{ ally, ... }] in grant order, players: [names] }`. Never throws. */
function scan(combat, combatant, entry, core) {
  const none = { chosen: [], players: [] };
  if (!entry || !combatant?.token || !combatant.actor) return none;
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const ownLevel = levelOf(combatant.actor);
  if (entry.kind === "strike" && ownLevel === null) return none;
  const found = [];
  const players = [];
  for (const ally of core.combatantAllies(combat, combatant) ?? []) {
    if (!ally || ally.id === combatant.id || ally.isDefeated || !ally.token || !ally.actor) continue;
    if (core.actorHasCondition(ally.actor, "dying") || core.actorHasCondition(ally.actor, "unconscious")) continue;
    if (core.getReactionUsed(combat, ally.id, combat.round)) continue;
    const distance = nearestSquares(combatant, ally, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)); // #4441
    if (entry.rangeFeet !== null && distance > entry.rangeFeet) continue;
    if (entry.kind === "strike") {
      const level = levelOf(ally.actor);
      if (level === null || !(level < ownLevel)) continue;
    }
    if (entry.hears && !heardBy(ally, combatant, entry, distance, core)) continue;
    const foes = foesNearestFirst(combat, ally, core, gridSize, gridFeet);
    if (!foes.length) continue;
    let row;
    if (entry.kind === "strike") {
      const strike = strikeFromHere(combat, ally, foes, core, gridSize, gridFeet);
      if (!strike) continue;
      row = { ally, distance, mod: strike.mod };
    } else {
      if (!(Number(ally.actor.system?.movement?.speeds?.land?.value ?? 0) >= STEP_MIN_SPEED_FEET)) continue;
      if (foeInReach(combat, ally, foes, core, gridSize, gridFeet)) continue;
      row = { ally, distance, toFoe: core.pf2eDistanceFeet(ally.token, foes[0].token, gridSize, gridFeet) };
    }
    if (!ally.getFlag?.(MODULE_ID, "agentControlled")) {
      players.push(nameOf(ally)); // a player's character: the module cannot act for a player
      continue;
    }
    found.push(row);
  }
  const order = entry.kind === "strike"
    ? (a, b) => (modOf({ action: { totalModifier: b.mod } }) ?? -Infinity) - (modOf({ action: { totalModifier: a.mod } }) ?? -Infinity) || a.distance - b.distance || byName(a.ally, b.ally)
    : (a, b) => a.toFoe - b.toFoe || byName(a.ally, b.ally);
  found.sort(order);
  return { chosen: entry.kind === "strike" ? found.slice(0, entry.maxAllies) : found, players };
}

/** The allies `entry` grants a reaction to now, in grant order (I Am the Law!: at most three). Never throws. */
export function grantAllies(combat, combatant, entry, core) {
  if (entry?.kind === "useAbility") return grantAbilityAllies(combat, combatant, entry, core); // #3735: reads the troop's own abilities, so it is async
  try {
    return scan(combat, combatant, entry, core).chosen.map((r) => r.ally);
  } catch (err) {
    console.warn(`${MODULE_ID} | #1949: choosing the allies for ${entry?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/** #3735: said once on the card when a troop is commanded without sharing a language with its leader. */
const LANGUAGE_SKIPPED_NOTE = "the troop obeys its own leader: no language check";
const plural = (n, one, many) => (n === 1 ? one : many);

/**
 * #3735: the troops `entry` commands now, each with the ability its own planner ranks best: `{ chosen: [{ ally, best }], players: [names] }`. The troop is an AI-controlled
 * ally of exactly the entry's `allyName`, standing, whose reaction is unspent and that hears and understands. Its candidates are its own ready ability entries
 * (`core.allyAbilityEntries(combat, ally, actions)`, the builder its own turn uses); only the entry's named abilities, each pinned by its own text and (where the entry states one) at its action
 * count, are kept in table order, and `core.rankAbilities` (the planner's own vocabulary ranking) orders them. A troop with nothing that can run now declines.
 */
async function scanAbility(combat, combatant, entry, core) {
  const out = { chosen: [], players: [] };
  if (!entry || !combatant?.token || !combatant.actor) {
    traceOffer("leader-unusable", combatant, null, `entry=${!!entry} token=${!!combatant?.token} actor=${!!combatant?.actor}`); // #3735
    return out;
  }
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridFeet = combat.scene?.grid?.distance ?? 5;
  const seenNames = []; // #3735: every ally the leader has, for the name-mismatch trace
  let named = 0;
  for (const ally of core.combatantAllies(combat, combatant) ?? []) {
    if (!ally || ally.id === combatant.id || ally.isDefeated || !ally.token || !ally.actor) continue;
    seenNames.push(`${nameOf(ally)}/${ally.actor.name}`); // #3735
    if ((ally.actor.name ?? ally.name) !== entry.allyName) continue;
    named += 1; // #3735
    if (core.actorHasCondition(ally.actor, "dying") || core.actorHasCondition(ally.actor, "unconscious")) { traceOffer("troop-dying-or-unconscious", combatant, ally, "the troop is dying or unconscious"); continue; } // #3735
    if (core.getReactionUsed(combat, ally.id, combat.round)) { traceOffer("reaction-used", combatant, ally, `the troop's reaction is spent in round ${combat.round}`); continue; } // #3735
    const distance = nearestSquares(combatant, ally, gridSize, (tA, tB, gz) => core.pf2eDistanceFeet(tA, tB, gz, gridFeet)); // #4441
    // #3735 (owner ruling): a useAbility entry flagged noLanguageCheck skips only the UNDERSTANDING half for its own named troop; hearing is still required
    const understood = !entry.hears || heardBy(ally, combatant, entry, distance, core);
    const skipsLanguage = !understood && entry.noLanguageCheck === true && heardBy(ally, combatant, entry, distance, core, false);
    if (!understood && !skipsLanguage) {
      traceOffer("not-heard", combatant, ally, () => `distance=${distance} range=${entry.rangeFeet ?? Infinity} leaderSilenced=${core.actorIsSilenced(combatant.actor)} leaderLanguages=${JSON.stringify(Array.from(combatant.actor?.system?.details?.languages?.value ?? []))} troopLanguages=${JSON.stringify(Array.from(ally.actor?.system?.details?.languages?.value ?? []))} troopDeafened=${ally.actor?.conditions == null ? "unreadable" : core.actorHasCondition(ally.actor, "deafened")}`); // #3735
      continue;
    }
    const items = Array.from(ally.actor.items ?? []);
    const pinned = entry.abilities.map((a) => {
      const item = items.find((i) => i?.name === a.name);
      const ok = item && descriptionHash(item.system?.description?.value) === a.descriptionHash;
      if (!ok) traceOffer(`ability-not-pinned:${a.name}`, combatant, ally, () => item ? `expected hash=${a.descriptionHash} actual=${descriptionHash(item.system?.description?.value)}` : `the troop has no item named '${a.name}' (items: ${items.map((i) => i?.name).join(", ")})`); // #3735
      return ok ? { a, item } : null;
    }).filter(Boolean);
    if (!pinned.length) { traceOffer("no-ability-pinned", combatant, ally, "none of the named abilities is on the troop with the expected text"); continue; } // #3735
    // the troop's own candidates, built at the ability's stated action count (the entry's, else the item's own) and kept only when they cost exactly that
    const kept = [];
    for (const { a, item } of pinned) {
      const stated = a.actions ?? item.system?.actions?.value ?? 1;
      const ready = (await core.allyAbilityEntries(combat, ally, stated)) ?? [];
      const mine = ready.filter((e) => e?.itemId === item.id && e.cost === stated);
      if (!mine.length) traceOffer(`no-ready-entry:${a.name}`, combatant, ally, () => `stated cost=${stated} itemId=${item.id}; the troop's own builder offered ${ready.length}: ${ready.map((e) => `${e?.name}(item ${e?.itemId}, cost ${e?.cost})`).join(", ") || "(nothing)"}`); // #3735
      kept.push(...mine);
    }
    const best = kept.length ? (core.rankAbilities(kept) ?? [])[0] : null;
    if (!best) { traceOffer("no-best", combatant, ally, `kept=${kept.length} entries, rankAbilities returned none`); continue; } // #3735
    if (!ally.getFlag?.(MODULE_ID, "agentControlled")) {
      traceOffer("not-agent-controlled", combatant, ally, "the troop combatant lacks the agentControlled flag, so it is listed as player-controlled"); // #3735
      out.players.push(nameOf(ally)); // a player's character: the module cannot act for a player
      continue;
    }
    out.chosen.push({ ally, best, noLanguage: skipsLanguage });
  }
  if (!named) traceOffer("troop-name-mismatch", combatant, null, () => `expected='${entry.allyName}' actual (combatant/actor) among ${seenNames.length} allies: ${seenNames.join("; ") || "(none)"}`); // #3735
  out.chosen.sort((a, b) => byName(a.ally, b.ally));
  return out;
}

async function grantAbilityAllies(combat, combatant, entry, core) {
  try {
    return (await scanAbility(combat, combatant, entry, core)).chosen.map((r) => r.ally);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3735: choosing the troop for ${entry?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/** #3735: the one vocabulary entry of a useAbility command (async: the troop's own candidates are built on demand). */
async function abilityEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (entry.cost > actionsRemaining) { traceOffer("cost-over-actions", combatant, null, `cost=${entry.cost} actionsRemaining=${actionsRemaining}`); return []; } // #3735
    const { chosen } = await scanAbility(combat, combatant, entry, core);
    if (!chosen.length) { traceOffer("no-troop-can-act", combatant, null, `${item?.name}: no troop of '${entry.allyName}' can run one of its abilities now (see the lines above)`); return []; } // #3735
    return [{
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: ALLY_REACTION_GRANT_FAMILY, cost: entry.cost, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: null, affectedIds: chosen.map((r) => r.ally.id),
      summary: `${item.name}: ${chosen.map((r) => `${nameOf(r.ally)} uses ${r.best.name} as a reaction`).join(", ")}`,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #3735: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/** #3735: runs the chosen ability of each named troop through the troop's own executor, charged to its reaction (never its actions). */
async function executeAbility(combat, combatant, item, entry, candidate, core) {
  const noop = { performed: false };
  const { chosen, players } = await scanAbility(combat, combatant, entry, core);
  const named = Array.isArray(candidate?.affectedIds) && candidate.affectedIds.length ? new Set(candidate.affectedIds) : null;
  const acting = chosen.filter((r) => !named || named.has(r.ally.id));
  if (!acting.length) { traceOffer("execute-no-troop", combatant, null, () => `candidate.affectedIds=${JSON.stringify(candidate?.affectedIds ?? null)} chosen=${JSON.stringify(chosen.map((r) => r.ally.id))} players=${JSON.stringify(players)}`); return noop; } // #3735
  const lines = [];
  const notes = [];
  let tone = "neutral";
  let skippedLanguage = false;
  for (const { ally, best, noLanguage } of acting) {
    try {
      const result = await core.runAllyAbility(combat, ally, best);
      if (!result?.performed) {
        traceOffer("execute-not-performed", combatant, ally, () => `${best.name} (family ${best.family}) returned ${JSON.stringify(result ?? null)}; candidate fields: ${Object.keys(best).join(",")}`); // #3735
        if (result?.gmNote) notes.push(result.gmNote);
        continue;
      }
      await spend(combat, ally, item, core, notes);
      if (noLanguage) skippedLanguage = true;
      lines.push(`${nameOf(ally)} uses ${best.name} as a reaction${result.text ? `: ${result.text}` : ""}`);
      if (result.gmNote) notes.push(result.gmNote);
      if (result.tone) tone = result.tone;
    } catch (err) {
      notes.push(`${nameOf(ally)}: ${best.name} failed`);
      console.error(`${MODULE_ID} | #3735: ${best.name} for ${nameOf(ally)} failed:`, err?.message ?? err);
    }
  }
  const gm = notes.length ? { gmNote: `${item.name}: ${notes.join("; ")}.` } : {};
  if (!lines.length) return notes.length ? { performed: false, ...gm } : noop;
  const playerNote = players.length ? [`${players.join(", ")} ${plural(players.length, "is", "are")} player-controlled: not granted a reaction (they can take it by hand)`] : [];
  const languageNote = skippedLanguage ? [LANGUAGE_SKIPPED_NOTE] : [];
  return { performed: true, text: [...lines, ...languageNote, ...playerNote].join("; "), tone, ...gm };
}

/** The npcSelf vocabulary entries `item` offers `combatant` (one entry for the use, naming the allies), for computeNpcSelfEntries. */
export function allyReactionGrantEntries(combat, combatant, item, entry, actionsRemaining, core) {
  if (entry?.kind === "useAbility") return abilityEntries(combat, combatant, item, entry, actionsRemaining, core); // #3735: a Promise (the troop's candidates are built on demand)
  try {
    if (!entry || entry.cost > actionsRemaining) return [];
    const allies = grantAllies(combat, combatant, entry, core);
    if (!allies.length) return [];
    const names = allies.map(nameOf).join(", ");
    const n = allies.length;
    const what = entry.kind === "strike"
      ? `${plural(n, "Strikes", "Strike")} at once with a +${entry.statusBonus} status bonus (a reaction)`
      : `${plural(n, "Steps", "Step")} ${STEP_FEET} feet toward the nearest foe (a reaction)`;
    return [{
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: ALLY_REACTION_GRANT_FAMILY, cost: entry.cost, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null, targetId: null, affectedIds: allies.map((a) => a.id),
      summary: `${item.name}: ${names} ${what}`,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #1949: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/** Records `ally`'s spent reaction; a failed write is a GM note (the ally did act). */
async function spend(combat, ally, item, core, notes) {
  try {
    await core.markReactionUsed(combat, ally.id, combat.round);
  } catch (err) {
    notes.push(`${nameOf(ally)}: recording the spent reaction failed; mark it by hand`);
    console.error(`${MODULE_ID} | #1949: ${item.name} reaction record for ${nameOf(ally)} failed:`, err?.message ?? err);
  }
}

async function strikeFor(combat, ally, item, entry, core, lines, notes, gridSize, gridFeet, outcomes) {
  const strike = strikeFromHere(combat, ally, foesNearestFirst(combat, ally, core, gridSize, gridFeet), core, gridSize, gridFeet);
  if (!strike) {
    lines.push(`${nameOf(ally)} declines (no foe in reach)`);
    return;
  }
  const mod = core.statusModifier(core.actionItemSlug(item), item.name, entry.statusBonus);
  if (!mod) notes.push(`${nameOf(ally)}: the +${entry.statusBonus} status bonus not applied (no Modifier class); add it by hand`);
  let outcome = null;
  try {
    const result = await core.npcStrikeSeries(combat, ally, strike.foe, strike.action.slug, [0], mod ? { modifiers: [mod] } : null); // variant 0: it is not the ally's turn
    outcome = result?.[0] ?? null;
  } catch (err) {
    console.error(`${MODULE_ID} | #1949: ${item.name} Strike for ${nameOf(ally)} failed:`, err?.message ?? err);
  }
  if (outcome === null) {
    notes.push(`${nameOf(ally)}: the Strike failed`);
    return;
  }
  await spend(combat, ally, item, core, notes);
  outcomes.push(outcome);
  lines.push(`${nameOf(ally)} Strikes ${nameOf(strike.foe)}: ${OUTCOME_LABEL[outcome] ?? outcome}`);
}

async function stepFor(combat, ally, item, core, lines, notes, gridSize, gridFeet) { // true when the ally Stepped
  const foes = foesNearestFirst(combat, ally, core, gridSize, gridFeet);
  const foe = foes[0];
  if (!foe) {
    lines.push(`${nameOf(ally)} declines (no foe)`);
    return false;
  }
  if (foeInReach(combat, ally, foes, core, gridSize, gridFeet)) {
    lines.push(`${nameOf(ally)} declines (a foe is in reach)`);
    return false;
  }
  const { moved, status, error } = await stepToward(combat, ally, foe, core, { posture: "approach" });
  if (error) {
    notes.push(`${nameOf(ally)}: the Step failed`);
    console.error(`${MODULE_ID} | #1949: ${item.name} Step for ${nameOf(ally)} failed:`, error?.message ?? error);
    return false;
  }
  if (!moved) {
    lines.push(`${nameOf(ally)} declines (${status === "moved" || status === "disrupted" || status === null ? "no room to Step" : status})`);
    return false;
  }
  await spend(combat, ally, item, core, notes);
  lines.push(`${nameOf(ally)} Steps toward ${nameOf(foe)}`);
  return true;
}

/**
 * Runs the use: everything is re-read now and a use that no longer holds returns `{ performed: false }` with nothing recorded. Only the allies the
 * candidate names (the offer's own choice) can act, and each is re-checked as it comes up (its foe, its reaction); a failing ally is a GM note and the
 * rest go on. A decline records nothing; a use in which nobody acted is not performed (the action is not spent). Never throws.
 */
export async function executeAllyReactionGrant(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  try {
    const entry = grantEntryFor(item);
    if (!entry) { traceOffer("execute-entry-missing", combatant, null, `${item?.name}: the grant table has no row for it now`); return noop; } // #3735
    if (entry.kind === "useAbility") return await executeAbility(combat, combatant, item, entry, candidate, core); // #3735
    const { chosen, players } = scan(combat, combatant, entry, core);
    const named = Array.isArray(candidate?.affectedIds) && candidate.affectedIds.length ? new Set(candidate.affectedIds) : null;
    const acting = chosen.map((r) => r.ally).filter((a) => !named || named.has(a.id));
    if (!acting.length) return noop;
    const gridSize = combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    const lines = [];
    const notes = [];
    const outcomes = [];
    let steps = 0;
    for (const ally of acting) {
      try {
        if (entry.kind === "strike") await strikeFor(combat, ally, item, entry, core, lines, notes, gridSize, gridFeet, outcomes);
        else if (await stepFor(combat, ally, item, core, lines, notes, gridSize, gridFeet)) steps += 1;
      } catch (err) {
        notes.push(`${nameOf(ally)}: ${item.name} failed`);
        console.error(`${MODULE_ID} | #1949: ${item.name} for ${nameOf(ally)} failed:`, err?.message ?? err);
      }
    }
    const acted = entry.kind === "strike" ? outcomes.length : steps;
    const gm = notes.length ? { gmNote: `${item.name}: ${notes.join("; ")}.` } : {};
    if (!acted) return notes.length ? { performed: false, ...gm } : noop;
    const playerNote = players.length ? [`${players.join(", ")} ${plural(players.length, "is", "are")} player-controlled: not granted a reaction (they can take it by hand)`] : [];
    const tone = entry.kind === "strike" ? (outcomes.every((o) => HITS.has(o)) ? "success" : outcomes.some((o) => HITS.has(o)) ? "neutral" : "failure") : "neutral";
    return { performed: true, text: [...lines, ...playerNote].join("; "), tone, ...gm };
  } catch (err) {
    console.error(`${MODULE_ID} | #1949: ${item?.name} failed:`, err?.message ?? err);
    return noop;
  }
}
