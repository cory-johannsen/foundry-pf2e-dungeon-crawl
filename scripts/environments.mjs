// Environment vocabulary and pure helpers for environment-based encounters (#1272).
// Pure module: no imports, never throws on malformed input.

export const ENVIRONMENTS = [
  "forest", "swamp", "cave", "desert", "urban", "underwater",
  "mountain", "arctic", "plains", "underground-ruin", "planar",
];
export const ANY = "any";

// #1459: open-sky environments follow the world clock; the rest are enclosed.
export const OUTDOOR_ENVIRONMENTS = ["forest", "swamp", "desert", "urban", "mountain", "arctic", "plains"];
export const INDOOR_ENVIRONMENTS = ["cave", "underground-ruin", "underwater", "planar"];

/** True only for a non-empty environments list with at least one outdoor and no indoor entry. */
export function isOutdoorMap(map) {
  const envs = map?.environments;
  if (!Array.isArray(envs) || !envs.length) return false;
  if (envs.some((e) => INDOOR_ENVIRONMENTS.includes(e))) return false;
  return envs.some((e) => OUTDOOR_ENVIRONMENTS.includes(e));
}

export const ADJACENCY = {
  forest: ["swamp", "plains", "mountain"],
  swamp: ["forest", "underwater"],
  cave: ["mountain", "underground-ruin"],
  desert: ["plains", "mountain"],
  urban: ["plains", "underground-ruin"],
  underwater: ["swamp", "cave"],
  mountain: ["cave", "arctic", "forest"],
  arctic: ["mountain", "plains"],
  plains: ["forest", "urban", "desert"],
  "underground-ruin": ["cave", "urban"],
  planar: [],
};

export function normalizeEnvironment(v) {
  return typeof v === "string" && ENVIRONMENTS.includes(v) ? v : null;
}

export function buildEnvironmentLookup(artList, envMap) {
  const lookup = new Map();
  const creatures = envMap?.creatures;
  if (!Array.isArray(artList) || !creatures || typeof creatures !== "object") return lookup;
  for (const e of artList) {
    if (!e || typeof e !== "object") continue;
    const list = creatures[e.id];
    if (!Array.isArray(list)) continue;
    const valid = list.filter((x) => x === ANY || ENVIRONMENTS.includes(x));
    if (!valid.length) continue;
    lookup.set(`${e.pack}:${e.docId}`, valid);
  }
  return lookup;
}

export function environmentsFor(entry, lookup) {
  if (!entry || !(lookup instanceof Map)) return null;
  return lookup.get(`${entry.pack}:${entry.id}`) ?? null;
}

export function creatureFitsEnvironment(entry, environment, lookup) {
  const envs = environmentsFor(entry, lookup);
  if (!envs) return false;
  return envs.includes(ANY) || envs.includes(environment);
}

/** Normalize a string or list to a deduplicated list of valid environments; null if none (#1296). */
export function normalizeEnvironmentList(v) {
  const items = Array.isArray(v) ? v : [v];
  const out = [];
  for (const x of items) {
    const n = normalizeEnvironment(x);
    if (n && !out.includes(n)) out.push(n);
  }
  return out.length ? out : null;
}

/** #1393: the room terrain flag a placement supplies for `environment` (a
 * string or list): "mud" when swamp is among them (Rise Up reads it), else
 * null. Never throws. */
export function roomTerrainFor(environment) {
  const list = Array.isArray(environment) ? environment : [environment];
  return list.includes("swamp") ? "mud" : null;
}

export function widenEnvironments(environment) {
  const list = Array.isArray(environment) ? environment : [environment];
  const adj = list.flatMap((e) => (Object.hasOwn(ADJACENCY, e) ? ADJACENCY[e] : []));
  return [list, [...new Set([...list, ...adj])]];
}

function hashSeed(seed) {
  let h = 2166136261 >>> 0;
  const s = String(seed);
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h;
}

function mulberry32(a) {
  a = (a + 0x6d2b79f5) >>> 0;
  let t = a;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** Deterministic RNG factory: returns () => number in [0,1), seeded by any string/number (#1296). */
export function seededRng(seed) {
  let state = hashSeed(seed);
  return () => {
    const v = mulberry32(state);
    state = (state + 0x6d2b79f5) >>> 0;
    return v;
  };
}

export function pickRandomEnvironment(seed, lookup) {
  if (!(lookup instanceof Map)) return null;
  const weights = new Map(ENVIRONMENTS.map((e) => [e, 0]));
  for (const envs of lookup.values()) {
    for (const e of envs) if (weights.has(e)) weights.set(e, weights.get(e) + 1);
  }
  const live = [...weights].filter(([, w]) => w > 0);
  if (!live.length) return null;
  const total = live.reduce((s, [, w]) => s + w, 0);
  let r = mulberry32(hashSeed(seed)) * total;
  for (const [e, w] of live) {
    if (r < w) return e;
    r -= w;
  }
  return live[live.length - 1][0];
}

/** Resolve the Start-form choice to a final run environment (#1272).
 * "none"/empty/unknown -> null; "random" -> seeded weighted pick; an id -> itself. */
export function resolveRunEnvironment(choice, seed, lookup) {
  if (choice === "random") return pickRandomEnvironment(seed, lookup);
  return normalizeEnvironment(choice);
}
