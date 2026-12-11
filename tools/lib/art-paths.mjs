/**
 * Where the art module lives in the repo (#1992). The art tools (pack build,
 * pack check, token-art checks and generators) import these instead of local
 * path strings, so the layout has one owner. All paths are repo-relative.
 */
import { ART_MODULE_ID, ART_PREFIX } from "../../scripts/art-module.mjs";

export { ART_MODULE_ID, ART_PREFIX };
export const ART_ROOT = "modules/art";
export const ART_DIR = `${ART_ROOT}/assets/creature-art`;
export const PACK_DIR = `${ART_ROOT}/packs/generated-creature-art`;
export const ART_MANIFEST = `${ART_ROOT}/module.json`;
