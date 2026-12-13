# Called Shot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Gunslinger with a loaded ranged weapon can use Called Shot (2 actions, flourish): declare a part (arms, head, legs, wings) and make a ranged Strike; a hit that deals damage applies that part's effect (a short one, plus a longer second one on a critical hit), the AI choosing the part by what the target does.

**Architecture:** One new `GUNSLINGER_FEATS` entry (`kind: "calledShot"`, text-pinned with `verifiedText`); a vocabulary branch beside the other shot-modifier feats offering one entry per (foe, part) with a scored default; an executor that makes the Strike through the existing executor and then applies a module-built effect (hand-built, mirroring the pack's rules) or, for wings, lowers a flying target's token elevation with no damage; a pure scorer `scoreCalledShotPart(...)` in `scripts/firearm-state.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-13-called-shot-design.md`; builds on #1390/#1879 (`scripts/firearm-state.mjs`: `GUNSLINGER_FEATS`, `isHeadless`), the Final Shot aftermath effect (#1876: `finalShotAftermathSource`, the model of a module-built turn-boundary effect) and the flourish gating in `scripts/agent-candidates.mjs`.

## Global Constraints

- The pin is the table's mechanism (`verifiedText`; not a description hash). Slug `called-shot`, kind `calledShot`. Pack facts, read by the planner in `feats/class/gunslinger/level-10/called-shot.json`: type `feat`, `actionType` action, **`actions.value` 2**, traits **flourish** and gunslinger, level 10. Pins (verbatim): "Declare a part of your foe's anatomy to target and make a ranged weapon Strike.", "If you hit and deal damage, the target takes one of the following effects, based on the body part you targeted.", "Enfeebled 2 until the end of your next turn", "On a critical hit, it's also", "Stupefied 2 until the end of your next turn", "status penalty to its Speeds until the end of your next turn", "it immediately falls 20 feet, or 40 feet on a critical hit", "it takes no damage from the fall". Cost through `featActionCost(item)` (2). `reviewer`: "#2281 planner, read against pf2e 8.7.2 called-shot". The audit comment in `firearm-state.mjs` naming Called Shot as unmodelled is updated.
- **The pack effect is not used as is:** `Effect: Called Shot` (`feat-effects` `9yDGgsjW3vTZt0ez`, 1 round turn-end) carries two interactive `ChoiceSet`s (the degree and the part) and a `GrantItem` of `Effect: Called Shot (Critical)` (`kcxz1zHReNt8zm8Y`, 1 minute, its own ChoiceSet), both for **arms, head and legs only** (no wings), and the module's self-effect screen treats an unresolved `ChoiceSet` as unsafe (`isUnsafeSelfEffectForNpc`). The plan therefore builds the effects by hand, mirroring the pack's rule values exactly (the spec's fallback): `calledShotEffectSources({ part, critical, gunslinger, now })` returns up to two effect sources applied to the **target** (`createEmbeddedDocuments("Item", sources)` on `target.actor`): (1) "Effect: Called Shot (<part>)": duration `{ value: 1, unit: "rounds", expiry: "turn-end", sustained: false }` with `system.start { value: worldTime, initiative: <the Gunslinger's initiative> }` so "until the end of your next turn" counts from the Gunslinger's turn (the #1762/#1876 idiom; no `initiative` leaves the plain 1-round expiry), rules: arms `GrantItem` Enfeebled (`conditionItemUuid("enfeebled")`, `inMemoryOnly: true`, `alterations: [{ mode: "upgrade", property: "badge-value", value: 2 }]`), head the same with Stupefied 2, legs `FlatModifier { selector: "all-speeds", type: "status", value: -10 }`; (2) on a critical hit only, "Effect: Called Shot (<part>, critical)": duration 1 minute (`{ value: 1, unit: "minutes", expiry: "turn-start" }`), rules arms Enfeebled 1 / head Stupefied 1 (`badge-value` upgrade 1) / legs `FlatModifier all-speeds status -5`. Flags: `flags.pf2e-dungeon-crawl.calledShot { part, sourceActorId }` (not `agentSelfEffect`: the effects live on the target and expire by their own duration). The conditions do not stack with each other (PF2e takes the higher), as in the pack.
- **Wings:** only when the target is flying: `actor.system.attributes.speed` has a fly Speed above 0 (`form-strikes.mjs` `speedsOf` reads `value` and `otherSpeeds`) **and** its token `elevation > 0`. Effect: `token.update({ elevation: Math.max(0, elevation - 20) })` (40 on a critical hit), `{ animate: false }`-free plain update as the module's elevation writes do (~19142, ~25748), **no fall damage and no Prone** (the text: gradual, "takes no damage"). The module's `applyFallToCombatant` (damage and Prone) is **not** used: area-move's `fallDamage` models drop-offs, not a gradual fall; the spec's "existing forced-fall code" does not fit, and this plan says so. A target with no readable fly Speed is never offered wings.
- **The Strike:** a ranged Strike with a loaded firearm or crossbow through the existing Strike path exactly as the other Gunslinger shot feats (`executeMisfireFeat`-style: weapon re-read, `isRangedFirearm`, `firearmFunctional`, `ammoLoaded`, `misfireRulePinned()`, `maxRangeFeet`, `rollAndApplyStrikeAtVariant` at the turn's `mapIncrement`), so MAP, ammunition and misfire are as today. "If you hit and deal damage": outcome `success` or `criticalSuccess` **and** the Strike dealt damage (the held damage total above 0 after resistances, read from the target's HP before and after, as Stunning Blows reads it: `totalHitPoints(target.actor)` before and after); a hit that deals no damage applies nothing; the card says so.
- **Flourish:** the entry's `traits` include `flourish` (`featGatingTraits(item)` reads the item's own traits), so `agent-candidates.mjs` already enforces one flourish per turn (`turnState.flourishUsed`); a test pins that two flourishes in a turn are refused for this entry.
- **Part scoring (the spec's call):** `scoreCalledShotPart(target) => part` (pure, `scripts/firearm-state.mjs`): wings only when the target is flying with a fly Speed above 0 (then wings); else head when the target has a spellcasting entry or a spell-like action and is not headless (`isHeadless`); else arms when its best Strike is melee; else legs; ties arms then head then legs. The vocabulary offers one entry per foe at its **scored part** (the AI does not pick among four), plus a note that the GM may adjudicate stranger anatomy by analogy; a creature that plainly lacks a part (headless: no head; no legs/arms are not detectable) is not offered that part and falls to the next best. A player-driven Gunslinger rolls from the sheet and is not driven by this path (these feats are agent candidates), so no prompt is added unless Task 2 Step 1 finds a human path.
- The card: the declared part, the Strike result, the effect applied (or "no damage, no effect"), and for wings the feet fallen.
- Left out: per-creature anatomy data.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live. This plan PR is docs-only. "Refs #2281, stays open"; the ticket goes to `verification` after merge. `gunslingerAuditRows` picks the entry up; update any test that counts rows.

## Live shape of the fields read

Compendium checked in `~/pf2e-data`; live shapes from the module's readers. Task 1 Step 1 and Task 2 Step 1 are the worker's read-only live confirmations.

| Field | Compendium / on-disk shape | Live shape |
|---|---|---|
| the feat | `actionType.value: "action"`, `actions.value: 2`, traits flourish + gunslinger | prepared feat item; `featGatingTraits(item)` returns its traits |
| the pack effects | `9yDGgsjW3vTZt0ez`, `kcxz1zHReNt8zm8Y`: two ChoiceSets, GrantItem chain, arms/head/legs only | not used; hand-built effects mirror their values |
| speeds | `system.attributes.speed { value, otherSpeeds: [{ type, value }] }` | prepared Array of other speeds (`type` "fly"); `speedsOf(actor)` reads it |
| elevation | token `elevation` Number | `tokenDoc.elevation` in scene units (feet); `update({ elevation })` is the module's idiom |
| spellcasting | `actor.itemTypes.spellcastingEntry` | Array of entries (`.statistic`, `.spells`); a spell-like action is an `action` item with the `spell` trait; the worker confirms the cheapest reliable reader (`actor.spellcasting?.size`) live |
| best strike | n/a | `actor.system.actions` strikes with `.item.isRanged` / `isMeleeStrikeAction`; the highest `totalModifier` |
| the effect | n/a | created on `target.actor`; conditions via `GrantItem inMemoryOnly` with a `badge-value` alteration, as `finalShotAftermathSource` writes them |

Type branches: caster vs melee vs ranged vs flying targets; headless; speeds with and without fly; elevation 0 vs above; hit with damage vs hit with no damage vs miss; critical vs ordinary; each of the four parts; flourish already used. Each is in the tests, with live-shaped actors (`otherSpeeds` Array, token elevation) beside plain values.

## Review Focus

- A hit that deals damage applies exactly that part's effect, a critical hit adds the minute-long second one, and a miss or no-damage hit applies nothing (Task 2).
- Wings is only offered to a flying target, lowers it 20 ft (40 on a critical hit) with no damage and no Prone, and never below 0 (Task 1 and Task 2).
- Head is never offered against a headless creature (Task 1).
- Two flourishes in one turn are refused (Task 1).
- The effects end at the end of the Gunslinger's next turn and after a minute, counted from the Gunslinger's initiative (Task 2).

## Planner findings

- **The pack effect has no wings and two interactive ChoiceSets;** hand-built effects are the clean route (the spec allowed the fallback for any missing part; here the structure, not just wings, forces it).
- **There is no gradual-fall code:** `area-move.mjs` `fallDamage` is damage and Prone for drop-offs; wings is a plain elevation write, matching the module's other elevation writes.
- **Flourish is already enforced** by `agent-candidates.mjs` for any entry whose traits include `flourish`.
- **MAP and ammunition** come with the existing Strike executor.
- **Part scoring is deterministic**, so the AI model sees one entry per foe with the part named, not four.

---

### Task 1: The entry, the scorer and the offering

**Files:**
- Modify: `scripts/firearm-state.mjs` (`GUNSLINGER_FEATS` entry, `scoreCalledShotPart`, `calledShotParts`, the audit comment), `scripts/dungeon-combat.mjs` (vocabulary branch beside the misfire feats ~11506)
- Test: `tests/firearm-state.test.mjs`, the vocabulary test file (name the real files in the PR)

**Interfaces:**
- Produces: `scoreCalledShotPart({ flying, caster, headless, meleeBest }) => "wings" | "head" | "arms" | "legs"` (pure); `calledShotParts(target) => ["arms", "head"?, "legs", "wings"?]` (the parts legal for the target); vocabulary entries `gunslinger:called-shot:<weapon>:<targetId>:<part>`.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** on the live world print a flying creature's `system.attributes.speed.otherSpeeds` and token `elevation`, a caster's `actor.spellcasting` size, and a Gunslinger's loaded pistol facts; record on the ticket.
- [x] **Step 2: Write the failing tests:** the table has the entry with the eight pins and a drifted text disables it; `scoreCalledShotPart` returns wings for a flier, head for a caster (not headless), arms for a melee-best creature, legs otherwise, and the tie order; `calledShotParts` drops head for a headless target and wings for a non-flier; the entry is offered at cost 2 (from the item) with a loaded ranged weapon and a foe in range, one per foe with its scored part, not without a loaded weapon, not out of range, not with an unpinned misfire rule; two flourishes in one turn are refused; other kinds unchanged. Fixtures carry live-shaped actors (`otherSpeeds` Array, token elevation) beside plain values.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/firearm-state.test.mjs` FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass.** PASS.
- [x] **Step 6: Commit** `feat(#2281): Called Shot entry, part scoring and offering`.

---

### Task 2: The Strike, the effects, the fall, architecture and version

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`calledShot` branch in the Gunslinger executor, `calledShotEffectSources`, `lowerFlyingTarget`), `docs/architecture.md` if an import changed, `module.json` (`version`, `download`)
- Test: `tests/dungeon-combat-called-shot.test.mjs` (new), `tests/module-manifests.test.mjs`

