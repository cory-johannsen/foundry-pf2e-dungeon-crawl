/**
 * #1758: executing a reviewed ally-area ability (the table of npc-ally-area-table.mjs) once its targets are
 * resolved: the linked effect on each ally (Inspired Recitation, and every other table buff), the one heal
 * (Healing Pulse), and the #1056 immunity window each entry names. A descriptor with neither a heal nor a
 * window is the plain #981 ally buff. Every Foundry-touching step is injected (`deps`), so the file imports
 * nothing.
 */

import { FORCED_STRIKE_TEXT } from "./forced-strike.mjs"; // #2835

/** #1945: `source` (an effect's creation data) with the table's `durationOverride` ({ value, unit }): the text's own duration ("for the next minute") where a
 * linked effect carries another (Unfettered Movement's own is 10 minutes). Every other duration field (expiry, sustained) is the effect's own. No override
 * returns `source` itself, so a row without the field keeps exactly the effect it had. */
export function withDurationOverride(source, override) {
  if (!override) return source;
  return { ...source, system: { ...source.system, duration: { ...source.system?.duration, value: override.value, unit: override.unit } } };
}

/** #1945: the effect document a row's `moduleEffect` stands for, in the shape `agentSelfEffectSource` reads (`name`, `slug`, `toObject()`): an effect item
 * whose rules are the row's own (a toggleable RollOption and an EphemeralEffect, the encoding Stance: Divine Presence uses), with an unlimited
 * placeholder duration that the row's `durationOverride` replaces. Never shared: each call builds fresh data. */
export function moduleEffectDoc(moduleEffect) {
  const slug = String(moduleEffect.name).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  return {
    name: moduleEffect.name,
    slug,
    toObject: () => ({
      _id: null,
      name: moduleEffect.name,
      type: "effect",
      ...(moduleEffect.img ? { img: moduleEffect.img } : {}),
      system: { slug, description: { value: "" }, rules: structuredClone(moduleEffect.rules), duration: { value: -1, unit: "unlimited", expiry: null, sustained: false }, traits: { value: [] } },
      flags: {},
    }),
  };
}

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const list = (xs) => xs.map(nameOf).join(", ");

/**
 * `ctx`: { item, params (the descriptor's: `heal?`, `immunityWindow?`, #1759 `tempHp?`), effectName?, targets, self, durationRounds? (#2835:
 * the rounds the text rolled, for the card), immune? (#3130: `{ target, traits }` for each creature the board found immune to the ability's
 * emotion / mental traits; they are not in `targets`, and the summary names them) }.
 * `deps`:
 *  createEffect(target) -> void (throws on failure; only when the descriptor has an effect);
 *  rollHeal(formula) -> total (rolled ONCE for every target, as the real text reads);
 *  heal(target, total) -> HP actually regained (throws on failure);
 *  writeWindow(target, seconds) -> void (writes abilityImmunity[slug] = worldTime + seconds);
 *  onHealed() -> void (optional, #2120: called once when the heal restored HP to at least one ally);
 *  writeTempHp(target, amount) -> void (#1759: the larger of the ally's temp HP and `amount`; its effect tracks it).
 *  isAgentControlled(target) -> boolean (#2835: a forced-Strike entry tells the GM about each creature the module does not drive).
 * An `appliesTo: "benefited"` window is written on each ally that received the effect (or the heal), never on
 * one whose application failed; `"self"` is written on the user once the ability landed. One failed ally never
 * stops the others and adds a GM note. `performed: false` means nothing was spent (and no window written).
 */
export async function applyAllyArea(ctx, deps) {
  const { item, params = {}, targets, self } = ctx;
  const win = params.immunityWindow ?? null;
  const parts = [];
  const notes = [];
  const benefited = [];

  if (ctx.effectName) {
    const given = [];
    const failed = [];
    for (const target of targets) {
      try {
        await deps.createEffect(target);
        given.push(target);
        // #1759: a temp HP entry writes the amount once the effect that tracks and expires it exists.
        if (params.tempHp) {
          try {
            await deps.writeTempHp(target, params.tempHp.amount);
          } catch (err) {
            notes.push(`${item.name}: could not set ${params.tempHp.amount} temporary HP on ${nameOf(target)} -- apply by hand.`);
            console.error(`#1759: ${item.name}'s temporary HP on ${nameOf(target)} failed:`, err?.message);
          }
        }
      } catch (err) {
        failed.push(target);
        console.error(`#981: applying ${item.name}'s effect to ${nameOf(target)} failed:`, err?.message);
      }
    }
    if (given.length) parts.push(`gives ${ctx.effectName}${params.tempHp ? ` (${params.tempHp.amount} temporary HP)` : ""} to ${list(given)}${ctx.durationRounds ? ` for ${ctx.durationRounds} rounds` : ""}`); // #2835: the rolled 2d4
    // #2835: the module cannot make a player-controlled creature Strike: the GM is told, with the rule's own words.
    const unDriven = params.forcedStrike ? given.filter((t) => !deps.isAgentControlled?.(t)) : [];
    if (unDriven.length) notes.push(`${item.name}: ${list(unDriven)} must Strike this round and each round it lasts (the module cannot act for ${unDriven.length > 1 ? "them" : "it"}). ${FORCED_STRIKE_TEXT}`);
    if (failed.length) notes.push(`${item.name}: could not apply ${ctx.effectName} to ${list(failed)}.`);
    benefited.push(...given);
  }

  if (params.heal) {
    let total = null;
    try {
      total = await deps.rollHeal(params.heal.formula);
    } catch (err) {
      console.error(`#1758: rolling ${item.name}'s healing failed:`, err?.message);
    }
    if (total !== null) {
      const healed = [];
      const failed = [];
      for (const target of targets) {
        try {
          healed.push({ target, hp: await deps.heal(target, total) });
        } catch (err) {
          failed.push(target);
          console.error(`#1758: healing ${nameOf(target)} with ${item.name} failed:`, err?.message);
        }
      }
      if (healed.some((h) => h.hp > 0)) deps.onHealed?.(); // #2120: one heal sound per heal event
      if (healed.length) parts.push(`heals ${healed.map(({ target, hp }) => `${nameOf(target)} ${hp}`).join(", ")}`);
      if (failed.length) notes.push(`${item.name}: could not heal ${list(failed)}.`);
      benefited.push(...healed.map((h) => h.target));
    }
  }

  if (!benefited.length) return { performed: false };
  if (win) {
    for (const target of win.appliesTo === "self" ? [self] : benefited) {
      try {
        await deps.writeWindow(target, win.seconds);
      } catch (err) {
        console.error(`#1758: recording ${item.name}'s window on ${nameOf(target)} failed:`, err?.message);
      }
    }
  }
  // #2270: a reviewed entry's own card note (what the text did not let it measure) follows the result.
  const base = params.note ? `${parts.join("; ")} (${params.note})` : parts.join("; ");
  // #3130: a creature immune to the ability's trait is unaffected and named ("Orc Warrior is immune to mental effects and is unaffected.").
  const unaffected = (ctx.immune ?? []).map(({ target, traits }) => `${nameOf(target)} is immune to ${traits.join(" and ")} effects and is unaffected.`);
  return { performed: true, text: unaffected.length ? `${base}. ${unaffected.join(" ")}` : base, tone: "success", ...(notes.length ? { gmNote: notes.join("\n") } : {}) };
}
