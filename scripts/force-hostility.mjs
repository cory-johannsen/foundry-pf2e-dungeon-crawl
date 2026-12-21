/**
 * #1083: the central "who is hostile to whom" relation for encounters with
 * several opposing forces. Pure except recordAttack's flag write.
 * Combatants carry a forceId token flag; the combat carries a `forces` table
 * { [forceId]: { hostility: "players" | "all", hostileTo: [forceId] } }.
 * No table (every legacy / dungeon-room combat) = the old disposition rule.
 */
import { withRemovalMarkers } from "./flag-write.mjs"; // #2137
import { sideCombatant } from "./controlled-creature.mjs"; // #2965
const MODULE_ID = "pf2e-dungeon-crawl";
export const PARTY_FORCE = "party";
export const DEFAULT_FORCE = "default";

export function forceIdOf(combatant) {
  const token = combatant?.token;
  // Only a hostile token can belong to a non-party force: a stale forceId
  // flag on a Friend/neutral token must never make it hostile to the party.
  if (token?.disposition !== -1) return PARTY_FORCE;
  const flagged =
    token?.getFlag?.(MODULE_ID, "forceId") ?? token?.flags?.[MODULE_ID]?.forceId;
  return flagged || DEFAULT_FORCE;
}

/**
 * #1443: the token's forceId flag regardless of disposition (an allied force's
 * tokens are friendly, so forceIdOf reports them as party). Accepts a combatant
 * or a token document.
 */
export function rawForceIdOf(subject) {
  const token = subject?.token ?? subject;
  const flagged =
    token?.getFlag?.(MODULE_ID, "forceId") ?? token?.flags?.[MODULE_ID]?.forceId;
  return typeof flagged === "string" && flagged ? flagged : null;
}

export function readForces(combat) {
  const table = combat?.getFlag?.(MODULE_ID, "forces");
  return table && typeof table === "object" && !Array.isArray(table) ? table : null;
}

/**
 * #1444: is the peace between two non-party forces locked? Stored as
 * `peaceWith: [forceId]` on both entries; either side alone counts. Inert
 * (false) when either force is `all`, allied, party, missing, or the ids match.
 */
export function isPeaceLocked(forces, a, b) {
  if (!forces || typeof forces !== "object" || Array.isArray(forces)) return false;
  if (a === b || a === PARTY_FORCE || b === PARTY_FORCE) return false;
  if (!Object.hasOwn(forces, a) || !Object.hasOwn(forces, b)) return false;
  const ea = forces[a];
  const eb = forces[b];
  if (!ea || typeof ea !== "object" || !eb || typeof eb !== "object") return false;
  if (ea.hostility === "all" || eb.hostility === "all") return false;
  if (ea.allied === true || eb.allied === true) return false;
  const has = (e, id) => Array.isArray(e.peaceWith) && e.peaceWith.includes(id);
  return has(ea, b) || has(eb, a);
}

export function areHostileForces(forces, fa, fb) {
  if (fa === fb) return false;
  if (fa === PARTY_FORCE || fb === PARTY_FORCE) return true; // the other is a non-party force
  if (!forces) return false; // legacy: two non-party sides never fight each other
  if (isPeaceLocked(forces, fa, fb)) return false; // #1444
  const a = (Object.hasOwn(forces, fa) && forces[fa]) || { hostility: "players", hostileTo: [] };
  const b = (Object.hasOwn(forces, fb) && forces[fb]) || { hostility: "players", hostileTo: [] };
  return (
    a.hostility === "all" ||
    b.hostility === "all" ||
    (a.hostileTo ?? []).includes(fb) ||
    (b.hostileTo ?? []).includes(fa)
  );
}

/**
 * #1225: how a force responds when another non-party force attacks it.
 * "force" (default, #1083 behavior), "attackerOnly" (the victim's whole force
 * vs that one attacker) or "victimOnly" (only the creature hit vs the attacker).
 * Per-creature responses live in the separate `grudges` combat flag (pairs of
 * "token:<id>" / "force:<id>"), never in the `forces` table, so #1224's
 * hostility editor neither shows nor undoes them (known gap). Pairs naming dead
 * or removed tokens are inert; grudges involving `all`-mode forces add nothing.
 */
