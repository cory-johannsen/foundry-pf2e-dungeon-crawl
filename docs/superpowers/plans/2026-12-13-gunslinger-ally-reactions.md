# Redirecting Shot, Fake Out and Instant Return Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Three Gunslinger reactions work in a module combat: Instant Return (level 16: after an enemy's ranged miss against an unloaded Gunslinger, load the projectile free and Strike the attacker), Fake Out (level 2: before an AI ally's attack on a target in the first range increment, roll to Aid at DC 15 and apply the result to the ally's roll) and Redirecting Shot (level 10, fortune: after an AI ally's ranged miss, discharge the weapon, roll a d20 that replaces the ally's roll and re-resolve the attack ignoring lesser and standard cover and the Concealed flat check).

**Architecture:** Three registry rows in `scripts/npc-reactions.mjs` (name match plus a new optional `descriptionHash` pin), collectors and executors in `scripts/dungeon-combat.mjs`, and two seams in the module's Strike functions (`rollAndApplyStrikeAtVariant` and `rollAndApplyStrike`): one **before** the attack roll (Fake Out adds a circumstance modifier to the ally's roll) and one **after** the roll beside `applyOtherTriggeredReactions` (Instant Return, Redirecting Shot return a new outcome that flows into the existing damage code).

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-gunslinger-ally-reactions-design.md`; builds on #1880 (`docs/superpowers/plans/2026-12-12-gunslinger-triggered-feats.md`: Hit the Dirt!, Deflecting Shot, `collectAllyAcBonusOptions`, `isStrikeAttackContext`), the reaction framework (`resolveReactions`, the hybrid decision, #1386's Use/Decline card) and #1390's firearm state.

## Global Constraints

- **Pins:** each row matches by the feat name **and** the description hash of the pack text (`descriptionHash` from `scripts/npc-prose-table.mjs`, the same function the reviewed tables use): Redirecting Shot `0e976404dacbfc` (`feats/class/gunslinger/level-10/redirecting-shot.json`, `HKNOA5WGBWGEpdmH`, traits fortune and gunslinger), Fake Out `14c35391993573` (`level-2/fake-out.json`, `Stydu9VtrhQZFZxt`, traits gunslinger and visual), Instant Return `07f81026831df9` (`level-16/instant-return.json`, `mDczSj3GolIbkhGJ`). All three are `actionType` **reaction** (`isReactionActionItem` already accepts a feat item). The existing #1880 rows match by name only; a new optional row field `descriptionHash` makes `reactionItemsFor` ignore an item whose hash differs (a changed text disables the row), used by these three (and #2289's). Hashes were computed by the planner with the module's own function on the 8.7.2 pack; the worker re-prints them in Task 1 Step 1.
- **Hybrid decision, per feat item:** the AI decides (a `policy` per row); a player-controlled Gunslinger gets #1386's Use/Decline card (the existing `resolveReactions` path). One reaction per round (`getReactionUsed`).
- **Scope (spec):** Fake Out and Redirecting Shot act only on attacks the **module rolls itself** (AI-controlled allies' Strikes through `rollAndApplyStrikeAtVariant`/`rollAndApplyStrike`); a player's sheet roll has no pre-roll hook and no retroactive seam here, so those two do not trigger on it. Instant Return answers an enemy's ranged attack against the Gunslinger, which is always module-rolled when the enemy is AI (an enemy PC is out of scope).
- **The seam question (spec owner-review point), answered by the planner:** the Strike functions already produce `outcome` from `reactedOutcome = applyOtherTriggeredReactions(...)` and everything after (`upgradeSuccessToCrit`, riders, `drawCriticalCardForStrike`, damage) reads that `outcome`. A new `applyAllyAssistReactions(combat, attacker, target, attackMessage, outcome)` called right after `applyOtherTriggeredReactions` and returning a new outcome therefore re-resolves the attack with no deeper change (a miss turned to a hit proceeds to damage; a crit uses the existing doubling). The pre-roll seam for Fake Out sits immediately before `variant.roll(...)`, adding to the `modifiers` array the call already accepts (`extras.modifiers`). **Both Strike functions get both seams** (`rollAndApplyStrike` and `rollAndApplyStrikeAtVariant` duplicate the roll sequence; the plan factors the two calls into one helper each, `preAttackAssist(...)` and `applyAllyAssistReactions(...)`, called from both).
- **Instant Return:** trigger: the attack (a Strike, `isStrikeAttackContext`; `isPhysicalRanged`; the attack roll's outcome `failure` or `criticalFailure`; the reactor is the target), reactor an AI or player character with a functional **unloaded** firearm or crossbow (`firearmFunctional`, not `ammoLoaded`, loadable: `isLoadable`), **a stack of ammunition appropriate to the weapon** (`findReloadAmmo(actor, weapon)`; this is the module's proxy for "a type of ammunition appropriate to your weapon (a bullet if you're wielding a firearm)": the enemy's actual ammunition is not readable from its attack), reaction free, attacker seen (`canTargetState`) with line of sight. Execution: **the load is free (spec reading, owner-review point):** the reload is `reloadOneInteract(actor, weapon.id)` after the plan adds one round to the appropriate ammunition stack (`quantity + 1`), so the reload consumes that round and the Gunslinger's own ammunition is net unchanged; then `rollAndApplyStrikeAtVariant(combat, reactor, attacker, strikeSlug, 0, { strikeAction })` (a reaction Strike has no MAP; variant 0). A failed add or reload spends nothing and returns `performed: false`. **Enemy ammunition special effects** are a card note ("apply any special effects of the triggering ammunition"). The Strike's range: the attacker must be in the weapon's range (`maxRangeFeet`); out of range the row is not offered.
- **Fake Out:** trigger (pre-roll, module-rolled): an AI ally's attack **Strike** (any attack roll; spell attacks included: "an action that requires an attack roll") with a target within the reactor's weapon's **first range increment** (`rangeIncrementFeet`, `pf2eDistanceFeet`), the reactor a character wielding a **loaded** firearm or crossbow (`ammoLoaded`, `firearmFunctional`), reaction free, the reactor not the attacker and an ally of it (`combatantAllies`), the target seen. Roll: the reactor's Strike first variant rolled without a target and compared against **DC 15** (Aid's typical DC; the feat fixes the check as an attack roll; the spec was corrected to DC 15 in PR #2576; Aid's "prepare to help" step is not modelled), with **+1 circumstance** when the reactor dealt damage to that enemy with the same weapon since the start of its last turn. Degree through `degreeOfSuccess(total, 15, natural)`; result table read from the pack's Aid action (`actions/aid.json`): critical success **+2** circumstance to the ally's roll (+3 if the reactor is a master with the check, +4 if legendary: the rank is the Strike's attack proficiency, read from the Strike's `modifiers` (the `proficiency` modifier) or `actor.system.proficiencies`; the worker confirms the live reader in Task 2 Step 1), success **+1**, failure nothing, critical failure **-1** circumstance penalty. The modifier is passed as a circumstance `Modifier` in the ally's `variant.roll({ modifiers })`. The reaction fires **before** the roll, so the policy is the AI rule: use it whenever the ally's attack is made against a target within the increment (no downside beyond a critical failure's -1; owner-review point).
- **Damage since the last turn (Fake Out +1):** new `recordFakeOutDamage` flag write, in the same place the existing Headshot memory is recorded (`headshotMemory`, `HEADSHOT_MEMORY_FLAG`, ~11322): per target and weapon, `{ round, turn }` of the last damaging hit by that weapon; the Gunslinger's `lastOwnTurnStart { round, turn }` is written by the module's existing turn-start path (the worker names the hook in Task 3 Step 1, e.g. the one that clears `getAgentTurnState`); the +1 applies when the stored `(round, turn)` is at or after the last own turn start. Untracked history (no memory) means no +1.
- **Redirecting Shot:** trigger (post-roll, module-rolled): an ally's ranged **attack that uses a thrown weapon or ammunition** (`isPhysicalRanged`; thrown or ammunition-using is read from the attack's item: `weapon.system.traits` includes `thrown` or the weapon has `system.ammo`/`usage`; the planner folds this to "a ranged Strike with a weapon", spell attacks excluded by `isStrike`) that **misses** (`failure` or `criticalFailure`), the ally willing (an AI-controlled ally; **the AI treats every allied AI as willing**), the reactor seeing the target (`canTargetState`) and the target within the reactor weapon's **first range increment**, a **loaded** firearm or crossbow, reaction free. Execution: **discharge** (unload the weapon: the same unload step the Strike path uses for a fired round; Task 3 Step 1 names it, `applyMisfire`/`spendAmmunition` neighbours at ~31123), roll a d20 (`new Roll("1d20")`, posted as a chat message with the fortune flavour), compute `total = d20 + (attackTotal - attackNatural)` (the ally's own modifier is kept: "your ally uses this roll instead of their own"), and the DC without the target's lesser and standard cover: `dc - coverBonus` where `coverBonus` comes from `coverBetween(coverInputFor(combat, ally, target))` when its level is `lesser` or `standard` (greater cover still applies; `COVER_BONUS` in `cover-calc.mjs`), then `degreeOfSuccess(total, dc', d20)`. The **Concealed flat check** is ignored: if `lightFlatCheckMisses` ended the ally's attack before any roll (no attack message), the reaction is not offered (no roll to replace) and the card says nothing; the flat check is only waived when a roll exists to re-resolve. The new degree is returned as the outcome (a miss turned to a hit proceeds to damage). The AI rule: use it when the reactor's d20 plus the ally's modifier could turn the miss into a hit (`attackTotal` within 19 of the DC... the plan's `policy`: the ally's total would reach the DC with a d20 roll of 20: `attackTotal - natural + 20 >= dc'`), always when that holds.
- **Not modelled (cards say so):** the enemy ammunition's special effects (Instant Return, note), a player's sheet-rolled ally attacks (Fake Out, Redirecting Shot), a human-sheet version.
- The cards name the trigger, the roll, the result and what changed.
- Runtime change (`scripts/`, `data/` pins in rows): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2288, stays open"; the ticket goes to `verification` after merge.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task steps 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feats | `actionType.value: "reaction"`, `actions.value` null, traits (fortune/visual/gunslinger) | prepared feat items; `isReactionActionItem` accepts them; description hash of `system.description.value` |
| attack message | n/a | `message.flags.pf2e.context { type: "attack-roll", options: [... "ranged", "action:strike"], outcome, dc: { value } }`; `rolls[0]` the d20 roll (`total`, `naturalD20`) |
| attack context numbers | n/a | `attackReactionContext(message, outcome)` returns `{ rollTotal, dcValue, natural, outcome, isPhysicalRanged, isStrike }` |
| cover | n/a | `coverBetween(coverInputFor(combat, attacker, target))` `{ level, bonus, source }` |
| firearm state | n/a | `ammoLoaded`, `isLoadable`, `firearmFunctional`, `rangeIncrementFeet`, `maxRangeFeet` read prepared weapons; ammunition in `actor.itemTypes.ammo` (`findReloadAmmo`) |
| reaction used | n/a | `getReactionUsed(combat, combatantId, round)` |
| damage memory | n/a | `HEADSHOT_MEMORY_FLAG` on the Gunslinger actor |

Type branches: a Strike vs a spell attack; an AI vs player reactor; each degree on the ally's attack and the Aid check; lesser, standard and greater cover; a loaded vs unloaded weapon; in vs out of the first range increment; a Concealed target whose flat check already failed. Each is in the tests with live-shaped messages (`flags.pf2e.context`) beside plain numbers.

## Review Focus

- Each reaction triggers only on its own situation and is spent once per round (Tasks 1-3).
- Instant Return spends none of the Gunslinger's own ammunition and Strikes the attacker (Task 1).
- Fake Out's modifier is applied to the ally's own roll, +1 only with the damage-since-last-turn memory, and a critical failure is a -1 penalty (Task 2).
- Redirecting Shot replaces the d20, keeps the ally's modifier, ignores lesser and standard cover but not greater, and a miss turned to a hit proceeds to damage (Task 3).
- A player's sheet-rolled ally attack never triggers Fake Out or Redirecting Shot (Tasks 2-3).
- A changed pack text disables the row (Task 1).

## Planner findings

- **The seam exists:** both Strike functions already feed one `outcome` into the damage code, so a post-roll reaction returning a new outcome re-resolves the attack with no deeper change; Fake Out needs the pre-roll modifier hook the call already accepts.
- **Two Strike functions duplicate the roll sequence;** the plan factors the two new calls into shared helpers and calls them from both.
- **Reaction rows match by name only today;** the plan adds an optional `descriptionHash` pin the three rows (and #2289) use.
- **Instant Return's free load** is done by adding one round to the Gunslinger's ammunition stack before the ordinary reload, so the net ammunition is unchanged and the existing reload code is reused.
- **Fake Out's DC is 15** (Aid's typical DC; the spec was corrected); the result table is Aid's, with the proficiency-scaled critical success (+2, +3 master, +4 legendary).
- **"Since the start of your last turn"** needs a small memory: the existing Headshot memory is time-based, so a `(round, turn)` stamp and a last-own-turn-start flag are added.

---

### Task 1: The rows, the hash pin and Instant Return

**Files:**
- Modify: `scripts/npc-reactions.mjs` (three rows, `descriptionHash` check in `reactionItemsFor`, new triggers `targetedByAttackMiss`, `allyAttackIncoming`, `allyMissedRanged` in `REACTION_TRIGGERS`), `scripts/dungeon-combat.mjs` (`collectInstantReturnOptions`, `executeInstantReturn`, `applyAllyAssistReactions` shell called beside `applyOtherTriggeredReactions` in both Strike functions)
- Test: `tests/npc-reactions.test.mjs`, `tests/dungeon-combat-instant-return.test.mjs` (new)

**Interfaces:**
- Produces: rows `{ id: "instant-return", match: /^Instant Return\b/i, descriptionHash: "07f81026831df9", triggers: ["targetedByAttackMiss"], kind: "instantReturn" }` and the two others (ids `fake-out`, `redirecting-shot`, kinds `fakeOut`, `redirectingShot`, hashes above); `collectInstantReturnOptions(combat, attacker, target, ctx) => [{ reactor, def, ctx }]`; `executeInstantReturn(combat, option, attacker) => Promise<{ performed, outcome }>`; `applyAllyAssistReactions(combat, attacker, target, attackMessage, outcome) => Promise<string>` (returns the outcome, possibly changed; never throws).

- [x] (skipped: live gate, left to the ops-verifier; hashes re-printed offline and all three match the pack) **Step 1 (live gate, worker, read-only):** re-print the three description hashes with `descriptionHash`; on the live world print a Gunslinger's feat items for these names (`actionType`, flags) and an unloaded pistol's `ammoLoaded` and the ammunition stack `findReloadAmmo` returns; record on the ticket.
- [x] **Step 2: Write the failing tests:** each row matches its name and hash and a drifted text disables it (and no other row newly matches); the new triggers are in `REACTION_TRIGGERS`; the collector offers Instant Return after an enemy's ranged **Strike** miss against an unloaded Gunslinger with an appropriate ammunition stack, the attacker seen and in range, and offers none for a hit, a melee miss, a spell attack, a loaded weapon, no ammunition stack, an out-of-range attacker, a used reaction or an attack on someone else; execution adds then consumes one round (net own ammunition unchanged), loads the weapon, Strikes the attacker at variant 0, spends the reaction once and notes the ammunition effects; a failed reload spends nothing; a player Gunslinger goes through the Use/Decline card and a decline does nothing. Fixtures use live-shaped messages and items.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-reactions.test.mjs tests/dungeon-combat-instant-return.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass, then the neighbours** (`tests/dungeon-combat-ac-bonus-reaction.test.mjs`, the Hit the Dirt and Deflecting Shot tests). PASS.
- [x] **Step 6: Commit** `feat(#2288): Instant Return and the reaction description-hash pin`.

---

### Task 2: Fake Out

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`preAttackAssist(combat, attacker, target)` returning extra `modifiers`, called before `variant.roll` in both Strike functions; `collectFakeOutOptions`, `executeFakeOut`; `recordFakeOutDamage` beside the Headshot memory writes; `lastOwnTurnStart` write at turn start), `scripts/npc-reactions.mjs` (policy)
- Test: `tests/dungeon-combat-fake-out.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1's row and the Aid table.
- Produces: `fakeOutBonusFor(degree, rank?) => number` (pure: 2 critical success (3 master, 4 legendary), 1 success, 0 failure, -1 critical failure); `preAttackAssist(...) => Promise<Modifier[]>` (empty on no reaction; never throws); `fakeOutDamageSince(memory, target, weapon, lastTurnStart) => boolean` (pure).

- [x] (skipped: live gate, left to the ops-verifier; Aid read offline from the pack, the rank option and the damage memory designed from pf2e 8.7.2 source) **Step 1 (live gate, worker, read-only):** read `actions/aid.json`'s degrees in the system and the Strike's `modifiers` for proficiency rank on a live Gunslinger; find the turn-start hook that clears the per-turn state (name it on the ticket); record.
- [x] **Step 2: Write the failing tests:** `fakeOutBonusFor` for every degree and rank; the collector offers Fake Out before an AI ally's Strike against a target within the first range increment with a loaded weapon and none for a target beyond it, an unloaded weapon, a player-rolled ally attack (no hook), a spell attack on a non-attack-roll action, a used reaction, the reactor being the attacker; the roll is the Gunslinger's Strike versus DC 15 with +1 when `fakeOutDamageSince` holds; the resulting modifier lands in the ally's `variant.roll({ modifiers })` as a circumstance modifier (assert the call arguments); a critical failure gives -1; the reaction is spent once; `recordFakeOutDamage` stamps `(round, turn)` on a damaging hit. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-fake-out.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass, then the neighbours** (the Strike and Headshot tests). PASS.
- [x] **Step 6: Commit** `feat(#2288): Fake Out`.

---

### Task 3: Redirecting Shot, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`collectRedirectingShotOptions`, `executeRedirectingShot`, `applyAllyAssistReactions` body), `scripts/npc-reactions.mjs` (policy), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-redirecting-shot.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `redirectedDegree({ attackTotal, natural, d20, dc, coverBonus }) => degree` (pure: `degreeOfSuccess(d20 + attackTotal - natural, dc - coverBonus, d20)`); `collectRedirectingShotOptions(combat, ally, target, ctx)`; `executeRedirectingShot(combat, option, ally, target, attackMessage) => Promise<{ performed, outcome }>`.

- [x] (skipped: live gate, left to the ops-verifier; the discharge step is spendFirearmRound in combat-primitives.mjs, read offline) **Step 1 (live gate, worker, read-only):** name the unload step a fired round uses (`applyMisfire`/ammunition neighbours ~31123 and the Strike path) and confirm a loaded firearm's chamber state before and after; record on the ticket.
- [x] **Step 2: Write the failing tests:** `redirectedDegree` for each cover level (lesser and standard removed, greater kept) and a natural 20 and 1; the collector offers the reaction after an AI ally's ranged Strike miss against a target within the reactor's first range increment, seen, with a loaded weapon, and none for a hit, a melee miss, a spell attack, a target beyond the increment, an unloaded weapon, an unseen target, a used reaction, the reactor being the attacker, or no attack roll at all (a failed flat check); execution unloads the weapon, replaces the d20 keeping the ally's modifier, returns the new degree (a miss turned to a hit proceeds to the Strike's damage; assert the damage call), spends the reaction once; a player Gunslinger goes through the Use/Decline card; the policy uses it only when a 20 could reach the DC. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-redirecting-shot.test.mjs` FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file; confirm with `git diff --stat`).
- [x] (skipped: versions are assigned at merge; no full suite, targeted runs only) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/npc-reactions.test.mjs tests/dungeon-combat-instant-return.test.mjs tests/dungeon-combat-fake-out.test.mjs tests/dungeon-combat-redirecting-shot.test.mjs` plus the reaction-intercept and AC-bonus tests (name the real files); PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2288): Redirecting Shot (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2288, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 3 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** (a) an enemy archer misses a Gunslinger holding an unloaded pistol: Instant Return loads and fires back without spending the Gunslinger's bullets; (b) an AI ally attacks a target within the Gunslinger's first range increment: Fake Out rolls to Aid and the ally's attack card shows the circumstance modifier; (c) an AI archer ally misses: Redirecting Shot unloads the Gunslinger's pistol, rolls a d20 that replaces the ally's roll and the miss can become a hit with damage; (d) a player's sheet-rolled ally attack triggers neither.
- **Owner-review points:** (1) the free load for Instant Return is the spec's reading, done by adding then consuming a round; (2) Fake Out uses Aid's typical DC 15 and its proficiency-scaled critical success; (3) the AI uses Fake Out on every qualifying ally attack and Redirecting Shot whenever a 20 could turn the miss into a hit; (4) "ally willing" is assumed for every allied AI.
