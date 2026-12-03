# Spell-Derived Summoned Mounts (Phantom Mount) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The graveknight AI can use *Phantom Mount*: summon a steed whose statistics are derived from the graveknight's own (AC and saves 4 lower, one-third HP, Speed and fly by the heightened rank = half the graveknight's level), ride it (shared position, the mount's Speed, a Large footprint), be dismounted when it is destroyed, and be locked out for one hour after the steed is destroyed.

**Architecture:** Extend #983's summon pipeline. Pure derivation in `scripts/summon-derive.mjs`; a new summon shape `derivedMount` recognized in `scripts/npc-summon-parse.mjs` (it must run before the generic parser, which rejects the ability's leading stat line); the executor `applyMountSummon` beside `applyCreatureSummon` spawns a stock Large steed (a bestiary creature) through the existing `spawnSummonCreature` and overrides it with the derived values; mount rules live in `scripts/mount.mjs` (state flag, rider enlargement, speed effect, follower sync, dismount) and hook into the existing minion-defeat and combat-end cleanup. No change to the many `stepToward`-style executors: the rider **becomes a Large token with the mount's Speed**, so every existing pathfinder, footprint and speed read already does the right thing, and the mount token follows the rider.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 + PF2e 8.5 (BaseSpeed rule element, token size), Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-phantom-mount-design.md`

## Global Constraints

