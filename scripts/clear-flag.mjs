/**
 * #3517: clears a module flag on an ACTOR, including an unlinked token's synthetic actor.
 *
 * Live (ops-verifier, v0.134.467): `actor.unsetFlag` on the synthetic actor of an unlinked token does not remove a flag there: the token delta
 * keeps `flags.pf2e-dungeon-crawl.willing === true` (and a flag the base actor also carries falls back through the delta, #2354's
 * `stolenItems`), while `actor.update({ "flags.pf2e-dungeon-crawl.willing": false })` works. `unsetFlag` sends Foundry 14's `ForcedDeletion`
 * operator, which the delta does not apply. So: do the normal `unsetFlag`, and when the actor is a synthetic one (`isToken`) and the flag still
 * reads back, write `empty` (the flag's falsy form: `false` for a switch, `[]` for a list, `null` for a record) instead. A linked or world actor
 * (`isToken` false) takes the plain `unsetFlag` and nothing else, exactly as before.
 *
 * Foundry-free, imports nothing. Never throws on a missing method: a document without `unsetFlag` resolves undefined. A failing write throws,
 * as `unsetFlag` did.
 */
export async function clearFlag(doc, scope, key, empty = null) {
  if (typeof doc?.unsetFlag !== "function") return undefined;
  const result = await doc.unsetFlag(scope, key);
  if (doc.isToken !== true || typeof doc.getFlag !== "function" || typeof doc.setFlag !== "function") return result;
  let left;
  try { left = doc.getFlag(scope, key); } catch { return result; }
  if (left === undefined || left === null || left === empty) return result;
  if (Array.isArray(empty) && Array.isArray(left) && !left.length) return result;
  return await doc.setFlag(scope, key, empty);
}
