/**
 * #979: NPC abilities that damage or break a target's worn armor / held
 * shield. `applyEquipmentDamage` is the thin Foundry helper over the pure
 * model in equipment-damage.mjs: it reads the target's LIVE items, runs
 * `itemDamage`/`itemBreak`, updates `system.hp.value`, and announces the
 * result publicly (a GM whisper adds the numbers). Always on -- equipment
 * loss is table-visible. Nothing here imports dungeon-combat.mjs; the
 * combat module calls in.
 */
import {
  itemDamage,
  itemBreak,
  resolveEquipmentTarget,
  resolveEquipmentTargets,
  chooseEquipmentTarget,
  unattendedCandidates,
} from "./equipment-damage.mjs";
import { isMetalItem } from "./metal-items.mjs";
import { disarmTargetItem } from "./combat-primitives.mjs"; // #2903
import { rustAbilityOf, strikeMatchesLimbs } from "./rust-ability.mjs";
import {
  EROSION_AURA,
  parseErosionAura,
  gapSquares,
  adjustmentsFor,
  getTimedAdjustments,
  summarize,
} from "./iwr-adjustments.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

function nameOf(entity, fallback) {
  return entity?.name ?? entity?.actor?.name ?? fallback;
}

async function whisperGm(content) {
  const ids = globalThis.ChatMessage?.getWhisperRecipients?.("GM")?.map((u) => u.id) ?? [];
  await ChatMessage.create({ content, whisper: ids });
}

/**
 * Applies one equipment operation to `target`'s armor or shield.
 *
 * `op`: `{ kind: "damage", amount, bypassHardness?, piece?, hardnessReduction?, source? }`
 *    or `{ kind: "break", maxHardness?, piece?, hardnessReduction?, source? }`.
 * `piece` is "armor" (default) or "shield"; a shield counts only while
 * raised unless `anyShield` is set (Rust). #1051: `candidate` (a
 * `{ role, snapshot }` from equipment-damage.mjs) targets that exact item
 * instead -- `piece` then echoes `candidate.role`; a null candidate is
 * "no item".
 *
 * Returns `{ report, applied, piece, noItem?, error?, result?, name? }`:
 * `report` is a short GM-facing string ("no armor", "update failed",
 * "chain mail: broken"); `applied` is true only when the item's HP changed.
 */
