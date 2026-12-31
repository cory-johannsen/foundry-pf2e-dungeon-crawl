// #4403: the pure sound proposer. Turns a pack's folder and file names into slot proposals: a slot is proposed for a file when a keyword of the
// pack's table for that slot is in the file's folder path AND the module's own `shortlistFileMatches` (name patterns, the hit/miss rule) accepts the
// game path. Pure: no fs, no audio is opened. Proposals are only ever written to the gitignored local/sound-index/ by tools/propose-sound-tags.mjs.
import { shortlistFileMatches } from "../../scripts/sound-slots.mjs";

const fold = (text) => {
  let s = String(text);
  try {
    s = decodeURIComponent(s);
  } catch {
    /* keep the raw text when it is not valid percent-encoding */
  }
  return s.toLowerCase().replace(/[\s_./-]+/g, " ").trim();
};

/** The sorted slot keys proposed for one file `rel` (relative to the pack's module root) of pack `id`. */
export function proposeFile(id, rel, table, slotKeys) {
  const slash = rel.lastIndexOf("/");
  if (slash < 0) return [];
  const folder = ` ${fold(rel.slice(0, slash))} `;
  const out = [];
  for (const [slot, words] of Object.entries(table ?? {})) {
    if (!slotKeys.includes(slot) || !Array.isArray(words)) continue;
    const hit = words.some((w) => typeof w === "string" && fold(w) && folder.includes(` ${fold(w)} `));
    if (hit && shortlistFileMatches(slot, `modules/${id}/${rel}`)) out.push(slot);
  }
  return out.sort();
}

/** `folders` is the scan's `{ folder: [file names] }` ("." for the root). */
export function proposePack({ id, folders, table, slotKeys }) {
  const proposals = {};
  let files = 0;
  const used = new Set();
  const entries = [];
  for (const [folder, names] of Object.entries(folders ?? {})) for (const name of names) entries.push(folder === "." ? name : `${folder}/${name}`);
  for (const rel of entries.sort()) {
    files++;
    const slots = proposeFile(id, rel, table, slotKeys);
    if (slots.length) {
      proposals[rel] = slots;
      for (const s of slots) used.add(s);
    }
  }
  const proposed = Object.keys(proposals).length;
  const slotsWithNone = Object.keys(table ?? {}).filter((s) => slotKeys.includes(s) && !used.has(s)).sort();
  return { proposals, report: { files, proposed, untouched: files - proposed, slotsWithNone } };
}
