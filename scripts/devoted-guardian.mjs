/**
 * #2586: Devoted Guardian (pf2e 8.7.2, Champion or Fighter class feat 2, 1 action, no rule elements): "Requirements Your last action was to
 * Raise a Shield. ... Select one adjacent creature. As long as your shield is raised and the creature remains adjacent to you, the creature
 * gains a +1 circumstance bonus to their AC, or a +2 circumstance bonus if the shield you raised was a tower shield."
 *
 * The feat has no rule elements, so this module adds the bonus as a module-managed effect on the ward (no duration: it lasts only while its
 * conditions hold) and takes it away when they stop (recheckWards, run from the shield, token and combat events). It never edits PF2e's own
 * Raise a Shield effect or the shield. A feat whose text no longer matches the pinned hash is ignored (and the GM is told once).
 *
 * Never imports dungeon-combat.mjs (#2388): the AI wiring in the core is a thin call into this module.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #2586:`;

export const DEVOTED_GUARDIAN = Object.freeze({ name: "Devoted Guardian", slug: "devoted-guardian", descriptionHash: "0c1119de050f2d" });
export const WARD_EFFECT_SLUG = "devoted-guardian";
export const WARD_FLAG = "devotedGuardian";

/** True for the real Devoted Guardian text (name and description hash); a drifted text is false. */
export function isDevotedGuardian(item) {
  if (!item || item.name !== DEVOTED_GUARDIAN.name) return false;
  return descriptionHash(item.system?.description?.value) === DEVOTED_GUARDIAN.descriptionHash;
}

/** 2 for a tower shield (`system.baseItem`), else 1. */
export function wardBonus(shield) {
  return shield?.system?.baseItem === "tower-shield" ? 2 : 1;
}

/**
 * The AI's ward among `candidates` (`{ id, ally, ac, hp }`): allies only, lowest AC, then lowest HP, then id (stable); null for none.
 */
export function pickAiWard(candidates) {
  const allies = (Array.isArray(candidates) ? candidates : []).filter((c) => c && c.ally === true);
  if (!allies.length) return null;
  const n = (v) => (Number.isFinite(v) ? v : Infinity);
  return [...allies].sort((a, b) => n(a.ac) - n(b.ac) || n(a.hp) - n(b.hp) || String(a.id).localeCompare(String(b.id)))[0];
}

/** The ward effect source: a circumstance bonus to AC with no duration, flagged with the guardian, its token and the shield. */
export function buildWardEffect({ guardian, ward, shield }) {
  const bonus = wardBonus(shield);
  const guardianName = guardian?.name ?? guardian?.actor?.name ?? "the guardian";
  return {
    name: `Effect: Devoted Guardian (${guardianName})`,
    type: "effect",
    img: "icons/equipment/shield/heater-steel-boss-blue.webp",
    system: {
      slug: WARD_EFFECT_SLUG,
      description: { value: `<p>Devoted Guardian: ${guardianName}'s shield is raised and ${ward?.name ?? "the ward"} is adjacent, a +${bonus} circumstance bonus to AC while both stay true.</p>` },
      rules: [{ key: "FlatModifier", selector: "ac", type: "circumstance", value: bonus }],
      duration: { value: -1, unit: "unlimited", expiry: null, sustained: false },
    },
    flags: {
      [MODULE_ID]: {
        [WARD_FLAG]: { guardianActorId: guardian?.actor?.id ?? null, guardianTokenId: guardian?.tokenId ?? guardian?.token?.id ?? null, shieldId: shield?.id ?? null },
      },
    },
  };
}

const wardFlagOf = (item) => item?.flags?.[MODULE_ID]?.[WARD_FLAG] ?? null;
const isWardEffect = (item) => item?.type === "effect" && !!wardFlagOf(item);
const itemsOf = (actor) => Array.from(actor?.items ?? []);

