#!/usr/bin/env node
/**
 * #1898: writes tests/fixtures/npc-move-riders-audit.json: every real pf2e 8.7.2 action item named Heads Will Roll!,
 * Flying Leap, Rocketing Strafe, Darting Flurry or Opportune Dodge, run through the REAL parser on its own
 * (parseMovementAbility for the movements, classifyReactionItem for the reaction), with its description hash and, when
 * offered, what the module does not model.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-move-riders.mjs
 *
 * The data directory must be pf2e 8.7.2 (tools/lib/pf2e-data-dir.mjs).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { parseMovementAbility } from "../scripts/npc-move-parse.mjs";
import { classifyReactionItem } from "../scripts/npc-reaction-triggers.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

const NAMES = new Set(["Heads Will Roll!", "Flying Leap", "Rocketing Strafe", "Darting Flurry", "Opportune Dodge"]);
const SKIP_PACKS = /^(equipment|spells|feats|classes|ancestries|actions|effects)/;
const OUT = new URL("../tests/fixtures/npc-move-riders-audit.json", import.meta.url);

/** What an offered row does not model, by ability. */
const LIMITS = {
  "Heads Will Roll!": "once per minute is the item's own frequency; a spent use is not restored within an encounter",
  "Flying Leap": "the 2d6 precision applies only when the token elevations show the disciple above the target, else a GM note; any ready melee Strike is used (the text names none); once per round is a one-round recharge",
  "Rocketing Strafe": "the slide-pistol option is not modeled (#2317); the melee option is always chosen",
  "Darting Flurry": "the two named Strikes are made in order at different creatures; the harrow card is used within melee reach (its thrown range is not modeled)",
  "Opportune Dodge": "Strides toward or away from the triggering creature (a Strike is needed on the route); the Stride triggers reactions; the extra multiple attack penalty is an actor flag consumed at the first state write of the reactor's next turn",
};
/** Why an item with one of these names stays off, by creature. */
const OFF = { Desmohund: "a different ability with the same name (Leaps 10 feet into the air and then Glides)" };

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (entry.endsWith(".json")) out.push(path);
  }
  return out;
}

const root = pf2eDataDirOrExit();
const rows = [];
for (const pack of readdirSync(root).sort()) {
  if (SKIP_PACKS.test(pack) || !statSync(join(root, pack)).isDirectory()) continue;
  for (const file of walk(join(root, pack)).sort()) {
    let actor;
    try {
      actor = JSON.parse(readFileSync(file, "utf8"));
    } catch {
      continue;
    }
    for (const item of actor.items ?? []) {
      if (item.type !== "action" || !NAMES.has(item.name)) continue;
      const reaction = item.system?.actionType?.value === "reaction";
      const offered = reaction
        ? classifyReactionItem({ id: "x", name: item.name, type: "action", system: item.system }).executable
        : parseMovementAbility({ id: "x", name: item.name, type: "action", system: item.system }) !== null;
      rows.push({
        creature: actor.name,
        pack,
        name: item.name,
        descriptionHash: descriptionHash(item.system?.description?.value),
        offered,
        note: offered ? LIMITS[item.name] : OFF[actor.name] ?? "text not reviewed",
      });
    }
  }
}
rows.sort((a, b) => a.name.localeCompare(b.name) || a.creature.localeCompare(b.creature) || a.pack.localeCompare(b.pack));
const out = { generatedFrom: "pf2e 8.7.2 (tools/audit-move-riders.mjs)", offered: rows.filter((r) => r.offered).length, rows };
writeFileSync(OUT, JSON.stringify(out, null, 1) + "\n");
console.log(`rows ${rows.length}, offered ${out.offered}`);
