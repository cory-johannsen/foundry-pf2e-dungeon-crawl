/**
 * #1210: an informational "Immune: <ability>" effect mirrored from the three
 * post-save immunity recording points (setNpcAbilityImmunityUntil,
 * setNpcAbilityTurnImmunity, #1056's abilityImmunity flag) so the PF2e
 * effects list shows when the target can be affected again. Display only:
 * the gating reads are untouched (making the effect the source of truth is
 * #1817). #2906: a mirror is tagged endsWithCombat only when its own duration
 * is combat-scoped (rounds with a turn-start / turn-end expiry; see
 * combat-scoped-effect.mjs), because an immunity of minutes, hours or days
 * lasts its stated duration whatever happens to the encounter.
 */

import { timedEffectDuration } from "./save-outcome-effects.mjs";
import { withEndsWithCombat } from "./combat-scoped-effect.mjs";
import { immunitySourceKey } from "./npc-ability-immunity-record.mjs";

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
  return withEndsWithCombat({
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
    flags: { [MODULE_ID]: { agentSelfEffect: true, immunityMirror: { key } } },
  });
}

/** A worldTime expiry as the remaining seconds (non-positive when already past). */
export function secondsWindow(worldTimeExpiry, now = () => globalThis.game?.time?.worldTime ?? 0) {
  return { kind: "seconds", seconds: worldTimeExpiry - now() };
}

/**
 * Finds the target's actor and the source actor owning `itemId` among the
 * combat's combatants. Null when either cannot be found.
 */
export function resolveImmunityContext(combat, itemId, targetId) {
  const roster = combat?.combatants;
  const targetActor = (roster?.get?.(targetId) ?? roster?.find?.((c) => c.id === targetId))?.actor ?? null;
  if (!targetActor) return null;
  const owner = combat.combatants.find((c) => c.actor?.items?.get?.(itemId));
  const sourceActor = owner?.actor ?? null;
  const item = sourceActor?.items?.get?.(itemId) ?? null;
  if (!sourceActor || !item) return null;
  return { targetActor, sourceActor, item, sourceKey: immunitySourceKey(sourceActor, owner.token ?? owner.tokenDocument) };
}

/**
 * Creates (or refreshes) the "Immune: <ability>" effect on `targetActor`.
 * Never throws: "failed" is logged and returned.
 */
export async function mirrorImmunity({ targetActor, sourceActor, item, window }) {
  try {
    if (!targetActor || !item) return "skipped";
    const key = immunityKey(sourceActor, item);
    const source = buildImmunityEffectSource({
      abilityName: item.name,
      sourceName: sourceActor?.name ?? "A creature",
      sourceActor,
      item,
      window,
      key,
    });
    if (!source) return "skipped";
    const existing = (targetActor.itemTypes?.effect ?? []).find((e) => e.flags?.[MODULE_ID]?.immunityMirror?.key === key);
    if (existing) {
      await existing.update({
        "system.duration": source.system.duration,
        "system.description.value": source.system.description.value,
        [`flags.${MODULE_ID}.endsWithCombat`]: source.flags[MODULE_ID].endsWithCombat === true, // #2906: re-derived from the refreshed window
      });
      return "updated";
    }
    await targetActor.createEmbeddedDocuments("Item", [source]);
    return "created";
  } catch (err) {
    console.error(`${MODULE_ID} | #1210: mirroring ${item?.name}'s immunity failed:`, err?.message);
    return "failed";
  }
}
