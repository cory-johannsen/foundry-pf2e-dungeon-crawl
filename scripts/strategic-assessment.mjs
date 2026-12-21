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

import { getRunState, getAssessmentReveals, setAssessmentReveals } from "./dungeon-runner.mjs";
import { combatantForTokenId } from "./troop-combatants.mjs"; // #3495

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

// A reveal is made while the AI's Strike is still resolving; the AI action
// record (#925/#953) is written right after. The listener registers its
// (still running) handler here, synchronously, and the record builder awaits
// it, so the record can never race the reveal.
const TRACK_TTL_MS = 120000;
const tracked = new Map();

export function trackAssessment(investigatorUuid, promise, now = Date.now()) {
  const safe = Promise.resolve(promise).then(
    (r) => (r && r.kind ? r : null),
    () => null,
  );
  const live = (tracked.get(investigatorUuid) ?? []).filter((e) => now - e.at < TRACK_TTL_MS);
  live.push({ at: now, promise: safe });
  tracked.set(investigatorUuid, live.slice(-4));
}

/** Settles and clears this investigator's tracked reveals; the first real
 * one as `{ kind, text }` (the GM-only history field), else null. */
export async function takeAssessment(investigatorUuid) {
  const entries = tracked.get(investigatorUuid) ?? [];
  tracked.delete(investigatorUuid);
  const results = await Promise.all(entries.map((e) => e.promise));
  const hit = results.find(Boolean);
  return hit ? { kind: hit.kind, text: hit.text } : null;
}

/** The spread an AI decision context's opponent entry takes: `knownInfo`
 * (what the investigator learned about it) or nothing. */
export function knownInfoField(runState, investigatorUuid, targetUuid) {
  const known = knownInfoFor(runState, investigatorUuid, targetUuid);
  return known.length ? { knownInfo: known } : {};
}

// ---------------------------------------------------------------------------
// Persistence (run state, GM client only) and the socket path
// ---------------------------------------------------------------------------

const KINDS = new Set(PRIORITY);
let writeChain = Promise.resolve();

/**
 * Records (or, with `replaceKey`, swaps) one reveal on the run state. The GM
 * client writes directly (serialized, so two reveals landing together are
 * both kept); a player client never writes -- it posts a typed request over
 * the module socket for the active GM to apply. Throws when the write is
 * refused, so a caller can keep the original pick.
 */
export function persistReveal(req, deps) {
  const { sceneId, investigatorUuid, targetUuid, assessment, replaceKey = null } = req;
  if (!deps.isGM) {
    deps.emit({ type: "assessment-reveal", sceneId, investigatorUuid, targetUuid, assessment, ...(replaceKey ? { replaceKey } : {}) });
    return Promise.resolve();
  }
  const run = writeChain.then(async () => {
    const state = { assessmentReveals: deps.getReveals(sceneId) ?? {} };
    const at = deps.now?.() ?? Date.now();
    const next = replaceKey
      ? replaceReveal(state, investigatorUuid, targetUuid, replaceKey, assessment, at)
      : recordReveal(state, investigatorUuid, targetUuid, assessment, at);
    const ok = await deps.setReveals(sceneId, next.assessmentReveals);
    if (ok === false) throw new Error("the dungeon run could not be written");
  });
  writeChain = run.catch(() => {});
  return run;
}

const isStr = (v) => typeof v === "string" && v.length > 0;

/** GM side of the socket path: validate a request and apply it. False for a
 * malformed message, a non-GM client or a scene without a run. */
export async function handleRevealRequest(msg, deps) {
  if (!deps.isActiveGM || !msg || msg.type !== "assessment-reveal") return false;
  const a = msg.assessment;
  if (!isStr(msg.sceneId) || !isStr(msg.investigatorUuid) || !isStr(msg.targetUuid)) return false;
  if (!a || !KINDS.has(a.kind) || !isStr(a.key) || !isStr(a.text)) return false;
  if (!deps.hasRun(msg.sceneId)) return false;
  await persistReveal(
    {
      sceneId: msg.sceneId,
      investigatorUuid: msg.investigatorUuid,
      targetUuid: msg.targetUuid,
      assessment: { kind: a.kind, key: a.key, label: a.label, text: a.text },
      replaceKey: isStr(msg.replaceKey) ? msg.replaceKey : null,
    },
    { ...deps, isGM: true },
  );
  return true;
}

// ---------------------------------------------------------------------------
// Foundry wiring
// ---------------------------------------------------------------------------

const SOCKET = "module.pf2e-dungeon-crawl";

function gmIds() {
  return ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
}

function whisperUsers(content, ids) {
  return ChatMessage.create({ content, whisper: ids });
}

