#!/usr/bin/env node
/**
 * #3352: audit of every pf2e 8.7.2 item text that hangs a benefit on the toggleable `first-attack` / `precision-edge` roll options (Mark for Death, Hunt Will,
 * Hunt Prey, On the Hunt, Precision Edge, Hunter's Edge, Precision) or on a `hunted-prey` / `target:mark:hunted-prey` /
 * `target:mark:hunt-will` toggle. One entry per distinct text (name + descriptionHash) with the creatures that carry it and the toggles it
 * holds. The ratchet (tests/first-attack-review.test.mjs over tests/fixtures/first-attack-review.json) demands each text be decided
 * `row` (a hash-pinned row in data/npc-first-attack-toggles.json) or `leftOut` with a reason, and fails on a new unlisted text or a changed
 * hash.
 *
 *   node tools/audit-first-attack-rows.mjs            # print the texts and their classes
 *   node tools/audit-first-attack-rows.mjs --write    # rewrite tests/fixtures/first-attack-review.json (rows are `row` when the table has them;
 *                                                     # the reasons of the existing fixture's leftOut entries are kept; new texts are `unreviewed`)
 *
 * The data directory must be pf2e 8.7.2 (tools/lib/pf2e-data-dir.mjs); nothing under it is written. Stalk Prey (a different option name,
 * `stalk-prey`) is out of this universe on purpose and listed in the fixture's `notDriven`.
 */
import { readFileSync, writeFileSync, existsSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";
import { walkJson } from "./lib/pf2e-pack-docs.mjs";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { TOGGLE_OPTIONS } from "../scripts/first-attack-toggle.mjs";

const isToggle = (r) => r?.key === "RollOption" && r.toggleable === true && TOGGLE_OPTIONS.includes(r.option);

/** The distinct texts of the documents `docs` (actors with `items`, or standalone effect items): `[{ name, descriptionHash, type, actors, toggles }]`, sorted by name then hash. */
export function auditFirstAttackTexts(docs) {
  const found = new Map();
  const add = (item, owner) => {
    const toggles = (item?.system?.rules ?? []).filter(isToggle).map((r) => ({ option: r.option, domain: r.domain ?? "all" }));
    if (!toggles.length) return;
    const hash = descriptionHash(item.system?.description?.value);
    const key = `${item.name}|${hash}`;
    if (!found.has(key)) found.set(key, { name: item.name, descriptionHash: hash, type: item.type, actors: new Set(), toggles });
    found.get(key).actors.add(owner);
  };
  for (const d of docs) {
    if (Array.isArray(d.items)) for (const i of d.items) add(i, d.name);
    else if (d.system?.rules) add(d, d.name);
  }
  return [...found.values()]
    .map((t) => ({ ...t, actors: [...t.actors].sort() }))
    .sort((a, b) => a.name.localeCompare(b.name) || a.descriptionHash.localeCompare(b.descriptionHash));
}

/** Every document of every pack under `packsDir` that is an npc actor or an effect item. */
export function readFirstAttackDocs(packsDir) {
  const docs = [];
  for (const pack of readdirSync(packsDir)) {
    const dir = join(packsDir, pack);
    if (!statSync(dir).isDirectory()) continue;
    for (const d of walkJson(dir)) if ((d.type === "npc" && Array.isArray(d.items)) || d.type === "effect") docs.push(d);
  }
  return docs;
}

/** The ratchet fixture for `texts`: `row` when the table has the pin, else the previous classification (`leftOut` keeps its reason), else `unreviewed`. */
export function buildReview(texts, tableEntries, previous = null) {
  const rows = new Set(tableEntries.map((e) => `${e.name}|${e.descriptionHash}`));
  const before = new Map((previous?.texts ?? []).map((t) => [`${t.name}|${t.descriptionHash}`, t]));
  return {
    source: previous?.source ?? "pf2e 8.7.2 packs (~/pf2e-data): every distinct npc-actor item and effect text whose rules hold a toggleable first-attack / precision-edge / hunted-prey / target:mark:hunted-prey / target:mark:hunt-will roll option (#3352)",
    notDriven: previous?.notDriven ?? [],
    texts: texts.map((t) => {
      const key = `${t.name}|${t.descriptionHash}`;
      const prior = before.get(key);
      const cls = rows.has(key) ? { class: "row" } : prior?.class === "leftOut" ? { class: "leftOut", reason: prior.reason } : { class: "unreviewed" };
      return { name: t.name, descriptionHash: t.descriptionHash, actors: t.actors, toggles: t.toggles.map((x) => `${x.domain}:${x.option}`), ...cls };
    }),
  };
}

const main = async () => {
  const packsDir = pf2eDataDirOrExit();
  const texts = auditFirstAttackTexts(readFirstAttackDocs(packsDir));
  const root = new URL("../", import.meta.url);
  const table = JSON.parse(readFileSync(new URL("data/npc-first-attack-toggles.json", root), "utf8")).entries ?? [];
  const fixtureUrl = new URL("tests/fixtures/first-attack-review.json", root);
  const previous = existsSync(fixtureUrl) ? JSON.parse(readFileSync(fixtureUrl, "utf8")) : null;
  const review = buildReview(texts, table, previous);
  if (process.argv.includes("--write")) {
    writeFileSync(fixtureUrl, `${JSON.stringify(review, null, 2)}\n`);
    console.log(`wrote ${review.texts.length} texts`);
  } else {
    for (const t of review.texts) console.log(`${t.class.padEnd(10)} ${t.name} ${t.descriptionHash} ${t.actors.slice(0, 3).join(", ")}${t.actors.length > 3 ? ` +${t.actors.length - 3}` : ""}`);
  }
};

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
