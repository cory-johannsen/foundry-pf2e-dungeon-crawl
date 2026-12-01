// #992: classifies every marked-target population item's Requirements text as
// (a) the closed stateless set, (b) a tracked-state predicate, or (c)
// unsupported -- the audit that decides which further requirements are worth
// tracking. Offline: reads tests/fixtures/marked-target-population.json.
//   node tools/audit-feat-requirements.mjs
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseFeatRequirements } from "../scripts/marked-target-requirements.mjs";
import { STATEFUL_PREDICATE_TYPES } from "../scripts/feat-requirement-predicates.mjs";
import { renderPlain, splitAbilityBlocks } from "../scripts/npc-self-parse.mjs";

/** `{slug, text, kind}` per entry; kind "none" | "stateless" | "tracked" | "unsupported". */
export function classifyRequirements(entries) {
  return entries.map((entry) => {
    const { requirements } = splitAbilityBlocks(String(entry.description ?? ""));
    const text = requirements == null ? "" : renderPlain(requirements);
    const predicates = parseFeatRequirements(entry.description);
    let kind;
    if (predicates === null) kind = "unsupported";
    else if (!predicates.length) kind = "none";
    else kind = predicates.some((p) => STATEFUL_PREDICATE_TYPES.has(p.type)) ? "tracked" : "stateless";
    return { slug: entry.slug, text, kind };
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const path = new URL("../tests/fixtures/marked-target-population.json", import.meta.url);
  const rows = classifyRequirements(JSON.parse(readFileSync(path, "utf8")).entries);
  for (const row of rows.filter((r) => r.kind !== "none")) console.log(`${row.kind.padEnd(12)} ${row.slug.padEnd(28)} ${row.text}`);
}
