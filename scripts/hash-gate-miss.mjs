/**
 * #4163: a reviewed table row is matched on an ability's name AND the hash of its text. A name that matches a row
 * whose hash does not is the one way such a gate disables an ability silently (a changed live text, a pack
 * update), so the miss is logged once per name and hash, naming the rows. Pure but for console.warn; never throws.
 */
const SEEN = new Set();

export function warnHashMiss(tag, item, hash, rows) {
  try {
    const near = (rows ?? []).filter((r) => r?.name === item?.name);
    if (!near.length) return;
    const id = `${tag}|${item.name}|${hash}`;
    if (SEEN.has(id)) return;
    SEEN.add(id);
    console.warn(
      `pf2e-dungeon-crawl | #4163: ${tag}: "${item.name}" has text hash ${hash}, which matches none of the reviewed rows with that name (${near.map((r) => `${r.key ?? "?"} ${r.descriptionHash}`).join(", ")}); the ability is not offered until the row is re-reviewed`,
    );
  } catch {
    // a warning never breaks the gate
  }
}

/** Test seam: forget what was already warned. */
export function _resetHashGateMisses() {
  SEEN.clear();
}
