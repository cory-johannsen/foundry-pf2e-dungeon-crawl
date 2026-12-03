// #1031: coverage audit of every pf2e character reaction feat -- which group
// each belongs to, whether the Trigger/Effect grammar (+ reviewed overrides)
// recognizes it, and whether it is offered. Writes the golden file the
// ratchet test (tests/character-reaction-coverage.test.mjs) replays offline.
//   PF2E_SYSTEM_PACKS_DIR=/path/to/pf2e/packs node tools/audit-character-reactions.mjs [--check]
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { CHARACTER_REACTION_GROUPS, classifyCharacterReaction } from "../scripts/character-reaction-feats.mjs";

const FIXTURE = fileURLToPath(new URL("../tests/fixtures/character-reaction-audit.json", import.meta.url));

/** `{rows, counts}` for the reaction feats in `items` (non-reactions ignored). */
export function auditCharacterReactions(items, { enabledGroups = new Set(CHARACTER_REACTION_GROUPS) } = {}) {
  const rows = [];
  for (const item of items) {
    if (item?.system?.actionType?.value !== "reaction") continue;
    const c = classifyCharacterReaction(item, { enabledGroups });
    rows.push({
      item: item.name,
      group: c.group,
      trigger: c.trigger?.kind ?? null,
      effect: c.effect?.shape ?? null,
      offered: c.executable,
      reason: c.reason,
      html: item?.system?.description?.value ?? "",
    });
  }
  rows.sort((a, b) => String(a.item).localeCompare(String(b.item)));
  const counts = { total: rows.length, byGroup: {}, offered: 0, offeredByGroup: {}, byReason: {} };
  for (const r of rows) {
    const g = r.group ?? "none";
    counts.byGroup[g] = (counts.byGroup[g] ?? 0) + 1;
    const reason = r.reason ?? "offered";
    counts.byReason[reason] = (counts.byReason[reason] ?? 0) + 1;
    if (r.offered) {
      counts.offered++;
      counts.offeredByGroup[g] = (counts.offeredByGroup[g] ?? 0) + 1;
    }
  }
  return { rows, counts };
}

function walkJson(dir, out) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walkJson(p, out);
    else if (name.endsWith(".json") && !name.startsWith("_")) {
      try {
        const d = JSON.parse(readFileSync(p, "utf8"));
        if (d && typeof d === "object" && !Array.isArray(d)) out.push(d);
      } catch {
        /* not an item */
      }
    }
  }
}

async function loadFeats(packsDir) {
  const featsDir = join(packsDir, "feats");
  const items = [];
  if (readdirSync(featsDir).some((n) => n.endsWith(".ldb") || n === "CURRENT")) {
    const { extractPack } = await import("@foundryvtt/foundryvtt-cli");
    const scratch = mkdtempSync(join(tmpdir(), "char-reaction-audit-"));
    const copyDir = join(scratch, "copy");
    const extractDir = join(scratch, "extract");
    mkdirSync(extractDir, { recursive: true });
    cpSync(featsDir, copyDir, { recursive: true, filter: (s) => basename(s) !== "LOCK" });
    await extractPack(copyDir, extractDir, { log: false });
    walkJson(extractDir, items);
    rmSync(scratch, { recursive: true, force: true });
  } else {
    walkJson(featsDir, items);
  }
  return items;
}

function systemVersion(packsDir) {
  for (const rel of ["../system.json", "../../system.json", "../../system.pf2e.json", "../../../system.json"]) {
    const p = join(packsDir, rel);
    if (existsSync(p)) {
      try {
        return JSON.parse(readFileSync(p, "utf8")).version ?? "unknown";
      } catch {
        /* try the next */
      }
    }
  }
  return "unknown";
}

async function main() {
  const packsDir = process.env.PF2E_SYSTEM_PACKS_DIR;
  if (!packsDir || !existsSync(packsDir)) throw new Error("Set PF2E_SYSTEM_PACKS_DIR to the pf2e system packs directory");
  const feats = (await loadFeats(packsDir)).filter((i) => i.type === "feat" && i.system?.actionType?.value === "reaction");
  const { rows, counts } = auditCharacterReactions(feats);
  if (process.argv.includes("--check")) {
    const fixture = JSON.parse(readFileSync(FIXTURE, "utf8"));
    console.log(`offered now=${counts.offered} fixture=${fixture.counts.offered}`);
    if (counts.offered < fixture.counts.offered) process.exit(1);
    return;
  }
  const version = systemVersion(packsDir);
  const out = {
    generatedFrom: `pf2e ${version}`,
    counts,
    // Items outside every group are never classified further: their text is not needed to replay them.
    rows: rows.map((r) => (r.group ? r : { ...r, html: "" })),
  };
  writeFileSync(FIXTURE, JSON.stringify(out, null, 2) + "\n");
  console.log(JSON.stringify(counts, null, 2));
  for (const r of rows.filter((x) => x.offered)) console.log(`offered\t${r.group}\t${r.item}\t${r.trigger}\t${r.effect}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
