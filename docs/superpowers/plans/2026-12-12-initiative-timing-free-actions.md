# Initiative-Timing Free Actions Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** At combat start, every NPC harrowkin uses Read the Cards (the module rolls 1d6 publicly and applies the rolled suit's value for 1 minute, doubled when the rolled suit is the harrowkin's own), and a Stone-Breasted Owl or Aspect of Ruun that rolls Perception initiative uses Warning Hoot (+1 circumstance to each ally's initiative, never stacking over a larger circumstance bonus).

**Architecture:** A new reviewed table `data/npc-initiative-actions.json` and leaf module `scripts/npc-initiative-actions.mjs` (loader, matcher, suit table, hoot rule). Two new calls in the initiative flow of `dungeon-combat.mjs`: `applyPreInitiativeActions` before the initiative rolls (Read the Cards) and a Warning Hoot step inside `applyInitiativeReactions` (`scripts/npc-ambush.mjs`) after the totals are set. These bypass `resolveReactions`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-initiative-timing-free-actions-design.md`; builds on #1026 (`applyInitiativeReactions`, All This Has Happened Before), #987 (roll-twice modifier, `save-outcome-effects.mjs`), `createTimedEffectFromRules`.

## Global Constraints

- Entries (pf2e 8.7.2, pinned by `descriptionHash`; a changed text drops its entry): Read the Cards `1ccdfad53fece3` (free action, trigger "about to roll initiative"; the 17 harrowkin creatures); Warning Hoot `1a0d7e44aaea45` (free action; Stone-Breasted Owl and Aspect of Ruun).
- Read the Cards suit table (1d6): 1 Hammers +2 status to damage rolls (selector `damage`); 2 Keys +1 status to AC (`ac`); 3 Shields fast healing 5 (`FastHealing`); 4 Books +1 status to skill checks (`skill-check`); 5 Stars +1 status to saving throws (`saving-throw`); 6 Crown: reroll one check within the next minute and take the higher (a fortune effect; #987's `RollTwice` keep higher, once, 60 s). Duration 1 minute. When the rolled suit equals the harrowkin's own suit the value doubles: +4, +2, fast healing 10, +2, +2; Crown has no number and stays at one reroll (owner-review).
- A harrowkin whose own suit cannot be read from its roll options (`harrow-suit:<suit>`) is not offered. The d6 is rolled publicly (a chat roll).
- Warning Hoot: triggers when the owl rolls Perception (what the module rolls for NPCs) for initiative, not Stealth (a Warning Howl stealth roller never triggers it); each ally (not the owl) gets +1 circumstance to its initiative added after the roll, as All This Has Happened Before does; circumstance bonuses do not stack, so an ally already in the `anchoriteBonus` combat flag (+4) gets nothing; announced publicly; applied once per combat (a combat flag).
- Never throws; an error in one entry does not stop the others.
- Runtime change (`scripts/`, `data/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL; this plan PR is docs-only. "Refs #2051, stays open".

## Live shape of the fields read

Read from the pack and the module source; Task 1 Step 1 is the worker's live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| harrowkin's own suit | the `(Harrowkin) Harrowkin Suit` glossary ability carries a `ChoiceSet`; the pack effect's rules test `harrow-suit:<suit>` | the actor's roll options contain `harrow-suit:hammers` etc.: `actor.getRollOptions()` returns an **Array** of strings; the ChoiceSet selection is `item.flags.pf2e.rulesSelections.<flag>` on that ability |
| the pack effect | `effect-read-the-cards` (`8tCNgEE9OsQE9Xnh`): `badge { type: "formula", value: "1d6", evaluate: true }`, rules predicated on `harrow-suit:<own suit>` and `self:effect:read-the-cards:<badge value>` | the effect's badge value is the evaluated d6; the FlatModifier rules key off the **own** suit, not the rolled one |
| initiative | n/a | `combatant.initiative` a number set by `combat.rollInitiative` / `combat.setInitiative(id, value)`; the statistic is `combatant.flags.pf2e.initiativeStatistic` (`"perception"` or `"stealth"`), the module's `statistic` argument to `setMultipleInitiatives` |
| combat flag | n/a | `combat.getFlag("pf2e-dungeon-crawl", "anchoriteBonus")` an Array of combatant ids (`ANCHORITE_FLAG`) |
| allies | n/a | `combatantAllies(combat, combatant)` returns an Array of combatants |
| effect creation | n/a | `createTimedEffectFromRules(combatant, item, target, rules, durationSeconds, { name, flags, slug })` creates an `effect` item; `durationSeconds: 60` becomes 1 minute |

