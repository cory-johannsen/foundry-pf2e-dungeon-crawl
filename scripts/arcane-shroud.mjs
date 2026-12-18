/**
 * #2240: Arcane Shroud (Magus 14, a passive `feat`, traits concentrate and magus, no rules). Entering Arcane Cascade
 * grants one of the spells the Magus chose until the end of their next turn: False Vitality, Fleet Step, Invisibility,
 * Mountain Resilience, Resist Energy or See the Unseen. The effect ends early with the stance, and Invisibility on a
 * hostile action. False Vitality and Resist Energy are 4th rank from level 18.
 *
 * The feat is not an action and never enters the action vocabulary: it rides on the stance entry
 * (`executeSelfEffectFeat` calls `applyArcaneShroudAftereffect`). The chosen spells are not on the item in the
 * system (they are picked when the feat is taken), so the GM or the owner lists them on the feat's module flag
 * `arcaneShroudChoices`, an Array of slugs (up to six). A missing or empty flag offers nothing.
 *
 * Shapes read (pf2e 8.7.2): `actor.itemTypes.feat` and `.effect` Arrays, the spell effects in `spell-effects`
 * (`system.level.value` is the effect's spell rank, the system evaluates `@item.level` from it; durations are 8 hours
 * to 1 minute, overridden here), and the stance effect (no `system.slug` in the pack JSON, derived `stance-arcane-cascade`).
 * Nothing here imports the combat engine: the effect-source builder and chat post are injected (`deps`).
 */
import { descriptionHash } from "./npc-prose-table.mjs";
import { conditionItemUuid } from "./condition-uuid.mjs";
import { inArcaneCascade } from "./sustaining-steel.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/** descriptionHash of the real 8.7.2 feat text; a changed text disables the aftereffect. */
export const ARCANE_SHROUD_HASH = "08aad125077fbc";
export const ARCANE_SHROUD_FLAG = "arcaneShroudChoices";
const STANCE_ITEM_SLUG = "arcane-cascade";
const ENERGIES = ["acid", "cold", "electricity", "fire", "sonic"];
const pack = (id) => `Compendium.pf2e.spell-effects.Item.${id}`;

/** The six spells in their fixed order. `uuid` null: no compendium effect exists, so the effect is hand-built. */
export const ARCANE_SHROUD_SPELLS = {
  "false-vitality": { name: "False Vitality", uuid: pack("PANUWN5xXC20WBg2"), heightens: true },
  "fleet-step": { name: "Fleet Step", uuid: pack("ThFug45WHkQQXcoF"), heightens: false },
  invisibility: { name: "Invisibility", uuid: null, heightens: false },
  "mountain-resilience": { name: "Mountain Resilience", uuid: pack("JHpYudY14g0H4VWU"), heightens: false },
  "resist-energy": { name: "Resist Energy", uuid: pack("con2Hzt47JjpuUej"), heightens: true },
  "see-the-unseen": { name: "See the Unseen", uuid: pack("T5bk6UH7yuYog1Fp"), heightens: false },
};
const ORDER = Object.keys(ARCANE_SHROUD_SPELLS);

const featText = (item) => item?.system?.description?.value;

/** The actor's Arcane Shroud feat when its text still matches the pin, else null. */
export function arcaneShroudFeat(actor) {
  const feats = actor?.itemTypes?.feat;
  if (!feats || typeof feats[Symbol.iterator] !== "function") return null;
  return [...feats].find((f) => f?.slug === "arcane-shroud" && typeof featText(f) === "string" && descriptionHash(featText(f)) === ARCANE_SHROUD_HASH) ?? null;
}

/** The flagged spell slugs: only the six, once each, in the fixed order. An absent, non-Array or empty flag is []. */
export function arcaneShroudChoices(featItem) {
  let raw;
  try {
    raw = featItem?.getFlag?.(MODULE_ID, ARCANE_SHROUD_FLAG);
  } catch {
    raw = undefined;
  }
  raw ??= featItem?.flags?.[MODULE_ID]?.[ARCANE_SHROUD_FLAG];
  if (!Array.isArray(raw)) return [];
  const picked = new Set(raw.filter((s) => typeof s === "string"));
  return ORDER.filter((slug) => picked.has(slug));
}

