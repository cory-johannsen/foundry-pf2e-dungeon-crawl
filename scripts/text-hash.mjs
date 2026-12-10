/** #1105: the cyrb53 text hash shared by the reviewed tables (npc-prose-table.mjs, npc-spell-outcome.mjs); a leaf module so neither pulls in the other's import graph. */

/**
 * cyrb53: a small, fast, well-distributed 53-bit string hash (pure JS, so it
 * runs in Foundry's browser and in tests identically; no node:crypto).
 * Returns a 14-hex-digit string.
 */
export function hashText(text) {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, "0");
}