function liveDeps() {
  const isGM = !!game.user?.isGM;
  return {
    isGM,
    isActiveGM: !!(game.users?.activeGM?.isSelf ?? isGM),
    actorFromUuid: (uuid) => {
      try {
        return fromUuidSync(uuid) ?? null;
      } catch {
        return null;
      }
    },
    hasFeat: (actor, slug) => (actor?.itemTypes?.feat ?? []).some((f) => f?.slug === slug),
    hasRun: (sceneId) => !!getRunState(sceneId),
    getReveals: (sceneId) => getAssessmentReveals(sceneId),
    setReveals: (sceneId, reveals) => setAssessmentReveals(sceneId, reveals),
    emit: (msg) => game.socket.emit(SOCKET, msg),
    now: () => Date.now(),
    debug: (line) => console.debug(`pf2e-dungeon-crawl | ${line}`),
    error: (...a) => console.error(...a),
    whisperUsers,
    whisperGm: (content) => ChatMessage.create({ content, whisper: gmIds() }),
    postGmCard: ({ content, flags }) =>
      ChatMessage.create({
        content,
        whisper: gmIds(),
        ...(flags ? { flags: { [MODULE_FLAG]: { assessment: flags } } } : {}),
      }),
    targetDisplayName: (tokenUuid, actor) => {
      try {
        return (tokenUuid ? fromUuidSync(tokenUuid)?.name : null) ?? actor?.name ?? null;
      } catch {
        return actor?.name ?? null;
      }
    },
    // An AI-driven party member carries the combatant's agentControlled flag;
    // anyone else's actor is whispered to its non-GM owners.
    investigatorInfo: (message, actor) => {
      const tokenId = message?.speaker?.token;
      const sceneId = message?.speaker?.scene;
      const combat = (game.combats?.contents ?? []).find((c) => c.scene?.id === sceneId && combatantForTokenId(c, tokenId));
      const combatant = combatantForTokenId(combat, tokenId);
      const isAi = combatant?.getFlag?.(MODULE_FLAG, "agentControlled") === true;
      const humanOwnerIds = isAi
        ? []
        : (game.users?.filter?.((u) => !u.isGM && actor?.testUserPermission?.(u, "OWNER")) ?? []).map((u) => u.id);
      return { isAi, humanOwnerIds };
    },
  };
}

/** Installs the Strategic Assessment hooks: the attack-roll listener, the GM
 * card's swap buttons and the GM-side socket receiver. */
export function registerStrategicAssessment() {
  Hooks.on("createChatMessage", async (message) => {
    const deps = liveDeps();
    if (!deps.isActiveGM) return;
    const work = handleStrikeMessage(message, {
      ...deps,
      persistReveal: (req) => persistReveal(req, deps),
      deliver: (args) => deliverAssessment(args, deps),
    });
    const attackerUuid = message?.flags?.pf2e?.context?.origin?.actor;
    if (attackerUuid) trackAssessment(attackerUuid, work.then((r) => r?.assessment ?? null));
    await work;
  });

  Hooks.on("renderChatMessageHTML", (message, html) => {
    if (!game.user?.isGM || !message?.flags?.[MODULE_FLAG]?.assessment) return;
    const buttons = Array.from(html.querySelectorAll?.("button[data-pf2edc-assess]") ?? []);
    for (const button of buttons) {
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        if (button.disabled) return;
        const [kind, ...rest] = String(button.dataset.pf2edcAssess).split(":");
        for (const b of buttons) b.disabled = true;
        const deps = liveDeps();
        let result = "failed";
        try {
          result = await onSwapClick(
            { message, kind, key: rest.join(":") },
            { ...deps, persistReveal: (req) => persistReveal(req, deps) },
          );
        } catch (err) {
          console.error("pf2e-dungeon-crawl | #1109: swapping the assessment failed:", err?.message ?? err);
        }
        if (result !== "swapped") for (const b of buttons) b.disabled = false;
      });
    }
  });

  // #1568: `game.socket` does not exist during module top-level evaluation,
  // so the socket receiver registers once the world is ready.
  Hooks.once("ready", registerStrategicAssessmentSocket);
}

/** The GM-side socket receiver for relayed reveal requests (needs `game.socket`,
 * so it runs from the `ready` hook, never at module load). */
export function registerStrategicAssessmentSocket() {
  game.socket.on(SOCKET, (msg, senderId) => {
    if (msg?.type !== "assessment-reveal") return;
    // The sender must be a real user; the request is applied by the active GM only.
    if (!senderId || !game.users?.get?.(senderId)) return;
    const deps = liveDeps();
    handleRevealRequest(msg, deps).catch((err) =>
      console.error("pf2e-dungeon-crawl | #1109: applying a relayed reveal failed:", err?.message ?? err),
    );
  });
}