export const RETALIATIONS = ["force", "attackerOnly", "victimOnly"];

export function normalizeRetaliation(v) {
  return RETALIATIONS.includes(v) ? v : "force";
}

export function retaliationFor(forces, forceId) {
  if (!forces || !Object.hasOwn(forces, forceId)) return "force";
  return normalizeRetaliation(forces[forceId]?.retaliation);
}

export function readGrudges(combat) {
  const raw = combat?.getFlag?.(MODULE_ID, "grudges");
  if (!Array.isArray(raw)) return [];
  return raw.filter((p) => Array.isArray(p) && p.length === 2 && typeof p[0] === "string" && typeof p[1] === "string");
}

function sideMatches(side, tokenId, forceId) {
  if (typeof side !== "string") return false;
  if (side.startsWith("token:")) return tokenId != null && side.slice(6) === tokenId;
  if (side.startsWith("force:")) return side.slice(6) === forceId;
  return false;
}

/** Pure: do combatants a and b match some grudge pair (either order)? */
export function grudgeMatches(grudges, a, b) {
  if (!Array.isArray(grudges) || !grudges.length || !a || !b) return false;
  const fa = forceIdOf(a);
  const fb = forceIdOf(b);
  if (fa === PARTY_FORCE || fb === PARTY_FORCE || fa === fb) return false;
  const ta = a.token?.id ?? a.tokenId;
  const tb = b.token?.id ?? b.tokenId;
  return grudges.some((p) => {
    if (!Array.isArray(p) || p.length !== 2) return false;
    return (
      (sideMatches(p[0], ta, fa) && sideMatches(p[1], tb, fb)) ||
      (sideMatches(p[0], tb, fb) && sideMatches(p[1], ta, fa))
    );
  });
}

/** Pure: returns `grudges` itself when the pair is already present (either order). */
export function addGrudge(grudges, sideA, sideB) {
  const has = grudges.some((p) => (p[0] === sideA && p[1] === sideB) || (p[0] === sideB && p[1] === sideA));
  return has ? grudges : [...grudges, [sideA, sideB]];
}

/** #3289: the same rule as combat-primitives' `sameSideAs` (forces when the combat has them, token disposition otherwise, a
 * controlled creature counting on its controller's side, #2965), for a file that cannot import combat-primitives
 * (icy-protection.mjs, a leaf under npc-own-event.mjs). Keep the two in step. */
export function sameSide(combat, a, b) {
  [a, b] = [sideCombatant(combat, a), sideCombatant(combat, b)];
  if (readForces(combat)) return forceIdOf(a) === forceIdOf(b);
  return a.token?.disposition === b.token?.disposition;
}

export function areHostile(combat, a, b) {
  if (!a || !b || a.id === b.id) return false;
  [a, b] = [sideCombatant(combat, a), sideCombatant(combat, b)]; // #2965: a controlled creature is on its controller's side
  if (a.id === b.id) return false;
  const forces = readForces(combat);
  const fa = forceIdOf(a);
  const fb = forceIdOf(b);
  if (areHostileForces(forces, fa, fb)) return true;
  if (isPeaceLocked(forces, fa, fb)) return false; // #1444: stored grudges ignored while locked
  return grudgeMatches(readGrudges(combat), a, b);
}

export function withRetaliation(forces, attackerForce, victimForce) {
  if (!forces || attackerForce === victimForce) return forces;
  if (attackerForce === PARTY_FORCE || victimForce === PARTY_FORCE) return forces;
  if (!Object.hasOwn(forces, victimForce)) return forces;
  const next = structuredClone(forces);
  const add = (id, other) => {
    const list = next[id].hostileTo ?? (next[id].hostileTo = []);
    if (!list.includes(other)) list.push(other);
  };
  add(victimForce, attackerForce);
  if (Object.hasOwn(next, attackerForce) && next[attackerForce].hostility === "players") add(attackerForce, victimForce);
  return next;
}

