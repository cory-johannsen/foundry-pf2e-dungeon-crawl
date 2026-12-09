// #1118: the Scout's Charge / Imprison Foe params for the machinery tests are
// the shipped entries' own (scripts/feat-action-overrides.mjs), re-exported so
// the sequence tests exercise exactly what ships.
export { SCOUTS_CHARGE_PARAMS, IMPRISON_FOE_PARAMS } from "../../scripts/feat-action-overrides.mjs";

/** Item-text lines the Scout's Charge pin mirrors from the real compendium text. */
export const SCOUTS_CHARGE_TEXT = [
  "Choose one enemy. Stride, Feint against that opponent, and then make a Strike against it.",
];
