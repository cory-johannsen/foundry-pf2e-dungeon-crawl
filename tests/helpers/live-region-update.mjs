/**
 * #2418: a fake `Document#update` that behaves like LIVE Foundry: dotted keys are expanded (`foundry.utils.expandObject`) and the result
 * is deep-MERGED into the existing data (`foundry.utils.mergeObject`, performDeletions): an object value merges into the stored object
 * (it does not replace it), and a key written `-=name` with the value `null` deletes `name`. Foundry's own source is not on this host,
 * so this follows its documented semantics; the live finding that `update({"flags.m.k": {two: 2}})` merged into `{test: 1}` confirms it.
 */
const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v) && !(v instanceof Set);

export function expandObject(changes) {
  const out = {};
  for (const [path, value] of Object.entries(changes)) {
    const keys = path.split('.');
    let node = out;
    keys.slice(0, -1).forEach((k) => { node = isPlain(node[k]) ? node[k] : (node[k] = {}); });
    const last = keys.at(-1);
    node[last] = isPlain(value) ? expandObject(Object.fromEntries(Object.entries(value))) : value;
  }
  return out;
}

export function mergeInto(target, source) {
  for (const [key, value] of Object.entries(source)) {
    if (key.startsWith('-=')) { if (value === null) delete target[key.slice(2)]; continue; }
    if (isPlain(value) && isPlain(target[key])) mergeInto(target[key], value);
    else target[key] = isPlain(value) ? mergeInto({}, value) : value;
  }
  return target;
}

/** Applies `changes` (dotted paths, as passed to `region.update`) to `root` the way a live Document update does. */
export const liveUpdate = (root, changes) => mergeInto(root, expandObject(changes));
