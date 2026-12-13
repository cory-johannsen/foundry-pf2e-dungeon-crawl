# Reactions Before the Hit Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** AI creatures with Retract Body, Shell Block (Dragon Turtle), Archon's Protection, Archon's Aegis and the Shabti Redeemer's Glimpse of Redemption use them before the hit or damage lands, each pinned to its item text by description hash, and any entry whose interception point cannot be reached is not offered and says why.

**Architecture:** Two small registry extensions (a per-row `descriptionHashes` pin and a Shell Block adjacency requirement) carry the two AC-bonus rows. The ally-protection family reuses the champion path (`collectChampionOptions`, `resolveAllyProtection`, `executeAllyProtection`), widened to NPC reactors for rows that opt in, with the resistance, the aura and the extras read from each item's own text. A per-seam allowlist keeps NPC protection off any damage seam that cannot apply the resistance before the damage lands.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest (`npx vitest run <file>`).

**Spec:** `docs/superpowers/specs/2026-12-12-reactions-before-the-hit-design.md`; builds on `docs/superpowers/plans/2026-12-12-reaction-interception-followups.md` (#1392).

## Global Constraints

- Hashes verified against the pf2e 8.7.2 packs (`descriptionHash`, `scripts/npc-prose-table.mjs:51`). Retract Body: `1f4682f9e570b5` (Conspirator Dragon and Archdragon rows, 8 creatures), `034ffd766c9b11` (Vatumledor). Shell Block (Dragon Turtle, Wounded Dragon Turtle x2): `01b33765f6e3a2`. Archon's Protection: Aesra `0a7f2159f116a8` (resistance 10), Giylea `0c7503b507ecef` (20), Qarna `13efdb97b9594c` (5), Rekhep `197da51f94f0c0` (15), Zoaem `1470cdd47022bd` (3), Exscinder and Okenevem `14a6b204264120` (15), Gnokesh `00cc8751c98354` (5), Kadamel `006806b0c418ca` (20). Archon's Aegis (Archon Bastion): `1d2d8cf268d237` (resistance 20, 1d8+4 piercing, basic Reflex DC 34). Glimpse of Redemption (Shabti Redeemer): `06851ab732c7dd` (resistance 6, then Enfeebled).
- **Two other items share the name Shell Block** and must never match: the Graveshell (`1ac01eefc22c0f`, reduces damage by the shell's Hardness) and the Ledalusca (`174f40f96cef4a`, resistance 5 against physical damage). Only the Dragon Turtle's hash is a row.
- Nimble Dodge already matches by name (`npc-reactions.mjs:208`); it has many different texts across creatures and the plan does not pin or restrict it.
- Fail closed: an entry is offered for an attacker kind only if the plan's seam table shows its effect applies before the damage or hit resolves for that kind; otherwise it is not offered for that kind and the audit says why.
- Foundry 14 only. Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first, never reuse a number) and the manifest `download` URL. This plan PR is docs-only and does not bump.
- "Refs #1887, stays open"; no closing keyword even negated.

## Review Focus

- A hit the +2 turns into a miss offers Retract Body or Shell Block; a hit it cannot change, a miss and a critical hit beyond +2 do not (Task 1).
- Shell Block is offered only against a melee attack from an adjacent creature, only for the Dragon Turtle's text; the Graveshell and Ledalusca never match (Task 1).
- Archon's Protection: the resistance equals each item's own number (3, 5, 10, 15 or 20); offered only when both the ally and the enemy are within 15 ft of the archon; the ally is not the archon itself; the Strike on the enemy follows only when it is in reach (Task 2).
- Resistance is applied before the damage, once per damage roll, never below zero, and never for a seam the table marks unsupported (Task 2).
- Archon's Aegis: the resistance, then the enemy's basic Reflex save at DC 34 against 1d8+4 piercing, with basic-save degrees (Task 3).
- Glimpse of Redemption for the Shabti: the enemy's choice (unharmed, or resistance 6 and Enfeebled) with the Shabti's own numbers, never the champion's 2 + level (Task 3).
- A changed text disables its entry (every task).

## Planner findings

- **Hash pinning is new to the registry.** `REACTION_DEFS` rows match by item name only; character-reaction rows in `data/` pin by hash, the registry does not. Because three items are named Shell Block and the Archon family differs by number, Task 1 adds an optional `descriptionHashes: [...]` field to a row and `reactionItemsFor` (`npc-reactions.mjs:821`) skips a matching name whose hash is not listed. Rows without the field behave exactly as today.
- **Nimble Dodge needs no row.** The Drow Rogue's reaction (`16d5e4234a5a80`, trigger "hit or critically hit") matches the existing row by name; the audit parsed it under `reactorHit` and marked it not offered, but the registry already invokes it through `reactionItemsFor`. Task 1 adds a test that the registry finds the Drow Rogue's item and moves its audit row to the registry-invoking list (the section the fixture already has for Slink, Crumble and Overwhelming Light).
- **NPC protectors are not wired today.** `collectChampionOptions` (`dungeon-combat.mjs:5855`) skips every reactor that is not a character ("#962 scope: AI-controlled party CHARACTERS only (an NPC champion's own ally protection is not wired)", `:5866`), and the champion aura (`championAuraFeet`, `npc-reactions-ally.mjs:49`) and resistance (`championAllyResistance(level)`, 2 + level) are champion formulas. Task 2 adds opt-in row fields: `npcReactor: true`, `bothWithinFeet: 15` (the archon trigger needs the ally and the enemy within 15 ft of the archon, not only the ally), and `resistanceFromText: true`, which reads `resistance (\d+)` from the item description (`item.system.description.value` through `renderPlain`) into `ctx.resistance`. `executeAllyProtectionBody` (`:6414`) uses `ctx.resistance ?? championAllyResistance(level)`.
- **Strike on the enemy.** The existing `counterStrike` support (`:6474`) already makes the reactor's ready melee Strike against the attacker when it is in reach and always applies the resistance; Archon's Protection sets `counterStrike: true`.
- **The seam table is the fail-closed gate.** The damage seams that call `resolveAllyProtection` today are: an AI attacker's Strike (`dungeon-combat.mjs:14791`, `:21232`, `:27644`, `:6916`) and a human-driven attacker's damage through `interceptDamage` (`reaction-intercept.mjs:554`, applied by the `applyDamage` wrapper through `applyDamageWithProtection`, `:656`). #1392's Task 1 characterizes the second and closes the "no `args.item`" gap. Task 2 adds an `allowNpc` option to `resolveAllyProtection` (default false) and each seam passes `allowNpc: true` only after its test shows the resistance is applied before the damage for that attacker kind. A seam that cannot (for example persistent damage ticks and trap damage, which have no attacker) keeps `allowNpc` false, and Task 4's audit lists those attacker kinds with the reason.
- **Serialize with #1392.** Both change `interceptDamage` and `resolveAllyProtection`'s callers; #1392's Task 1 runs first (its characterization tests are this plan's base) and Task 2's Step 1 re-reads its results.
- **Retract Body count.** The spec says 7 rows; the packs have 9 creatures over two texts (8 Conspirator Dragon/Archdragon rows including spellcaster variants, and Vatumledor). The audit slice's rows are the ones that move; the worker counts them from the regenerated golden.

---

### Task 1: The AC-bonus family

**Files:**
- Modify: `scripts/npc-reactions.mjs` (rows; `reactionItemsFor` ~821), `scripts/dungeon-combat.mjs` (`collectDefensiveReactionOptions` ~5053), `tests/fixtures/npc-other-reaction-audit.json` (regenerated), `data/schema/` only if a registry schema exists (`ls data/schema | grep reaction`)
- Test: `tests/npc-reactions.test.mjs`, `tests/dungeon-combat-ac-bonus-reaction.test.mjs` (`grep -ln "executeAcBonusReaction" tests/`), `tests/npc-reaction-other-coverage.test.mjs`

**Interfaces:**
- Produces: row field `descriptionHashes?: string[]` enforced in `reactionItemsFor`; row field `requiresAdjacentMelee?: boolean` enforced in `collectDefensiveReactionOptions` (the attack is melee, `ctxBase.isPhysicalRanged` false and the attacker's token adjacent to the reactor's, `tokensAdjacent`); rows `{ id: "retract-body", label: "Retract Body", match: /^Retract Body\b/i, descriptionHashes: ["1f4682f9e570b5", "034ffd766c9b11"], triggers: ["targetedByAttack"], kind: "acBonus", acBonus: 2, priority: 9, policy: (ctx) => acBonusTurnsHitToMiss(ctx, 2) }` and `{ id: "shell-block", label: "Shell Block", match: /^Shell Block\b/i, descriptionHashes: ["01b33765f6e3a2"], requiresAdjacentMelee: true, ... same kind, bonus and policy }`.

- [x] **Step 1: Write the failing tests.** Registry: each row matches only its hashes (a Graveshell and a Ledalusca Shell Block item, built from the real pack text, match no row; a Shell Block with a drifted text does not match); rows without `descriptionHashes` match as before (Nimble Dodge, Ghost Dodge); `reactionItemsFor` finds the Drow Rogue's Nimble Dodge item. Collector: Shell Block is offered against an adjacent melee attacker and not against a ranged attack or a non-adjacent melee attacker; Retract Body is offered against any attacker the reactor can see. Policy and execution: a hit that +2 turns into a miss offers and runs through `executeAcBonusReaction` (the paired damage roll skipped); a critical hit beyond +2 and a miss do not. The #963 player-attack path (`decideAcBonus`) takes both rows alongside the existing ones.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/npc-reactions.test.mjs tests/dungeon-combat-ac-bonus-reaction.test.mjs tests/npc-reaction-other-coverage.test.mjs` FAIL.
- [x] **Step 3: Implement** the field, the filter, the two rows and the collector requirement.
- [x] **Step 4: Regenerate the audit fixture** with the command named in the header of `tests/npc-reaction-other-coverage.test.mjs`; confirm the diff moves the Retract Body, Dragon Turtle Shell Block and Drow Rogue Nimble Dodge rows to offered (registry-invoking) and no other row.
- [x] **Step 5: Run to verify they pass, then the neighbours** (`tests/reaction-intercept*.test.mjs`, the #931 reaction tests). PASS.
- [x] **Step 6: Commit** `feat(#1887): Retract Body and Shell Block as hash-pinned AC-bonus rows`.

---

### Task 2: Archon's Protection on the NPC protector path

**Files:**
- Modify: `scripts/npc-reactions.mjs` (row), `scripts/dungeon-combat.mjs` (`collectChampionOptions` ~5855, `resolveAllyProtection` ~6509, `executeAllyProtectionBody` ~6414 and the four AI seams `:6916, :14791, :21232, :27644`), `scripts/reaction-intercept.mjs` (`interceptDamage` ~525; only the `allowNpc` pass-through)
- Test: `tests/dungeon-combat-ally-protection.test.mjs` (the existing champion tests; `grep -ln "resolveAllyProtection" tests/`), `tests/reaction-intercept-damage.test.mjs` (from #1392 Task 1)

**Interfaces:**
- Produces: row `{ id: "archons-protection", label: "Archon's Protection", match: /^Archon's Protection\b/i, descriptionHashes: [the eight hashes], triggers: ["enemyDamagesAlly"], kind: "allyProtect", npcReactor: true, bothWithinFeet: 15, resistanceFromText: true, counterStrike: true, priority: 6, policy: always }`; `readTextResistance(item): number | null` (pure, in `scripts/npc-reactions-ally.mjs`: the integer after "resistance " in the plain description, null when absent or not exactly one); `collectChampionOptions(..., { allowNpc })` admitting an NPC reactor only for a row with `npcReactor` and `allowNpc` true, checking the ally and the enemy against `bothWithinFeet` of the reactor (not `championAuraFeet`), never the reactor itself as the ally, and filling `ctx.resistance`; `resolveAllyProtection(combat, attacker, target, { allowPlayers, incomingDamage, allowNpc = false })`; `executeAllyProtectionBody` uses `ctx.resistance ?? championAllyResistance(level)`.

- [x] **Step 1 (gate): the seam table.** Read #1392's merged Task 1 results (or its plan) and, for each damage seam above, write in the test file's header whether the resistance is applied before the damage lands for (a) an AI attacker's Strike, (b) a human-driven attacker's Strike through `interceptDamage`, (c) a human-driven attacker's spell damage card, (d) damage with no identifiable source (a trap, persistent damage), citing the code line. Only the (a) seams and the (b)/(c) cases #1392 verified get `allowNpc: true`; the rest stay false and are recorded for Task 4's audit.
- [x] **Step 2: Write the failing tests.** `readTextResistance` on each real archon text (3, 5, 10, 15, 20) and on a text with two numbers or none (null, so the entry is not offered). Collector: an Archon within 15 ft of both the ally and the enemy offers the option with `ctx.resistance` equal to its own number; the enemy beyond 15 ft, the ally beyond 15 ft, the archon being the damaged creature, the reaction spent, a defeated archon and a changed text each give none; an NPC reactor on a seam with `allowNpc` false gives none; champion rows and character reactors are unchanged. Resolution: the damage applied to the ally equals the incoming damage minus the resistance (never below zero), once per roll; the archon's Strike on the enemy runs only when the enemy is in reach; the existing Retributive Strike, Flash of Grandeur and Glimpse tests are unchanged.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-ally-protection.test.mjs tests/reaction-intercept-damage.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass, then the neighbours.** PASS plus the champion and interception tests.
- [x] **Step 6: Commit** `feat(#1887): Archon's Protection for NPC protectors on verified seams`.

---

### Task 3: Archon's Aegis and the Shabti's Glimpse of Redemption

**Files:**
- Modify: `scripts/npc-reactions.mjs` (rows), `scripts/npc-reactions-ally.mjs` (parsers), `scripts/dungeon-combat.mjs` (`executeAllyProtectionBody` ~6414)
- Test: `tests/dungeon-combat-ally-protection.test.mjs`, `tests/npc-reactions-ally.test.mjs` (`ls tests | grep reactions-ally`)

**Interfaces:**
- Consumes: Task 2.
- Produces: `readAegisRider(item): { damage: "1d8+4", damageType: "piercing", dc: 34 } | null` (read from the item's `@Damage[(...)[type]]` and `@Check[reflex|dc:N|basic]` enrichers; null when either is missing); `readGlimpseNumbers(item): { resistance, enfeebled } | null` (the integer after "resistance " and the Enfeebled value, null when either is unreadable); rows `archons-aegis` (hash `1d2d8cf268d237`, `kind: "allyProtect"`, `npcReactor`, `bothWithinFeet: 15`, `resistanceFromText`, `aegis: true`, priority 6) and the Shabti's `glimpse-of-redemption-npc` (hash `06851ab732c7dd`, `kind: "allyProtectChoice"`, `enemyChoice: "glimpse"`, `npcReactor`, `bothWithinFeet: 15`, `resistanceFromText`, `glimpseFromText: true`, priority 7). For Aegis, after the resistance the enemy rolls a basic Reflex save through `rollNpcAbilitySave(combatant, enemy, item, { save: "reflex", dc, basic: true, traits: [] })` and takes the damage with basic-save degrees (2x on a critical failure, full on a failure, half on a success, none on a critical success) as `after`. For the Shabti, the existing `chooseEnemyOutcome` choice stays; Refuse gives `ctx.resistance` and Enfeebled `readGlimpseNumbers().enfeebled` instead of 2 + level and Enfeebled 2.

- [x] **Step 1 (gate): read the real texts.** Print the Archon Bastion and Shabti Redeemer items in full and the champion Glimpse implementation's Enfeebled step (`:6458`); confirm the Shabti's Enfeebled value and duration ("until the end of its next turn") and that no part of either text is outside what the parsers and the existing `scheduleConditionRemoval` can apply; record any part that cannot be applied and keep that entry off with the reason.
- [x] **Step 2: Write the failing tests.** Parsers on the real texts (and null on a mangled one). Aegis: the ally resists 20, the enemy rolls Reflex DC 34 and takes 1d8+4 piercing with the four basic-save results; a save that cannot be rolled leaves the resistance applied and posts a GM note, never an error. Shabti: Repent negates the damage; Refuse gives resistance 6 and the Enfeebled value of the text for the duration; a champion's Glimpse still gives 2 + level and Enfeebled 2.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-ally-protection.test.mjs tests/npc-reactions-ally.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#1887): Archon's Aegis and the Shabti's Glimpse of Redemption`.

---

### Task 4: The audit, the seam record and the version bump

**Files:**
- Modify: `tests/fixtures/npc-other-reaction-audit.json` (regenerated), `tests/npc-reaction-other-coverage.test.mjs` (the `MIN`/count constants it holds), `module.json` (`version`, `download`)
- Test: `tests/npc-reaction-other-coverage.test.mjs`, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixture** with the command named in that test's header. Confirm the diff moves Retract Body (every row), the Dragon Turtle's Shell Block, the Drow Rogue's Nimble Dodge, every Archon's Protection row, Archon's Aegis and the Shabti's Glimpse to offered, leaves the Graveshell and Ledalusca Shell Block rows not offered, and touches nothing else.
- [x] **Step 2: Record the seam limits.** For each attacker kind Task 2's table marked unsupported (damage with no identifiable source, and any other the table found), add an annotation to the audit fixture's rows for the ally-protection entries naming the kind and the reason, and a test that asserts those annotations exist so a later widening shows up as a diff.
- [x] **Step 3: Bump the version.** (SKIPPED: versions are assigned at merge, #2386) `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/npc-reactions.test.mjs tests/dungeon-combat-ac-bonus-reaction.test.mjs tests/dungeon-combat-ally-protection.test.mjs tests/npc-reactions-ally.test.mjs tests/reaction-intercept-damage.test.mjs tests/npc-reaction-other-coverage.test.mjs tests/module-manifests.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 5: Commit** `feat(#1887): reactions before the hit, audit and seam record (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #1887, stays open"); the ticket moves to `verification` for the live check.

---

## Gate

- **Architecture impact:** none expected (edits to existing files; `npc-reactions-ally.mjs` gains the text parsers; run `update-architecture-docs` in the same PR if an import is added).
- **Deployment impact:** `scripts/` and `data/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Conspirator Dragon turns a hit into a miss with Retract Body; an Archon protects an ally with Archon's Protection (resistance, then its Strike on the enemy).
- **Owner review points:** (1) NPC ally protection is offered only on the damage seams the seam table verified; the rest are listed in the audit with their reasons; (2) Shell Block is the Dragon Turtle's text only, the Graveshell and Ledalusca items with the same name stay off; (3) the Shabti is the only NPC Glimpse of Redemption row; Jahsi (`1f4de49bb37f04`, resistance 10) and the Aasimar Redeemer (`0c45e625490abe`, resistance 7) have the same shape and can be added by hash once the specifier lists them; (4) the Retract Body count (9 creatures, two texts) differs from the spec's 7 rows; (5) this plan depends on #1392's Task 1 results.
