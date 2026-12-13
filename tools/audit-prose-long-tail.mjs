#!/usr/bin/env node
/**
 * #1078: ranked audit of the prose-only NPC abilities #984/#1077 left
 * unmodeled. Reads #984's inventory (tests/fixtures/npc-prose-audit.json),
 * takes the rows no primitive could express (`expressible: "no"`), classifies
 * each by what concept it would need, ranks them, and writes
 * tests/fixtures/npc-prose-long-tail-audit.json (no timestamps, so a re-run
 * is byte-identical).
 *
 *   node tools/audit-prose-long-tail.mjs [--report]
 *
 * Classes (heuristic text matching; every shipped table entry is hand-written
 * and reviewed against its real text, the audit only proposes):
 *   fire/light           a fire source the registry (#1078) can put out
 *   aura-source          an aura that moves off its bearer (Direct Halo)
 *   item-handling        Interact / unattended items / stowing
 *   unmodeled            nothing in the closed primitives fits
 * `served` marks a group whose WHOLE text the #1078 primitives model, so the
 * coverage ratchet (tests/npc-prose-long-tail-coverage.test.mjs) can demand
 * a matching table entry for it.
 *
 * Ranking (the same definition as #1048 and the transformation audit):
 *   encounterFrequency(creature) = environments.includes("any")
 *       ? ENVIRONMENT_COUNT : environments.length   (missing creature => 1)
 *   score = creatureCount x (sum of encounterFrequency over the group's
 *       creatures; the fixture lists at most five names, the rest count 1)
 * Ties break by ability name, then hash.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { environmentCount } from "./audit-transformations.mjs";

export const CLASSES = Object.freeze(["fire/light", "aura-source", "item-handling", "unmodeled"]);

/** #1591: "<ability>:<hash>" of every reviewed fire-ability table entry (data/npc-fire-abilities.json): those groups are served. */
const FIRE_TABLE_KEYS = new Set(
  JSON.parse(readFileSync(new URL("../data/npc-fire-abilities.json", import.meta.url), "utf8")).entries.map((e) => `${e.name}:${e.descriptionHash}`),
);

/** #1978: "<ability>:<hash>" of every prose-table entry that counteracts a registry fire (the `counteractFire` op): those groups are served. */
const COUNTERACT_FIRE_KEYS = new Set(
  JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"))
    .filter((e) => e.steps.some((step) => step.op === "counteractFire"))
    .map((e) => `${e.name}:${e.fixture.descriptionHash}`),
);

/** #1979: "<ability>:<hash>" of every prose-table entry that claims glowing unattended items (the `claimWealth` op): those groups are served. */
const CLAIM_WEALTH_KEYS = new Set(
  JSON.parse(readFileSync(new URL("../data/npc-prose-abilities.json", import.meta.url), "utf8"))
    .filter((e) => e.steps.some((step) => step.op === "claimWealth"))
    .map((e) => `${e.name}:${e.fixture.descriptionHash}`),
);

const AURA_SOURCE_RE = /\b(?:halo|aura)\b[^.]*\b(?:emanates? from|tosses?|relocat\w+|moves? (?:to|the))/i;
const AURA_SERVED_RE = /\btosses? (?:their|its|his|her) halo to a square within \d+ feet\b[^]*\bemanates? from the halo\b/i;
const FIRE_RE = /\b(?:puts? out|extinguish\w*|douses?|snuffs?)\b[^.]*\bfires?\b|\bmagic(?:al)? fire\b|\bfire spell\b|\bflames?\b|\bbonfire\b|\bcampfire\b|\btorch(?:es)?\b|\bcandles?\b|\blanterns?\b/i;
const FIRE_SERVED_RE = /\bputs? out all fires in an? (?:@Template\[emanation\|distance:\d+\]|\d+-foot emanation)/i;
/** The old loose sense classifier, kept only as a detector for the ratchet test. */
export const SENSE_LIKE_RE = /\b(?:telepath\w*|languages?|speaks?|scent|detects?|messages?|senses?|hears?|sight|sees?)\b/i;

