/**
 * #1109: Strategic Assessment (Investigator feat 4, Player Core 2).
 *
 * Feat text (PF2e pack `strategic-assessment`): "When you hit a creature with
 * a Strike on which you substituted your attack roll due to Devising a
 * Stratagem, the GM chooses one of the following pieces of information about
 * the enemy to tell you: which of the enemy's weaknesses is highest, which of
 * its resistances is highest, which of its saving throws is lowest, or one
 * immunity it has. The GM can choose deliberately or at random, but they can't
 * choose information that doesn't apply ... This applies only the first time
 * you hit a given creature."
 *
 * Pure core first (picker, reveal record), then the Foundry glue (detection,
 * delivery, persistence) which takes its collaborators as injectable `deps`.
 */

export const FEAT_SLUG = "strategic-assessment";
const SAVES = ["fortitude", "reflex", "will"];
const SAVE_LABEL = { fortitude: "Fortitude", reflex: "Reflex", will: "Will" };
const PRIORITY = ["weakness", "resistance", "save", "immunity"];

const arr = (v) => (Array.isArray(v) ? v.filter((e) => e && typeof e === "object") : []);
const byType = (a, b) => String(a.type).localeCompare(String(b.type));

function highest(entries) {
  const valid = arr(entries).filter((e) => typeof e.type === "string" && e.type && Number.isFinite(Number(e.value)));
  if (!valid.length) return null;
  return [...valid].sort((a, b) => Number(b.value) - Number(a.value) || byType(a, b))[0];
}

/** Every item the target can reveal, in priority order; categories the
 * target lacks (or whose data is unreadable) are omitted. */
export function listAssessments({ target } = {}) {
  const attrs = target?.system?.attributes ?? {};
  const out = [];
  const weak = highest(attrs.weaknesses);
  if (weak) {
    out.push({ kind: "weakness", key: weak.type, label: "Highest weakness", text: `highest weakness: ${weak.type} ${Number(weak.value)}` });
  }
  const res = highest(attrs.resistances);
  if (res) {
    out.push({ kind: "resistance", key: res.type, label: "Highest resistance", text: `highest resistance: ${res.type} ${Number(res.value)}` });
  }
  const saves = target?.system?.saves;
  if (saves && typeof saves === "object") {
    let lowest = null;
    for (const s of SAVES) {
      const mod = saves[s]?.mod;
      if (typeof mod !== "number" || !Number.isFinite(mod)) continue;
      if (lowest === null || mod < lowest.mod) lowest = { s, mod };
    }
    if (lowest) {
      const sign = lowest.mod >= 0 ? "+" : "";
      out.push({ kind: "save", key: lowest.s, label: "Lowest save", text: `lowest saving throw: ${SAVE_LABEL[lowest.s]} (${sign}${lowest.mod})` });
    }
  }
  const imm = arr(attrs.immunities)
    .filter((e) => typeof e.type === "string" && e.type)
    .sort(byType)[0];
  if (imm) out.push({ kind: "immunity", key: imm.type, label: "An immunity", text: `immune to ${imm.type}` });
  return out;
}

/** The most useful not-yet-revealed item (`revealed`: `kind:key` strings);
 * the top item again once all are known; null when there is nothing. */
export function chooseAssessment({ target, revealed = [] } = {}) {
  const items = listAssessments({ target }).sort((a, b) => PRIORITY.indexOf(a.kind) - PRIORITY.indexOf(b.kind));
  if (!items.length) return null;
  const seen = new Set(revealed);
  return items.find((i) => !seen.has(`${i.kind}:${i.key}`)) ?? items[0];
}

function entriesOf(runState, investigatorUuid, targetUuid) {
  const list = runState?.assessmentReveals?.[investigatorUuid]?.[targetUuid];
  return Array.isArray(list) ? list : [];
}

