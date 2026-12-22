/**
 * #987: executors for the custom save-ability outcome kinds parsed by
 * npc-save-outcome-parse.mjs. Built as PF2e effect items with rule elements
 * wherever the system can express the outcome (FlatModifier with
 * removeAfterRoll, RollTwice, DamageAlteration, Resistance/Weakness/
 * Immunity), and as marker effects the module's turn hooks
 * (save-outcome-hooks.mjs) act on where it cannot (wasted/restricted
 * actions, suffocation). Forced movement and chat reporting are injected by
 * the caller (dungeon-combat.mjs), so this file imports no other module code.
 *
 * #1609: chosenSkillPair (Steal Knowledge) pairs a target penalty with an actor bonus.
 * #1612: unveilSecret (Unveil Secret) creates the marker effect that locks Frightened (unveil-secret.mjs).
 * #1663: flashWeb (Flash Web) creates the marker effect that locks Sickened until an Escape (flash-web.mjs).
 * #1664: cantSpeak (Steal Breath) creates the marker effect that stops speech for 1 minute (steal-breath.mjs).
 * #1610: destroyLiquids (Corrupt Water) only QUEUES the target's at-risk items
 * (ctx.queueDestruction); the GM-confirmed dialog is the sole deleter.
 *
 * Every effect created here is tagged `agentSelfEffect` (#914) so an
 * unlimited-duration one is removed at combat end; the one exception is a
 * memory-loss marker, which outlives the fight on purpose.
 */

import { createCopiesOnEachSegment, troopHasCondition } from "./troop-segments.mjs"; // #3445
import { describeOutcomeEffect } from "./npc-save-outcome-parse.mjs";
import { SUFFOCATION_BASE_DC, maxAirRounds, extensionFactor } from "./breath-math.mjs";

export { SUFFOCATION_BASE_DC };
import { buildCurseRecord, applyCurseTokenFilter } from "./curse.mjs";
import { applyExposure } from "./afflictions.mjs";
import { atRiskItems } from "./liquid-items.mjs";
import { applyUnveilSecret } from "./unveil-secret.mjs";
import { applyFlashWeb } from "./flash-web.mjs";
import { applyStealBreath } from "./steal-breath.mjs";
import { applySpellEffects } from "./npc-spell-outcome.mjs";
import { applyControlOutcome } from "./controlled-creature.mjs"; // #3290: Dominate's control effect (a leaf)
import { withEndsWithCombat, withModuleEndsWithCombat } from "./combat-scoped-effect.mjs"; // #2878, #2905
import { selectChoice } from "./feat-effect-choices.mjs"; // #1761: a granted effect's preset ChoiceSet

const MODULE_ID = "pf2e-dungeon-crawl";
const REMAINING_AIR_PACK = "pf2e.other-effects";
const REMAINING_AIR_NAME = "Effect: Remaining Air";

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/** A numeric duration as the system's effect duration. It counts from the
 * NPC's own turn and ends at the start of its turn ("turn-start" expiry with
 * the NPC as the effect's origin), like the system's own bestiary effects. */
export function timedEffectDuration(durationSeconds) {
  if (durationSeconds == null) return { value: -1, unit: "unlimited", expiry: null, sustained: false };
  for (const [unit, seconds] of [["days", 86400], ["hours", 3600], ["minutes", 60]]) {
    if (durationSeconds % seconds === 0) return { value: durationSeconds / seconds, unit, expiry: "turn-start", sustained: false };
  }
  return { value: Math.max(1, Math.ceil(durationSeconds / 6)), unit: "rounds", expiry: "turn-start", sustained: false };
}

/** "1 hour", "2 minutes", "6 seconds": a duration for the GM-facing whispers. */
function durationWords(seconds) {
  for (const [unit, size] of [["day", 86400], ["hour", 3600], ["minute", 60]]) {
    if (seconds % size === 0) return `${seconds / size} ${unit}${seconds / size === 1 ? "" : "s"}`;
  }
  return `${seconds} second${seconds === 1 ? "" : "s"}`;
}

/**
 * Creates one effect item on `target` carrying `rules` (an array of rule
 * elements), the NPC `combatant`'s ability `item` as its origin.
 * `durationSeconds: null` is an unlimited duration. Shared with
 * applyTimedPenalty (#935), whose one-FlatModifier-per-selector shape is a
 * special case. Throws on a failed creation (the caller reports it).
 */
export async function createTimedEffectFromRules(
  combatant,
  item,
  target,
  rules,
  durationSeconds,
  { name = null, img = null, description = null, flags = null, slug = null } = {},
) {
  const source = {
    name: name ?? `${item?.name ?? "NPC ability"} (effect)`,
    type: "effect",
    img: img ?? item?.img ?? "icons/svg/downgrade.svg",
    system: {
      description: { value: description ?? `<p>From ${esc(item?.name ?? "an NPC ability")}.</p>` },
      ...(slug ? { slug } : {}),
      duration: timedEffectDuration(durationSeconds),
      level: { value: combatant.actor?.level ?? 0 },
      rules,
      tokenIcon: { show: true },
      traits: { value: [] },
      context: {
        origin: {
          actor: combatant.actor?.uuid ?? null,
          token: combatant.token?.uuid ?? null,
          item: item?.uuid ?? null,
          spellcasting: null,
          rollOptions: [],
        },
        target: { actor: target.actor?.uuid ?? null, token: target.token?.uuid ?? null },
        roll: null,
      },
    },
    flags: flags ?? { [MODULE_ID]: { npcAbilityPenalty: true } },
  };
  // #1077: the created effect is returned so a caller can record its uuid.
  // #2878: an agent-tagged effect; #2905: an NPC ability penalty on a target (`npcAbilityPenalty`, no agent tag) ends with the combat too
  const flagged = source.flags?.[MODULE_ID]?.npcAbilityPenalty === true ? withModuleEndsWithCombat(source) : withEndsWithCombat(source);
  const [created] = (await createCopiesOnEachSegment(target, flagged)).created ?? []; // #3445: every segment of a troop target
  return created ?? null;
}

