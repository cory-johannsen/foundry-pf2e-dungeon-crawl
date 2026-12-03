// scripts/npc-brain-collect.mjs
// #1062: the jah-tohl's Collect Brain (a two-step corpse ability): pure
// recognition, brain-blister state, the Brain Loss accounting, and the
// Stupefied helper. Imports nothing; the npc-self-parse helpers are injected
// so this module never forms a cycle with npc-self-parse.mjs.

const MODULE_ID = "pf2e-dungeon-crawl";
const STATE_FLAG = "brainState";
const STUPEFIED_TAG = "brainBlisters";

export const BRAIN_BLISTER_MAX = 7;
export const COLLECT_BRAIN_SLUG = "collect-brain";
export const SECURE_BRAIN_SLUG = "collect-brain-secure";

const COLLECT_RE = new RegExp(
  String.raw`^The [^.]+? (?:extracts the brain of a creature within its reach|collects a brain of a creature) that has been dead for no more than 1 minute\. ` +
    String.raw`It can then use an Interact action to secure the brain in one of its empty brain blisters(?: and heal HEAL Hit Points)?\.$`,
);

/**
 * `{ family: "corpseCollect", params: { maxAgeSeconds: 60, reach: "melee",
 * heal: 20 | null, resource: "brain-blister" } }` for the jah-tohl's Collect
 * Brain (and the brain collector's identical-shape variant with no heal), or
 * `null`. All-or-nothing: the whole description must be consumed.
 */
