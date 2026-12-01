// Encounter battle-map catalogue, seeded map/Environment choice and per-force
// Environment plan (#1296). Pure module: no Foundry globals, never throws on
// malformed input.
import { ENVIRONMENTS, normalizeEnvironmentList, seededRng } from "./environments.mjs";

/** Parse raw catalogue JSON into MapEntry[]; drops malformed entries and unknown Environments. */
export function parseCatalogue(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const { id, file } = e;
    if (typeof id !== "string" || !id || typeof file !== "string" || !file) continue;
    const environments = normalizeEnvironmentList(e.environments);
    if (!environments) continue;
    out.push({
      id,
      label: typeof e.label === "string" && e.label ? e.label : id,
      file,
      environments,
      axis: e.axis === "horizontal" || e.axis === "vertical" ? e.axis : null,
    });
  }
  return out;
}

export function mapsForEnvironment(catalogue, env) {
  return (Array.isArray(catalogue) ? catalogue : []).filter((m) => m.environments.includes(env));
}

/** Environments that have at least one map, in ENVIRONMENTS order. */
export function environmentsWithMaps(catalogue) {
  return ENVIRONMENTS.filter((e) => mapsForEnvironment(catalogue, e).length > 0);
}

function pick(list, rng) {
  return list[Math.min(list.length - 1, Math.floor(rng() * list.length))];
}

/** Choose a scene map and its Environment; null when nothing qualifies. Deterministic per seed. */
export function chooseSceneMap({ catalogue, environments, mapId, seed } = {}) {
  const cat = Array.isArray(catalogue) ? catalogue : [];
  const envs = normalizeEnvironmentList(environments) ?? [];
  const rng = seededRng(seed ?? "");
  if (mapId) {
    const map = cat.find((m) => m.id === mapId);
    if (!map) return null;
    const shared = map.environments.filter((e) => envs.includes(e));
    return { map, environment: pick(shared.length ? shared : map.environments, rng) };
  }
  const withMaps = envs.filter((e) => mapsForEnvironment(cat, e).length > 0);
  if (!withMaps.length) return null;
  const environment = pick(withMaps, rng);
  return { map: pick(mapsForEnvironment(cat, environment), rng), environment };
}

/** Per-force Environment filter lists; null means no filter.
 * The first force without an override gets [sceneEnvironment]; the rest get the ticked list. */
export function planForceEnvironments({ tickedEnvironments, sceneEnvironment, forceOverrides } = {}) {
  const ticked = normalizeEnvironmentList(tickedEnvironments);
  const overrides = Array.isArray(forceOverrides) ? forceOverrides : [];
  let sceneAssigned = !sceneEnvironment;
  return overrides.map((o) => {
    const own = normalizeEnvironmentList(o);
    if (own) return own;
    if (!sceneAssigned) {
      sceneAssigned = true;
      return [sceneEnvironment];
    }
    return ticked ? [...ticked] : null;
  });
}
