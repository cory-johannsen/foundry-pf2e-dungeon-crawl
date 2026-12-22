/**
 * #1612: Unveil Secret (Whisper Dragon). A failed Will save makes the target
 * Frightened 1 and gives it a module marker effect "Unveil Secret". While the
 * marker lives the target cannot reduce its Frightened (the lock below); the
 * dragon may spend its reaction on one of the target's checks to make it roll
 * twice and take the lower result (misfortune), which ends the marker. The
 * reveal itself rides the Check.roll wrapper (check-roll-intercept.mjs).
 *
 * The lock covers every path that lowers Frightened: the module's own
 * end-of-turn decay (#943, decayFrightenedAtEndOfTurn -- the PF2e system does
 * NOT decay Frightened itself, verified in pf2e 8.7.2 where
 * ConditionPF2e#onEndTurn only handles persistent damage) asks isFrightenedLocked;
 * `preUpdateItem` cancels a lowered value (`decreaseCondition` and the condition
 * badge both go through ConditionManager.updateConditionValue ->
 * item.update); `preDeleteItem` cancels the deletion that a reduction to 0 (or
 * a plain removal) performs, but only for a non-GM user: a counteract or the GM
 * removing the condition is indistinguishable from a reduction to 0, so a GM is
 * never blocked and deleting the marker effect is the GM's escape hatch.
 *
 * The reveal prompt for a person-controlled dragon (Reveal / Hold) opens on the
 * GM's client; a check rolled on a player's client relays the question to the
 * active GM over the module socket (askUnveilReveal / registerUnveilSecretSocket).
 *
 * Pure rules plus thin handlers; no imports (the marker is created through an
 * injected `createEffect`, so save-outcome-effects.mjs can import this file).
 */

const MODULE_ID = "pf2e-dungeon-crawl";

/** The module flag on the marker effect. */
export const UNVEIL_SECRET_FLAG = "unveilSecret";

const markerFlag = (effect) => effect?.flags?.[MODULE_ID]?.[UNVEIL_SECRET_FLAG] ?? null;

/** A live Unveil Secret marker on `actor` (any marker not yet expired), or null. */
export function markerOf(actor, { condition = null } = {}) {
  const effects = actor?.itemTypes?.effect ?? [];
  for (const e of effects) {
    const flag = markerFlag(e);
    if (!flag || e.isExpired) continue;
    if (condition && flag.lockedCondition !== condition) continue;
    return e;
  }
  return null;
}

/**
 * #1663: the marker flags that lock a condition. A marker names the condition it
 * locks in `lockedCondition`: Unveil Secret locks Frightened, Flash Web
 * (flash-web.mjs) locks Sickened. `markerOf` above still reads only Unveil Secret
 * markers (the reveal path imports it); the lock reads both.
 */
export const LOCK_MARKER_FLAGS = Object.freeze(["unveilSecret", "flashWeb", "affliction"]); // #1666: Black Apoxia's Fatigued

/** A live (not expired) marker on `actor` that locks `condition`, or null. */
export function lockMarkerOf(actor, condition) {
  if (!condition) return null;
  for (const e of actor?.itemTypes?.effect ?? []) {
    if (e?.isExpired) continue;
    for (const name of LOCK_MARKER_FLAGS) {
      const flag = e?.flags?.[MODULE_ID]?.[name];
      if (flag?.lockedCondition === condition || (Array.isArray(flag?.lockedConditions) && flag.lockedConditions.includes(condition))) return e; // #3562: a list of locks
    }
  }
  return null;
}

/** Whether a live marker currently locks `actor`'s `condition` (slug). */
export function isConditionLocked(actor, condition) {
  return !!lockMarkerOf(actor, condition);
}

/** Whether a live marker currently locks `actor`'s Frightened. */
export function isFrightenedLocked(actor) {
  return isConditionLocked(actor, "frightened");
}

const isConditionItem = (item, condition) => item?.type === "condition" && !!condition && item?.slug === condition;

function changedValue(changes) {
  const flat = changes?.["system.value.value"];
  if (flat !== undefined) return flat;
  return changes?.system?.value?.value;
}

