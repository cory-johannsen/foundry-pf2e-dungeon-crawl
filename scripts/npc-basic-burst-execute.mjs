/**
 * #3481: offering and executing a reviewed basic-save burst (the table of npc-basic-burst.mjs): Sacred Salvo and the other abilities the audit marks
 * fully covered. A troop is ONE creature (#2530): the offer and the execution use the troop's combatant; `troopSegments(actor)` only decides the burst's
 * size (an unreadable count, or a non-troop, is the larger burst). The centre is a foe within the ability's range of the caster (measured from the nearest
 * segment of a troop), the module's own creature-centred burst convention (the area spells' `computeAreaPlacements`, #150); the offer takes the centre
 * that catches the most foes and no ally (and not the user). Execution re-reads everything now and rolls EVERY creature in the burst (an area affects all
 * creatures in it, allies too, the module's #915 convention): each rolls the basic save once, and each damage line is rolled ONCE for the ability, then
 * applied to each creature the line hits (`damageLinesFor`: a trait-limited line, Sacred Salvo's vitality to undead, only to a creature whose live
 * `system.traits.value` Array holds the trait), scaled by that creature's own degree (basic: half, double, none) with the item's own area-damage roll
 * option (areaDamageOptionsFor, #3385).
 *
 * #2388: this file never imports the combat core. `core` (dungeon-combat.mjs BASIC_BURST_CORE): combatantTargets(combat, combatant),
 * combatantAllies(combat, combatant), computeAreaPlacements(combat, centers, foes, allies, radiusFeet), rollSaveWithReactions(combat, caster, target,
 * saveSlug, dc, { traits, area }), saveAreaFor(combat, caster, shape, ctx), applyBasicSaveDamage(roll, outcome, target, attacker, { rollOptions }),
 * pf2eDistanceFeet(tokenA, tokenB, gridSize, gridDistanceFt), actionItemSlug(item) and featGatingTraits(item).
 * #3647 (the optional riders of a row): isAbilityRecharged(combat, id, slug) and setAbilityRecharge(combat, id, slug, formula) for `recharge`,
 * whisperGmContent(html) for `gmNote`, strideByPosture (npc-step.mjs's core) for `after.move`.
 * #3649 (the failure riders of a row, scripts/burst-riders.mjs): applyDegree(combat, caster, item, target, degree) (applyNpcAbilityDegree: the condition and
 * penalty rows, durations in seconds or until the caster's next turn) and, optionally, addPersistentDamage(actor, { formula, type }) (default: the hazard
 * degree applier's own) and applyHpLoss(combat, combatant, amount) for `selfHpLoss`.
 * #3718 (a row's `zone`): createZone(scene, params) (prose-zones.mjs's createZone) -> { regionId }, which throws when the Region cannot be made; for a `hold`
 * rider markHeld(victim, marker) writes the creature's hold marker (area-move.mjs's SOLIDIFY_MARKER flag on its token).
 * #3650 (alternative areas): computeConePlacements(combat, token, foes, distanceFeet, allies) for a cone mode; a per-target save modifier goes to
 * rollSaveWithReactions as `{ modifiers: [game.pf2e.Modifier] }`.
 */
import { fanOutByTokenIds, affectedSegmentsOf } from "./troop-area-fanout.mjs"; // #4383
import { placementNoteOf, CHOOSER_WHY } from "./agent-candidates.mjs"; // #4242: why this centre (a pure leaf)
import { cloakActive } from "./cloak-of-high-tide.mjs"; // #3729: a leaf, no combat import
import { basicBurstEntryFor, modeApplies, burstFeetFor, damageLinesFor, rangeFeetFor, rechargeFormulaOf, ZONE_TERRAIN, entryForMode, modeCountOf, actionChoicesOf, saveModifierFor, resolveChoices, scaledPersistentFormula, persistentScale, BASIC_BURST_FAMILY } from "./npc-basic-burst.mjs";
import { lightAt } from "./light-model.mjs"; // #3650: whether a target stands in bright light
import { readLightSources, tokenPoint } from "./light-adapter.mjs";
import { ridersFor, splitRiders, selfHpLossFor, escapeRecord } from "./burst-riders.mjs"; // #3649; #3828: the Escape record of a held condition
import { addPersistentDamage } from "./hazard-routine-save.mjs"; // #3649: persistent damage on a failure
import { stepToward } from "./npc-step.mjs"; // #3647: the Stride after the burst
import { stateFor, DETECTION } from "./stealth-detection.mjs"; // #3647: whether the user is hidden from a target
import { troopSegments, troopTokens, segmentViews, segmentLabel } from "./troop-segments.mjs"; // #4383: segmentViews, segmentLabel
import { areaDamageOptionsFor } from "./area-damage-option.mjs";
import { inlineDcBonus } from "./inline-dc-bonus.mjs";
import { isDamageWrapperInstalled, iwrKeysSeen } from "./damage-wrapper-state.mjs"; // #3726: the weaker-of key needs the applyDamage wrapper (a leaf with no imports)
import { burstAvailable, burstFrequencyOf, frequencyLabelOf, spendBurstFrequency } from "./burst-frequency.mjs"; // #3653: the use frequency

