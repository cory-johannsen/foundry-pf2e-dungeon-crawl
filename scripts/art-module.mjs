/**
 * The art module (#1992): creature art and its compendium packs live in a
 * second module, `pf2e-dungeon-crawl-art`, so a code update does not re-download
 * ~700 MB of images. This pure helper is the single owner of its id, its path
 * prefix and the "is it installed and active" check.
 */
export const ART_MODULE_ID = "pf2e-dungeon-crawl-art";
export const OLD_ART_PREFIX = "modules/pf2e-dungeon-crawl/assets/creature-art/";
export const ART_PREFIX = `modules/${ART_MODULE_ID}/assets/creature-art/`;

let warned = false;

/** Test hook: forget that the missing-module warning was shown. */
export function resetArtModuleWarning() {
  warned = false;
}

export function isArtModuleActive(game) {
  return game?.modules?.get?.(ART_MODULE_ID)?.active === true;
}

/** One GM-visible warning per session naming the missing art module. */
export function warnArtModuleMissing(game, ui) {
  if (warned) return;
  warned = true;
  ui?.notifications?.warn?.(
    `Creature art needs the "${ART_MODULE_ID}" module, which is not installed or not active. ` +
      "Creatures fall back to the system's art until it is enabled.",
  );
}

/**
 * Full art-module URL for a `data/creature-art.json` filename, or null when the
 * art module is inactive (then the caller falls back to the system's art).
 */
export function creatureArtUrl(filename, game) {
  if (!isArtModuleActive(game)) {
    warnArtModuleMissing(game, globalThis.ui);
    return null;
  }
  return `${ART_PREFIX}${filename}`;
}