const T = (ticket) => ({ ticket });
const U = (unmodeledReason) => ({ unmodeledReason });
/**
 * Per-row screen of the 28 rows the retired loose sense classifier caught,
 * keyed "<ability>:<descriptionHash>" (a name alone is ambiguous: Focus Gaze
 * has eight different texts; #1773 served seven, leaving Anguished Flame).
 * A ticket owns the concept; an unmodeledReason says why no combat decision needs it.
 */
export const SENSE_SCREEN = Object.freeze({
  "Bark Orders:171eadf1ecc6e6": T(1758),
  "Focus Gaze:1ff2e39d3a7ca3": T(1795),
  "Negate Levitation:12b4548960d28b": T(1761),
  "Diabolic Eye:1e73445d983276": U("replays witnessed events to a touched creature; no combat decision"),
  "Word Caller:08e85c88846a79": U("reads nearby writing or Recalls Knowledge on a scroll; no combat decision"),
  "Body Thief:0025513a5dcda8": U("control of a dead creature's body"),
  "Body Thief:05ec1a70a82007": U("control of a dead creature's body"),
  "Claim Trophy:006bf86f948fa5": U("soul-claiming, like Seize Soul"),
  "Manifest:0ac4ffcf79312a": U("a trigger that spawns a haunt effect"),
  "Ethereal Step:00429d32be2303": U("plane shift"),
  "Grab and Go:123499ae553d49": U("item theft on a Stride; item handling"),
  "Burrowing Concealment:02fbcfb6bf627d": U("a Hide action the module already has"),
});

const ITEM_RE = /\b(?:Interact|unattended|stows?|draws?|picks? up|wields?|steals?|item)\b/i;

/**
 * `{ cls, served, reason }` for one #984 inventory row (`{ ability, text,
 * missingPrimitive, ... }`). Pure.
 */
export function classifyLongTail(row) {
  const text = String(row?.text ?? "");
  // #1077 owns the transformation family (its own audit and entries).
  if (row?.category === "transformation") return { cls: "unmodeled", served: false, reason: "a transformation (#1077's audit)" };
  const screened = SENSE_SCREEN[`${row?.ability}:${row?.descriptionHash}`];
  if (screened) {
    return { cls: "unmodeled", served: false, reason: "ticket" in screened ? `owned by #${screened.ticket}` : screened.unmodeledReason, ...screened };
  }
  if (FIRE_TABLE_KEYS.has(`${row?.ability}:${row?.descriptionHash}`)) {
    return { cls: "fire/light", served: true, reason: "fire-ability table (#1591): a reviewed entry matched by name and description hash" };
  }
  if (COUNTERACT_FIRE_KEYS.has(`${row?.ability}:${row?.descriptionHash}`)) {
    return { cls: "fire/light", served: true, reason: "fire-source registry: counteract a magical fire, then end it or take control (#1978); a controlled fire has no per-turn behaviour (#2346)" };
  }
  if (CLAIM_WEALTH_KEYS.has(`${row?.ability}:${row?.descriptionHash}`)) {
    return { cls: "item-handling", served: true, reason: "claims items glowing with Light of Avarice into a stolenItems record, vomited up on death or a module teleport (#1979); regurgitating by Interact (#2354) and consuming an extradimensional space (#2355) are not modelled" };
  }
  if (AURA_SOURCE_RE.test(text)) {
    const served = AURA_SERVED_RE.test(text);
    return { cls: "aura-source", served, reason: served ? "movable aura source: deploy to a square, recall by Sustain" : "an aura that moves, but not by a tossed marker" };
  }
  if (FIRE_RE.test(text)) {
    const served = FIRE_SERVED_RE.test(text);
    return { cls: "fire/light", served, reason: served ? "fire-source registry: extinguish fires in an emanation" : "names fire, but the effect is not putting a fire source out (control transfer, damage or a spell effect)" };
  }
  if (ITEM_RE.test(text)) return { cls: "item-handling", served: false, reason: "item handling is not modeled" };
  return { cls: "unmodeled", served: false, reason: "no closed primitive fits" };
}

