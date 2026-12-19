/**
 * #2863: an on-demand probe of the pre-Strike light flat check (`lightFlatCheckMisses`), for a live verifier that cannot race the AI
 * service to a real Strike. `probeLightFlatCheck({ combatId?, attackerId?, attackerName?, targetId?, targetName?, run? })` resolves the
 * combat (else the active one) and the two combatants (else the current turn's and the first opponent) and reports why the check
 * is or is not due: the setting, the scene's baseline darkness, the attacker's senses, the target's light level, the visibility and
 * the DC. With `run: true` and a DC it runs the real `lightFlatCheckMisses`, so the dice reach the attacker's owner exactly as in a Strike
 * (this posts the flat-check chat card and may prompt the owner; nothing else is written). Returns plain JSON.
 */
import { lightVisibilityEnabled, readLightSources, tokenPoint, lightAtPoint, visibilityBetween } from "./light-adapter.mjs";
import { flatCheckDcFor, sensesOf } from "./light-model.mjs";
import { lightFlatCheckMisses, combatantOpponents } from "./combat-leaves.mjs";
import { physicalRollUserFor } from "./roll-for-actor.mjs";

const pick = (all, id, name) => (id ? all.find((c) => c.id === id) : name ? all.find((c) => c.name === name || c.actor?.name === name) : null);

export async function probeLightFlatCheck({ combatId, attackerId, attackerName, targetId, targetName, run = false } = {}) {
  const game = globalThis.game;
  const combat = (combatId ? game?.combats?.get?.(combatId) : null) ?? game?.combat ?? null;
  if (!combat) return { error: "no combat: pass combatId, or start one" };
  const all = Array.from(combat.combatants ?? []);
  const attacker = pick(all, attackerId, attackerName) ?? (attackerId || attackerName ? null : combat.combatant);
  if (!attacker?.actor) return { error: "no attacker: pass attackerId or attackerName" };
  const target = pick(all, targetId, targetName) ?? (targetId || targetName ? null : combatantOpponents(combat, attacker)[0] ?? null);
  if (!target?.actor) return { error: "no target: pass targetId or targetName" };

  const scene = combat.scene ?? attacker.token?.parent ?? null;
  const out = { settingOn: lightVisibilityEnabled(), attacker: { id: attacker.id, name: attacker.name ?? null }, target: { id: target.id, name: target.name ?? null } };
  try {
    const env = scene?.environment;
    out.scene = { id: scene?.id ?? null, darknessLevel: env?.darknessLevel ?? scene?.darkness ?? null, globalLight: env?.globalLight?.enabled ?? null };
    out.sourceKinds = readLightSources(scene).map((s) => s.kind);
    out.attackerSenses = sensesOf(attacker.actor);
    out.targetLight = lightAtPoint(scene, tokenPoint(scene, target.token));
    out.attackerLight = lightAtPoint(scene, tokenPoint(scene, attacker.token));
  } catch (err) {
    out.readError = err?.message ?? String(err);
  }
  out.visibility = visibilityBetween(combat, attacker.token, target.token);
  out.dc = flatCheckDcFor(out.visibility);
  try {
    out.rollsFor = physicalRollUserFor(attacker.actor)?.name ?? null;
  } catch {
    out.rollsFor = null;
  }
  if (run === true) {
    out.ran = out.dc !== null;
    if (out.ran) out.missed = await lightFlatCheckMisses(combat, attacker, target);
  }
  return out;
}