function withEntries(runState, investigatorUuid, targetUuid, entries) {
  const all = runState?.assessmentReveals ?? {};
  return {
    ...(runState ?? {}),
    assessmentReveals: {
      ...all,
      [investigatorUuid]: { ...(all[investigatorUuid] ?? {}), [targetUuid]: entries },
    },
  };
}

/** The run state with this reveal recorded (immutable). An identical
 * consecutive entry is not appended. */
export function recordReveal(runState, investigatorUuid, targetUuid, assessment, at = Date.now()) {
  const current = entriesOf(runState, investigatorUuid, targetUuid);
  const last = current.at(-1);
  if (last && last.kind === assessment.kind && last.key === assessment.key) {
    return withEntries(runState, investigatorUuid, targetUuid, current);
  }
  const entry = { kind: assessment.kind, key: assessment.key, text: assessment.text, at };
  return withEntries(runState, investigatorUuid, targetUuid, [...current, entry]);
}

/** A GM swap: the entry `from` ("kind:key") becomes `to`. No double count. */
export function replaceReveal(runState, investigatorUuid, targetUuid, fromKey, to, at = Date.now()) {
  const current = entriesOf(runState, investigatorUuid, targetUuid);
  const entry = { kind: to.kind, key: to.key, text: to.text, at };
  const idx = current.findLastIndex((e) => `${e.kind}:${e.key}` === fromKey);
  const next = idx === -1 ? [...current, entry] : current.map((e, i) => (i === idx ? entry : e));
  return withEntries(runState, investigatorUuid, targetUuid, next);
}

export function revealedKeys(runState, investigatorUuid, targetUuid) {
  return entriesOf(runState, investigatorUuid, targetUuid).map((e) => `${e.kind}:${e.key}`);
}