/** The ward effects on the actors of `scene`'s tokens (one pass per actor), for one guardian actor id or, with none given, all. */
export function wardEffectsOf(scene, guardianActorId = null) {
  const seen = new Set();
  const out = [];
  for (const token of Array.from(scene?.tokens ?? [])) {
    const actor = token?.actor;
    if (!actor || seen.has(actor)) continue;
    seen.add(actor);
    for (const item of itemsOf(actor)) {
      if (!isWardEffect(item)) continue;
      if (guardianActorId !== null && wardFlagOf(item).guardianActorId !== guardianActorId) continue;
      out.push(item);
    }
  }
  return out;
}

const defaultPost = (html) => globalThis.ChatMessage?.create?.({ content: html });
const esc = (s) => String(s ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

async function deleteEffects(effects) {
  const byActor = new Map();
  for (const e of effects) {
    const actor = e.parent;
    if (!actor) continue;
    byActor.set(actor, [...(byActor.get(actor) ?? []), e.id]);
  }
  for (const [actor, ids] of byActor) await actor.deleteEmbeddedDocuments("Item", ids);
}

/**
 * Raises `guardianCombatant`'s Devoted Guardian over `wardCombatant`: removes the guardian's previous ward effect (one ward at a time), then
 * puts the new effect on the ward's actor and posts a card. Refuses (`applied: false`) a shield that is not raised, a missing shield or the
 * guardian as its own ward; never throws.
 */
export async function applyWard(combat, guardianCombatant, wardCombatant, deps = {}) {
  const post = deps.post ?? defaultPost;
  try {
    const guardianActor = guardianCombatant?.actor;
    const wardActor = wardCombatant?.actor;
    const shield = guardianActor?.heldShield;
    if (!guardianActor || !wardActor || guardianActor === wardActor || guardianActor.id === wardActor.id) return { applied: false, reason: "no-ward" };
    if (!shield || !shield.isRaised || shield.isBroken || shield.isDestroyed) return { applied: false, reason: "shield-not-raised" };
    await deleteEffects(wardEffectsOf(combat?.scene, guardianActor.id));
    const guardian = { name: guardianCombatant.name ?? guardianActor.name, tokenId: guardianCombatant.tokenId, actor: guardianActor };
    const ward = { name: wardCombatant.name ?? wardActor.name, actor: wardActor };
    await wardActor.createEmbeddedDocuments("Item", [buildWardEffect({ guardian, ward, shield })]);
    const bonus = wardBonus(shield);
    const tower = bonus === 2 ? " (a tower shield)" : "";
    await post(`<p><strong>Devoted Guardian:</strong> ${esc(guardian.name)} shields ${esc(ward.name)}, +${bonus} circumstance bonus to AC${tower} while the shield stays raised and they stay adjacent.</p>`);
    return { applied: true, bonus };
  } catch (err) {
    console.error(`${TAG} applying Devoted Guardian failed:`, err?.message ?? err);
    return { applied: false, reason: "error" };
  }
}

/**
 * Removes the ward effects of the guardian actor `guardianActorId` on `deps.scene` and posts one card naming `reason`. Idempotent (nothing to
 * remove: nothing posted); returns the number removed; never throws.
 */
export async function removeWard(guardianActorId, reason, deps = {}) {
  const post = deps.post ?? defaultPost;
  try {
    const scene = deps.scene ?? globalThis.canvas?.scene ?? globalThis.game?.scenes?.current;
    const effects = wardEffectsOf(scene, guardianActorId);
    if (!effects.length) return 0;
    const names = effects.map((e) => e.parent?.name).filter(Boolean);
    await deleteEffects(effects);
    await post(`<p><strong>Devoted Guardian</strong> ends${names.length ? ` for ${esc(names.join(", "))}` : ""}: ${esc(reason)}.</p>`);
    return effects.length;
  } catch (err) {
    console.error(`${TAG} removing Devoted Guardian failed:`, err?.message ?? err);
    return 0;
  }
}
