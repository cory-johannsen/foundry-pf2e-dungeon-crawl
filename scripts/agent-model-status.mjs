// #1656: GM-facing report of the agent service's startup model verification
// (GET /v1/health -> models). Pure formatters plus the once-per-world-load
// whisper. Warn-only: nothing here blocks play.

const MODULE_KEY = "PF2EDC.Dungeon.Combat";

function failing(models) {
  return Object.entries(models ?? {}).filter(([, v]) => v && v.status !== "ok");
}

/** One localized warning naming each failing tier and why, or null when
 * `models` is null/empty or every tier is ok. */
export function formatModelWarning(models) {
  const bad = failing(models);
  if (bad.length === 0) return null;
  const details = bad
    .map(([tier, v]) =>
      game.i18n.format(`${MODULE_KEY}.AgentModelTierLine`, { tier, status: v.status, detail: v.detail }),
    )
    .join("; ");
  return game.i18n.format(`${MODULE_KEY}.AgentModelWarning`, { details });
}

/** One `"<tier>: <status> (<detail>)"` line per tier. */
export function formatModelStatusLines(models) {
  return Object.entries(models ?? {}).map(([tier, v]) => `${tier}: ${v.status} (${v.detail})`);
}

/** GETs the service's health route. `recheck` asks it to re-run verification.
 * Never throws; an unreachable or non-ok service gives `reachable: false`. */
export async function fetchAgentHealth(baseUrl, { recheck = false, fetchImpl = fetch } = {}) {
  try {
    const url = `${baseUrl.replace(/\/$/, "")}/v1/health${recheck ? "?recheck=1" : ""}`;
    const res = await fetchImpl(url);
    if (!res.ok) return { reachable: false, models: null };
    let models = null;
    try {
      models = (await res.json())?.models ?? null;
    } catch {
      models = null;
    }
    return { reachable: true, models };
  } catch {
    return { reachable: false, models: null };
  }
}

/** World-load check (GM only): whisper once when the service is configured,
 * reachable, and at least one tier is not ok. Silent otherwise. */
export async function announceAgentModels({ fetchImpl = fetch } = {}) {
  if (!game.user?.isGM) return;
  const baseUrl = game.settings.get("pf2e-dungeon-crawl", "agentServiceUrl");
  if (!baseUrl) return;
  const { reachable, models } = await fetchAgentHealth(baseUrl, { fetchImpl });
  if (!reachable) return;
  const warning = formatModelWarning(models);
  if (!warning) return;
  const gmIds = ChatMessage.getWhisperRecipients("GM").map((u) => u.id);
  await ChatMessage.create({ content: warning, whisper: gmIds });
}
