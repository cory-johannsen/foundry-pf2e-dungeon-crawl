# Group Heals (Halo Pulse) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** The AI can use area abilities that heal every creature in an aura -- first Halo Pulse's *Restoration* (heal rolled once, applied to everyone in the dragon's Inspiring Presence aura, enemies included as written) and *Repulsion* (Fortitude save or be pushed out of the aura) -- ranked by net healing delivered, with a coverage audit and ratchet for other area heals.

**Architecture:** Same `npcSelf` pipeline as #934/#981/#1056: a new descriptor family `areaHeal` from a pure recognizer `scripts/npc-area-heal.mjs` (called from `parseSelfAbility`), one vocabulary entry per usable *effect* of a choose-one ability, an `applyNpcAreaHeal` executor beside `applyNpcSelfHeal` / `applyNpcAllyHeal`, and `tools/audit-area-heals.mjs` with a fixture ratchet. The aura center comes from one seam `auraCenterOf(combatant)` (the bearer's token today) so the future movable-halo work (prose long-tail spec "Direct Halo") can swap it.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT + PF2e, Vitest, Node audit tool over the pf2e packs.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-group-heals-design.md`

## Global Constraints

- **Halo Pulse text (fixture `tests/fixtures/npc-self-ability-slice.json`, 4 rows -- the spec says six stat blocks; the fixture holds the Empyreal Archdragon and the Adult Spellcaster, etc.):** 2 actions, `concentrate divine`; "The dragon chooses one effect to impose on creatures in their inspiring presence aura."; "can't use Halo Pulse again for `[[/gmr 1d4 #Recharge Halo Pulse]]`"; a `<ul>` of effects: **Repulsion** ("Each creature must succeed at a `@Check[fortitude|dc:N]` save or be pushed until it's no longer in the aura"), **Restoration** ("(healing, vitality) Each creature recovers `@Damage[Nd8[healing]]`"), and on the Archdragon **Restriction** (will save, Slowed 1/2 while in the aura, then immune for 1 minute) which is **not modeled** (stays unoffered; recorded in the audit).
- **Recipients per the text:** "each creature" includes enemies and the dragon itself is **excluded** unless text says otherwise (the aura "impose[s] on creatures in" it; the bearer is the source -- confirm with the aura rules in Task 1 and test it); the module never silently drops a recipient the text includes (living, defeated ones excluded because they are not creatures acting; dying/unconscious allies **are** recipients).
- **Roll once:** one `@Damage[...healing]` roll posted to chat; applied to every recipient through `actor.applyDamage({ damage: -total, token })` (the confirmed shape `applyNpcSelfHeal` uses). The system handles vitality vs undead/constructs; the module does not special-case.
- **Ranking:** `score = sum over allies of min(missingHP, avgHeal) - sum over enemies of min(missingHP, avgHeal)` where `avgHeal` is the formula's expected value (`Nd8` -> `N * 4.5`, plus flat bonus); entries with `score <= 0` are dropped unless every offered entry would be dropped (then none are offered -- no wasted action); ties by fewer enemies healed, then by effect name. Summary: `Halo Pulse - Restoration: heals 11d8 (~50) to 3 allies (missing 80 HP) and 1 enemy (missing 20 HP)`.
- **Aura radius** is read from the bearer's own aura item (the "Inspiring Presence" action/passive with an `Aura` rule or "within N feet" text): Task 1 discovers the shape from the fixture/actor data and writes `auraRadiusFeet(actor, auraName) -> number | null`; a creature whose aura cannot be read -> the ability is not offered (all-or-nothing).
- **Recharge / cost:** the existing rider machinery (`extractRechargeRider`, `recordAbilityRecharge`) records the `1d4`-round recharge when the action is spent, exactly like other npcSelf abilities; both effects share the one ability's recharge.
- **Repulsion** pushes each failing creature straight away from the aura center, `pushTokenAway(combat, bearer, target, squares)`, by the number of squares needed to leave the aura (`ceil((radiusFeet - distanceFeet) / gridDistanceFt) + 1`, wall-limited by `pushTokenAway` itself); the save uses the existing `rollNpcAbilitySave`; recipients are every creature in the aura (including allies -- the AI weighs it; the vocabulary lists enemies and allies affected and offers Repulsion only if at least one enemy is in the aura and more enemies than allies would be pushed).
- **Audit:** `tools/audit-area-heals.mjs` scans NPC action items (pf2e plain-JSON checkout `PF2E_DATA_PACKS_DIR`, as `tools/audit-prose-abilities.mjs`), emits `tests/fixtures/npc-area-heal-audit.json` rows `{ creature, ability, parsed | notOffered, reason }` sorted deterministically, and a ratchet test `MIN_PARSED` that may only increase; clean rows (shape parsed) are enabled by the recognizer, the rest listed.
- **Out of scope:** Bond in Light, AI-caster healing spells, excluding enemies from "each creature" heals (house rule), Restriction.
- **Architecture impact:** new modules `scripts/npc-area-heal.mjs` (imported by `npc-self-parse.mjs`) and `tools/audit-area-heals.mjs`; run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; the audit tool is dev-only; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.8 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A defeated creature, the bearer itself and a creature just outside the aura radius are never recipients; a dying ally inside is (Task 3 test).
- An enemy-heavy aura (more enemy HP missing than ally HP) yields a non-positive score and no Restoration entry (Task 2 test).
- A recipient that dies or leaves between enumeration and execution is skipped without failing the others (Task 3 test).
- The heal is rolled exactly once for any number of recipients, and a recipient at full HP gets 0 (Task 3 test).
- A Halo Pulse on recharge, or on a creature whose aura radius cannot be read, offers nothing (Task 2 test).

