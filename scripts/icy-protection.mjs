/**
 * #2149: Icy Protection (High Matriarch and Matriarch Szvetneera): whenever she casts a spell with the cold trait she can
 * grant one of her bodyguards resistance to cold (5 / 3) until the beginning of her next turn. The options (one per eligible
 * ally, so the decision picks one or declines: one grant per cast) and the executor live here; the reviewed entries are in
 * data/npc-trigger-abilities.json (`bodyguard`), the row is `icy-protection` in npc-reactions.mjs. Pure apart from the
 * injected deps; imports no combat-engine module (npc-own-event.mjs imports this file).
 */
import { getTriggerTable, matchTriggerEntry } from "./npc-trigger-abilities.mjs";
import { forceIdOf, readForces } from "./force-hostility.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const NOT_PERFORMED = Object.freeze({ performed: false });

export const ICY_EFFECT_UUID = "Compendium.pf2e.bestiary-effects.Item.MwKc08dMPAFlAwrw";
const ICY_EFFECT_ID = ICY_EFFECT_UUID.split(".").at(-1);

/** Whether `spell` has `trait`: a prepared SpellPF2e carries a Set at `traits`, the source an Array at `system.traits.value`. */
export function spellHasTrait(spell, trait) {
  if (!spell) return false;
  if (spell.traits instanceof Set) return spell.traits.has(trait);
  if (Array.isArray(spell.traits)) return spell.traits.includes(trait);
  const value = spell.system?.traits?.value;
  return Array.isArray(value) && value.includes(trait);
}

const flagOf = (token, key) => token?.getFlag?.(MODULE_ID, key) ?? token?.flags?.[MODULE_ID]?.[key];
const unconscious = (actor) => (typeof actor?.hasCondition === "function" ? actor.hasCondition("unconscious") : (actor?.conditions ?? []).some((c) => c?.slug === "unconscious"));
const sameSide = (combat, a, b) => (readForces(combat) ? forceIdOf(a) === forceIdOf(b) : a.token?.disposition === b.token?.disposition);

/**
 * The bodyguards `reactor` can grant to: combatants on her side other than her, with a token, not defeated, not Unconscious,
 * within the entry's range (`measureFeet(combat, a, b)`, the PF2e distance). When any scene token carries the bodyguard flag
 * the set narrows to the flagged ones.
 */
export function eligibleBodyguards(combat, reactor, entry, { measureFeet } = {}) {
  const spec = entry?.bodyguard ?? {};
  const within = spec.withinFeet ?? 30;
  const eligible = Array.from(combat?.combatants ?? []).filter((c) =>
    c.id !== reactor.id && c.token && c.actor && !c.isDefeated && !unconscious(c.actor) && sameSide(combat, reactor, c)
    && typeof measureFeet === "function" && measureFeet(combat, reactor, c) <= within);
  const sceneTokens = Array.from(combat?.scene?.tokens?.contents ?? combat?.scene?.tokens ?? []);
  const flagged = sceneTokens.some((t) => flagOf(t, spec.flag ?? "bodyguard"));
  return flagged ? eligible.filter((c) => flagOf(c.token, spec.flag ?? "bodyguard")) : eligible;
}

/**
 * The options Icy Protection offers `reactor` for a cast: one per eligible bodyguard, when the cast spell has the entry's
 * trait and `item` still matches its pinned text. `ctx` carries `spell` and `measureFeet`. Never offers without a spell.
 */
export function icyProtectionOptions({ combat, reactor, def, item, trigger, ctx = {} }, table = getTriggerTable()) {
  const entry = matchTriggerEntry(table, item);
  if (!entry?.bodyguard || entry.trigger !== trigger || !spellHasTrait(ctx.spell, entry.bodyguard.trait)) return [];
  const { type, value } = entry.bodyguard.resistance;
  return eligibleBodyguards(combat, reactor, entry, { measureFeet: ctx.measureFeet }).map((ally) => ({
    reactor, def, optionKey: ally.id,
    ctx: { ...ctx, trigger, item, entry, target: ally, summary: `Grant ${ally.name} resistance to ${type} ${value}` },
  }));
}

const isIcy = (e) => e?.type === "effect" && (e.slug === "effect-icy-protection" || String(e.sourceId ?? e._stats?.compendiumSource ?? "").endsWith(ICY_EFFECT_ID));

/**
 * Grants the chosen bodyguard the system's Effect: Icy Protection with the entry's resistance number in place of its
 * level formula, replacing any Icy Protection it already carries. `deps`: `loadEffect(uuid)`, `effectSource(reactor, item,
 * effect, recipient)`, `createEffectItem(actor, source)`, `postUsage(item)`. Never throws; `{ performed: false }` having
 * spent nothing when stale or failing.
 */
export async function executeBodyguardEffect(args, deps) {
  const { reactor, target, item, entry } = args;
  try {
    if (!reactor?.actor || reactor.isDefeated || !target?.actor || target.isDefeated || !entry?.bodyguard) return NOT_PERFORMED;
    const { type, value } = entry.bodyguard.resistance;
    const effect = await deps.loadEffect(entry.effects?.[0]?.uuid ?? ICY_EFFECT_UUID);
    if (typeof effect?.toObject !== "function") return NOT_PERFORMED;
    const source = deps.effectSource(reactor, item, effect, target);
    const rules = structuredClone(source?.system?.rules ?? []);
    const rule = rules.find((r) => r?.key === "Resistance" && r.type === type);
    if (!rule) return NOT_PERFORMED;
    rule.value = value;
    const old = Array.from(target.actor.itemTypes?.effect ?? []).filter(isIcy).map((e) => e.id);
    if (old.length) await target.actor.deleteEmbeddedDocuments("Item", old);
    await deps.createEffectItem(target.actor, { ...source, system: { ...source.system, rules } });
    await deps.postUsage(item);
    return { performed: true, tone: "success", target, text: `${target.name ?? "an ally"} gains resistance to ${type} ${value} until the start of ${reactor.name ?? "her"}'s next turn` };
  } catch (err) {
    console.error(`${MODULE_ID} | #2149: Icy Protection failed:`, err?.message ?? err);
    return NOT_PERFORMED;
  }
}
