// #2137: Foundry's setFlag and a flag `update` MERGE objects (mergeObject: nested objects merge recursively, arrays are
// replaced, a `-=key: null` entry deletes the key), so a key left out of the sent object stays stored. A write that means
// "this record, exactly" passes its previous and next values through `withRemovalMarkers`.
const isTable = (t) => !!t && typeof t === "object" && !Array.isArray(t);

/**
 * `next` with a `-=<key>: null` marker for every plain-object key present in `prev` and absent from `next`, recursing into
 * nested plain objects present on both sides. Arrays are replaced wholesale by a merge and need no marker. A `next` that is
 * not a plain object comes back unchanged. Pure; never mutates its arguments.
 */
export function withRemovalMarkers(prev, next) {
  if (!isTable(next)) return next;
  const out = {};
  for (const [k, v] of Object.entries(next)) {
    out[k] = isTable(v) && isTable(prev?.[k]) ? withRemovalMarkers(prev[k], v) : v;
  }
  if (isTable(prev)) {
    for (const k of Object.keys(prev)) {
      if (!Object.hasOwn(next, k) && !k.startsWith("-=")) out[`-=${k}`] = null;
    }
  }
  return out;
}
