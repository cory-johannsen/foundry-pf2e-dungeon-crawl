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