- **Ability text (fixture `tests/fixtures/npc-summon-audit.json`, two rows: Monster Core line ~986, Monster Core 2 line ~1575):** a leading stat line `HP 58; AC 27, Fort +17, Ref +15, Will +14` (the already-derived steed values -- used by tests as the oracle, never at runtime), then "The graveknight summons a supernatural mount, as @UUID[...Marvelous Mount] heightened to a rank equal to half the graveknight's level. Unlike marvelous mount, the steed's AC and saving throw bonuses are all 4 lower than the graveknight's, and the steed has one-third the graveknight's Hit Points (rounded down)." and "If the steed is destroyed, the graveknight must wait 1 hour before using this ability again." 3 actions, `arcane summon`. The recognizer reads the numbers (4, one-third, 1 hour) from the text with a closed structure; any other sentence -> `null`; a changed text disables the ability (edited-row tests); both rows must parse.
- **Derivation (`deriveMountStats({ summoner, spellRank }) -> stats`):** `spellRank = clamp(floor(summoner.level / 2), 2, 6)`; `hp = floor(summoner.hp.max / 3)`; `ac = summoner.ac - 4`; saves = `summoner.<save>.mod - 4` (modifiers of the prepared statistics at summon time); size `lg`; speeds by rank: 2 -> land 40; 3 -> land 40 + `walkOnWater`; 4 -> land 60 + `walkOnWater`; 5 -> land 60, fly 60, `walkOnWater`; 6 -> land 80, fly 80, `walkOnWater`. **The oracle test:** deriving from each real graveknight's own stats reproduces the printed `HP/AC/Fort/Ref/Will` header exactly (read the two graveknights' level/HP/AC/saves from the pf2e packs, `PF2E_DATA_PACKS_DIR`, into `tests/fixtures/phantom-mount-summoners.json`).
- **Steed actor:** spawn a stock Large animal from the bestiary as the base (first choice `Warhorse`; discover the pack/id in Task 3 and keep `{ pack, name }` in one constant `PHANTOM_MOUNT_BASE`), then through `applySummonAdjustments`' pattern update the temporary world actor: `system.attributes.hp.{max,value}`, `system.attributes.ac.value`, `system.saves.{fortitude,reflex,will}.value` (the NPC base-value fields -- discover and confirm they are the editable ones for a PF2e NPC, as `applySummonAdjustments` confirmed for `adjustment`), `system.traits.size.value = "lg"`, `system.movement.speeds` (land/fly), name `<Summoner>'s Phantom Steed`, traits `summoned`, `minion`; strike items are left but the mount is never commanded (see below).
- **Gates:** 3 actions; no live mount (`flags.pf2e-dungeon-crawl.mount` absent/stale); no lockout (`flags.pf2e-dungeon-crawl.mountLockoutUntil` on the summoner's actor is `<= game.time.worldTime`; unreadable clock -> treated as unlocked once per combat via a combat flag); a free 2x2 area adjacent to the summoner (use the module's occupancy test with the Large footprint); the summoner is not prone/unconscious/held. Derivation failure (missing stats) -> not offered.
- **Summary (deterministic):** `Summon a steed (rank 4, HP 19, AC 23, Speed 60, walks on water) and ride it`.
- **Mount state:** `flags.pf2e-dungeon-crawl.mount = { riderCombatantId, mountCombatantId, mountTokenId, riderOriginal: { width, height }, speedEffectId }` on the rider's actor **and** a `flags...mountOf = riderCombatantId` on the mount's combatant (the existing `minionOf` flag also set by `spawnSummonCreature`). One mount per rider.
- **Mounting:** after spawn, (1) enlarge the rider's token to the mount's footprint (`width/height` 2, original saved), (2) place both tokens on the same top-left square via `token.move({ x, y, action: "displace" })`, (3) create a module-tagged effect on the rider with PF2e `BaseSpeed` rule elements for land (and fly) equal to the mount's speeds (**discover** that `BaseSpeed` replaces rather than merges and how it interacts with the rider's own Speed; if it cannot lower or raise as needed, write `system.movement.speeds` directly with the original saved and restored -- record the choice in a comment), (4) announce.
- **Movement:** because the rider is now Large with the mount's Speed, the existing movement executors work unchanged; the mount token follows with a `updateToken` hook (`x`/`y` changed on a rider token whose actor has a `mount` flag -> `mountToken.move({ x, y, action: "displace" })`, GM client only, guarded against re-entry). The rider's own movement must **not** be blocked by the mount token: exclude the rider's mount combatant from `otherCombatantFootprints`, `movementBlockedEdges` occupancy and the overlap/pre-move checks (a `mountPartnerIds(combatant)` helper; discover each call site by reading those functions). Opponents' movement and targeting treat the mount as the minion combatant it is (it keeps its own AC and HP); attacks on either token resolve normally; area effects hit both when footprints overlap (no extra code).
- **No independent actions:** the mount never takes a turn and is never offered `commandMinion` (filter `mountOf` combatants out of the command vocabulary).
- **Dismount** (`dismount(combat, riderCombatant, reason)`): restore the rider's token size, remove the speed effect, clear both flags, place the rider on the mount's square if free else the nearest free square (existing `fallbackLanding`-style search), announce. Triggers: mount combatant defeated or deleted (through the existing minion-defeat hook at ~line 15833 and the dismissal path), the mount token deleted (`deleteToken`), the rider becoming `prone`/`unconscious`/`dying` (`createItem` condition hook), combat end (with the other summon cleanup), the rider defeated. A rider dismounted from a flying mount falls Prone (apply the `prone` condition; falling damage is left to the table and noted in a GM whisper).
- **Destruction:** when the mount is defeated (HP 0): remove its token after the defeat seam (the existing summon cleanup), dismount the rider, and write `mountLockoutUntil = worldTime + 3600` on the summoner's actor. The base spell's "destroyed if more than 10 damage at once" rule does **not** apply (overridden by the ability's own HP). Dismissal/combat end do not set a lockout.
- **Out of scope:** mounts for player characters, Command an Animal and full mounted-combat economy, independent companions. Walk-on-water is recorded on the actor (`flags...walkOnWater`) and in the summary only; the module has no water terrain costing.
- **Architecture impact:** new modules `scripts/summon-derive.mjs` and `scripts/mount.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.19 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- Level 8 gives rank 4 and level 12 rank 6; levels below 4 clamp to rank 2 and above 12 to rank 6; HP rounds down (Task 1 test).
- A mounted rider is never blocked by its own mount's square, but is still blocked by other creatures (Task 4 test).
- Destroying the mount mid-room dismounts the rider onto a free square (never onto a wall or another creature) and the 1-hour lockout blocks a re-summon until the game clock passes it (Task 5 test).
- A dismount leaves no leftovers: the rider's token size, speeds and flags are exactly as before mounting (Task 4/5 tests).
- A second Phantom Mount while one is live is not offered, and a combat that ends mounted cleans both tokens up (Task 3/5 tests).

