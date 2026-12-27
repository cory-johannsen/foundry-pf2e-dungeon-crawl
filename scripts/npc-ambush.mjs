/**
 * #1026: round- and initiative-timing NPC reactions -- All This Has Happened
 * Before, Warning Howl, Spring upon Prey, Rise Up. State comes ONLY from the
 * ambush tag set once at placement (flags[MODULE_ID].ambush on the NPC token);
 * nothing is inferred later from conditions or templates. No Foundry API
 * surface is imported here: dungeon-combat.mjs injects the movement, save,
 * condition and chat executors (`deps`), the same shape as
 * npc-reactions-other-death.mjs. These reactions deliberately bypass
 * resolveReactions/markReactionUsed: no combat round exists before initiative
 * is rolled, and initiative has no "mover". The four REACTION_DEFS rows exist
 * for fixture matching only.
 */

import { conditionItemUuid } from "./condition-uuid.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

export const AMBUSH_FLAG = "ambush";

/** Warning Howl: DC 17 Will within 30 feet, Frightened 1, 1-hour immunity. */
export const HOWL_DC = 17;
export const HOWL_RANGE_FEET = 30;
export const HOWL_IMMUNITY_SECONDS = 3600;
export const ANCHORITE_BONUS = 4;

const RE_ANCHORITE = /^All This Has Happened Before\b/i;
const RE_HOWL = /^Warning Howl\b/i;
const RE_SPRING = /^Spring upon Prey\b/i;
const RE_RISE = /^Rise Up\b/i;

const isReaction = (i) => i?.type === "action" && i?.system?.actionType?.value === "reaction";
const hasReaction = (actor, re) => Array.from(actor?.items ?? []).some((i) => isReaction(i) && re.test(i.name ?? ""));

// An NPC gets a tag only if its own reviewed reaction item is present (a
// creature merely sharing a name never ambushes) and, for web/buried, the
// room actually supplies the web / mud / peat the reaction requires.
const AMBUSH_RULES = [
  { kind: "web", item: RE_SPRING, requires: (ctx) => ctx.webFeatureTokenId != null },
  { kind: "buried", item: RE_RISE, requires: (ctx) => ctx.terrain === "mud" || ctx.terrain === "peat" },
  { kind: "stealthInitiative", item: RE_HOWL, requires: () => true },
];

/** The ambush tag for `npcActor` placed in `roomContext`
 * (`{ webFeatureTokenId?, terrain? }`), or null. Pure. */
export function ambushTagFor(npcActor, roomContext) {
  const ctx = roomContext ?? {};
  for (const rule of AMBUSH_RULES) {
    if (!hasReaction(npcActor, rule.item)) continue;
    if (!rule.requires(ctx)) return null;
    return rule.kind === "web" ? { kind: "web", webTokenId: ctx.webFeatureTokenId } : { kind: rule.kind };
  }
  return null;
}

/** Room context for placement: a scene token flagged `webFeature` inside the
 * pixel rect `area` supplies `webFeatureTokenId`; `terrain` comes from the
 * placement's own flags (`flags[MODULE_ID].terrain`, set by whatever places
 * the room's terrain). Missing pieces simply mean no web/buried tag. Pure. */
export function ambushRoomContext({ tokens = [], area = null, extraFlags = null } = {}) {
  const inArea = (t) =>
    !area ||
    (t.x >= area.x && t.y >= area.y && t.x < area.x + area.width && t.y < area.y + area.height);
  const web = Array.from(tokens).find((t) => {
    const flag = t.getFlag?.(MODULE_ID, "webFeature") ?? t.flags?.[MODULE_ID]?.webFeature;
    return flag && inArea(t);
  });
  return {
    webFeatureTokenId: web?.id ?? null,
    terrain: extraFlags?.[MODULE_ID]?.terrain ?? null,
  };
}

/** #1393: `extraFlags` with the room's generated `terrain` merged under the
 * module id. An explicit terrain, or a null `terrain`, returns `extraFlags`
 * unchanged. Pure. */
