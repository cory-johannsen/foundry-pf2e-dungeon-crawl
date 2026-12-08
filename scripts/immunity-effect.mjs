/**
 * #1210: an informational "Immune: <ability>" effect mirrored from the three
 * post-save immunity recording points (setNpcAbilityImmunityUntil,
 * setNpcAbilityTurnImmunity, #1056's abilityImmunity flag) so the PF2e
 * effects list shows when the target can be affected again. Display only:
 * the gating reads are untouched (making the effect the source of truth is
 * #1817). Every mirror is tagged endsWithCombat, because the gating flags
 * live on the Combat document and vanish with it.
 */

import { timedEffectDuration } from "./save-outcome-effects.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const FALLBACK_ICON = "icons/svg/shield.svg";

const esc = (v) => {
  const s = String(v);
  const fn = globalThis.foundry?.utils?.escapeHTML;
  if (typeof fn === "function") return fn(s);
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
};

/** The effect's identity: the source actor plus the ability. */
export function immunityKey(sourceActor, item) {
  return `${sourceActor?.id}:${item?.id ?? item?.slug ?? item?.name}`;
}

/**
 * The effect source for one immunity window. `window` is
 * `{ kind: "seconds", seconds }` or `{ kind: "untilSourceTurn" }`. Null for a
 * non-positive `seconds`.
 */
export function buildImmunityEffectSource({ abilityName, sourceName, sourceActor, item, window, key }) {
  let duration;
  if (window?.kind === "untilSourceTurn") {
    duration = { value: 1, unit: "rounds", expiry: "turn-start", sustained: false };
  } else if (window?.kind === "seconds" && window.seconds > 0) {
    duration = timedEffectDuration(window.seconds);
  } else {
    return null;
  }
  return {
    name: `Immune: ${abilityName}`,
    type: "effect",
    img: item?.img || FALLBACK_ICON,
    system: {
      description: {
        value: `<p>This creature cannot be affected by ${esc(sourceName)}'s ${esc(abilityName)} again until this effect ends.</p>`,
      },
      duration,
      tokenIcon: { show: true },
      traits: { value: [] },
      context: {
        origin: { actor: sourceActor?.uuid ?? null, token: null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] },
        target: null,
        roll: null,
      },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true, immunityMirror: { key } } },
  };
}