/** Pure: does this update lower the value of the `condition` item while its marker lives? */
export function shouldBlockConditionChange({ item, changes, markerLive, condition }) {
  if (!markerLive || !isConditionItem(item, condition)) return false;
  const next = Number(changedValue(changes));
  const prev = Number(item?.system?.value?.value);
  if (changedValue(changes) === undefined || !Number.isFinite(next) || !Number.isFinite(prev)) return false;
  return next < prev;
}

/** Pure: is this deletion of the `condition` item blocked? Only a non-GM user's, while its marker lives. */
export function shouldBlockConditionDelete({ item, markerLive, isGm, condition }) {
  return !!markerLive && !isGm && isConditionItem(item, condition);
}

/** The #1612 Frightened wrappers. */
export const shouldBlockFrightenedChange = ({ item, changes, markerLive }) =>
  shouldBlockConditionChange({ item, changes, markerLive, condition: "frightened" });
export const shouldBlockFrightenedDelete = ({ item, markerLive, isGm }) =>
  shouldBlockConditionDelete({ item, markerLive, isGm, condition: "frightened" });

const actorOfItem = (item) => item?.actor ?? item?.parent ?? null;
const isConditionType = (item) => item?.type === "condition" && typeof item?.slug === "string";

/** `preUpdateItem`: returns false (cancel) when the update lowers a locked condition (#1612 Frightened, #1663 Sickened). */
export function handlePreUpdateItem(item, changes) {
  try {
    if (!isConditionType(item)) return undefined;
    const markerLive = isConditionLocked(actorOfItem(item), item.slug);
    return shouldBlockConditionChange({ item, changes, markerLive, condition: item.slug }) ? false : undefined;
  } catch (err) {
    console.error(`${MODULE_ID} | #1612/#1663: condition lock (update) failed:`, err?.message ?? err);
    return undefined;
  }
}

/** `preDeleteItem`: returns false (cancel) for a non-GM deletion of a locked condition. */
export function handlePreDeleteItem(item, _options, userId, { users = globalThis.game?.users } = {}) {
  try {
    if (!isConditionType(item)) return undefined;
    const markerLive = isConditionLocked(actorOfItem(item), item.slug);
    const isGm = users?.get?.(userId)?.isGM === true;
    return shouldBlockConditionDelete({ item, markerLive, isGm, condition: item.slug }) ? false : undefined;
  } catch (err) {
    console.error(`${MODULE_ID} | #1612/#1663: condition lock (delete) failed:`, err?.message ?? err);
    return undefined;
  }
}

/** AI policy: reveal on the creature's attack roll or saving throw, hold on
 * every other check (a hold on a skill or Perception check consumes nothing). */
export function aiRevealPolicy(rollContext) {
  const type = rollContext?.type;
  return type === "attack-roll" || type === "saving-throw";
}

const isWrapperInstalled = () => globalThis.game?.pf2e?.Check?.roll?.__pf2edcWrapped === true;

const esc = (v) => globalThis.foundry?.utils?.escapeHTML?.(String(v)) ?? String(v);

/**
 * Creates the "Unveil Secret" marker on `ctx.target`, replacing an earlier one
 * from the same dragon. `deps.createEffect` is createTimedEffectFromRules
 * (injected: this file imports no module code). Returns the created marker.
 */
export async function applyUnveilSecret(ctx, effect, { createEffect }) {
  const targetActor = ctx.target?.actor;
  const sourceTokenId = ctx.combatant?.token?.id ?? null;
  const stale = (targetActor?.itemTypes?.effect ?? []).filter((e) => {
    const flag = markerFlag(e);
    return flag && flag.sourceTokenId === sourceTokenId;
  });
  if (stale.length) await targetActor.deleteEmbeddedDocuments("Item", stale.map((e) => e.id));
  const dragon = ctx.combatant?.name ?? "the dragon";
  // Without the Check.roll wrapper (an unverified PF2e version) the reveal can't be automated.
  if (!isWrapperInstalled()) {
    await ctx.whisper?.(
      `<p><strong>${esc(dragon)}</strong> may reveal ${esc(ctx.target?.name ?? "the target")}'s secret (Unveil Secret) as a reaction when it attempts a check: reveal by hand (roll twice, take the lower), then delete the Unveil Secret effect.</p>`,
    );
  }
  return createEffect(ctx.combatant, ctx.item, ctx.target, [], effect.durationSeconds ?? 60, {
    name: "Unveil Secret",
    description: `<p>${esc(dragon)} knows an embarrassing secret of this creature. Its Frightened can't be reduced for 1 minute or until the dragon reveals the secret. As a reaction when this creature attempts a check, the dragon can reveal the secret: the creature rolls twice and takes the lower result (misfortune), which ends this effect.</p>`,
    flags: {
      [MODULE_ID]: {
        agentSelfEffect: true,
        saveOutcome: { kind: "unveilSecret" },
        [UNVEIL_SECRET_FLAG]: {
          sourceTokenId,
          sourceActorUuid: ctx.combatant?.actor?.uuid ?? null,
          sourceCombatantId: ctx.combatant?.id ?? null,
          lockedCondition: "frightened",
        },
      },
    },
  });
}

