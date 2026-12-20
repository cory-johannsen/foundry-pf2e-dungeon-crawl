/**
 * #2346: the read-only gate record of Manipulate Flames (the `counteractFire` prose step) for the #2970 printout
 * (`explainNpcAbilityGates`). Pure over plain objects, no Foundry globals, no writes, no rolls, no chat.
 *
 * `offered` is never re-derived here: the printout takes it from the real prose vocabulary (computeNpcProseEntries). What
 * this module adds is, per fire source on the scene, the gates that vocabulary reads: the registry record, the distance
 * against the radius, whether the fire is resolvable (and the failing field), the recorded controller, and what
 * `fireOutcomeFor` answers with the reason in words. A verifier reads the one failing gate instead of guessing.
 */
import { resolvableFire, fireOutcomeFor } from "./npc-counteract-targets.mjs";
import { fireDistanceSquares } from "./fire-sources.mjs";

/** The first field `resolvableFire` rejects, in its own order, or null when the fire is resolvable. */
export function unresolvableField(source) {
  if (!source) return "source";
  if (source.lit !== true) return "lit";
  if (source.magical !== true) return "magical";
  if (!Number.isFinite(source.casterDc)) return "casterDc";
  if (!Number.isFinite(source.spellRank)) return "spellRank";
  return null;
}

/** Why `fireOutcomeFor` answers as it does: `{ result: "end" | "control" | null, reason }`. */
export function outcomeGate(source, controller, side) {
  const result = fireOutcomeFor(source, controller, side);
  const field = unresolvableField(source);
  if (field) return { result, reason: `unresolvable: ${field} is ${source?.[field] === undefined ? "absent" : String(source[field])}` };
  if (controller && side?.tokenId && controller.controllerTokenId === side.tokenId) return { result, reason: "already controlled by this token" };
  const owner = controller?.controllerActorUuid ?? source.casterActorUuid ?? null;
  if (!owner) return { result, reason: "no recorded controller or caster: unowned, so it is taken under control" };
  const via = controller?.controllerActorUuid ? "controller" : "caster";
  if (side?.sideActorUuids?.includes(owner)) return { result, reason: `own side: its ${via} ${owner} is this creature or an ally` };
  return { result, reason: `an enemy's: its ${via} ${owner} is not on this creature's side` };
}

/**
 * The record of one fire source. `inRadius` is whatever the real `fireSourcesNear` answered (passed in as `inRadiusIds`);
 * the distance beside it is measured the same way (`fireDistanceSquares`), for the number.
 */
export function fireGateRecord({ source, center, radiusFeet, inRadiusIds, controller, side, gridSize = 100, gridDistanceFt = 5 }) {
  const squares = fireDistanceSquares(source, center, { gridSize });
  return {
    id: source.id,
    kind: source.kind ?? null,
    lit: source.lit ?? null,
    magical: source.magical ?? null,
    casterDc: source.casterDc ?? null,
    spellRank: source.spellRank ?? null,
    casterActorUuid: source.casterActorUuid ?? null,
    sceneId: source.sceneId ?? null,
    distance: { squares, feet: squares * gridDistanceFt },
    radius: { feet: radiusFeet, squares: Math.floor(radiusFeet / gridDistanceFt), inRadius: inRadiusIds.has(source.id) },
    resolvable: { ok: resolvableFire(source), failing: unresolvableField(source) },
    controller: controller ?? null,
    outcome: outcomeGate(source, controller, side),
  };
}

/** The first failing gate of a fire record as a `"gate: detail"` string, or null when the fire passes every gate. */
export function fireFailure(record) {
  if (!record.radius.inRadius) return `radius: ${record.id} is ${record.distance.squares} squares (${record.distance.feet} ft) away; the radius is ${record.radius.squares} squares (${record.radius.feet} ft)`;
  if (!record.resolvable.ok) return `fire: ${record.id} is not resolvable (${record.resolvable.failing} is ${record[record.resolvable.failing] ?? "absent"})`;
  if (!record.outcome.result) return `outcome: ${record.id}: ${record.outcome.reason}`;
  return null;
}