**Interfaces:**
- Produces: `calledShotEffectSources({ part, critical, initiative, worldTime }) => [effectSource]` (pure: one source, two on a critical hit; none for wings); `lowerFlyingTarget(target, feet) => Promise<number>` (feet actually fallen, never below elevation 0, never throws).

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker, read-only):** with the owner's agreement, on a scratch creature create one hand-built effect from `calledShotEffectSources("arms", false)` and confirm it grants Enfeebled 2 and expires at the Gunslinger's turn end; record on the ticket.
- [x] **Step 2: Write the failing tests:** a hit that deals damage applies Enfeebled 2 / Stupefied 2 / -10 ft by part with the start initiative set; a critical hit adds the minute-long Enfeebled 1 / Stupefied 1 / -5 ft effect; a miss, and a hit that deals no damage (a resistance absorbs it), apply nothing; wings lowers a flier's elevation by 20 ft (40 on a critical hit), never below 0, with no damage and no Prone, and applies no effect item; the usage card names the part and result; MAP, ammunition and misfire follow the normal Strike (assert the Strike call arguments); a pick that no longer holds returns `performed: false` and spends nothing; a failed effect creation reports a GM note. Fixtures use live shapes.
- [x] **Step 3: Run to verify they fail.** `npx vitest run tests/dungeon-combat-called-shot.test.mjs` FAIL.
- [x] **Step 4: Implement.** Run `update-architecture-docs` (expected no change: no new file or import; confirm with `git diff --stat`).
- [x] (skipped: versions are assigned at merge) **Step 5: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; run `npx vitest run tests/module-manifests.test.mjs tests/firearm-state.test.mjs tests/dungeon-combat-called-shot.test.mjs` plus the Twin Shot, Final Shot and Scatter Blast tests (name the real files); PASS; one full suite on the branch before the PR.
- [x] **Step 6: Commit** `feat(#2281): Called Shot (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2281, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none expected; Task 2 confirms with `update-architecture-docs`.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket.
- **Verification (live, ticket to `verification`):** a Gunslinger uses Called Shot on a caster (head), a melee brute (arms) and a flying creature (wings): a damaging hit applies Stupefied 2 / Enfeebled 2 until the end of the Gunslinger's next turn, a critical hit adds the minute-long second effect, and the flier drops 20 or 40 ft without damage; a hit absorbed by resistance applies nothing; a second flourish that turn is refused.
- **Owner-review points:** (1) the part scoring is the spec's call; (2) the effects are hand-built rather than the pack's `Effect: Called Shot`, which has interactive choices and no wings; (3) wings is a plain elevation write, not the module's drop-off fall code.