const keyOf = (name) => String(name).toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

/** Environments by creature slug (the part after the pack in `pack__slug`). */
function bySlug(environments) {
  const index = new Map();
  for (const [key, envs] of Object.entries(environments ?? {})) {
    const slug = key.slice(key.indexOf("__") + 2);
    if (!index.has(slug)) index.set(slug, envs);
  }
  return index;
}

/** Ranked groups: `[{ ability, hash, cls, served, reason, creatureCount, score }]`. */
export function rankLongTail(rows, { environments } = {}) {
  const count = environmentCount(environments);
  const index = bySlug(environments);
  const frequency = (name) => {
    const envs = index.get(keyOf(name));
    if (!envs) return 1;
    return envs.includes("any") ? count : envs.length;
  };
  const out = rows.map((row) => {
    const names = row.creatures ?? [];
    const unlisted = Math.max(0, (row.creatureCount ?? names.length) - names.length);
    const freq = names.reduce((sum, n) => sum + frequency(n), 0) + unlisted;
    return {
      ability: row.ability,
      hash: row.descriptionHash,
      ...classifyLongTail(row),
      creatureCount: row.creatureCount,
      score: row.creatureCount * freq,
    };
  });
  return out.sort((a, b) => b.score - a.score || (a.ability < b.ability ? -1 : a.ability > b.ability ? 1 : a.hash < b.hash ? -1 : a.hash > b.hash ? 1 : 0));
}

/** The groups still worth modeling: the rows #984 found inexpressible. */
export function longTailRows(inventory) {
  return (inventory?.entries ?? []).filter((e) => e.expressible === "no");
}

export function buildFixture(ranked, source) {
  const tally = (pick) => {
    const o = {};
    for (const g of ranked) {
      const k = pick(g);
      o[k] = (o[k] ?? 0) + 1;
    }
    return Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
  };
  return { source, counts: { groups: ranked.length, served: ranked.filter((g) => g.served).length, byClass: tally((g) => g.cls) }, groups: ranked };
}

export function buildReport(ranked, top = 20) {
  const lines = ["# Prose long tail (#1078)", ""];
  for (const cls of CLASSES) {
    const subset = ranked.filter((g) => g.cls === cls);
    lines.push(`## ${cls}: ${subset.length} groups, ${subset.reduce((n, g) => n + g.creatureCount, 0)} creatures, ${subset.filter((g) => g.served).length} served`, "");
    lines.push("| # | Ability | Served | Creatures | Score | Reason |", "|---|---|---|---|---|---|");
    subset.slice(0, top).forEach((g, i) => lines.push(`| ${i + 1} | ${g.ability} | ${g.served ? "yes" : "no"} | ${g.creatureCount} | ${g.score} | ${g.reason} |`));
    lines.push("");
  }
  return lines.join("\n");
}

export const SOURCE = "tests/fixtures/npc-prose-audit.json rows with expressible \"no\" (#984's inventory of the five source books), classified by the concept they need and ranked by creatures x encounter frequency.";

if (fileURLToPath(import.meta.url) === process.argv[1]) {
  const load = (rel) => JSON.parse(readFileSync(new URL(`../${rel}`, import.meta.url), "utf8"));
  const environments = load("data/creature-environments.json").creatures;
  const ranked = rankLongTail(longTailRows(load("tests/fixtures/npc-prose-audit.json")), { environments });
  writeFileSync(new URL("../tests/fixtures/npc-prose-long-tail-audit.json", import.meta.url), JSON.stringify(buildFixture(ranked, SOURCE), null, 1) + "\n");
  process.stdout.write(buildReport(ranked));
}
