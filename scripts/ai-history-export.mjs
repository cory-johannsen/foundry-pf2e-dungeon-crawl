/**
 * #1014: pure builders turning archived AI action history encounters into
 * Markdown / JSON file text. No Foundry globals; redaction and wording come
 * from the same helpers the window uses (visibleRecords/buildAiLogView,
 * buildDecisionDetails), applied defensively here.
 */
import { buildAiLogView, visibleRecords } from "./ui/ai-action-log-view.mjs";
import { buildDecisionDetails } from "./ui/ai-decision-details.mjs";

/** Escapes text for inline Markdown (cells and bullets): one line, inert HTML. */
export function escapeMarkdown(text) {
  if (text === null || text === undefined) return "";
  let s = String(text).replace(/\s*[\r\n]+\s*/g, " ");
  s = s.replace(/[\\|`*_<>[\]]/g, (c) => `\\${c}`);
  return s.replace(/^(\s*)(#|-|\+|>|\d+\.)/, "$1\\$2");
}

const finite = (e) => Number.isFinite(e?.recordedAt);

/** Oldest first; undated first; ties keep input order. Returns a new array. */
export function sortEncountersOldestFirst(encounters) {
  return (Array.isArray(encounters) ? encounters : [])
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      if (finite(a.e) !== finite(b.e)) return finite(a.e) ? 1 : -1;
      if (finite(a.e) && a.e.recordedAt !== b.e.recordedAt) return a.e.recordedAt - b.e.recordedAt;
      return a.i - b.i;
    })
    .map(({ e }) => e);
}

export function exportFilename({ dungeonName, format, now = new Date() } = {}) {
  const slug =
    String(dungeonName ?? "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/g, "") || "run";
  const p = (n) => String(n).padStart(2, "0");
  const stamp = `${now.getFullYear()}${p(now.getMonth() + 1)}${p(now.getDate())}-${p(now.getHours())}${p(now.getMinutes())}`;
  return `ai-history-${slug}-${stamp}.${format === "json" ? "json" : "md"}`;
}

export function buildHistoryJson(encounters, { isGM, dungeonName, historyId, exportedAt } = {}) {
  const gm = isGM === true;
  const list = sortEncountersOldestFirst(encounters);
  const structured = list.filter((e) => e?.hasRecords === true);
  return {
    schemaVersion: 1,
    module: "pf2e-dungeon-crawl",
    run: { dungeonName, historyId },
    exportedAt,
    audience: gm ? "gm" : "public",
    legacyOmitted: list.length - structured.length,
    encounters: structured.map((e) => ({
      combatId: e.combatId,
      label: e.label,
      recordedAt: e.recordedAt,
      truncated: e.truncated === true,
      records: visibleRecords(e.records, gm),
    })),
  };
}

function detailBullets(row, details) {
  const out = [];
  if (row.rationale) out.push(`  - Rationale: ${escapeMarkdown(row.rationale)}`);
  if (row.fallback) out.push("  - Fallback heuristic");
  if (row.gmNote) out.push(`  - GM note: ${escapeMarkdown(row.gmNote)}`);
  if (details?.alternatives?.length) {
    out.push("  - Alternatives:");
    for (const a of details.alternatives) {
      out.push(`    - ${escapeMarkdown(a.summary)}${a.chosen ? " (chosen)" : ""}`);
    }
    if (details.moreCount > 0) out.push(`    - +${details.moreCount} more`);
  }
  for (const line of details?.lines ?? []) out.push(`  - ${escapeMarkdown(line)}`);
  return out;
}

function encounterMarkdown(e, gm) {
  const out = [`## ${escapeMarkdown(e?.label || "Encounter")}`, ""];
  if (e?.hasRecords !== true) {
    out.push("(no structured data)", "");
    return out;
  }
  if (e.truncated === true) out.push("(truncated -- older actions trimmed)", "");
  const records = visibleRecords(e.records, gm);
  if (!records.length) {
    out.push("(no records)", "");
    return out;
  }
  const info = Object.fromEntries(
    Object.entries(e.names && typeof e.names === "object" ? e.names : {}).map(([id, name]) => [id, { name, img: null }]),
  );
  const view = buildAiLogView(records, info, { isGM: gm });
  const detailsByRow = new Map();
  if (gm && view.rows.length === records.length) {
    view.rows.forEach((row, i) => detailsByRow.set(row, buildDecisionDetails(records[i], { isGM: true })));
  }
  for (const group of view.groups) {
    out.push(group.noRound ? "### No round" : `### Round ${group.round}`, "");
    if (gm) {
      for (const row of group.rows) {
        const target = row.targetName ? ` -> ${escapeMarkdown(row.targetName)}` : "";
        out.push(
          `- **${escapeMarkdown(row.combatantName)}** -- ${escapeMarkdown(row.summary)}${target} (${escapeMarkdown(row.resultText)})`,
          ...detailBullets(row, detailsByRow.get(row)),
        );
      }
    } else {
      out.push("| Combatant | Action | Target | Result |", "| --- | --- | --- | --- |");
      for (const row of group.rows) {
        out.push(
          `| ${escapeMarkdown(row.combatantName)} | ${escapeMarkdown(row.summary)} | ${escapeMarkdown(row.targetName ?? "")} | ${escapeMarkdown(row.resultText)} |`,
        );
      }
    }
    out.push("");
  }
  return out;
}

export function buildHistoryMarkdown(encounters, { isGM, dungeonName, exportedAt } = {}) {
  const gm = isGM === true;
  const list = sortEncountersOldestFirst(encounters);
  const lines = [
    `# AI Action History -- ${escapeMarkdown(dungeonName ?? "run")}`,
    "",
    `Exported: ${escapeMarkdown(exportedAt ?? "")}`,
    "",
    `Audience: ${gm ? "GM" : "Public"}`,
    "",
    `Encounters: ${list.length}`,
    "",
  ];
  for (const e of list) lines.push(...encounterMarkdown(e, gm));
  return lines.join("\n");
}