---

### Task 1: Pure derivation and the oracle fixture

**Files:**
- Create: `scripts/summon-derive.mjs`, `tests/fixtures/phantom-mount-summoners.json`
- Test: `tests/summon-derive.test.mjs` (new)

**Interfaces:**
- `mountRankFor(level) -> number` (clamp 2..6), `speedsForRank(rank) -> { land: number, fly: number | null, walkOnWater: boolean }`, `deriveMountStats({ summoner: { level, hp: { max }, ac, fortitude, reflex, will }, spellRank = mountRankFor(summoner.level), offsets = { ac: -4, save: -4 }, hpDivisor = 3 }) -> { rank, level: summoner.level, size: "lg", hp: { max }, ac, saves: { fortitude, reflex, will }, speeds, walkOnWater, traits: ["summoned", "minion"] }`; throws `TypeError` on missing stats (the caller treats that as "not offered").
- `summonerStatsOf(actor) -> summoner | null` (reads prepared stats: `system.details.level.value`, `system.attributes.hp.max`, `system.attributes.ac.value`, `actor.saves.<x>.mod`), null when any is not a finite number.

- [x] **Step 1: Write failing tests**: rank table (level 4 -> 2, 6 -> 3, 8 -> 4, 10 -> 5, 12 -> 6, 20 -> 6, 1 -> 2); speeds per rank; HP floor (`175 -> 58`, `176 -> 58`, `177 -> 59`); the oracle: for each fixture summoner, derived `hp/ac/saves` equal the printed header values parsed from the real ability text; missing stat -> throws; `summonerStatsOf` for a fake actor and for one with a NaN save.
- [x] **Step 2: Run** `npx vitest run tests/summon-derive.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; read the two graveknights' real stats from the pf2e packs into the fixture (level, hp, ac, saves, the printed header string).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/summon-derive.mjs tests/summon-derive.test.mjs tests/fixtures/phantom-mount-summoners.json
git commit -m "#1069: derive a spell-derived mount's statistics from its summoner"
```

---

### Task 2: Recognition (`derivedMount` shape)

