# Collect Brain (Two-Step Corpse Ability) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The jah-tohl AI can *Collect Brain* from a creature that died within the last minute within its reach (recording a held brain), then spend a separate Interact (*Secure Brain*) to heal 20 HP and fill a blister; Brain Blisters (Stupefied = empty blisters) and Brain Loss (a save on big hits destroys a blister) keep the numbers coherent.

**Architecture:** Same `npcSelf` pipeline as #934/#982: a new recognizer family `corpseCollect` (pure, `scripts/npc-brain-collect.mjs`, called from `parseSelfAbility`) whose entries are per eligible corpse (like the #982 corpse entries); a synthetic follow-up entry `brainSecure` built from the same Collect Brain item while the actor's `brainState.heldBrain` exists; pure state helpers in the same module; executors `applyNpcCollectBrain` / `applyNpcSecureBrain` beside `applyNpcSelfHeal`; a Brain Loss hook after the damage application in `reaction-intercept.mjs`'s `applyDamage` wrapper; and a Stupefied helper that keeps a tagged condition equal to the empty-blister count.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT + PF2e, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-collect-brain-design.md`

## Global Constraints

- **Collect Brain text (jah-tohl, fixture `tests/fixtures/npc-self-ability-slice.json` line ~418 and `tests/fixtures/npc-corpse-audit.json`):** 1 action, `manipulate`: "extracts the brain of a creature within its reach that has been dead for no more than 1 minute. It can then use an Interact action to secure the brain in one of its empty brain blisters and heal @Damage[20[healing]] Hit Points." The brain collector (Steadied Dohv-Dranna) row has the same shape with **no heal** and "collects a brain"; it is recognized only if its Brain Blisters passive has the same text as the jah-tohl's (Task 1 checks); otherwise it stays unmodeled (recorded in the PR). Anything else -> `null` (all-or-nothing).
- **Blister math (spec):** 7 blisters; empty = `7 - filled - destroyed`; Stupefied N = empty blisters; a fresh jah-tohl is seeded full (`filled: 7, destroyed: 0`) the first time the module reads `brainState` (lazy default; no spawn hook); `heldBrain` is at most one `{ fromCorpse, name, collectedAt }`, cleared when secured, when the jah-tohl is defeated or removed, and at combat end.
- **Collect Brain eligibility:** a corpse record (#982: `corpsesNear` with `adjacent` replaced by the actor's reach in feet, `maxAgeSeconds: 60`, `now = game.time.worldTime`, `NON_FLESH_TRAITS` already excluded -- confirm a brain-bearing corpse is flesh) not in `consumedBy` for `<actor token uuid>:collect-brain`, no existing `heldBrain`, at least one empty non-destroyed blister (`filled + destroyed < 7`), action cost 1 affordable, not the jah-tohl's own corpse. Effect: `markConsumed`, write `brainState.heldBrain`, announce "<name> pries a brain free of <corpse name>"; **no heal**.
- **Secure Brain:** a synthetic `npcSelf` entry `{ family: "brainSecure", slug: "collect-brain-secure", cost: 1, itemId: <the Collect Brain item's id>, summary: "secure the brain: +20 HP, Stupefied N -> N-1" }` offered only while `heldBrain` exists, an empty blister exists and 1 action is affordable (the item is re-read at execution; a missing item or state -> `{ performed: false }`). Effect: `filled += 1`; heal 20 through `applyNpcSelfHeal` (capped at max HP); clear `heldBrain`; refresh Stupefied. The brain never decays (no timer).
- **Brain Loss:** passive text read from the jah-tohl's own item in Task 1 (record the real wording in the plan's test fixture): a critical hit totaling >= 30 damage or >= 25 mental damage forces a DC 26 save (Fortitude for the critical damage, Will for the mental damage; a non-success destroys one blister). On failure: if `filled > 0` then `filled -= 1` (a filled blister is lost before an empty one) and `destroyed += 1`; if `filled == 0` then `destroyed += 1` only while `filled + destroyed < 7`; refresh Stupefied; announce publicly. One application per damage call (idempotent via a per-call guard); uses `rollNpcAbilitySave`.
- **Stupefied helper:** `syncBrainStupefied(actor)` sets a module-tagged Stupefied condition (`flags.pf2e-dungeon-crawl.brainBlisters: true`) to the empty count (increase/decrease via `actor.increaseCondition("stupefied", ...)` / `decreaseCondition("stupefied", { forceRemove: true })`, as `dungeon-combat.mjs` line ~527 does), removed at 0; errors are logged and never block the action. Untagged Stupefied (from other sources) is left alone and not double counted -- the helper manages only its own tagged condition (state is the tagged item's badge value).
- **Reporting:** both steps report through the existing npcSelf result path (`text: "collects a brain"` / `"secures the brain"`), the pending state is shown in the candidate context as `pending: "heldBrain"` on the Secure entry's summary.
- **Out of scope:** #1063/#1064 corpse abilities, a decay timer.
- **Architecture impact:** one new module `scripts/npc-brain-collect.mjs` (imported by `npc-self-parse.mjs` and `dungeon-combat.mjs`/`reaction-intercept.mjs` via the existing exports); run the `update-architecture-docs` skill in the same PR (Task 5).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.12 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A corpse that died 61 seconds ago, one already consumed by this jah-tohl, and the jah-tohl's own corpse are never offered (Task 2 test).
- Secure Brain without a held brain, or with all blisters filled/destroyed, is never offered; Collect Brain with a brain already held is never offered (Task 2 test).
- A heal that would exceed max HP reports only the HP actually regained (Task 3 test).
- Two overlapping damage applications cannot destroy two blisters from one hit, and a hit below the threshold (29 critical, 24 mental) never prompts a save (Task 4 test).
- Combat end or defeat clears a held brain and the helper never leaves a stale tagged Stupefied (Task 3/4 tests).

---

### Task 1: Recognition, blister state and the Stupefied helper (pure + thin Foundry)

**Files:**
- Create: `scripts/npc-brain-collect.mjs`
- Modify: `scripts/npc-self-parse.mjs` (call site next to the other recognizers; the corpse-word screens at lines ~109/188/311 must let this recognizer run first), `tests/fixtures/npc-self-ability-slice.json` (jah-tohl row `expected`)
- Test: `tests/npc-brain-collect.test.mjs` (new), `tests/npc-self-parse.test.mjs` (extend)

**Interfaces:**
- `recognizeCollectBrain(item, helpers) -> { family: "corpseCollect", params: { maxAgeSeconds: 60, reach: "melee", heal: 20 | null, resource: "brain-blister" } } | null` (helpers injected, as #1056/#1057's recognizers).
- State: `BRAIN_BLISTER_MAX = 7`; `readBrainState(actor) -> { filled, destroyed, heldBrain }` (lazy default `{ filled: 7, destroyed: 0, heldBrain: null }` when the flag is absent/malformed); `emptyBlisters(state) -> number`; `writeBrainState(actor, patch) -> Promise` (`flags.pf2e-dungeon-crawl.brainState`); `syncBrainStupefied(actor) -> Promise`.
- `describeNpcSelfAbility` for `corpseCollect` (`collect a brain from <corpse> (died 20 seconds ago)`) and `brainSecure`.

- [x] **Step 1: Write failing tests**: the jah-tohl row parses to `corpseCollect` with `heal: 20`; a modified text (extra sentence, `2d6` heal, a different window) -> `null`; `readBrainState` defaults and malformed flag; `emptyBlisters` arithmetic; `syncBrainStupefied` with a fake actor: sets 3 for 3 empty, updates to 2, removes at 0, leaves an untagged Stupefied alone, swallows an `increaseCondition` rejection. Read the jah-tohl's real Brain Blisters and Brain Loss passive descriptions from the pf2e packs (`PF2E_DATA_PACKS_DIR`) and commit them as `tests/fixtures/npc-brain-passives.json`; decide the brain collector row from them (see Global Constraints).
- [x] **Step 2: Run** `npx vitest run tests/npc-brain-collect.test.mjs tests/npc-self-parse.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces; update the fixture row's `expected`.
- [x] **Step 4: Run** `npx vitest run tests/npc-brain-collect.test.mjs tests/npc-self-parse*.test.mjs tests/npc-corpse*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/npc-brain-collect.mjs scripts/npc-self-parse.mjs tests
git commit -m "#1062: recognize Collect Brain; blister state and Stupefied helper"
```

---

### Task 2: Vocabulary: Collect Brain per corpse and the Secure Brain follow-up

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (npcSelf builder `computeNpcSelfEntries` ~line 6100: corpse branch ~6125 and a new follow-up branch), `scripts/agent-candidates.mjs` (`buildNpcSelfVocabulary` passes `pending`), validator for the synthetic slug
- Test: `tests/dungeon-combat-npc-brain-vocabulary.test.mjs` (new; model on the #982 corpse vocabulary tests -- `grep -ln corpseNear tests`)

**Interfaces:**
- Collect entries: one per eligible corpse (youngest first, as #982) -- `{ family: "corpseCollect", targetId: corpse.tokenId, summary }` with the Global Constraints gates, using `eligibleCorpsesFor`-style measurement with the actor's melee reach (`pf2eDistanceFeet`).
- Follow-up entry per Global Constraints, built **after** the item loop only for the actor's Collect Brain item when `readBrainState(actor).heldBrain` exists.
- `agent-candidates.mjs`: entries with `family: "brainSecure"` rank first (`rank = 0`: a held brain should be secured promptly) and carry `pending: "heldBrain"`; the pick validator accepts the synthetic slug when the Collect Brain `itemId` matches.

- [x] **Step 1: Write failing tests**: eligible corpse at 55 s offered, at 61 s not; consumed-by-this-actor not; own corpse not; held brain blocks a second Collect and enables Secure; Secure not offered with no held brain, with `filled + destroyed == 7`, or with 0 actions; Collect not offered at 7 filled; Secure ranks above other self entries; validator accepts the synthetic slug and rejects a stale one.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-brain-vocabulary.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat-npc-*.test.mjs tests/agent-candidates*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs scripts/agent-candidates.mjs tests/dungeon-combat-npc-brain-vocabulary.test.mjs
git commit -m "#1062: offer Collect Brain per corpse and Secure Brain while a brain is held"
```

---

### Task 3: Executors and state cleanup

**Files:**
- Modify: `scripts/dungeon-combat.mjs` (`executeNpcSelfCandidate` dispatch ~line 15167; `applyNpcCollectBrain`, `applyNpcSecureBrain`; combat-end cleanup next to `cleanupAgentSelfEffects`; the defeat seam `applyDefeatIfReducedToZero` for the bearer)
- Test: `tests/dungeon-combat-npc-brain-execute.test.mjs` (new)

**Interfaces:**
- `applyNpcCollectBrain(combat, combatant, item, descriptor, candidate)`: re-validate the corpse (token still present, record age <= 60 s, not consumed, no held brain, empty blister); `markConsumed` written back to the corpse token flag; `writeBrainState({ heldBrain: { fromCorpse: token uuid, name, collectedAt: worldTime } })`; announce; `{ performed: true, text: "collects a brain", tone: "neutral" }`; any failed re-check -> `{ performed: false }`.
- `applyNpcSecureBrain(...)`: re-read state; `filled + 1`; `applyNpcSelfHeal(combatant, item, { params: { formula: "20" } })` (reuse; report actual regained HP); `heldBrain: null`; `syncBrainStupefied`; `{ performed: true, healed, text: "secures the brain", tone: "success" }`.
- `clearBrainHeld(combat)` at combat end and on the bearer's defeat/removal (state `heldBrain: null`; `filled/destroyed` persist on the actor).

- [x] **Step 1: Write failing tests**: Collect writes `heldBrain`, marks the corpse consumed, does not heal; stale corpse (died 70 s ago by now) -> `performed: false`; Secure increments `filled`, heals 20 capped at max (e.g. 10 HP below max reports 10), clears `heldBrain`, calls the Stupefied sync (3 -> 2); Secure without state -> `performed: false`; combat end clears `heldBrain`; the bearer's defeat clears it.
- [x] **Step 2: Run** `npx vitest run tests/dungeon-combat-npc-brain-execute.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/dungeon-combat*.test.mjs tests/npc-*.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/dungeon-combat.mjs tests/dungeon-combat-npc-brain-execute.test.mjs
git commit -m "#1062: Collect Brain and Secure Brain executors with state cleanup"
```

---

### Task 4: Brain Loss at the damage seam

**Files:**
- Modify: `scripts/reaction-intercept.mjs` (`installApplyDamageWrapper`: a post-call `afterDamageApplied(actor, args)` step, error-isolated), `scripts/npc-brain-collect.mjs` (pure threshold predicate + accounting)
- Test: `tests/npc-brain-collect.test.mjs` (pure parts), `tests/reaction-intercept-brain-loss.test.mjs` (new)

**Interfaces:**
- `brainLossTrigger({ outcome, total, damageTypes }) -> "fortitude" | "will" | null`: `"fortitude"` when `outcome === "criticalSuccess"` and `total >= 30`; `"will"` when `damageTypes` includes `"mental"` and the **mental instances' total** `>= 25` (if both, `"will"` is tried second -- return an array `["fortitude", "will"]` filtered; each rolls its own save); otherwise `null`. First **discover** whether the damage roll's `options.outcome` / `args.outcome` carries the critical degree for system-applied damage (read `ActorPF2e#applyDamage` and a real Apply-button call via the `foundry-rest` skill); if the critical degree is unavailable for human-driven applications, implement the mental trigger for all and the critical trigger for module-owned Strikes (which pass `outcome`), and record the limitation in the PR and on the issue.
- `applyBrainLoss(state, saveOutcomeFailed) -> newState` (pure accounting per Global Constraints).
- Wrapper: after the original `applyDamage` resolves (and the target has the Brain Blisters passive and a module combat), call `afterDamageApplied`: compute trigger, roll `rollNpcAbilitySave` against DC 26 through the jah-tohl's own item, apply accounting, `syncBrainStupefied`, announce publicly; wrapped in try/catch (never fails the damage); guarded by `actor.id`+call counter so a re-entrant call cannot double-apply.

- [x] **Step 1: Write failing tests**: thresholds (30 critical triggers, 29 does not; 25 mental triggers, 24 does not; non-critical 40 does not); a mental + critical hit rolls two saves independently; accounting: filled 7 -> `filled 6, destroyed 1`, filled 0 destroyed 6 -> destroyed 7 cap, `filled + destroyed` never exceeds 7; wrapper integration with a fake `applyDamage`: no jah-tohl -> untouched; a thrown error in the hook still resolves the original promise; a success save changes nothing.
- [x] **Step 2: Run** `npx vitest run tests/npc-brain-collect.test.mjs tests/reaction-intercept-brain-loss.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces.
- [x] **Step 4: Run** `npx vitest run tests/reaction-intercept*.test.mjs tests/npc-brain-collect.test.mjs`. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts tests
git commit -m "#1062: Brain Loss saves destroy blisters at the damage seam"
```

---

### Task 5: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new module `npc-brain-collect.mjs` and its importers); add one sentence on the two-step corpse sequence and blister state.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1062: docs and version for Collect Brain"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A jah-tohl (all blisters filled) next to a creature killed within the last minute: Collect Brain is offered for that corpse and not for an older one; after it, the next decision offers Secure Brain (and not a second Collect); Secure heals 20 HP; with an empty blister its sheet shows Stupefied equal to the empty count and the value drops when a brain is secured; a mental hit of 25+ or a 30+ critical hit prompts a DC 26 save and a failure destroys a blister (Stupefied rises accordingly).

## Self-review

- Spec coverage: two entries tied by the pending state, no combined action (Tasks 2-3); blister counter and Stupefied (Task 1, 3); Brain Loss thresholds, saves and accounting incl. filled-before-empty (Task 4); reporting and `pending` hint (Task 2); error handling (missing corpse, no empty blister, defeat/removal clearing, helper errors never block) in Tasks 1-4; docs (Task 5).
- Deviations (planning-time): blisters are seeded lazily (full) instead of at spawn; the brain collector variant (no heal) is conditional on its passive text; Brain Loss's critical trigger depends on what the system exposes to the wrapper (discovered in Task 4, limitation recorded if partial); Secure Brain is an `npcSelf` entry with the Collect Brain item's id rather than a new vocabulary type.
- Names consistent: `corpseCollect`, `brainSecure`, `brainState`, `heldBrain`, `readBrainState`, `writeBrainState`, `emptyBlisters`, `syncBrainStupefied`, `applyNpcCollectBrain`, `applyNpcSecureBrain`, `brainLossTrigger`, `applyBrainLoss`.
