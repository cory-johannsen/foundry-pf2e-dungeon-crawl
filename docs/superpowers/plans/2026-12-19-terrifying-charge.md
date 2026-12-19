# Terrifying Charge Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI offers Terrifying Charge (skeletal giant, skeletal cyclops, lesser skeletal cyclops, bone gladiator, bloody beetle exoskeleton): Stride, a Strike with the stated circumstance bonus to damage, and, if the Strike hits, a free Demoralize attempt on the target.

**Architecture:** The move parser (`npc-move-parse.mjs`) already reads the first sentence ("Strides and makes a <limb> Strike with a +N circumstance bonus to damage") as a `plan.strike` with `plan.strikeDamageBonus`, and rejects the second. This plan (1) adds five reviewed, hash-pinned texts to `REVIEWED_RIDER_HASHES` and one reviewed rider step `demoralize-on-hit` that sets `plan.demoralizeOnHit = true`; (2) adds `scripts/demoralize-on-hit.mjs` with `applyDemoralizeOnHit` (hit check, immunity skip, the existing Demoralize check and outcome, the card line); and (3) calls it from the existing post-hit rider block of the move executor (`dungeon-combat.mjs` ~9335, beside `applyPostHitSave`) with one call-through line and a small deps function, reusing `runManeuverCheck`, `applyManeuverOutcome`, `immuneToDemoralize` and `getDemoralizeImmunityUntil` exactly as the marked-target and Fated Duel paths do.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-19-terrifying-charge-design.md`. Refs #2691, #2159, #1574, #1898.

## Global Constraints

- **Pack texts (pf2e 8.7.2, all 2 actions), quoted, with the plain-text `descriptionHash` of each (printed by the planner from the pack; the worker re-prints them in Task 1 Step 1):**
  - `1fbb20b4a01499` Skeletal Giant (Bestiary 1/Battlecry!), Elite Skeletal Giant (PFS 1-18), Eerie Skeletal Giant: "The giant Strides and makes a horns Strike with a +4 circumstance bonus to damage. If the strike hits, the giant attempts to Demoralize the target."
  - `10523afe95ab2c` Bloody Beetle Exoskeleton: "The beetle exoskeleton Strides and makes a horns Strike with a +4 circumstance bonus to damage. If the strike hits, the giant attempts to Demoralize the target."
  - `186c453d936572` Skeletal Cyclops: "The skeleton Strides and makes a claw Strike with a +4 circumstance bonus to damage circumstance bonus to damage. If the strike hits, the skeleton attempts to Demoralize the target."
  - `1264c1411a12d6` Lesser Skeletal Cyclops: "The skeleton Strides and makes a claw Strike with a +2 circumstance bonus to damage circumstance bonus to damage. If the strike hits, the skeleton attempts to Demoralize the target."
  - `07dfa77590be09` Bone Gladiator: "The skeleton Strides and makes a claw Strike with a +4 circumstance bonus to damage. If the Strike hits, it attempts to Demoralize the target."
  (the `[[/act demoralize]]` enricher renders as "Demoralize"; the two cyclops texts repeat "circumstance bonus to damage" verbatim in the pack).
- **Reviewed pinning (spec 1):** each hash is added to `REVIEWED_RIDER_HASHES` as `Object.freeze({ id: "terrifying-charge", cost: 2 })`; a text with another hash, another cost, or a changed word stays unparsed (the whole ability stays off, as today). One entry per distinct text, five hashes, one `id`.
- **Parsing (spec 2):** for `id === "terrifying-charge"` only: (a) the repeated "circumstance bonus to damage circumstance bonus to damage" of the two cyclops texts is collapsed to one before the first sentence is parsed (reviewed texts only); (b) one rider step `demoralize-on-hit` (`reviewedIds: ["terrifying-charge"]`, in `RIDERS` beside `push-on-hit` ~266) with `re: /^If the (?:S|s)trike hits, (?:the [\w'’ -]+?|it) attempts to Demoralize the target\.?$/` sets `plan.demoralizeOnHit = true`; it is a Strike rider (`STRIKE_RIDERS`, ~489) so it needs `plan.strike`. **The spec says `strideStrikes.onHit = { demoralize: true }`; the code reads this ability as a single `plan.strike` (one Strike after the Stride), so the flag lives on the plan like `grabOnHit` and `postHitSave`; the planner's reading, an owner-review point (no behavior difference).** Every other plan-builder literal that lists the post-hit fields (`npc-move-parse.mjs` ~818 and ~889; `combat-leaves.mjs` ~2790 and ~2820; `combat-leaves-2.mjs` ~2143; `combat-leaves-4.mjs` ~3238; `npc-move-save.mjs` ~200) gets `demoralizeOnHit: null`.
- **Execution (spec 3):** after the Strike, if `outcome` is `success` or `criticalSuccess`, the target is alive and has an actor: if `immuneToDemoralize(target.actor)` or `worldTime < getDemoralizeImmunityUntil(combat, combatant.id, target.id)` the result is "already immune" and nothing is rolled; otherwise `runManeuverCheck("demoralize", combatant, target, {})` inside `withDialogsSuppressed`, then `applyManeuverOutcome("demoralize", combat, combatant, target, outcome, MANEUVER_DEFS.demoralize.skill)`, which holds the real rule (Frightened 1 on a success, 2 on a critical success, the 10-minute immunity window via `setDemoralizeImmunityUntil`, a critical failure's effect). **Range and senses are read by the system action (`game.pf2e.actions.demoralize` checks the 30-foot range, hearing/sight and language); the Strike's target is adjacent so range holds, and a target that cannot perceive the creature gets the system's own refusal, which the card reports as "Demoralize could not be attempted".** It costs no action and takes **no multiple attack penalty** (Demoralize is not an attack: `computeManeuverMapModifier` is not used). A miss attempts nothing.
- **Charisma without Intimidation (spec owner point):** the existing `buildAgentProfile` (`combat-leaves.mjs` ~1627) marks Demoralize `eligible` only for creatures that have `actor.skills.intimidation`; the free attempt here does not go through that profile, it calls the system action directly (as the marked-target path does), so a creature with no Intimidation skill rolls the system's own fallback for the skill. **Task 1 Step 1 (live gate) records what `game.pf2e.actions.demoralize` rolls for a skeletal giant (a Charisma-based untrained Intimidation modifier, or no result):** if it returns no outcome the card says "Demoralize could not be rolled" and the Strike result stands (never throws); the owner-review point records what was found.
- **Display (spec 5):** the move card gets one rider line: `Demoralize: <outcome> (<applyManeuverOutcome text>)`, `Demoralize: already immune` or `no Demoralize: the Strike missed`, built by `demoralizeLine(...)`; the existing `+N damage on the Strike` rider text is unchanged.
- **Offering (spec 4):** no planner change beyond the parse: the ability is offered as any reviewed Stride-and-Strike `plan.strike` move is today.
- **Left out (spec 6):** other Stride-and-Strike texts whose second sentence is not Demoralize; any creature whose text differs from the five (a ticket if wanted).
- **Call-through seam only in `dungeon-combat.mjs`** (#2388): one line in the post-hit block and one small `demoralizeOnHitDeps()` function (the `fatedDuelDeps` pattern). Runtime change (`scripts/`): world reload, no restart. Agents do not bump `module.json` (#2386). Refs #2691, stays open; the ticket goes to `verification` after the last task merges.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| NPC ability item | `type: "action"`, `system.actions.value` 2, `system.description.value` HTML | the same item on a live skeletal giant; Step 1 prints `descriptionHash(renderPlain(html))` (the #1888 plain-text hash `parseNpcMove` already uses at ~842) and the cost |
| Strike result | n/a | `outcome` string from `rollAndApplyStrikeAtVariant` (`success`/`criticalSuccess`/`failure`/`criticalFailure`/null) |
| Demoralize immunity | n/a | `combat.getFlag(MODULE_ID, "demoralizeImmunity")[attackerId][targetId]` a world-time number (seconds); `getDemoralizeImmunityUntil` returns 0 when absent |
| target immunities | `system.attributes.immunities` | `target.actor.attributes.immunities` Array of `{ type }` (`immuneToDemoralize` reads it); fixtures use both an array of objects and an empty list |
| Demoralize maneuver check | n/a | `game.pf2e.actions.demoralize({ actors, target, callback })` calls back with `{ outcome }`; `runManeuverCheck` wraps it with a timeout and returns `null` for no result |

Type branches: each of the five hashes; a changed word; critical hit versus hit versus miss versus no outcome; immune by trait, by window, and not immune; check returns no result; target defeated.

## Review Focus

- A hit or critical hit attempts Demoralize; a miss and a null outcome do not (Task 2).
- A target already immune (trait or open 10-minute window) is skipped with "already immune" and nothing is rolled (Task 2).
- A changed text, another cost or an unlisted creature stays unparsed; the plain first sentence of another creature is untouched (Task 1).
- The +4 (or +2 for the lesser cyclops) damage bonus still applies on the Strike (Task 3).
- A failing Demoralize check never loses the Strike's own result or stops the turn (Task 2).

## Wiring-red and mutation requirement

- **Wiring red:** Task 3's wiring test parses the real Bone Gladiator and lesser skeletal cyclops items from the fixture, runs the real move-executor post-hit seam with a stubbed Strike outcome and a stubbed Demoralize check, and expects the Demoralize call and the card line; it must **fail** while the parse step, the plan field or the call-through line is absent.
- **Mutations (each must turn the named test red, run once by hand and noted on the ticket):** attempting Demoralize on a miss (Task 2); ignoring the immunity window (Task 2); dropping one of the five hashes (Task 1); accepting any hash with the id (Task 1: the changed-word test); parsing the rider without the reviewed id (Task 1).

---

### Task 1: Parse the five reviewed texts

**Files:**
- Modify: `scripts/npc-move-parse.mjs` (`REVIEWED_RIDER_HASHES` ~54; the reviewed opening normalisation near `parseMoveStrikesOpening`/the sentence split ~870-885; `RIDERS` new `demoralize-on-hit` step; `STRIKE_RIDERS` ~489; every plan literal `demoralizeOnHit: null`; the rider description in `describeMovePlan` ~1088 gets `attempts to Demoralize the target on a hit`), and the other plan literals named in Global Constraints
- Test: `tests/npc-move-terrifying-charge.test.mjs` (new), fixture `tests/fixtures/npc-terrifying-charge-8.7.2.json` (the five items copied from the pack with the live-shape fields noted above); neighbours `tests/npc-move-parse.test.mjs`, `tests/npc-move-multi-strike.test.mjs` (the #1898 reviewed texts) unchanged

**Interfaces:**
- Produces: `parseNpcMove(item)` for a reviewed text returns a plan with `strike` set, `strikeDamageBonus: { amount: 4 | 2, type: "circumstance" }` and `demoralizeOnHit: true`; every other plan has `demoralizeOnHit: null`.

- [ ] **Step 1 (live gate, worker, read-only):** on a live skeletal giant and a live Bone Gladiator print each item's `descriptionHash(renderPlain(html))` (expect the five hashes in Global Constraints; if any differs, stop and tell the dispatcher), its cost, and what the **first sentence alone** parses to today (confirm `plan.strike` and the +4/+2 bonus, in particular for the two cyclops texts with the repeated phrase; if the repeated phrase breaks the parse the normalisation step fixes it); and run `game.pf2e.actions.demoralize` once against a throwaway token **only if the owner confirms the live write in this world**; otherwise read the system source for what an NPC without a trained Intimidation rolls and note the gap. Paste on #2691.
- [ ] **Step 2: Write the failing tests** (compendium-shaped item and the live-shaped item with `system.actions.value` and `description.value` as live): each of the five texts parses to the plan above (limb `horns`/`claw`, bonus 4/2); a text with one changed word, a text with the right hash but cost 1, and a text of an unlisted creature that has the same two sentences parse to `null` (unparsed) or to the existing plan without `demoralizeOnHit`; the plain first sentence of an unrelated creature has `demoralizeOnHit: null`; `describeMovePlan` mentions the Demoralize rider; the existing reviewed texts of #1898 still parse. FAIL.
- [ ] **Step 3: Implement** the five table entries, the reviewed-only collapse of the repeated phrase, the rider step and the plan literals.
- [ ] **Step 4: Run:** `npx vitest run tests/npc-move-terrifying-charge.test.mjs tests/npc-move-parse.test.mjs tests/npc-move-multi-strike.test.mjs` plus the plan-literal neighbours (`grep -ln "postHitSave: null" tests` and run those). PASS.
- [ ] **Step 5: Commit** (`#2691: parse the five reviewed Terrifying Charge texts`).

### Task 2: The on-hit Demoralize

**Files:**
- Create: `scripts/demoralize-on-hit.mjs` (`applyDemoralizeOnHit`, `demoralizeLine`)
- Test: `tests/demoralize-on-hit.test.mjs`

**Interfaces:**
- Consumes: `plan.demoralizeOnHit` (Task 1).
- Produces: `applyDemoralizeOnHit(combat, combatant, target, outcome, plan, deps) -> Promise<{ attempted: boolean, note: string }>` with `deps = { immune(combat, combatant, target) -> boolean, check(combat, combatant, target) -> Promise<string | null>, apply(combat, combatant, target, outcome) -> Promise<string> }`; returns `{ attempted: false, note: "" }` when the plan has no rider; `{ attempted: false, note: "no Demoralize: the Strike missed" }` on a miss or null outcome; `{ attempted: false, note: "Demoralize: already immune" }` when `deps.immune` is true; `{ attempted: false, note: "Demoralize could not be rolled" }` when the check returns null; otherwise `{ attempted: true, note: "Demoralize: <outcome> (<apply text>)" }`. Never throws (a throwing dep gives `note: "Demoralize failed"` and a console error).

- [ ] **Step 1: Write the failing tests:** hit and critical hit call `check` once and `apply` once with its outcome; miss, critical failure, `null` outcome and a defeated or actor-less target call neither; `immune` true skips both and says so; `check` returning null skips `apply`; a throwing `check` or `apply` is caught, logged, and returns the failure note; with no `demoralizeOnHit` nothing is called; `demoralizeLine` is the note. FAIL.
- [ ] **Step 2: Implement** (pure, no Foundry globals).
- [ ] **Step 3: Run:** `npx vitest run tests/demoralize-on-hit.test.mjs`. PASS.
- [ ] **Step 4: Commit** (`#2691: on-hit Demoralize`).

### Task 3: Wire it into the move executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (**call-through only, #2388:** in the post-hit block (~9335) after the `postHitSave` branch: `const dem = await applyDemoralizeOnHit(combat, combatant, target, outcome, plan, demoralizeOnHitDeps()); if (dem.note) riders.push(dem.note);` and a small `function demoralizeOnHitDeps()` beside `fatedDuelDeps` returning `{ immune: (c, u, t) => immuneToDemoralize(t.actor) || (game.time?.worldTime ?? 0) < getDemoralizeImmunityUntil(c, u.id, t.id), check: (c, u, t) => withDialogsSuppressed(() => runManeuverCheck("demoralize", u, t, {})), apply: (c, u, t, outcome) => applyManeuverOutcome("demoralize", c, u, t, outcome, MANEUVER_DEFS.demoralize?.skill) }`; the import), `docs/architecture.md` (via `update-architecture-docs`)
- Test: `tests/demoralize-on-hit-wiring.test.mjs`; neighbours `tests/dungeon-combat-npc-move*.test.mjs` unchanged (`ls tests | grep npc-move`)

**Interfaces:**
- Consumes: Task 2's `applyDemoralizeOnHit`; the existing executor's `plan`, `outcome`, `riders`.

- [ ] **Step 1: Write the failing wiring test** (see Wiring-red): fixture items of Bone Gladiator and Lesser Skeletal Cyclops through `parseNpcMove`, the real move-executor seam with stubbed `rollAndApplyStrikeAtVariant` outcomes: a hit calls the stubbed Demoralize check once and the card riders contain the line; a miss does not and says so; an immune target says "already immune"; the `+4`/`+2` bonus helper still runs (`applyStrikeDamageBonus` called with the plan's amount). FAIL.
- [ ] **Step 2: Add the call-through and the deps function.**
- [ ] **Step 3: Run:** `npx vitest run tests/demoralize-on-hit-wiring.test.mjs tests/demoralize-on-hit.test.mjs tests/npc-move-terrifying-charge.test.mjs` and the neighbours (`tests/npc-move-*.test.mjs`, `tests/dungeon-combat-reexports.test.mjs`, `tests/combat-module-cycles.test.mjs`). PASS.
- [ ] **Step 4: Mutations** (list above), run once by hand and noted on the ticket.
- [ ] **Step 5: Architecture:** `update-architecture-docs` (one new `scripts/` file, one new import); `docs/architecture.md` changes in this PR.
- [ ] **Step 6 (live, verification):** a skeletal giant against a PC at 40 feet: it Strides, Strikes with the +4 bonus, and on a hit the PC gets a Demoralize check (one chat roll, no action spent, no multiple attack penalty on the card), Frightened 1 or 2 by the degree; striking the same PC again the next round says "already immune"; a miss says "no Demoralize". Note results on the ticket.
- [ ] **Step 7: Commit** (`#2691: Terrifying Charge wired`).

---

## Gate

- **Architecture impact:** one new `scripts/` file and an import in `dungeon-combat.mjs`; Task 3 Step 5 refreshes `docs/architecture.md` (the spec said none expected).
- **Deployment impact:** `scripts/` only: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** Task 3 Step 6.
- **Owner-review points:** (1) the five reviewed hashes (Task 1) are the owner's to approve under the umbrella rule; the dispatcher has the owner see them before a worker merges Task 1; (2) the rider flag lives on `plan.demoralizeOnHit`, not `strideStrikes.onHit`, because the code reads this ability as one `plan.strike` (no behavior difference from the spec); (3) a creature with no Intimidation: Step 1 records what the system action rolls; if it gives no result the Demoralize is reported as "could not be rolled" and never invented (Charisma modifier by hand is not added); (4) the Demoralize takes no action and no multiple attack penalty (the spec and the rule: it is not an attack; "attempts to Demoralize" from an ability is the action's check without its action cost).
- **Ordering:** Task 1, then 2, then 3. `dungeon-combat.mjs` seam and `npc-move-parse.mjs` overlap other open move-ability plans (#2397-style riders): run one at a time. Independent of #2159's other follow-ups.
