// #4403: lifted from tests/sound-override-files.test.mjs so the exporter's tests can run the same static rules on a generated file.
import { ALLOWED_PREFIXES, SLOT_DEFAULTS, MAX_POOL_SIZE, isHitSlot, isMissSlot } from "../../scripts/sound-slots.mjs";
import { validateSoundMap } from "../../scripts/sound-pack-maps.mjs";

export const SAFE_ID = /^[A-Za-z0-9._-]+$/;
const decoded = (p) => {
  try {
    return decodeURIComponent(p);
  } catch {
    return p;
  }
};
const hasExtension = (p) => /\.[A-Za-z0-9]{1,5}$/.test(p.split("/").pop() ?? "");

/** The file names in `data/sound-overrides/` that are project files (everything `*.json` but the index). */
export const overrideNames = (names) => names.filter((n) => n.endsWith(".json") && n !== "index.json");

/** Problems (strings) of one project file, `name` = its file name (`<module id>.json`). Empty = passes. */
export function checkOverrideFile(name, raw) {
  const problems = [];
  const id = name.replace(/\.json$/, "");
  if (!name.endsWith(".json") || !SAFE_ID.test(id) || id === "." || id === "..") return [`${name}: the file name is not <safe module id>.json`];
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return [`${name}: not an object`];
  for (const key of Object.keys(raw)) if (!["version", "slots", "unmapped"].includes(key)) problems.push(`${name}: unknown top-level key "${key}"`);
  if (raw.version !== 1) problems.push(`${name}: version must be 1`);
  if (!raw.slots || typeof raw.slots !== "object" || Array.isArray(raw.slots)) return [...problems, `${name}: slots must be an object`];
  const hitFiles = new Map();
  const missFiles = new Map();
  for (const [slot, list] of Object.entries(raw.slots)) {
    if (!(slot in SLOT_DEFAULTS)) problems.push(`${name}: "${slot}" is not a slot key`);
    if (!Array.isArray(list) || !list.length) {
      problems.push(`${name}: slot "${slot}" must be a non-empty list`);
      continue;
    }
    if (list.length > MAX_POOL_SIZE) problems.push(`${name}: slot "${slot}" lists ${list.length} entries, more than ${MAX_POOL_SIZE}`);
    for (const entry of list) {
      if (typeof entry !== "string" || !entry) {
        problems.push(`${name}: slot "${slot}" has a non-string entry`);
        continue;
      }
      if (entry.startsWith("modules/") || entry.startsWith("/")) problems.push(`${name}: slot "${slot}" entry "${entry}" must be relative to modules/${id}/`);
      if (entry.includes("..") || entry.includes("\\") || entry.includes("//") || entry.includes(":")) problems.push(`${name}: slot "${slot}" entry "${entry}" is not a safe relative path`);
      if (hasExtension(entry)) {
        const bucket = isHitSlot(slot) ? hitFiles : isMissSlot(slot) ? missFiles : null;
        if (bucket && !bucket.has(decoded(entry))) bucket.set(decoded(entry), slot);
      }
    }
  }
  for (const [path, miss] of missFiles) if (hitFiles.has(path)) problems.push(`${name}: "${path}" is on hit slot "${hitFiles.get(path)}" and miss slot "${miss}"`);
  if (raw.unmapped !== undefined) {
    if (!raw.unmapped || typeof raw.unmapped !== "object" || Array.isArray(raw.unmapped)) problems.push(`${name}: unmapped must be an object`);
    else {
      for (const [slot, reason] of Object.entries(raw.unmapped)) {
        if (!(slot in SLOT_DEFAULTS)) problems.push(`${name}: unmapped "${slot}" is not a slot key`);
        if (typeof reason !== "string" || !reason.trim()) problems.push(`${name}: unmapped "${slot}" needs a one-line reason`);
        if (slot in raw.slots) problems.push(`${name}: "${slot}" is both mapped and unmapped`);
      }
    }
  }
  // What the loader would do with it: nothing may be dropped (the loader's own validator, with the pack's prefix allowed for the call).
  if (!problems.length) {
    const prefix = `modules/${id}/`;
    const had = ALLOWED_PREFIXES.includes(prefix);
    if (!had) ALLOWED_PREFIXES.push(prefix);
    try {
      const checked = validateSoundMap(raw, id);
      for (const p of checked.problems) problems.push(`${name}: the loader would drop: ${p}`);
    } finally {
      if (!had) ALLOWED_PREFIXES.splice(ALLOWED_PREFIXES.indexOf(prefix), 1);
    }
  }
  return problems;
}

/** Problems of the index against the folder's file names. Empty = passes. */
export function checkIndex(index, names) {
  const problems = [];
  if (!index || typeof index !== "object" || Array.isArray(index) || index.version !== 1 || !Array.isArray(index.modules)) return ["index.json must be { version: 1, modules: [...] }"];
  const listed = index.modules;
  for (const id of listed) if (typeof id !== "string" || !SAFE_ID.test(id) || id === "." || id === "..") problems.push(`index.json: ${JSON.stringify(id)} is not a safe module id`);
  if (new Set(listed).size !== listed.length) problems.push("index.json: duplicate module id");
  if (JSON.stringify(listed) !== JSON.stringify([...listed].sort())) problems.push("index.json: modules must be sorted");
  const files = overrideNames(names).map((n) => n.replace(/\.json$/, ""));
  for (const id of files) if (!listed.includes(id)) problems.push(`index.json: missing "${id}" (it has a file)`);
  for (const id of listed) if (!files.includes(id)) problems.push(`index.json: lists "${id}" with no file`);
  return problems;
}

