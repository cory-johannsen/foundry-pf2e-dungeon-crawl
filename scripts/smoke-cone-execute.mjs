/**
 * #2418: the Foundry half of the Tor Linnorm's Pyroclastic Breath smoke (pure half and the rules text: smoke-cone.mjs).
 *
 * `recordSmoke`: after the breath resolves, one cone Region is created from the breath's own placement (origin at the breather's token
 * centre, direction towards the aimed creature), carrying the module's `spellRegion` flag (so the existing expiry sweep and the
 * combat-end removal in spell-region.mjs delete it: no second cleanup) and the `smoke` record.
 *
 * `runSmokeBlast`: at the start of the breather's next turn, once, every creature whose token centre is inside the cone rolls the basic
 * Reflex save and takes the extra damage scaled by the degree (allies and the breather too: "all creatures in the area"). `blastDone`
 * is stored before anything rolls, so a repeated hook cannot blast twice.
 *
 * `runSmokeTurnEnd`: at the end of a creature's own turn. Inside the smoke now and also at the end of its previous turn (`insideSince`
 * holds the round it was first seen inside) counts as a round in the smoke: the Fortitude save, Blinded on a failure. A creature seen
 * outside loses its stamp. The module cannot see open eyes, so the card says so (GM note); wind is a GM note too.
 *
 * #2388: this file never imports the combat core. `core` (dungeon-combat.mjs SMOKE_CORE): isActiveGm(), isModuleCombat(combat),
 * rollSave(combat, caster, target, saveSlug, dc, { traits, area }) -> degree name | null, saveAreaFor(combat, caster, "cone", ctx),
 * applyDegree(combat, combatant, item, target, degree) -> text, applyDefeat(target).
 */
import { tokenCenter } from "./combat-primitives.mjs";
import { MODULE_ID, castKeyOf, listOf, moduleFlagOf } from "./spell-region.mjs";
import { SMOKE_FLAG, smokeEntryFor, coneFromPlacement, buildSmokeRecord, buildConeRegionData, coneContains } from "./smoke-cone.mjs";
import { troopHasCondition, segmentViews, segmentLabel } from "./troop-segments.mjs"; // #3480; #4393
import { offerEnemyDamageReactions } from "./damage-reactions.mjs"; // #4236: a leaf

const worldNow = () => globalThis.game?.time?.worldTime ?? 0;
const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "a creature";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]);
const smokeOf = (region) => region?.flags?.[MODULE_ID]?.[SMOKE_FLAG] ?? region?.getFlag?.(MODULE_ID, SMOKE_FLAG) ?? null;
const shapeOf = (region) => listOf(region?.shapes)[0] ?? null;
const smokeRegions = (scene, now) => listOf(scene?.regions).filter((r) => {
  const smoke = smokeOf(r);
  const expires = moduleFlagOf(r)?.expiresAtWorldTime;
  return smoke && shapeOf(r)?.type === "cone" && !(Number.isFinite(expires) && expires <= now);
});
/** A Region update MERGES an object value into the stored flag (it does not replace it): this only adds or changes keys. */
const storeSmoke = (region, smoke) => region.update({ [`flags.${MODULE_ID}.${SMOKE_FLAG}`]: smoke });
/** Removing a key needs Foundry's explicit deletion syntax: a merge keeps a key that is merely absent from the object written. */
const dropStamp = (region, combatantId) => region.update({ [`flags.${MODULE_ID}.${SMOKE_FLAG}.insideSince.-=${combatantId}`]: null });
const centerOf = (combatant, scene) => (combatant?.token ? tokenCenter(combatant.token, scene?.grid?.size ?? 100) : null);
/** In the smoke: the token centre is inside the cone, but not AT its origin: that point is the breather's own space, which its cone never covers (a creature that moves away and back is in it). */
function insideOf(region, combatant, scene) {
  const shape = shapeOf(region);
  const point = centerOf(combatant, scene);
  if (point && shape && Math.hypot(point.x - shape.x, point.y - shape.y) < 1) return false;
  return coneContains(shape, point);
}
const gmCard = (content) => globalThis.ChatMessage?.create?.({ content, whisper: globalThis.ChatMessage?.getWhisperRecipients?.("GM")?.map((u) => u.id) });

