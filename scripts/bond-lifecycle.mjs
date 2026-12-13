/**
 * #2011: the guardians' bond lifecycle (Chakanaj; Tattoo Guardian; Thorn Guardian), on #1673's bond record (bond.mjs).
 *
 *  - Bond with Host / Bond with Ward (1 action, concentrate, move): "The chakanaj enters the space of the creature
 *    (thereafter called its host) ... occupies the same space as its host and moves with its host." The guardian's
 *    bond record becomes `{ hostTokenId, state: "bonded" }`, its token is hidden and put on the host's square.
 *  - Peel Away / Fly Free (1 action, Bonded): the guardian "removes itself from its host and enters an adjacent
 *    space": the record becomes `free` (the host stays as its ward, so Interpose still reads it), the token is put
 *    on a free adjacent square and unhidden.
 *  - While bonded the guardian's token follows its host (registerBondHooks), and a host that is deleted or defeated
 *    frees it.
 *
 * Hiding the token is the model of "occupies the same space": nothing can target the guardian, so attacks land on the
 * host. NOT MODELLED (filed): the constant Share Life effect (#2359), the higher AC or saving throw of guardian and
 * host and area effects applying to both (#2360), and the Chakanaj's Impersonating (no model in the module).
 *
 * The reviewed entries are data/npc-bond-abilities.json (pinned by `descriptionHash`; a changed text disables its
 * entry). The module's combat helpers come from the leaf modules (combat-leaves.mjs, combat-primitives.mjs,
 * placement.mjs); this file imports nothing from dungeon-combat.mjs.
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { readBond } from "./bond.mjs";
import { chebyshevSquares } from "./combat-leaves.mjs";
import { combatantAllies, actionItemSlug, FEAT_TURN_GATING_TRAITS } from "./combat-primitives.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
/** The actor flag a GM sets on a player character to make it a legal host/ward: the guardian's token id. */
export const GUARDIAN_WARD_FLAG = "guardianWard";
export const BOND_FAMILY = "bond";
export const RELEASE_FAMILY = "release";
const ABILITIES = Object.freeze(["bond", "release"]);
const KINDS = Object.freeze(["host", "ward"]);
const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

function entryProblems(e) {
  if (!isObj(e)) return ["entry must be an object"];
  const p = [];
  if (typeof e.name !== "string" || !e.name) p.push("name required");
  if (!/^[0-9a-f]{14}$/.test(String(e.descriptionHash))) p.push("descriptionHash must be 14 hex digits");
  if (!ABILITIES.includes(e.ability)) p.push(`ability must be one of ${ABILITIES.join("/")}`);
  if (!KINDS.includes(e.kind)) p.push(`kind must be one of ${KINDS.join("/")}`);
  if (e.cost !== 1) p.push("cost must be 1");
  if (typeof e.reviewer !== "string" || e.reviewer.length < 10) p.push("reviewer note required");
  return p;
}

/** Validates the shipped table: `{ entries, problems }`. A bad or duplicate entry is dropped with a problem; the rest
 * still load. Mirrors the JSON schema. */
export function validateBondTable(raw) {
  const entries = [];
  const problems = [];
  if (!isObj(raw) || !Array.isArray(raw.entries)) return { entries, problems: ["table must be an object with an entries array"] };
  const seen = new Set();
  raw.entries.forEach((e, i) => {
    const where = `entries[${i}]${isObj(e) && e.name ? ` (${e.name})` : ""}`;
    const bad = entryProblems(e);
    if (bad.length) return problems.push(...bad.map((m) => `${where}: ${m}`));
    const key = `${e.name}|${e.descriptionHash}`;
    if (seen.has(key)) return problems.push(`${where}: duplicate name and descriptionHash`);
    seen.add(key);
    entries.push(e);
  });
  return { entries, problems };
}

let TABLE_CACHE = null;

/** The validated shipped table. Never rejects: a failure logs and yields no entries (nothing is offered); failures are
 * not cached. */