export async function recordAttack(combat, attacker, victim) {
  try {
    const forces = readForces(combat);
    const attackerForce = forceIdOf(attacker);
    const victimForce = forceIdOf(victim);
    if (isPeaceLocked(forces, attackerForce, victimForce)) return; // #1444
    const mode = retaliationFor(forces, victimForce);
    if (mode !== "force") {
      // #1225: per-creature responses write mutual grudge pairs only, never
      // force-wide hostileTo edges. Party / same-force / unknown victim force
      // are no-ops as in force mode; an `all`-mode side is already hostile.
      if (!forces || attackerForce === victimForce) return;
      if (attackerForce === PARTY_FORCE || victimForce === PARTY_FORCE) return;
      if (!Object.hasOwn(forces, victimForce)) return;
      if (forces[victimForce]?.hostility === "all") return;
      if (Object.hasOwn(forces, attackerForce) && forces[attackerForce]?.hostility === "all") return;
      const attackerToken = attacker?.token?.id ?? attacker?.tokenId;
      const victimToken = victim?.token?.id ?? victim?.tokenId;
      if (!attackerToken) return;
      const victimSide = mode === "attackerOnly" ? `force:${victimForce}` : victimToken ? `token:${victimToken}` : null;
      if (!victimSide) return;
      const grudges = readGrudges(combat);
      const next = addGrudge(grudges, `token:${attackerToken}`, victimSide);
      if (next === grudges) return;
      await combat.setFlag(MODULE_ID, "grudges", next);
      return;
    }
    const next = withRetaliation(forces, attackerForce, victimForce);
    if (next === forces || JSON.stringify(next) === JSON.stringify(forces)) return;
    await combat.setFlag(MODULE_ID, "forces", next);
  } catch (err) {
    console.error(`${MODULE_ID} | #1083: recording retaliation failed:`, err?.message ?? err);
  }
}

// ---- #1444: persisting key removals -----------------------------------------
// `Document#setFlag` MERGES objects, so a key the pure editors `delete` from the
// table (peaceWith, allied, flipped, a flipped token id) survives the write. A
// removal must be sent as Foundry's `-=key` deletion marker, the same
// convention the module's other flag writers use (`flags.<id>.-=burrowed`).

/**
 * Pure: the value to hand to `setFlag(MODULE_ID, "forces", ...)` so that every
 * plain-object key present in `prev` and absent from `next` is deleted from the
 * stored flag. Arrays are replaced wholesale by a merge and need no marker.
 */
export function forcesWriteValue(prev, next) {
  return withRemovalMarkers(prev, next); // #2137: the logic moved to flag-write.mjs
}

// ---- #1224: GM edits to the force table mid-combat -------------------------

const HOSTILITY_MODES = ["players", "all"];
const isTable = (t) => !!t && typeof t === "object" && !Array.isArray(t);
const isEntry = (e) => !!e && typeof e === "object" && !Array.isArray(e);

/** Non-party force ids in the table (well-formed entries only). */
export function listNonPartyForces(forces) {
  if (!isTable(forces)) return [];
  return Object.keys(forces).filter((id) => id !== PARTY_FORCE && isEntry(forces[id]));
}

/** A pair cannot be edited while either force is hostile to everyone. */
export function isPairLocked(forces, a, b) {
  return forces?.[a]?.hostility === "all" || forces?.[b]?.hostility === "all";
}

/**
 * GM-only, and only when the combat has a table with at least one non-party
 * force. #1443: one is enough so the "allied with the party" control is
 * reachable for a single force; the pair editor still only has rows for
 * pairs, which need two forces.
 */
export function canEditForceHostility(combat, user) {
  return !!user?.isGM && listNonPartyForces(readForces(combat)).length >= 1;
}

/**
 * Pure: apply the GM's `{ modes, pairs }` edit to a force table. Never mutates
 * the input; preserves every other per-force field (e.g. `retaliation`).
 * Pair edits naming a force that is `all` (after the mode edits) are skipped
 * and reported as `locked`. #1444: `locks` is `[{ a, b, locked }]` (peace
 * locks via `peaceWith`); order is modes, lock removals, pair edits, lock
 * additions. Returns `{ forces, changes }`; a malformed table
 * is returned unchanged with no changes.
 */
