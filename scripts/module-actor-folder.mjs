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
    folders: () => game.folders,
    createFolder: (data) => Folder.create(data),
    isGM: () => game.user?.isGM === true,
    warn: (...a) => console.warn(...a),
  });
  return singleton.ensureActorFolder();
}

/** `data` filed in the module folder; unchanged when no folder is available. */
export async function withActorFolder(data, ensure = ensureActorFolder) {
  const folder = await ensure();
  return folder ? { ...data, folder: folder.id } : data;
}
