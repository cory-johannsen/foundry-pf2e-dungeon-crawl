// scripts/combatant-transform.mjs
// #1063: swaps a combatant's actor in place (Ravenous Repast's husk ->
// ravener) while keeping its combatant id, initiative and token position, so
// agent turn state keyed by combatant id carries over. Imports nothing.

const MODULE_ID = "pf2e-dungeon-crawl";

/** The ravener actor by exact name: a world copy first, then the first
 * `pf2e.*` Actor compendium index entry. `{ actor }`, `{ packId, id }` or null. */
async function defaultFindActor(name) {
  const world = globalThis.game?.actors?.find?.((a) => a.name === name);
  if (world) return { actor: world };
  for (const pack of globalThis.game?.packs ?? []) {
    if (pack.documentName !== "Actor" || !String(pack.collection ?? "").startsWith("pf2e.")) continue;
    const entry = (pack.index?.find?.((e) => e.name === name)) ?? null;
    if (entry) return { packId: pack.collection, id: entry._id };
  }
  return null;
}

async function defaultImportActor(packId, id) {
  const pack = globalThis.game?.packs?.get?.(packId);
  return globalThis.game?.actors?.importFromCompendium?.(pack, id);
}

function warnGm(message) {
  try {
    if (globalThis.game?.user?.isGM || globalThis.game?.users?.activeGM?.isSelf) globalThis.ui?.notifications?.warn?.(message);
  } catch {
    // best effort
  }
}

/**
 * `{ transformed: true, actor }` after pointing `combatant`'s token and the
 * combatant itself at the world actor named `actorName` (imported from the
 * pf2e compendia when absent), or `{ transformed: false, reason }` with
 * nothing changed (the GM is warned). The token is updated first and rolled
 * back if the combatant update then fails. A module-tagged note effect
 * (removed at combat end) is added to the new actor on a best-effort basis.
 */
export async function transformCombatant(combat, combatant, actorName, { note = "" } = {}, deps = {}) {
  const findActor = deps.findActor ?? defaultFindActor;
  const importActor = deps.importActor ?? defaultImportActor;
  const fail = (reason) => {
    warnGm(`Transformation into ${actorName} skipped: ${reason}`);
    return { transformed: false, reason };
  };
  const token = combatant?.token;
  if (!token || typeof token.update !== "function" || typeof combatant.update !== "function") return fail("the combatant has no token to change");
  let actor;
  try {
    const found = await findActor(actorName);
    actor = found?.actor ?? (found?.packId ? await importActor(found.packId, found.id) : null);
  } catch (err) {
    return fail(`looking up ${actorName} failed (${err?.message})`);
  }
  if (!actor?.id) return fail(`no ${actorName} actor found in the world or the pf2e compendia`);

  const previous = { token: token.actorId, combatant: combatant.actorId };
  try {
    await token.update({ actorId: actor.id });
  } catch (err) {
    return fail(`updating the token failed (${err?.message})`);
  }
  try {
    await combatant.update({ actorId: actor.id });
  } catch (err) {
    try {
      await token.update({ actorId: previous.token });
    } catch (rollbackErr) {
      console.error(`${MODULE_ID} | #1063: rolling the token back failed:`, rollbackErr?.message);
    }
    return fail(`updating the combatant failed (${err?.message})`);
  }

  if (note) {
    const target = token.actor ?? combatant.actor ?? actor;
    try {
      await target.createEmbeddedDocuments("Item", [{
        type: "effect",
        name: `Transformed: ${actorName}`,
        img: "systems/pf2e/icons/default-icons/effect.svg",
        system: {
          description: { value: `<p>${note}</p>` },
          duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
          tokenIcon: { show: false },
          rules: [],
        },
        flags: { [MODULE_ID]: { agentSelfEffect: true } },
      }]);
    } catch (err) {
      console.warn(`${MODULE_ID} | #1063: adding the transformation note failed:`, err?.message);
    }
  }
  return { transformed: true, actor };
}
