/**
 * #1719: generate an encounter from a journal entry. The GM-only header
 * control sends the entry text to the agent service, which suggests generator
 * parameters; `mapSuggestion` keeps only what the builder understands, and the
 * Generate Encounter builder opens pre-filled for the GM to confirm.
 */
import { ENVIRONMENTS } from "./environments.mjs";
import { fetchEncounterSuggestion } from "./agent-service-client.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const CONTROL_ACTION = "pf2edc-journal-encounter";
export const MIN_TEXT_CHARS = 20;
// A suggestion for a whole job board can take a while on a local model; keep
// the client wait aligned with the service default (5 minutes).
const REQUEST_TIMEOUT_MS = 300000;

export const MAX_TEXT_CHARS = 4000;
const DIFFICULTIES = ["trivial", "low", "moderate", "severe", "extreme"];

const ENTITIES = { "&nbsp;": " ", "&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": '"', "&#39;": "'" };

export function stripHtml(html) {
  return String(html ?? "")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(?:nbsp|amp|lt|gt|quot|#39);/g, (m) => ENTITIES[m])
    .replace(/\s+/g, " ")
    .trim();
}

export function truncateText(text, max = MAX_TEXT_CHARS) {
  return String(text ?? "").slice(0, max);
}

function reasonedList(list) {
  return (Array.isArray(list) ? list : []).filter((e) => e && typeof e.value === "string" && e.value.trim());
}

/** Pure: suggestion response -> builder prefill, reasons and dropped values. */
export function mapSuggestion(response, { knownTraits = [], environments = ENVIRONMENTS } = {}) {
  const dropped = [];
  const traitLookup = new Map(knownTraits.map((t) => [String(t).toLowerCase(), t]));
  const envLookup = new Map(environments.map((e) => [String(e).toLowerCase(), e]));

  const collect = (list, lookup) => {
    const seen = new Map();
    for (const { value, reason } of reasonedList(list)) {
      const known = lookup.get(value.trim().toLowerCase());
      if (!known) {
        dropped.push(value.trim());
        continue;
      }
      if (!seen.has(known)) seen.set(known, String(reason ?? ""));
    }
    return seen;
  };

  const traits = collect(response?.traits, traitLookup);
  const excludeTraits = collect(response?.excludeTraits, traitLookup);
  const envs = collect(response?.environments, envLookup);

  for (const t of [...traits.keys()]) {
    if (excludeTraits.has(t)) {
      traits.delete(t);
      excludeTraits.delete(t);
      dropped.push(t);
    }
  }

  const reasons = [];
  const add = (field, map) => map.forEach((reason, value) => reasons.push({ field, value, reason }));
  add("traits", traits);
  add("excludeTraits", excludeTraits);
  add("environments", envs);

  let difficulty = null;
  const d = response?.difficulty;
  if (d && typeof d.value === "string") {
    const v = d.value.trim().toLowerCase();
    if (DIFFICULTIES.includes(v)) {
      difficulty = v;
      reasons.push({ field: "difficulty", value: v, reason: String(d.reason ?? "") });
    } else dropped.push(d.value.trim());
  }

  let boss = null;
  if (response?.boss && typeof response.boss.value === "boolean") {
    boss = response.boss.value;
    reasons.push({ field: "boss", value: String(boss), reason: String(response.boss.reason ?? "") });
  }

  return {
    prefill: { traits: [...traits.keys()], excludeTraits: [...excludeTraits.keys()], environments: [...envs.keys()], boss, difficulty },
    reasons,
    dropped,
  };
}

/** The viewed page's text, or every text page joined when no page is resolvable. */
export function extractEntryText(sheet, deps = {}) {
  const pages = [...(sheet?.document?.pages ?? [])]
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .filter((p) => p?.type === "text");
  const viewed = deps.viewedPage ? deps.viewedPage(sheet) : sheet?.document?.pages
    ? [...sheet.document.pages].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))[sheet.pageIndex]
    : null;
  const chosen = viewed?.type === "text" ? [viewed] : pages;
  return chosen.map((p) => stripHtml(p?.text?.content)).filter(Boolean).join(" ");
}

const inFlight = new WeakSet();

