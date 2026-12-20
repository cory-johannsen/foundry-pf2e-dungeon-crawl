// #3082: the per-list vocabulary caps (NPC_SELF_VOCABULARY_CAP, SPELLSTRIKE_VOCABULARY_CAP, ...) keep the reasoning model's
// prompt short. A held AI turn (holdAi) has no model: a verifier needs every entry as a candidate, so while a held combat's
// pending turn is built the caps are lifted. Normal play never enters the scope and every cap stays as declared.
// The scope is a depth counter: it covers the awaits of one getPendingAgentTurn on a held combat (held scenes are scratch
// scenes; a concurrent build for another combat during those awaits would also see the lifted caps).

let liftedDepth = 0;

/** `cap` as declared, or Infinity inside `withLiftedVocabularyCaps(true, ...)`. Use as `slice(0, vocabularyCap(CAP))`. */
export function vocabularyCap(cap) {
  return liftedDepth > 0 ? Infinity : cap;
}

/** Runs `fn` with the caps lifted when `lift` is true; otherwise just runs it. Restores the scope even when `fn` throws. */
export async function withLiftedVocabularyCaps(lift, fn) {
  if (!lift) return fn();
  liftedDepth += 1;
  try {
    return await fn();
  } finally {
    liftedDepth -= 1;
  }
}
