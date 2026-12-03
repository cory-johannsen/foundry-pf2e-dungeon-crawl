# Corpse-Targeting Damage and Save Abilities Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The AI can use three corpse-targeting abilities: **Necro Puppeteer** (move an undead/dying/corpse subject 30 ft, then a 10-ft void emanation basic Reflex), **Font of Death** (infuse a corpse that died within 24 h, later release it as a 15-ft void burst basic Fortitude), and **Ravenous Repast** (jaws Strike a holy level 15+ corpse dead under a minute, flat DC 5, transform the husk into a ravener).

**Architecture:** Same `npcSelf` pipeline and #982/#1062 corpse records. A new pure recognizer `scripts/npc-corpse-targeting-parse.mjs` yields three families (`corpseMoveBlast`, `corpseInfuse` with its synthetic `corpseRelease` follow-up, `corpseStrikeTransform`); one shared point-centered area-save executor (`executePointAreaSave`) built from the existing `rollNpcAbilitySave` + `applyBasicSaveDamage` helpers; a small `scripts/combatant-transform.mjs` for the actor swap; state flags `infusedCorpse` (actor) and the existing corpse `consumedBy`.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 + PF2e, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-corpse-targeting-abilities-design.md`

## Global Constraints

- **Texts are variant-heavy (fixture `tests/fixtures/npc-corpse-audit.json`, rows at lines ~116-120 and ~143-144):** Font of Death damage is `10d8 / 10d10 / 10d12 / 11d12` with DCs 32/36/40/41 and wording differences ("damage energy", "save" suffix, `@Template[burst|...]` vs `@Template[type:burst|...]`); Necro Puppeteer is `6d8 / 8d8` DC 32/43 with `@Template[type:emanation|distance:10]`. The recognizer is a closed-structure regex with **numbers read from the text** (formula, DC, feet, save), never hard-coded; any sentence outside the closed structure -> `null` (all-or-nothing); a changed compendium text disables its definition (test with an edited row).
- **Ravenous Repast text is not in the repo fixtures:** Task 1 reads the ravener husk's real item from the pf2e packs (`PF2E_DATA_PACKS_DIR`), commits it to `tests/fixtures/npc-corpse-targeting-slice.json` and writes the recognizer against it (spec: "makes a jaws Strike against a deceased creature dead no longer than 1 minute, was holy, at least level 15 in life; flat check DC 5; transform back into a ravener with 1 HP in their soul ward"; 3 actions, divine, frequency once per day).
- **Necro Puppeteer:** 2 actions; subject = an undead creature (any side, trait `undead`), a dying creature (`dying` condition value > 0), or a corpse token with a #982 record, **visible** (`hasLineOfSight`) and within 60 ft; the dragon is never a subject. Destination: the straight-line square up to 30 ft (fewer if blocked: walls via the module's collision test; none legal -> not offered) maximizing `enemies - allies` in the 10-ft emanation; the model chooses among the best three. Execute: move the subject (creature token: `token.update({x,y}, { teleport: true })`; a corpse: the same update, which is the record's position by #982's rule), then the point-area save centered on the destination's footprint. **The subject is not damaged by its own wave** (planning-time rule from the spec's default); allies in the emanation are affected as written and counted against the ranking.
- **Font of Death:** 3 actions, touch (reach); subject = a corpse record within the giant's reach with `now - diedAtWorldTime <= 86400`, any creature that died counts (the text says "a creature that died in the past 24 hours"), so non-flesh corpses are allowed: pass a new option `allowNonFlesh: true` to `corpsesNear` (default false so #982 callers are unchanged; test with an undead corpse), not already infused, and the giant has no `infusedCorpse`. Write `flags.pf2e-dungeon-crawl.infusedCorpse = { tokenId, infusedAt, expiresAt: infusedAt + 3600 }` (game clock) and mark the corpse token with a module flag + tint-free marker (a `flags.pf2e-dungeon-crawl.infusedBy = <actor uuid>` on the token and a chat announcement; no new art/asset). The release entry (`family: "corpseRelease"`, synthetic, the Font of Death item's id, 1 action, any distance) is offered while the infusion is unexpired, the corpse token still exists on the scene, and the burst would hit at least one enemy (ranking `enemies - allies`, offered only if score > 0, else nothing). Release: the point-area save at the corpse's position (15-ft burst, formula/DC/save from the parsed text), then clear `infusedCorpse` and the token flag. Expiry/cleanup: lazily at every read (`now >= expiresAt` -> cleared, the lock ends), at combat end, when the corpse token is deleted (the read finds no token), and when the giant is defeated.
- **Ravenous Repast:** eligibility = corpse record within the husk's reach, `now - diedAtWorldTime <= 60`, record `traits` includes `holy`, record `level >= 15`, once per day (the existing frequency store, `descriptor.frequency`), 3 actions, not consumed by this actor. Execute: a jaws Strike against the corpse -- **no existing executor attacks a non-living token**, so roll the attack through the standard Strike path against the corpse token's AC when its actor still exists (`token.actor.armorClass.value`), else a derived standard AC from the record's level (GM Core standard AC table, one constant table in `npc-corpse-targeting-parse.mjs`) and report hit/miss; then the flat check `new Roll("1d20")` (success on total >= 5, DC 5 flat); on success `transformCombatant(combat, combatant, "Ravener")`; always `markConsumed` and spend the action/frequency (a failed flat check still spends them, per spec). Hit/miss of the Strike does not gate the flat check (spec text: "makes a jaws Strike ... attempts a flat check").
- **Transform helper (`scripts/combatant-transform.mjs`):** `transformCombatant(combat, combatant, actorName, { note })`: look up the ravener by name in the pf2e bestiary packs (`game.packs` index lookup, first exact name match; failure -> `{ transformed: false, reason }`, GM warning, nothing changed); import it as a world actor if absent (name-keyed, reuse an existing world copy); update the token document (`actorId`, `actorLink: false` stays) and the combatant (`actorId`) keeping `id`, `initiative`, `tokenId`, position; copy nothing from the husk; create an effect/note "1 Hit Point in their soul ward" (a module-tagged effect with that text; HP of the ravener actor itself is not changed by the module). Combat-flag agent state keyed by combatant id (turn state, recharge store) is preserved because the combatant id is unchanged.
- **Vocabulary summaries (deterministic):** "moves a corpse 30 ft and blasts 6d8 void in 10 ft (~2 enemies, 0 allies)"; "infuse a fresh corpse"; "release the infused corpse: 10d8 void burst (~3 enemies)"; "feed on a holy corpse and attempt to become a ravener (flat DC 5)".
- **Point-area save (`executePointAreaSave(combat, combatant, item, { center, shape: "emanation" | "burst", feet, formula, save, dc, damageType, exclude })`):** creatures whose footprint is within the shape of `center` (Chebyshev squares, edge to edge, as `creaturesInEmanation`; line of effect from the center point for a burst is **not** required for an emanation/burst per PF2e unless a wall blocks -- use `hasLineOfSight(combat, centerToken-like, target)` for burst/emanation as the module's other area executors do), excluding `exclude` ids and defeated combatants; one damage roll (`DamageRoll`, posted) and per creature `rollNpcAbilitySave` -> `applyBasicSaveDamage(roll, outcome, creature)` -> `applyDefeatIfReducedToZero`; a missing save result -> GM line "resolve by hand"; one creature's failure never stops the rest; returns per-creature results `{ targetId, text, tone }` like `executeStrikeWithAreaSave`.
- Error handling per spec: corpse record missing/consumed -> not offered; destination blocked -> nearest legal square else not offered; infusion lost (token deleted) -> cleared with a debug line; actor swap failure -> transformation skipped with GM warning, the Strike still reported.
- **Out of scope:** #1062/#1064 corpse abilities, general transformation beyond this helper.
- **Architecture impact:** new modules `scripts/npc-corpse-targeting-parse.mjs` and `scripts/combatant-transform.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.16 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A corpse 24 h + 1 s old, an already-infused corpse, or a second Font of Death while one is infused is never offered (Task 3 test).
- An infusion whose hour has elapsed, whose corpse token was deleted, or after the giant is defeated is cleared and never offered for release (Task 3 test).
- A release burst that would hit only allies (or nothing) is never offered (Task 3 test).
- Ravenous Repast against a non-holy, level-14, or 61-second-old corpse is never offered, and a second use the same day is blocked (Task 4 test).
- When the ravener lookup fails the Strike is still reported, the GM is told and the combatant is unchanged (Task 4/5 test).
- The Necro Puppeteer subject itself takes no wave damage and a subject that is the dragon's ally undead is still a legal subject (Task 2 test).

---

### Task 1: Recognition (three families) and the Ravenous Repast fixture

**Files:**
- Create: `scripts/npc-corpse-targeting-parse.mjs`, `tests/fixtures/npc-corpse-targeting-slice.json`
- Modify: `scripts/npc-self-parse.mjs` (call site before the corpse-word screens at lines ~109/188/311), `tests/npc-corpse-coverage.test.mjs` (line ~31: remove `Necro Puppeteer`, `Ravenous Repast`, `Font of Death` from the "never offered" list; add them to the ratchet counts)
- Test: `tests/npc-corpse-targeting-parse.test.mjs` (new)

**Interfaces:**
- `recognizeCorpseTargeting(item, helpers) -> { family: "corpseMoveBlast", params: { rangeFeet: 60, moveFeet: 30, area: { shape: "emanation", feet: 10 }, formula, damageType: "void", save: "reflex", dc } } | { family: "corpseInfuse", params: { windowSeconds: 86400, releaseWindowSeconds: 3600, area: { shape: "burst", feet: 15 }, formula, damageType: "void", save: "fortitude", dc } } | { family: "corpseStrikeTransform", params: { windowSeconds: 60, minLevel: 15, requiredTrait: "holy", flatDc: 5, strike: "jaws", transformInto: "Ravener" } } | null` (helpers injected as in #1056/#1057).
- Fixture: the real ravener husk item(s) read from the packs plus the Font of Death / Necro Puppeteer rows copied from `npc-corpse-audit.json` (so this test does not depend on the audit file's later edits).
- `describeNpcSelfAbility` entries for the three families and `corpseRelease`.

- [x] **Step 1: Write failing tests**: every Font of Death row (five variants) parses with its own formula/DC/feet (e.g. `10d12`, DC 40; `@Template[burst|distance:15]` and `[type:burst|distance:15]` both); every Necro Puppeteer row (`6d8`/DC 32 and `8d8`/DC 43); the Ravenous Repast row(s); rejections from edited rows: a changed window (`48 hours`), an extra sentence, a second `@Damage`, a different template shape, `descriptor` for the ravener missing the flat-check sentence.
- [x] **Step 2: Run** `npx vitest run tests/npc-corpse-targeting-parse.test.mjs tests/npc-corpse-coverage.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** the recognizer and wiring; update the coverage test's lists and ratchet.
- [x] **Step 4: Run** `npx vitest run tests/npc-corpse-targeting-parse.test.mjs tests/npc-corpse*.test.mjs tests/npc-self-parse*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-corpse-targeting-parse.mjs scripts/npc-self-parse.mjs tests
git commit -m "#1063: recognize Necro Puppeteer, Font of Death and Ravenous Repast"
```

---

### Task 2: Shared point-area save and Necro Puppeteer

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (npcSelf builder corpse branch ~line 6125; dispatch ~line 15167; new `executePointAreaSave`, `creaturesInShapeAt`, `applyNpcCorpseMoveBlast`), `scripts/corpses.mjs` (`corpsesNear` option `allowNonFlesh`, `range` helper if needed)
- Test: `tests/dungeon-combat-point-area-save.test.mjs` (new), `tests/dungeon-combat-npc-corpse-puppeteer.test.mjs` (new)

**Interfaces:**
- `creaturesInShapeAt(combat, center, { shape, feet, exclude = [] }) -> Combatant[]` and `executePointAreaSave` per Global Constraints; `center` = `{ x, y, width: 1, height: 1 }` (a token-like point).
- Necro Puppeteer vocabulary: `resolvePuppeteerSubjects(combat, combatant, params) -> [{ subject: { kind: "undead"|"dying"|"corpse", id }, destination: {x,y}, enemies, allies, score }]`, top 3 by `score` then distance; entries `{ family: "corpseMoveBlast", targetId: subject.id, summary }`; executor `applyNpcCorpseMoveBlast` re-resolves, moves (teleport), runs the point-area save with `exclude: [subject id]`, announces, returns per-creature results.

- [x] **Step 1: Write failing tests**: `creaturesInShapeAt` (10-ft emanation / 15-ft burst boundaries, excluded and defeated omitted, LOS block); `executePointAreaSave` (one damage roll for three creatures, basic-save halving via `applyBasicSaveDamage`, a missing save result gives a GM line, one creature's throw does not stop others); puppeteer subject legality (undead ally ok, dying ok, corpse ok, living healthy no, dragon itself no, 61 ft no, no LOS no), destination ranking prefers 2 enemies/0 allies over 1/1, blocked path shortens, none legal -> nothing, the subject takes no damage, a corpse's token position updated, a stale subject at execution -> `performed: false`.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-point-area-save.test.mjs tests/dungeon-combat-npc-corpse-puppeteer.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-corpse*.test.mjs tests/corpses*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1063: point-centered area save and Necro Puppeteer"
```

---

### Task 3: Font of Death (infuse, release, expiry)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (builder: infuse entries per eligible corpse and the synthetic release entry; executors `applyNpcInfuseCorpse`, `applyNpcReleaseCorpse`; `readInfusedCorpse(actor, scene)` lazy-expiry reader; combat-end and defeat cleanup), `scripts/agent-candidates.mjs` (validator accepts the synthetic `corpseRelease` slug for the Font of Death item id; rank release first)
- Test: `tests/dungeon-combat-npc-corpse-font.test.mjs` (new)

**Interfaces:**
- `readInfusedCorpse(actor, scene, now) -> { tokenId, infusedAt, expiresAt } | null`: returns `null` and clears the flag (best effort) when expired or the token no longer exists on `scene`.
- Infuse entry per corpse within reach, window 24 h, no existing valid infusion; executor writes the actor flag and token flag, announces, `markConsumed` is **not** used (the infusion lock, not `consumedBy`, prevents reuse; a corpse may be re-infused after release? no -- a released corpse gets `markConsumed(<actor>:font-of-death)` at release so it cannot be infused again).
- Release entry: built when `readInfusedCorpse` is valid and `enemies - allies > 0` in the 15-ft burst around the corpse token; executor runs `executePointAreaSave` centered on the corpse, clears the actor and token flags, marks the corpse consumed.

- [x] **Step 1: Write failing tests**: the Review Focus cases (24 h boundary, already infused, second infusion locked, expiry at 3600 s, token deleted, defeat/combat-end cleanup); release not offered at score <= 0; release executes the burst with the parsed formula/DC and clears state; stale corpse at release (moved off-scene) -> cleared, `performed: false`; infuse of a non-flesh (undead) corpse allowed.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-corpse-font.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/agent-candidates*.test.mjs tests/npc-corpse*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1063: Font of Death infusion, release and expiry"
```

---

### Task 4: Ravenous Repast (Strike, flat check)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (builder: eligibility via corpses; executor `applyNpcCorpseStrikeTransform`, the corpse-AC helper `corpseArmorClass(token, record)`), `scripts/npc-corpse-targeting-parse.mjs` (the standard-AC-by-level table)
- Test: `tests/dungeon-combat-npc-corpse-repast.test.mjs` (new)

**Interfaces:**
- `corpseArmorClass(token, record) -> number`: `token.actor?.armorClass?.value` when the actor exists, else the GM Core standard AC for `record.level` (table constant, levels -1..24 verified against GM Core's Building Creatures table; the test asserts a few anchor values, e.g. level 15 -> 36).
- Executor: re-validate (window, holy, level, not consumed, frequency); roll the jaws Strike's attack bonus from the husk's strike action (`npcStrikeActions(actor, "jaws", gridDistanceFt)`) vs the corpse AC (a plain d20 + modifier roll posted to chat; the module's Strike executor cannot target a non-combatant corpse -- implement as a small direct roll helper, not a new Strike path); flat check `1d20 >= 5`; on success `transformCombatant`; always `markConsumed` and spend the frequency use (existing post-success path of `executeNpcSelfCandidate`); result text lists hit/miss, flat check, transformation.

- [ ] **Step 1: Write failing tests**: eligibility gates (holy, level 15 vs 14, 60 s vs 61 s, once-per-day spent, consumed); executor: flat roll 4 fails (no transform, consumed, frequency spent), 5 succeeds (transform called with `"Ravener"`), Strike hit/miss reported independent of the flat check; `corpseArmorClass` for an existing actor and for a missing one; transform failure reported as GM note.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-corpse-repast.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces.
- [ ] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-corpse*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1063: Ravenous Repast strike and flat check"
```

---

### Task 5: The combatant transform helper

**Files:**
- Create: `scripts/combatant-transform.mjs`
- Test: `tests/combatant-transform.test.mjs` (new)

**Interfaces:**
- `transformCombatant(combat, combatant, actorName, { note = "" } = {}, deps = {}) -> Promise<{ transformed: boolean, reason?: string, actor?: Actor }>` per Global Constraints; `deps` injects `findActor(name)`, `importActor(pack, id)` and `ui.notifications.warn` for tests. Preserves combatant id, initiative, token position; updates `token.actorId` and the combatant's `actorId`; adds the soul-ward note effect (module-tagged so combat-end cleanup removes it); returns `{ transformed: false, reason }` without side effects on lookup failure.

- [ ] **Step 1: Write failing tests** (mock documents): swap keeps ids/initiative/position and updates `actorId`; a world actor already present is reused (no second import); a missing compendium entry -> `transformed: false`, nothing updated, GM warned; the note effect created; a thrown `token.update` is reported and leaves no partial state (the combatant update is attempted second and rolled back on failure).
- [ ] **Step 2: Run** `npx vitest run tests/combatant-transform.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces; wire Task 4's executor to call it.
- [ ] **Step 4: Run** `npx vitest run tests/combatant-transform.test.mjs tests/dungeon-combat-npc-corpse-repast.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts/combatant-transform.mjs tests/combatant-transform.test.mjs scripts/dungeon-combat.mjs
git commit -m "#1063: combatant actor-swap helper for Ravenous Repast"
```

---

### Task 6: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new modules `npc-corpse-targeting-parse.mjs`, `combatant-transform.mjs` and their importers); add one sentence on the corpse-targeting families and the point-area save.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1063: docs and version for corpse-targeting abilities"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A resurrection dragon hurls a corpse 30 ft into a cluster of PCs: the token moves, the 10-ft void wave prompts Reflex saves for everyone in it (not the corpse). A tomb giant touches a fresh corpse (infusion noted in chat), and on its next turn releases it from any distance: a 15-ft void burst around the corpse with Fortitude saves; an hour later (or after combat) an unreleased infusion is gone and Font of Death is offered again. A ravener husk strikes a holy level-15+ corpse killed seconds ago, rolls the flat check, and on success its token becomes a ravener in place (same initiative slot and position).

## Self-review

- Spec coverage: the three abilities with their gates, ranking, execution and error handling (Tasks 1-5); expiry and token-deletion handling (Task 3); transform helper (Task 5); fixtures and changed-text disabling (Task 1); live verification listed.
- Deviations (planning-time): Ravenous Repast's text is not in the repo's audit fixture, so Task 1 reads it from the packs; the Necro Puppeteer subject is not damaged by its own wave (spec default); the corpse AC derivation uses the corpse actor's AC when present, else a GM Core standard-AC table keyed by the record's level; the Strike against a corpse is a direct attack roll helper rather than the module's Strike executor (which needs a live combatant target); Font of Death's non-flesh corpses are allowed via an opt-in `corpsesNear` option so #982's callers are unchanged.
- Names consistent: `corpseMoveBlast`, `corpseInfuse`, `corpseRelease`, `corpseStrikeTransform`, `infusedCorpse`, `executePointAreaSave`, `creaturesInShapeAt`, `readInfusedCorpse`, `corpseArmorClass`, `transformCombatant`.
