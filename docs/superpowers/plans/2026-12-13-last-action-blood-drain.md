# Last-Action Blood Drains Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Void Zombie family's Blood Drain / Feed on Blood and the Giant Bloodseeker's Blood Drain are offered as the follow-up to their own successful Strike (the feeding tendril or proboscis) against that Strike's target, and resolve as the text says.

**Architecture:** The four texts join #2023's grab-save table as `bloodDrain` entries (the ability #2367 adds) with a new requirement `lastStrike` read from the turn state's `lastAction` (#978), the way #1684's `lastFangsStrike` already does for Drink Blood. A small pure helper `scripts/blood-target.mjs` answers "has blood". The until-healed Drained, the temp HP and the damage path are #2367's.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-last-action-blood-drain-design.md` (#2368). **Depends on #2367 merged** (`docs/superpowers/plans/2026-12-13-blood-drain-until-healed.md`: `scripts/until-healed.mjs`, the `bloodDrain` ability, `tempHp`, `untilHealed`, the `heldGrabbed` requirement); #978's `lastAction` is merged.

## Global Constraints

- Entries (pf2e 8.7.2, one per distinct text, pinned by `descriptionHash`; the matcher also checks the item's own `@Damage` against the entry, as #2023 does). All: 1 action, no save, no frequency. Hashes were computed with `descriptionHash` from the real items.

| Name | Carried by | `descriptionHash` | Limb | Damage | Effect on the target | Effect on the user |
|---|---|---|---|---|---|---|
| Blood Drain | Void Zombie Adventurer, Void Zombie Explorer (one text) | `1ed493e2c1ce14` | feeding tendril | `2d4` bleed | Drained 1 until healed, only if it took damage | none |
| Blood Drain | Busoborn Void Zombie | `0a5b5654c12098` | feeding tendril | `2d4` bleed | as above | none |
| Feed on Blood | Void Zombie | `0a2e57272b2f16` | feeding tendril | none | Drained 1 until healed, always | regains 4 HP (`@Damage[4[healing]]`) |
| Blood Drain | Giant Bloodseeker | `083bce9dc1bce0` | proboscis | `2d4` untyped | the plain Drained 1 (no end), always | temp HP equal to the damage dealt |

- The requirement: `getAgentTurnState(combat, combatant.id).lastAction` satisfies `lastActionSatisfies(last, [{ type: "lastStrikeHit" }, { type: "lastStrikeLimb", value: entry.lastStrike.limb }])` (`scripts/npc-strike-shapes.mjs` ~228) and the only candidate target is `last.strike.targetId` (a live opponent in the user's reach). Any other previous action, a miss, a Strike with another limb, or a defeated or absent target: not offered. The Blood Drain does not itself count as a Strike, so it cannot chain.
- "A target with blood" (Bloodseeker only; the Void Zombie texts do not mention blood): `hasBlood(actor)` is false when `actor.traits` has `construct`, `ooze`, `elemental`, `undead` or `incorporeal`, or `actor.flags["pf2e-dungeon-crawl"].bloodless` is true; otherwise true. The trait list and the flag are the specifier's calls (not system text); the card says so on a refusal.
- Resolution through #2367's executor: the damage through the damage pipeline (`dealt` is the HP actually lost); Drained until healed through `applyUntilHealed` (a second hit from the same source adds nothing); temp HP through `writeLargerTempHp`; Feed on Blood's 4 HP through the heal path (`deps.heal`); the Bloodseeker's plain Drained 1 through `applyCondition` (raises to 1, never lowers a higher Drained).
- Runtime change (`scripts/`, `data/`): world reload, no restart. Agents do not bump `module.json` (#2386). This plan PR is docs-only. "Refs #2368, stays open"; after merge the ticket goes to `verification`.

## Live shape of the fields read

| Field | Compendium / on-disk shape | Live shape (how checked) |
|---|---|---|
| previous action | n/a (never on disk) | `getAgentTurnState(combat, id).lastAction = { type: "strike"\|"multiStrike"\|"npcStrike"\|..., index, strike: { limb, targetId, hit, degree, dealtDamage, damageTypes, anyHit, allHit } }` (`recordLastAction`, `scripts/agent-candidates.mjs` ~116); `limb` is the Strike action's `slug` and `lastStrikeLimb` compares with `normLimb` (hyphens to spaces, trailing `s` dropped, `npc-strike-shapes.mjs` ~219); Task 2 Step 1 prints it after a real Strike |
| strike slug | melee item `system.slug` is `null` for the feeding tendril; `proboscis` for the bloodseeker | the prepared Strike action's `slug` is the item slug or the sluggified name (`feeding-tendril`); `lastStrikeLimb` therefore takes `feeding tendril` and `proboscis`; confirmed by the live read |
| creature traits | `system.traits.value` Array | `actor.traits` a `Set` (`pf2e.mjs` ~33410) |
| bloodless flag | n/a | `actor.flags["pf2e-dungeon-crawl"].bloodless`, set by the GM; read as a boolean |
| damage dealt | roll total | `dealt` = HP total before minus after (`grabSaveDeps.applyDamage`, `dungeon-combat.mjs` ~13190), already the live value |
| table entry | `data/npc-grab-save-abilities.json` | validated by `validateGrabSaveTable`; this plan adds `requires: "lastStrike"`, `lastStrike: { limb }`, `bloodTarget`, optional `damage`, `selfHeal`, `condition`, and `untilHealed.when` |

Type branches: Strike hit vs miss; right limb vs another limb; target the Strike's own vs another; target with vs without blood (each trait, the flag); damage dealt vs none; each Drained mode (until healed vs plain, "when damaged" vs "always").

## Review Focus

- A miss, a Strike with the other limb, or any non-Strike previous action never offers the ability (Task 1).
- It targets only the creature the Strike hit, not any adjacent one (Task 1).
- A bloodless target (each of the five traits and the flag) is not offered the Bloodseeker's drain, and the Void Zombie texts ignore blood (Task 1).
- The Bloodseeker's plain Drained does not end on healing and never lowers a higher Drained; the Void Zombie's does end and uses #2367's effect (Task 2).
- Feed on Blood deals no damage, heals the zombie 4 HP and drains regardless (Task 2).
- A resisted or immune target takes 0: the Void Zombie Blood Drain then does not drain; the Bloodseeker's does (the text says "becomes Drained 1" outright) and gains no temp HP (Task 2).

## Planner findings

- **Four entries, not five.** The Adventurer and Explorer have one identical text (`1ed493e2c1ce14`); the validator forbids two entries with the same name and hash, so they share one entry. The Busoborn text differs only by a missing full stop, so it is its own hash.
- **Reuse #2023/#2367's table, not #1684's.** The drain table's executor is shaped around a percent heal and an Athletics check; these texts are damage plus a rider, which is #2367's `bloodDrain` executor. `lastStrike` is the same rule `lastFangsStrike` uses (`combat-leaves-3.mjs` ~2061), now declared per entry with a limb.
- **Spec drift, "a creature that takes no damage is not drained":** true for the Void Zombie Blood Drain ("a creature that takes this damage"), but the Bloodseeker's text is "The target becomes Drained 1" and Feed on Blood's is unconditional. The plan follows each text (`when: "damaged"` or `"always"`); the specifier should confirm.
- **Siblings found, not in the spec:** the real pack has other "previous action was a successful X Strike" drains that no entry covers: Giant Flea's Suck Blood (proboscis), Giant Tsetse Fly's Blood Draw, Natbakh's Drain Dreams, Gau Cho Rong's Devour, Nyctessa's Taste Blood. The first two have the same shape as the Bloodseeker and could join once specced; the plan leaves them out.
- The audit fixture for these abilities is `tests/fixtures/npc-self-ability-audit.json` (rows at "Blood Drain" and "Feed on Blood", ranked and owned by #1684, counted in `tests/npc-self-parse-coverage.test.mjs` ~461-474), not an `npc-save-ability-audit.json`; #2367's plan names that file by `grep`, so its worker finds the same rows. This plan's worker updates the Feed on Blood and the Void Zombie/Bloodseeker Blood Drain rows and the counts.

---

### Task 1: The table, the matcher and the offer

**Files:**
- Create: `scripts/blood-target.mjs` (`hasBlood(actor) -> boolean`, `BLOODLESS_TRAITS`)
- Modify: `scripts/npc-grab-save.mjs` (`REQUIRES` + `"lastStrike"`, `entryProblems`, `grabSaveEntryFor`, `grabSaveTargets`, `describeGrabSaveOffer`), `scripts/combat-leaves-3.mjs` (`grabSaveCandidates` ~2085 passes `lastStrike` and `hasBlood` deps), `data/npc-grab-save-abilities.json` (the four entries)
- Test: `tests/blood-target.test.mjs` (new), `tests/npc-last-strike-blood-drain-table.test.mjs` (new), `tests/npc-grab-save-offer.test.mjs` (extend)

**Interfaces:**
- Consumes: #2367's entry shape (`ability: "bloodDrain"`, `tempHp`, `untilHealed: { conditionSlug, value }`).
- Produces: `hasBlood(actor)`; entry fields `requires: "lastStrike"`, `lastStrike: { limb: string }`, `bloodTarget?: true`, `damage?` (optional only for `bloodDrain`), `selfHeal?: { amount: number }`, `condition?: { slug: "drained", value: number }` (the plain Drained, applied always), `untilHealed.when?: "damaged" | "always"` (default `"damaged"`); `grabSaveTargets` takes `deps.lastStrike(combatant) -> { targetId, hit, limb } | null` and `deps.hasBlood(actor)`.

- [ ] **Step 1 (live gate, worker, read-only):** on a Void Zombie in a scene, make it Strike with its feeding tendril and print `getAgentTurnState(combat, id).lastAction` (limb string, targetId, hit); on a Giant Bloodseeker likewise with the proboscis. Confirm the four `descriptionHash` values against the world's real items. Record both on the ticket.
  - UNTICKED, SKIPPED by the worker (needs a real Strike on the live world, a write). Read-only live shapes checked instead (2026-12-13): `actor.attributes.immunities` is an Array of pf2e `Immunity` objects (`type`, `exceptions`, `test(optionSet)`), `system.attributes.immunities` holds the same prepared objects, `actor.traits` is a Set, and a prepared Strike action's `slug` is the item slug or the sluggified name (Crocodile Jaws: item slug null, action slug `jaws`). NOT verified live: the `lastAction` record after a real feeding-tendril or proboscis Strike (the record shape is `recordLastAction`'s, used by the tests), and a multi-word null-slug Strike's action slug (`feeding-tendril` assumed from the sluggify rule).
- [x] **Step 2: Write the failing tests.** `hasBlood`: false for an actor whose `traits` Set holds each of `construct`, `ooze`, `elemental`, `undead`, `incorporeal` (live Set shape) and for the `bloodless` flag; true otherwise, including a plain `Array` of traits in a fixture and a missing actor. Table: the four entries load with no problems; each matches its real item (hash, and the damage formula and type in the table) and a changed text or damage drops it; an entry whose `requires` is `lastStrike` without a `lastStrike.limb` is rejected; Adventurer and Explorer both match the one entry. Offer (`grabSaveTargets`): a Void Zombie whose last action was a hitting feeding-tendril Strike is offered only the Strike's target; not after a miss, after a fist Strike, after a Stride, with no record, with a defeated or out-of-reach target; the Bloodseeker is not offered against a construct, ooze, elemental, undead, incorporeal or `bloodless` target and is against a living one; the Void Zombie texts ignore blood. Fixtures carry the live `lastAction` shape. Run `npx vitest run tests/blood-target.test.mjs tests/npc-last-strike-blood-drain-table.test.mjs`: FAIL.
  - Red captured. Scope differs from the plan: `has blood` = not immune to bleed (dispatcher/owner decision), no trait list and no `bloodless` flag; `lastStrike` is read through `deps.lastStrikeTarget(combatant, entry)` (`scripts/blood-target.mjs` `lastStrikeTargetId`) instead of `deps.lastStrike`. New test files: tests/blood-target.test.mjs, tests/npc-last-strike-blood-drain-table.test.mjs.
- [x] **Step 3: Implement** the helper, the validator and matcher changes, the `lastStrike` branch of `grabSaveTargets`, `describeGrabSaveOffer`'s text for the four, the deps in `grabSaveCandidates` (read `getAgentTurnState(...).lastAction` and map it through `lastActionSatisfies` as `drainCandidates` does), and the four entries (copy `reviewer` and `fixture {name, descriptionHash}` as the Take Root entries do; `limitations` say the previous-action rule is read from the turn state and the blood test is the module's reading).
  - Three entries, not four: Feed on Blood (`0a2e57272b2f16`) is ALREADY modeled by the event-history table (#1688: heal 4, Drained 1 until healed via `endsOnHealing`), so a grab-save entry would offer it twice. It stays in `BLOOD_DRAIN_LEFT_OUT` with that reason; the executor/validator capability for it (no damage, `selfHeal`, `untilHealed.when: always`) is built and tested through a synthetic copy (`tests/helpers/feed-on-blood-entry.mjs`). Existing symbols edited: `REQUIRES`, `BLOOD_DRAIN_REQUIRES`, `BLOOD_DRAIN_LEFT_OUT`, `entryProblems`, `grabSaveEntryFor`, `grabSaveTargets`, `describeGrabSaveOffer` (scripts/npc-grab-save.mjs), `grabSaveCandidates` (scripts/combat-leaves-3.mjs, deps only), `applyBloodDrain` (scripts/npc-blood-drain-apply.mjs). `applyNpcGrabSave` in dungeon-combat.mjs needed no edit.
- [x] **Step 4: Run to verify they pass:** the new files plus `tests/npc-grab-save-offer.test.mjs tests/npc-grab-save-table.test.mjs tests/npc-blood-drain-table.test.mjs` (#2367's). PASS.
- [x] **Step 5: Commit** `feat(#2368): last-action Blood Drain entries and offer`.
  - Committed together with Task 2 (one commit).

---

### Task 2: The executor and the audit

**Files:**
- Modify: `scripts/npc-grab-save-apply.mjs` (no-damage path, `selfHeal`, plain `condition`, `untilHealed.when`), `tests/fixtures/npc-self-ability-audit.json` and `tests/npc-self-parse-coverage.test.mjs` (the rows and counts), `docs/architecture.md` (via `update-architecture-docs`: `scripts/blood-target.mjs` and its importers)
- Test: `tests/npc-last-strike-blood-drain-apply.test.mjs` (new), `tests/npc-grab-save-apply.test.mjs`, `tests/npc-blood-drain-apply.test.mjs` (neighbours)

**Interfaces:**
- Consumes: Task 1; #2367's `applyGrabSave` `bloodDrain` branch and deps (`applyUntilHealed`, `grantTempHp`, `heal`, `applyCondition`).
- Produces: `applyGrabSave` for `entry.ability === "bloodDrain"` with no `save`: deals `entry.damage` when present; Drained until healed when `untilHealed.when` is `"always"` or (`"damaged"` and `dealt > 0`); the plain `entry.condition` through `applyCondition(target, slug, value)` always; `selfHeal` through `deps.heal(amount)`; temp HP equal to `dealt` when `tempHp.when === "always"` and `dealt > 0`; the card names the Strike followed, the damage, the Drained and the HP gained.

- [x] **Step 1: Write the failing tests.** Void Zombie Blood Drain: 2d4 bleed, `dealt` 5 gives Drained 1 until healed via `applyUntilHealed`, `dealt` 0 gives none; Feed on Blood: no `rollDamage` call, `heal(4)`, Drained until healed; Bloodseeker: damage, temp HP equal to `dealt` (none at 0), plain `applyCondition("drained", 1)` and no `applyUntilHealed`; a failed `applyCondition` or `applyUntilHealed` is a GM note and the damage and heal stand; the zombie at full HP heals 0 and says so. Run: FAIL.
  - Red captured (13 of 16 failed before the executor change). Wiring test tests/npc-last-strike-blood-drain-wiring.test.mjs was written after the offer/executor code; its seams are covered by mutation checks (see the worker report).
- [x] **Step 2: Implement** the executor changes (each branch is a few lines in the existing function; no new module).
  - The executor change is in `npc-blood-drain-apply.mjs` (`applyBloodDrain`), not `npc-grab-save-apply.mjs`: #2367 moved `bloodDrain` there.
- [x] **Step 3: Run to verify they pass:** `npx vitest run tests/npc-last-strike-blood-drain-apply.test.mjs tests/npc-grab-save-apply.test.mjs tests/npc-blood-drain-apply.test.mjs tests/npc-last-strike-blood-drain-table.test.mjs tests/blood-target.test.mjs tests/npc-self-parse-coverage.test.mjs`. PASS; one run of every touched file before the PR.
- [x] **Step 4: Update the audit rows and counts** (the Void Zombie/Bloodseeker Blood Drain and Feed on Blood rows move to offered; "Blood Drain" stays in the ranked list while the attached texts of #2367 remain left out) and refresh `docs/architecture.md` with `update-architecture-docs`. Do not hand-bump `module.json`.
  - No golden change needed: the audit slice has no Void Zombie or Giant Bloodseeker Blood Drain row, and Feed on Blood stays `handledElsewhere`/`eventHistory`. `docs/architecture.md` and `tools/generate-architecture-graph.mjs` (GROUPS) updated.
- [ ] **Step 5 (live gate, worker, owner-confirmed for any Foundry write):** a Void Zombie Strikes a PC with its feeding tendril, then Blood Drain: the PC takes bleed damage and is Drained 1; healing the PC ends it; a Strike with the fist then Blood Drain is not offered. A Giant Bloodseeker proboscis hit then Blood Drain: the Bloodseeker gains temp HP, the PC is Drained 1 and healing does not end it; against a construct it is not offered. Record on the ticket.
  - UNTICKED, SKIPPED by the worker (Foundry writes, owner-confirmed); the owner checks it live after merge.
- [x] **Step 6: Commit** `feat(#2368): last-action blood drains resolve`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2368, stays open").

---

## Gate

- **Architecture impact:** one small new `scripts/blood-target.mjs`, imported by `combat-leaves-3.mjs`; Task 2 Step 4 refreshes `docs/architecture.md`.
- **Deployment impact:** `scripts/` and `data/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** the Task 2 Step 5 sequence on a Void Zombie and a Giant Bloodseeker.
- **Owner-review points:** (1) the bloodless trait list and the `bloodless` flag (the spec's calls); (2) the Bloodseeker and Feed on Blood drain unconditionally, per their text, where the spec says "no damage, no Drain"; (3) Giant Flea, Giant Tsetse Fly and the other last-action drains listed above are out of scope.