/** The texts this investigator has learned about this target. */
export function knownInfoFor(runState, investigatorUuid, targetUuid) {
  return entriesOf(runState, investigatorUuid, targetUuid).map((e) => e.text);
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

export const DEVISE_SUBSTITUTION_SLUG = "devise-a-stratagem";
const HIT_OUTCOMES = new Set(["success", "criticalSuccess"]);

/**
 * Whether `message` is a hit by an investigator with the feat on a Strike
 * that used Devise a Stratagem's roll substitution.
 *
 * The substitution is read from the system's own record (PF2e 8.5.0): the
 * attack roll's `flags.pf2e.context.substitutions` holds the clones of every
 * applicable `SubstituteRoll` synthetic with `selected` set on the one that
 * replaced the d20. Devise's effect names its Strike SubstituteRoll
 * `devise-a-stratagem` (predicated on the `attack` suboption and the target
 * mark), so a selected entry with that slug IS the attack stratagem applied
 * -- no d20-value guessing and no pre-roll snapshot fallback needed.
 *   NEEDS LIVE VERIFICATION: that the saved message really carries
 *   `substitutions` (read from pf2e.mjs, not captured from a live message).
 *   If it did not, nothing would be revealed (a false reveal is worse than a
 *   missed one) and the `skip` reason below would say so.
 *
 * Returns `{ investigator, target, targetTokenUuid }` or `{ skip: reason }`.
 * Pure over the message and the injected lookups.
 */
export function detectQualifyingHit(message, deps = {}) {
  const { isActiveGM = false, actorFromUuid = () => null, hasFeat = () => false } = deps;
  if (!isActiveGM) return { skip: "not the active GM client" };
  const context = message?.flags?.pf2e?.context;
  if (!context || typeof context !== "object") return { skip: "no roll context" };
  if (context.type !== "attack-roll" || context.action !== "strike") return { skip: "not a Strike attack roll" };
  if (!HIT_OUTCOMES.has(context.outcome)) return { skip: `not a hit (${context.outcome ?? "no outcome"})` };
  const subs = Array.isArray(context.substitutions) ? context.substitutions : [];
  if (!subs.some((s) => s?.selected === true && s.slug === DEVISE_SUBSTITUTION_SLUG)) {
    return { skip: "no Devise a Stratagem substitution recorded on the roll" };
  }
  const investigator = context.origin?.actor ? actorFromUuid(context.origin.actor) : (message?.actor ?? null);
  if (!investigator) return { skip: "attacker actor not found" };
  if (!hasFeat(investigator, FEAT_SLUG)) return { skip: "attacker lacks the Strategic Assessment feat" };
  const target = context.target?.actor ? actorFromUuid(context.target.actor) : null;
  if (!target) return { skip: "target actor not found" };
  return { investigator, target, targetTokenUuid: context.target?.token ?? null };
}

// ---------------------------------------------------------------------------
// Delivery
// ---------------------------------------------------------------------------

const MODULE_FLAG = "pf2e-dungeon-crawl";

const esc = (v) =>
  String(v ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** The GM card: who learned what about whom, with one swap button per
 * OTHER available item. */
export function buildGmCard({ investigatorName, targetName, assessment, alternatives = [] }) {
  const head = `<p>${esc(investigatorName)} learns about ${esc(targetName)} (Strategic Assessment): ${esc(assessment.text)}</p>`;
  if (!alternatives.length) return head;
  const buttons = alternatives
    .map((a) => `<button type="button" data-pf2edc-assess="${esc(`${a.kind}:${a.key}`)}">${esc(a.label)}</button>`)
    .join(" ");
  return `${head}<p>Tell them something else instead: ${buttons}</p>`;
}

const playerLine = (investigatorName, displayName, text) =>
  `<p>${esc(investigatorName)} learns about ${esc(displayName)} (Strategic Assessment): ${esc(text)}</p>`;

/**
 * Sends the reveal: the GM card (with swap buttons), plus -- for a
 * human-driven investigator -- a whisper to the owning users at once (a GM
 * swap follows with a correction note). An AI investigator gets no whisper;
 * its copy is the run-state record read into its decision context.
 * `assessment: null` means nothing to learn (GM only).
 */
export async function deliverAssessment(args, deps) {
  const { investigator, target, targetName, displayName, assessment, alternatives = [], humanOwnerIds = [], isAi = false, sceneId = null } = args;
  const investigatorName = investigator?.name ?? "The investigator";
  const gmTargetName = targetName ?? target?.name ?? "the target";
  if (!assessment) {
    await deps.postGmCard({
      content: `<p><strong>${esc(investigatorName)}</strong> hit <strong>${esc(gmTargetName)}</strong> (Strategic Assessment): nothing to learn about it.</p>`,
      flags: null,
    });
    return;
  }
  await deps.postGmCard({
    content: buildGmCard({ investigatorName, targetName: gmTargetName, assessment, alternatives }),
    flags: {
      sceneId,
      investigatorUuid: investigator?.uuid,
      investigatorName,
      targetUuid: target?.uuid,
      targetName: gmTargetName,
      displayName: displayName ?? gmTargetName,
      current: `${assessment.kind}:${assessment.key}`,
      humanOwnerIds: isAi ? [] : humanOwnerIds,
    },
  });
  if (!isAi && humanOwnerIds.length) {
    await deps.whisperUsers(playerLine(investigatorName, displayName ?? gmTargetName, assessment.text), humanOwnerIds);
  }
}

/**
 * The GM clicked a swap button on a card. Resolves "swapped", "failed" (the
 * module's pick stays, and the GM is told) or "stale" (the card is not the
 * current pick any more, or the item is not available: nothing happens).
 */
export async function onSwapClick({ message, kind, key }, deps) {
  const info = message?.flags?.[MODULE_FLAG]?.assessment;
  if (!info) return "stale";
  const wanted = `${kind}:${key}`;
  if (wanted === info.current) return "stale";
  const recorded = revealedKeys({ assessmentReveals: deps.getReveals(info.sceneId) }, info.investigatorUuid, info.targetUuid);
  if (recorded.at(-1) !== info.current) return "stale";
  const target = deps.actorFromUuid(info.targetUuid);
  const available = listAssessments({ target });
  const pick = available.find((a) => `${a.kind}:${a.key}` === wanted);
  if (!pick) return "stale";
  try {
    await deps.persistReveal({
      sceneId: info.sceneId,
      investigatorUuid: info.investigatorUuid,
      targetUuid: info.targetUuid,
      assessment: pick,
      replaceKey: info.current,
    });
  } catch (err) {
    await deps.whisperGm(`<p>Strategic Assessment: the swap could not be applied (${esc(err?.message ?? err)}); the original pick was kept.</p>`);
    return "failed";
  }
  const alternatives = available.filter((a) => a !== pick);
  await message.update({
    content: buildGmCard({ investigatorName: info.investigatorName, targetName: info.targetName, assessment: pick, alternatives }),
    [`flags.${MODULE_FLAG}.assessment.current`]: wanted,
  });
  if (info.humanOwnerIds?.length) {
    await deps.whisperUsers(
      `<p>Correction -- ${esc(info.investigatorName)} instead learns about ${esc(info.displayName ?? info.targetName)} (Strategic Assessment): ${esc(pick.text)}</p>`,
      info.humanOwnerIds,
    );
  }
  return "swapped";
}

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

/**
 * One attack-roll chat message, end to end. Never throws: a failure is
 * logged and nothing blocks the roll, the damage or the turn.
 *
 * Feat text: "This applies only the first time you hit a given creature" --
 * so an investigator who already has a reveal recorded for that target
 * (this run) learns nothing more. Returns `{ assessment }` on a reveal
 * (null = nothing to learn) or `{ skip: reason }`.
 */
export async function handleStrikeMessage(message, deps) {
  const debug = deps.debug ?? (() => {});
  try {
    const hit = detectQualifyingHit(message, deps);
    if (hit.skip) {
      debug(`#1109 Strategic Assessment: no reveal -- ${hit.skip}`);
      return { skip: hit.skip };
    }
    const sceneId = message?.speaker?.scene ?? null;
    if (!sceneId || !deps.hasRun(sceneId)) {
      debug("#1109 Strategic Assessment: no reveal -- no dungeon run to track reveals in");
      return { skip: "no dungeon run to track reveals in" };
    }
    const { investigator, target, targetTokenUuid } = hit;
    const state = { assessmentReveals: deps.getReveals(sceneId) ?? {} };
    const revealed = revealedKeys(state, investigator.uuid, target.uuid);
    if (revealed.length) {
      const reason = "already assessed this creature (applies only the first time you hit it)";
      debug(`#1109 Strategic Assessment: no reveal -- ${reason}`);
      return { skip: `first hit only: ${reason}` };
    }
    const assessment = chooseAssessment({ target, revealed });
    const alternatives = assessment ? listAssessments({ target }).filter((a) => a.kind !== assessment.kind || a.key !== assessment.key) : [];
    const { humanOwnerIds = [], isAi = false } = deps.investigatorInfo(message, investigator) ?? {};
    if (assessment) {
      await deps.persistReveal({ sceneId, investigatorUuid: investigator.uuid, targetUuid: target.uuid, assessment });
    }
    await deps.deliver({
      investigator,
      target,
      targetName: target.name,
      displayName: deps.targetDisplayName?.(targetTokenUuid, target) ?? target.name,
      assessment,
      alternatives,
      humanOwnerIds,
      isAi,
      sceneId,
    });
    return { assessment };
  } catch (err) {
    (deps.error ?? console.error)(`pf2e-dungeon-crawl | #1109: Strategic Assessment failed:`, err?.message ?? err);
    return { skip: `error: ${err?.message ?? err}` };
  }
}

/** The spread an AI decision context's opponent entry takes: `knownInfo`
 * (what the investigator learned about it) or nothing. */
export function knownInfoField(runState, investigatorUuid, targetUuid) {
  const known = knownInfoFor(runState, investigatorUuid, targetUuid);
  return known.length ? { knownInfo: known } : {};
}
