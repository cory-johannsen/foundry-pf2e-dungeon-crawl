/**
 * #4512: for each reactor row that passed the relation gate of another creature's death but failed another gate, one GM-only agent-log line naming the first failing gate and the killer
 * the death saw (#2143 parity: the own-event path already says "not offered"). `writers` = `{ append, render }` (the agent log, from combat-death-and-movement.mjs), so this file imports only
 * `offered-options-log.mjs`. Never throws.
 */
import { logNotOffered } from "./offered-options-log.mjs";

const SKIP = new Set(["self relation", "subject:relation"]);

export async function logOtherDeathNotOffered(combat, subject, trigger, verdicts, killerId, writers, lookup = null) {
  try {
    for (const v of verdicts ?? []) {
      if (v.offered || !v.ability || !v.firstFailingGate || SKIP.has(v.firstFailingGate) || String(v.firstFailingGate).startsWith("error:")) continue;
      const killer = trigger === "died" ? `; killer ${killerId ?? "unknown"}${lookup ? `, looked up actor ${lookup.actorId} (token actor ${lookup.tokenActorId}), notes held for [${(lookup.noteKeys ?? []).join(", ")}]` : ""}` : "";
      await logNotOffered({ combat, reactor: v.reactor, trigger, labels: [`${v.ability} (${subject.name} ${trigger}${killer}; failed at ${v.firstFailingGate})`] }, writers);
    }
  } catch (err) {
    console.warn("pf2e-dungeon-crawl | #4512: logging the not-offered death rows failed:", err?.message ?? err);
  }
}
