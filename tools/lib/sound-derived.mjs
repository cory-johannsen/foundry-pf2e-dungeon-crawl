// #2774: the marks the sound index derives for a file from what the module already configures, never from the owner's tags.
// Pure. The tables are the module's own (scripts/sound-slots.mjs: SLOT_DEFAULTS, SHORTLIST, shortlistFileMatches); nothing is copied.
// Licence: no pack file name appears here; the marks are computed from the names found on disk and live only in local/sound-index/.
import { MAX_CANDIDATES_PER_FOLDER, MAX_BROWSE_DEPTH } from "../../scripts/sound-slots.mjs";
// #3920: derivedMarks and REAL_TABLES live in scripts/sound-marks.mjs (the Sound Preview library uses them live); the tool re-exports them.
import { derivedMarks, REAL_TABLES } from "../../scripts/sound-marks.mjs";
export { derivedMarks, REAL_TABLES };

const cmp = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The preview picker's own folder rule over the files found on disk (scripts/ui/sound-preview-app.mjs `collectFiles`): the files directly
 * in a shortlisted folder, or while it holds none, those of its sub-folders down to MAX_BROWSE_DEPTH, at most MAX_CANDIDATES_PER_FOLDER.
 * `packs` is `{ id: { folder: [file names] } }` (the scan). Returns `offered(folder, gamePath)`. Names are sorted (the preview lists
 * them in the browser's order, so past the cap the exact files can differ).
 */
export function makeOffered(packs) {
  const files = new Map(); // game dir -> sorted game paths directly in it
  const children = new Map(); // game dir -> Set(child game dirs)
  const link = (dir) => {
    for (let at = dir; at.includes("/"); ) {
      const parent = at.slice(0, at.lastIndexOf("/"));
      if (!parent.startsWith("modules/") || parent === "modules") break;
      (children.get(parent) ?? children.set(parent, new Set()).get(parent)).add(at);
      at = parent;
    }
  };
  for (const [id, folders] of Object.entries(packs ?? {})) {
    for (const [folder, names] of Object.entries(folders)) {
      const dir = folder === "." ? `modules/${id}` : `modules/${id}/${folder}`;
      files.set(dir, [...names].sort(cmp).map((n) => `${dir}/${n}`));
      link(dir);
    }
  }
  const collect = (dir, depth) => {
    const own = files.get(dir) ?? [];
    if (own.length || depth >= MAX_BROWSE_DEPTH) return own.slice(0, MAX_CANDIDATES_PER_FOLDER);
    const out = [];
    for (const child of [...(children.get(dir) ?? [])].sort(cmp)) {
      if (out.length >= MAX_CANDIDATES_PER_FOLDER) break;
      out.push(...collect(child, depth + 1));
    }
    return out.slice(0, MAX_CANDIDATES_PER_FOLDER);
  };
  const cache = new Map();
  return (folder, gamePath) => {
    if (!cache.has(folder)) cache.set(folder, new Set(collect(folder, 0)));
    return cache.get(folder).has(gamePath);
  };
}