export async function loadBondTable() {
  if (TABLE_CACHE) return TABLE_CACHE;
  try {
    const res = await fetch(`modules/${MODULE_ID}/data/npc-bond-abilities.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const { entries, problems } = validateBondTable(await res.json());
    for (const problem of problems) console.error(`${MODULE_ID} | #2011: skipping bond ability ${problem}`);
    TABLE_CACHE = entries;
    return entries;
  } catch (err) {
    console.error(`${MODULE_ID} | #2011: bond ability table unavailable:`, err?.message ?? err);
    return [];
  }
}

/** The loaded table, or [] before `loadBondTable` has resolved. */
export function getBondTable() {
  return TABLE_CACHE ?? [];
}

/** Test seam: replaces (or clears, with null) the cached table. */
export function setBondTable(entries) {
  TABLE_CACHE = entries;
}

/** The table entry for `item`: name and description hash match; null otherwise (including a drifted text). */
export function bondEntryFor(item, table) {
  if (!item || !Array.isArray(table) || !table.length) return null;
  const hash = descriptionHash(item.system?.description?.value);
  return table.find((e) => e.name === item.name && e.descriptionHash === hash) ?? null;
}

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id;

const baseEntry = (item, entry) => ({
  itemId: item.id, slug: actionItemSlug(item), name: item.name, family: entry.ability === "bond" ? BOND_FAMILY : RELEASE_FAMILY, cost: entry.cost,
  traits: (item.system?.traits?.value ?? []).filter((t) => FEAT_TURN_GATING_TRAITS.includes(t)),
  hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: null,
});

/** Whether `actor` is a guardian whose record says it is bonded (hidden on its host): such a creature is never a host. */
function isBondedGuardian(actor, scene) {
  return readBond(actor, scene)?.state === "bonded";
}

/** The default tests, over the module's own leaf helpers; `deps` overrides any of them. */
function resolveDeps(combat, deps = {}) {
  const gridSize = combat?.scene?.grid?.size ?? 100;
  return {
    adjacent: deps.adjacent ?? ((a, b) => chebyshevSquares(a, b, gridSize) <= 1),
    isAlly: deps.isAlly ?? ((c, guardian, other) => combatantAllies(c, guardian).some((x) => x.id === other.id)),
    pcMarked: deps.pcMarked ?? ((other, guardianTokenId) => other.actor?.getFlag?.(MODULE_ID, GUARDIAN_WARD_FLAG) === guardianTokenId),
  };
}

/** A combatant that can be this guardian's host or ward: alive, not itself, on the board, not another bonded guardian,
 * adjacent and willing. Willing is an ally of the guardian; a player character only when the GM marked it (the actor
 * flag `guardianWard` holding the guardian's token id), whatever its side. */
function isLegalHost(combat, guardian, other, deps) {
  if (!other?.actor || !other.token || other.id === guardian.id || other.isDefeated) return false;
  if (isBondedGuardian(other.actor, combat.scene)) return false;
  if (!deps.adjacent(guardian.token, other.token)) return false;
  if (other.actor.type === "character") return deps.pcMarked(other, guardian.token?.id) === true;
  return deps.isAlly(combat, guardian, other) === true;
}

/**
 * The vocabulary entries `item` (a matched table `entry`) offers `combatant` now. `bond`: one per adjacent willing
 * creature while the guardian has no bond record at all (a free guardian keeps its ward, so it does not bond again).
 * `release`: one while the record's state is `bonded`. `[]` otherwise.
 */
export function bondCandidates({ combat, combatant, item, entry, deps = {} }) {
  if (!entry || !combatant?.actor || !combatant.token) return [];
  const bond = readBond(combatant.actor, combat?.scene);
  const base = baseEntry(item, entry);
  if (entry.ability === "release") {
    if (bond?.state !== "bonded") return [];
    const host = Array.from(combat.combatants ?? []).find((c) => c.token?.id === bond.hostTokenId);
    return [{ ...base, targetId: null, affectedIds: host ? [host.id] : [], summary: `${item.name}: leave ${host ? nameOf(host) : "its host"} and appear on an adjacent free square` }];
  }
  if (bond) return [];
  const d = resolveDeps(combat, deps);
  const word = entry.kind === "ward" ? "ward" : "host";
  return Array.from(combat.combatants ?? [])
    .filter((other) => isLegalHost(combat, combatant, other, d))
    .map((other) => ({ ...base, targetId: other.id, affectedIds: [other.id], summary: `${item.name}: enter the space of ${nameOf(other)}, an adjacent willing creature, and move with it as its ${word}` }));
}
