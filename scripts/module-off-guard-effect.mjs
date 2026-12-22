/**
 * #3627: the module-built Off-Guard effect shared by Krell's Distracting Halfling (#3610, scripts/tumble-through.mjs) and the battle dancers'
 * Threatening Dance. One builder, `offGuardUntilSourceTurnSource`: a GrantItem of pf2e's own Off-Guard condition (every attacker; the condition goes
 * with the effect) that expires at the start of the SOURCE's next turn (`start` makes the system count it from the source's own initiative). Whether it
 * also ends on the next incoming attack is #3599's stamp (incoming-attack-lifecycle.mjs), decided by the CALLER: `createModuleOffGuardEffect` stamps only
 * when the outcome carries `endsOnIncomingAttack`, so a critical success ("off-guard to all attacks until ...") is never ended early by an attack.
 * The effect's text is the module's own fixed text, which data/effect-incoming-attack-ends.json pins by hash (a changed text disables the stamp).
 * Never imports dungeon-combat.mjs (#2388).
 *
 * Other Off-Guard checks in the check family may reuse the `moduleEffect` outcome kind with a new id here (#3627 scan: Distracting Halfling is the other
 * user; the attacker-side "off-guard to the actor's next attack" abilities are a different effect and are not rows).
 */
import { conditionItemUuid } from "./condition-uuid.mjs";
import { loadIncomingEndsTable, stampIncomingEnds } from "./incoming-attack-lifecycle.mjs";
import { createOnEachSegmentDetailed, troopSegmentActors } from "./troop-segments.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const THREATENING_DANCE_SLUG = "effect-threatening-dance";
/** The module's own fixed description; data/effect-incoming-attack-ends.json pins its hash (not a pack text). */
export const THREATENING_DANCE_TEXT = "<p>This creature is off-guard to the attack made against it by a creature other than the battle dancer, until the start of the battle dancer's next turn.</p>";
export const THREATENING_DANCE_NAME = "Effect: Threatening Dance";

/** The effects a `moduleEffect` outcome `id` may name: `{ slug, text, name }` (a closed list; the check table's validator reads its keys). */
export const MODULE_OFF_GUARD_EFFECTS = Object.freeze({
  "off-guard-until-source-turn": Object.freeze({ slug: THREATENING_DANCE_SLUG, text: THREATENING_DANCE_TEXT, name: THREATENING_DANCE_NAME }),
});

/**
 * The effect source for `sourceActorId`'s Off-Guard effect `slug`. `start` ({ value, initiative }) and `origin` are optional. The flag
 * `flags[MODULE_ID].moduleOffGuard = { slug, sourceActorId }` marks it so a second effect from the same source on the same target replaces the first.
 * `extraFlags` merges more flags in (Distracting Halfling's own `distractingHalfling` marker), so its output is unchanged.
 */
export function offGuardUntilSourceTurnSource(sourceActorId, { slug, text, name, start = null, origin = null, extraFlags = null, marker = true } = {}) {
  return {
    name,
    type: "effect",
    img: "systems/pf2e/icons/conditions/off-guard.webp",
    system: {
      slug,
      description: { value: text },
      duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid("off-guard"), inMemoryOnly: true }],
      traits: { value: [] },
      ...(start ? { start } : {}),
      ...(origin ? { context: { origin, target: null, roll: null } } : {}),
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true, ...(marker ? { moduleOffGuard: { slug, sourceActorId } } : {}), ...(extraFlags ?? {}) } },
  };
}

/** Deletes the effects with `slug` that `sourceActorId` put on `target` (own actor and every troop segment): a new one replaces the old. Never throws. */
async function removeEarlier(target, slug, sourceActorId) {
  for (const { actor } of troopSegmentActors(target)) {
    try {
      const ids = Array.from(actor?.itemTypes?.effect ?? []).filter((e) => e?.flags?.[MODULE_ID]?.moduleOffGuard?.slug === slug && e.flags[MODULE_ID].moduleOffGuard.sourceActorId === sourceActorId).map((e) => e.id);
      if (ids.length) await actor.deleteEmbeddedDocuments("Item", ids);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3627: replacing an earlier ${slug} failed:`, err?.message ?? err);
    }
  }
}

/**
 * Builds, replaces an earlier copy, stamps (#3599, only when `outcome.endsOnIncomingAttack`: the attacker filter is the OUTCOME's) and creates the effect
 * on every segment of `target`. `{ ok, stamped }`: `ok` true when it landed; `stamped` false when a stamp was asked for and the lifecycle table has no
 * matching row (the effect then behaves as a plain duration; the caller adds a GM line). Never throws.
 */
export async function createModuleOffGuardEffect(combatant, item, target, outcome) {
  const def = MODULE_OFF_GUARD_EFFECTS[outcome?.id];
  if (!def) return { ok: false, stamped: false };
  try {
    const initiative = Number.isFinite(combatant.initiative) ? combatant.initiative : null;
    const actorId = combatant.actor?.id ?? null;
    const base = offGuardUntilSourceTurnSource(actorId, {
      ...def,
      start: initiative === null ? null : { value: globalThis.game?.time?.worldTime ?? 0, initiative },
      origin: { actor: combatant.actor?.uuid ?? null, token: combatant.token?.uuid ?? null, item: item?.uuid ?? null, spellcasting: null, rollOptions: [] },
    });
    base.system.context.target = { actor: target.actor?.uuid ?? null, token: target.token?.uuid ?? null };
    let source = base;
    let stamped = true;
    const ends = outcome.endsOnIncomingAttack;
    if (ends) {
      await loadIncomingEndsTable();
      const withStamp = stampIncomingEnds(base, actorId);
      const stamp = withStamp.flags?.[MODULE_ID]?.endsOnIncomingAttack;
      stamped = !!stamp;
      if (stamp) source = { ...withStamp, flags: { ...withStamp.flags, [MODULE_ID]: { ...withStamp.flags[MODULE_ID], endsOnIncomingAttack: { ...stamp, attacker: ends.attacker } } } };
    }
    await removeEarlier(target, def.slug, actorId);
    const made = await createOnEachSegmentDetailed(target, () => structuredClone(source));
    return { ok: made.ok, stamped };
  } catch (err) {
    console.error(`${MODULE_ID} | #3627: applying ${item?.name ?? "Threatening Dance"} failed:`, err?.message ?? err);
    return { ok: false, stamped: false };
  }
}

/** The card text of one `moduleEffect` outcome run against `target` (the check family's executor adds it beside the degree's other outcomes). Never throws. */
export async function runModuleEffectOutcome(combatant, item, target, outcome) {
  const made = await createModuleOffGuardEffect(combatant, item, target, outcome);
  const who = combatant.name ?? combatant.actor?.name ?? "the dancer";
  if (!made.ok) return `Off-Guard could not be applied -- apply it by hand (${who}'s ${item?.name ?? "ability"})`;
  if (outcome.endsOnIncomingAttack) return made.stamped ? `Off-Guard to the next attack by another creature, until the start of ${who}'s next turn` : `Off-Guard until the start of ${who}'s next turn (the next-attack end could not be set: end it by hand after the next attack by another creature)`;
  return `Off-Guard to all attacks until the start of ${who}'s next turn`;
}