const SELECTOR_LABELS = { "saving-throw": "saving throw", "attack-roll": "attack roll", "skill-check": "skill check", all: "check" };
const noteHtml = (effect) => (effect.note ? `<p>Restriction not enforced by the module: ${esc(effect.note)}.</p>` : "");

/** Roll option an NPC carries (`self:` form) once it has used a deity-servant
 * ability, so a save against its divine effects can test `origin:servant-of:<deity>`. */
export const servantMarker = (deity) => `servant-of:${deity}`;

/** The rule-element predicate: the effect-trait predicate plus, for "from a
 * <servant> of X or worshipper of X", an origin test. PF2e exposes a
 * worshipper as `origin:deity:slug:X`; a servant NPC has no deity item, so it
 * is the module's own marker. Anything else stays a GM note. */
export function predicateFor(effect) {
  const parts = [...(effect.predicate ?? [])];
  if (effect.originDeity) parts.push({ or: [`origin:deity:slug:${effect.originDeity}`, `origin:${servantMarker(effect.originDeity)}`] });
  return parts.length ? { predicate: parts } : {};
}

/** Marks the acting NPC as a servant of `deity` (a persistent `self:` roll
 * option pf2e merges into its roll options). */
async function markServant(actor, deity) {
  const key = `self:${servantMarker(deity)}`;
  if (!actor?.update || actor.flags?.pf2e?.rollOptions?.all?.[key]) return;
  await actor.update({ [`flags.pf2e.rollOptions.all.${key}`]: true });
}

/** The rule elements, name, duration and description of one rule-element
 * outcome kind (pure; `null` for a kind that is not rule-element based). */
export function buildRuleElementOutcome(effect, item, ctx = null) {
  const abilityName = item?.name ?? "NPC ability";
  switch (effect.kind) {
    case "nextRollModifier":
      return {
        name: `${abilityName} (next ${SELECTOR_LABELS[effect.selector] ?? effect.selector})`,
        durationSeconds: effect.windowSeconds ?? null,
        rules: [
          {
            key: "FlatModifier",
            selector: effect.selector,
            type: effect.type,
            value: effect.value,
            // Consumed by the first roll it applies to, not every roll.
            removeAfterRoll: true,
            ...predicateFor(effect),
          },
        ],
        description: `<p>${effect.value} ${effect.type} penalty to the next ${SELECTOR_LABELS[effect.selector] ?? effect.selector}, from ${esc(abilityName)}.</p>${noteHtml(effect)}`,
      };
    case "rollTwiceModifier":
      return {
        name: `${abilityName} (roll twice)`,
        durationSeconds: effect.windowSeconds ?? null,
        rules: [
          {
            key: "RollTwice",
            selector: [effect.selector],
            keep: effect.mode === "worse" ? "lower" : "higher",
            // The system's RollTwice removes itself after a roll when this
            // is left unset, so the all-saves scope must say false.
            removeAfterRoll: effect.scope === "nextOne",
            ...predicateFor(effect),
          },
        ],
        description: `<p>${effect.scope === "nextOne" ? "The next" : "Every"} ${SELECTOR_LABELS[effect.selector] ?? effect.selector} rolls twice and takes the ${effect.mode === "worse" ? "worse" : "better"} result, from ${esc(abilityName)}.</p>${noteHtml(effect)}`,
      };
    case "damageTypeCurse":
      return {
        name: `${abilityName} (cursed: ${effect.to} damage)`,
        durationSeconds: effect.durationSeconds,
        rules: [{ key: "DamageAlteration", selectors: ["damage"], mode: "override", property: "damage-type", value: effect.to }],
        description: `<p>Cursed: any damage this creature would deal becomes ${effect.to} damage, regardless of the original damage type.${effect.suppressible ? " It can temporarily suppress the curse for 1 round as an action." : ""}</p>`,
        flags: {
          saveOutcome: { kind: "damageTypeCurse", suppressible: effect.suppressible === true },
          // #1096: the counteract level/DC, suppression state and removal rules.
          curse: buildCurseRecord({
            sourceAbility: abilityName,
            actor: ctx?.combatant?.actor,
            dc: ctx?.dc ?? null,
            suppressible: effect.suppressible === true,
          }),
        },
      };
    case "traitEdit":
      return {
        name: `${abilityName} (${[...effect.resistances.map((r) => `resistance ${r.type}`), ...effect.weaknesses.map((r) => `weakness ${r.type}`), ...effect.immunities.map((r) => `immune ${r.type}`)].join(", ")})`,
        durationSeconds: effect.durationSeconds,
        rules: [
          ...effect.resistances.map((r) => ({ key: "Resistance", type: r.type, value: r.value, ...(r.exceptions?.length ? { exceptions: r.exceptions } : {}) })),
          ...effect.weaknesses.map((r) => ({ key: "Weakness", type: r.type, value: r.value })),
          ...effect.immunities.map((r) => ({ key: "Immunity", type: r.type })),
        ],
        description: `<p>${esc(describeOutcomeEffect(effect))}, from ${esc(abilityName)}.</p>`,
      };
    default:
      return null;
  }
}