export function recognizeCollectBrain(item, helpers) {
  if (!item || !helpers?.splitAbilityBlocks) return null;
  const html = String(item.system?.description?.value ?? "");
  const blocks = helpers.splitAbilityBlocks(html);
  if (blocks.frequency != null || blocks.requirements != null || blocks.trigger != null || blocks.other) return null;
  if (/\[\[|@(?:Check|Template|UUID)\[/.test(html)) return null;
  const effect = blocks.effect;
  const heals = helpers.findHealingEnrichers(effect);
  if ((effect.match(/@Damage\[/g) ?? []).length !== heals.length || heals.length > 1) return null;
  let heal = null;
  let text = effect;
  if (heals.length) {
    const formula = helpers.normalizeHealingFormula(heals[0].formula);
    if (!/^\d+$/.test(formula ?? "")) return null;
    heal = Number(formula);
    text = helpers.replaceHealingEnrichers(effect, heals, " HEAL ");
  }
  if (!COLLECT_RE.test(helpers.renderPlain(text))) return null;
  if ((heal != null) !== /\bHEAL\b/.test(helpers.renderPlain(text))) return null;
  return { family: "corpseCollect", params: { maxAgeSeconds: 60, reach: "melee", heal, resource: "brain-blister" } };
}

/** `collect a brain from <corpse> (died <age>)`, and the Secure follow-up. */
export function describeCorpseCollect(corpse) {
  return corpse ? `collect a brain from ${corpse.name} (died ${corpse.ageLabel})` : "collect a brain";
}
export function describeBrainSecure(descriptor) {
  const heal = descriptor?.params?.heal;
  return `secure the brain: ${heal ? `+${heal} HP, ` : ""}Stupefied N -> N-1`;
}

const stripTags = (html) => String(html ?? "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();

/**
 * `{ dc }` when the actor has the Brain Blisters passive and a Brain Loss
 * passive whose text matches the modeled wording (30 damage from a critical
 * hit or 25 mental damage; a Fortitude/Will save at one DC), else `null`.
 */
export function brainLossProfile(actor) {
  const items = Array.from(actor?.items ?? []);
  const named = (name) => items.find((i) => i?.name === name);
  if (!named("Brain Blisters")) return null;
  const loss = named("Brain Loss");
  const html = String(loss?.system?.description?.value ?? "");
  const plain = stripTags(html);
  if (!/30 damage from a critical hit/.test(plain) || !/25 mental damage/.test(plain)) return null;
  const dcs = [...html.matchAll(/@Check\[(?:fortitude|will)\|dc:(\d+)\]/g)].map((m) => Number(m[1]));
  if (dcs.length !== 2 || dcs[0] !== dcs[1]) return null;
  return { dc: dcs[0] };
}

const validHeld = (h) =>
  h && typeof h === "object" && typeof h.fromCorpse === "string" && typeof h.name === "string" && Number.isFinite(h.collectedAt);

/** The actor's blister state; a fresh (or malformed) one is a full set. */
export function readBrainState(actor) {
  const raw = actor?.getFlag?.(MODULE_ID, STATE_FLAG);
  const int = (n) => Number.isInteger(n) && n >= 0;
  if (!raw || typeof raw !== "object" || !int(raw.filled) || !int(raw.destroyed) || raw.filled + raw.destroyed > BRAIN_BLISTER_MAX) {
    return { filled: BRAIN_BLISTER_MAX, destroyed: 0, heldBrain: null };
  }
  return { filled: raw.filled, destroyed: raw.destroyed, heldBrain: validHeld(raw.heldBrain) ? raw.heldBrain : null };
}

export const emptyBlisters = (state) => BRAIN_BLISTER_MAX - state.filled - state.destroyed;

/** Merges `patch` onto the current state and stores it. */
export async function writeBrainState(actor, patch) {
  const next = { ...readBrainState(actor), ...patch };
  return actor.setFlag(MODULE_ID, STATE_FLAG, next);
}

const isTagged = (item) => item?.slug === "stupefied" && Boolean(item.flags?.[MODULE_ID]?.[STUPEFIED_TAG]);

/**
 * Keeps one module-tagged Stupefied condition equal to the empty-blister
 * count (removed at 0). An untagged Stupefied (another source) is never
 * touched. Errors are logged, never thrown.
 */
export async function syncBrainStupefied(actor) {
  try {
    const target = emptyBlisters(readBrainState(actor));
    const all = Array.from(actor.items ?? []).filter((i) => i?.slug === "stupefied");
    const mine = all.find(isTagged);
    const current = mine ? Number(mine.system?.value?.value ?? 0) : 0;
    if (target === current) return;
    if (target === 0) {
      await actor.decreaseCondition("stupefied", { forceRemove: true });
      return;
    }
    if (!mine && all.length) {
      console.warn("#1062: an untagged Stupefied exists; not double counting brain blisters.");
      return;
    }
    let item = mine;
    for (let n = current; n < target; n++) {
      const made = await actor.increaseCondition("stupefied");
      if (!item) {
        item = made ?? Array.from(actor.items ?? []).find((i) => i?.slug === "stupefied");
        await item?.setFlag?.(MODULE_ID, STUPEFIED_TAG, true);
      }
    }
    for (let n = current; n > target; n--) await actor.decreaseCondition("stupefied");
  } catch (err) {
    console.warn("#1062: syncing Stupefied for the brain blisters failed:", err?.message ?? err);
  }
}

/** Drops a held brain (combat end, the bearer's defeat); the blister counts
 * persist. Writes nothing when none is held. Never throws. */
export async function clearHeldBrain(actor) {
  try {
    if (!actor || !readBrainState(actor).heldBrain) return;
    await writeBrainState(actor, { heldBrain: null });
  } catch (err) {
    console.warn("#1062: clearing the held brain failed:", err?.message ?? err);
  }
}

export const BRAIN_LOSS_CRIT_DAMAGE = 30;
export const BRAIN_LOSS_MENTAL_DAMAGE = 25;

/** The pieces Brain Loss reads from `applyDamage` args: the critical degree
 * (`args.outcome`, as the system's Apply button passes it), the total, and
 * the typed instances of a damage roll (a plain number has none). */
export function brainLossDamage(args) {
  const damage = args?.damage;
  const total = typeof damage === "number" ? damage : Number(damage?.total);
  const instances = typeof damage === "object" && damage ? Array.from(damage.instances ?? []) : [];
  return {
    outcome: args?.outcome ?? null,
    total: Number.isFinite(total) ? total : 0,
    damageTypes: instances.map((i) => ({ type: String(i?.type ?? ""), total: Number(i?.total) || 0 })),
  };
}

/**
 * The saves one damage application forces: `"fortitude"` for 30+ damage from a
 * critical hit, `"will"` for 25+ mental damage (summed over the mental
 * instances); both when both hold; `[]` otherwise (healing never triggers).
 */
export function brainLossTrigger({ outcome, total, damageTypes = [] }) {
  const saves = [];
  if (outcome === "criticalSuccess" && total >= BRAIN_LOSS_CRIT_DAMAGE) saves.push("fortitude");
  const mental = damageTypes.filter((d) => d.type === "mental").reduce((n, d) => n + d.total, 0);
  if (mental >= BRAIN_LOSS_MENTAL_DAMAGE) saves.push("will");
  return saves;
}

/** One failed Brain Loss save: a filled blister is lost before an empty one
 * (filled -1, destroyed +1); with none filled an empty one is destroyed,
 * never past 7 in total. A passed save returns the state unchanged. */
export function applyBrainLoss(state, saveFailed) {
  if (!saveFailed) return state;
  if (state.filled > 0) return { ...state, filled: state.filled - 1, destroyed: state.destroyed + 1 };
  if (state.filled + state.destroyed < BRAIN_BLISTER_MAX) return { ...state, destroyed: state.destroyed + 1 };
  return state;
}