export function withRoomTerrain(extraFlags, terrain) {
  if (!terrain || extraFlags?.[MODULE_ID]?.terrain != null) return extraFlags ?? null;
  return { ...(extraFlags ?? {}), [MODULE_ID]: { ...(extraFlags?.[MODULE_ID] ?? {}), terrain } };
}

/** #1393: whether `actor` holds the reviewed Spring upon Prey reaction (and so
 * wants a web in its room). */
export function needsWebFeature(actor) {
  return hasReaction(actor, RE_SPRING);
}

/** #1393: the prop actor behind a generated web token. */
export function buildWebFeatureActorData() {
  const img = "icons/svg/net.svg";
  return {
    name: "Web",
    type: "loot",
    img,
    prototypeToken: { name: "Web", texture: { src: img }, disposition: 0 },
    flags: { [MODULE_ID]: { webFeature: true } },
  };
}

/** #1393: token flags for a generated web: the encounter's flags plus
 * `webFeature` (token documents do not inherit actor flags). */
export function webFeatureTokenFlags(extraFlags) {
  return { ...(extraFlags ?? {}), [MODULE_ID]: { ...(extraFlags?.[MODULE_ID] ?? {}), webFeature: true } };
}

/** The ambush tag on a combatant's token (falling back to the combatant). */
export function readAmbushTag(combatant) {
  return (
    combatant?.token?.getFlag?.(MODULE_ID, AMBUSH_FLAG) ??
    combatant?.getFlag?.(MODULE_ID, AMBUSH_FLAG) ??
    null
  );
}

async function clearAmbushTag(combatant) {
  try {
    if (combatant.token?.unsetFlag) await combatant.token.unsetFlag(MODULE_ID, AMBUSH_FLAG);
    else await combatant.unsetFlag?.(MODULE_ID, AMBUSH_FLAG);
  } catch {
    // a stale/deleted token: nothing left to clear
  }
}

function rectPx(token, grid) {
  const w = (token?.width ?? 1) * grid;
  const h = (token?.height ?? 1) * grid;
  return { x: token?.x ?? 0, y: token?.y ?? 0, w, h };
}

const overlaps = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/**
 * Spring upon Prey / Rise Up. Runs after the combat exists and strictly
 * BEFORE any initiative is rolled. A tagged web/buried NPC whose trigger
 * footprint (the web token's, or its own for a buried ambusher) holds a party
 * token automatically notices that creature and moves toward it; its own
 * initiative is then rolled normally from the new position. The tag is
 * cleared whether or not it fired; a missing trigger token or any failure
 * leaves a normal start. Never throws.
 *
 * deps: { move(combat, combatant, targetCombatant, kind), chat(html), partyIds }
 */
export async function resolveAmbushReactions(combat, deps) {
  const fired = [];
  const scene = combat?.scene;
  const grid = scene?.grid?.size ?? 100;
  const combatants = Array.from(combat?.combatants ?? []);
  const partyCombatants = combatants.filter((c) => deps.partyIds?.has?.(c.actor?.id) && c.token && !c.isDefeated);
  for (const combatant of combatants) {
    const tag = readAmbushTag(combatant);
    if (!tag || (tag.kind !== "web" && tag.kind !== "buried")) continue;
    try {
      const triggerToken =
        tag.kind === "web"
          ? (scene?.tokens?.get?.(tag.webTokenId) ?? Array.from(scene?.tokens ?? []).find((t) => t.id === tag.webTokenId))
          : combatant.token;
      if (!triggerToken) continue;
      const zone = rectPx(triggerToken, grid);
      const victim = partyCombatants.find((p) => overlaps(rectPx(p.token, grid), zone));
      if (!victim) continue;
      await deps.move(combat, combatant, victim, tag.kind);
      await deps.chat?.(
        `<p><strong>${deps.esc ? deps.esc(combatant.name) : combatant.name}</strong> ${
          tag.kind === "web" ? "springs upon its prey from the web" : "rises up from the ground"
        } before initiative is rolled.</p>`,
      );
      fired.push({ combatantId: combatant.id, kind: tag.kind });
    } catch (err) {
      console.error(`${MODULE_ID} | #1026: ambush resolution failed for ${combatant?.id}:`, err?.message ?? err);
    } finally {
      await clearAmbushTag(combatant);
    }
  }
  return fired;
}

