/**
 * #3743: Otari Ilvashti's Infested Shadow (pf2e 8.7.2, abomination-vaults-bestiary book 1; 2 actions; traits divine, teleportation). Text: "Otari fades away,
 * momentarily emerges from the shadow of another creature within 30 feet, and makes a ghostly hand Strike against a single target within reach of this creature
 * (but not against the creature whose shadow he infests). On a successful Strike, the target is also Off-Guard until the start of Otari's next turn. Otari then
 * reappears at his starting point. The creature whose shadow Otari infests is exposed to filth fever."
 *
 * The reviewed table (data/npc-infested-shadow.json) pins the item to its text by `descriptionHash`; a changed text or name disables it. This file holds the
 * table's validator, loader and matcher, the pair choice, the one vocabulary entry and the executor. It never imports dungeon-combat.mjs (#2388): the core
 * hands it its collaborators in `core`.
 *
 * Pairs (the host and the target are different creatures, both foes: AI tuning, the text allows any creature but the exposure should land on an enemy): the host
 * is within `hostRangeFeet` of Otari; the target is within `reachFeet` of the host's square (the text's "within reach of this creature"; Ghostly Hand has no
 * reach trait); the hosts are ranked, one not already carrying filth fever first, then the nearest to Otari, then by id.
 *
 * The Strike: the pf2e Strike pipeline reads the attacker's TOKEN for cover, flanking and range, so it is made from a stand-in square: a free square beside the
 * host that is also within reach of the target (NAMED LIMIT: the host's own square is occupied, so the Strike is measured one square off the host's square).
 * The square is free, has no wall between it and the host or the target, is not barred terrain, lava or a hazardous Region, and overlaps no trap or hazard token
 * (a scripted move onto a pressure plate would fire its handler); with none, the pair is not offered. Otari is displaced there (`token.move({ action:
 * "displace" })`, a teleport that triggers no reaction), Strikes, and is ALWAYS displaced back to his exact starting pixel position (a failed return is a GM
 * whisper naming him and his starting square). The Off-Guard (a hit or critical hit) and the host's exposure (hit or miss) are applied after he is back.
 *
 * `core`: combatantOpponents(combat, combatant), pf2eDistanceFeet(a, b, gridSize, gridFeet), npcStrikeActions(actor, null, gridFeet), actionItemSlug(item),
 * featGatingTraits(item), placementDepsFor(combat, user) (`{ gridSize, isFree(cell, creature), wallBetween(a, b), isHazard, isLava, isBarred }`), sceneTokens(combat),
 * getAgentTurnState(combat, id), isHitOutcome(outcome), npcStrikeSeries(combat, combatant, target, slug, variants, extras), applyNpcAbilityDegree(combat, combatant,
 * item, target, degree), afflictionDeps(combat), applyExposure(ctx, effect), whisperGmContent(html), and optionally move(token, x, y) (tests).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { footprint, overlaps } from "./placement.mjs";
import { neighbourCells } from "./forced-move-single.mjs";
import { findAfflictions } from "./afflictions.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const INFESTED_SHADOW_FAMILY = "infestedShadow";
const COST = 2;
const HOST_RANGE_FEET = 30;
const REACH_FEET = 5;

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
const isStr = (v) => typeof v === "string" && v.length > 0;
const noExtra = (o, keys, where, problems) => {
  const extra = Object.keys(o).filter((k) => !keys.includes(k));
  if (extra.length) problems.push(`${where}: unknown field ${extra.join(", ")}`);
};
const list = (v) => (v == null ? [] : Array.isArray(v) ? v : typeof v[Symbol.iterator] === "function" ? [...v] : []);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const nameOf = (c) => c?.name ?? c?.actor?.name ?? "a creature";

function entryProblems(e) {
  const p = [];
  if (!isObj(e)) return ["entry must be an object"];
  noExtra(e, ["key", "name", "descriptionHash", "cost", "hostRangeFeet", "reachFeet", "strike", "affliction", "reviewer", "fixture"], "entry", p);
  if (!/^infested-shadow\|[a-z0-9-]+$/.test(String(e.key))) p.push("key must be infested-shadow|<slug>");
  if (!isStr(e.name)) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (e.cost !== COST) p.push("cost must be 2 (the text's two actions)");
  if (e.hostRangeFeet !== HOST_RANGE_FEET) p.push("hostRangeFeet must be 30 (the text's 'within 30 feet')");
  if (e.reachFeet !== REACH_FEET) p.push("reachFeet must be 5 (Ghostly Hand has no reach trait)");
  if (!isStr(e.strike)) p.push("strike required (the name of the melee Strike)");
  if (!isStr(e.affliction)) p.push("affliction required (the name of the exposed affliction)");
  if (!isStr(e.reviewer)) p.push("reviewer required");
  const f = e.fixture;
  if (!isObj(f) || f.name !== e.name || f.cost !== COST || f.descriptionHash !== e.descriptionHash) p.push("fixture must be { name, cost: 2, descriptionHash } with the entry's own name and hash");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem. Mirrors data/schema/npc-infested-shadow.schema.json. */
