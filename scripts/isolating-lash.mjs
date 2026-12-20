/**
 * #2758: Isolating Lash's imperceptibility (Soul Skelm, Transformed Bremix). "On a failure, the target becomes Invisible, inaudible, and
 * otherwise imperceptible to its allies for 4 rounds, and it likewise can't see, hear, or otherwise perceive those allies." The Invisible
 * condition goes through the strike-save table; this file models the rest through the stealth detection matrix
 * (`combat.flags[MODULE_ID].detection`, `{ [sneakerId]: { [observerId]: state } }`, stealth-detection.mjs): the target and each ally are
 * `unnoticed` to each other in both directions for the window. The pairs are recorded in the combat flag `isolation`
 * `{ [targetId]: { allyIds, untilWorldTime, previous, matrixAbsent } }` so exactly those pairs can be undone, each to the state it had
 * before. A leaf: no combat-module imports. Every function never throws.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2758:`;
const UNNOTICED = "unnoticed";
const OBSERVED = "observed";
const pairKey = (a, b) => `${a}|${b}`;

const isGm = () => globalThis.game?.users?.activeGM?.isSelf === true;
const records = (combat) => {
  const raw = combat.getFlag?.(MODULE_ID, "isolation");
  return raw && typeof raw === "object" ? raw : {};
};

/** Writes the whole `isolation` map: a flag set merges objects, so a removed record needs the flag unset first. */
async function writeRecords(combat, map) {
  await combat.unsetFlag(MODULE_ID, "isolation");
  if (Object.keys(map).length) await combat.setFlag(MODULE_ID, "isolation", map);
}

/** The living combatants with a token on `target`'s side, other than itself (`sameSide` is the combat's own side test). */
export function alliesOf(combat, target, sameSide) {
  return (combat.combatants?.contents ?? [...(combat.combatants ?? [])]).filter((c) => c.id !== target.id && !c.isDefeated && c.token && sameSide(combat, target, c));
}

/**
 * Makes `target` and each of `allies` unnoticed to each other for `seconds` of world time. Returns `{ pairs }` (matrix entries written),
 * with `error` when a write failed (nothing is then recorded as isolated).
 */
export async function isolate(combat, target, allies, seconds, deps = {}) {
  try {
    const allyIds = [...new Set((allies ?? []).map((a) => a?.id).filter((id) => id && id !== target.id))];
    if (!allyIds.length) return { pairs: 0 };
    const worldTime = deps.worldTime ?? globalThis.game?.time?.worldTime ?? 0;
    const before = combat.getFlag(MODULE_ID, "detection");
    const matrix = structuredClone(before ?? {});
    const others = records(combat);
    const covering = (a, b) => Object.values(others).find((r) => r?.previous && pairKey(a, b) in r.previous);
    const previous = {};
    const write = (a, b) => {
      const held = covering(a, b);
      previous[pairKey(a, b)] = held ? held.previous[pairKey(a, b)] : matrix[a]?.[b] ?? null; // a shared pair keeps its ORIGINAL state
      (matrix[a] ??= {})[b] = UNNOTICED;
    };
    for (const id of allyIds) {
      write(target.id, id);
      write(id, target.id);
    }
    await combat.setFlag(MODULE_ID, "detection", matrix);
    const matrixAbsent = before == null || Object.values(others).some((r) => r?.matrixAbsent);
    await combat.setFlag(MODULE_ID, "isolation", { [target.id]: { allyIds, untilWorldTime: worldTime + seconds, previous, matrixAbsent } });
    return { pairs: allyIds.length * 2 };
  } catch (err) {
    console.error(`${TAG} isolating ${target?.id} failed:`, err?.message ?? err);
    return { pairs: 0, error: String(err?.message ?? err) };
  }
}

/** Ends one target's isolation: each pair it wrote returns to its previous state unless another live record still covers it. */
export async function releaseIsolation(combat, targetId) {
  try {
    const map = records(combat);
    const rec = map[targetId];
    if (!rec) return { released: false };
    delete map[targetId];
    const matrix = structuredClone(combat.getFlag(MODULE_ID, "detection") ?? {});
    const stillCovered = (key) => Object.values(map).some((r) => r?.previous && key in r.previous);
    for (const [key, was] of Object.entries(rec.previous ?? {})) {
      if (stillCovered(key)) continue;
      const [a, b] = key.split("|");
      if (matrix[a]) matrix[a][b] = was ?? OBSERVED;
    }
    const allObserved = Object.values(matrix).every((row) => Object.values(row ?? {}).every((s) => s === OBSERVED));
    if (rec.matrixAbsent && allObserved && !Object.keys(map).length) await combat.unsetFlag(MODULE_ID, "detection");
    else await combat.setFlag(MODULE_ID, "detection", matrix);
    await writeRecords(combat, map);
    return { released: true };
  } catch (err) {
    console.error(`${TAG} releasing the isolation of ${targetId} failed:`, err?.message ?? err);
    return { released: false, error: String(err?.message ?? err) };
  }
}

/** Releases every record past `worldTime` or whose target is defeated (or gone). Returns the released target ids. */
export async function sweepIsolations(combat, worldTime) {
  const done = [];
  try {
    for (const [targetId, rec] of Object.entries(records(combat))) {
      const target = combat.combatants?.get?.(targetId) ?? null;
      if (worldTime >= (rec?.untilWorldTime ?? 0) || !target || target.isDefeated) {
        if ((await releaseIsolation(combat, targetId)).released) done.push(targetId);
      }
    }
  } catch (err) {
    console.error(`${TAG} the isolation sweep failed:`, err?.message ?? err);
  }
  return done;
}

/** Registers the sweeps (active GM only): `updateWorldTime` for the window, `updateCombatant` for a defeat. module.mjs calls this through safeRegister. */
export function registerIsolationHooks(hooks = globalThis.Hooks, deps = {}) {
  const sweepAll = async () => {
    if (!(deps.isGm ?? isGm)()) return;
    const worldTime = deps.worldTime?.() ?? globalThis.game?.time?.worldTime ?? 0;
    for (const combat of deps.combats?.() ?? globalThis.game?.combats ?? []) await sweepIsolations(combat, worldTime);
  };
  hooks.on("updateWorldTime", () => sweepAll().catch((err) => console.error(`${TAG} the sweep hook failed:`, err?.message ?? err)));
  hooks.on("updateCombatant", (combatant, changes) => {
    if (changes && "defeated" in changes) sweepAll().catch((err) => console.error(`${TAG} the sweep hook failed:`, err?.message ?? err));
  });
}