/** Hostile (non-party) combatants tagged `stealthInitiative` -- they roll
 * Stealth initiative instead of Perception. Pure. */
export function findStealthInitiativeNpcs(combatants, partyIds) {
  return Array.from(combatants ?? []).filter(
    (c) => !partyIds?.has?.(c.actor?.id) && readAmbushTag(c)?.kind === "stealthInitiative" && hasReaction(c.actor, RE_HOWL),
  );
}

/** Whether `actor` has an unspent All This Has Happened Before (daily
 * frequency read straight off the item's own PF2e `system.frequency`, #910).
 * Returns the item or null. */
export function anchoriteItem(actor) {
  const item = Array.from(actor?.items ?? []).find((i) => isReaction(i) && RE_ANCHORITE.test(i.name ?? ""));
  if (!item) return null;
  const uses = item.system?.frequency?.value;
  return typeof uses === "number" && uses > 0 ? item : null;
}

/** All This Has Happened Before: spends the daily use and returns
 * `{applied, bonus}`. The +4 circumstance bonus is added to the rolled
 * initiative total by the caller. */
export async function applyAnchoriteInitiativeBonus(combatant) {
  const item = anchoriteItem(combatant?.actor);
  if (!item) return { applied: false };
  await item.update({ "system.frequency.value": item.system.frequency.value - 1 });
  return { applied: true, bonus: ANCHORITE_BONUS };
}

/** The Quickened effect source (1 round; extra action only to Recall
 * Knowledge or Step, recorded in the flag). Tagged agentSelfEffect (#914) so
 * combat-end cleanup removes it. Pure. */
export function anchoriteQuickenedSource() {
  return {
    name: "Quickened (All This Has Happened Before)",
    type: "effect",
    img: "icons/svg/clockwork.svg",
    system: {
      description: {
        value: "<p>You are Quickened for 1 round, but can use the extra action only to Recall Knowledge or Step.</p>",
      },
      duration: { value: 1, unit: "rounds", expiry: "turn-start", sustained: false },
      rules: [{ key: "GrantItem", uuid: conditionItemUuid("quickened"), inMemoryOnly: true }],
      tokenIcon: { show: true },
      traits: { value: [] },
    },
    flags: { [MODULE_ID]: { agentSelfEffect: true, endsWithCombat: true, quickenedRestriction: ["recall-knowledge", "step"] } },
  };
}

/** Combat flag listing combatants whose +4 was applied this start. */
export const ANCHORITE_FLAG = "anchoriteBonus";

/**
 * After initiative is set for everyone: gives Quickened to each anchorite
 * whose +4 made it the first creature to act, then clears the record.
 * `combat.turns` must already be ordered (call after combat.startCombat()).
 * Never throws.
 */