export function applyHostilityEdit(forces, edit) {
  const { modes, pairs, locks } = edit ?? {};
  if (!isTable(forces)) return { forces, changes: [] };
  const next = structuredClone(forces);
  const changes = [];
  const live = (id) => id !== PARTY_FORCE && Object.hasOwn(next, id) && isEntry(next[id]);

  if (isTable(modes)) {
    for (const [id, mode] of Object.entries(modes)) {
      if (!live(id) || !HOSTILITY_MODES.includes(mode) || next[id].hostility === mode) continue;
      next[id].hostility = mode;
      changes.push({ kind: "mode", id, mode });
    }
  }

  const lockList = (Array.isArray(locks) ? locks : []).filter(
    (l) => typeof l?.locked === "boolean" && l.a !== l.b && live(l.a) && live(l.b),
  );
  const peers = (id) => (Array.isArray(next[id].peaceWith) ? next[id].peaceWith : (next[id].peaceWith = []));
  const stored = (a, b) => Array.isArray(next[a].peaceWith) && next[a].peaceWith.includes(b);
  for (const { a, b, locked } of lockList) {
    if (locked || !(stored(a, b) || stored(b, a))) continue;
    if (Array.isArray(next[a].peaceWith)) next[a].peaceWith = next[a].peaceWith.filter((x) => x !== b);
    if (Array.isArray(next[b].peaceWith)) next[b].peaceWith = next[b].peaceWith.filter((x) => x !== a);
    changes.push({ kind: "lock", a, b, locked: false });
  }

  const edges = (id) => (Array.isArray(next[id].hostileTo) ? next[id].hostileTo : (next[id].hostileTo = []));
  for (const p of Array.isArray(pairs) ? pairs : []) {
    const { a, b, hostile } = p ?? {};
    if (typeof hostile !== "boolean" || a === b || !live(a) || !live(b)) continue;
    if (isPairLocked(next, a, b)) {
      changes.push({ kind: "locked", a, b });
      continue;
    }
    if (hostile && isPeaceLocked(next, a, b)) {
      changes.push({ kind: "peaceLocked", a, b });
      continue;
    }
    const current = edges(a).includes(b) || edges(b).includes(a);
    if (current === hostile) continue;
    if (hostile) {
      if (!edges(a).includes(b)) edges(a).push(b);
      if (!edges(b).includes(a)) edges(b).push(a);
    } else {
      next[a].hostileTo = edges(a).filter((x) => x !== b);
      next[b].hostileTo = edges(b).filter((x) => x !== a);
    }
    changes.push({ kind: "pair", a, b, hostile });
  }

  for (const { a, b, locked } of lockList) {
    if (!locked || (stored(a, b) && stored(b, a))) continue;
    if (
      next[a].hostility === "all" || next[b].hostility === "all" ||
      next[a].allied === true || next[b].allied === true ||
      edges(a).includes(b) || edges(b).includes(a)
    ) {
      changes.push({ kind: "lockRefused", a, b });
      continue;
    }
    if (!peers(a).includes(b)) peers(a).push(b);
    if (!peers(b).includes(a)) peers(b).push(a);
    changes.push({ kind: "lock", a, b, locked: true });
  }

  for (const id of Object.keys(next)) {
    if (id === PARTY_FORCE || !isEntry(next[id])) continue;
    const ok = (x) => x !== id && x !== PARTY_FORCE && Object.hasOwn(next, x);
    if (Array.isArray(next[id].hostileTo)) next[id].hostileTo = [...new Set(next[id].hostileTo)].filter(ok);
    if (Array.isArray(next[id].peaceWith)) {
      const list = [...new Set(next[id].peaceWith)].filter(ok);
      if (list.length) next[id].peaceWith = list;
      else delete next[id].peaceWith;
    }
  }
  return { forces: next, changes };
}