export function validateShadowTable(raw) {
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
export async function loadShadowTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-infested-shadow.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateShadowTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #3743: skipping Infested Shadow table ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #3743: Infested Shadow table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadShadowTable` has resolved. */
export function getShadowTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setShadowTable(entries) {
  TABLE_CACHE = entries;
}

/** The entry whose name and description hash both match `item`, or null. */
export function shadowEntryFor(item, table = getShadowTable()) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item?.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

const traced = new Set();
/** Test seam: forget what was already reported. */
export function resetShadowTrace() { traced.clear(); }
/** #3743: one console.info line per decline reason (until reload), so a live "could not be used" says why. Never throws. */
function trace(reason, detail, keyed = false) {
  try {
    const key = keyed ? `${reason}|${detail}` : reason; // a reading that changed (another board) is a new line
    if (traced.has(key)) return;
    traced.add(key);
    console.info(`${MODULE_ID} | #3743 trace ${reason}: ${detail}`);
  } catch { /* a trace never breaks the use */ }
}
const idsOf = (pairs) => pairs.map((p) => `${p.host?.id}>${p.target?.id}`).join(", ") || "none";

const cellOf = (token, gridSize) => ({ gx: Math.round((token?.x ?? 0) / gridSize), gy: Math.round((token?.y ?? 0) / gridSize) });
const standing = (c) => c?.token && c.actor && !c.isDefeated;
const hasFilthFever = (actor) => findAfflictions(actor).some((m) => String(m?.flags?.[MODULE_ID]?.affliction?.slug ?? "").startsWith("filth-fever"));

/**
 * The legal pairs for `combatant`, best first: `[{ host, target, cell }]` (`cell`: the stand-in square, the first legal one in row-major order from the
 * north-west so the choice is repeatable). Empty when the entry, the Strike or any square is missing. Never throws.
 */
export function infestedShadowPairs(combat, combatant, entry, core) {
  try {
    if (!entry || !standing(combatant)) { if (entry) trace("nopair", `${nameOf(combatant)} is not standing (no token, actor, or defeated)`, true); return []; }
    const deps = core.placementDepsFor(combat, combatant);
    const gridSize = deps?.gridSize ?? combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    if (!(gridSize > 0)) return [];
    const strikes = strikeActionsOf(combatant, entry, core, gridFeet);
    const [action] = strikes;
    if (!action) { trace("nopair", `${nameOf(combatant)} has no ${entry.strike} Strike (it has: ${list(core.npcStrikeActions(combatant.actor, null, gridFeet)).map((a) => a?.label ?? a?.slug).join(", ") || "none"})`, true); return []; }
    const own = footprint(combatant.token, gridSize);
    const foes = list(core.combatantOpponents(combat, combatant)).filter((f) => standing(f) && f.id !== combatant.id);
    const blockers = list(core.sceneTokens?.(combat)).filter((t) => t?.getFlag?.(MODULE_ID, "trapHazard") || t?.actor?.type === "hazard");
    const distance = (a, b) => core.pf2eDistanceFeet(a, b, gridSize, gridFeet);
    const stub = (cell) => ({ x: cell.gx * gridSize, y: cell.gy * gridSize, width: own.gw, height: own.gh });
    const safe = (cell) => {
      if (deps.isFree(cell, combatant) !== true) return false;
      if (deps.isHazard(cell, combatant) === true || deps.isLava(cell, combatant) === true || deps.isBarred?.(cell, combatant) === true) return false;
      const at = { gx: cell.gx, gy: cell.gy, gw: own.gw, gh: own.gh };
      return !blockers.some((t) => overlaps(at, footprint(t, gridSize))); // a triggered trap counts too: no scripted move onto a plate
    };
    // Why a square was rejected, in the order the search evaluates them (read only; used when no pair exists, to say why).
    const rejection = (c, hostCell, targetCell, target) => {
      if (deps.isFree(c, combatant) !== true) return "not free (occupied or outside the scene)";
      if (deps.isHazard(c, combatant) === true) return "hazard (region or untriggered trap)";
      if (deps.isLava(c, combatant) === true) return "lava";
      if (deps.isBarred?.(c, combatant) === true) return "barred terrain";
      const at = { gx: c.gx, gy: c.gy, gw: own.gw, gh: own.gh };
      const blocker = blockers.find((t) => overlaps(at, footprint(t, gridSize)));
      if (blocker) return `a trap or hazard token overlaps (${blocker.name ?? blocker.id})`;
      if (deps.wallBetween(hostCell, c) === true) return "wall between it and the host";
      if (deps.wallBetween(c, targetCell) === true) return "wall between it and the target";
      return `${distance(stub(c), target.token)} ft from the target (reach ${entry.reachFeet})`;
    };
    const hosts = foes
      .filter((h) => distance(combatant.token, h.token) <= entry.hostRangeFeet)
      .map((h) => ({ h, infected: hasFilthFever(h.actor), far: distance(combatant.token, h.token) }))
      .sort((a, b) => Number(a.infected) - Number(b.infected) || a.far - b.far || String(a.h.id).localeCompare(String(b.h.id)));
    const pairs = [];
    const why = [];
    if (!hosts.length) why.push(`no foe within ${entry.hostRangeFeet} ft; foes: ${foes.map((f) => `${f.id}=${distance(combatant.token, f.token)} ft`).join(", ") || "none"}`);
    for (const { h: host } of hosts) {
      const hostCell = cellOf(host.token, gridSize);
      const targets = foes
        .filter((t) => t.id !== host.id && distance(host.token, t.token) <= entry.reachFeet)
        .sort((a, b) => distance(combatant.token, a.token) - distance(combatant.token, b.token) || String(a.id).localeCompare(String(b.id)));
      if (!targets.length) why.push(`host ${host.id}: no other foe within ${entry.reachFeet} ft of it (others: ${foes.filter((f) => f.id !== host.id).map((f) => `${f.id}=${distance(host.token, f.token)} ft`).join(", ") || "none"})`);
      for (const target of targets) {
        const targetCell = cellOf(target.token, gridSize);
        const cell = neighbourCells(hostCell).find(
          (c) => safe(c) && deps.wallBetween(hostCell, c) !== true && deps.wallBetween(c, targetCell) !== true && distance(stub(c), target.token) <= entry.reachFeet,
        );
        if (cell) pairs.push({ host, target, cell });
        else why.push(`${host.id}>${target.id}: ${neighbourCells(hostCell).map((c) => `${c.gx},${c.gy}:${rejection(c, hostCell, targetCell, target)}`).join("; ")}`);
      }
    }
    if (!pairs.length) trace("nopair", `${nameOf(combatant)}: ${why.join(" | ") || "no pair"}`, true);
    return pairs;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3743: reading the Infested Shadow pairs failed:`, err?.message ?? err);
    return [];
  }
}

/** The Strike actions of `combatant` named `entry.strike` (the melee item's name or its slug). */
function strikeActionsOf(combatant, entry, core, gridFeet) {
  const wanted = String(entry.strike).toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return list(core.npcStrikeActions(combatant.actor, null, gridFeet)).filter((a) => String(a.label ?? "").toLowerCase() === String(entry.strike).toLowerCase() || a.slug === wanted);
}

/** The one npcSelf vocabulary entry `item` offers (the best pair), or []. */
export async function infestedShadowEntries(combat, combatant, item, entry, actionsRemaining, core) {
  try {
    if (!entry) return [];
    if (entry.cost > actionsRemaining) { trace("offer", `${item?.name} costs ${entry.cost} actions, ${actionsRemaining} left`, true); return []; }
    const [best] = infestedShadowPairs(combat, combatant, entry, core);
    if (!best) return [];
    return [{
      itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: INFESTED_SHADOW_FAMILY, cost: entry.cost, traits: core.featGatingTraits(item),
      hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
      targetId: best.target.id, hostId: best.host.id, affectedIds: [best.host.id, best.target.id],
      summary: `${item.name} (${entry.cost} actions): emerges from ${nameOf(best.host)}'s shadow, Strikes ${nameOf(best.target)}, and exposes ${nameOf(best.host)} to ${String(entry.affliction).toLowerCase()}`,
    }];
  } catch (err) {
    console.warn(`${MODULE_ID} | #3743: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/** The scripted placement: `token.move({ action: "displace" })` where v14 has it, else an update with `{ teleport: true }` (#141). */
async function place(core, token, x, y) {
  if (core.move) return core.move(token, x, y);
  if (typeof token.move === "function") return token.move({ x, y, action: "displace" });
  return token.update({ x, y }, { teleport: true });
}

const OFF_GUARD = Object.freeze({ none: false, conditions: [{ slug: "off-guard", durationSeconds: "actorNextTurnStart" }], penalties: [], effects: [], immuneSeconds: null });


/**
 * Runs the use: out to the stand-in square, one Ghostly Hand Strike at the target, ALWAYS back to the exact start, then the Off-Guard (a hit) and the host's
 * exposure (hit or miss). Re-reads the board: a pair that no longer holds is not performed and nothing moves. `{ performed, attacks, text, tone, gmNote }`.
 */
export async function executeInfestedShadow(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  try {
    const entry = shadowEntryFor(item);
    if (!entry) { trace("entry", `no table row matches ${item?.name} (name and description hash)`); return noop; }
    const pairs = infestedShadowPairs(combat, combatant, entry, core);
    // The model-facing projection (buildNpcSelfVocabulary) keeps `affectedIds` ([host, target]) but not `hostId`: take the host from what survives (#3743 live).
    const hostId = candidate?.hostId ?? candidate?.affectedIds?.[0];
    const pair = pairs.find((p) => p.host.id === hostId && p.target.id === candidate?.targetId);
    if (!pair) { trace("pair", `no live pair for candidate host ${hostId} target ${candidate?.targetId} (affected ${JSON.stringify(candidate?.affectedIds ?? null)}); live pairs: ${idsOf(pairs)}`); return noop; }
    const gridSize = core.placementDepsFor(combat, combatant).gridSize ?? combat.scene?.grid?.size ?? 100;
    const gridFeet = combat.scene?.grid?.distance ?? 5;
    const [action] = strikeActionsOf(combatant, entry, core, gridFeet);
    if (!action) { trace("strike", `${nameOf(combatant)} has no ${entry.strike} Strike`); return noop; }
    const { host, target, cell } = pair;
    const token = combatant.token;
    const start = { x: token.x, y: token.y };
    const startCell = cellOf(token, gridSize);
    const notes = [];
    try {
      await place(core, token, cell.gx * gridSize, cell.gy * gridSize);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3743: ${nameOf(combatant)} could not leave for ${nameOf(host)}'s shadow:`, err?.message ?? err);
      trace("displace", `the move out to ${cell.gx}, ${cell.gy} threw: ${err?.message ?? err}`);
      return noop;
    }
    let outcome = null;
    let struck = false;
    try {
      const { mapIncrement = 0 } = core.getAgentTurnState(combat, combatant.id) ?? {};
      [outcome = null] = await core.npcStrikeSeries(combat, combatant, target, action.slug, [mapIncrement], null);
      struck = true;
    } catch (err) {
      console.error(`${MODULE_ID} | #3743: ${item.name}'s Strike failed:`, err?.message ?? err);
      notes.push(`${item.name}: the Strike at ${nameOf(target)} failed (${err?.message ?? err}); resolve it by hand`);
    } finally {
      try {
        await place(core, token, start.x, start.y);
      } catch (err) {
        console.error(`${MODULE_ID} | #3743: returning ${nameOf(combatant)} to ${startCell.gx}, ${startCell.gy} failed:`, err?.message ?? err);
        const note = `${nameOf(combatant)} could not be moved back: put the token on its starting square (${startCell.gx}, ${startCell.gy})`;
        notes.push(note);
        await core.whisperGmContent?.(`<p>${esc(item.name)}: ${esc(note)}.</p>`)?.catch?.(() => {});
      }
    }
    const hit = struck && core.isHitOutcome(outcome);
    const parts = [`${nameOf(combatant)} emerges from ${nameOf(host)}'s shadow and Strikes ${nameOf(target)}${struck ? `: ${outcome ?? "no result"}` : ""}`];
    if (hit && !target.isDefeated) {
      try {
        const said = await core.applyNpcAbilityDegree(combat, combatant, item, target, OFF_GUARD);
        parts.push(`${nameOf(target)} is ${said || "Off-Guard"} until the start of ${nameOf(combatant)}'s next turn`);
      } catch (err) {
        console.error(`${MODULE_ID} | #3743: ${item.name}'s Off-Guard failed:`, err?.message ?? err);
        notes.push(`${nameOf(target)}: Off-Guard until the start of ${nameOf(combatant)}'s next turn could not be applied; apply it by hand`);
      }
    }
    try {
      const said = await core.applyExposure({ combatant, item, target: host, afflictions: await core.afflictionDeps(combat) }, { affliction: entry.affliction });
      parts.push(`${nameOf(host)}: ${said}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #3743: the ${entry.affliction} exposure of ${nameOf(host)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(host)}: expose to ${entry.affliction} by hand (${err?.message ?? err})`);
      await core.whisperGmContent?.(`<p>${esc(item.name)}: expose ${esc(nameOf(host))} to ${esc(entry.affliction)} by hand.</p>`)?.catch?.(() => {});
    }
    return { performed: true, attacks: struck ? 1 : 0, text: parts.join("; "), tone: hit ? "success" : "neutral", ...(notes.length ? { gmNote: `${item.name}: ${notes.join("; ")}.` } : {}) };
  } catch (err) {
    console.error(`${MODULE_ID} | #3743: ${item?.name} failed:`, err?.message ?? err);
    trace("error", String(err?.message ?? err));
    return noop;
  }
}
