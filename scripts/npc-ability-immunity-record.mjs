/**
 * #1817: the post-save "temporarily immune for N" window recorded on the
 * target actor, so it outlives the combat and can be read with no combat.
 * Flag shape: { "<encoded source key>": { "<ability slug>": <worldTime expiry> } }. The source key is a document UUID
 * ("Scene.x.Token.y"), and `setFlag` expands dotted keys into nested objects, so the key is stored with its dots
 * replaced (`encodeSourceKey`); the first release stored the raw UUID, which Foundry saved nested, so reads and writes
 * also understand that nested shape and migrate it. Pure helpers over a plain flag object; imports nothing from scripts/.
 */

const MODULE_ID = "pf2e-dungeon-crawl";
const FLAG = "npcAbilityImmunity";

const isObj = (v) => v !== null && typeof v === "object" && !Array.isArray(v);

/** The source's token document UUID, else its actor UUID, else null. */
export function immunitySourceKey(sourceActor, sourceTokenDoc) {
  return sourceTokenDoc?.uuid || sourceActor?.uuid || null;
}

const NUM = (v) => typeof v === "number" && Number.isFinite(v);

/** The flag key for a source UUID: no dots, so `setFlag` stores it as one key. Foundry ids are alphanumeric, so the
 * encoding cannot collide with another UUID. */
export function encodeSourceKey(sourceKey) {
  return String(sourceKey).replace(/\./g, "_");
}

/** A map of slug to expiry when every value is a number (the shape of one source's entry), else null. */
const abilityMap = (node) => (isObj(node) && Object.values(node).every(NUM) ? node : null);

/** Every (encoded source key, ability map) in a stored record, whichever shape wrote it: an encoded top-level key, or
 * the first release's nested "Scene" / x / "Token" / y path that `setFlag` produced from a dotted UUID. Each carries
 * the top-level key it lives under (for removing the legacy tree). */
function sources(record) {
  const out = [];
  const walk = (node, path, top) => {
    const map = abilityMap(node);
    if (map) { if (Object.keys(map).length) out.push({ key: path.join("_"), top, abilities: map }); return; }
    if (!isObj(node)) return;
    for (const [k, v] of Object.entries(node)) walk(v, [...path, k], top);
  };
  if (isObj(record)) for (const [k, v] of Object.entries(record)) walk(v, [k], k);
  return out;
}

/** The recorded expiry for (source key, ability slug) on the target, or 0. */
export function readActorImmunity(targetActor, sourceKey, slug, moduleId = MODULE_ID) {
  try {
    const record = targetActor?.getFlag?.(moduleId, FLAG);
    if (!isObj(record) || !sourceKey) return 0;
    const wanted = encodeSourceKey(sourceKey);
    let best = 0;
    for (const s of sources(record)) {
      if (s.key === wanted && NUM(s.abilities[slug]) && s.abilities[slug] > best) best = s.abilities[slug];
    }
    return best;
  } catch {
    return 0;
  }
}

/** The object to hand to `setFlag` for the target's record: the entry set under the encoded key, every entry expiring
 * at or before `now` gone, and the first release's nested entries migrated. `setFlag` merges into what is stored, so
 * removals are `-=key` markers (a pruned slug inside its source, a whole stale top-level key). Pure; never mutates
 * `record`. */
export function withImmunityEntry(record, sourceKey, slug, expiry, now) {
  const update = {};
  const keep = new Map(); // encoded key -> { slug: expiry }
  for (const s of sources(record)) {
    for (const [name, exp] of Object.entries(s.abilities)) {
      if (exp > now) keep.set(s.key, { ...(keep.get(s.key) ?? {}), [name]: exp });
    }
  }
  const wanted = encodeSourceKey(sourceKey);
  keep.set(wanted, { ...(keep.get(wanted) ?? {}), [slug]: expiry });
  for (const [key, abilities] of keep) update[key] = { ...abilities };
  // What is stored and should no longer be: a first-release nested tree, a source with nothing left, a pruned slug.
  if (isObj(record)) {
    for (const [top, node] of Object.entries(record)) {
      const map = abilityMap(node);
      if (!map || !keep.has(top)) { update[`-=${top}`] = null; continue; }
      for (const name of Object.keys(map)) if (!(name in keep.get(top))) update[top][`-=${name}`] = null;
    }
  }
  return update;
}
