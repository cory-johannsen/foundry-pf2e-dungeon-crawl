/**
 * #984: the npcSelf "prose" family vocabulary -- NPC actions with no
 * machine-readable structure whose effect is modeled by hand in the reviewed
 * table (data/npc-prose-abilities.json). Produces plain entries for
 * agent-candidates.mjs's buildNpcSelfVocabulary (one `npcSelf` category,
 * #934's cap and ranking); the Foundry-facing helpers dungeon-combat.mjs
 * owns (action items, name-derived slug, recharge store) are injected.
 */
import { matchProseEntry } from "./npc-prose-table.mjs";
import { rollOptionIsOn } from "./npc-prose-toggle.mjs";
import { currentForm, formRequirementHolds } from "./form-state.mjs";
import { expandForms } from "./form-strikes.mjs";
import { isOversizedFire } from "./fire-sources.mjs";
import { creatureReachFeet, fireOutcomeFor, fireSideOf, resolvableFire } from "./npc-counteract-targets.mjs";
import { consumableItemRow } from "./arcane-consumption-item.mjs"; // #2334
import { lightOfAvariceOffer, lightOfAvariceSummary } from "./light-of-avarice-cast.mjs"; // #2353
import { pickControlPair } from "./technology-control.mjs"; // #2340
import { clearFlag } from "./clear-flag.mjs"; // #3517

const MODULE_ID = "pf2e-dungeon-crawl";
import { troopHasCondition } from "./troop-segments.mjs"; // #3480

const TOGGLES_FLAG = "activeToggles";

/** The recorded toggle state for `stateKey` on `actor`, or null. Shape:
 * `{ stateKey, itemId, regionIds }`. */
export function getActiveToggle(actor, stateKey) {
  const list = actor?.getFlag?.(MODULE_ID, TOGGLES_FLAG);
  return Array.isArray(list) ? (list.find((t) => t?.stateKey === stateKey) ?? null) : null;
}

export function setActiveToggleList(actor, list) {
  return list.length ? actor.setFlag(MODULE_ID, TOGGLES_FLAG, list) : clearFlag(actor, MODULE_ID, TOGGLES_FLAG, []);
}

export function activeToggleList(actor) {
  const list = actor?.getFlag?.(MODULE_ID, TOGGLES_FLAG);
  return Array.isArray(list) ? list : [];
}

/** Whether `entry` is currently switched on for `actor`. */
export function isProseToggleOn(actor, entry) {
  if (!entry.toggleVia) return false;
  return !!getActiveToggle(actor, entry.key) || rollOptionIsOn(actor, entry.toggleVia);
}

/** Whether the actor holds `slug` as a condition. */
function hasCondition(actor, slug) {
  return troopHasCondition(actor, slug);
}

/** #1931: whether the actor holds an effect item with this slug (the item's own slug, e.g. "effect-active-mutagen"). */
export function hasEffectSlug(actor, slug) {
  return Array.from(actor?.items?.values?.() ?? []).some((i) => i?.type === "effect" && i.slug === slug);
}

/** A table requirement ("hasCondition:x" / "notHasCondition:x") against the actor. */
export function proseRequirementHolds(requirement, actor, ctx = {}) {
  // #1774: onTerrain:<kind> reads the kinds under the user; unreadable terrain
  // (no ctx.terrainKinds) never holds.
  if (/^onTerrain:/.test(String(requirement))) return ctx?.terrainKinds instanceof Set && ctx.terrainKinds.has(String(requirement).slice("onTerrain:".length));
  // #1077: form predicates read the module's own form record.
  if (/^(?:inForm|notInForm)(?::|$)/.test(String(requirement))) return formRequirementHolds(requirement, actor);
  // #1702: grabbedCountAtMost:<n> reads the creatures the actor holds grabbed (ctx.grabbedCount); unreadable never holds.
  if (/^grabbedCountAtMost:/.test(String(requirement))) {
    const limit = Number(String(requirement).slice("grabbedCountAtMost:".length));
    return Number.isFinite(limit) && Number.isFinite(ctx?.grabbedCount) && ctx.grabbedCount <= limit;
  }
  const [kind, slug] = String(requirement).split(":");
  if (kind === "hasEffect") return hasEffectSlug(actor, slug); // #1931
  if (kind === "hasCondition") return hasCondition(actor, slug);
  if (kind === "notHasCondition") return !hasCondition(actor, slug);
  return false;
}

