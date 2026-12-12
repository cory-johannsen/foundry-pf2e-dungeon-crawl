// A flag store that writes like Foundry's `document.setFlag` (#1817): the value is expanded first (a key with dots
// becomes nested objects), then merged into what is stored (objects merge key by key, other values replace), and a
// `-=key: null` entry deletes `key`. Unit-test fakes that store the value untouched hide every dotted-key bug.

export function expandKeys(value) {
  if (Array.isArray(value)) return value.map(expandKeys);
  if (value === null || typeof value !== "object") return value;
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    const parts = k.startsWith("-=") ? [k] : k.split(".");
    let node = out;
    parts.slice(0, -1).forEach((p) => { node = node[p] = typeof node[p] === "object" && node[p] !== null ? node[p] : {}; });
    const last = parts.at(-1);
    const expanded = expandKeys(v);
    node[last] = typeof node[last] === "object" && node[last] !== null && typeof expanded === "object" && expanded !== null && !Array.isArray(expanded)
      ? mergeInto(node[last], expanded) : expanded;
  }
  return out;
}

export function mergeInto(target, source) {
  for (const [k, v] of Object.entries(source)) {
    if (k.startsWith("-=")) { delete target[k.slice(2)]; continue; }
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      const base = typeof target[k] === "object" && target[k] !== null && !Array.isArray(target[k]) ? target[k] : {};
      target[k] = mergeInto(base, v);
    } else target[k] = v;
  }
  return target;
}

/** `setFlag(scope, key, value)` over `flags` (a plain object keyed by flag key) the way Foundry stores it. */
export function foundrySetFlag(flags, key, value) {
  const expanded = expandKeys({ [key]: value })[key];
  const base = typeof flags[key] === "object" && flags[key] !== null && !Array.isArray(flags[key]) ? flags[key] : {};
  flags[key] = typeof expanded === "object" && expanded !== null && !Array.isArray(expanded) ? mergeInto(base, expanded) : expanded;
}
