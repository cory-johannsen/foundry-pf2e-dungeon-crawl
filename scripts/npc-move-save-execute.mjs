/**
 * #2380: the engine of the move-through-save abilities. After a Stride, Fly or Swim, `applyMoveSave` rolls each creature the walk
 * touched (the entry's set: path, adjacent, seen or near; npc-move-save.mjs) once, skips a creature that is immune or inside the
 * ability's immunity window, applies the entry's own degree through #915's applier (which records any `immuneSeconds` itself) and
 * never lets one creature's failure stop the others. No Foundry imports: the roller, applier and immunity reads are injected
 * through `deps`, like npc-strike-save-execute.mjs.
 *
 * `deps`: { setOpts, rollSave(mover, target, item, descriptor) -> outcome|null, applyDegree(combat, mover, item, target, degree) ->
 * text, getImmunityUntil(combat, itemId, targetId), worldTime, nameOf(id) }.
 */
import { setFor } from "./npc-move-save.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

/**
 * The cells the mover actually walked, the start included: the whole walk, or, when the walk was `disrupted`, the steps up to the
 * token's live cell `here` (just the start when that cell is not on the walk).
 */
export function walkedPath(start, steps, disrupted, here) {
  if (!disrupted) return [start, ...steps];
  const idx = steps.findIndex((c) => c.gx === here?.gx && c.gy === here?.gy);
  return idx >= 0 ? [start, ...steps.slice(0, idx + 1)] : [start];
}

const outcomeText = (outcome, applied) => `${outcome}${applied && applied !== "no effect" ? ` (${applied})` : ""}`;

/**
 * Rolls the entry's save for every creature the walk touched and applies each degree. Returns `{ results: [{ targetId, outcome?,
 * text }], riders, gmNote }`: `riders` is the card line ("<save> save: <name> <text>, ..." or "no creature affected"), `gmNote`
 * the entry's own notes plus any creature that needs resolving by hand (null when there is nothing). A Trample entry or no entry
 * does nothing here (Trample finds its own creatures).
 */
export async function applyMoveSave(combat, mover, item, entry, path, deps) {
  if (!entry || entry.set === "trample") return { results: [], riders: [], gmNote: null };
  const targets = setFor(entry, combat, mover, path, deps.setOpts ?? {});
  const results = [];
  const lines = [];
  for (const target of targets) {
    try {
      if (target.actor?.isImmuneTo?.(item) === true || deps.worldTime < deps.getImmunityUntil(combat, item.id, target.id)) {
        results.push({ targetId: target.id, text: "immune" });
        continue;
      }
      const outcome = await deps.rollSave(mover, target, item, {
        save: entry.save.type,
        dc: entry.save.dc,
        traits: [...new Set([...entry.save.traits, ...(item.system?.traits?.value ?? [])])],
        rollOptions: [],
      });
      if (!outcome) {
        results.push({ targetId: target.id, text: "no save result" });
        lines.push(`${target.name ?? target.id}: no save result -- resolve by hand`);
        continue;
      }
      const applied = await deps.applyDegree(combat, mover, item, target, entry.degrees[outcome]); // records any immuneSeconds itself
      results.push({ targetId: target.id, outcome, text: outcomeText(outcome, applied) });
    } catch (err) {
      console.error(`${MODULE_ID} | #2380: ${item.name} against ${target.name ?? target.id} failed:`, err?.message ?? err);
      results.push({ targetId: target.id, text: "not resolved" });
      lines.push(`${target.name ?? target.id}: failed (${err?.message}) -- resolve by hand`);
    }
  }
  const riders = [
    results.length ? `${entry.save.type} save: ${results.map((r) => `${deps.nameOf(r.targetId)} ${r.text}`).join(", ")}` : "no creature affected",
  ];
  const gmNote = [...(entry.gmNotes ?? []), ...lines].join("\n") || null;
  return { results, riders, gmNote };
}

/**
 * The move executor's rider for a move-through-save ability: after the walk (`planned.walk`, cut at the token's live cell `here`
 * when `walk.disrupted`), rolls the entry's set and puts the outcome on `result` (`results`, `riders`, `gmNote`). A defeated mover
 * rolls nothing. Mutates and returns `result`.
 */
export async function finishMoveSave(combat, mover, item, plan, planned, walk, result, here, deps) {
  if (!plan?.moveSave || mover.isDefeated) return result;
  const done = await applyMoveSave(combat, mover, item, plan.moveSave.entry, walkedPath(planned.walk.start, planned.walk.waypoint.steps, walk.disrupted, here), deps);
  result.results = done.results;
  result.riders = [...(result.riders ?? []), ...done.riders];
  if (done.gmNote) result.gmNote = [result.gmNote, done.gmNote].filter(Boolean).join("\n");
  return result;
}