function defaults(deps) {
  const g = globalThis;
  return {
    notify: deps.notify ?? g.ui?.notifications,
    localize: deps.localize ?? ((k) => g.game?.i18n?.localize?.(k) ?? k),
    format: deps.format ?? ((k, d) => g.game?.i18n?.format?.(k, d) ?? k),
    getSetting: deps.getSetting ?? ((k) => g.game?.settings?.get?.(MODULE_ID, k)),
    fetchImpl: deps.fetchImpl,
    generateEncounter:
      deps.generateEncounter ?? (async (...a) => (await import("./encounter-generator.mjs")).generateEncounter(...a)),
    listTraits:
      deps.listTraits ??
      (async () => (await import("./foundry-api.mjs")).makeFoundryApi(g.canvas?.scene).listCreatureTraits()),
  };
}

/**
 * Reads the entry text, asks the agent service for suggestions and opens the
 * Generate Encounter builder pre-filled. Every failure opens it unfilled after
 * a notice. Nothing spawns here: the GM presses Generate.
 */
export async function generateFromJournal(sheet, deps = {}) {
  const d = defaults(deps);
  const guardKey = sheet?.document ?? sheet;
  if (inFlight.has(guardKey)) return;
  inFlight.add(guardKey);
  try {
    const fallback = async (key) => {
      d.notify?.warn?.(d.localize(`PF2EDC.JournalEncounter.${key}`));
      await d.generateEncounter();
    };
    const text = truncateText(extractEntryText(sheet, deps), MAX_TEXT_CHARS);
    if (text.length < MIN_TEXT_CHARS) return await fallback("TooShort");
    const baseUrl = d.getSetting("agentServiceUrl");
    if (!baseUrl) return await fallback("NotConfigured");
    let response;
    try {
      response = await fetchEncounterSuggestion({
        baseUrl,
        apiKey: d.getSetting("agentServiceApiKey"),
        text,
        fetchImpl: d.fetchImpl,
        timeoutMs: REQUEST_TIMEOUT_MS,
      });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1719: encounter suggestion failed:`, err?.message);
      return await fallback(err?.kind === "malformed" ? "Invalid" : "Unreachable");
    }
    let mapped;
    try {
      mapped = mapSuggestion(response, { knownTraits: await d.listTraits(), environments: ENVIRONMENTS });
    } catch (err) {
      console.warn(`${MODULE_ID} | #1719: mapping the suggestion failed:`, err?.message);
      return await fallback("Invalid");
    }
    if (!mapped.reasons.length && !mapped.prefill.boss) return await fallback("Empty");
    if (mapped.dropped.length) {
      d.notify?.warn?.(d.format("PF2EDC.JournalEncounter.Dropped", { values: mapped.dropped.join(", ") }));
    }
    await d.generateEncounter({ prefill: mapped.prefill, prefillReasons: mapped.reasons });
  } finally {
    inFlight.delete(guardKey);
  }
}

/** GM-only header control, deduplicated by `action` by the registrar. */
export function buildJournalEncounterControls({ document, isGM = false, sheet, deps = {} } = {}) {
  if (!isGM) return [];
  const d = defaults(deps);
  return [
    {
      action: CONTROL_ACTION,
      icon: "fa-solid fa-dragon",
      label: d.localize("PF2EDC.JournalEncounter.ControlLabel"),
      visible: true,
      onClick: () => generateFromJournal(sheet ?? { document }, deps),
    },
  ];
}

export function registerJournalEncounterControl(Hooks, deps = {}) {
  const isGMNow = deps.isGM ?? (() => globalThis.game?.user?.isGM === true);
  Hooks.on("getHeaderControlsApplicationV2", (app, controls) => {
    try {
      const document = app?.document;
      if (!document || !Array.isArray(controls)) return;
      // Any JournalEntry sheet (entry or page view); other documents are skipped.
      if (document.documentName !== undefined && document.documentName !== "JournalEntry") return;
      for (const entry of buildJournalEncounterControls({ document, isGM: isGMNow(), sheet: app, deps })) {
        if (!controls.some((c) => c?.action === entry.action)) controls.push(entry);
      }
    } catch (err) {
      console.error(`${MODULE_ID} | #1719: adding the journal encounter control failed:`, err?.message);
    }
  });
}