/** The spell rank of the granted spell: 2nd, or 4th for False Vitality and Resist Energy at level 18 or higher. */
export function arcaneShroudRank(slug, level) {
  return ARCANE_SHROUD_SPELLS[slug]?.heightens && Number.isFinite(level) && level >= 18 ? 4 : 2;
}

const ORDINAL = { 2: "2nd", 4: "4th" };
const DURATION = () => ({ value: 1, unit: "rounds", expiry: "turn-end", sustained: false });

/**
 * The effect source for `slug`: the compendium effect `source` (a plain object) with the rank, the one-round
 * turn-end duration and the module flags; Resist Energy has its ChoiceSet answered (`energy`, fire when absent or not
 * one of the five). Invisibility is hand-built (an in-memory Invisible condition). `start` ({ value, initiative })
 * makes the system count the expiry from the Magus's own turn.
 */
export function buildArcaneShroudEffect({ slug, level, energy, source = null, start = null } = {}) {
  const rank = arcaneShroudRank(slug, level);
  const base = slug === "invisibility"
    ? {
        name: "Effect: Arcane Shroud (Invisibility)",
        type: "effect",
        system: { level: { value: rank }, rules: [{ key: "GrantItem", uuid: conditionItemUuid("invisible"), inMemoryOnly: true }], traits: { value: [] }, description: { value: "<p>Arcane Shroud: you are invisible until the end of your next turn or until you take a hostile action.</p>" } },
        flags: {},
      }
    : structuredClone(source ?? {});
  base.system = { ...(base.system ?? {}), level: { value: rank }, duration: DURATION(), ...(start ? { start } : {}) };
  base.flags = {
    ...(base.flags ?? {}),
    [MODULE_ID]: { ...(base.flags?.[MODULE_ID] ?? {}), agentSelfEffect: true, endsWithCombat: true, arcaneShroud: true, arcaneShroudSpell: slug, ...(slug === "invisibility" ? { arcaneShroudInvisibility: true } : {}) },
  };
  if (slug === "resist-energy") {
    const type = ENERGIES.includes(energy) ? energy : "fire";
    base.flags.pf2e = { ...(base.flags.pf2e ?? {}), rulesSelections: { ...(base.flags.pf2e?.rulesSelections ?? {}), resistEnergyType: type } };
  }
  return base;
}

const effectsOf = (actor) => {
  const list = actor?.itemTypes?.effect;
  return list && typeof list[Symbol.iterator] === "function" ? [...list] : [];
};
const isShroud = (e) => e?.flags?.[MODULE_ID]?.arcaneShroud === true;

/**
 * The ids of the Arcane Shroud effects to end: `stance` (the stance rule) every one when the Magus is readably out of
 * Arcane Cascade (null, unreadable, leaves them), `hostile` the Invisibility effect, `all` every one.
 */
export function shroudEffectsToEnd(actor, { stance = false, hostile = false, all = false } = {}) {
  const shrouds = effectsOf(actor).filter(isShroud);
  if (all || (stance && inArcaneCascade(actor) === false)) return shrouds.map((e) => e.id);
  if (hostile) return shrouds.filter((e) => e.flags[MODULE_ID].arcaneShroudInvisibility === true).map((e) => e.id);
  return [];
}

/** Deletes the effects `shroudEffectsToEnd` lists; resolves how many it removed. Never throws. */
export async function endArcaneShroudEffects(actor, options = {}) {
  try {
    const ids = shroudEffectsToEnd(actor, options);
    if (!ids.length) return 0;
    await actor.deleteEmbeddedDocuments("Item", ids);
    return ids.length;
  } catch (err) {
    console.error(`${MODULE_ID} | #2240: ending Arcane Shroud effects failed:`, err?.message ?? err);
    return 0;
  }
}

const isSpellActive = (actor, slug) => {
  const name = ARCANE_SHROUD_SPELLS[slug].name.toLowerCase();
  return effectsOf(actor).some((e) => !isShroud(e) && (e.slug === `spell-effect-${slug}` || String(e.name ?? "").trim().toLowerCase() === `spell effect: ${name}`));
};

