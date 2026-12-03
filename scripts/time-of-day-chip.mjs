/**
 * #903: the small time-of-day phase chip in the Dungeon Tracker. The view
 * model and DOM patch are pure-ish and tested without Foundry; the hook
 * handler re-reads the clock on `updateWorldTime` and patches ONLY the chip
 * (no application re-render). Hidden (absent) when the setting is off, the
 * phase is null, or no run is shown.
 */
import { currentPhase, isTimeOfDayEnabled } from "./time-of-day.mjs";

export const PHASE_CHIP_SELECTOR = ".pf2edc-dungeon__phase";
const APP_ELEMENT_ID = "pf2edc-dungeon-app";
const PHASE_KEYS = {
  dawn: "PF2EDC.TimeOfDay.Dawn",
  day: "PF2EDC.TimeOfDay.Day",
  dusk: "PF2EDC.TimeOfDay.Dusk",
  night: "PF2EDC.TimeOfDay.Night",
};

/** `{ text, phase }` for the chip, or null when it should not show. */
export function phaseChipModel({ phase, enabled, runActive, localize }) {
  if (!enabled || !runActive || !Object.hasOwn(PHASE_KEYS, phase)) return null;
  return { text: localize(PHASE_KEYS[phase]), phase };
}

/** Patches the chip inside `root` in place: update, add (before the progress line) or remove. */
export function refreshPhaseChip(root, model) {
  if (!root?.querySelector) return;
  let chip = root.querySelector(PHASE_CHIP_SELECTOR);
  if (!model) {
    chip?.remove();
    return;
  }
  if (!chip) {
    const progress = root.querySelector(".pf2edc-dungeon__progress");
    const doc = root.ownerDocument;
    if (!progress || !doc) return;
    chip = doc.createElement("div");
    chip.className = "pf2edc-dungeon__phase";
    progress.before(chip);
  }
  chip.textContent = model.text;
  chip.dataset.phase = model.phase;
}

/** Re-reads the clock and patches the open tracker's chip, if any. Never throws. */
export function onWorldTimeUpdate() {
  try {
    const root = globalThis.document?.getElementById?.(APP_ELEMENT_ID);
    if (!root) return;
    const model = phaseChipModel({
      phase: currentPhase(),
      enabled: isTimeOfDayEnabled(),
      runActive: true,
      localize: (k) => globalThis.game.i18n.localize(k),
    });
    refreshPhaseChip(root, model);
  } catch {
    /* a cosmetic chip must never break the clock */
  }
}

let registered = false;
/** Registers the `updateWorldTime` handler once. */
export function registerPhaseChipHook(Hooks) {
  if (registered) return;
  registered = true;
  Hooks.on("updateWorldTime", () => onWorldTimeUpdate());
}