/** "Frequency" gate shared with #934: no structured frequency, or uses left. */
function frequencyAvailable(item) {
  const frequency = item.system?.frequency;
  if (!frequency) return true;
  return typeof frequency.value === "number" && frequency.value > 0;
}

/** #1966: the prose entries whose ability lives on a `hazard`-type actor (the crowds); every other entry stays NPC-only. */
export const HAZARD_ACTOR_ENTRY_KEYS = new Set(["catchy-slogan|crowd"]);

/**
 * The prose entries `combatant` can use right now. NPC actors, plus hazard actors for HAZARD_ACTOR_ENTRY_KEYS only. Kept
 * when: the item matches a table entry by name and fixture hash (a changed
 * description disables exactly that item and is reported), its cost fits,
 * frequency uses remain, it isn't recharging, and -- for turning on -- every
 * requirement holds. A toggle ability is offered as "on" or, once active, as
 * "off", never both.
 *
 * `deps`: { table, actorActionItems(actor), actionItemSlug(item),
 * isAbilityRecharged(combat, combatantId, slug),
 * terrainKindsAt?(combat, combatant) (#1774: the terrain kinds under the
 * combatant, or null when unreadable) }.
 */
export function buildNpcProseVocabulary(combat, combatant, actionsRemaining, deps) {
  const actor = combatant?.actor;
  if (!deps.table?.length || (actor?.type !== "npc" && actor?.type !== "hazard")) return [];
  // #1966: a hazard-typed actor (a crowd is one in pf2e) is served only the entries that need it, never the rest of the table.
  const proseTable = actor.type === "hazard" ? deps.table.filter((e) => HAZARD_ACTOR_ENTRY_KEYS.has(e.key)) : deps.table;
  if (!proseTable.length) return [];
  const entries = [];
  for (const item of deps.actorActionItems(actor)) {
    try {
      const { entry, stale } = matchProseEntry(proseTable, item);
      if (stale) {
        console.warn(`${MODULE_ID} | #984: "${item.name}" no longer matches its reviewed prose-table text; disabled until re-reviewed.`);
        continue;
      }
      if (!entry) continue;
      // #1077: while the creature is in the form this ability put it in, a
      // Dismiss entry is offered (the ability's own frequency/cost don't gate it).
      const form = currentForm(actor);
      // #1972: a form that shares squares (Cloud of Giggles) can be dismissed only with room for the original size.
      const hasRoom = !form?.shareSpaces || deps.originalFootprintFree?.(combat, combatant) === true;
      if (form && form.entryKey === entry.key && form.dismissCost != null && form.dismissCost <= actionsRemaining && hasRoom) {
        entries.push({
          type: "npcSelf",
          family: "prose",
          itemId: item.id,
          slug: `${deps.actionItemSlug(item)}:dismiss`,
          name: `Dismiss ${form.name ?? form.slug}`,
          cost: form.dismissCost,
          traits: [],
          tier: 2,
          entryKey: entry.key,
          mode: "dismiss",
          summary: `dismiss ${form.name ?? form.slug}: return to true form`,
        });
      }
      const cost = entry.cost;
      if (cost > actionsRemaining) continue;
      if (!frequencyAvailable(item)) continue;
      const slug = deps.actionItemSlug(item);
      if (!deps.isAbilityRecharged(combat, combatant.id, slug)) continue;
      const on = isProseToggleOn(actor, entry);
      if (!on) {
        const ctx = {};
        if (entry.requirements.some((r) => /^onTerrain:/.test(r))) ctx.terrainKinds = deps.terrainKindsAt?.(combat, combatant) ?? null;
        if (entry.requirements.some((r) => /^grabbedCountAtMost:/.test(r))) ctx.grabbedCount = deps.grabbedCountOf?.(combat, combatant); // #1702
        if (!entry.requirements.every((r) => proseRequirementHolds(r, actor, ctx))) continue;
      }
      // #1078: Drench is offered only while a lit fire is within its emanation
      // (an empty registry means "not offered", never a guess).
      const fireStep = entry.steps.find((s) => s.op === "extinguishFires");
      let summary = on ? entry.offSummary : entry.summary;
      if (fireStep?.squareFeet) {
        // #1592: Drench on a single 5-foot square: one candidate per fire-bearing square (the Direct Halo shape).
        for (const square of deps.fireSquaresNear?.(combatant) ?? []) {
          const n = square.fires.length;
          entries.push({
            type: "npcSelf",
            family: "prose",
            itemId: item.id,
            slug: `${slug}:on:${square.gx},${square.gy}`,
            name: item.name,
            cost,
            traits: [],
            tier: 2,
            entryKey: entry.key,
            mode: "on",
            point: { x: square.x, y: square.y },
            summary: `${item.name}: extinguish ${n} ${n === 1 ? "fire" : "fires"} in the square at ${square.gx},${square.gy}`,
          });
        }
        continue;
      }
      if (fireStep) {
        const fires = deps.fireSourcesNear?.(combatant, fireStep.radiusFeet) ?? [];
        if (!fires.length) continue;
        summary = `${item.name}: extinguish ${fires.length} ${fires.length === 1 ? "fire" : "fires"} within ${fireStep.radiusFeet} ft`;
      }
      // #1966: Catchy Slogan is offered only while an unfired Strike trap is in its emanation and an opposing creature can reach one.
      const buffStep = on ? null : entry.steps.find((s) => s.op === "buffHazards");
      if (buffStep) {
        const hazards = deps.buffableHazardsNear?.(combatant, buffStep.radiusFeet) ?? [];
        if (!hazards.length || !deps.opposingCanReach?.(combat, combatant, hazards)) continue;
        summary = `${item.name}: ${hazards.length} ${hazards.length === 1 ? "hazard" : "hazards"} within ${buffStep.radiusFeet} ft gain a +1 status bonus to attack and damage rolls for 1 round`;
      }
      // #3094: Cleansing Earth is offered only while an ally stands in its emanation (so the grant is not wasted).
      const alliesStep = on ? null : entry.steps.find((s) => s.op === "applyEffectToAllies");
      if (alliesStep && !(deps.alliesInEmanation?.(combat, combatant, alliesStep.distanceFeet) ?? []).length) continue;
      // #2340: Technology Control is offered once, for the best (technological target, creature to attack) pair within range.
      const controlStep = on ? null : entry.steps.find((s) => s.op === "chooseControlTarget");
      if (controlStep) {
        const pair = pickControlPair(deps.controlPairs?.(combat, combatant, controlStep.rangeFeet) ?? []);
        if (!pair) continue;
        entries.push({
          type: "npcSelf", family: "prose", itemId: item.id, slug: `${slug}:on`, name: item.name, cost, traits: [], tier: 2, entryKey: entry.key, mode: "on",
          targetTokenId: pair.target.tokenId, chosenTokenId: pair.chosen.tokenId,
          summary: `${item.name}: ${pair.target.name} (${pair.target.kind}) attacks ${pair.chosen.name} instead, taking a -2 circumstance penalty to its attack rolls and DCs against them`,
        });
        continue;
      }
      // #1979: Claim Wealth is offered only while a glowing, unattended item is in reach (the count and names are read live).
      const claimStep = on ? null : entry.steps.find((s) => s.op === "claimWealth");
      if (claimStep) {
        const found = deps.flaggedItemsInReach?.(combat, combatant) ?? [];
        if (!found.length) continue;
        summary = `${item.name}: claim ${found.length} ${found.length === 1 ? "item" : "items"} glowing with its Light of Avarice (${found.map((f) => f.item?.name ?? "an item").join(", ")})`;
      }
      // #2353: Light of Avarice is offered only while the beams have an item to reach (up to four, within the step's range).
      const loaStep = on ? null : entry.steps.find((s) => s.op === "lightOfAvarice");
      if (loaStep) {
        const rows = lightOfAvariceOffer(combat, combatant, loaStep, deps);
        if (!rows.length) continue;
        summary = lightOfAvariceSummary(item.name, rows);
      }
      // #1956: Inhale Light is offered once per light source it can reach (1 action) or perceive within the far distance (farCost actions).
      const lightStep = on ? null : entry.steps.find((s) => s.op === "counteractLight");
      if (lightStep) {
        const reachIds = new Set((deps.fireSourcesNear?.(combatant, creatureReachFeet(actor)) ?? []).map((f) => f.id));
        for (const source of deps.fireSourcesNear?.(combatant, lightStep.farFeet) ?? []) {
          if (!source.lit || (source.magical ? !resolvableFire(source) : isOversizedFire(source))) continue;
          const sourceCost = reachIds.has(source.id) ? cost : lightStep.farCost;
          if (sourceCost > actionsRemaining) continue;
          entries.push({
            type: "npcSelf",
            family: "prose",
            itemId: item.id,
            slug: `${slug}:on:${source.id}`,
            name: item.name,
            cost: sourceCost,
            traits: [],
            tier: 2,
            entryKey: entry.key,
            mode: "on",
            fireId: source.id,
            point: { x: source.position?.x ?? 0, y: source.position?.y ?? 0 },
            summary: `${item.name}: ${source.magical ? "counteract" : "extinguish"} the ${source.kind ?? "light"} at ${source.position?.x ?? 0},${source.position?.y ?? 0}`,
          });
        }
        continue;
      }
      // #1956: Drain Light is offered once per magical, lit fire (both numbers recorded) within its range.
      const drainStep = on ? null : entry.steps.find((s) => s.op === "drainLight");
      if (drainStep) {
        for (const source of deps.fireSourcesNear?.(combatant, drainStep.rangeFeet) ?? []) {
          if (!resolvableFire(source)) continue;
          entries.push({
            type: "npcSelf",
            family: "prose",
            itemId: item.id,
            slug: `${slug}:on:${source.id}`,
            name: item.name,
            cost,
            traits: [],
            tier: 2,
            entryKey: entry.key,
            mode: "on",
            fireId: source.id,
            point: { x: source.position?.x ?? 0, y: source.position?.y ?? 0 },
            summary: `${item.name}: counteract the ${source.kind ?? "light"} at ${source.position?.x ?? 0},${source.position?.y ?? 0} and heal`,
          });
        }
        continue;
      }
      // #1978: Manipulate Flames is offered once per resolvable magical fire within its radius that this side does not own
      // and this creature does not already control: "end" for an enemy's, "control" for one with no recorded caster.
      const flamesStep = on ? null : entry.steps.find((s) => s.op === "counteractFire");
      if (flamesStep) {
        if (!deps.fireSourcesNear || !deps.alliesOf) continue;
        const side = fireSideOf(combatant, deps.alliesOf(combat, combatant));
        for (const source of deps.fireSourcesNear(combatant, flamesStep.radiusFeet) ?? []) {
          const outcome = fireOutcomeFor(source, deps.fireControllerOf?.(combat, source) ?? null, side);
          if (!outcome) continue;
          entries.push({
            type: "npcSelf",
            family: "prose",
            itemId: item.id,
            slug: `${slug}:on:${source.id}`,
            name: item.name,
            cost,
            traits: [],
            tier: 2,
            entryKey: entry.key,
            mode: "on",
            fireId: source.id,
            outcome,
            point: { x: source.position?.x ?? 0, y: source.position?.y ?? 0 },
            summary: `${item.name}: counteract the ${source.kind ?? "fire"} at ${source.position?.x ?? 0},${source.position?.y ?? 0} and ${outcome === "end" ? "end it" : "take control of it"}`,
          });
        }
        continue;
      }
      // #1956: Arcane Consumption is offered once per adjacent effect with a recorded DC and rank (highest rank first, at most three).
      const consumeStep = on ? null : entry.steps.find((s) => s.op === "consumeMagic");
      if (consumeStep) {
        const rows = [...(deps.adjacentRecordedEffects?.(combat, combatant) ?? [])].sort((a, b) => b.rank - a.rank).slice(0, 3);
        for (const r of rows) {
          entries.push({
            type: "npcSelf",
            family: "prose",
            itemId: item.id,
            slug: `${slug}:on:${r.holderCombatantId}:${r.effect.id}`,
            name: item.name,
            cost,
            traits: [],
            tier: 2,
            entryKey: entry.key,
            mode: "on",
            effectId: r.effect.id,
            holderId: r.holderCombatantId,
            summary: `${item.name}: consume ${r.effect.name ?? "an effect"} on ${r.holderName ?? "an adjacent creature"} (rank ${r.rank})`,
          });
        }
        // #2334: with no effect in range, a hurt creature may consume an unattended magical item on an adjacent loot token instead.
        const itemRow = consumableItemRow(combat, combatant, deps, rows);
        if (itemRow) entries.push({ type: "npcSelf", family: "prose", itemId: item.id, slug: `${slug}:on:item:${itemRow.item.id}`, name: item.name, cost, traits: [], tier: 2, entryKey: entry.key, mode: "on", lootTokenId: itemRow.token.id, itemRefId: itemRow.item.id, summary: `${item.name}: consume the magic of ${itemRow.item.name} on ${itemRow.holderName ?? "an adjacent loot token"}` });
        continue;
      }
      // #1931: a Change Shape style ability is offered once per form the creature can take
      // (a form already worn is not offered again; a form whose `when` flag is unset is not offered).
      const formsStep = on ? null : entry.steps.find((s) => s.op === "assumeForm" && Array.isArray(s.forms));
      if (formsStep) {
        for (const form of expandForms(formsStep, actor)) {
          if (currentForm(actor)?.entryKey === entry.key && currentForm(actor)?.formSlug === form.slug) continue;
          entries.push({
            type: "npcSelf",
            family: "prose",
            itemId: item.id,
            slug: `${slug}:on:${form.slug}`,
            name: item.name,
            cost,
            traits: [],
            tier: 2,
            entryKey: entry.key,
            mode: "on",
            formSlug: form.slug,
            summary: `${item.name}: take ${form.name}`,
          });
        }
        continue;
      }
      // #1078: Direct Halo is offered once per good square (the best three).
      const haloStep = on ? null : entry.steps.find((s) => s.op === "deployAuraSource");
      if (haloStep) {
        for (const square of deps.haloSquares?.(combat, combatant, haloStep) ?? []) {
          entries.push({
            type: "npcSelf",
            family: "prose",
            itemId: item.id,
            slug: `${slug}:on:${square.gx},${square.gy}`,
            name: item.name,
            cost,
            traits: [],
            tier: 2,
            entryKey: entry.key,
            mode: "on",
            point: { x: square.x, y: square.y },
            summary: `${item.name}: toss the halo ${square.distanceFeet} ft away: ${square.allies} ${square.allies === 1 ? "ally" : "allies"} in the aura, ${square.enemies} ${square.enemies === 1 ? "enemy" : "enemies"}`,
          });
        }
        continue;
      }
      entries.push({
        type: "npcSelf",
        family: "prose",
        itemId: item.id,
        slug: `${slug}:${on ? "off" : "on"}`,
        name: item.name,
        cost,
        traits: [],
        tier: 2,
        entryKey: entry.key,
        mode: on ? "off" : "on",
        summary,
      });
    } catch (err) {
      console.warn(`${MODULE_ID} | #984: skipping unreadable prose-table item ${item?.name ?? item?.id}:`, err?.message);
    }
  }
  return entries;
}