const hasAgentFlags = (extra = {}) => ({ [MODULE_ID]: { agentSelfEffect: true, ...extra } });

async function createRuleElementEffect(ctx, effect) {
  const built = buildRuleElementOutcome(effect, ctx.item, ctx);
  if (effect.originDeity) await markServant(ctx.combatant?.actor, effect.originDeity);
  const created = await createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, built.rules, built.durationSeconds, {
    name: built.name,
    description: built.description,
    flags: hasAgentFlags(built.flags ?? {}),
  });
  // #1096: a curse gets its action card (suppress / counteract / Wish).
  if (created && built.flags?.curse && ctx.curseApplied) {
    try {
      await ctx.curseApplied(created, ctx.target);
    } catch (err) {
      console.error(`${MODULE_ID} | #1096: curse follow-up failed:`, err?.message);
    }
  }
  return describeOutcomeEffect(effect);
}

/** Effects on `actor` the module tracks for a custom outcome kind. */
export function findSaveOutcomeEffects(actor, kind) {
  return (actor?.itemTypes?.effect ?? []).filter((e) => e.flags?.[MODULE_ID]?.saveOutcome?.kind === kind);
}

/** Starts suffocation: Unconscious plus a tracking marker whose own turn-end
 * check (save-outcome-hooks.mjs) escalates DC and damage together. An
 * existing marker is kept (suffocation does not restart). */
export async function startSuffocating(ctx, escape = null) {
  const actor = ctx.target.actor;
  if (findSaveOutcomeEffects(actor, "suffocating").length) return "already suffocating";
  if (!troopHasCondition(actor, "unconscious")) await actor.increaseCondition("unconscious");
  const abilityName = ctx.item?.name ?? "suffocation";
  await createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [], null, {
    name: `Suffocating (${abilityName})`,
    description:
      "<p>Suffocating: at the end of each of its turns, a Fortitude save (DC 20, +5 on each later check); a failure deals 1d10 damage (+1d10 on each later check), a critical failure is death.</p>",
    flags: hasAgentFlags({ saveOutcome: { kind: "suffocating", checks: 0, escape: escape ? { save: escape.save, dc: escape.dc ?? ctx.dc ?? null } : null } }),
  });
  return "suffocating";
}

/** Creates the system's own `Effect: Remaining Air` on the target at
 * `5 + Constitution modifier` rounds (x25 with Breath Control; #1095), unless it already tracks air. Throws when the item cannot be
 * found in the compendium. */
async function ensureRemainingAir(ctx, { whileGrabbed = false } = {}) {
  const made = await createRemainingAir(ctx.target.actor, { whileGrabbed });
  return made.created ? `holding its breath (${made.rounds} rounds of air)` : made.reason;
}

/** #1201: the body of ensureRemainingAir for a caller with only an actor.
 * `submerged` marks the effect as created by a submerged Region (so leaving the
 * Region removes it, and a Drown effect is never touched). Returns
 * `{ created, rounds }` or `{ created: false, reason }` when air is already
 * tracked; throws when the item cannot be found in the compendium. */
export async function createRemainingAir(actor, { whileGrabbed = false, submerged = false } = {}) {
  if (findSaveOutcomeEffects(actor, "remainingAir").length) return { created: false, reason: "already holding its breath" };
  const pack = globalThis.game?.packs?.get(REMAINING_AIR_PACK);
  const entry = pack?.index?.find?.((e) => e.name === REMAINING_AIR_NAME);
  const doc = entry ? await pack.getDocument(entry._id) : null;
  if (!doc) throw new Error(`${REMAINING_AIR_NAME} is not in ${REMAINING_AIR_PACK}`);
  const conMod = actor.abilities?.con?.mod ?? actor.system?.abilities?.con?.mod ?? 0;
  const rounds = maxAirRounds({ conMod, extensionFactor: extensionFactor(actor) });
  const source = doc.toObject();
  source._id = null;
  source.system.badge = { ...(source.system.badge ?? {}), type: "counter", value: rounds, max: rounds };
  source.flags = {
    ...(source.flags ?? {}),
    [MODULE_ID]: { agentSelfEffect: true, saveOutcome: { kind: "remainingAir", whileGrabbed, ...(submerged ? { submerged: true } : {}) } },
  };
  await actor.createEmbeddedDocuments("Item", [source]);
  return { created: true, rounds };
}

async function applyBreath(ctx, effect) {
  const parts = [];
  if (effect.holdBreath) parts.push(await ensureRemainingAir(ctx, { whileGrabbed: effect.whileGrabbed === true }));
  if (effect.suffocating) parts.push(await startSuffocating(ctx, effect.escape));
  else if (effect.escape && !effect.holdBreath) parts.push("escape noted");
  return parts.join(", ") || describeOutcomeEffect(effect);
}

const actorHasTrait = (actor, trait) => {
  const traits = actor?.traits instanceof Set ? actor.traits : new Set(actor?.system?.traits?.value ?? []);
  return traits.has(trait);
};

