# Random-Effect Outcomes That Take the Effects of a Spell (Draxie Dust) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make "the target takes the effects of the `<spell>` spell" outcomes work without a spell-effect item: resolve the real spell from `spells-srd`, skip its own save (the ability's save already failed), and apply the spell's **failure-degree outcome** with a reviewed rank -- with reviewed equivalents (Charm, Sleep) as the fallback. Enforce Charm's hostile-action restriction and Sleep's wake-on-damage, audit other "takes the effects of" abilities, and show the roll on a result card. Draxie Dust becomes offered.

**Architecture:** A new `scripts/npc-spell-outcome.mjs` (`applySpellEffects`, `resolveSpellOutcome`, rank/heightening, the grammar-over-spell-text step) with a reviewed `data/npc-spell-equivalents.json`; `parseSpellEffectEntry`'s `resolvable` check in `npc-random-table.mjs` and the `spellEffect` case of `applyOne` in `save-outcome-effects.mjs` switch from the (empty) spell-effects-pack index to the new resolver; two enforcement pieces -- a `hostileActionBlock` candidate filter (beside `restrictCandidates`) and a damage-taken hook that ends Sleep-origin effects; an audit tool and a result-descriptor addition.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14, PF2e 8.5 (`spells-srd`), Vitest.

**Spec:** `docs/superpowers/specs/2026-10-10-random-effect-spell-outcomes-design.md`

## Global Constraints