export async function applyEquipmentDamage(combat, attacker, target, op) {
  // #1051: an explicit candidate (from resolveEquipmentTargets/chooseEquipmentTarget)
  // replaces the armor/shield lookup; `candidate: null` means "nothing chosen".
  const hasCandidate = "candidate" in op && (op.candidate !== undefined);
  const piece = hasCandidate ? (op.candidate?.role ?? "item") : op.piece === "shield" ? "shield" : "armor";
  let equipment;
  if (hasCandidate) equipment = op.candidate?.snapshot ?? null;
  else {
    const { armor, shield } = resolveEquipmentTarget(target?.actor, { anyShield: op.anyShield === true });
    equipment = piece === "shield" ? shield : armor;
  }
  if (!equipment) return { report: `no ${piece}`, applied: false, piece, noItem: true };

  // #979: an Erosion Aura reduces Hardness by 10 for everything in its
  // emanation; measured now, never cached from earlier in the combat.
  const hardnessReduction = op.hardnessReduction ?? hardnessReductionFor(combat, target);
  const result =
    op.kind === "break"
      ? itemBreak(
          { ...equipment, hardness: Math.max(0, equipment.hardness - hardnessReduction) },
          { maxHardness: op.maxHardness ?? Infinity },
        )
      : itemDamage(equipment, { amount: op.amount, bypassHardness: op.bypassHardness ?? false, hardnessReduction });
  const name = equipment.live?.name ?? piece;
  const changed = result.newHp !== equipment.hp;
  if (!changed) {
    const why = result.wasBroken
      ? "already broken"
      : op.kind === "break"
        ? "Hardness too high to break"
        : "Hardness absorbed it";
    return { report: `${name}: no effect (${why})`, applied: false, piece, result, name, wasBroken: result.wasBroken };
  }
  try {
    // #2829: a back-filled weapon (pack HP 0/0) persists its use-time max and
    // Hardness with the first damage, so pf2e derives Broken/Destroyed from them.
    await equipment.live.update({
      "system.hp.value": result.newHp,
      ...(equipment.backfill ? { "system.hp.max": equipment.backfill.max, "system.hardness": equipment.backfill.hardness } : {}),
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #979: updating item HP failed:`, err?.message);
    return { report: "update failed", applied: false, piece, error: true, name };
  }
  const state = result.nowDestroyed ? "destroyed" : result.nowBroken || result.wasBroken ? "broken" : `${result.newHp}/${equipment.max} HP`;
  // #1051: an unattended item belongs to its loot actor, not to the target.
  const owner = hasCandidate && op.candidate?.unattended ? (equipment.live?.parent?.name ?? "the loot") : nameOf(target, "the target");
  const source = op.source ? `${op.source}: ` : "";
  const verb = op.kind === "break" ? "breaks" : "damages";
  const publicLine = `<p>${esc(source)}${esc(nameOf(attacker, "An attacker"))} ${verb} ${esc(owner)}'s ${esc(name)} (${esc(state)}).</p>`;
  try {
    await ChatMessage.create({ content: publicLine });
    await whisperGm(
      `<p>${esc(name)}: ${equipment.hp} -> ${result.newHp}/${equipment.max} HP (Hardness ${equipment.hardness}${hardnessReduction ? `, reduced by ${hardnessReduction}` : ""}; broken at ${equipment.brokenThreshold}).</p>`,
    );
  } catch (err) {
    console.error(`${MODULE_ID} | #979: posting the equipment line failed:`, err?.message);
  }
  return { report: `${name}: ${state}`, applied: true, piece, result, name, wasBroken: result.wasBroken };
}

// --- unattended items (#1051) ------------------------------------------------

/**
 * Metal items on loot-type actor tokens (`actor.type === "loot"`, the
 * module's corpse/loot tokens) on `combat.scene` within `reachSquares` of
 * the attacker's token, as unattended candidates. `distanceSquares(a, b,
 * gridSize)` is injected (the combat module's `chebyshevSquares`) so this
 * file imports nothing from dungeon-combat.mjs; the default is the
 * edge-to-edge Chebyshev gap plus one, which reads 1 for adjacent tokens.
 */
export function collectUnattendedMetalItems(combat, attacker, { reachSquares = 1, gridSize, distanceSquares } = {}) {
  const origin = attacker?.token;
  const scene = combat?.scene;
  if (!origin || !scene) return [];
  const size = gridSize ?? scene.grid?.size ?? 100;
  const measure = distanceSquares ?? ((a, b, g) => gapSquares(a, b, g) + 1);
  const loot = [];
  for (const token of Array.from(scene.tokens ?? [])) {
    const actor = token?.actor;
    if (actor?.type !== "loot" || token === origin) continue;
    if (measure(origin, token, size) <= reachSquares + 1e-6) loot.push(actor);
  }
  return unattendedCandidates(loot, { isMetal: isMetalItem });
}

// --- passive equipment riders ------------------------------------------------

function abilityItemOf(actor, name) {
  const items = actor?.itemTypes?.action ?? Array.from(actor?.items ?? []);
  return Array.from(items).find((i) => i?.name === name) ?? null;
}

const isCritical = (outcome) => outcome === "criticalSuccess";
const isHit = (outcome) => outcome === "success" || outcome === "criticalSuccess";

function strikeIsMelee(strike) {
  const item = strike?.item;
  if (typeof item?.isMelee === "boolean") return item.isMelee;
  if (typeof item?.isRanged === "boolean") return !item.isRanged;
  return false;
}

async function rollPlain(formula) {
  const roll = new Roll(formula);
  await roll.evaluate();
  return roll;
}

async function damageRollOf(formula) {
  const DamageRollClass = CONFIG.Dice.rolls.find((c) => c.name === "DamageRoll");
  const roll = new DamageRollClass(formula);
  await roll.evaluate();
  return roll;
}

/**
 * The passive abilities that act on equipment, keyed by the NPC's own
 * ability name. `applies(ctx)` gates on the Strike's outcome and kind;
 * `run(combat, combatant, target, outcome, ctx)` returns report lines.
 * ctx: `{ trigger: "strike" | "disarm", strike, damageRoll, applyDefeat,
 * shieldBlocked?, reachSquares?, distanceSquares? }` (#1051: whether the
 * target Shield Blocked this hit; the attacker's reach and the combat
 * module's distance function, for unattended items).
 */
export const PASSIVE_EQUIPMENT_RIDERS = Object.freeze({
  // "On a critical hit ... breaks the target's armor, if any ... If the
  // target has a shield raised, the sentinel breaks the shield instead."
  "Destructive Strike": Object.freeze({
    applies: (outcome, ctx) => ctx.trigger === "strike" && isCritical(outcome),
    async run(combat, combatant, target) {
      const { shield } = resolveEquipmentTarget(target.actor);
      const piece = shield ? "shield" : "armor";
      const r = await applyEquipmentDamage(combat, combatant, target, { kind: "break", piece, source: "Destructive Strike" });
      return r.noItem ? [] : [`Destructive Strike: ${r.report}`];
    },
  }),
  // "Any time the shuln scores a critical hit with a melee Strike, it also
  // deals the same amount of damage to the target's armor, bypassing any
  // Hardness lower than 10, like adamantine."
  "Armor-Rending Strikes": Object.freeze({
    applies: (outcome, ctx) => ctx.trigger === "strike" && isCritical(outcome) && strikeIsMelee(ctx.strike) && Number.isFinite(ctx.damageRoll?.total),
    async run(combat, combatant, target, outcome, ctx) {
      const r = await applyEquipmentDamage(combat, combatant, target, {
        kind: "damage",
        piece: "armor",
        amount: ctx.damageRoll.total,
        bypassHardness: "upTo:10",
        source: "Armor-Rending Strikes",
      });
      return r.noItem ? [] : [`Armor-Rending Strikes: ${r.report}`];
    },
  }),
  // "When an arboreal regent damages an item or structure, it deals an
  // additional 2d10 damage to that item or structure."
  "Sunder Objects": Object.freeze({
    applies: (outcome, ctx) => ctx.trigger === "strike" && isHit(outcome) && ctx.damageRoll != null,
    async run(combat, combatant, target, outcome, ctx) {
      if (target.actor?.type !== "hazard") return [];
      const roll = await damageRollOf("2d10[untyped]");
      await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" }); // dmg-reaction: counter an equipment rider of a Strike
      await ctx.applyDefeat?.(target);
      return [`Sunder Objects: +${roll.total} damage to ${target.name ?? "the object"}`];
    },
  }),
  // "If it succeeds at an antenna Strike or Disarm attempt with its antenna,
  // the rust monster deals 2d6 untyped damage (doubled on a critical hit) to
  // a metal item the target is wearing or holding, ignoring its Hardness"; an
  // unattended metal item takes it automatically; a metal shield used to
  // Shield Block the antenna attack is automatically broken instead (#1051).
  // The Strike (antenna, tongue, claws, ...), dice and crit rule come from the
  // creature's OWN Rust text (ctx.ability, rust-ability.mjs), not a fixed limb.
  // One item per hit: armor > shield > held weapon > other worn/held metal, then loot.
  Rust: Object.freeze({
    applies(outcome, ctx) {
      const rust = rustAbilityOf(ctx.ability);
      if (!rust?.dice || !isHit(outcome) || (rust.critOnly && !isCritical(outcome))) return false;
      if (ctx.trigger === "disarm") return rust.disarm;
      return ctx.trigger === "strike" && strikeMatchesLimbs(ctx.strike, rust.limbs);
    },
    async run(combat, combatant, target, outcome, ctx = {}) {
      let candidates = resolveEquipmentTargets(target.actor);
      // #2903: a Disarm rusts only the item it disarms (the one dropHeldItem acts on), if it is metal.
      const disarmed = ctx.trigger === "disarm" ? disarmTargetItem(target.actor) : null;
      if (ctx.trigger === "disarm") candidates = candidates.filter((c) => disarmed && c.snapshot.live === disarmed);
      if (ctx.shieldBlocked) {
        const shield = candidates.find((c) => c.role === "shield");
        if (shield && isMetalItem(shield.snapshot.live)) {
          const r = await applyEquipmentDamage(combat, combatant, target, { kind: "break", candidate: shield, source: "Rust" });
          return [`Rust: ${r.report}`];
        }
      }
      let chosen = chooseEquipmentTarget(candidates, { targeting: "metalItem", isMetal: isMetalItem });
      if (!chosen && ctx.trigger !== "disarm") {
        const unattended = collectUnattendedMetalItems(combat, combatant, {
          reachSquares: ctx.reachSquares ?? 1,
          distanceSquares: ctx.distanceSquares,
        });
        chosen = chooseEquipmentTarget(unattended, { targeting: "metalItem", isMetal: () => true });
      }
      if (!chosen) return ["Rust: no metal item"];
      const rust = rustAbilityOf(ctx.ability);
      const base = await rollPlain(rust.dice);
      const amount = isCritical(outcome) && rust.doubleOnCrit ? base.total * 2 : base.total;
      const r = await applyEquipmentDamage(combat, combatant, target, { kind: "damage", candidate: chosen, amount, bypassHardness: true, source: "Rust" });
      return [`Rust: ${r.report}`];
    },
  }),
});

/**
 * Runs every passive equipment rider the attacking NPC has, for one hit's
 * outcome. Each rider is independent (a failing one never blocks the
 * others) and nothing here throws. Returns the report lines.
 */
export async function applyPassiveEquipmentRiders(combat, combatant, target, outcome, ctx = {}) {
  if (!combatant?.actor || !target?.actor) return [];
  const context = { trigger: "strike", ...ctx };
  const lines = [];
  for (const [name, rider] of Object.entries(PASSIVE_EQUIPMENT_RIDERS)) {
    try {
      const ability = abilityItemOf(combatant.actor, name);
      context.ability = ability;
      if (!ability || !rider.applies(outcome, context)) continue;
      lines.push(...(await rider.run(combat, combatant, target, outcome, context)));
    } catch (err) {
      console.error(`${MODULE_ID} | #979: ${name} failed:`, err?.message);
    }
  }
  return lines;
}

// --- Erosion Aura ----------------------------------------------------------

// Moved to iwr-adjustments.mjs (#1052); re-exported so existing imports keep working.
export { EROSION_AURA, parseErosionAura };
const DEFAULT_AURA_RADIUS_FEET = 120;

/** #3730: whether `target` is inside a living `bearer`'s emanation right now (both tokens present, the bearer not
 * defeated, the footprint gap within `radiusFeet`). Reads no aura text, so an aura whose reduction number is
 * unreadable still has its range. Always measured from the tokens' current positions. */
export function auraInRange(combat, bearer, target, radiusFeet = DEFAULT_AURA_RADIUS_FEET) {
  if (!bearer?.token || !target?.token || bearer.isDefeated) return false;
  const gridSize = combat?.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat?.scene?.grid?.distance ?? 5;
  const squares = Math.floor(radiusFeet / gridDistanceFt);
  return gapSquares(bearer.token, target.token, gridSize) <= squares + 1e-6;
}

/** The hardness reduction one living `bearer`'s aura gives `target` right
 * now: the bearer's own Erosion Aura text's number (#3636) within the radius,
 * else 0 (also 0 when that text states no readable number). */
export function auraHardnessReduction(combat, bearer, target, radiusFeet = DEFAULT_AURA_RADIUS_FEET) {
  if (!auraInRange(combat, bearer, target, radiusFeet)) return 0;
  const items = bearer.actor?.itemTypes?.action ?? Array.from(bearer.actor?.items ?? []);
  const item = Array.from(items).find((i) => i?.name === EROSION_AURA);
  return (item ? parseErosionAura(item) : null)?.reduction ?? 0;
}

const warnedUnreadable = new WeakSet();
/** #3636: an aura whose text states no readable reduction applies none; tell the GM once per aura item. */
function noteUnreadableReduction(item, combatant) {
  if (!item || typeof item !== "object" || warnedUnreadable.has(item)) return;
  warnedUnreadable.add(item);
  const who = combatant?.name ?? combatant?.actor?.name ?? "A creature";
  console.warn(`pf2e-dungeon-crawl | #3636: ${who}'s ${EROSION_AURA} states no readable "reduced by N": no Hardness or resistance reduction is applied`);
  void whisperGm(`<p><strong>${EROSION_AURA}</strong> (${who}): the text states no readable "reduced by N", so no Hardness or resistance reduction is applied; apply it by hand if it should.</p>`).catch(() => {});
}

/** The living combatants carrying an Erosion Aura (other than `exceptId`,
 * the aura excludes its own bearer), with the aura item and its parsed
 * values. */
export function erosionAuraBearers(combat, exceptId = null) {
  const out = [];
  for (const combatant of Array.from(combat?.combatants ?? [])) {
    if (combatant.id === exceptId || combatant.isDefeated || !combatant.token) continue;
    const items = combatant.actor?.itemTypes?.action ?? Array.from(combatant.actor?.items ?? []);
    const item = Array.from(items).find((i) => i?.name === EROSION_AURA);
    const aura = item ? parseErosionAura(item) : null;
    if (aura) {
      if (aura.reduction === null) noteUnreadableReduction(item, combatant);
      out.push({ combatant, item, aura });
    }
  }
  return out;
}

/** The Hardness reduction `target`'s equipment suffers right now (#1052: from
 * the IWR adjustment registry -- Erosion Auras, which do not stack with each
 * other, plus any timed Hardness reduction). `target` is combatant-like
 * (`{ id, token }`), also the loot-token wrapper for items on the ground. */
export function hardnessReductionFor(combat, target) {
  const adjustments = adjustmentsFor(combat, target, { timed: getTimedAdjustments(combat) });
  return summarize(adjustments, "hardnessReduction", { targetKind: "objects" });
}
