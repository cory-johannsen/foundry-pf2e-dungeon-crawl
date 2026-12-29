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
import { trampleMultiplier, describeTrampleResult, TRAMPLE_OUTCOME_TEXT } from "./npc-trample.mjs";
import { areaDamageOptionsFor } from "./area-damage-option.mjs"; // #3385, #3849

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
/**
 * Whilring Slice and Ravenous Void: the damage of the creature's own Strike (`entry.strikeDamage.limb`) to every creature whose
 * space the walk entered. ONE damage roll is shared by all of them; each creature's basic save (`entry.save`) scales it as Trample
 * does (a critical success none, a success half, a failure full, a critical failure double). Returns `{ results: [{ targetId,
 * outcome, text, amount }], riders, gmNote }` like applyMoveSave. `deps` adds: findStrike(limb) -> the ready Strike or null,
 * rollDamage(strike, firstTarget) -> the damage roll or null, rollBasicSave(mover, target, type, dc) -> outcome|null,
 * applyDamage(target, scaledRoll, outcome), applyDefeat(target), quiet(fn) (runs the saves with the check dialogs suppressed).
 */
export async function applyMoveStrikeDamage(combat, mover, item, entry, path, deps) {
  if (!entry?.strikeDamage) return { results: [], riders: [], gmNote: null };
  const targets = setFor(entry, combat, mover, path, deps.setOpts ?? {});
  const limb = entry.strikeDamage.limb;
  if (!targets.length) return { results: [], riders: ["no creature affected"], gmNote: null };
  const names = targets.map((t) => t.name ?? t.id).join(", ");
  const strike = deps.findStrike(limb);
  if (!strike) {
    return { results: [], riders: [`${limb} Strike not ready, no damage`], gmNote: `${item.name}: no ready ${limb} Strike -- apply its damage and the ${entry.save.type} saves by hand for ${names}` };
  }
  let damageRoll = null;
  try {
    damageRoll = await deps.rollDamage(strike, targets[0]);
  } catch (err) {
    console.error(`${MODULE_ID} | #2380: rolling ${item.name}'s ${limb} damage failed:`, err?.message ?? err);
  }
  if (!damageRoll) {
    return { results: [], riders: [`${targets.length} in the path, damage not rolled`], gmNote: `${item.name}: the ${limb} damage roll failed; resolve the damage and the ${entry.save.type} saves by hand for ${names}` };
  }
  const results = [];
  const lines = [];
  await deps.quiet(async () => {
    for (const target of targets) {
      const who = target.name ?? target.id;
      try {
        const outcome = await deps.rollBasicSave(mover, target, entry.save.type, entry.save.dc);
        if (!outcome) {
          results.push({ targetId: target.id, text: `no ${entry.save.type} save` });
          lines.push(`${who}: no ${entry.save.type} save -- resolve by hand`);
          continue;
        }
        const multiplier = trampleMultiplier(outcome);
        let amount = 0;
        if (multiplier > 0) {
          const scaled = multiplier === 1 ? damageRoll : await damageRoll.alter(multiplier, 0);
          if (Number.isFinite(scaled?.total)) amount = scaled.total;
          await deps.applyDamage(target, scaled, outcome); // dmg-reaction: dep supplied by moveSaveDeps
          await deps.applyDefeat(target);
        }
        results.push({ targetId: target.id, outcome, text: TRAMPLE_OUTCOME_TEXT[outcome] ?? "full damage", amount });
        if (outcome === "criticalFailure") lines.push(...(entry.gmNotes ?? []).filter((n) => /Swallowed Whole/.test(n)).map((n) => `${who}: ${n}`));
      } catch (err) {
        console.error(`${MODULE_ID} | #2380: ${item.name} against ${who} failed:`, err?.message ?? err);
        results.push({ targetId: target.id, text: "not resolved" });
        lines.push(`${who}: failed (${err?.message}) -- resolve by hand`);
      }
    }
  });
  const riders = [`${entry.save.type} save: ${results.map((r) => describeTrampleResult({ name: deps.nameOf(r.targetId), outcome: r.outcome, amount: r.amount })).join(", ")}`];
  return { results, riders, gmNote: lines.join("\n") || null };
}

/**
 * #3849: Blood Tide: the ability's own damage line(s) (`entry.damage`, [{ formula, type }]) rolled ONCE and shared by the creatures the walk
 * reached (`setFor`, `foesOnly` honoured), each rolling its own basic save (`entry.save`) and taking that degree's share. The roller is the core's
 * shared-damage-and-saves body, injected as `deps.rollSharedDamage(mover, victims, { parts, save, dc, flavor, lead, rollOptions })` ->
 * `{ results: [{ targetId, outcome, text }], lines }`. The damage carries the `area-damage` option only when the item's own text says so
 * (`areaDamageOptionsFor({ item })`): a pass-by is not an area. Returns `{ results, riders, gmNote }` like applyMoveSave; a throwing roller is
 * logged and left to the GM, never thrown.
 */
export async function applyMoveDamage(combat, mover, item, entry, path, deps) {
  if (!entry?.damage) return { results: [], riders: [], gmNote: null };
  const targets = setFor(entry, combat, mover, path, deps.setOpts ?? {});
  if (!targets.length) return { results: [], riders: ["no creature affected"], gmNote: null };
  const area = areaDamageOptionsFor({ item });
  let shared;
  try {
    shared = await deps.rollSharedDamage(mover, targets, {
      parts: entry.damage.map((d) => ({ formula: d.formula, type: d.type })),
      save: entry.save.type,
      dc: entry.save.dc,
      flavor: "as it passes",
      lead: item.name,
      rollOptions: area.length ? area : null,
    });
  } catch (err) {
    console.error(`${MODULE_ID} | #3849: ${item.name}'s damage failed:`, err?.message ?? err);
    return { results: [], riders: [`${targets.length} passed, damage not resolved`], gmNote: `${item.name}: the damage failed (${err?.message}); resolve the damage and the ${entry.save.type} saves by hand for ${targets.map((t) => t.name ?? t.id).join(", ")}` };
  }
  const results = shared?.results ?? [];
  const riders = [results.length ? `${entry.save.type} save: ${results.map((r) => `${deps.nameOf(r.targetId)} ${r.text}`).join(", ")}` : "no creature affected"];
  return { results, riders, gmNote: (shared?.lines ?? []).join("\n") || null };
}

export async function finishMoveSave(combat, mover, item, plan, planned, walk, result, here, deps) {
  if (!plan?.moveSave || mover.isDefeated) return result;
  const entry = plan.moveSave.entry;
  const apply = entry.damage ? applyMoveDamage : entry.strikeDamage ? applyMoveStrikeDamage : applyMoveSave; // #3849: damage rows share one roll
  const done = await apply(combat, mover, item, plan.moveSave.entry, walkedPath(planned.walk.start, planned.walk.waypoint.steps, walk.disrupted, here), deps);
  result.results = done.results;
  result.riders = [...(result.riders ?? []), ...done.riders];
  if (done.gmNote) result.gmNote = [result.gmNote, done.gmNote].filter(Boolean).join("\n");
  return result;
}
