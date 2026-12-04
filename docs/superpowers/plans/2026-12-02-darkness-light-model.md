# General Darkness and Light Handling Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** Add a light model (how bright is a point; is the light or darkness magical and of what rank), a per-observer visibility calculation (clear / concealed / hidden) from PF2e's light and darkness rules, and use it in the module's **own actions only**: the #616 detection matrix, AI targeting, module attack executors (DC 5 / DC 11 flat checks) and light facts on AI movement candidates. GMs place areas with Foundry's native ambient lights (negative luminosity = darkness) plus two module flags (Magical, Rank).

**Architecture:** New pure `scripts/light-model.mjs` (`lightAt`, `visibilityOf`, `sensesOf`) with a thin Foundry adapter (`readLightSources(scene)`) that reads `scene.lights`, the baseline `scene.environment.darknessLevel` and darkness/light spell Regions (via the origin flags #1422's Task 0 documents); `findMagicalDarknessAt` (#1422, `scripts/magical-darkness.mjs`) becomes a thin wrapper over the model; `scripts/module.mjs` adds the ambient-light sheet render hook and the `lightAffectsVisibility` world setting; `dungeon-combat.mjs` and `agent-candidates.mjs` consume visibility.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 (`AmbientLight` documents, `renderAmbientLightConfig`), PF2e 8.5.0, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-02-darkness-light-model-design.md`

## Global Constraints

- **Hard dependency:** #1422's plan must be merged and implemented first (this plan extends `scripts/magical-darkness.mjs` / `findMagicalDarknessAt` and reads `docs/superpowers/notes/2026-12-02-darkness-area-origin-flags.md`). **If either is missing at implementation time, stop and report; do not recreate them.**
- **Existing facts (verified):** `DETECTION = { UNNOTICED, UNDETECTED, HIDDEN, OBSERVED }` and the matrix shape `{ [sneakerCombatantId]: { [hostileCombatantId]: state } }` live in `scripts/stealth-detection.mjs` (pure, no Foundry imports; a pair absent from the matrix is observed); `buildMovementCandidates({ opponents, hazard, hasRangedOrReach })` in `agent-candidates.mjs` returns **posture-based** stride candidates `{ id: "stride:approach:<id>", type: "stride", posture, targetId, cost, summary }` (there is **no destination square at candidate time** -- `strideByPosture` resolves it later); `buildStrikeCandidates` and `targetable` filtering use `target.hasLineOfSight !== false`; the decision prompt in `tools/agent-service/providers/litellm.mjs` serializes `context` (candidates included) as generic JSON, so **new candidate fields reach the model with no `tools/agent-service/` change**; `scripts/dungeon-combat.mjs` imports detection states (`DETECTION`, `sensesAntagonizer`) and runs module attack executors that do not roll concealed/hidden flat checks today.
- **Light model (`lightAt(sources, point) -> { level: "bright"|"dim"|"dark", magical: boolean, rank: number|null }`, pure):** source shape `{ kind: "baseline"|"light"|"darkness", center?, brightRadius?, dimRadius?, magical, rank }` (Foundry ambient light: luminosity > 0 is `light`, < 0 is `darkness`; radii from `config.bright`/`config.dim` converted to the same units as `point`); sources the adapter cannot interpret are skipped and logged. Combination: brightest applicable source wins, subject to: **non-magical light never shines inside magical darkness; magical light shines there only if its rank is strictly higher than the darkness's rank; non-magical darkness is overcome by any light.** A point in no source falls back to the baseline (scene darkness: `darknessLevel` >= 0.75 -> `dark`, >= 0.25 -> `dim`, else `bright`; **#1459 will feed this baseline later -- keep the thresholds as named constants**). Verify all rule wording against Player Core before coding and quote the pages in a code comment.
- **Visibility (`visibilityOf({ observerSenses, observerLight, targetLight }) -> "clear"|"concealed"|"hidden"`, pure):** target in dim light -> `concealed` unless the observer has darkvision, greater darkvision, low-light vision or a precise non-visual sense; target in darkness -> `hidden` unless the observer has a precise non-visual sense or **non-defeated** darkvision (magical darkness defeats normal darkvision unless the rules' rank exception applies; greater darkvision is never defeated); an observer standing in darkness with no way to see is treated as blinded -> every target `hidden`; otherwise `clear`. `sensesOf(actor) -> { darkvision, greaterDarkvision, lowLight, preciseNonVisual }` reads `actor.system.perception.senses` (a missing/odd shape -> all false; precise non-visual = senses whose acuity is `precise` and type is not `vision`). **Visibility is per observer, never a token condition.**
- **GM placement:** a `renderAmbientLightConfig` hook (in `module.mjs`) injects **Magical** (checkbox) and **Rank** (number, shown only when Magical is ticked) fields stored as flags `pf2e-dungeon-crawl.magical` and `pf2e-dungeon-crawl.rank` on the light; no flags = non-magical; malformed flag = non-magical; invalid rank -> `null` = lowest. Spell Regions normalize into the same source shape (rank from the origin spell, magical true).
- **`findMagicalDarknessAt` wrapper:** returns the **same `{ name, rank, dc, remove }`** as #1422 for spell-Region darkness (DC and `remove` still come from #1422's origin logic) and additionally recognizes a native ambient light flagged magical with negative luminosity (`dc: null`, `remove` deletes the light document); **Overwhelming Light behavior must not change** -- run #1422's existing tests unchanged.
- **Where it applies (module actions only; players' own rolls are never intercepted):** (1) **Detection matrix:** `hidden` / `concealed` are additional inputs that map to the existing states (concealed -> still targetable, flat check; hidden -> treated as `DETECTION.HIDDEN` for that observer) without altering the matrix's own Seek/undetected rules; (2) **module attack executors:** concealed target -> DC 5 flat check, hidden -> DC 11 flat check, before the module-run attack; a failed check = miss (no damage) reported in chat in the style of existing roll notes; a failed roll *mechanism* is reported to the GM and the attack proceeds as it would without the check; (3) **AI targeting:** a target `hidden` to the acting NPC is dropped from the candidate list like other hidden states; (4) **AI movement candidates:** carry `light` (level of the mover's current square), `magical`, and per-opponent `foeLight` / `myViewOfFoe` / `foeViewOfMe` as plain facts, **information only, no scoring rule, penalty or override**. Because stride candidates are posture-based (spec says "destination candidate"), the facts describe the mover's **current square and each target opponent's square** and the `summary` gains a short suffix only when a fact is non-trivial (e.g. " (target is in magical darkness)"); record this deviation in the PR. **No `tools/agent-service/` change is needed (candidate JSON is generic), so no container rebuild and no `ops` ticket**; if review wants prompt wording, that is a separate ticket.
- **Setting:** world setting `lightAffectsVisibility` (Boolean, default `true`, `config: true`, localized name/hint); when off `visibilityOf` returns `clear` everywhere (check inside the single `visibilityBetween(combat, observerToken, targetToken)` adapter entry point used by every consumer) and candidates carry **no** light fields.
- **Errors:** unreadable scene/token/actor -> `clear` + a log line, nothing applied; every consumer wraps the adapter call so a throw degrades to `clear`.
- **Out of scope:** players' own rolls, the dazzled condition, token vision rendering/Foundry vision config, players counteracting darkness, any AI rule steering movement by light, time-of-day lighting (#1459).
- **Architecture impact:** new `scripts/light-model.mjs` imported by `dungeon-combat.mjs`, `agent-candidates.mjs` (pure parts only), `magical-darkness.mjs` and `module.mjs` -- run the `update-architecture-docs` skill in the same PR (Task 4). Keep `light-model.mjs`'s pure functions free of Foundry globals; put the adapter in the same file below a clear divider or in `scripts/light-adapter.mjs` (decide at implementation; if split, list both in the docs).
- **Deployment impact:** none beyond Foundry's normal module reload (module code, `lang/`; **no `tools/agent-service/` change** per the finding above).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.50 when this plan was written; recheck; this is a larger feature, so a minor bump is acceptable if the owner prefers -- default patch). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A point inside magical darkness lit by a **non-magical** torch stays dark, and by magical light of **equal** rank stays dark (only strictly higher shines) (Task 1 test).
- An observer with normal darkvision vs rank-4 magical darkness sees `hidden`; greater darkvision sees `clear` (Task 1 test).
- A blinded-in-darkness observer reads every target `hidden`; with the setting off everything reads `clear` and candidates carry no light fields (Tasks 1 and 3 tests).
- A malformed `magical`/`rank` flag, an uninterpretable light source or an actor with no `perception.senses` never throws and degrades to non-magical / skipped / all-false (Tasks 1-2 tests).
- A concealed-target attack failing its DC 5 check deals no damage and says so in chat; a roll that errors does not block the attack (Task 3 test).

---

### Task 1: Pure light and visibility model

**Files:**
- Create: `scripts/light-model.mjs`
- Test: `tests/light-model.test.mjs` (new)

**Interfaces:**
- Produces `lightAt`, `visibilityOf`, `sensesOf`, `BASELINE_THRESHOLDS`, `normalizeLightFlags(flags) -> { magical, rank }`.

- [x] **Step 1: Write failing tests**: `lightAt` for each source kind alone, overlapping sources, non-magical light in magical darkness (does not shine), magical light of higher/equal/lower rank, baseline thresholds, points outside every source; `visibilityOf` dim and dark targets with and without low-light, darkvision, greater darkvision, precise non-visual; magical-darkness vs darkvision/greater darkvision; the blinded observer; clear cases; `sensesOf` per sense and none; `normalizeLightFlags` malformed -> non-magical, invalid rank -> `null`.
- [x] **Step 2: Run** `npx vitest run tests/light-model.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints (quote the Player Core wording in comments).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1424: pure light and visibility model"
```

---

### Task 2: Adapter, ambient-light flags and `findMagicalDarknessAt` wrapper

**Files:**
- Modify: `scripts/light-model.mjs` (or create `scripts/light-adapter.mjs`) for `readLightSources(scene)` and `visibilityBetween(combat, observer, target)`; `scripts/magical-darkness.mjs` (wrapper); `scripts/module.mjs` (render hook, setting); `lang/en.json`
- Test: `tests/light-adapter.test.mjs` (new), `tests/magical-darkness.test.mjs` (extend; **existing #1422 tests unchanged**)

**Interfaces:**
- `readLightSources(scene) -> source[]`, `visibilityBetween(combat, observerToken, targetToken) -> "clear"|"concealed"|"hidden"` (honors the setting; never throws), `lightFactsFor(scene, token) -> { light, magical }`.

- [x] **Step 1: Write failing tests (stub scene)**: ambient lights with positive/negative luminosity become `light`/`darkness` sources; flags read through `normalizeLightFlags`; a spell Region darkness (shape from #1422's note) normalizes with its rank; an uninterpretable source is skipped and logged; `visibilityBetween` returns `clear` with the setting off and on any thrown read; `findMagicalDarknessAt` regression (same outputs as #1422 for spell Regions) plus the flagged-light case (`dc: null`); the render hook injects Magical/Rank fields and persists flags (stub the sheet HTML).
- [x] **Step 2: Run** `npx vitest run tests/light-adapter.test.mjs tests/magical-darkness.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Global Constraints and #1422's origin-flags note.
- [x] **Step 4: Run** `npx vitest run tests/light*.test.mjs tests/magical-darkness.test.mjs tests/npc-reaction-overwhelming-light-wiring.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1424: light adapter, ambient-light flags and darkness wrapper"
```

---

### Task 3: Consumers (detection, attacks, targeting, candidates)

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (detection inputs, attack-executor flat checks, targeting filter), `scripts/agent-candidates.mjs` (light fields on movement candidates; pure helper accepting precomputed facts so the file stays Foundry-free), `lang/en.json`
- Test: `tests/dungeon-combat-light.test.mjs` (new), `tests/agent-candidates*.test.mjs` (extend), `tests/stealth-detection*.test.mjs` (extend)

**Interfaces:**
- Consumes: Task 2's `visibilityBetween`, `lightFactsFor`. Produces `flatCheckDcFor(visibility) -> 5 | 11 | null` (pure) and `withLightFacts(candidates, facts) -> candidates`.

- [ ] **Step 1: Write failing tests**: flat-check DCs 5 and 11 and none for clear; a failed check misses with a chat note and no damage; a passed check proceeds; a roll error is reported to the GM and the attack proceeds; the setting off applies nothing; detection matrix: `hidden`/`concealed` inputs mapped without changing existing states when `clear`; AI targeting drops targets hidden to the actor; movement candidates carry `light`, `magical`, `foeLight`, `myViewOfFoe`, `foeViewOfMe` and the non-trivial summary suffix, and carry none when the setting is off.
- [ ] **Step 2: Run** `npx vitest run tests/dungeon-combat-light.test.mjs tests/agent-candidates*.test.mjs tests/stealth-detection*.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Global Constraints.
- [ ] **Step 4: Run** `npx vitest run tests/agent-candidates*.test.mjs tests/stealth*.test.mjs tests/dungeon-combat*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts lang tests
git commit -m "#1424: apply visibility to detection, attacks, targeting and candidates"
```

---

### Task 4: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new file(s) and edges).
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1424: docs and version for the light model"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). Place a negative-luminosity ambient light flagged Magical (rank 4) and cast a Darkness spell: a darkvision NPC and a human-like NPC see targets differently; the module's attacks roll the flat check (DC 5 concealed, DC 11 hidden) and a miss deals no damage; candidate summaries carry the light facts; switching `lightAffectsVisibility` off removes every effect. Overwhelming Light still works as in #1422.

## Self-review

- Spec coverage: light model and combination rules (Task 1); `visibilityOf`/`sensesOf` with the blinded case (Task 1); ambient-light flags and sheet hook, spell-Region normalization, `findMagicalDarknessAt` wrapper (Task 2); detection matrix, executors with DC 5/11, targeting, candidate facts (Task 3); setting (Tasks 2-3); error handling (Tasks 1-3); architecture docs (Task 4); deployment gate (Global Constraints).
- Deviations (planning-time): candidate facts describe the mover's current square and each opponent's square because stride candidates are posture-based with no destination square (the spec says "destination candidate"); the `tools/agent-service/` wording question is resolved as "no change needed" because the decision prompt serializes candidates generically; hard dependency on #1422 is stated with a stop-if-missing rule.
- Names consistent: `lightAt`, `visibilityOf`, `sensesOf`, `normalizeLightFlags`, `BASELINE_THRESHOLDS`, `readLightSources`, `visibilityBetween`, `lightFactsFor`, `flatCheckDcFor`, `withLightFacts`, setting `lightAffectsVisibility`, flags `pf2e-dungeon-crawl.magical` / `.rank`.
