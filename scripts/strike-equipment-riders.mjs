/**
 * #979: NPC abilities that damage or break a target's worn armor / held
 * shield. `applyEquipmentDamage` is the thin Foundry helper over the pure
 * model in equipment-damage.mjs: it reads the target's LIVE items, runs
 * `itemDamage`/`itemBreak`, updates `system.hp.value`, and announces the
 * result publicly (a GM whisper adds the numbers). Always on -- equipment
 * loss is table-visible. Nothing here imports dungeon-combat.mjs; the
 * combat module calls in.
 */
import { itemDamage, itemBreak, resolveEquipmentTarget } from "./equipment-damage.mjs";
import { isMetalItem } from "./metal-items.mjs";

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
 * raised unless `anyShield` is set (Rust).
 *
 * Returns `{ report, applied, piece, noItem?, error?, result?, name? }`:
 * `report` is a short GM-facing string ("no armor", "update failed",
 * "chain mail: broken"); `applied` is true only when the item's HP changed.
 */
export async function applyEquipmentDamage(combat, attacker, target, op) {
  const piece = op.piece === "shield" ? "shield" : "armor";
  const { armor, shield } = resolveEquipmentTarget(target?.actor, { anyShield: op.anyShield === true });
  const equipment = piece === "shield" ? shield : armor;
  if (!equipment) return { report: `no ${piece}`, applied: false, piece, noItem: true };

  const hardnessReduction = op.hardnessReduction ?? 0;
  const result =
    op.kind === "break"
      ? itemBreak(
          { ...equipment, hardness: Math.max(0, equipment.hardness - hardnessReduction) },
          { maxHardness: op.maxHardness ?? Infinity },
        )
      : itemDamage(equipment, { amount: op.amount, bypassHardness: op.bypassHardness ?? false, hardnessReduction });
  const name = equipment.live.name ?? piece;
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
    await equipment.live.update({ "system.hp.value": result.newHp });
  } catch (err) {
    console.error(`${MODULE_ID} | #979: updating item HP failed:`, err?.message);
    return { report: "update failed", applied: false, piece, error: true, name };
  }
  const state = result.nowDestroyed ? "destroyed" : result.nowBroken || result.wasBroken ? "broken" : `${result.newHp}/${equipment.max} HP`;
  const owner = nameOf(target, "the target");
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

// --- passive equipment riders ------------------------------------------------

function actorHasAbility(actor, name) {
  const items = actor?.itemTypes?.action ?? Array.from(actor?.items ?? []);
  return Array.from(items).some((i) => i?.name === name);
}

const isCritical = (outcome) => outcome === "criticalSuccess";
const isHit = (outcome) => outcome === "success" || outcome === "criticalSuccess";

function strikeIsMelee(strike) {
  const item = strike?.item;
  if (typeof item?.isMelee === "boolean") return item.isMelee;
  if (typeof item?.isRanged === "boolean") return !item.isRanged;
  return false;
}

function strikeIsTongue(strike) {
  const text = [strike?.label, strike?.slug, strike?.item?.slug, strike?.item?.name].filter(Boolean).join(" ");
  return /\btongue\b/i.test(text);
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
 * ctx: `{ trigger: "strike" | "disarm", strike, damageRoll, applyDefeat }`.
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
      await target.actor.applyDamage({ damage: roll, token: target.token, outcome: "success" });
      await ctx.applyDefeat?.(target);
      return [`Sunder Objects: +${roll.total} damage to ${target.name ?? "the object"}`];
    },
  }),
  // "If it succeeds at a tongue Strike or Disarm attempt, the vloriak deals
  // 2d6 untyped damage (doubled on a critical hit) to a metal item the
  // target is wearing or holding, ignoring its Hardness." Unattended metal
  // items and the Shield Block interaction are #1051.
  Rust: Object.freeze({
    applies: (outcome, ctx) => isHit(outcome) && (ctx.trigger === "disarm" || (ctx.trigger === "strike" && strikeIsTongue(ctx.strike))),
    async run(combat, combatant, target, outcome) {
      const { armor, shield } = resolveEquipmentTarget(target.actor, { anyShield: true });
      const piece = armor && isMetalItem(armor.live) ? "armor" : shield && isMetalItem(shield.live) ? "shield" : null;
      if (!piece) return [];
      const base = await rollPlain("2d6");
      const amount = isCritical(outcome) ? base.total * 2 : base.total;
      const r = await applyEquipmentDamage(combat, combatant, target, { kind: "damage", piece, anyShield: true, amount, bypassHardness: true, source: "Rust" });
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
      if (!actorHasAbility(combatant.actor, name) || !rider.applies(outcome, context)) continue;
      lines.push(...(await rider.run(combat, combatant, target, outcome, context)));
    } catch (err) {
      console.error(`${MODULE_ID} | #979: ${name} failed:`, err?.message);
    }
  }
  return lines;
}
