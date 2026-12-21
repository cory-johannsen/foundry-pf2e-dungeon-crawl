/**
 * #3495: a troop (several `flags.pf2e.troop` segment tokens) is ONE combatant: one initiative, one turn per round.
 * Pure helpers, no Foundry import, never throw. Live shapes: on a TOKEN `flags.pf2e.troop` is an object
 * `{ id, linked? }`; on a COMBATANT `flags.pf2e.troop` is the id string. The grouping key is pf2e's own
 * (`EncounterPF2e.createCombatants`): `${troop.id}_${troop.linked || sceneId}`.
 */

const asArray = (c) => (Array.isArray(c) ? c : c && typeof c[Symbol.iterator] === "function" ? Array.from(c) : []);

function troopOf(token) {
  try {
    const t = token?.flags?.pf2e?.troop ?? (token?.flags ? undefined : token?.getFlag?.("pf2e", "troop"));
    return t && typeof t === "object" && t.id ? t : null;
  } catch {
    return null;
  }
}

export function troopIdOf(token) {
  return troopOf(token)?.id ?? null;
}

/** pf2e's grouping key, or null for a non-troop token. */
export function troopKeyOf(token, sceneId) {
  const t = troopOf(token);
  if (!t) return null;
  return `${t.id}_${t.linked || sceneId || token?.parent?.id || token?.scene?.id}`;
}

/** Non-troop tokens pass through in order; of each troop key only the first token (input order) is kept. */
export function groupTroopTokens(tokens, sceneId) {
  const seen = new Set();
  const out = [];
  for (const t of asArray(tokens)) {
    const key = troopKeyOf(t, sceneId);
    if (key === null) { out.push(t); continue; }
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(t);
  }
  return out;
}

/** `{ pf2e: { troop: id } }` for a troop token, else `{}` (a combatant flags fragment). */
export function troopFlagFor(token) {
  const id = troopIdOf(token);
  return id ? { pf2e: { troop: id } } : {};
}

/** Deep merge of plain flag objects; later wins only on a clashing leaf, never replaces a sibling namespace. */
export function mergeFlags(...parts) {
  const out = {};
  for (const p of parts) {
    for (const [k, v] of Object.entries(p ?? {})) {
      out[k] = v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" ? mergeFlags(out[k], v) : v && typeof v === "object" && !Array.isArray(v) ? mergeFlags(v) : v;
    }
  }
  return out;
}

/** The combatant for a token: by `tokenId`, else (troop token) by the combatant's troop flag string and scene. */
export function combatantForToken(combat, token) {
  try {
    if (!token) return null;
    const list = asArray(combat?.combatants);
    const own = list.find((c) => c?.tokenId === token.id);
    if (own) return own;
    const id = troopIdOf(token);
    if (!id) return null;
    const sceneId = token.parent?.id ?? token.scene?.id ?? null;
    return (
      list.find((c) => {
        const flag = c?.flags?.pf2e?.troop ?? c?.getFlag?.("pf2e", "troop");
        if (flag !== id) return false;
        const cs = c.sceneId ?? c.scene?.id ?? null;
        return !(cs && sceneId && cs !== sceneId);
      }) ?? null
    );
  } catch {
    return null;
  }
}