---

### Task 1: Recognition and the aura radius

**Files:**
- Create: `scripts/npc-area-heal.mjs`
- Modify: `scripts/npc-self-parse.mjs` (call next to `recognizeAllyEffect`/`recognizeAllyHeal`; `describeNpcSelfAbility`), `tests/fixtures/npc-self-ability-slice.json` (the 4 Halo Pulse rows' `expected`)
- Test: `tests/npc-area-heal.test.mjs` (new), `tests/npc-self-parse.test.mjs` (extend)

**Interfaces:**
- `recognizeAreaHeal(blocks, item, helpers) -> { family: "areaHeal", params: { aura: string, effects: [{ name, kind: "heal", formula, recipients: "allCreatures" } | { name, kind: "pushOut", save: "fortitude", dc }] } } | null` (helpers injected as in #1056's recognizer to avoid an import cycle). Recognized: the closed lead sentence ("chooses one effect to impose on creatures in their inspiring presence aura" -> `aura: "Inspiring Presence"`), the recharge sentence (consumed by the existing `extractRechargeRider` first), then a `<ul>` whose items are parsed individually; an item that is not exactly `Restoration (healing, vitality) Each creature recovers HEAL` or the Repulsion sentence is dropped (that effect only, spec: per-effect all-or-nothing); no modelable effect left -> `null`.
- `auraRadiusFeet(actor, auraName) -> number | null` exported from the same file (pure over `actor.items`): reads the radius from the item named `auraName`'s `Aura` rule (`rules.find(r => r.key === "Aura").radius`) or, failing that, from "within N feet" in its description; discover the real shape from the empyreal dragon data in the pf2e packs (record the finding in a code comment).
- `describeNpcSelfAbility` for `areaHeal` (effect-level): see Global Constraints summary.

- [x] **Step 1: Write failing tests**: each fixture Halo Pulse row parses to `family: "areaHeal"` with Restoration's own formula (e.g. `7d8` for the Adult Spellcaster, `11d8` for the Archdragon) and Repulsion's DC; the Archdragon's Restriction is dropped while Restoration/Repulsion remain; rejections built from a real row: a second healing enricher, an unknown effect-only list (-> `null`), a Restoration with "each ally" wording (modeled: `recipients: "allies"` is **not** supported here -> that effect dropped); `auraRadiusFeet` from a real Inspiring Presence item and `null` for a creature without it.
- [x] **Step 2: Run** `npx vitest run tests/npc-area-heal.test.mjs tests/npc-self-parse.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; update the four fixture rows' `expected`.
- [x] **Step 4: Run** `npx vitest run tests/npc-area-heal.test.mjs tests/npc-self-parse*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-area-heal.mjs scripts/npc-self-parse.mjs tests/npc-area-heal.test.mjs tests/npc-self-parse.test.mjs tests/fixtures/npc-self-ability-slice.json
git commit -m "#1057: recognize Halo Pulse as an area-heal ability"
```

---

### Task 2: Recipients, ranking and vocabulary entries

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (npcSelf builder ~lines 6060-6140; new exported `resolveAreaHealRecipients`, `rankAreaHealEntries`), `scripts/agent-candidates.mjs` (rank by score for `areaHeal`)
- Test: `tests/dungeon-combat-npc-area-heal-vocabulary.test.mjs` (new)

**Interfaces:**
- `auraCenterOf(combatant) -> token` (exported, one line; returns `combatant.token`).
- `resolveAreaHealRecipients(combat, combatant, radiusFeet) -> { allies: Combatant[], enemies: Combatant[] }`: every non-defeated combatant other than the bearer with a token within `radiusFeet` of `auraCenterOf(combatant)` (edge to edge via the same measure as `creaturesInEmanation`, with line of sight **not** required for an aura), split by `combatantAllies`.
- `rankAreaHealEntries(entries) -> entries` pure: score and drop rules from Global Constraints; entry fields `{ family: "areaHeal", effect, targetId: null, affectedIds, alliesHealed, enemiesHealed, healAmountEstimate, hpMissingAllies, score, summary }`.
- Builder: for `areaHeal`, one entry per effect (Restoration, Repulsion with its own summary and the push gate), skipped when the ability is recharging, the aura radius is unreadable, or no recipients; the actor's own HP gate for `selfHeal` is not applied.

- [x] **Step 1: Write failing tests**: recipients exclude bearer/defeated/outside-radius and include dying allies; a 3-ally/1-enemy aura ranks positive and the summary names the counts and missing HP; enemy-heavy aura dropped; all-full-HP -> nothing; recharging -> nothing; unreadable radius -> nothing; Repulsion offered only when more enemies than allies would be pushed; tie ordering.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-area-heal-vocabulary.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat-npc-*.test.mjs tests/agent-candidates*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs scripts/agent-candidates.mjs tests/dungeon-combat-npc-area-heal-vocabulary.test.mjs
git commit -m "#1057: area-heal recipients, ranking and vocabulary entries"
```

---

### Task 3: The Restoration executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcSelfCandidate` dispatch ~line 15167, new `applyNpcAreaHeal`)
- Test: `tests/dungeon-combat-npc-area-heal-execute.test.mjs` (new)

**Interfaces:**
- `applyNpcAreaHeal(combat, combatant, item, descriptor, candidate) -> result`: re-parse (stale/changed -> `{ performed: false }`); re-resolve recipients from the current board; roll the effect's formula **once** (post to chat as `applyNpcSelfHeal` does); for each recipient `try { await recipient.actor.applyDamage({ damage: -total, token: recipient.token }); measure regained HP } catch { log; skip }`; return `{ performed: true, healed: <sum>, text: "heals <names with amounts>", perRecipient: [{ id, name, healed, side }], tone }`; `{ performed: false }` when there are no recipients or the roll fails (nothing spent). The recharge is recorded by the existing post-success path of `executeNpcSelfCandidate`.

- [x] **Step 1: Write failing tests** (mocked Foundry as in the `applyNpcSelfHeal` tests): one `Roll` for three recipients; per-recipient regained amounts capped by max HP; an enemy is healed too (as written); a recipient whose `applyDamage` throws is skipped, the others healed; a recipient defeated since enumeration skipped; no recipients -> `performed: false` and no roll; the recharge is recorded once.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-area-heal-execute.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-npc-area-heal-execute.test.mjs
git commit -m "#1057: execute area heals with a single roll applied to every recipient"
```

---

### Task 4: Repulsion (push out of the aura)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`applyNpcAreaHeal` effect branch for `kind: "pushOut"`)
- Test: `tests/dungeon-combat-npc-area-heal-execute.test.mjs` (extend)

**Interfaces:**
- For a `pushOut` effect: for each recipient, `rollNpcAbilitySave(combatant, recipient, item, { save, dc, traits: [...], rollOptions: [] })`; on failure (failure or critical failure) `pushTokenAway(combat, combatant, recipient, squaresToLeave)` with `squaresToLeave = ceil((radiusFeet - distanceFeet) / gridDistanceFt) + 1` (never less than 1); result text lists who was pushed; a missing save result -> a GM whisper "apply by hand" line (as `applyErosionAuraTurnStart` does) and that recipient skipped.

- [ ] **Step 1: Write failing tests**: failing recipient pushed by the computed squares (spy `pushTokenAway`), passing recipient not; critical failure also pushed; a recipient exactly at the radius pushed 1 square; no save result -> GM whisper and no push; allies are included (as written).
- [ ] **Step 2: Run** the same test file. Expected: FAIL (new cases).
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-npc-area-heal-execute.test.mjs
git commit -m "#1057: Repulsion pushes failing creatures out of the aura"
```

---

### Task 5: Audit, ratchet, docs and version

**Files:**
- Create: `tools/audit-area-heals.mjs`, `tests/fixtures/npc-area-heal-audit.json` (generated), `tests/npc-area-heal-coverage.test.mjs`
- Modify: `docs/architecture.md`, `module.json`

**Interfaces:**
- `auditAreaHeals(actors, { parse = parseSelfAbility }) -> row[]` (pure; the CLI adds file I/O like the other audit tools): every NPC action item whose plain text has a `[healing]` damage enricher **and** an area marker (`@Template`, "each creature", "each ally", "within N feet", "in the aura/emanation") yields `{ creature, ability, parsed: <family|null>, notOffered: reason | undefined }` sorted by creature then ability; `reason` is one of `"restriction-unmodeled" | "recipients-allies-only" | "unrecognized-text"`.
- Coverage test: the fixture's parsed rows all classify with the current parser; `MIN_PARSED` (the generated count of parsed rows) never drops; a deliberate-regression check (`parse = () => null`) fails the ratchet.

- [ ] **Step 1: Write failing tests**: pure `auditAreaHeals` over fake actors (Halo Pulse-like parsed, an "each ally" heal not offered with the right reason, a single-target heal ignored, deterministic ordering); the coverage test over the generated fixture.
- [ ] **Step 2: Run** `npx vitest run tests/npc-area-heal-coverage.test.mjs tests/audit-area-heals.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the tool, generate the fixture from the local packs, post the audit counts on the issue, set `MIN_PARSED`; clean rows beyond Halo Pulse that the recognizer already parses are enabled by it (no per-ability code).
- [ ] **Step 4:** Run the `update-architecture-docs` skill (new edges: `npc-self-parse.mjs` -> `npc-area-heal.mjs`); add one sentence on the area-heal family; bump `module.json` `version` (patch) after re-reading `origin/main`'s; run the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add tools/audit-area-heals.mjs tests docs/architecture.md module.json
git commit -m "#1057: area-heal audit and ratchet, docs and version"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). An empyreal dragon with several wounded allies (and one enemy) in its Inspiring Presence aura uses Halo Pulse - Restoration: one heal roll in chat, each creature's regained HP in the log, the dragon's recharge shown; with only enemies wounded in the aura it does not offer Restoration; with more enemies than allies in the aura it can choose Repulsion, and failing creatures end outside the aura.

## Self-review

- Spec coverage: recognition and per-effect all-or-nothing (Task 1); ranking, drop of non-positive scores, counts in the summary, recharge/cost gates (Task 2); single-roll execution, per-recipient cap, skip of vanished recipients, recharge and announcement (Task 3); Repulsion via the push helper and save executor (Task 4); audit, ratchet, docs (Task 5).
- Deviations (planning-time): extends the `npcSelf` pipeline with an `areaHeal` family (no separate `npcAreaHeal` type) as in #1056; the fixture has 4 Halo Pulse rows, not the spec's six; Restriction is explicitly unmodeled; "each ally"-only heals are audited but not offered (no current ability needs them).
- Names consistent: `areaHeal`, `recognizeAreaHeal`, `auraRadiusFeet`, `auraCenterOf`, `resolveAreaHealRecipients`, `rankAreaHealEntries`, `applyNpcAreaHeal`, `auditAreaHeals`.
