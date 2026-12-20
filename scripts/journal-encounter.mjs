/**
 * #1719: generate an encounter from a journal entry. The GM-only header
 * control sends the entry text to the agent service, which suggests generator
 * parameters; `mapSuggestion` keeps only what the builder understands, and the
 * Generate Encounter builder opens pre-filled for the GM to confirm.
 */
import { ENVIRONMENTS } from "./environments.mjs";
import { mapSuggestion } from "./journal-suggestion-map.mjs";
import { isEmptyLoot } from "./encounter-loot.mjs";
import {
  htmlToLines, findEncounterBlock, parseEncounterBlock, parseLoot, blockToSuggestion,
  blockSetsAllParameters, mergePrefill, resolveCreatures, resolveLoot,
} from "./journal-encounter-block.mjs";
export { mapSuggestion };
import { splitForceSections, buildBlockForces } from "./journal-encounter-forces.mjs";
import { fetchEncounterSuggestion } from "./agent-service-client.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
export const CONTROL_ACTION = "pf2edc-journal-encounter";
export const MIN_TEXT_CHARS = 20;
// A suggestion for a whole job board can take a while on a local model; keep
// the client wait aligned with the service default (5 minutes).
const REQUEST_TIMEOUT_MS = 300000;

export const MAX_TEXT_CHARS = 4000;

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

/** The text pages `extractEntryText` and `extractEntryLines` read: the viewed page, else every text page. */
function chosenTextPages(sheet, deps = {}) {
  const pages = [...(sheet?.document?.pages ?? [])]
    .sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))
    .filter((p) => p?.type === "text");
  const viewed = deps.viewedPage ? deps.viewedPage(sheet) : sheet?.document?.pages
    ? [...sheet.document.pages].sort((a, b) => (a.sort ?? 0) - (b.sort ?? 0))[sheet.pageIndex]
    : null;
  return viewed?.type === "text" ? [viewed] : pages;
}

/** The viewed page's text, or every text page joined when no page is resolvable. */
export function extractEntryText(sheet, deps = {}) {
  return chosenTextPages(sheet, deps).map((p) => stripHtml(p?.text?.content)).filter(Boolean).join(" ");
}

/** #1733: the same pages as `extractEntryText`, with line breaks kept (HTML or markdown), for the Encounter block. */
export function extractEntryLines(sheet, deps = {}) {
  return chosenTextPages(sheet, deps).flatMap((p) => htmlToLines(p?.text?.content));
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
    // #1733: creature and item lookups by name, and the uuid resolver the loot rows are made with
    api: deps.api ?? (async () => (await import("./foundry-api.mjs")).makeFoundryApi(g.canvas?.scene)),
    resolveUuid: deps.resolveUuid ?? ((uuid) => g.fromUuid?.(uuid)),
  };
}

/**
 * #1733: the entry's `Encounter:` block, read, validated and resolved. Null when there is no usable block (the existing
 * flow then runs unchanged); never throws. `{ suggestion, pins, loot, problems, forces, forceReasons }`: `suggestion` is the validated parameters
 * (`blockToSuggestion`'s shape), `problems` the strings for one combined notice.
 */
async function readEncounterBlock(sheet, deps, d) {
  try {
    const raw = findEncounterBlock(extractEntryLines(sheet, deps));
    if (raw === null) return null;
    if (!raw.length) {
      d.notify?.warn?.(d.localize("PF2EDC.JournalEncounter.BlockEmpty"));
      return null;
    }
    // #2406: `Force: <name>` sections follow the top block, which is read exactly as before
    const { top, sections } = splitForceSections(raw);
    const { fields, unknownKeys } = parseEncounterBlock(top);
    const knownTraits = await d.listTraits();
    const suggestion = blockToSuggestion(fields, {
      knownTraits,
      environments: ENVIRONMENTS,
      reasonText: d.localize("PF2EDC.JournalEncounter.BlockFromEntry"),
    });
    // an unreachable compendium lookup leaves the block's parameters in place and lists its creatures and items as not found
    const api = await Promise.resolve(d.api()).catch(() => ({ findCreatures: async () => [], findItems: async () => [] }));
    const built = await buildBlockForces(fields.creatures, sections, { resolveCreatures: (list) => resolveCreatures(list, api), knownTraits, localize: d.localize, format: d.format });
    const creatures = built.first;
    const loot = await resolveLoot(parseLoot(fields.loot), { api, resolveUuid: d.resolveUuid, payNpcGear: /^(yes|true|y)$/i.test(String(fields.payNpcGear ?? "").trim()) });
    const problems = [
      ...unknownKeys.map((k) => `${k} (unknown key)`),
      ...suggestion.dropped.map((v) => `${v} (not understood)`),
      ...creatures.missing.map((n) => `${n} (creature not found)`),
      ...creatures.overCap.map((n) => `${n} (over the ${10}-creature limit)`),
      ...built.problems,
      ...loot.missing.map((n) => `${n} (item not found)`),
    ];
    return { suggestion, pins: creatures.pins, loot: loot.loot, problems, forces: built.forces, forceReasons: built.reasons };
  } catch (err) {
    console.warn(`${MODULE_ID} | #1733: reading the Encounter block failed:`, err?.message);
    return null;
  }
}

/** True when the block gave the builder anything: a parameter, a pinned creature or loot. */
const blockHasContent = (b) =>
  !!b && (b.suggestion.reasons.length > 0 || b.suggestion.prefill.boss !== null || b.pins.length > 0 || b.forces.length > 0 || !isEmptyLoot(b.loot) || b.loot.includeNpcGear);

/** The builder's `{ prefill, prefillReasons }` for a block, alone or merged over the service's mapped suggestion. */
function blockBuilderArgs(block, mapped = null) {
  const merged = mapped ? mergePrefill(block.suggestion, mapped) : { prefill: block.suggestion.prefill, reasons: block.suggestion.reasons };
  // #2406: extra forces ride along only when the block has sections, so a flat block's prefill is exactly as before
  const forces = block.forces.length ? { forces: block.forces } : {};
  return { prefill: { ...merged.prefill, pins: block.pins, loot: block.loot, ...forces }, prefillReasons: [...merged.reasons, ...block.forceReasons] };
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
    // #1733: the block first; one combined notice for everything in it that could not be used.
    const block = await readEncounterBlock(sheet, deps, d);
    if (block?.problems.length) {
      d.notify?.warn?.(d.format("PF2EDC.JournalEncounter.BlockNotice", { details: block.problems.join("; ") }));
    }
    const usable = blockHasContent(block) ? block : null;
    const fallback = async (key) => {
      d.notify?.warn?.(d.localize(`PF2EDC.JournalEncounter.${key}`));
      if (usable) await d.generateEncounter(blockBuilderArgs(usable));
      else await d.generateEncounter();
    };
    // A block that sets every parameter needs no service call.
    if (usable && blockSetsAllParameters(usable.suggestion)) return await d.generateEncounter(blockBuilderArgs(usable));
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
    if (!mapped.reasons.length && !mapped.prefill.boss && !usable) return await fallback("Empty");
    if (mapped.dropped.length) {
      d.notify?.warn?.(d.format("PF2EDC.JournalEncounter.Dropped", { values: mapped.dropped.join(", ") }));
    }
    if (usable) await d.generateEncounter(blockBuilderArgs(usable, mapped));
    else await d.generateEncounter({ prefill: mapped.prefill, prefillReasons: mapped.reasons });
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
