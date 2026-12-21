/**
 * #3495: a troop (several `flags.pf2e.troop` segment tokens) is ONE combatant: one initiative, one turn per round.
 * Pure helpers, no Foundry import, never throw. Live shapes: on a TOKEN `flags.pf2e.troop` is an object
 * `{ id, linked? }`; on a COMBATANT `flags.pf2e.troop` is the id string. The grouping key is pf2e's own
 * (`EncounterPF2e.createCombatants`): `${troop.id}_${troop.linked || sceneId}`.
 */

const asArray = (c) => (Array.isArray(c) ? c : c && typeof c[Symbol.iterator] === "function" ? Array.from(c) : []);

/** `find` on an Array, a Foundry Collection or a bare `{ find }` mock; falls back to iteration. */
function findIn(c, pred) {
  if (c && typeof c.find === "function") return c.find(pred) ?? null;
  return asArray(c).find(pred) ?? null;
}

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

/** `combatantForToken` from a bare token id: resolves the token on the combat's scene (so a non-anchor segment id reaches the troop's combatant), falling back to a plain `tokenId` match. */
export function combatantForTokenId(combat, tokenId) {
  try {
    if (!tokenId) return null;
    const tokens = combat?.scene?.tokens;
    const token = tokens?.get?.(tokenId) ?? asArray(tokens).find((t) => t?.id === tokenId) ?? { id: tokenId, parent: combat?.scene };
    return combatantForToken(combat, token);
  } catch {
    return null;
  }
}

/** The combatant for a token: by `tokenId`, else (troop token) by the combatant's troop flag string and scene. */
export function combatantForToken(combat, token) {
  try {
    if (!token || token.id == null) return null; // a token with no id matches nothing (undefined === undefined would match a combatant with no tokenId)
    const list = combat?.combatants;
    const own = findIn(list, (c) => c?.tokenId === token.id || c?.token?.id === token.id);
    if (own) return own;
    const id = troopIdOf(token);
    if (!id) return null;
    const sceneId = token.parent?.id ?? token.scene?.id ?? null;
    return (
      findIn(list, (c) => {
        const flag = c?.flags?.pf2e?.troop ?? c?.getFlag?.("pf2e", "troop");
        if (flag !== id) return false;
        const cs = c.sceneId ?? c.scene?.id ?? null;
        return !(cs && sceneId && cs !== sceneId);
      })
    );
  } catch {
    return null;
  }
}

/**
 * The creation data of one combatant. A troop's combatant is TOKEN-LESS like pf2e's own
 * (`EncounterPF2e.createCombatants`: `{ sceneId, hidden, flags: { pf2e: { troop: id } } }`): with no `tokenId`
 * Foundry's cascade has no token to delete the combatant with when one segment dies, and pf2e's getters
 * (`token` / `actor` = first troop token, `tokens` = every segment) resolve it. Anything else keeps `tokenId`.
 * `extra` (e.g. `initiative`) and `flags` (the module's own, merged with the troop flag) ride along.
 */
export function combatantCreationData(token, sceneId, { flags = {}, extra = {}, tokenId = token?.id } = {}) {
  const merged = mergeFlags(flags, troopFlagFor(token));
  const out = troopIdOf(token) ? { sceneId, ...(token?.hidden ? { hidden: true } : {}) } : { tokenId, sceneId };
  return { ...out, ...extra, ...(Object.keys(merged).length ? { flags: merged } : {}) };
}

/** A combatant's own (first) token id: pf2e's `token` getter resolves a token-less troop combatant, `tokenId` covers old anchored ones. */
export function combatantTokenId(combatant) {
  return combatant?.token?.id ?? combatant?.tokenId ?? null;
}

/** Every token id a combatant stands for: all troop segments (`tokens`) plus its own; deduped, never throws. */
export function combatantTokenIds(combatant) {
  try {
    const ids = [...asArray(combatant?.tokens).map((t) => t?.id), combatantTokenId(combatant)].filter(Boolean);
    return [...new Set(ids)];
  } catch {
    return [];
  }
}