/**
 * #1096: a curse whose effect is unmodeled traits (Curse of Darkness): a
 * granted item (Light Blindness), a grayscale token and an unlimited
 * duration, recorded in one curse effect so removing it undoes all of it.
 * The granted item and the token filter are best effort: if either cannot be
 * applied the curse still lands and the GM is told.
 */
async function applyTraitCurse(ctx, effect) {
  const actor = ctx.target.actor;
  const abilityName = ctx.item?.name ?? "Curse";
  const wish = effect.wishIfTargetTrait ? actorHasTrait(actor, effect.wishIfTargetTrait) : false;
  const record = buildCurseRecord({
    sourceAbility: abilityName,
    actor: ctx.combatant?.actor,
    dc: ctx.dc ?? null,
    removableOnlyBy: wish ? "wish" : null,
  });
  record.tokenFilter = effect.tokenFilter ?? null;
  const targetName = ctx.target.name ?? actor.name ?? "The creature";

  let granted = null;
  if (effect.grantsItem?.uuid) {
    try {
      const doc = await (ctx.fromUuid ?? globalThis.fromUuid)(effect.grantsItem.uuid);
      if (typeof doc?.toObject !== "function") throw new Error(`${effect.grantsItem.uuid} not found`);
      const source = doc.toObject();
      delete source._id;
      const [made] = (await actor.createEmbeddedDocuments("Item", [source])) ?? [];
      granted = made ?? null;
      if (made?.id) record.grantedItemIds = [made.id];
    } catch (err) {
      console.error(`${MODULE_ID} | #1096: granting ${effect.grantsItem.name ?? "the item"} failed:`, err?.message);
      await ctx.whisper?.(`<p>${esc(abilityName)}: could not give <strong>${esc(targetName)}</strong> ${esc(effect.grantsItem.name ?? "the granted item")} (${esc(err?.message)}): add it by hand. The curse still applies.</p>`);
    }
  }

  const traitLines = [
    effect.grantsItem?.name ? `The creature gains ${esc(effect.grantsItem.name)}.` : null,
    effect.tokenFilter === "grayscale" ? "Its coloration turns to washed out shades of gray, along with all equipment it carries, wields, or wears." : null,
    "These effects have an unlimited duration.",
    wish ? "The curse can't be removed short of a Wish ritual or similar powerful magic." : null,
  ].filter(Boolean);
  let created;
  try {
    created = await createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [], effect.durationSeconds ?? null, {
      name: `${abilityName} (cursed)`,
      description: `<p>${traitLines.join(" ")}</p>`,
      flags: hasAgentFlags({ saveOutcome: { kind: "traitCurse" }, curse: record }),
    });
  } catch (err) {
    // Nothing keeps the granted item without its curse effect: take it back.
    if (granted?.id) await actor.deleteEmbeddedDocuments("Item", [granted.id]).catch(() => {});
    throw err;
  }

  if (effect.tokenFilter) {
    const ok = await applyCurseTokenFilter(actor, effect.tokenFilter, ctx.target.token);
    if (!ok) await ctx.whisper?.(`<p>${esc(abilityName)}: could not wash <strong>${esc(targetName)}</strong>'s token out to gray: adjust it by hand. The curse still applies.</p>`);
  }
  if (created && ctx.curseApplied) {
    try {
      await ctx.curseApplied(created, ctx.target);
    } catch (err) {
      console.error(`${MODULE_ID} | #1096: curse follow-up failed:`, err?.message);
    }
  }
  return describeOutcomeEffect(effect) + (wish ? " (Wish only)" : "");
}

/**
 * #1102: a compendium effect item granted as the outcome (Mark Target's
 * "Effect: Venator's Mark"), with the acting NPC as its origin so the system's
 * own `origin:` predicates read the right creature. `ctx.effectFlags` is
 * merged into the module flags (the sustaining source/ability) and
 * `ctx.effectCreated(effect)` receives the created item. The target already
 * carrying the effect from the same origin is left alone.
 */