Type branches: a suit option present, absent or two present; the owl's initiative statistic perception or stealth; an ally in the anchorite flag or not; a harrowkin that has the item or not. Each is in the tests, with an Array of roll options (live) and the compendium rule shape.

## Review Focus

- The rolled suit's value, not the harrowkin's own suit, is what applies (Task 2).
- Doubling only when rolled suit equals own suit; Crown never doubles (Task 2).
- A harrowkin with an unreadable suit gets nothing and no roll (Task 2).
- Warning Hoot: the owl itself and the opponents get nothing; an owl on Stealth triggers nothing; an anchorite's +4 is not stacked; a second pass in the same combat adds nothing (Task 3).
- The final initiative order matches a +1 bonus on the roll, and ties are re-sorted (Task 3).
- An exception in one entry does not stop the other or the rest of combat start (Tasks 2, 3).

## Planner findings

- **The pack effect keys off the harrowkin's own suit.** Its FlatModifier predicates are `harrow-suit:<suit>` (the harrowkin's own suit option) and only the doubling reads the evaluated 1d6 badge (`self:effect:read-the-cards:N`), so it applies the own suit's bonus whatever is rolled, and has no Crown rule. The spec's choice (the module rolls and builds its own effect) stands; Task 1 Step 1 re-checks this live as a gate and the plan is revisited only if the pack effect applies the rolled suit.
- **Read the Cards is "about to roll initiative".** `applyInitiativeReactions` runs after every plain roll (dungeon-combat.mjs ~786, and in the sneaker path), so Read the Cards gets its own earlier call, `applyPreInitiativeActions`, before the first `combat.rollInitiative`. Only Books (+1 status to skill checks, which includes a Stealth initiative) is affected by the order.
- **A second table, not #1903's.** #1903's plan adds `data/npc-initiative-spells.json` and a `rolledInitiative` trigger in the same function; this plan uses its own `npc-initiative-actions` files so the two do not share a schema. Both edit `applyInitiativeReactions`: serialize them.
- **Crown** is #987's `RollTwice` (`mode: "better"`, `scope: "nextOne"`, `windowSeconds: 60`, selector for any check); the rule element's selector list must cover "a check": Task 2 uses the domain list `save-outcome-effects.mjs` already maps (`SELECTOR_LABELS`) and records which selector it picked.
- **Hoot is applied after the owl's roll, not by an effect.** Warning Hoot's own pack effect (a +1 circumstance FlatModifier to `initiative`) would only affect future initiative rolls; the bonus here is added to the already-rolled totals, as the anchorite's +4 is.

---

### Task 1: The table, the suit reader and the live gate

**Files:**
- Create: `scripts/npc-initiative-actions.mjs`, `data/npc-initiative-actions.json`, `data/schema/npc-initiative-actions.schema.json`
- Test: `tests/npc-initiative-actions-table.test.mjs` (new)

**Interfaces:**
- Produces: `validateInitiativeActionsTable(raw) => { entries, problems }` (entry `{ key, ability: "readTheCards" | "warningHoot", name, descriptionHash, reviewer, fixture: { name, descriptionHash } }`; duplicates and bad fields dropped); `loadInitiativeActionsTable()`, `getInitiativeActionsTable()`, `setInitiativeActionsTable(entries)`; `initiativeActionFor(item, table)` (name and hash); `SUITS` (the frozen six-suit table above: `{ roll, suit, kind, value, doubled }`); `readHarrowSuit(rollOptions) => "hammers" | ... | null` (exactly one `harrow-suit:<suit>` option from the six, else null); the shipped table holds the two entries.

