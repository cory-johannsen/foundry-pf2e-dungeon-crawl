/**
 * #3984: Barrier Shield (Spell Trickster archetype feat 4, passive; pf2e 8.7.2): "When you cast Shield, you can modify the spell to create a solid
 * barrier you can use for Cover, but not for blocking. You can't use the Shield Block reaction when the spell is modified in this way, but you (and
 * only you) can spend an action to Take Cover to gain standard cover from it."
 *
 * NAMED LIMIT (live-checked: casting Shield leaves no effect; the effect is created when it is applied from the card link, and the card's
 * `flags.pf2e.origin.rollOptions` do NOT record the toggle): the roll option is read when the effect is CREATED (the apply), not when the spell was
 * cast. Normal table practice applies the effect at once, so the toggle is the same; the residual case is a toggle flipped between the cast and the
 * Apply, which gives the barrier the apply-time state, not the cast-time one. A cast-time record would need a chat-card hook and a stamp that a
 * pack-made effect would never have; it is not built.
 *
 * Scope: a PLAYER-cast Shield (the AI casting Shield, and the policy of when to modify it, is ticket #4026). The system's own marker of a modified cast
 * is the feat's toggleable RollOption on the caster, `spell-trickster:barrier-shield` (read as `actor.rollOptions.all[...]`). When pf2e creates the
 * caster's "Spell Effect: Shield" and the caster holds the feat (its text hashed against data/barrier-shield-pin.json, written by
 * tools/gen-barrier-shield-pin.mjs; a drifted text is ignored) with that option on, the active GM client creates a caster-held module effect "Barrier
 * Shield" (no rule elements, flag `barrierShield`) with the Shield effect's own duration and start, so it ends when the Shield does. There is no token,
 * wall or Region: a cover object on the map would cover everyone, and the text says "only you".
 *  - `barrierShieldFeature(actor)` is what takeCoverLevel (take-cover-level.mjs) reads as a feature "that allows you to take cover": it makes Take
 *    Cover eligible and gives standard cover, never greater by itself (standard cover from elsewhere still steps it up).
 *  - The Take Cover effect made because of the barrier alone is tagged `flags[module].fromBarrierShield` (take-cover.mjs) and goes with it.
 *  - `barrierShieldActive(actor)` is what Shield Block's collector checks (combat-leaves-4.mjs): the barrier withholds the reaction.
 * Never imports dungeon-combat.mjs, take-cover*.mjs or the combat leaves (#2388); reads no `game` or socket at load.
 */
import { descriptionHash } from "./npc-prose-table.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const TAG = `${MODULE_ID} | #3984:`;
const PIN_URL = `modules/${MODULE_ID}/data/barrier-shield-pin.json`;

export const BARRIER_SHIELD_FLAG = "barrierShield";
export const FROM_BARRIER_SHIELD_FLAG = "fromBarrierShield";
export const BARRIER_OPTION = "spell-trickster:barrier-shield";
export const BARRIER_EFFECT_SLUG = "barrier-shield";
const SHIELD_EFFECT_SLUG = "spell-effect-shield";
const SHIELD_EFFECT_ID = "Jemq5UknGdMO7b73"; // Spell Effect: Shield in pf2e.spell-effects (8.7.2); the live slug is the sluggified name

const listOf = (c) => {
  try {
    return Array.from(c?.contents ?? c ?? []);
  } catch {
    return [];
  }
};
const itemsOf = (actor) => listOf(actor?.items);
const flagOf = (item, key) => item?.flags?.[MODULE_ID]?.[key] ?? item?.getFlag?.(MODULE_ID, key);

// --- the pinned feat -----------------------------------------------------------------------------------------------------------------------

let PIN_CACHE = null;

/** The pinned Barrier Shield data (`{ name, itemId, descriptionHash }`), or null. Never rejects; a failure is not cached. */
export async function loadBarrierShieldPin() {
  if (PIN_CACHE) return PIN_CACHE;
  try {
    const res = await fetch(PIN_URL);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const raw = await res.json();
    if (typeof raw?.descriptionHash !== "string" || typeof raw?.name !== "string") throw new Error("malformed pin");
    PIN_CACHE = raw;
    return raw;
  } catch (err) {
    console.error(`${TAG} the Barrier Shield pin is unavailable:`, err?.message ?? err);
    return null;
  }
}
/** Test seam: replaces (or clears, with null) the cached pin. */
export function setBarrierShieldPin(pin) {
  PIN_CACHE = pin;
}

/** True when `actor` holds the real Barrier Shield feat (name and description hash against the pin); a drifted text, or no pin, is false. */
export function hasBarrierShieldFeat(actor, pin = PIN_CACHE) {
  if (!pin) return false;
  const feat = itemsOf(actor).find((i) => i?.type === "feat" && i.name === pin.name);
  return !!feat && descriptionHash(feat.system?.description?.value) === pin.descriptionHash;
}

// --- reading the world ---------------------------------------------------------------------------------------------------------------------

/** Whether the Spell Trickster toggle is on for the Shield cast: `actor.rollOptions.all["spell-trickster:barrier-shield"]`, else the roll option list. */
function optionOn(actor) {
  if (actor?.rollOptions?.all?.[BARRIER_OPTION]) return true;
  try {
    return (actor?.getRollOptions?.() ?? []).includes(BARRIER_OPTION);
  } catch {
    return false;
  }
}

/** True for pf2e's "Spell Effect: Shield": by its live slug, its compendium source, or its name (no other shield effect). */
export function isShieldEffect(item) {
  if (item?.type !== "effect") return false;
  const slug = item.slug ?? item.system?.slug;
  const source = item.sourceId ?? item._stats?.compendiumSource ?? item.flags?.core?.sourceId;
  return slug === SHIELD_EFFECT_SLUG || String(source ?? "").endsWith(SHIELD_EFFECT_ID) || item.name === "Spell Effect: Shield";
}