// --- the Reveal / Hold prompt (person-controlled dragon) --------------------

const SOCKET = `module.${MODULE_ID}`;
const pending = new Map();

const t = (key, data) => {
  const i18n = globalThis.game?.i18n;
  return data ? (i18n?.format?.(key, data) ?? key) : (i18n?.localize?.(key) ?? key);
};

/** The Reveal / Hold dialog; resolves to "reveal", "hold" or null (closed). */
function revealDialog({ dragonName, targetName, checkLabel }) {
  return globalThis.foundry.applications.api.DialogV2.wait({
    window: { title: t("PF2EDC.UnveilSecret.PromptTitle") },
    content: `<p>${t("PF2EDC.UnveilSecret.Prompt", { dragon: esc(dragonName), target: esc(targetName), check: esc(checkLabel) })}</p>`,
    buttons: [
      { action: "reveal", label: t("PF2EDC.UnveilSecret.Reveal") },
      { action: "hold", label: t("PF2EDC.UnveilSecret.Hold"), default: true },
    ],
    rejectClose: false,
  });
}

/** Resolves false when `promise` does not settle within `ms`. */
function orHold(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Asks whether the dragon reveals the secret. `info` = `{ dragonName,
 * targetName, checkLabel, timeoutMs }`. On the GM client the dialog opens
 * here; elsewhere the question is emitted to the active GM and the answer
 * awaited. Close, Hold, a failure and a timeout are all false (Hold).
 * `deps` are injectable for tests.
 */
export async function askUnveilReveal(info, deps = {}) {
  const isGm = deps.isGm ?? (() => globalThis.game?.user?.isGM === true);
  const dialog = deps.dialog ?? revealDialog;
  const ms = Number(info.timeoutMs) > 0 ? Number(info.timeoutMs) : 3000;
  let id = null;
  try {
    if (isGm()) return (await orHold(Promise.resolve(dialog(info)), ms)) === "reveal";
    const socket = deps.socket ?? globalThis.game?.socket;
    id = (deps.randomId ?? (() => globalThis.foundry?.utils?.randomID?.() ?? Math.random().toString(36).slice(2)))();
    const answer = new Promise((resolve) => pending.set(id, resolve));
    socket.emit(SOCKET, { type: "unveil-secret-ask", id, ...info, timeoutMs: ms });
    return (await orHold(answer, ms)) === true;
  } catch {
    return false;
  } finally {
    if (id) pending.delete(id);
  }
}

/**
 * Registers the socket listener: every client resolves answers to its own
 * pending asks; the ACTIVE GM also answers asks by opening the dialog.
 */
export function registerUnveilSecretSocket(deps = {}) {
  const socket = deps.socket ?? globalThis.game?.socket;
  const isActiveGm = deps.isActiveGm ?? (() => globalThis.game?.users?.activeGM?.isSelf === true);
  const dialog = deps.dialog ?? revealDialog;
  socket.on(SOCKET, async (msg) => {
    if (msg?.type === "unveil-secret-answer") {
      const resolve = pending.get(msg.id);
      if (resolve) {
        pending.delete(msg.id);
        resolve(msg.reveal === true);
      }
      return;
    }
    if (msg?.type !== "unveil-secret-ask" || !isActiveGm()) return;
    let reveal = false;
    try {
      reveal = (await orHold(Promise.resolve(dialog(msg)), Number(msg.timeoutMs) || 3000)) === "reveal";
    } catch {
      reveal = false;
    }
    socket.emit(SOCKET, { type: "unveil-secret-answer", id: msg.id, reveal });
  });
}