export async function grantAnchoriteQuickened(combat, deps = {}) {
  const ids = combat?.getFlag?.(MODULE_ID, ANCHORITE_FLAG);
  if (!Array.isArray(ids) || !ids.length) return [];
  const granted = [];
  try {
    const first = combat.turns?.[0];
    for (const id of ids) {
      const combatant = combat.combatants?.get?.(id) ?? Array.from(combat.combatants ?? []).find((c) => c.id === id);
      if (!combatant?.actor || first?.id !== combatant.id) continue;
      await combatant.actor.createEmbeddedDocuments("Item", [anchoriteQuickenedSource()]);
      await deps.chat?.(
        `<p><strong>${deps.esc ? deps.esc(combatant.name) : combatant.name}</strong> recalls a past life and is Quickened for 1 round (the extra action only to Recall Knowledge or Step).</p>`,
      );
      granted.push(id);
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1026: anchorite Quickened failed:`, err?.message ?? err);
  } finally {
    await Promise.resolve(combat.unsetFlag?.(MODULE_ID, ANCHORITE_FLAG)).catch(() => {});
  }
  return granted;
}

/** The actor flag holding a creature's Warning Howl immunity. */
export const HOWL_IMMUNITY_FLAG = "howlImmunity";

/** Whether `actor` is still immune to Warning Howl. `immunity` is the stored
 * `{until}` (game clock) or `{combatId}` (no clock: once per combat). */
export function isHowlImmune(immunity, { now, combatId }) {
  if (!immunity) return false;
  if (typeof immunity.until === "number") return typeof now === "number" && now < immunity.until;
  return immunity.combatId != null && immunity.combatId === combatId;
}

/**
 * Warning Howl: every creature within 30 ft of `howler` (other than the
 * howler) attempts a DC 17 Will save; failure or critical failure ->
 * Frightened 1; each creature rolled for becomes immune to all hound
 * topiaries' Warning Howls for 1 hour (an already-immune creature is skipped,
 * and never rolls again). Frightened never stacks (deps.applyCondition keeps
 * the higher value). Returns `{ frightened, rolled, skipped }`.
 *
 * deps: { creatures, distanceFeet(howlerToken, token), rollWill(creature) ->
 *   outcome|null, applyCondition(actor, {slug, value}) -> boolean,
 *   getImmunity(creature), setImmunity(creature, value), now, combatId, chat }
 */
export async function executeWarningHowl(howler, deps) {
  let frightened = 0;
  let rolled = 0;
  let skipped = 0;
  for (const creature of deps.creatures) {
    if (creature === howler || creature.id === howler.id || creature.isDefeated) continue;
    if (!creature.token || !howler.token) continue;
    if (deps.distanceFeet(howler.token, creature.token) > HOWL_RANGE_FEET) continue;
    try {
      if (isHowlImmune(deps.getImmunity(creature), { now: deps.now, combatId: deps.combatId })) {
        skipped += 1;
        continue;
      }
      const outcome = await deps.rollWill(creature);
      rolled += 1;
      await deps.setImmunity(
        creature,
        typeof deps.now === "number" ? { until: deps.now + HOWL_IMMUNITY_SECONDS } : { combatId: deps.combatId },
      );
      if (outcome === "failure" || outcome === "criticalFailure") {
        if (await deps.applyCondition(creature.actor, { slug: "frightened", value: 1 })) frightened += 1;
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1026: Warning Howl against ${creature?.name} failed:`, err?.message ?? err);
    }
  }
  if (deps.chat) {
    const name = deps.esc ? deps.esc(howler.name) : howler.name;
    await deps.chat(
      `<p><strong>${name}</strong> shifts to life and howls silently (Warning Howl, DC ${HOWL_DC} Will): ${frightened} creature(s) Frightened 1.</p>`,
    );
  }
  return { frightened, rolled, skipped };
}

/**
 * #2051: the free actions that happen as a creature is "about to roll
 * initiative" (Read the Cards), run before the first initiative roll. Each
 * non-party combatant is offered the step in its own try; never throws.
 *
 * deps: { partyIds, readTheCards?(combatant) -> { performed } }
 */
export async function applyPreInitiativeActions(combat, combatants, deps) {
  const result = { used: [] };
  for (const combatant of deps?.readTheCards ? combatants : []) {
    if (deps.partyIds?.has?.(combatant.actor?.id)) continue;
    try {
      if ((await deps.readTheCards(combatant))?.performed) result.used.push(combatant.id);
    } catch (err) {
      console.error(`${MODULE_ID} | #2051: pre-initiative action failed for ${combatant?.id}:`, err?.message ?? err);
    }
  }
  return result;
}

