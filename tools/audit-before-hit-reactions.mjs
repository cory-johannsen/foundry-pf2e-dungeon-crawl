#!/usr/bin/env node
/**
 * #1887: builds tests/fixtures/npc-before-hit-items.json (every real pf2e 8.7.2 action item named Retract Body,
 * Shell Block, Nimble Dodge, Archon's Protection, Archon's Aegis or Glimpse of Redemption, with the creature and
 * pack it came from) and refreshes the `beforeHitReactions` section of tests/fixtures/npc-other-reaction-audit.json:
 * for each real item, which registry row (if any) the REAL `reactionItemsFor` matches, and the reason when none does.
 *
 *   PF2E_DATA_PACKS_DIR=~/pf2e-data/packs/pf2e node tools/audit-before-hit-reactions.mjs
 *
 * Nothing else in the audit fixture is touched. The data directory must be pf2e 8.7.2 (tools/lib/pf2e-data-dir.mjs).
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { descriptionHash } from "../scripts/npc-prose-table.mjs";
import { reactionItemsFor } from "../scripts/npc-reactions.mjs";
import { pf2eDataDirOrExit } from "./lib/pf2e-data-dir.mjs";

const NAMES = new Set(["Retract Body", "Shell Block", "Nimble Dodge", "Archon's Protection", "Archon's Aegis", "Glimpse of Redemption"]);
const SKIP_PACKS = /^(equipment|spells|feats|classes|ancestries|actions|effects)/;
const ITEMS_FIXTURE = new URL("../tests/fixtures/npc-before-hit-items.json", import.meta.url);
const AUDIT_FIXTURE = new URL("../tests/fixtures/npc-other-reaction-audit.json", import.meta.url);

/** Why a real item no registry row claims stays off (keyed by name, then by hash where one name has several texts). */
const OFF_REASONS = {
  "Shell Block|1ac01eefc22c0f": "the Graveshell's Shell Block reduces physical damage by the shell's Hardness while withdrawn; it is not the Dragon Turtle's AC bonus",
  "Shell Block|174f40f96cef4a": "the Ledalusca's Shell Block gives resistance 5 against physical damage while its shell is frozen; it is not the Dragon Turtle's AC bonus",
  "Glimpse of Redemption|0c45e625490abe": "the Aasimar Redeemer's Glimpse of Redemption (resistance 7) is not reviewed yet; add it by hash once the specifier lists it",
  "Glimpse of Redemption|1f4de49bb37f04": "Jahsi's Glimpse of Redemption (resistance 10) is not reviewed yet; add it by hash once the specifier lists it",
};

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
const items = [];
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
      items.push({
        creature: actor.name,
        pack,
        name: item.name,
        type: item.type,
        system: { actionType: item.system?.actionType, traits: item.system?.traits, description: item.system?.description, rules: item.system?.rules ?? [] },
      });
    }
  }
}
items.sort((a, b) => a.name.localeCompare(b.name) || a.creature.localeCompare(b.creature) || a.pack.localeCompare(b.pack));
writeFileSync(ITEMS_FIXTURE, JSON.stringify(items, null, 1) + "\n");

/** #1887: the ally-protection rows' per-attacker-kind verdicts (tests/npc-ally-protection.test.mjs holds the seam table
 * and pins every `resolveAllyProtection` caller). An NPC protector acts only where the damage source is identifiable and
 * the resistance lands before the damage; the other kinds are listed here with the reason, so a later widening is a diff. */
const SEAM_LIMITS = [
  { attackerKind: "AI attacker's Strike (rollAndApplyStrike, rollAndApplyStrikeAtVariant, executeTwoUnarmedStrikes)", protected: true, reason: "the protector is resolved before applyDamageWithProtection puts the one-call Resistance effect on the ally" },
  { attackerKind: "human-driven Strike damage through the module's manual path (applyManualStrikeDamage)", protected: true, reason: "resolved before the damage is applied, same funnel" },
  { attackerKind: "human-driven Strike, spell or basic-save damage card (interceptDamage)", protected: true, reason: "args.item.actor identifies the attacker (#1392 (a)(b)(c)); the wrapper applies the resistance before the original applyDamage" },
  { attackerKind: "an NPC reaction's save damage (executeSaveDamageReaction, executeSaveEffectWithDamageReaction)", protected: false, reason: "not characterized by #1392's seam table; left off (fail closed)" },
  { attackerKind: "Archon's Aegis's own damage to the enemy (aegisAfterStep)", protected: false, reason: "the enemy's protectors are champions only; an NPC protector is not consulted for the rider" },
  { attackerKind: "persistent damage ticks", protected: false, reason: "the damage item is the damaged creature's own condition, so there is no attacker (#1392 (d))" },
  { attackerKind: "trap and hazard damage", protected: false, reason: "the source is a hazard actor, not a combatant; AI sources resolve their reactions inline (#1392 (e))" },
  { attackerKind: "HP-bar edits, the module's own applyDamage calls and cards with no origin item", protected: false, reason: "no args.item, so nothing identifies a source (#1392 (f)(g)(h))" },
];
const ALLY_PROTECTION_DEFS = new Set(["archons-protection", "archons-aegis", "glimpse-of-redemption-npc"]);

const rows = items.map((row) => {
  const hash = descriptionHash(row.system.description.value);
  const actor = { type: "npc", items: [{ id: "x", name: row.name, type: "action", system: row.system }] };
  const found = reactionItemsFor(actor);
  // The champion protector rows (Retributive Strike, Glimpse of Redemption, ...) match an NPC item by name too, but the
  // collector admits an NPC reactor only for a row that opts in (`npcReactor`), so they do not count as offered here.
  const handled = found.find(({ def }) => !["allyProtect", "allyProtectChoice", "allyFree", "selfChoice"].includes(def.kind) || def.npcReactor);
  const defId = handled?.def.id ?? null;
  const reason = defId ? null : OFF_REASONS[`${row.name}|${hash}`] ?? "no registry row matches this text";
  const out = { creature: row.creature, reaction: row.name, pack: row.pack, descriptionHash: hash, defId, offered: defId !== null, reason };
  if (ALLY_PROTECTION_DEFS.has(defId)) out.unsupportedAttackerKinds = SEAM_LIMITS.filter((l) => !l.protected).map((l) => l.attackerKind);
  return out;
});
const audit = JSON.parse(readFileSync(AUDIT_FIXTURE, "utf8"));
audit.beforeHitReactions = {
  note: "#1887: every real pf2e 8.7.2 action item named Retract Body, Shell Block, Nimble Dodge, Archon's Protection, Archon's Aegis or Glimpse of Redemption, run through the real reactionItemsFor on its own. The derived rows above are unchanged (the parser never claimed these); offered here means the registry row that handles it, by description hash. tools/audit-before-hit-reactions.mjs regenerates this section and tests/fixtures/npc-before-hit-items.json.",
  offered: rows.filter((r) => r.offered).length,
  seamLimits: SEAM_LIMITS,
  rows,
};
writeFileSync(AUDIT_FIXTURE, JSON.stringify(audit, null, 1) + "\n");
console.log(`items ${items.length}, offered ${audit.beforeHitReactions.offered}`);
