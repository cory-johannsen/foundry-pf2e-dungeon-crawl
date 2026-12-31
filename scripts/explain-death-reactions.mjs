/**
 * #4514: `module.api.explainDeathReactions({ combatId?, subjectId, killerId?, trigger? })`: why each OTHER creature's reaction to a subject's
 * death (`died`) or drop to 0 HP (`reducedToZero`) was or was not offered, from the same evaluator the real offer uses
 * (`evaluateOtherDeathReactors`, combat-leaves-2.mjs), plus the two silencers that act AFTER the offer (the per-round handled key, a spent item
 * frequency). Read-only: no flag, chat, roll or write, and the killer is a PARAMETER (the in-memory killer note is never
 * read, so a pending one survives the call). A leaf: it imports nothing; the production functions arrive through `deps`, supplied by module.mjs.
 */
const TRIGGERS = ["died", "reducedToZero"];
const TABLE_KINDS = ["healOnKill", "killAura"];

const describeFacts = (f) => {
  const parts = [];
  if (f.killedByReactor === "unknown") parts.push("killer unknown");
  else if (f.killedByReactor !== undefined) parts.push(`killedByReactor ${f.killedByReactor}`);
  if (f.sameSide !== undefined) parts.push(`sameSide ${f.sameSide}`);
  if (f.subjectLevel !== undefined) parts.push(`levels subject ${f.subjectLevel} / reactor ${f.reactorLevel}`);
  if (f.agentControlled !== undefined) parts.push(`agentControlled ${f.agentControlled}`);
  if (f.distanceFt !== undefined) parts.push(`${f.distanceFt} ft`);
  return parts.join(", ");
};

/** Plain JSON: `{ combatId, subjectId, killer, triggers: { died?: { rows, executor }, reducedToZero?: { rows, executor } } }`, or `{ error }`. Never throws. */
export async function explainDeathReactions(opts = {}, deps) {
  try {
    const { combatId, subjectId, killerId, trigger } = opts ?? {};
    if (typeof subjectId !== "string" || !subjectId) return { error: "subjectId is required: the combatant id of the creature that died or dropped" };
    if (trigger !== undefined && !TRIGGERS.includes(trigger)) return { error: `trigger must be one of ${TRIGGERS.join(", ")}; got ${String(trigger)}` };
    const game = deps.game;
    const combat = (combatId ? game?.combats?.get?.(combatId) : null) ?? (combatId ? null : game?.combat) ?? null;
    if (!combat) return { error: combatId ? `no combat "${combatId}"` : "no combat: pass combatId, or start one" };
    const all = Array.from(combat.combatants ?? []);
    const subject = all.find((c) => c.id === subjectId);
    if (!subject) return { error: `no subject: combatant "${subjectId}" is not in combat ${combat.id}` };
    if (!subject.token) return { error: `the subject "${subjectId}" has no token` };
    const known = typeof killerId === "string" && killerId.length > 0;
    const out = { combatId: combat.id, subjectId, killer: known ? killerId : "unknown", triggers: {} };
    for (const t of trigger ? [trigger] : TRIGGERS) {
      const killerKnown = t === "died" ? known : true; // reducedToZero ignores the killer, as production does
      const verdicts = deps.evaluate(combat, subject, t, { killerId: known ? killerId : null, killerKnown, triggerTable: deps.getTriggerTable() });
      const rows = verdicts.map((v) => {
        const who = `${v.reactor?.name ?? v.reactor?.id}${v.ability ? ` / ${v.ability}` : ""}`;
        const why = v.offered ? "offered" : `not offered at ${v.firstFailingGate ?? "unexplained: no gate named (the printout is out of date)"}`;
        const facts = describeFacts(v.facts ?? {});
        return `${who}: ${why}${facts ? ` (${facts})` : ""}`;
      });
      const executor = [];
      const key = `${combat.id}:${subject.id}:${combat.round}:${t}`;
      if (verdicts.some((v) => v.offered)) {
        if (deps.isHandled(key)) executor.push(`executor: already handled this round (key ${key}); a second run is skipped`);
        for (const v of verdicts.filter((x) => x.offered)) {
          const entry = TABLE_KINDS.includes(v.option?.def?.kind) ? v.option.ctx.entry : null;
          if (v.option?.def?.kind === "killAura" && !deps.emanationFeet?.(v.option.ctx.item)) executor.push(`executor: ${v.ability} emanation size unreadable (no @Template emanation in the item text); the live run performs nothing and whispers the GM why`); // #4512
          if (entry && deps.frequencySpent(v.option.ctx.item, entry)) executor.push(`executor: ${v.ability} frequency spent (item frequency value 0); the live run performs nothing, with no card`);
        }
      }
      out.triggers[t] = { rows, executor };
    }
    return out;
  } catch (err) {
    return { error: `explainDeathReactions failed: ${err?.message ?? err}` };
  }
}