- **Existing facts (verified):** `parseSpellEffectEntry(entryHtml)` (`npc-random-table.mjs`) matches `takes the effects of (the|a|an) @UUID[Compendium.pf2e.spells-srd.Item.<Name>] spell` and sets `resolvable: readable && hasSpellEffect(spellName)` where `hasSpellEffect` checks the **spell-effects pack index** (`pf2e.spell-effects`, "Spell Effect: <Name>" items -- the pack has none for Charm/Sleep, so the ability is currently not offered); `refreshResolvability(random)` re-checks every entry; `unresolvableSpells(random)` feeds the audit; `applyOne`'s `spellEffect` case (`save-outcome-effects.mjs` ~line 265) copies the effects-pack item and tags it `agentSelfEffect` with `saveOutcome: { kind: "spellEffect" }`; the fixture row is Draxie Dust (`tests/fixtures/npc-save-ability-slice.json` ~612: Will DC 17, 15-ft cone, `1d4` table: Charm / "loses its last 5 minutes of memory" / Sleep / Stupefied 2 and Slowed 1 for 1 minute, recharge 1d4 rounds); `memoryLoss` is already an outcome kind; `restrictCandidates` (`save-outcome-hooks.mjs`) is the pattern for narrowing an AI candidate list.
- **`applySpellEffects({ source, target, spellSlug, abilityDC, rank, degree = "failure" }) -> Promise<{ applied, via: "spell" | "reviewed" | "none", items }>`:** (1) resolve the spell from the `pf2e.spells-srd` pack by slug/uuid (the entry's `spellUuid`; **discover** `fromUuid` vs `pack.getDocument` and that `charm`/`sleep` exist), reading `system.description`, `system.level.value`, `system.duration`, `system.heightening`; (2) read the **failure-degree** paragraph (the text after "Failure" in the description, HTML-stripped, enrichers rendered as plain text) and run the module's closed outcome grammar over it (`extractOutcomeEffects` plus the #935 condition/duration grammar via the existing `parseNpcAbilityDegreeText`-style entry point -- **discover** its name in `npc-ability-parse.mjs`; the parse must consume every sentence, the all-or-nothing rule), then apply the block through `applyOutcomeEffects` with the ability as origin, the duration scaled by `rank`, the agent tag; (3) a grammar miss uses the reviewed equivalent from `data/npc-spell-equivalents.json` for the slug (**Charm**: a descriptive attitude note plus a `hostileActionBlock` marker against the source for the spell's duration -- read the duration from the real Charm text and **encode it**; **Sleep**: timed `Unconscious` with `wakesOnDamage: true`, duration per the real Sleep failure text); (4) neither -> `{ applied: false, via: "none" }` and the ability is **not offered** (the #988 policy, now last resort). **The save is never re-rolled.** Fixture-hash rule: each table entry carries `reviewed: { book, textHash }` over the spell's failure text; a mismatch disables the entry (the #984 rule) and the audit reports it.
- **Rank/heightening:** `spellRankFor({ entryRank, creatureLevel, spell })` = the entry's reviewed `rank` when given (the Draxie Dust entries carry `rank` read from the table: Charm 1, Sleep 1 -- **encode what the spell and creature level support; record the choice in the table comment**), else `clamp(ceil(creatureLevel / 2), spell.level.value, 10)`; heightened entries the grammar understands (duration/effect per rank, `system.heightening`) scale; anything it does not understand falls back to the base effect with a GM note.
- **Offering gate:** `isOfferable(ability)` (vocabulary time) requires **every** `spellEffect` entry to resolve through `resolveSpellOutcome` (resolve + grammar-or-equivalent, **without applying**); one unresolvable entry blocks the offer and is listed by the audit. `hasSpellEffect` is **kept** for the effects-pack path (`resolve: "pack"` entries unaffected -- regression); a new `resolve: "compendium"` + `slug` on the `spellEffect` outcome selects the new path; entries parse as `compendium` whenever the effects pack lacks the item.
- **Charm enforcement:** `hostileActionBlock` marker effect on the target (`flags.pf2e-dungeon-crawl.hostileActionBlock = { sourceTokenId, endsOnHostileAction: true }`, origin = charmer). AI-controlled target: `charmCandidates(candidates, actor, combat)` removes any **hostile** candidate whose target is the charmer (Strikes, harmful spells, offensive abilities; **discover** how candidates expose their target -- `candidate.target`/`targetId` -- and filter only those) and drops the charmer as an area-spell target where another choice exists; nothing else is removed. The effect ends on duration, when the charmer **or its allies** take a hostile action against the target (per the real Charm text; encode in the table entry as `endsOn: "hostileActionByCharmerOrAllies"`; hook: the same attack/damage message listener #1095 uses -- `createChatMessage` attack/spell cards targeting the charmed creature from the charmer's side; **if #1095's `breath-hooks.mjs` listener has merged, extend it, else add a small listener here**), or by counteract (#1096's `handleCounteractMessage`/`classifyCounteractMessage` if merged -- the marker carries a `counteractLevel`/`counteractDC` from the ability/spell rank so #1096's removal works unchanged; if not merged, leave a comment). Player characters: turn-start whisper reminder, plus #1094's gate only if `scripts/action-restriction.mjs` exists (do not add a dependency).
- **Sleep wake-on-damage:** a damage-taken hook ends a Sleep-origin Unconscious effect (`flags...saveOutcome.kind === "spellEffect"` and `spell: "sleep"`) when its target takes damage, **unless** the effect carries `wakesOnDamage: false` (set when the applied degree's text says it does not wake from damage). **Discover** the right seam: the module's `applyDamage` wrapper in `reaction-intercept.mjs` (#963) or an `updateActor` HP-drop listener (GM client, `hp.value` decreased and effect present); reuse whichever #1095's critical-air-loss work settled on if merged. A nudge ("wakes if shaken") stays a GM action on the effect (note in its description). Expiry is the normal duration.
- **Audit:** `tools/audit-spell-outcomes.mjs` scans the NPC packs (same `PF2E_DATA_PACKS_DIR` mechanism as `tools/audit-prose-abilities.mjs`) for `takes? the effects of (an? |the )?<Spell> spell` and `as if affected by <Spell>` **outside** random tables, reporting each hit with creature, ability, spell slug, resolution status (`via`) and the blocker; writes `tests/fixtures/npc-spell-outcome-audit.json` deterministically; a ratchet test (`MIN_RESOLVED`) never drops; unresolved ones are listed with reasons (each found ability follows the same table path or is recorded as blocked).
- **Result card (#925):** the result descriptor for a random-effect ability shows the rolled die and entry, each target's save result, and for spell outcomes the spell name and "via compendium" / "via reviewed equivalent" (**discover** the descriptor builder -- grep `descriptor|resultCard` near the random-table executor in `dungeon-combat.mjs`; add a `source` line field only).
- **Errors (spec):** a spell that fails to load / grammar miss with no equivalent / unreadable heightening makes the entry unresolvable and the ability is not offered up front; a failed application on one target is logged and reported while others continue; hook failures never block the turn and tell the GM; the die is rolled once and posted before any save and a roll failure refunds the action (existing #988 behavior -- regression-test it).
- **Out of scope:** casting spells for real (#1047's `castInnateSpell`), sustained effects (#1102), afflictions (#1103), area forced movement (#1104).
- **Architecture impact:** new `scripts/npc-spell-outcome.mjs`, `data/npc-spell-equivalents.json` (+ schema in `data/schema/`), `tools/audit-spell-outcomes.mjs`, imported by `npc-random-table.mjs`/`save-outcome-effects.mjs`/`dungeon-combat.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.30 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- The ability's save is rolled once: a failed save applies the spell effect with **no second save**, and a success applies nothing (Task 2 test).
- One unresolvable entry (grammar miss, no equivalent, stale hash, spell missing from the pack) keeps the whole ability not offered instead of failing mid-use (Task 3 test).
- A charmed AI creature still attacks everyone **except** the charmer and still uses non-hostile actions; the effect ends when the charmer's side hits it (Task 4 tests).
- Damage wakes a sleeper only when `wakesOnDamage` is not false, and a sleeper that takes no damage stays asleep until the duration ends (Task 5 test).
- Entries that name a spell with an existing effects-pack item (the #988 `pack` path) behave exactly as before (Task 3 regression test).

---

### Task 1: Resolver, reviewed equivalents and rank

**Files:**
- Create: `scripts/npc-spell-outcome.mjs`, `data/npc-spell-equivalents.json`, `data/schema/npc-spell-equivalents.schema.json`
- Test: `tests/npc-spell-outcome.test.mjs` (new), `tests/npc-spell-equivalents.test.mjs` (new)

**Interfaces:**
- `loadSpellEquivalents(raw) -> entries` (validates; stale `textHash` disables), `spellRankFor({ entryRank, creatureLevel, spell }) -> number`, `resolveSpellOutcome({ spellUuid, slug, getDocument, equivalents, parse }) -> Promise<{ via: "spell" | "reviewed" | "none", block?, spell?, reason? }>` (no application), `failureDegreeText(spell) -> string`.

- [ ] **Step 1: Discovery**: read the real Charm and Sleep failure-degree texts from the installed `spells-srd` and write the two reviewed equivalents exactly from them (duration, attitude wording, hostile-action rule, wake rules), noting the book/hash; identify the grammar entry point name.
- [ ] **Step 2: Write failing tests**: Charm and Sleep failure text through `resolveSpellOutcome` (grammar consumed or equivalent chosen -- assert which, from the real text); a text the grammar cannot consume falls to the equivalent; unknown slug with no equivalent -> `none` with a reason; stale hash disables the equivalent; `spellRankFor` (entry rank, derived rank clamped to the spell's minimum and 10); heightened scaling and the "not understood" fallback with a note; spell missing from the pack -> `none`.
- [ ] **Step 3: Run** `npx vitest run tests/npc-spell-outcome.test.mjs tests/npc-spell-equivalents.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces.
- [ ] **Step 5: Run** the same command. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts data tests
git commit -m "#1105: resolve a spell's failure-degree outcome with reviewed equivalents"
```

---

### Task 2: `applySpellEffects`

**Files:**
- Modify: `scripts/npc-spell-outcome.mjs` (`applySpellEffects`), `scripts/save-outcome-effects.mjs` (`spellEffect` case: `resolve: "compendium"` path calls it; the `pack` path unchanged)
- Test: `tests/npc-spell-outcome-apply.test.mjs` (new), `tests/save-outcome-effects.test.mjs` (extend)

**Interfaces:**
- `applySpellEffects({ ctx, spellSlug, spellUuid, abilityDC, rank, degree = "failure" }) -> Promise<{ applied, via, items }>` (origin = the ability, agent tag, `saveOutcome: { kind: "spellEffect", spell: slug }`, duration scaled by rank, no save rolled).

- [ ] **Step 1: Write failing tests**: Charm applies the failure-degree outcome (via spell or via reviewed, whichever Task 1 decided) with the `hostileActionBlock` marker and agent tag; Sleep applies timed Unconscious with `wakesOnDamage: true`; the ability's DC/rank are recorded on the item for counteract; **no roll function is called**; a failed creation returns `applied: false` and is reported by the caller; **regression**: a `resolve: "pack"` entry applies exactly as before.
- [ ] **Step 2: Run** `npx vitest run tests/npc-spell-outcome-apply.test.mjs tests/save-outcome-effects.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/npc-spell-outcome*.test.mjs tests/save-outcome*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1105: apply a spell's effects from the compendium without a second save"
```

---

### Task 3: Random-table offering, Draxie Dust and the result card

**Files:**
- Modify: `scripts/npc-random-table.mjs` (`parseSpellEffectEntry` marks `resolve`, `isOfferable`, `refreshResolvability` uses the resolver), `scripts/npc-ability-parse.mjs` (offer gate), `scripts/dungeon-combat.mjs` (executor passes `abilityDC`/`rank`; result descriptor `source` line), `tests/fixtures/npc-save-ability-slice.json` (Draxie Dust -> `auto`)
- Test: `tests/npc-random-table.test.mjs` (extend), `tests/dungeon-combat-npc-save-outcomes.test.mjs` (extend)

**Interfaces:**
- `isOfferable(random, deps) -> Promise<boolean>`, outcome effect `{ kind: "spellEffect", spellName, spellUuid, resolve: "pack" | "compendium", slug, rank?, resolvable }`.

- [ ] **Step 1: Write failing tests**: Draxie Dust offered once all four entries resolve (Charm + Sleep via the new path; entries 2 and 4 as in #988); an unresolvable entry blocks the offer and shows in `unresolvableSpells`; the die is rolled once and posted before any save; roll failure refunds the action; per-target failure isolated; result card shows die, entry, each save and "via compendium"/"via reviewed equivalent"; **regression**: #988 pack-path abilities and all earlier random-table tests unchanged; slice fixture -> `auto` and ratchet counts.
- [ ] **Step 2: Run** `npx vitest run tests/npc-random-table.test.mjs tests/dungeon-combat-npc-save-outcomes.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/npc-random*.test.mjs tests/npc-save*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1105: offer random-table spell outcomes through the compendium resolver"
```

---

### Task 4: Charm enforcement

**Files:**
- Modify: `scripts/npc-spell-outcome.mjs` (`charmCandidates`, `endCharmOnHostileAction`), `scripts/dungeon-combat.mjs` (apply the filter where `restrictCandidates` is applied; turn-start reminder for human targets), `scripts/module.mjs` (register the listener if one is needed)
- Test: `tests/npc-spell-charm.test.mjs` (new)

**Interfaces:**
- `charmCandidates(candidates, actor, combat) -> candidate[]`, `endCharmOnHostileAction(message, deps) -> Promise<boolean>`, `charmReminder(actor) -> html | null`.

- [ ] **Step 1: Write failing tests**: hostile candidates against the charmer are removed and everything else (other targets, non-hostile actions, `endTurn`) is kept; the charmer is dropped as an area-target when an alternative exists; effect removed on duration expiry, on a hostile action by the charmer or an ally against the charmed creature (and not on an unrelated attack by someone else); counteract removal works (marker carries level/DC); human target gets the whisper reminder and no filtering; no marker -> unchanged candidates.
- [ ] **Step 2: Run** `npx vitest run tests/npc-spell-charm.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/npc-spell*.test.mjs tests/save-outcome*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1105: enforce Charm's hostile-action restriction on AI targets"
```

---

### Task 5: Sleep wake-on-damage

**Files:**
- Modify: `scripts/npc-spell-outcome.mjs` (`wakeSleeperOnDamage`), the damage seam chosen in Global Constraints (`scripts/reaction-intercept.mjs` wrapper callback or an `updateActor` listener in `scripts/module.mjs`)
- Test: `tests/npc-spell-sleep.test.mjs` (new)

**Interfaces:**
- `wakeSleeperOnDamage({ actor, damage }) -> Promise<boolean>` (ends the Sleep-origin effect and the Unconscious it applied; respects `wakesOnDamage: false`; GM client only).

- [ ] **Step 1: Write failing tests**: damage ends the effect and wakes the target; `wakesOnDamage: false` ignores damage; zero or healing changes do nothing; a non-Sleep Unconscious is untouched; an actor at 0 HP stays Unconscious from its own HP (only the Sleep effect is removed); duration expiry unchanged; hook errors are logged and never block damage.
- [ ] **Step 2: Run** `npx vitest run tests/npc-spell-sleep.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/npc-spell*.test.mjs tests/reaction-intercept*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1105: Sleep ends when the sleeper takes damage"
```

---

### Task 6: Audit, docs and version

**Files:**
- Create: `tools/audit-spell-outcomes.mjs`, `tests/fixtures/npc-spell-outcome-audit.json` (generated), `tests/audit-spell-outcomes.test.mjs`
- Modify: `docs/architecture.md`, `module.json`

**Interfaces:**
- `findSpellOutcomeAbilities(actors) -> rows[]` (pure; pattern match outside random tables), CLI writes the deterministic fixture `{ source, rows: [{ creature, ability, spell, via, blocker }], counts }`.

- [ ] **Step 1: Write failing tests**: a fixture ability with the pattern outside a random table is found and classified (`via` from the resolver stub); the same text inside a random table is not double-counted; deterministic output; `MIN_RESOLVED` ratchet.
- [ ] **Step 2: Run** `npx vitest run tests/audit-spell-outcomes.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the tool, generate the fixture, post the counts on the issue, set the ratchet.
- [ ] **Step 4:** Run the `update-architecture-docs` skill (new modules, data table, tool); add one sentence on spell outcomes to the save-ability paragraph; bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 5: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add tools tests docs/architecture.md module.json
git commit -m "#1105: spell-outcome audit, docs and version"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A draxie's Draxie Dust is offered and rolls each of the four entries across several creatures (result card shows the die, entry and spell source); an AI creature affected by Charm declines to attack the draxie and its side hitting it ends the charm; a sleeping creature wakes when damaged. (Per the #988 impact note, this ticket is what makes Draxie Dust live-checkable.)

## Self-review

- Spec coverage: `applySpellEffects` with compendium resolution, failure-degree grammar, reviewed fallback and the no-second-save rule (Tasks 1-2); rank/DC/heightening (Task 1); random-table integration, offering gate and result card (Task 3); Charm enforcement incl. endings and player reminder (Task 4); Sleep wake-on-damage (Task 5); audit for similar abilities (Task 6); error handling and #988 regression in Tasks 2-3.
- Deviations (planning-time): the Charm/Sleep reviewed equivalents are authored from the real spell texts during Task 1 (not guessed here); the `pack` resolution path is kept for entries whose effect item exists; Charm's counteract/attack-listener pieces reuse #1096/#1095 work when merged and are minimal local versions otherwise; #1094's gate is used only if present.
- Names consistent: `npc-spell-outcome.mjs`, `applySpellEffects`, `resolveSpellOutcome`, `spellRankFor`, `failureDegreeText`, `loadSpellEquivalents`, `isOfferable`, `charmCandidates`, `endCharmOnHostileAction`, `charmReminder`, `wakeSleeperOnDamage`, `hostileActionBlock`, `wakesOnDamage`, `findSpellOutcomeAbilities`, `data/npc-spell-equivalents.json`, `MIN_RESOLVED`.