async function applyGrantEffect(ctx, effect) {
  const actor = ctx.target.actor;
  const originUuid = ctx.combatant?.actor?.uuid ?? null;
  const already = (actor?.itemTypes?.effect ?? []).some(
    (e) => e.name === effect.name && (e.system?.context?.origin?.actor ?? null) === originUuid,
  );
  if (already) return `${describeOutcomeEffect(effect)} (already)`;
  const doc = await (ctx.fromUuid ?? globalThis.fromUuid)(effect.uuid);
  if (typeof doc?.toObject !== "function") throw new Error(`${effect.name ?? effect.uuid} not found`);
  let source = doc.toObject();
  delete source._id;
  // #1761: `effect.preset` ({ flag, value }) answers the effect's own ChoiceSet so the system never prompts (Remember,
  // You're Under Oath's -2 / -4 Lie penalty); the pack's rules read the selection from flags.system as well.
  if (effect.preset) {
    const index = (source.system?.rules ?? []).findIndex((r) => r?.key === "ChoiceSet" && r.flag === effect.preset.flag);
    const legal = index >= 0 && (source.system.rules[index].choices ?? []).some((c) => c?.value === effect.preset.value);
    const preset = legal ? selectChoice(source, index, effect.preset.value) : null;
    if (!preset) throw new Error(`${effect.name ?? effect.uuid}: ${effect.preset.flag} ${effect.preset.value} is not one of its ChoiceSet options`);
    source = { ...preset, flags: { ...preset.flags, system: { ...preset.flags?.system, rulesSelections: { ...preset.flags?.system?.rulesSelections, [effect.preset.flag]: effect.preset.value } } } };
  }
  // #1903: a linkedEffect states its own duration; a plain grantEffect keeps the pack item's.
  if (ctx.effectDurationSeconds != null) source.system = { ...source.system, duration: timedEffectDuration(ctx.effectDurationSeconds) };
  source.flags = {
    ...source.flags,
    [MODULE_ID]: { ...source.flags?.[MODULE_ID], agentSelfEffect: true, saveOutcome: { kind: "grantEffect" }, ...(ctx.effectFlags ?? {}) },
  };
  source.system = {
    ...source.system,
    context: {
      origin: { actor: originUuid, token: ctx.combatant?.token?.uuid ?? null, item: ctx.item?.uuid ?? null, spellcasting: null, rollOptions: [] },
      target: { actor: actor?.uuid ?? null, token: ctx.target?.token?.uuid ?? null },
      roll: null,
    },
  };
  const [created] = (await actor.createEmbeddedDocuments("Item", [withEndsWithCombat(source)])) ?? []; // #2878
  if (created) ctx.effectCreated?.(created);
  return describeOutcomeEffect(effect);
}

/** Marker effects for the outcomes the turn hooks enforce. */
async function createMarker(ctx, label, saveOutcome) {
  await createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [], null, {
    name: `${ctx.item?.name ?? "NPC ability"}: ${label}`,
    description: `<p>${esc(label)}, from ${esc(ctx.item?.name ?? "an NPC ability")}. Enforced at the start of the creature's next turn.</p>`,
    flags: hasAgentFlags({ saveOutcome }),
  });
}

/** #1097: the effect a failed Focus Beauty leaves ("affected as if by the
 * aura"). It carries the source so the queen's next Focus Beauty can tell the
 * target was already affected (aura-linked-save.mjs `isAuraEffectFrom`). */
async function applyAuraMarker(ctx, effect) {
  const source = ctx.combatant;
  await createTimedEffectFromRules(source, ctx.item, ctx.target, [], effect.durationSeconds ?? null, {
    name: `Nymph's Beauty (${source?.name ?? source?.actor?.name ?? "queen"})`,
    description: `<p>Affected by ${esc(source?.name ?? "the nymph queen")}'s nymph's beauty aura. A failed Focus Beauty against it now has a greater effect.</p>`,
    flags: hasAgentFlags({
      saveOutcome: { kind: "auraMarker" },
      auraSlug: effect.auraSlug,
      auraSourceTokenUuid: source?.token?.uuid ?? null,
      auraSourceActorUuid: source?.actor?.uuid ?? null,
    }),
  });
  return describeOutcomeEffect(effect);
}

/** #1609: the 16 core skills Steal Knowledge may pick (Lore excluded). */
const CORE_SKILLS = Object.freeze([
  "acrobatics", "arcana", "athletics", "crafting", "deception", "diplomacy", "intimidation", "medicine",
  "nature", "occultism", "performance", "religion", "society", "stealth", "survival", "thievery",
]);

/** #1609: the target's highest-modifier core skill slug (ties alphabetical
 * by slug; Lore and any other key ignored; non-finite mods skipped), or null.
 * `skills` is `{ [slug]: { mod } }` (the actor's displayed modifiers). */
export function pickTargetSkill(skills) {
  let best = null;
  let bestMod = -Infinity;
  for (const slug of CORE_SKILLS) { // alphabetical, so a strict > keeps the first of a tie
    const mod = skills?.[slug]?.mod;
    if (!Number.isFinite(mod)) continue;
    if (mod > bestMod) {
      best = slug;
      bestMod = mod;
    }
  }
  return best;
}

const stealKnowledgeOf = (e) => e?.flags?.[MODULE_ID]?.stealKnowledge ?? null;
const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * #1609: Steal Knowledge. Picks the target's highest-modifier core skill and
 * creates paired 1-minute status effects: -magnitude on the target and
 * +magnitude on the acting dragon, both for that skill and sharing a `useId`
 * so they are removed together (removeStealKnowledgePartner). A repeat use
 * for the same dragon + target + skill replaces the earlier pair. Throws when
 * a creation fails (the target's half is taken back first).
 */
export async function applyChosenSkillPair(ctx, effect) {
  const targetActor = ctx.target?.actor;
  const sourceActor = ctx.combatant?.actor;
  const skill = pickTargetSkill(targetActor?.skills);
  if (!skill) return "Steal Knowledge: no skill to affect";
  const label = capitalize(skill);
  const magnitude = effect.magnitude;
  const sourceTokenId = ctx.combatant?.token?.id ?? null;
  const targetTokenId = ctx.target?.token?.id ?? null;

  // A repeat use replaces the earlier pair for the same dragon, target and skill.
  for (const actor of [targetActor, sourceActor]) {
    const stale = (actor?.itemTypes?.effect ?? []).filter((e) => {
      const sk = stealKnowledgeOf(e);
      return sk && sk.sourceTokenId === sourceTokenId && sk.targetTokenId === targetTokenId && sk.skill === skill;
    });
    if (stale.length) await actor.deleteEmbeddedDocuments("Item", stale.map((e) => e.id));
  }

  const useId = globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2, 10);
  const name = `Steal Knowledge (${label})`;
  const make = (role, value, who, text) =>
    createTimedEffectFromRules(ctx.combatant, ctx.item, who, [{ key: "FlatModifier", selector: skill, type: "status", value, label: name }], effect.durationSeconds ?? 60, {
      name,
      description: `<p>${esc(text)}</p>`,
      flags: hasAgentFlags({
        saveOutcome: { kind: "chosenSkillPair" },
        stealKnowledge: { useId, role, sourceTokenId, targetTokenId, sourceActorUuid: sourceActor?.uuid ?? null, targetActorUuid: targetActor?.uuid ?? null, skill },
      }),
    });
  const onTarget = await make("target", -magnitude, ctx.target, `-${magnitude} status penalty to checks using ${label}, from ${ctx.item?.name ?? "Steal Knowledge"}.`);
  try {
    await make("source", magnitude, { actor: sourceActor, token: ctx.combatant?.token }, `+${magnitude} status bonus to checks using ${label}, from ${ctx.item?.name ?? "Steal Knowledge"}.`);
  } catch (err) {
    // All or nothing: the penalty is not left without its matching bonus.
    if (onTarget?.id) await targetActor.deleteEmbeddedDocuments("Item", [onTarget.id]).catch(() => {});
    throw err;
  }
  return describeOutcomeEffect({ ...effect, skill });
}