// ---- #1443: "allied with the party" forces ----------------------------------
// An allied non-party force has `allied: true` and `flipped: { [tokenId]:
// originalDisposition }` on its table entry; its tokens are set friendly
// (disposition 1) so forceIdOf reports them as party. The forceId flag stays.

/** The entry exists, is non-party and is marked allied. */
export function isAlliedForce(forces, id) {
  return (
    isTable(forces) && id !== PARTY_FORCE && Object.hasOwn(forces, id) && isEntry(forces[id]) && forces[id].allied === true
  );
}

/** Is this combatant a member of an allied force (recorded flipped token, or flagged)? */
export function isAlliedForceCombatant(forces, combatant) {
  if (!isTable(forces)) return false;
  const tokenId = combatant?.token?.id ?? combatant?.tokenId;
  const raw = rawForceIdOf(combatant);
  if (raw && isAlliedForce(forces, raw)) return true;
  if (tokenId == null) return false;
  return Object.keys(forces).some(
    (id) =>
      isAlliedForce(forces, id) &&
      isEntry(forces[id].flipped) &&
      Object.hasOwn(forces[id].flipped, tokenId),
  );
}

/**
 * Pure: mark a non-party force allied (merging `flippedMap` over its recorded
 * `flipped`) or clear the state. Never mutates; party, unknown ids, a malformed
 * table and a repeat of the current state return `{ forces, changed: false }`.
 */
export function applyAlliedEdit(forces, id, allied, flippedMap) {
  if (!isTable(forces) || id === PARTY_FORCE || !Object.hasOwn(forces, id) || !isEntry(forces[id])) {
    return { forces, changed: false };
  }
  const entry = forces[id];
  if (allied) {
    const flipped = { ...(isEntry(entry.flipped) ? entry.flipped : {}), ...(isEntry(flippedMap) ? flippedMap : {}) };
    if (entry.allied === true && JSON.stringify(flipped) === JSON.stringify(entry.flipped ?? {})) {
      return { forces, changed: false };
    }
    return { forces: { ...structuredClone(forces), [id]: { ...structuredClone(entry), allied: true, flipped } }, changed: true };
  }
  if (!("allied" in entry) && !("flipped" in entry)) return { forces, changed: false };
  const next = structuredClone(forces);
  delete next[id].allied;
  delete next[id].flipped;
  return { forces: next, changed: true };
}

const DEFAULT_CHANGE_LABELS = {
  partyOnly: "Party only",
  everyone: "Everyone",
  nowHostile: "now hostile",
  nowPeace: "now at peace",
  skipped: "skipped (locked)",
  allied: "allied with the party",
  noLongerAllied: "no longer allied",
  peaceLocked: "peace locked",
  peaceUnlocked: "peace unlocked",
};

/** Pure: one-line GM record of `changes` (labels are localizable). */
export function describeHostilityChanges(changes, nameOf = (id) => id, labels = {}) {
  const L = { ...DEFAULT_CHANGE_LABELS, ...labels };
  const parts = [];
  const locked = [];
  for (const c of changes ?? []) {
    if (c.kind === "mode") parts.push(`${nameOf(c.id)} -> ${c.mode === "all" ? L.everyone : L.partyOnly}`);
    else if (c.kind === "pair") parts.push(`${nameOf(c.a)}-${nameOf(c.b)} ${c.hostile ? L.nowHostile : L.nowPeace}`);
    else if (c.kind === "allied") parts.push(`${nameOf(c.id)} ${c.allied ? L.allied : L.noLongerAllied}`);
    else if (c.kind === "lock") parts.push(`${nameOf(c.a)}-${nameOf(c.b)} ${c.locked ? L.peaceLocked : L.peaceUnlocked}`);
    else if (c.kind === "locked" || c.kind === "lockRefused" || c.kind === "peaceLocked") locked.push(`${nameOf(c.a)}-${nameOf(c.b)}`);
  }
  if (locked.length) parts.push(`${L.skipped}: ${locked.join(", ")}`);
  return parts.join("; ");
}