**Files:**
- Modify: `scripts/npc-summon-parse.mjs` (`parseUnsafe` -- call `recognizeDerivedMount(item)` **first**, before the `splitAbilityBlocks` rejections; `describeNpcSummon`), `tests/fixtures/npc-summon-audit.json` (the two Phantom Mount rows: `shape`, `reason` removed/updated per the file's convention), the coverage test that reads that fixture (`grep -ln npc-summon-audit tests`)
- Test: `tests/npc-summon-derived-mount-parse.test.mjs` (new)

**Interfaces:**
- `recognizeDerivedMount(item) -> { shape: "derivedMount", cost: 3, frequency: null, params: { spellSlug: "marvelous-mount", rankRule: "halfLevel", acOffset: -4, saveOffset: -4, hpDivisor: 3, lockoutSeconds: 3600, base: PHANTOM_MOUNT_BASE } } | null` (parses the numbers from the text; strips the leading stat line before matching sentences; `frequency` from the item).
- `describeNpcSummon` for `derivedMount` (with `{ stats }`): the Global Constraints summary.

- [x] **Step 1: Write failing tests**: both real rows parse with `acOffset: -4`, `hpDivisor: 3`, `lockoutSeconds: 3600`; edits -> `null` (offset 5, "one-half", "2 hours", an extra sentence, a missing lockout sentence, a different spell link); the generic parser still returns `null` for unrelated text; the audit fixture rows updated and its ratchet (`MIN` constants) raised by exactly 2.
- [x] **Step 2: Run** `npx vitest run tests/npc-summon-derived-mount-parse.test.mjs tests/npc-summon*.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/npc-summon*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-summon-parse.mjs tests
git commit -m "#1069: recognize Phantom Mount as a derived-mount summon"
```

---

### Task 3: Vocabulary gates and the summon executor

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (summon entries builder -- `grep -n "computeNpcSummonEntries"`; `executeNpcSummonCandidate` dispatch ~line 15936; new `applyMountSummon`), `scripts/npc-summon-vocabulary.mjs`/`agent-candidates.mjs` (carry the derived summary), `scripts/npc-summon.mjs` (`applyDerivedStats(actorId, stats)` beside `applySummonAdjustments`)
- Test: `tests/dungeon-combat-npc-summon-mount.test.mjs` (new)

**Interfaces:**
- Entry gates per Global Constraints (live mount, lockout, free 2x2 area, derivation) with `summary` from the derived stats.
- `applyMountSummon(combat, combatant, item, descriptor, candidate)`: derive; resolve the base creature (`PHANTOM_MOUNT_BASE` by pack index name); `spawnSummonCreature(..., { kind: "mount", persistsUntil: "untilSlainDismissed" })`; `applyDerivedStats`; `stripSummonLoot`; mount the rider (Task 4's `mountRider`); announce; return `{ performed: true, text, tone: "success", summonedCombatantId }`; any failure after spawn -> `removeSummonedCombatants` and a GM whisper "the summon failed -- no action spent" (as `applyCreatureSummon`), `{ performed: false }`.
- `applyDerivedStats(actorId, stats)`: the actor updates in Global Constraints (HP set to max), traits, name, flags `walkOnWater`.

- [ ] **Step 1: Discovery**: pick the base steed in the installed bestiary (Large animal, a name the pack index resolves) and confirm which NPC fields are the editable base values for AC/saves/speeds; record in comments.
- [ ] **Step 2: Write failing tests**: gates (live mount, lockout, no room, missing stats each not offered; offered otherwise); derived values applied to the spawned actor (spy `actor.update` payload: hp, ac, saves, size, speeds); rider mounting called once; failure after spawn cleans up and spends nothing; usage card and frequency handling as other summons.
- [ ] **Step 3: Run** `npx vitest run tests/dungeon-combat-npc-summon-mount.test.mjs`. Expected: FAIL.
- [ ] **Step 4: Implement** per Interfaces.
- [ ] **Step 5: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-summon*.test.mjs`. Expected: PASS.
- [ ] **Step 6: Commit**
```bash
git add scripts tests
git commit -m "#1069: summon the derived steed with gates and derived statistics"
```

---

### Task 4: Mount state, rider enlargement, speed effect and follower sync

**Files:**
- Create: `scripts/mount.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`otherCombatantFootprints`, `movementBlockedEdges` occupancy and the pre-move overlap check use `mountPartnerIds`), `scripts/module.mjs` (the `updateToken` follower hook), `scripts/agent-candidates.mjs`/`dungeon-combat.mjs` (exclude `mountOf` combatants from `commandMinion` vocabulary)
- Test: `tests/mount.test.mjs` (new), `tests/dungeon-combat-mount-movement.test.mjs` (new)

**Interfaces:**
- `mountRider(combat, rider, mountCombatant, stats) -> Promise<{ mounted: boolean, reason?: string }>`: per Global Constraints (enlarge, co-locate, speed effect, flags); fully reversible on failure (no partial state).
- `mountPartnerIds(combatant) -> string[]`: the combatant ids of its mount or rider (empty when unmounted), read from the flags.
- `syncMountToRider(combat, riderToken, changes)`: the hook body; moves the mount token when the rider's `x`/`y` changed, `displace`, re-entrancy guarded, ignores non-mounted tokens.

- [ ] **Step 1: Write failing tests**: `mountRider` enlarges, co-locates, creates the speed effect with the mount's land/fly speeds, writes both flags, is atomic on a failing update (nothing left changed); `mountPartnerIds` both directions; occupancy tests: the rider's footprints exclude its mount but still include another creature; `syncMountToRider` moves the mount on a rider move and ignores an unmounted token and a re-entrant call; the command vocabulary excludes the mount combatant.
- [ ] **Step 2: Run** `npx vitest run tests/mount.test.mjs tests/dungeon-combat-mount-movement.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (discover the `BaseSpeed` behavior and each occupancy call site as Global Constraints say).
- [ ] **Step 4: Run** `npx vitest run tests/mount*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1069: mounted rider takes the mount's footprint and Speed; the mount follows"
```

---

### Task 5: Dismount, destruction and lockout

**Files:**
- Modify: `scripts/mount.mjs` (`dismount`), `scripts/dungeon-combat.mjs` (the minion-defeat hook ~line 15833, the dismissal path, combat-end summon cleanup, the rider-defeat seam), `scripts/module.mjs` (`deleteToken`, condition `createItem` hook for `prone`/`unconscious`/`dying` on a rider)
- Test: `tests/mount.test.mjs` (extend), `tests/dungeon-combat-mount-destruction.test.mjs` (new)

**Interfaces:**
- `dismount(combat, rider, { reason, landing = nearestFreeSquare }) -> Promise<{ dismounted: boolean }>`: per Global Constraints; idempotent (a second call is a no-op); a flying mount (`speeds.fly` > 0 and the mount token elevated -- or simply `speeds.fly`) -> `prone` condition + GM whisper about falling.
- `onMountDestroyed(combat, mountCombatant)`: dismount, write `mountLockoutUntil = now + descriptor lockoutSeconds` (`3600` from the stored flag param on the mount's summon record), token removal via the existing cleanup.
- Lockout read helper `mountLockoutActive(actor, now) -> boolean`.

- [ ] **Step 1: Write failing tests**: destruction dismounts to a free square (the mount's own square free after removal; blocked -> nearest free), restores size/speeds/flags exactly (deep-equal to the pre-mount snapshot), writes the 3600 s lockout; the vocabulary gate offers the ability again only after `worldTime` passes the lockout; dismissal and combat end dismount without a lockout; a prone/unconscious rider dismounts; a deleted mount token dismounts; flying mount -> prone; double dismount is a no-op.
- [ ] **Step 2: Run** `npx vitest run tests/mount.test.mjs tests/dungeon-combat-mount-destruction.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/mount*.test.mjs tests/dungeon-combat*.test.mjs tests/npc-summon*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1069: dismount on destruction, prone/unconscious and combat end; one-hour lockout"
```

---

### Task 6: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new modules `summon-derive.mjs`, `mount.mjs` and their importers); add one sentence on spell-derived summons and the mount model (rider enlarged, mount follows).
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1069: docs and version for Phantom Mount"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A graveknight uses Phantom Mount: a Large steed appears beside it, the graveknight's token becomes Large on the steed's square, and the steed's sheet shows the derived AC/saves/HP (matching the ability's printed header). On its next turns the graveknight Strides at the steed's Speed across the room with the steed under it and is not blocked by its own mount; another creature still blocks it. Destroying the steed dismounts the graveknight (its token returns to normal size and Speed) and the ability is not offered again for an hour of game time; ending combat while mounted removes the steed cleanly.

## Self-review

- Spec coverage: derivation with the rank/speed table and bounds (Task 1); recognition and all-or-nothing (Task 2); gates, derived actor, minion integration (Task 3); mount rules -- shared position, Speed, Large footprint, targeting, no independent actions (Task 4); dismount and destruction with lockout (Task 5); error handling (derivation errors, no room, removed mount token, unavailable clock) in Tasks 3-5; docs (Task 6).
- Deviations (planning-time): instead of wrapping each movement executor, the rider is enlarged and given the mount's Speed so all existing movement code applies, and the mount token follows via a hook; the stock steed is a bestiary Large animal (discovered in Task 3), not a bespoke module template actor; walk-on-water is recorded, not costed; falling damage for a flying mount is left to the table (GM whisper) while the rider is made Prone.
- Names consistent: `derivedMount`, `deriveMountStats`, `mountRankFor`, `speedsForRank`, `summonerStatsOf`, `PHANTOM_MOUNT_BASE`, `applyMountSummon`, `applyDerivedStats`, `mountRider`, `mountPartnerIds`, `syncMountToRider`, `dismount`, `onMountDestroyed`, `mountLockoutActive`, `mountLockoutUntil`.