/**
 * Wraps the initiative roll's own steps (called once every plain roll has been
 * made): (1) tagged `stealthInitiative` NPCs roll Stealth initiative and
 * howl; (2) each eligible anchorite spends its daily use and gains +4 to its
 * rolled initiative, recorded on the combat so Quickened can be decided once
 * the order is final. Never throws; with no eligible reactor it does nothing.
 *
 * deps: { rollStealth(actor) -> roll, howlDeps(howler), initiativeSpell?(combatant) -> { cast }, warningHoot?(combatant) -> { hooted }, livingFortification?(combatant) -> { performed } }
 */
export async function applyInitiativeReactions(combat, combatants, deps) {
  const result = { howlers: [], anchorites: [], attunements: [], diplomats: [], hoots: [], fortifications: [] };
  try {
    for (const howler of deps.stealthNpcs ?? []) {
      try {
        const roll = await deps.rollStealth(howler.actor);
        await combat.setMultipleInitiatives([
          { id: howler.id, value: Number(roll?.total ?? 0), statistic: "stealth" },
        ]);
        await executeWarningHowl(howler, deps.howlDeps(howler));
        result.howlers.push(howler.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #1026: Warning Howl initiative failed for ${howler?.id}:`, err?.message ?? err);
      } finally {
        await clearAmbushTag(howler);
      }
    }
    // #1980: a Totum Font attunes to the element that suits the opening positions (a free action at initiative).
    for (const combatant of deps.attunement ? combatants : []) {
      if (deps.partyIds?.has?.(combatant.actor?.id)) continue;
      try {
        if ((await deps.attunement(combatant))?.switched) result.attunements.push(combatant.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #1980: attunement at initiative failed for ${combatant?.id}:`, err?.message ?? err);
      }
    }
    // #1903: an ability that casts a spell when its creature rolls initiative (Diplomatic Solution).
    for (const combatant of deps.initiativeSpell ? combatants : []) {
      if (deps.partyIds?.has?.(combatant.actor?.id)) continue;
      try {
        if ((await deps.initiativeSpell(combatant))?.cast) result.diplomats.push(combatant.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #1903: initiative spell failed for ${combatant?.id}:`, err?.message ?? err);
      }
    }
    for (const combatant of combatants) {
      if (deps.partyIds?.has?.(combatant.actor?.id)) continue;
      const { applied, bonus } = await applyAnchoriteInitiativeBonus(combatant);
      if (!applied) continue;
      const current = Number(combatant.initiative ?? 0);
      await combat.setInitiative?.(combatant.id, current + bonus);
      result.anchorites.push(combatant.id);
    }
    if (result.anchorites.length) {
      const prior = combat.getFlag?.(MODULE_ID, ANCHORITE_FLAG) ?? [];
      await combat.setFlag?.(MODULE_ID, ANCHORITE_FLAG, [...new Set([...prior, ...result.anchorites])]);
    }
    // #2051: Warning Hoot (+1 circumstance to each ally's rolled initiative), after the anchorite's +4 so the larger bonus is kept.
    for (const combatant of deps.warningHoot ? combatants : []) {
      if (deps.partyIds?.has?.(combatant.actor?.id)) continue;
      try {
        if ((await deps.warningHoot(combatant))?.hooted) result.hoots.push(combatant.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #2051: Warning Hoot failed for ${combatant?.id}:`, err?.message ?? err);
      }
    }
    // #3319: Living Fortification ("You roll initiative"), for non-party creatures and AI-controlled party characters (never a player's).
    for (const combatant of deps.livingFortification ? combatants : []) {
      if (deps.partyIds?.has?.(combatant.actor?.id) && combatant.getFlag?.(MODULE_ID, "agentControlled") !== true) continue;
      try {
        if ((await deps.livingFortification(combatant))?.performed) result.fortifications.push(combatant.id);
      } catch (err) {
        console.error(`${MODULE_ID} | #3319: Living Fortification failed for ${combatant?.id}:`, err?.message ?? err);
      }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #1026: initiative reactions failed:`, err?.message ?? err);
  }
  return result;
}