- [x] **Step 1 (live gate, worker):** (not run live; read from the pack and pf2e source, see the PR notes.) read-only, on a live harrowkin: print `actor.getRollOptions().filter((o) => o.startsWith("harrow-suit"))` and the `Read the Cards` item's rules; read the pack effect `8tCNgEE9OsQE9Xnh` (rules above). Record on the ticket whether the effect applies the rolled suit; the plan assumes it does not. Creating the effect on a live actor to test it is a Foundry write: do it only with the owner's explicit confirmation.
- [x] **Step 2: Write the failing tests.** Both real texts (a fixture slice of the pack items) match their entries; a changed text matches none; `SUITS` has six rows with the doubled values (4, 2, 10, 2, 2, Crown unchanged); `readHarrowSuit` reads the live Array form, returns null for none or for two suits, ignores `harrow-doll:harrow-suit:*`; the schema file parses.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/npc-initiative-actions-table.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2051): initiative-action table and suit reader`.

---

### Task 2: Read the Cards

**Files:**
- Modify: `scripts/npc-initiative-actions.mjs` (`suitEffectRules`, `useReadTheCards`), `scripts/dungeon-combat.mjs` (`applyPreInitiativeActions` call before the rolls at ~786 and in the sneaker path, `initiativeActionDeps`), `scripts/npc-ambush.mjs` (export `applyPreInitiativeActions`)
- Test: `tests/npc-read-the-cards.test.mjs` (new)

**Interfaces:**
- Consumes: Task 1.
- Produces: `suitEffectRules(suitRow, doubled) => rules[]` (Hammers `FlatModifier` `damage` status 2/4; Keys `ac` 1/2; Shields `FastHealing` 5/10; Books `skill-check` 1/2; Stars `saving-throw` 1/2; Crown `RollTwice` keep higher, `removeAfterRoll: true`); `useReadTheCards(combatant, item, deps) => Promise<{ performed, suit, roll, doubled }>`: reads the own suit (`readHarrowSuit(actor.getRollOptions())`, null: `{ performed: false }` before any roll), rolls 1d6 through `deps.rollD6()` (a public chat roll), creates the effect with `deps.createEffect(combatant, item, rules, 60, { name: "Read the Cards (<Suit>)", slug: "read-the-cards" })`, posts one chat line naming the roll and suit; `applyPreInitiativeActions(combat, combatants, deps) => Promise<{ used: string[] }>`: for each non-party combatant with a matching item, in a try per creature; an existing active Read the Cards effect on the creature (from the same combat start) is not duplicated.

- [x] **Step 1: Write the failing tests.** Each of the six rolls (1 to 6) creates exactly the stated rules for a harrowkin of another suit and the doubled values when the own suit equals the rolled suit; Crown creates one `RollTwice` keep-higher once-only effect and is not doubled when own suit is crowns; an unreadable or doubled own suit rolls nothing and creates nothing; the effect lasts 60 s; one creature's failing creation does not stop the next; a party-controlled harrowkin is skipped; a creature without the item is skipped; the rolled value in the chat line equals the rule used (rolled suit, not own suit). Fixtures: live-shaped actor (Array roll options) and the compendium item.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement,** wiring the pre-roll call so it runs once before `combat.rollInitiative` in both paths.
- [x] **Step 4: Run to verify they pass,** plus the existing initiative tests (`ls tests | grep -i "initiative\|ambush"`, name them). PASS.
- [x] **Step 5: Commit** `feat(#2051): Read the Cards`.

---

### Task 3: Warning Hoot

**Files:**
- Modify: `scripts/npc-initiative-actions.mjs` (`planHoot`), `scripts/npc-ambush.mjs` (`applyInitiativeReactions`: a hoot step after the anchorite step), `scripts/dungeon-combat.mjs` (deps: allies, the statistic, chat)
- Test: `tests/npc-warning-hoot.test.mjs` (new)

**Interfaces:**
- Produces: `planHoot({ owl, allies, anchoriteIds, statistic }) => { bonuses: [{ id, bonus: 1 }], skipped: [{ id, reason }] }` (none unless `statistic === "perception"`; never the owl; an ally in `anchoriteIds` is skipped with reason `larger-circumstance`; an ally already hooted is skipped); the step in `applyInitiativeReactions` reads each owl's statistic (a Warning Howl stealth roller is `stealth`: no hoot), computes the plan, sets each ally's initiative to `current + 1` via `combat.setInitiative`, records the hooted ids on the combat flag `hootBonus` (so a second pass adds nothing), and posts one public line; each owl in its own try.

- [x] **Step 1: Write the failing tests.** Three allies and the owl: allies +1, the owl unchanged; a Stealth-rolling owl: nothing; an anchorite ally: unchanged; two owls: each ally gets +1 only once (circumstance does not stack); a second call in the same combat adds nothing; the opponents are untouched; ties re-sort (`setInitiative` called with the new value); a throwing `setInitiative` for one ally does not stop the next. Live-shape cases: flag values as Arrays, the statistic as read from `combatant.flags.pf2e.initiativeStatistic`.
- [x] **Step 2: Run to verify they fail.** FAIL.
- [x] **Step 3: Implement.**
- [x] **Step 4: Run to verify they pass,** plus the anchorite and #1026 tests (`ls tests | grep -i "ambush\|anchorite\|warning-howl"`). PASS.
- [x] **Step 5: Commit** `feat(#2051): Warning Hoot`.

---

### Task 4: The audit, architecture docs and the version bump

**Files:**
- Modify: the audit fixtures listing the rows (`grep -ln "Read the Cards" tests/fixtures/*.json`) and their count constants; `docs/architecture.md`; `module.json` (`version`, `download`)
- Test: the audit tests those fixtures belong to, `tests/module-manifests.test.mjs`

- [x] **Step 1: Regenerate the audit fixtures** with the commands named in their tests' headers; confirm the diff moves exactly the Read the Cards (17 creatures) and Warning Hoot (2) rows to offered and changes nothing else; update the count constants.
- [x] **Step 2: Run `update-architecture-docs`** (new file `npc-initiative-actions.mjs`, a new import in `npc-ambush.mjs`/`dungeon-combat.mjs`) and commit the refreshed `docs/architecture.md`.
- [x] **Step 3: Bump the version.** (SKIPPED by the dispatcher's instruction: module.json and its download URL untouched; the dispatcher decides who bumps.) `git fetch`; the next patch above `origin/main`'s `module.json` and any released tag, never reused; edit the `download` URL; `npx vitest run tests/module-manifests.test.mjs` PASS.
- [x] **Step 4: Run the neighbours.** `npx vitest run tests/npc-initiative-actions-table.test.mjs tests/npc-read-the-cards.test.mjs tests/npc-warning-hoot.test.mjs tests/module-manifests.test.mjs` plus the initiative and audit tests; one full suite on the branch before the PR (skipped locally; CI runs it).
- [x] **Step 5: Commit** `feat(#2051): initiative free actions audit and version (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2051, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** one new file imported from the initiative flow: Task 4 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the spec's check: a live harrowkin and a Stone-Breasted Owl entering combat, the suit roll and effect, then the owl's allies' initiative.
- **Owner review points:** (1) Crown stays at one reroll when it matches the own suit (the text has no number to double); (2) the module's own effect replaces the pack effect because the pack effect keys off the harrowkin's own suit (confirmed from its rules, re-checked live in Task 1); (3) Warning Hoot's non-stacking rule only knows the anchorite's +4 (the one circumstance initiative bonus the module records); (4) Read the Cards runs before the initiative roll, Warning Hoot after it.