/**
 * #1609: when one half of a Steal Knowledge pair is deleted early (the target
 * dies, the GM removes it, expiry), deletes its partner (same `useId`) on the
 * other actor. `deps.fromUuid` resolves an actor uuid. Never throws; false
 * when the effect is not a pair half, or its partner is already gone. The
 * partner's own deleteItem hook finds nothing left, so the removal ends there.
 */
export async function removeStealKnowledgePartner(effect, { fromUuid = globalThis.fromUuid } = {}) {
  try {
    const sk = stealKnowledgeOf(effect);
    if (!sk?.useId) return false;
    // Each half records both owners: its own context.target is only itself.
    const ownerUuid = sk.role === "target" ? sk.sourceActorUuid : sk.targetActorUuid;
    if (!ownerUuid) return false;
    const owner = await fromUuid(ownerUuid);
    const partner = (owner?.itemTypes?.effect ?? []).find((e) => e.id !== effect.id && stealKnowledgeOf(e)?.useId === sk.useId);
    if (!partner) return false;
    await partner.delete();
    return true;
  } catch (err) {
    console.warn(`${MODULE_ID} | #1609: removing the Steal Knowledge partner failed:`, err?.message);
    return false;
  }
}

async function applyOne(ctx, effect) {
  switch (effect.kind) {
    case "chosenSkillPair":
      return applyChosenSkillPair(ctx, effect);
    case "auraMarker":
      return applyAuraMarker(ctx, effect);
    case "unveilSecret":
      await applyUnveilSecret(ctx, effect, { createEffect: createTimedEffectFromRules });
      return describeOutcomeEffect(effect);
    case "cantSpeak":
      await applyStealBreath(ctx, effect, { createEffect: createTimedEffectFromRules });
      return describeOutcomeEffect(effect);
    case "flashWeb":
      await applyFlashWeb(ctx, effect, { createEffect: createTimedEffectFromRules });
      return describeOutcomeEffect(effect);
    case "linkedEffect": {
      // #1903: a Compendium effect applied as a spell degree's outcome (Calm's
      // -1 attack penalty), through the grantEffect path, stamped with the
      // source and the spell so the break rule can find it again.
      const spell = effect.spell ?? null;
      return applyGrantEffect(
        {
          ...ctx,
          effectDurationSeconds: effect.durationSeconds ?? null,
          effectFlags: {
            saveOutcome: {
              kind: "linkedEffect",
              sourceActorUuid: ctx.combatant?.actor?.uuid ?? null,
              sourceTokenId: ctx.combatant?.token?.id ?? null,
              sourceTokenUuid: ctx.combatant?.token?.uuid ?? null,
              ...(spell ? { spell: spell.spell, via: spell.via, rank: spell.rank, counteractDC: spell.counteractDC, counteractRank: spell.counteractRank, counteractLevel: spell.counteractLevel } : {}),
            },
          },
        },
        effect,
      );
    }
    case "hostileActionBlock": {
      // Enforcement is the GM's for the aura-linked kind. #1105: a Charm marker
      // (effect.spell) also carries the source token, how it ends and the
      // counteract DC/rank, so the module's hooks and #1096's counteract read it.
      const sourceName = ctx.combatant?.name ?? "the source";
      const spell = effect.spell ?? null;
      const created = await createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [], effect.durationSeconds ?? null, {
        name: spell ? `${spell.name}: ${effect.scope === "all" ? "no hostile actions" : `no hostile actions against ${sourceName}`}` : `${ctx.item?.name ?? "NPC ability"}: no hostile actions against ${sourceName}`,
        description: spell && effect.scope === "all"
          ? `<p>${esc(effect.note ?? "Can't use hostile actions.")} (${esc(spell.name)}, from ${esc(ctx.item?.name ?? "an NPC ability")}).</p>`
          : spell
          ? `<p>${esc(effect.note ?? `Can't use hostile actions against ${sourceName}.`)} Can't use hostile actions against ${esc(sourceName)} (${esc(spell.name)}, from ${esc(ctx.item?.name ?? "an NPC ability")}).</p>`
          : `<p>Can't use hostile actions against ${esc(sourceName)} (not enforced by the module), from ${esc(ctx.item?.name ?? "an NPC ability")}.</p>`,
        flags: hasAgentFlags({
          saveOutcome: {
            kind: "hostileActionBlock",
            sourceActorUuid: ctx.combatant?.actor?.uuid ?? null,
            sourceTokenId: ctx.combatant?.token?.id ?? null,
            sourceTokenUuid: ctx.combatant?.token?.uuid ?? null,
            ...(effect.endsOn ? { endsOn: effect.endsOn } : {}),
            ...(effect.scope ? { scope: effect.scope } : {}),
            ...(spell ? { spell: spell.spell, via: spell.via, rank: spell.rank, counteractDC: spell.counteractDC, counteractRank: spell.counteractRank, counteractLevel: spell.counteractLevel } : {}),
          },
        }),
      });
      if (spell && created) ctx.effectCreated?.(created);
      return describeOutcomeEffect(effect);
    }
    case "control": {
      // #3290: a spell degree's Controlled outcome (Dominate): the controlled-creature record (controlled-creature.mjs). The re-save is the
      // ability's own DC; with no DC there is nothing to roll, so it fails closed ("apply by hand") instead of an unrecorded permanent control.
      const c = effect.control ?? {};
      const resave = c.resave ? { save: c.resave.save, dc: ctx.dc, traits: [...new Set([...(c.resave.traits ?? []), ...(ctx.item?.system?.traits?.value ?? [])])] } : null;
      if (resave && !Number.isInteger(resave.dc)) throw new Error("no save DC for the new save: apply the control by hand");
      const combat = ctx.combat ?? ctx.combatant?.parent ?? ctx.combatant?.combat ?? null;
      const line = await applyControlOutcome(combat, ctx.combatant, ctx.target, ctx.item, { key: effect.spell?.spell, kind: c.kind, resave, orderPrompt: !c.resave && c.resaveOnCritFail === false });
      if (!line) throw new Error("the control could not be recorded: apply it by hand");
      return line;
    }
    case "untilVisionRestored":
      // Unlimited and not agent-tagged: the blindness outlives the fight
      // until the GM removes it (or the source Dismisses it).
      const created = await createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [], null, {
        name: `${ctx.item?.name ?? "NPC ability"}: blinded until vision is restored`,
        description: `<p>Effectively blinded until its vision is restored with sound body or a similar effect, from ${esc(ctx.item?.name ?? "an NPC ability")}. The GM removes it.</p>`,
        flags: {
          [MODULE_ID]: {
            saveOutcome: { kind: "untilVisionRestored" },
            ...(effect.dismissible
              ? { dismissible: { sourceActorUuid: ctx.combatant?.actor?.uuid ?? null, sourceTokenUuid: ctx.combatant?.token?.uuid ?? null, conditions: ["blinded"] } }
              : {}),
          },
        },
      });
      if (created && effect.dismissible) await ctx.dismissibleApplied?.(created, ctx.target);
      return describeOutcomeEffect(effect);
    case "nextRollModifier":
    case "rollTwiceModifier":
    case "damageTypeCurse":
    case "traitEdit":
      return createRuleElementEffect(ctx, effect);
    case "wasteActions":
      await createMarker(ctx, `waste ${effect.n} action${effect.n === 1 ? "" : "s"}`, { kind: "wasteActions", n: effect.n });
      return describeOutcomeEffect(effect);
    case "restrictActions": {
      const only = effect.onlyActions[0];
      await createMarker(ctx, `only action: ${only.save} save`, {
        kind: "restrictActions",
        save: only.save,
        dc: only.dc ?? ctx.dc ?? null,
        abilityName: ctx.item?.name ?? "the ability",
        endsOn: effect.endsOn,
        restricts: ["action"],
      });
      return describeOutcomeEffect(effect);
    }
    case "forcedMove":
      return ctx.forcedMove ? ctx.forcedMove(effect) : `${describeOutcomeEffect(effect)} (apply by hand)`;
    case "breath":
      return applyBreath(ctx, effect);
    case "spellEffect": {
      if (effect.resolve === "compendium") {
        // #1105: the real spell's failure-degree outcome (no second save).
        const rank = Number.isInteger(effect.rank) ? effect.rank : null;
        const result = await applySpellEffects(
          { ctx, spellSlug: effect.slug, spellUuid: effect.spellUuid, abilityDC: ctx.dc ?? null, rank },
          { applyOutcomeEffects, createTimedEffectFromRules },
        );
        if (!result.applied) throw new Error(result.reason ?? `no outcome for ${effect.spellName}`);
        // #1105: the result card names where the outcome came from.
        return `${describeOutcomeEffect(effect)} (via ${result.via === "spell" ? "compendium" : "reviewed equivalent"})`;
      }
      // #988: the spell's effect item from the spell-effects pack, applied
      // with the NPC ability as origin. Not found -> reported for the GM.
      const pack = globalThis.game?.packs?.get?.("pf2e.spell-effects");
      const index = Array.from((await pack?.getIndex?.()) ?? []);
      const wanted = `spell effect: ${effect.spellName}`.toLowerCase();
      const found = index.find((e) => String(e.name).toLowerCase() === wanted);
      const doc = found ? await pack.getDocument(found._id) : null;
      if (typeof doc?.toObject !== "function") throw new Error(`no effect item for ${effect.spellName}`);
      const source = doc.toObject();
      delete source._id;
      source.flags = { ...source.flags, [MODULE_ID]: { ...source.flags?.[MODULE_ID], agentSelfEffect: true, saveOutcome: { kind: "spellEffect" } } };
      source.system = {
        ...source.system,
        context: {
          origin: { actor: ctx.combatant?.actor?.uuid ?? null, token: ctx.combatant?.token?.uuid ?? null, item: ctx.item?.uuid ?? null, spellcasting: null, rollOptions: [] },
          target: { actor: ctx.target?.actor?.uuid ?? null, token: ctx.target?.token?.uuid ?? null },
          roll: null,
        },
      };
      await ctx.target.actor.createEmbeddedDocuments("Item", [withEndsWithCombat(source)]); // #2878
      return describeOutcomeEffect(effect);
    }
    case "expose":
      // #1103: the module-owned affliction (marker effect, stage engine, initial save).
      return applyExposure(ctx, effect);
    case "traitCurse":
      return applyTraitCurse(ctx, effect);
    case "grantEffect":
      return applyGrantEffect(ctx, effect);
    case "destroyLiquids": {
      // #1610: never deletes. Without a queue (any other caller) it throws, so
      // the outcome is reported "apply by hand" instead of silently destroying.
      if (typeof ctx.queueDestruction !== "function") throw new Error("destroyLiquids needs ctx.queueDestruction");
      const items = atRiskItems(ctx.target?.actor, ctx.combatant?.actor?.level);
      if (items.length) ctx.queueDestruction({ target: ctx.target, items });
      return `${items.length} liquid item(s) at risk`;
    }
    case "dropHeldItems":
      // #1102: the caller drops what the target carries (Hypnosis).
      return ctx.dropHeldItems ? ctx.dropHeldItems() : `${describeOutcomeEffect(effect)} (apply by hand)`;
    case "noteMarker": {
      // #1214: a descriptive, rule-less marker (e.g. the Lampad Queen's
      // intensified confusion). Agent-tagged, so combat-end cleanup drops it.
      await createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [], effect.durationSeconds ?? null, {
        name: effect.name,
        description: `<p>${esc(effect.description ?? effect.name)}</p>`,
        flags: hasAgentFlags({ saveOutcome: { kind: "noteMarker" } }),
      });
      return describeOutcomeEffect(effect);
    }
    case "memoryLoss": {
      const lostWhat = effect.scope?.startsWith("lastMinutes:")
        ? `lost its last ${effect.scope.slice("lastMinutes:".length)} minutes of memory`
        : "lost the target memory";
      // #1214: a numeric durationSeconds makes the marker timed (it ends when
      // the memory is lost, e.g. after the Hesperid Queen's hour); notifyOnExpiry
      // flags it so the GM is told when it ends.
      const timed = typeof effect.durationSeconds === "number";
      const saveOutcome = { kind: "memoryLoss", ...(timed && effect.notifyOnExpiry ? { notifyOnExpiry: true } : {}) };
      // A descriptive effect with no rules. Not agent-tagged: a lost memory
      // outlasts the encounter until the GM restores it (or its hour ends).
      await createTimedEffectFromRules(ctx.combatant, ctx.item, ctx.target, [], timed ? effect.durationSeconds : null, {
        name: `${ctx.item?.name ?? "NPC ability"}: lost memory`,
        description: `<p>${esc(ctx.target.name ?? "The creature")} has ${esc(lostWhat)} (${esc(ctx.item?.name ?? "an NPC ability")}).</p>`,
        flags: { [MODULE_ID]: { saveOutcome } },
      });
      const when = timed ? `when this effect ends in ${durationWords(effect.durationSeconds)}` : "";
      await ctx.whisper?.(timed
        ? `<p><strong>${esc(ctx.target.name ?? "A creature")}</strong> will forget ${esc(effect.scope?.startsWith("lastMinutes:") ? `its last ${effect.scope.slice("lastMinutes:".length)} minutes` : "the target memory")} to ${esc(ctx.item?.name ?? "an NPC ability")} ${when}.</p>`
        : `<p><strong>${esc(ctx.target.name ?? "A creature")}</strong> ${esc(lostWhat)} to ${esc(ctx.item?.name ?? "an NPC ability")}: remove the memory from play as the story requires.</p>`);
      return describeOutcomeEffect(effect);
    }
    default:
      throw new Error(`unknown outcome kind ${effect.kind}`);
  }
}

/**
 * Applies one degree's custom outcome effects to `ctx.target`; returns one
 * short description per effect. A failing effect is logged and reported as
 * "apply by hand" and never stops the others.
 *
 * ctx: { combatant, item, target, dc, forcedMove?(effect), whisper?(html), queueDestruction?({ target, items }) }
 */
export async function applyOutcomeEffects(ctx, effects) {
  const lines = [];
  for (const effect of effects ?? []) {
    try {
      lines.push(await applyOne(ctx, effect));
    } catch (err) {
      console.error(`${MODULE_ID} | #987: applying ${effect.kind} failed:`, err?.message);
      lines.push(`${describeOutcomeEffect(effect)} FAILED -- apply by hand`);
    }
  }
  return lines;
}