const MODULE_ID = "pf2e-dungeon-crawl";
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const DEGREE_LABEL = { criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" };
const SAVE_DEGREE = ["criticalFailure", "failure", "success", "criticalSuccess"];
const live = (c) => c?.token && !c.isDefeated;
/** A token's elevation in feet (the document's, else the object's), or NaN when it cannot be read. */
const elevationOf = (token) => Number(token?.document?.elevation ?? token?.elevation);
/** Whether the user is hidden, undetected or unnoticed from `target` in the detection matrix (a missing row reads observed: an NPC troop is only ever
 * recorded there when the matrix holds NPC sneakers, so this is inert until it does). */
const hiddenFrom = (combat, user, target) => [DETECTION.HIDDEN, DETECTION.UNDETECTED, DETECTION.UNNOTICED].includes(stateFor(combat.getFlag?.(MODULE_ID, "detection"), user.id, target.id));
/** The key of a damage line's one evaluated roll (a precision line is rolled apart from a first line of the same dice and type). */
const lineKey = (l) => `${l.formula}|${l.type}${l.precision ? "|precision" : ""}`;
/** A recharging ability is available when it has no recharge or its store says so. */
const available = (combat, combatant, entry, item, core) => !entry.recharge || (typeof core.isAbilityRecharged === "function" && core.isAbilityRecharged(combat, combatant.id, core.actionItemSlug(item)));

/**
 * #3650: whether `victim`'s token stands in bright light now (`lightAt` over the scene's sources at the token's centre), or null when it cannot be read
 * (no scene, no token, no scene darkness, a throw): an unreadable light is never a guessed penalty.
 */
function brightAt(combat, victim) {
  try {
    const token = victim?.token?.document ?? victim?.token ?? null;
    const scene = combat?.scene ?? token?.parent ?? null;
    if (!scene || !token || !Number.isFinite(Number(scene.environment?.darknessLevel ?? scene.darkness))) return null;
    const point = tokenPoint(scene, token);
    return point ? lightAt(readLightSources(scene), point).level === "bright" : null;
  } catch {
    return null;
  }
}

/**
 * #3650: the pf2e Modifier a row's `saveModifier` puts on one target's save (a bright-light target only), and a GM note when it could not be decided or
 * applied. NAMED LIMIT (fail-open for the target): an unreadable light, or a missing Modifier class, applies no penalty; the note says so, so the GM can
 * apply it by hand. `{ modifiers, note }`.
 */
function saveModifiersFor(combat, entry, victim, item) {
  const bright = brightAt(combat, victim);
  const m = saveModifierFor(entry, { brightLight: bright === true });
  const label = `${entry.saveModifier.value} ${entry.saveModifier.type} penalty to ${nameOf(victim)}'s save`;
  if (bright === null) return { modifiers: [], note: `${item.name}: the light at ${nameOf(victim)} could not be read; if it stands in bright light, apply the ${label} by hand` };
  if (!m) return { modifiers: [], note: null };
  const Modifier = globalThis.game?.pf2e?.Modifier;
  if (typeof Modifier !== "function") return { modifiers: [], note: `${item.name}: ${nameOf(victim)} stands in bright light but the modifier class is unavailable; apply the ${label} by hand` };
  return { modifiers: [new Modifier({ slug: `${(item.slug ?? "burst")}-light`, label: `${item.name} (bright light)`, modifier: m.value, type: m.type })], note: null };
}

/** #3653: the world clock (seconds) the per-10-minutes and per-minute frequencies read; this file never imports the combat core. */
const worldNow = () => globalThis.game?.time?.worldTime;
/** #3653: whether the burst's use frequency (once per round, per day, ...) leaves a use; true for an ability with none. */
const frequencyLeft = (combat, combatant, item, entry, core) => burstAvailable(combat, combatant, item, entry, core, worldNow());

/** The item's own action cost (1-3), or null when it is not a 1-3 action activity. */
const costOf = (item) => {
  const n = item?.system?.actions?.value;
  return Number.isInteger(n) && n >= 1 && n <= 3 ? n : null;
};

/** The placements of the burst centred on each foe within range: the foes and allies (the user included, a burst hits its own caster) it catches. */
async function placementsFor(combat, combatant, entry, core) {
  const foes = (core.combatantTargets(combat, combatant) ?? []).filter(live);
  const others = (core.combatantAllies(combat, combatant) ?? []).filter(live);
  // #3911: a burst is centred on a foe and CAN hit its own caster; a cone starts at its caster's corner (his centre is the polygon's vertex, which the
  // containment test counts as inside), so a cone never catches him and he is not one of its allies.
  const allies = entry.shape === "cone" ? others : [...others, ...(live(combatant) ? [combatant] : [])];
  const gridSize = combat.scene?.grid?.size ?? 100;
  const gridDistanceFt = combat.scene?.grid?.distance ?? 5;
  if (entry.shape === "cone") { // #3650: a cone starts at the caster and has no range; its length is the size
    const length = burstFeetFor(entry, troopSegments(combatant.actor));
    if (!foes.length) return { placements: [], burstFeet: null, rangeByFoe: new Map() };
    return { placements: (await core.computeConePlacements(combat, combatant.token, foes, length, allies)) ?? [], burstFeet: length, rangeByFoe: new Map() };
  }
  const sources = troopTokens(combatant);
  const userElevation = elevationOf(combatant.token);
  const rangeByFoe = new Map(); // #3774: the range that applies to each foe, the one source the offer and its summary both read
  const inRange = foes.filter((f) => { // #3647: a rangeBonus row reaches further when the user is above this target
    const range = rangeFeetFor(entry, { userElevation, targetElevation: elevationOf(f.token) });
    rangeByFoe.set(f.id, range);
    return sources.some((s) => core.pf2eDistanceFeet(s, f.token, gridSize, gridDistanceFt) <= range);
  });
  if (!inRange.length) return { placements: [], burstFeet: null, rangeByFoe };
  const burstFeet = burstFeetFor(entry, troopSegments(combatant.actor));
  const centers = inRange.map((f) => ({ centerType: "opponent", centerId: f.id, originToken: f.token }));
  return { placements: (await core.computeAreaPlacements(combat, centers, foes, allies, burstFeet)) ?? [], burstFeet, rangeByFoe };
}

/**
 * The npcSelf vocabulary entries `item` offers `combatant`: one per alternative area (#3650 `modes`) and per affordable action count
 * (`damageByActions`), each at the centre within range that catches the most foes and no ally (a cone: the aim that does). A plain row offers at most one.
 */
export async function basicBurstEntries(combat, combatant, item, row, actionsRemaining, core) {
  try {
    if (!available(combat, combatant, row, item, core) || !frequencyLeft(combat, combatant, item, row, core)) return [];
    const out = [];
    const variants = modeCountOf(row) > 1 || actionChoicesOf(row)[0] !== null;
    const cloak = cloakActive(combatant.actor); // #3729: Tine and Tide's areas depend on the Cloak of High Tide
    for (let modeIndex = 0; modeIndex < modeCountOf(row); modeIndex++) {
      if (!modeApplies(row, modeIndex, { cloak })) continue;
      for (const damageActions of actionChoicesOf(row)) {
        const cost = damageActions ?? costOf(item);
        const entry = resolveChoices(entryForMode(row, modeIndex, damageActions), selectionFor(item)); // #3652: a type chosen at use is the item's own selection
        if (!entry || cost === null || cost > actionsRemaining) continue;
        const { placements, burstFeet, rangeByFoe } = await placementsFor(combat, combatant, entry, core);
        const best = placements
          .filter((p) => p.affected?.length > 0 && !(p.affectedAllies?.length > 0))
          .reduce((a, b) => (!a || b.affected.length > a.affected.length ? b : a), null);
        if (!best) continue;
        const names = best.affected.map((o) => o.name).join(", ");
        const area = entry.shape === "cone" ? `${burstFeet}-foot cone` : `${burstFeet}-foot burst within ${rangeByFoe.get(best.centerId) ?? entry.rangeFeet} feet`;
        const damage = variants ? `, ${entry.damage.map((d) => `${d.formula} ${d.type}`).join(" and ")}` : ""; // #3650: the alternatives differ by damage, so say it
        out.push({
          itemId: item.id, slug: core.actionItemSlug(item), name: item.name, family: BASIC_BURST_FAMILY, cost, traits: core.featGatingTraits(item),
          hpFraction: null, tier: 2, effectSummary: null, durationLabel: null, frequencyLabel: frequencyLabelOf(burstFrequencyOf(item, row)) || null, // #3653
         
          targetId: best.centerId ?? null, centerType: best.centerType, centerId: best.centerId ?? null, affectedIds: best.affected.map((o) => o.id),
          ...placementNoteOf(best, placements.filter((p) => p.affected?.length > 0), CHOOSER_WHY.basicBurst, item.name), // #4242: why this centre; only a measured placement carries one
          modeIndex, ...(damageActions !== null ? { damageActions } : {}), // #3650: execution re-reads this mode, so a changed row is a no-op
          summary: `${item.name} (${cost} action${cost > 1 ? "s" : ""}): ${area}${damage}, ${entry.save.type} DC ${entry.save.dc} basic (hits ${names})`,
        });
      }
    }
    return out;
  } catch (err) {
    console.warn(`${MODULE_ID} | #3481: offering ${item?.name} failed:`, err?.message ?? err);
    return [];
  }
}

/**
 * #4483: the placements `executeBasicBurst` would compute for the burst `candidate` names (the same row, mode and choice resolution, the same `placementsFor`), or null for a stale
 * mode, an unreviewed item or a cone (a cone has no centre to choose). Read by the scratch burst centre option only; `core` is `executeBasicBurst`'s.
 */
export async function burstPlacementsFor(combat, combatant, item, candidate, core) {
  const row = basicBurstEntryFor(item);
  const entry = row ? resolveChoices(entryForMode(row, candidate?.modeIndex ?? 0, candidate?.damageActions ?? null), selectionFor(item)) : null;
  if (!entry || entry.shape === "cone") return null;
  const { placements } = await placementsFor(combat, combatant, entry, core);
  return placements;
}

/** #3652: an item's own selection for a choice key (`flags.pf2e.rulesSelections.<key>`; the description reads the same object as `flags.system`), or undefined. */
const selectionFor = (item) => (key) => item?.flags?.pf2e?.rulesSelections?.[key] ?? item?.flags?.system?.rulesSelections?.[key];

/** #3652: whether `actor` is immune to `type` damage (so a persistent condition of that type is not applied); the live immunities are `{ type }` objects, a Set or an Array. */
function immuneTo(actor, type) {
  try {
    return Array.from(actor?.system?.attributes?.immunities ?? []).some((i) => (i?.type ?? i) === type);
  } catch {
    return false;
  }
}

const damageClass = () => globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");

/** Runs `item` against everyone in the burst centred on `candidate.targetId`. Returns `{ performed, text?, gmNote?, damagedIds? }`. */
export async function executeBasicBurst(combat, combatant, item, candidate, core) {
  const noop = { performed: false };
  const row = basicBurstEntryFor(item);
  const entry = row ? resolveChoices(entryForMode(row, candidate?.modeIndex ?? 0, candidate?.damageActions ?? null), selectionFor(item)) : null; // #3650: null for a stale mode; #3652: or a type selection no longer legal
  const cost = candidate?.damageActions ?? costOf(item);
  const modeStale = !modeApplies(row, candidate?.modeIndex ?? 0, { cloak: cloakActive(combatant?.actor) }); // #3729: the cloak flipped since the offer: a stale mode is a no-op
  if (!entry || modeStale || cost === null || cost > (candidate?.cost ?? cost) || !available(combat, combatant, entry, item, core) || !frequencyLeft(combat, combatant, item, row, core)) return noop;
  const aim = (combat.combatants ?? []).find((c) => c.id === candidate?.targetId);
  if (!live(aim)) return noop;
  const { placements, burstFeet } = await placementsFor(combat, combatant, entry, core);
  const placement = placements.find((p) => p.centerId === aim.id);
  const byId = new Map((combat.combatants ?? []).map((c) => [c.id, c]));
  const caughtEntries = [...(placement?.affected ?? []), ...(placement?.affectedAllies ?? [])];
  // #4383: a troop in the burst saves once per caught segment (Troop Defenses), each with its own result; the placement recorded which segments it caught.
  const victims = fanOutByTokenIds(caughtEntries.map((o) => byId.get(o.id)).filter(Boolean), affectedSegmentsOf(caughtEntries).affectedSegments, segmentViews);
  if (!victims.length) return noop;

  let regionId = null;
  if (entry.zone) { // #3718: before the card, the damage and the saves, so a zone that cannot be made spends nothing
    regionId = await makeZone(combat, combatant, item, entry, aim, burstFeet, core);
    if (!regionId) return noop;
  }
  try {
    await item.toMessage?.();
  } catch (err) {
    console.error(`${MODULE_ID} | #3481: posting ${item.name} failed:`, err?.message ?? err);
  }
  const DamageRoll = damageClass();
  const notes = [];
  const hidden = new Map(victims.map((v) => [v.id, hiddenFrom(combat, combatant, v)])); // #3647
  // #3651: ALL the row's lines are ONE damage roll for the ability (one chat message, shared dice) and ONE damage application per creature (RAW: one
  // instance with several damage types, so a creature brought to 0 HP has its dying value raised once). `rolled[i]` is the line of instance i.
  const rolled = entry.damage.filter((l) => !l.persistent && !(l.precision && ![...hidden.values()].some(Boolean))); // nobody the user is hidden from: the precision dice are never rolled
  let shared = null;
  if (rolled.length) {
    try {
      shared = new DamageRoll(rolled.map((l) => `(${l.formula})[${l.type}]`).join(","));
      await shared.evaluate();
      if ((shared.instances?.length ?? 0) !== rolled.length) throw new Error(`${shared.instances?.length ?? 0} damage instances for ${rolled.length} lines`);
      try {
        await shared.toMessage?.({ flavor: `${item.name}: ${rolled.map((l) => `${l.formula} ${l.type}`).join(" + ")}` });
      } catch (err) {
        console.warn(`${MODULE_ID} | #3481: posting ${item.name}'s damage roll failed:`, err?.message ?? err);
      }
    } catch (err) {
      shared = null;
      console.error(`${MODULE_ID} | #3481: rolling ${item.name}'s damage failed:`, err?.message ?? err);
      notes.push(`${item.name}: the damage roll failed (${err?.message ?? err}); apply it by hand`);
    }
  }
  /** The roll one creature takes: the shared roll when every line hits it, else a fresh roll of the evaluated totals of just its lines (no dice re-rolled; #3651 route C). */
  const rollFor = async (hitIndexes) => {
    if (hitIndexes.length === rolled.length) return shared;
    const flat = new DamageRoll(hitIndexes.map((n) => `(${shared.instances[n].total})[${rolled[n].type}]`).join(","));
    await flat.evaluate();
    return flat;
  };
  const slug = core.actionItemSlug(item);
  const dc = entry.save.dc + inlineDcBonus(combatant.actor, slug);
  const area = core.saveAreaFor(combat, combatant, entry.shape, { centerType: "opponent", centerId: aim.id });
  const lines = [];
  const damagedIds = [];
  const outcomes = []; // #3649: each victim's save degree, for a rider that costs the user
  // #3726: a row's `iwr.weakerOf` goes to the BASE damage call only, in the one-shot `pf2edcIwr` key; without the wrapper nothing that ignores the text is applied
  const bypass = entry.iwr?.weakerOf ? [{ source: item.name, kind: "weakerOf", types: [...entry.iwr.weakerOf], appliesTo: "both" }] : null;
  const wrapperUp = bypass ? (core.wrapperInstalled ?? isDamageWrapperInstalled)() === true : true;
  const keysSeen = bypass && wrapperUp ? core.keysSeen ?? (core.wrapperInstalled ? null : iwrKeysSeen) : null; // the wrapper's own count of keys received: the proof it arrived
  const unwrapped = []; // victims whose base damage was left for the GM
  const critFailed = []; // victims owed the row's by-hand extra damage
  for (const victim of victims) {
    try {
      if (!victim.actor?.saves?.[entry.save.type]) continue;
      const light = entry.saveModifier ? saveModifiersFor(combat, entry, victim, item) : null; // #3650
      if (light?.note) notes.push(light.note);
      const outcome = await core.rollSaveWithReactions(combat, combatant, victim, entry.save.type, dc, { traits: item.system?.traits?.value, area, ...(light ? { modifiers: light.modifiers } : {}) });
      if (!SAVE_DEGREE.includes(outcome)) {
        notes.push(`${nameOf(victim)}: no save result; resolve ${item.name} by hand`);
        continue;
      }
      const hits = shared ? damageLinesFor(entry, victim.actor, { hiddenFromTarget: hidden.get(victim.id) === true }) : []; // a roll that failed is the GM note's
      const hitKeys = hits.map(lineKey);
      const hitIndexes = rolled.map((l, n) => n).filter((n) => hitKeys.includes(lineKey(rolled[n])));
      const held = hitIndexes.length > 0 && !wrapperUp; // #3726: no wrapper, no damage that would ignore the weaker-of text
      if (held) unwrapped.push(nameOf(victim));
      else if (hitIndexes.length) {
        const seenBefore = keysSeen ? keysSeen() : null;
        await core.applyBasicSaveDamage(await rollFor(hitIndexes), outcome, victim, combatant, { rollOptions: areaDamageOptionsFor({ item }), ...(bypass ? { iwrBypass: bypass } : {}) }); // #3385: area iff the item's own text says; #4318: the damaged creature's damage reactions are offered by the funnel's default
        if (seenBefore !== null && keysSeen() === seenBefore) notes.push(`${nameOf(victim)}: the applyDamage wrapper did not receive the weaker-of override (another module's wrapper may be bypassing it), so ${item.name}'s damage used the creature's normal immunities; check its Hit Points and apply the damage by hand`);
      }
      if (hitIndexes.length && !held && outcome !== "criticalSuccess" && !damagedIds.includes(victim.id)) damagedIds.push(victim.id); // #4383: a troop's segments are one combatant
      if (entry.gmNote === "criticalFailureExtraDamage" && outcome === "criticalFailure") critFailed.push(nameOf(victim)); // #3726
      const persisted = await applyPersistentLines(item, victim, hits.filter((l) => l.persistent), outcome, core, notes); // #3652
      outcomes.push(outcome);
      const rider = await applyRiders(combat, combatant, item, victim, ridersFor(entry, outcome), core, regionId, outcome); // #3649: after this creature's damage; #3718: the Region that holds it
      notes.push(...rider.notes);
      lines.push(`${segmentLabel(victim)}${nameOf(victim)} ${DEGREE_LABEL[outcome]} the ${entry.save.type} save${hits.length ? ` (${hits.map((d) => `${d.formula} ${d.persistent ? "persistent " : ""}${d.type}`).join(" and ")})` : ""}${persisted}${rider.text}`);
    } catch (err) {
      console.error(`${MODULE_ID} | #3481: ${item.name} against ${nameOf(victim)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(victim)}: ${item.name} failed (${err?.message ?? err}); resolve it by hand`);
    }
  }
  if (unwrapped.length) await whisperUnwrapped(core, item, unwrapped, notes); // #3726
  if (critFailed.length) notes.push(`${item.name}: ${critFailed.join(", ")} critically failed the save and take the additional damage the ability's text gives after doubling: apply it by hand`); // #3726: the module has no typed flat-damage rider
  const splash = await applySplash(combat, combatant, item, entry, aim, victims, burstFeet, core, notes); // #3652: once, after the burst
  if (!lines.length && !notes.length && !selfHpLossFor(entry, [])) return noop; // #3797: an unconditional HP loss still happens with nobody to save
  const loss = await selfLoss(combat, combatant, item, entry, outcomes, core); // #3649: once per use, never per victim
  notes.push(...loss.notes);
  const after = await afterBurst(combat, combatant, item, entry, aim, burstFeet, core);
  notes.push(...after.notes);
  try { // #3653: the use is spent once, after the burst resolved (never for a no-op above)
    await spendBurstFrequency(combat, combatant, item, entry, core, worldNow());
  } catch (err) {
    console.error(`${MODULE_ID} | #3653: spending ${item.name}'s use frequency failed:`, err?.message ?? err);
    notes.push(`${item.name}: its use frequency could not be recorded (${err?.message ?? err}); it is spent for ${frequencyLabelOf(burstFrequencyOf(item, entry)).replace(/^once /, "")}`);
  }
  return {
    performed: true, tone: "success", damagedIds,
    text: `${item.name} (${burstFeet}-foot ${entry.shape}): ${lines.join("; ")}${splash}${loss.text}${after.text}`,
    ...(notes.length ? { gmNote: notes.join("\n") } : {}),
  };
}

/** #3726: the GM whisper when the applyDamage wrapper is missing and a weaker-of row's base damage was left unapplied (a note on the card too when the whisper fails). */
async function whisperUnwrapped(core, item, names, notes) {
  const text = `${item.name}: the applyDamage wrapper is not installed, so no damage was applied to ${names.join(", ")}; apply the weaker of the resistance or immunity by hand (a creature with both uses its resistance; with an immunity alone it is immune)`;
  try {
    await core.whisperGmContent(`<p>${esc(text)}</p>`);
  } catch (err) {
    console.warn(`${MODULE_ID} | #3726: whispering ${item.name}'s missing-wrapper note failed:`, err?.message ?? err);
    notes.push(text);
  }
}

/**
 * #3718: the timed difficult-terrain Region of a row's `zone`: a circle of the burst's radius at the burst centre (the aim's token centre), the
 * module's plain difficult terrain (ZONE_TERRAIN), removed on the world clock after `durationSeconds`. Returns its id, or null after telling the GM
 * the action was not spent (Solidify Mist's wording); never throws.
 */
async function makeZone(combat, combatant, item, entry, aim, burstFeet, core) {
  try {
    const grid = combat.scene?.grid ?? {};
    const gridSize = grid.size ?? 100;
    const doc = aim.token?.document ?? aim.token;
    const made = await core.createZone(combat.scene, {
      name: item.name,
      shape: "burst",
      distanceFeet: burstFeet,
      center: { x: (doc?.x ?? 0) + ((doc?.width ?? 1) * gridSize) / 2, y: (doc?.y ?? 0) + ((doc?.height ?? 1) * gridSize) / 2 },
      gridSize,
      gridDistance: grid.distance ?? 5,
      terrain: { kind: ZONE_TERRAIN.kind, appliesToModes: [...ZONE_TERRAIN.appliesToModes] },
      durationSeconds: entry.zone.durationSeconds,
      sourceTokenId: combatant.token?.id ?? combatant.tokenId ?? null,
      itemKey: `${core.actionItemSlug(item)}|${combatant.id}`,
    });
    if (!made?.regionId) throw new Error("the Region was not created");
    return made.regionId;
  } catch (err) {
    console.error(`${MODULE_ID} | #3718: ${item.name} zone failed:`, err?.message ?? err);
    try {
      await core.whisperGmContent?.(`<p>${item.name}: the difficult-terrain zone could not be created, so the action was not spent; resolve it by hand.</p>`);
    } catch (e) {
      console.error(`${MODULE_ID} | #3718: telling the GM about ${item.name}'s zone failed:`, e?.message ?? e);
    }
    return null;
  }
}

/**
 * #3652: the persistent lines of one creature's hits, each as a persistent-damage condition scaled by its save (`persistentScale`, the system's own
 * `alter` result), none when the creature is immune to the type. Returns card text; a failure is a GM note and never stops the burst.
 */
async function applyPersistentLines(item, victim, lines, outcome, core, notes) {
  const parts = [];
  for (const l of lines) {
    const formula = scaledPersistentFormula(l.formula, persistentScale(outcome));
    if (!formula) continue;
    if (immuneTo(victim.actor, l.type)) {
      parts.push(`immune to ${l.type}`);
      continue;
    }
    try {
      await (core.addPersistentDamage ?? addPersistentDamage)(victim.actor, { formula, type: l.type });
      parts.push(`${formula} persistent ${l.type}`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3652: ${item.name}'s persistent damage to ${nameOf(victim)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(victim)}: ${formula} persistent ${l.type} from ${item.name} could not be applied; apply it by hand`);
    }
  }
  return parts.length ? `; ${parts.join(", ")}` : "";
}

/**
 * #3652: a row's `splash` ring ("Creatures adjacent to the burst take 1d4 splash fire damage"): one roll of the splash lines, taken once by each creature
 * within the splash feet of the burst's area and not in it (allies and the user included, as an area affects everyone), no save and no scaling.
 * NAMED LIMIT: dealt as plain damage of its type; the splash damage category is not set on it. Returns card text.
 */
async function applySplash(combat, combatant, item, entry, aim, victims, burstFeet, core, notes) {
  if (!entry.splash?.length) return "";
  try {
    const foes = (core.combatantTargets(combat, combatant) ?? []).filter(live);
    const others = (core.combatantAllies(combat, combatant) ?? []).filter(live);
  // #3911: a burst is centred on a foe and CAN hit its own caster; a cone starts at its caster's corner (his centre is the polygon's vertex, which the
  // containment test counts as inside), so a cone never catches him and he is not one of its allies.
  const allies = entry.shape === "cone" ? others : [...others, ...(live(combatant) ? [combatant] : [])];
    const feet = Math.max(...entry.splash.map((sp) => sp.feet));
    const [ring] = (await core.computeAreaPlacements(combat, [{ centerType: "opponent", centerId: aim.id, originToken: aim.token }], foes, allies, burstFeet + feet)) ?? [];
    const inside = new Set(victims.map((v) => v.id));
    const byId = new Map((combat.combatants ?? []).map((c) => [c.id, c]));
    const outside = [...(ring?.affected ?? []), ...(ring?.affectedAllies ?? [])].filter((o) => !inside.has(o.id)).map((o) => byId.get(o.id)).filter(Boolean);
    if (!outside.length) return "";
    const roll = new (damageClass())(entry.splash.map((sp) => `(${sp.formula})[${sp.type}]`).join(","));
    await roll.evaluate();
    try {
      await roll.toMessage?.({ flavor: `${item.name} (splash): ${entry.splash.map((sp) => `${sp.formula} ${sp.type}`).join(" + ")}` });
    } catch (err) {
      console.warn(`${MODULE_ID} | #3652: posting ${item.name}'s splash roll failed:`, err?.message ?? err);
    }
    const names = [];
    for (const o of outside) {
      try {
        await core.applyBasicSaveDamage(roll, "failure", o, combatant, { rollOptions: areaDamageOptionsFor({ item }) }); // no save: the full roll
        names.push(nameOf(o));
      } catch (err) {
        console.error(`${MODULE_ID} | #3652: ${item.name}'s splash on ${nameOf(o)} failed:`, err?.message ?? err);
        notes.push(`${nameOf(o)}: the splash from ${item.name} failed (${err?.message ?? err}); apply it by hand`);
      }
    }
    return names.length ? `; splash ${entry.splash.map((sp) => `${sp.formula} ${sp.type}`).join(" and ")} to ${names.join(", ")}` : "";
  } catch (err) {
    console.error(`${MODULE_ID} | #3652: ${item.name}'s splash failed:`, err?.message ?? err);
    notes.push(`${item.name}: the splash ring failed (${err?.message ?? err}); apply it by hand`);
    return "";
  }
}

/**
 * #3649: one creature's failure riders, after its damage: the conditions and penalties through the combat core's degree applier (it honours the
 * creature's condition immunity and says so), each persistent damage through `addPersistentDamage`. One rider's failure is a note and never stops the
 * others. `{ text, notes }`; the text is "; also <what was applied>" or "".
 */
async function applyRiders(combat, combatant, item, victim, riders, core, regionId = null, outcome = null) {
  if (!riders.length) return { text: "", notes: [] };
  const { degree, persistent, escapes, holds = [] } = splitRiders(riders);
  const parts = [];
  const notes = [];
  if (degree.conditions.length || degree.penalties.length) {
    try {
      const before = new Set(Array.from(victim.actor?.itemTypes?.condition ?? []).map((c) => c?.id));
      const said = await core.applyDegree(combat, combatant, item, victim, degree);
      if (said) parts.push(said);
      await recordHolds(item, combatant, victim, holds, said, regionId, core, notes); // #3718
      for (const e of escapes) await recordEscape(item, combatant, victim, e, before, outcome, core, notes); // #3828
    } catch (err) {
      console.error(`${MODULE_ID} | #3649: ${item.name}'s riders on ${nameOf(victim)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(victim)}: ${item.name}'s conditions could not be applied (${err?.message ?? err}); apply them by hand`);
    }
  }
  for (const p of persistent) {
    try {
      await (core.addPersistentDamage ?? addPersistentDamage)(victim.actor, p);
      parts.push(`${p.formula} persistent ${p.type}`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3649: ${item.name}'s persistent damage to ${nameOf(victim)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(victim)}: ${p.formula} persistent ${p.type} from ${item.name} could not be applied; apply it by hand`);
    }
  }
  return { text: parts.length ? `; also ${parts.join(", ")}` : "", notes };
}

/**
 * #3718: binds each `hold` rider to the Region of the burst, but only for a creature that REALLY gained the condition (the applier's text names it bare:
 * not "(negated)", not "(already at least that)", not FAILED), so a creature already held by the mist, a rune or a web keeps that hold and this effect can
 * never free it. The marker is Solidify Mist's (`endsWhen` escape or the Region ending; the Escape names `subject`). A failure to record leaves the creature
 * Immobilized and tells the GM to remove it by hand; it never stops the burst.
 */
async function recordHolds(item, combatant, victim, holds, said, regionId, core, notes) {
  const applied = String(said ?? "").split(", ");
  for (const h of holds) {
    if (!applied.includes(h.condition)) continue;
    try {
      if (!regionId || typeof core.markHeld !== "function") throw new Error(!regionId ? "no zone Region" : "no way to record a hold");
      await core.markHeld(victim, { zoneRegionId: regionId, escapeDC: h.escapeDC, sourceId: combatant.id, endsWhen: ["escape", "zoneEnds"], subject: h.subject });
    } catch (err) {
      console.error(`${MODULE_ID} | #3718: recording ${item.name}'s hold on ${nameOf(victim)} failed:`, err?.message ?? err);
      notes.push(`${nameOf(victim)}: ${item.name}'s hold could not be recorded (${err?.message ?? err}); remove Immobilized by hand when ${h.subject} let go`);
    }
  }
}

/**
 * #3828: a held condition (Immobilized) the text lets the creature Escape, with the DC the text states: when the creature really gained the condition
 * (an immune creature, or one that already had it from another source, gets no record) one ended-by effect carries the DC, so the existing Escape ends it.
 */
async function recordEscape(item, combatant, victim, { slug, dc }, before, outcome, core, notes) {
  const gained = victim.actor?.getCondition?.(slug);
  if (!gained?.id || before.has(gained.id)) return;
  const label = `${nameOf(victim)}: ${slug[0].toUpperCase()}${slug.slice(1)} from ${item.name}`;
  try {
    if (!core.createEffect) throw new Error("no effect route");
    const record = escapeRecord({ item, combatant, slug, dc, grantedItemIds: [gained.id], outcome });
    await core.createEffect(combatant, item, victim, [], null, {
      name: item.name,
      description: `<p>${esc(item.name)}: ${esc(slug)}. Escape (DC ${esc(dc)}) ends it.</p>`,
      flags: { [MODULE_ID]: { agentSelfEffect: true, endedBy: record } },
    });
  } catch (err) {
    console.warn(`${MODULE_ID} | #3828: ${item.name}'s Escape record on ${nameOf(victim)} failed:`, err?.message ?? err);
    notes.push(`${label} has no Escape record (${err?.message ?? err}); it can be ended by an Escape (DC ${dc}) rolled by hand`);
  }
}

/** #3649: a `selfHpLoss` rider ("the swarm then loses 1d4 Hit Points"): HP loss, not typed damage, rolled once and taken by the user once. `{ text, notes }`. */
async function selfLoss(combat, combatant, item, entry, outcomes, core) {
  const formula = selfHpLossFor(entry, outcomes);
  if (!formula) return { text: "", notes: [] };
  try {
    const roll = await new globalThis.Roll(formula).evaluate();
    if (typeof core.applyHpLoss !== "function") return { text: `; ${nameOf(combatant)} loses ${roll.total} Hit Points`, notes: [`${nameOf(combatant)} loses ${roll.total} Hit Points after ${item.name}; apply it by hand`] };
    await core.applyHpLoss(combat, combatant, roll.total);
    return { text: `; ${nameOf(combatant)} loses ${roll.total} Hit Points`, notes: [] };
  } catch (err) {
    console.error(`${MODULE_ID} | #3649: ${item.name}'s Hit Point loss failed:`, err?.message ?? err);
    return { text: "", notes: [`${nameOf(combatant)} loses ${formula} Hit Points after ${item.name} (${err?.message ?? err}); apply it by hand`] };
  }
}

/**
 * #3647: what follows a burst that resolved: the recharge (the dice rolled and stored by the combat core), the GM-only extinguish note, and the troop's
 * Stride toward the burst's centre. Each part swallows its own failure into a note; the burst itself already happened. `{ text, notes }`.
 */
async function afterBurst(combat, combatant, item, entry, aim, burstFeet, core) {
  const notes = [];
  let text = "";
  const formula = rechargeFormulaOf(entry);
  if (formula) {
    try {
      await core.setAbilityRecharge(combat, combatant.id, core.actionItemSlug(item), formula);
      text += `; ${item.name} recharges (${formula} rounds)`;
    } catch (err) {
      console.error(`${MODULE_ID} | #3647: recording ${item.name}'s recharge failed:`, err?.message ?? err);
      notes.push(`${item.name}: its recharge could not be recorded (${err?.message ?? err}); it cannot be used again for ${formula} rounds`);
    }
  }
  if (entry.gmNote === "extinguishFire") {
    try {
      await core.whisperGmContent(`<p><strong>${esc(item.name)}:</strong> all non-magical fire in the ${burstFeet}-foot burst around ${esc(nameOf(aim))} is extinguished: remove it by hand.</p>`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3647: whispering ${item.name}'s extinguish note failed:`, err?.message ?? err);
      notes.push(`${item.name}: all non-magical fire in the ${burstFeet}-foot burst around ${nameOf(aim)} is extinguished; remove it by hand`);
    }
  }
  if (entry.gmNote === "tremorTerrain") {
    try {
      await core.whisperGmContent(`<p><strong>${esc(item.name)}:</strong> earth and stone in the ${burstFeet}-foot burst around ${esc(nameOf(aim))} is difficult terrain until the start of ${esc(nameOf(combatant))}'s next turn: mark it by hand.</p>`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3649: whispering ${item.name}'s terrain note failed:`, err?.message ?? err);
      notes.push(`${item.name}: earth and stone in the ${burstFeet}-foot burst around ${nameOf(aim)} is difficult terrain until the start of ${nameOf(combatant)}'s next turn; mark it by hand`);
    }
  }
  if (entry.gmNote === "plantsItself") { // #3718: Take Root's requirement and the planting, which are the GM's to confirm
    try {
      await core.whisperGmContent(`<p><strong>${esc(item.name)}:</strong> ${esc(nameOf(combatant))} must be on the ground, and plants itself there: confirm it was on the ground and mark it planted by hand.</p>`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3718: whispering ${item.name}'s planting note failed:`, err?.message ?? err);
      notes.push(`${item.name}: ${nameOf(combatant)} must be on the ground and plants itself there; confirm it by hand`);
    }
  }
  const move = entry.after?.move;
  if (move) {
    try {
      const r = await stepToward(combat, combatant, aim, core, { posture: "approach", feet: move.feet });
      text += r.moved ? `; the troop moves toward ${nameOf(aim)}` : "";
      if (!r.moved) notes.push(`${nameOf(combatant)} could not move toward ${nameOf(aim)} after ${item.name} (${r.status ?? "blocked"})`);
    } catch (err) {
      console.warn(`${MODULE_ID} | #3647: the Stride after ${item.name} failed:`, err?.message ?? err);
      notes.push(`${nameOf(combatant)}: the Stride after ${item.name} failed (${err?.message ?? err})`);
    }
  }
  return { text, notes };
}

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
