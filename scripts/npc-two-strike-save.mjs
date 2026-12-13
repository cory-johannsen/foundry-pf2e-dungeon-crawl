/**
 * #2379: the save half of the reviewed two-Strike abilities (npc-two-strike.mjs holds the table and the Strikes): Stunning Flurry
 * ("If both hit the same creature ... the target must succeed at a Fortitude save or be Stunned 1 (Stunned 3 on a critical failure); this save
 * has the incapacitation trait"; the Abbot's text: "If either Strike hits and deals damage") and Aging Strikes ("If both Strikes hit, the target
 * attempts a Fortitude save ... Failure: Clumsy 1, Drained 1 and Enfeebled 1, or increases each by 1 ... maximum 4; Critical Failure: 2 ... if a
 * creature becomes clumsy 4, drained 4 and enfeebled 4 due to Aging Strikes, it dies of old age"). Foundry-free: the core's steps arrive in `core`
 * `{ rollSave(combatant, target, item, { save, dc, traits, rollOptions }), applyDegree(combat, combatant, item, target, degree),
 * applyCondition(combat, target, condition, { source }), conditionValue(actor, slug), kill(target) }`.
 */
const HITS = new Set(["success", "criticalSuccess"]);
export const SAVE_GATES = Object.freeze(["bothHit", "eitherHitDamaged"]);
export const AGING_SLUGS = Object.freeze(["clumsy", "drained", "enfeebled"]);

/** Whether the Strikes' `result` (`strikeOutcomes`, `damageDealt` from executeTwoUnarmedStrikes) satisfies the entry's `when`. */
export function saveGateHolds(when, result) {
  const outcomes = result?.strikeOutcomes;
  if (!Array.isArray(outcomes)) return false;
  if (when === "bothHit") return outcomes.length === 2 && outcomes.every((o) => HITS.has(o));
  if (when === "eitherHitDamaged") return outcomes.some((o) => HITS.has(o)) && Number(result.damageDealt) > 0;
  return false;
}

/** The Aging Strikes step: from the target's current values and the increase (1 failure, 2 critical failure) to the new values (cap `max`),
 * the conditions that rise, and whether all three now sit at the cap (death). Pure. */
export function agingStep(current, increase, max = 4) {
  const next = {};
  const rises = [];
  for (const slug of AGING_SLUGS) {
    const now = Number.isFinite(current?.[slug]) ? current[slug] : 0;
    next[slug] = Math.min(max, now + increase);
    if (next[slug] > now) rises.push({ slug, value: next[slug] });
  }
  return { next, rises, dies: AGING_SLUGS.every((s) => next[s] >= max) };
}

const nameOf = (c) => c?.name ?? c?.actor?.name ?? c?.id ?? "the target";
const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * Runs the entry's save for a finished set of Strikes. `{ text?, gmNote? }`, or `{}` when the gate does not hold or the target is gone. Never
 * throws: a failing step is a GM note and the Strikes stand.
 */
export async function runTwoStrikeSave({ combat, combatant, item, entry, target, result }, core) {
  if (!entry?.save || !saveGateHolds(entry.when, result) || target.isDefeated) return {};
  const who = nameOf(target);
  const notes = [];
  let outcome;
  try {
    outcome = await core.rollSave(combatant, target, item, { save: entry.save.type, dc: entry.save.dc, traits: [...entry.save.traits, ...(item.system?.traits?.value ?? [])], rollOptions: [] });
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #2379: ${item.name}'s save failed:`, err?.message ?? err);
    return { gmNote: `${item.name}: ${who}'s ${entry.save.type} save (DC ${entry.save.dc}) could not be rolled; resolve it by hand.` };
  }
  if (!outcome) return { gmNote: `${item.name}: ${who}'s ${entry.save.type} save (DC ${entry.save.dc}) returned no result; resolve it by hand.` };
  const head = `${who} ${{ criticalSuccess: "critically succeeds", success: "succeeds", failure: "fails", criticalFailure: "critically fails" }[outcome] ?? outcome} the ${entry.save.type} save (DC ${entry.save.dc})`;
  try {
    if (entry.agingStacks) {
      const increase = entry.agingStacks[outcome];
      if (!increase) return { text: head };
      const current = Object.fromEntries(AGING_SLUGS.map((s) => [s, core.conditionValue(target.actor, s)]));
      const step = agingStep(current, increase, entry.agingStacks.max);
      if (step.dies) {
        await core.kill(target);
        return { text: `${head}; ${who} dies of old age (${AGING_SLUGS.map(cap).join(", ")} ${entry.agingStacks.max})` };
      }
      const taken = [];
      for (const rise of step.rises) {
        const applied = await core.applyCondition(combat, target, rise, { source: combatant });
        if (applied === true) taken.push(`${cap(rise.slug)} ${rise.value}`);
        else if (applied === "negated") taken.push(`${cap(rise.slug)} ${rise.value} (negated)`);
      }
      return { text: taken.length ? `${head}: ${taken.join(", ")}` : head };
    }
    const applied = await core.applyDegree(combat, combatant, item, target, entry.degrees[outcome]);
    return { text: applied && applied !== "no effect" ? `${head}: ${applied}` : head };
  } catch (err) {
    console.error(`pf2e-dungeon-crawl | #2379: applying ${item.name}'s result failed:`, err?.message ?? err);
    notes.push(`${item.name}: could not apply its ${outcome} result to ${who} (${err?.message}); apply it by hand.`);
    return { text: head, gmNote: notes.join("\n") };
  }
}