/**
 * The aftereffect on entering the stance: `{ applied, text, note }`. Only for the Arcane Cascade stance item, a Magus
 * holding the pinned feat and at least one flagged spell. The AI's pick is deterministic: the first flagged spell
 * that is not already running as a spell effect (the first flagged when all are). An earlier Shroud effect is replaced,
 * never stacked. Never throws; a failed creation leaves the stance in place.
 *   deps.fromUuid(uuid)                         resolves a compendium effect
 *   deps.sourceOf(combatant, item, effectDoc)   the agent self-effect source (origin context, start initiative)
 *   deps.post(html)                             a chat line
 *   deps.now()                                  the world clock (seconds)
 */
export async function applyArcaneShroudAftereffect(combatant, stanceItem, deps = {}) {
  const none = { applied: false, text: null, note: null };
  try {
    if (stanceItem?.slug !== STANCE_ITEM_SLUG) return none;
    const actor = combatant?.actor;
    const feat = arcaneShroudFeat(actor);
    if (!feat) return none;
    const choices = arcaneShroudChoices(feat);
    if (!choices.length) return { ...none, note: "Arcane Shroud: no choices flagged" };
    const old = effectsOf(actor).filter(isShroud).map((e) => e.id);
    if (old.length) await actor.deleteEmbeddedDocuments("Item", old);
    const slug = choices.find((s) => !isSpellActive(actor, s)) ?? choices[0];
    const level = actor.system?.details?.level?.value;
    const now = (deps.now ?? (() => globalThis.game?.time?.worldTime ?? 0))();
    const start = Number.isFinite(combatant.initiative) ? { value: now, initiative: combatant.initiative } : null;
    let source = null;
    if (slug !== "invisibility") {
      const doc = await (deps.fromUuid ?? globalThis.fromUuid)(ARCANE_SHROUD_SPELLS[slug].uuid);
      if (typeof doc?.toObject !== "function") return { ...none, note: `Arcane Shroud: ${ARCANE_SHROUD_SPELLS[slug].name}'s effect could not be found` };
      source = deps.sourceOf(combatant, feat, doc);
    }
    const built = buildArcaneShroudEffect({ slug, level, source, start });
    if (slug === "invisibility") built.system.context = { origin: { actor: actor.uuid, token: combatant.token?.uuid ?? null, item: feat.uuid ?? null, spellcasting: null, rollOptions: [] }, target: { actor: actor.uuid, token: combatant.token?.uuid ?? null }, roll: null };
    await actor.createEmbeddedDocuments("Item", [built]);
    const text = `Arcane Shroud: ${ARCANE_SHROUD_SPELLS[slug].name} (${ORDINAL[arcaneShroudRank(slug, level)]} rank) until the end of ${combatant.name}'s next turn`;
    try {
      await (deps.post ?? ((html) => globalThis.ChatMessage?.create?.({ content: html })))(`<p>${text}.</p>`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #2240: the Arcane Shroud card failed:`, err?.message ?? err);
    }
    return { applied: true, text, note: null };
  } catch (err) {
    console.error(`${MODULE_ID} | #2240: Arcane Shroud failed:`, err?.message ?? err);
    return none;
  }
}

const isStanceEffect = (item) => item?.type === "effect" && !isShroud(item) && (item.slug === "stance-arcane-cascade" || (!item.slug && String(item.name ?? "").trim().toLowerCase() === "stance: arcane cascade"));

/**
 * The hooks that end a Shroud effect off the Magus's own action: the stance effect deleted (`deleteItem`), and every
 * turn or round change (`updateCombat`, a sweep of the combat's combatants). Only the active GM's client acts.
 */
export function registerArcaneShroudHooks(Hooks, { isActiveGM }) {
  Hooks.on("deleteItem", async (item) => {
    if (!isActiveGM() || !isStanceEffect(item)) return;
    await endArcaneShroudEffects(item.parent ?? item.actor, { all: true });
  });
  Hooks.on("updateCombat", async (combat, changes) => {
    if (!isActiveGM() || (changes?.turn === undefined && changes?.round === undefined)) return;
    for (const c of Array.from(combat?.combatants ?? [])) await endArcaneShroudEffects(c?.actor, { stance: true });
  });
}