/**
 * Records the smoke after a resolved breath. `breath` is `{ item, centerId, centerType }`. Returns `{ placed, reason? }`; never throws
 * (a failure is warned and the breath goes on).
 */
export async function recordSmoke(combat, combatant, breath, core) {
  try {
    const { item } = breath;
    const entry = smokeEntryFor(item);
    if (!entry) return { placed: false, reason: "no reviewed entry" };
    if (!core.isActiveGm()) return { placed: false, reason: "not the active GM" };
    const scene = combat?.scene;
    if (!scene || !combatant?.token) return { placed: false, reason: "no scene or token" };
    const gridSize = scene.grid?.size ?? 100;
    const aim = listOf(combat.combatants).find((c) => c.id === breath.centerId);
    const cone = coneFromPlacement(entry, centerOf(combatant, scene), centerOf(aim, scene), gridSize);
    if (!cone) return { placed: false, reason: "no cone" };
    const castKey = castKeyOf({ sceneId: scene.id, combatantId: combatant.id, spellId: item.id, round: combat.round, turn: combat.turn, centerType: breath.centerType, centerId: breath.centerId });
    if (listOf(scene.regions).some((r) => moduleFlagOf(r)?.castKey === castKey)) return { placed: false, reason: "already placed for this cast" };
    const record = buildSmokeRecord(entry, combatant, item, worldNow(), castKey);
    await scene.createEmbeddedDocuments("Region", [buildConeRegionData({ cone, record, name: `${item.name}: smoke` })]);
    return { placed: true };
  } catch (err) {
    console.warn(`${MODULE_ID} | #2418: recording the smoke failed:`, err?.message ?? err);
    return { placed: false, reason: err?.message ?? String(err) };
  }
}

const DEGREE_TEXT = { criticalSuccess: "critical success", success: "success", failure: "failure", criticalFailure: "critical failure" };

/** The smoke's extra damage on one creature, scaled by the basic save degree (critical success none, success half, failure full, critical failure double). Returns the degree, or null when it could not be rolled. */
async function blastOne(combat, source, item, smoke, target, core) {
  const outcome = await core.rollSave(combat, source, target, "reflex", smoke.dcReflex, { traits: item?.system?.traits?.value, area: core.saveAreaFor(combat, source, "cone", {}) });
  if (!outcome) return null;
  if (outcome !== "criticalSuccess") {
    const DamageRollClass = globalThis.CONFIG?.Dice?.rolls?.find((c) => c.name === "DamageRoll");
    const roll = new DamageRollClass(`(${smoke.damage})[${smoke.type}]`);
    await roll.evaluate();
    const scaled = outcome === "success" ? await roll.alter(0.5, 0) : outcome === "criticalFailure" ? await roll.alter(2, 0) : roll;
    await offerEnemyDamageReactions(combat, source, target, { damage: scaled, token: target.token, outcome }); // dmg-reaction: wired the smoke cone blast
    await core.applyDefeat(target);
  }
  return outcome;
}

/**
 * The start of `combatant`'s turn: the extra blast of each of its smokes that has not blasted yet. Active GM only, module combats only;
 * one creature's failure never stops the rest and nothing is thrown.
 */
