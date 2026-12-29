// #1650: every world actor the module creates is filed in one flagged
// "Dungeon Crawl" Actors folder; the active GM sweeps unused actors left in
// it at world load. Pure functions take plain data and injected deps; Foundry
// globals are read only inside the call-time glue below.

const MODULE_ID = "pf2e-dungeon-crawl";
export const ACTOR_FOLDER_NAME = "Dungeon Crawl";

const asArray = (c) => (Array.isArray(c) ? c : c ? [...(c.contents ?? c)] : []);

function findActorFolder(folders) {
  const actorFolders = asArray(folders).filter((f) => f?.type === "Actor");
  return (
    actorFolders.find((f) => f.flags?.[MODULE_ID]?.actorFolder === true) ??
    actorFolders.find((f) => f.name === ACTOR_FOLDER_NAME) ??
    null
  );
}

export function createActorFolderManager({ folders, createFolder, isGM, warn = () => {} }) {
  let inflight = null;
  return {
    async ensureActorFolder() {
      const existing = findActorFolder(folders());
      if (existing) return existing;
      if (!isGM()) return null;
      if (inflight) return inflight;
      inflight = (async () => {
        try {
          return await createFolder({
            name: ACTOR_FOLDER_NAME,
            type: "Actor",
            flags: { [MODULE_ID]: { actorFolder: true } },
          });
        } catch (err) {
          warn(`${MODULE_ID} | could not create the "${ACTOR_FOLDER_NAME}" Actors folder`, err);
          return null;
        } finally {
          inflight = null;
        }
      })();
      return inflight;
    },
  };
}

let singleton = null;
export function ensureActorFolder() {
  singleton ??= createActorFolderManager({
    folders: () => (typeof game === "undefined" ? [] : game.folders),
    createFolder: (data) => Folder.create(data),
    isGM: () => game.user?.isGM === true,
    warn: (...a) => console.warn(...a),
  });
  // Never block spawning: any lookup failure means "create the actor unfiled".
  return singleton.ensureActorFolder().catch(() => null);
}

/** `data` filed in the module folder; unchanged when no folder is available. */
export async function withActorFolder(data, ensure = ensureActorFolder) {
  const folder = await ensure();
  return folder ? { ...data, folder: folder.id } : data;
}

/**
 * #4194: true only for an actor the module created: it sits in the module's actor `folder` and is not a `character`.
 * `actor.folder` is a Folder document live (`.id`); a bare folder id string is accepted too.
 */
export function isModuleOwnedActor(actor, folder) {
  if (!actor || !folder?.id || actor.type === "character") return false;
  const id = typeof actor.folder === "string" ? actor.folder : actor.folder?.id;
  return id != null && id === folder.id;
}

/** Call-time glue: finds the module folder in `game.folders` now. Never throws; false on any failure. */
export function isModuleCreatedActor(actor) {
  try {
    return isModuleOwnedActor(actor, findActorFolder(game.folders));
  } catch {
    return false;
  }
}

/** #4194: the ids in `ids` whose BASE world actor (`game.actors.get`) is module-created: an unlinked token's `actor.id` is the base actor's id. A missing actor is skipped. */
export function moduleCreatedActorIds(ids) {
  try {
    const folder = findActorFolder(game.folders);
    return [...ids].filter((id) => isModuleOwnedActor(game.actors?.get?.(id), folder));
  } catch {
    return [];
  }
}

const OWNER_LEVEL = 3;

/**
 * Keep-or-delete decision for an actor in the module folder. Kept when it is a
 * `character`, a party member, referenced by any scene token, or explicitly
 * owned (level >= 3) by a non-GM user. `ownership.default` is ignored: the
 * corpse loot actor is created with `default: 3` and must still be sweepable.
 */
export function shouldSweepActor(actor, { tokenActorIds, partyIds, gmUserIds }) {
  if (actor.type === "character") return false;
  if (partyIds.has(actor.id) || tokenActorIds.has(actor.id)) return false;
  for (const [userId, level] of Object.entries(actor.ownership ?? {})) {
    if (userId === "default" || gmUserIds.has(userId)) continue;
    if (Number(level) >= OWNER_LEVEL) return false;
  }
  return true;
}

export async function sweepModuleActors({
  folderActors, tokenActorIds, partyIds, gmUserIds, deleteActor, isActiveGM,
  log = () => {}, warn = () => {},
}) {
  if (!isActiveGM()) return 0;
  const ctx = { tokenActorIds: tokenActorIds(), partyIds: partyIds(), gmUserIds: gmUserIds() };
  let deleted = 0;
  for (const actor of folderActors()) {
    if (!shouldSweepActor(actor, ctx)) continue;
    try {
      await deleteActor(actor);
      deleted += 1;
    } catch (err) {
      warn(`${MODULE_ID} | could not delete orphaned actor ${actor.id}`, err);
    }
  }
  log(`${MODULE_ID} | swept ${deleted} orphaned actor(s) from the "${ACTOR_FOLDER_NAME}" folder`);
  return deleted;
}

/** `ready` hook glue: sweep the module folder on the active GM only. */
export async function registerModuleActorSweep() {
  try {
    return await sweepModuleActors({
      folderActors: () => {
        const folder = findActorFolder(game.folders);
        return folder ? asArray(game.actors).filter((a) => a.folder?.id === folder.id) : [];
      },
      tokenActorIds: () => new Set(asArray(game.scenes).flatMap((s) => asArray(s.tokens).map((t) => t.actorId))),
      partyIds: () => new Set(asArray(game.actors?.party?.members).map((m) => m.id)),
      gmUserIds: () => new Set(asArray(game.users).filter((u) => u.isGM).map((u) => u.id)),
      deleteActor: (actor) => actor.delete(),
      isActiveGM: () => game.users?.activeGM?.isSelf === true,
      log: (m) => console.log(m),
      warn: (...a) => console.warn(...a),
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | actor sweep failed`, err);
    return 0;
  }
}
