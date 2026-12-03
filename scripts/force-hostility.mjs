/**
 * #1083: the central "who is hostile to whom" relation for encounters with
 * several opposing forces. Pure except recordAttack's flag write.
 * Combatants carry a forceId token flag; the combat carries a `forces` table
 * { [forceId]: { hostility: "players" | "all", hostileTo: [forceId] } }.
 * No table (every legacy / dungeon-room combat) = the old disposition rule.
 */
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

export function readForces(combat) {
  const table = combat?.getFlag?.(MODULE_ID, "forces");
  return table && typeof table === "object" && !Array.isArray(table) ? table : null;
}

export function areHostileForces(forces, fa, fb) {
  if (fa === fb) return false;
  if (fa === PARTY_FORCE || fb === PARTY_FORCE) return true; // the other is a non-party force
  if (!forces) return false; // legacy: two non-party sides never fight each other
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

export function areHostile(combat, a, b) {
  if (!a || !b || a.id === b.id) return false;
  if (areHostileForces(readForces(combat), forceIdOf(a), forceIdOf(b))) return true;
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