export async function runSmokeBlast(combat, combatant, core) {
  try {
    if (!combat || !combatant || !core.isActiveGm() || !core.isModuleCombat(combat)) return;
    const scene = combat.scene;
    for (const region of smokeRegions(scene, worldNow())) {
      const smoke = smokeOf(region);
      if (smoke.sourceCombatantId !== combatant.id || smoke.blastDone) continue;
      await storeSmoke(region, { ...smoke, blastDone: true }); // before anything rolls: a repeated hook finds it done
      const item = combatant.actor?.items?.get?.(smoke.itemId) ?? null;
      const lines = [];
      // #4393: a troop's segments are each in or out of the smoke on their own token and each rolls its own save ("make any checks or saves separately for each segment")
      for (const target of listOf(combat.combatants).flatMap((c) => segmentViews(c))) {
        if (target.isDefeated || !target.actor || !insideOf(region, target, scene)) continue;
        try {
          const outcome = await blastOne(combat, combatant, item, smoke, target, core);
          lines.push(`${esc(segmentLabel(target))}${esc(nameOf(target))}: ${outcome ? DEGREE_TEXT[outcome] ?? esc(outcome) : "could not be rolled, apply by hand"}`);
        } catch (err) {
          console.error(`${MODULE_ID} | #2418: the smoke blast on ${nameOf(target)} failed:`, err?.message ?? err);
          lines.push(`${esc(nameOf(target))}: could not be resolved, apply by hand`);
        }
      }
      const remaining = Math.max(0, (moduleFlagOf(region)?.expiresAtWorldTime ?? worldNow()) - worldNow());
      await gmCard(
        `<p><strong>${esc(smoke.itemName)}: smoke</strong> (${esc(nameOf(combatant))}): scorching smoke deals ${esc(smoke.damage)} ${esc(smoke.type)} (basic Reflex DC ${smoke.dcReflex}). ` +
          `A creature that spends a full round in it must succeed at a Fortitude DC ${smoke.dcFortitude} save or be Blinded for ${smoke.blindSeconds / 60} minute. The smoke lasts about ${Math.ceil(remaining / 6)} more rounds.</p>` +
          `<p>${lines.join("<br>") || "No creature in the area."}</p><p><em>GM: open eyes are not checked, and strong wind shortens the smoke to 5 rounds.</em></p>`,
      );
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2418: the smoke blast failed:`, err?.message ?? err);
  }
}

/**
 * The end of `combatant`'s own turn: a creature inside the smoke at this end and at the end of its previous turn has spent a round in
 * it. Never throws.
 */
export async function runSmokeTurnEnd(combat, combatant, core) {
  try {
    if (!combat || !combatant || combatant.isDefeated || !core.isActiveGm() || !core.isModuleCombat(combat)) return;
    const scene = combat.scene;
    const round = combat.round ?? 0;
    for (const region of smokeRegions(scene, worldNow())) {
     // #4393: each segment of a troop spends its own rounds in the smoke (its stamp is keyed by the segment's token) and rolls its own Fortitude save
     for (const seg of segmentViews(combatant)) {
      const smoke = smokeOf(region);
      const stampKey = seg.segmentTokenId != null ? `${combatant.id}:${seg.segmentTokenId}` : combatant.id;
      const since = smoke.insideSince?.[stampKey];
      const inside = insideOf(region, seg, scene);
      if (!inside) {
        if (since !== undefined) {
          await dropStamp(region, stampKey);
        }
        continue;
      }
      if (since === undefined) {
        await storeSmoke(region, { ...smoke, insideSince: { ...smoke.insideSince, [stampKey]: round } });
        continue;
      }
      if (!(since < round)) continue; // seen inside already this round
      await storeSmoke(region, { ...smoke, insideSince: { ...smoke.insideSince, [stampKey]: round } });
      const source = listOf(combat.combatants).find((c) => c.id === smoke.sourceCombatantId) ?? combatant;
      const outcome = await core.rollSave(combat, source, seg, "fortitude", smoke.dcFortitude, {});
      let applied = "unaffected";
      if (outcome === "failure" || outcome === "criticalFailure") {
        const item = source.actor?.items?.get?.(smoke.itemId) ?? { name: smoke.itemName, system: {} };
        applied = troopHasCondition(combatant.actor, "blinded") ? "already Blinded" : await core.applyDegree(combat, source, item, seg, { conditions: [{ slug: "blinded", durationSeconds: smoke.blindSeconds }], penalties: [], effects: [] });
      }
      await gmCard(
        `<p><strong>${esc(smoke.itemName)}: smoke</strong>: ${esc(segmentLabel(seg))}${esc(nameOf(combatant))} has spent a round in the smoke: Fortitude DC ${smoke.dcFortitude}, ${DEGREE_TEXT[outcome] ?? "no result"}${outcome === "failure" || outcome === "criticalFailure" ? `, ${esc(applied)}` : ""}.</p>` +
          `<p><em>GM: open eyes are not checked; if the creature kept its eyes shut, undo the Blinded.</em></p>`,
      );
     }
    }
  } catch (err) {
    console.error(`${MODULE_ID} | #2418: the smoke turn end failed:`, err?.message ?? err);
  }
}