/** The Barrier Shield effects on `actor`. */
export function barrierShieldEffectsOf(actor) {
  return itemsOf(actor).filter((i) => i?.type === "effect" && flagOf(i, BARRIER_SHIELD_FLAG) === true);
}
/** The Cover effects on `actor` tagged as made because of the barrier. */
export function barrierShieldCoverOf(actor) {
  return itemsOf(actor).filter((i) => i?.type === "effect" && flagOf(i, FROM_BARRIER_SHIELD_FLAG) === true);
}
/** Whether a Barrier Shield effect is up on `actor` (Shield Block is withheld while it is). */
export function barrierShieldActive(actor) {
  try {
    return barrierShieldEffectsOf(actor).length > 0;
  } catch {
    return false;
  }
}
/** What takeCoverLevel counts as a near feature that allows taking cover: the caster's own barrier (nobody else's). */
export function barrierShieldFeature(actor) {
  return barrierShieldActive(actor);
}

/** The creation data of the Barrier Shield effect for `shield` (the caster's Spell Effect: Shield): its duration and start, no rules, flagged. */
export function buildBarrierShieldEffect(shield, actor) {
  return {
    name: "Barrier Shield",
    type: "effect",
    img: shield?.img ?? "systems/pf2e/icons/spells/shield.webp",
    system: {
      slug: BARRIER_EFFECT_SLUG,
      description: { value: "<p>A solid barrier from Shield: you can Take Cover behind it, but not Shield Block.</p>" },
      duration: structuredClone(shield?.system?.duration ?? { value: 1, unit: "rounds", expiry: "turn-start", sustained: false }),
      start: structuredClone(shield?.system?.start ?? { value: globalThis.game?.time?.worldTime ?? 0, initiative: null }),
      tokenIcon: { show: true },
      rules: [],
      level: { value: shield?.system?.level?.value ?? 1 },
      context: { origin: { actor: actor?.uuid ?? null, token: null, item: null, spellcasting: null, rollOptions: [] }, target: null, roll: null },
    },
    flags: { [MODULE_ID]: { [BARRIER_SHIELD_FLAG]: true, shieldEffectId: shield?.id ?? null, endsWithCombat: true } },
  };
}

// --- the hooks -----------------------------------------------------------------------------------------------------------------------------

function defaultDeps() {
  return {
    isGm: () => !!globalThis.game?.users?.activeGM?.isSelf,
    defer: (fn) => new Promise((resolve) => setTimeout(() => resolve(fn()), 0)),
    loadPin: loadBarrierShieldPin,
  };
}

/**
 * createItem: an effect was created. When it is the caster's Spell Effect: Shield and the caster holds the pinned feat with the roll option on,
 * creates the Barrier Shield effect (once per Shield effect). Active GM client only, one tick later (pf2e has prepared the actor by then); a Shield
 * effect is the caster's own: Shield targets only its caster, and the effect's `context.origin` is not relied on (not confirmed for a real cast). Never throws.
 */
export async function onShieldEffectCreated(item, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!d.isGm() || !isShieldEffect(item) || !item.parent) return;
    await d.defer(async () => {
      try {
        const actor = item.parent;
        const pin = (await d.loadPin()) ?? PIN_CACHE;
        if (!pin || !hasBarrierShieldFeat(actor, pin) || !optionOn(actor)) return;
        if (barrierShieldEffectsOf(actor).some((b) => flagOf(b, "shieldEffectId") === item.id)) return;
        await actor.createEmbeddedDocuments("Item", [buildBarrierShieldEffect(item, actor)]);
      } catch (err) {
        console.error(`${TAG} creating the Barrier Shield effect failed:`, err?.message ?? err);
      }
    });
  } catch (err) {
    console.error(`${TAG} the Barrier Shield createItem hook failed:`, err?.message ?? err);
  }
}

/** Deletes `docs`, effects read from `actor`'s own items a moment ago. */
async function removeFrom(actor, docs) {
  if (docs.length) await actor.deleteEmbeddedDocuments("Item", docs.map((doc) => doc.id));
}

/**
 * deleteItem: a Barrier Shield effect ended -> the cover made because of it goes; the caster's Spell Effect: Shield ended -> the barrier made from it
 * goes, and that cover with it. Other effects, and other Shields' barriers, are left alone. Active GM client only; never throws.
 */
export async function onBarrierShieldDeleted(item, deps = {}) {
  const d = { ...defaultDeps(), ...deps };
  try {
    if (!d.isGm() || item?.type !== "effect" || !item.parent) return;
    const actor = item.parent;
    if (flagOf(item, BARRIER_SHIELD_FLAG) === true) {
      await removeFrom(actor, barrierShieldCoverOf(actor));
    } else if (isShieldEffect(item)) {
      const barriers = barrierShieldEffectsOf(actor).filter((b) => flagOf(b, "shieldEffectId") === item.id);
      if (!barriers.length) return;
      await removeFrom(actor, barriers);
      await removeFrom(actor, barrierShieldCoverOf(actor));
    }
  } catch (err) {
    console.error(`${TAG} ending the Barrier Shield failed:`, err?.message ?? err);
  }
}

/** Registers the createItem and deleteItem hooks (active GM client). Wrapped so Foundry's extra hook arguments never become `deps`; `opts.deps` is a test seam. No `game` or socket is read here (module load, #1568). */
export function registerBarrierShieldHooks(hooks = globalThis.Hooks, { deps = {} } = {}) {
  hooks.on("createItem", (item) => onShieldEffectCreated(item, deps));
  hooks.on("deleteItem", (item) => onBarrierShieldDeleted(item, deps));
}
