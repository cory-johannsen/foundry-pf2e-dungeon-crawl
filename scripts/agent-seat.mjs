/**
 * #1269: keep the automated Agent user's screen clean in a GM-less run.
 *
 * The "seat" is the designated Agent user (the `agentUserId` world setting;
 * empty means the user named "Agent") WHILE a hosted GM-less run is going.
 * On the seat every toast is swallowed (logged to the console) and the
 * dialogs that can open there auto-resolve. Everyone else -- a human GM, a
 * player -- sees exactly what they saw before. Imports nothing from the
 * dialog files (no cycles); the one-line GM-less run test is inlined from
 * npc-reactions.mjs's `isGmLessRunState`.
 */
const MODULE_ID = "pf2e-dungeon-crawl";
export const AGENT_USER_SETTING = "agentUserId";
const GATED_LEVELS = ["info", "warn", "error"];
const GATE_FLAG = "__pf2edcSeatGate";

/** Pure seat test; evaluated at each call by the wrappers, never cached. */
export function isAgentSeat({ user, agentUserId, gmLessRunActive } = {}) {
  if (!gmLessRunActive || !user) return false;
  const id = String(agentUserId ?? "").trim();
  if (id) return user.id === id;
  return String(user.name ?? "").trim().toLowerCase() === "agent";
}

/** True while any hosted, uncompleted run exists (== isGmLessRunState). Unreadable -> false. */
export function isGmLessRunActive(g = globalThis.game) {
  try {
    const runs = g?.settings?.get?.(MODULE_ID, "dungeonRuns") ?? {};
    return Object.values(runs).some((run) => !!run?.hostUserId && !run.completed);
  } catch {
    return false;
  }
}

/** The seat test against the live Foundry state. Any failure -> not the seat. */
export function isAgentSeatNow(g = globalThis.game) {
  try {
    let agentUserId = "";
    try {
      agentUserId = g?.settings?.get?.(MODULE_ID, AGENT_USER_SETTING) ?? "";
    } catch {
      agentUserId = "";
    }
    return isAgentSeat({ user: g?.user, agentUserId, gmLessRunActive: isGmLessRunActive(g) });
  } catch {
    return false;
  }
}

/** Setting `choices`: an empty entry labelled `defaultLabel`, then each world user. */
export function agentUserChoices(users, defaultLabel) {
  const choices = { "": defaultLabel };
  for (const u of Array.from(users ?? [])) choices[u.id] = u.name;
  return choices;
}

/** `game.users` may not exist yet when settings register at `init`; fill the registered select in place at `ready`. */
export function refreshAgentUserChoices(g = globalThis.game) {
  try {
    const cfg = g?.settings?.settings?.get?.(`${MODULE_ID}.${AGENT_USER_SETTING}`);
    if (!cfg || !g?.users) return;
    const fresh = agentUserChoices(g.users, g.i18n.localize("PF2EDC.Settings.AgentUserId.Default"));
    if (cfg.choices && typeof cfg.choices === "object") Object.assign(cfg.choices, fresh);
    else cfg.choices = fresh;
  } catch {
    /* cosmetic: the setting still works with the default choice only */
  }
}

function seatOf(isSeat) {
  try {
    return !!(isSeat ?? isAgentSeatNow)();
  } catch {
    return false;
  }
}

/**
 * Wrap `info`/`warn`/`error` once. On the seat the toast is logged and
 * swallowed; anywhere else (or if the seat test fails) the original runs.
 */
export function installToastGate(notifications = globalThis.ui?.notifications, { isSeat } = {}) {
  if (!notifications || notifications[GATE_FLAG]) return;
  for (const level of GATED_LEVELS) {
    const original = notifications[level];
    if (typeof original !== "function") continue;
    notifications[level] = function gatedToast(...args) {
      if (seatOf(isSeat)) {
        console.log(`[${MODULE_ID}] suppressed toast (${level}): ${args[0]}`);
        return { id: null, remove() {}, update() {} };
      }
      return original.apply(this, args);
    };
  }
  try {
    Object.defineProperty(notifications, GATE_FLAG, { value: true, enumerable: false });
  } catch {
    notifications[GATE_FLAG] = true;
  }
}

/**
 * Open a dialog unless this is the Agent seat. `configOrFn` is the DialogV2
 * config (or a function returning it / a promise of it, built only when the
 * dialog will really open). `render(config)` defaults to `DialogV2.wait`.
 * On the seat nothing renders: the call logs and returns `autoResult`.
 * Off the seat it is exactly `render(config)`; render errors propagate.
 */
export function seatDialog(configOrFn, { autoResult, render, title, isSeat } = {}) {
  if (seatOf(isSeat)) {
    const t = title ?? (typeof configOrFn === "function" ? undefined : configOrFn?.window?.title) ?? "";
    console.log(`[${MODULE_ID}] auto-resolved dialog "${t}"`);
    return autoResult;
  }
  const open = render ?? ((config) => globalThis.foundry.applications.api.DialogV2.wait(config));
  if (typeof configOrFn !== "function") return open(configOrFn);
  const built = configOrFn();
  return typeof built?.then === "function" ? built.then(open) : open(built);
}
