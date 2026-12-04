# Prose Long Tail (Fire Sources, Movable Aura Source, Audit) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Take the prose-only NPC abilities left after #984/#1077 and model the two concepts the owner chose: a **fire-source registry** (*Drench* extinguishes fires in a 5-ft emanation, counteracting magical ones) and a **movable aura source** (*Direct Halo* tosses the dragon's halo to a point within 90 ft, the aura then emanates from it until recalled), plus a frequency-ranked audit that adds further entries only where an automatic model is feasible.

**Architecture:** Two new pure-plus-thin-Foundry modules, `scripts/fire-sources.mjs` (scene-scoped registry; population from tagged tokens/tiles and a reviewed fire-light config; `fireSourcesInEmanation`, `extinguish`) and `scripts/aura-source.mjs` (the `auraSource` / `displaced` flags and a marker token), plus three new table ops in #984's prose table (`extinguishFires`, `deployAuraSource`, `recallAuraSource`) executed in `scripts/npc-prose-execute.mjs`. The one existing seam `auraCenterOf(combatant)` (`dungeon-combat.mjs`, added by #1057) is changed to return the halo point while deployed, so every aura consumer (Halo Pulse, area heals) follows it. `tools/audit-prose-long-tail.mjs` ranks the #984 audit's not-offered rows and a ratchet guards the table.

**Tech Stack:** Vanilla JS (ESM), Foundry VTT v14 (tokens, tiles, regions, lights), PF2e 8.5, Vitest, Node audit tool.

**Spec:** `docs/superpowers/specs/2026-10-09-ai-npc-prose-long-tail-design.md`

## Global Constraints

- **Texts to read first (Tasks 2/3):** the real items for *Drench* (water mephit and five others, 1 action: "puts out all fires in a 5-foot emanation") and *Direct Halo* (the six empyreal dragon variants: tosses the halo to a square within 90 ft; the dragon loses its inspiring-presence aura, which emanates from the halo with the same radius; the dragon can Sustain to recall it from any distance; the halo is pure light, occupies no space and can't be targeted or destroyed). Source: `tests/fixtures/npc-prose-audit.json` (entries `ability: "Drench"` / `"Direct Halo"`; each carries `descriptionHash` and `text`) -- entries are matched by name **plus the description hash**, so changed text disables exactly that entry (`matchProseEntry`). Variants with different hashes get their own entry.
- **Fire sources:** `{ id, kind: "torch" | "brazier" | "campfire" | "burningTerrain" | "spellFire" | "hazard", sceneId, position: {x,y}, tokenId?, tileId?, magical, spellRank?, casterDc?, lit }`. **Population (planning-time findings: no generator in `scripts/` places torches/braziers yet, so population is data-driven):** (a) any token or tile carrying `flags.pf2e-dungeon-crawl.fireSource = { kind, magical?, spellRank?, casterDc? }` (GMs and future generators tag them); (b) light-emitting tokens whose light config matches the reviewed `FIRE_LIGHT_CONFIG` in `fire-sources.mjs` (color hue in the warm range 0.0-0.12 on the 0-1 hue scale and an animation type of `torch` or `flame`; a table constant with a test, so the review is explicit); (c) an exported `registerSpellFire(scene, source)` API for spell executors that create a lasting fire area -- **discover** whether any current spell executor creates a lasting fire template/region (`grep -rn "Region\|MeasuredTemplate" scripts`); register those that do, and record in the PR if none do (the API still ships and is tested).
- **Extinguish:** `extinguish(source)`: tagged token/tile -> set the light off (`light.dim = 0, bright = 0` saved under `flags...fireSource.restoreLight` so a GM can undo), `lit: false` in the source flag; a spell-fire region/template -> deleted; a hazard actor with the `fire` trait is **not** modified (reported to the GM only). Public chat line "`<name>` puts out `<n>` fire(s)." Ongoing fire damage on creatures is untouched.
- **Drench semantics:** area = 5-foot emanation around the actor (the actor's token edge); targets = lit fire sources within it; non-magical ones are extinguished automatically; each magical one needs a counteract through #1021's `rollCounteract({ modifier, dc: source.casterDc, counteractorRank, targetRank: source.spellRank })` using the item's stated modifier/rank (`parseCounteractStats(item.system.description.value)`) when present, else modifier = the creature's spell DC - 10 and rank 1 (spec default); a failed counteract leaves the fire lit and is reported. No lit fire in the area -> not offered (a registry empty of fires means "not offered", never a guess).
- **Aura source:** `flags.pf2e-dungeon-crawl.auraSource = { type: "point", x, y, markerTokenId, deployedAtWorldTime }` and `flags.pf2e-dungeon-crawl.auraDisplaced = true` on the bearer's actor. `auraCenterOf(combatant)` returns `{ x, y, width: 1, height: 1 }` of the point while `auraSource` is set and the marker still exists, else the token (so consumers that call `pf2eDistanceFeet(center, token, ...)` keep working; check that `pf2eDistanceFeet` accepts a plain point object, adding a `pointToToken` shape only if not). The bearer's own aura items are **not** edited; `auraDisplaced` is what the aura consumers check (`resolveAreaHealRecipients`, the Inspiring Presence-based abilities use `auraCenterOf`, so no further change is needed -- confirm with a grep for other aura-centered code that reads `combatant.token` directly and route those through `auraCenterOf`).
- **Direct Halo execution:** `deployAuraSource { rangeFeet: 90 }`: candidate squares = squares within 90 ft of the dragon with line of effect (walls block, creatures do not) and free of walls; score = allies inside the aura radius minus enemies (the aura radius from `auraRadiusFeet(actor, "Inspiring Presence")` -- the helper #1057 added in `npc-area-heal.mjs`); offer the best three squares as separate entries ("toss the halo 60 ft away: 3 allies in the aura, 0 enemies"); execute: create the marker (a Token on the scene using a module-owned minimal actor? **no** -- a light-only `AmbientLight` document or a hidden, non-colliding, untargetable token; **discover** the lightest option: an `AmbientLight` at the point with a halo-like light config, deleted on recall; use that), write the flags, announce. `recallAuraSource` (cost 1 per the spec's "Sustain": the item says Sustain; model cost as the ability's own cost for Sustain, default 1 action, `dismissCost`-style generated companion entry offered only while deployed -- the same companion-entry mechanism as #1077's Dismiss entries; reuse it if #1077 has merged, else implement `companionEntries(actor)` here and note the overlap in the PR): clears flags, deletes the marker, announces.
- **Cleanup:** the halo is cleared at combat end, when the dragon is defeated/removed, and on scene change (`canvasReady` of a different scene is not needed: the marker belongs to the scene and is deleted with it); a dangling `auraDisplaced` is cleared at the dragon's next turn start by the existing turn-start hook (`module.mjs` `combatTurn`/`updateCombat` handler that already runs #979's `applyErosionAuraTurnStart`).
- **Audit:** `tools/audit-prose-long-tail.mjs` reads `tests/fixtures/npc-prose-audit.json`, takes rows with `expressible: "no"` that no table entry matches, ranks them by `creatureCount x encounterFrequency(creatures)` (`data/creature-environments.json`; `any` counts as every environment; a creature missing from the file counts 1; sum over the group's creatures; ties by name), classifies each as `fire/light`, `aura-source`, `sense/communication` (#1194, out of scope), `item-handling`, `unmodeled`, and writes `tests/fixtures/npc-prose-long-tail-audit.json` deterministically. **Growth cap (planning-time decision):** this PR adds Drench and Direct Halo plus up to **8** further rows classified `fire/light` or `aura-source` that fit the new primitives or #984's existing ops whole; everything else stays listed with a `reason`. Each new entry is hand-written and reviewed against its real text (`reviewer` names the book).
- **Ratchet:** `tests/npc-prose-long-tail-coverage.test.mjs`: every audit row classified as served has a matching table entry (name + hash), `MIN_LONG_TAIL_ENTRIES` only increases, stale hash disables the entry. #984's own ratchet (`MIN_TABLE_ENTRIES`) is raised accordingly.
- **Out of scope:** sense/communication abilities (#1194), social contracts, general dynamic lighting.
- **Architecture impact:** new modules `scripts/fire-sources.mjs`, `scripts/aura-source.mjs`, `tools/audit-prose-long-tail.mjs`; run the `update-architecture-docs` skill in the same PR (Task 6).
- **Deployment impact:** none beyond Foundry's normal module reload (client-side; no `tools/agent-service/` change; no `ops` ticket).
- Every merge bumps `module.json` `version` (CLAUDE.md): patch bump from `origin/main`'s at merge time (0.130.22 when this plan was written; recheck). Never reuse a number.
- Work in a worktree off `origin/main`; `npm ci`, never symlink `node_modules`.

## Review Focus

- A creature standing in a lit fire's emanation edge (exactly 5 ft) is covered, one at 10 ft is not; an unlit source and a hazard with the fire trait are never "extinguished" (Task 1 test).
- A magical fire that wins its counteract stays lit and is reported, while non-magical ones in the same emanation still go out (Task 2 test).
- After the dragon is defeated, combat ends or the marker is deleted by hand, the aura is centered on the dragon again and `auraDisplaced` is gone (Task 3 test).
- Deploying the halo to a square behind a wall or beyond 90 ft is impossible; recalling while not deployed is not offered (Task 3 test).
- A creature with no fires nearby is never offered Drench, and a tagged torch on a *different scene* is never touched (Task 1/2 tests).

---

### Task 1: The fire-source registry

**Files:**
- Create: `scripts/fire-sources.mjs`
- Test: `tests/fire-sources.test.mjs` (new)

**Interfaces:**
- `FIRE_LIGHT_CONFIG` (frozen: `{ hueMin: 0.0, hueMax: 0.12, animations: ["torch", "flame"] }`), `isFireLight(lightConfig) -> boolean`.
- `fireSourcesOnScene(scene) -> FireSource[]` (reads tagged tokens/tiles, matching light tokens, and the spell-fire registrations stored in `flags.pf2e-dungeon-crawl.spellFires` on the scene), `registerSpellFire(scene, source) -> Promise`.
- `fireSourcesInEmanation(sources, center, feet, { gridSize, gridDistanceFt }) -> FireSource[]` (pure; lit only; edge-to-edge from the center footprint like `creaturesInEmanation`).
- `extinguish(scene, source) -> Promise<{ extinguished: boolean, note?: string }>` per Global Constraints; per-source try/catch.

- [x] **Step 1: Write failing tests**: tagged token/tile populate; a warm torch-animation light token populates and a blue one does not; scene scoping (other scene ignored); emanation boundaries (5 ft in, 10 ft out) and footprint-aware distance; unlit excluded; `extinguish` turns a token light off and records `restoreLight`, deletes a spell-fire region, leaves a `hazard` untouched with a note; one failing update does not stop the others.
- [x] **Step 2: Run** `npx vitest run tests/fire-sources.test.mjs`. Expected: FAIL.
- [x] **Step 3: Implement** per Interfaces (run the spell-fire discovery from Global Constraints).
- [x] **Step 4: Run** the same command. Expected: PASS.
- [x] **Step 5: Commit**
```bash
git add scripts/fire-sources.mjs tests/fire-sources.test.mjs
git commit -m "#1078: scene fire-source registry with emanation queries and extinguish"
```

---

### Task 2: Prose-table ops and the Drench entry

**Files:**
- Modify: `scripts/npc-prose-table.mjs` (`PROSE_OPS` add `extinguishFires`, `deployAuraSource`, `recallAuraSource`; `validateStep`), `data/npc-prose-abilities.schema.json`, `scripts/npc-prose-execute.mjs` (`runStep` ops; `ABORTS_ACTION` add `extinguishFires`), `scripts/npc-prose-abilities.mjs` (offer gate: an entry with an `extinguishFires` step is offered only when `deps.fireSourcesNear(combatant, feet)` is non-empty), `scripts/dungeon-combat.mjs` (`proseDeps` supplies `fireSourcesNear`, `counteractFire`), `data/npc-prose-abilities.json` (Drench entries)
- Test: `tests/npc-prose-execute-fire.test.mjs` (new), `tests/npc-prose-table.test.mjs` (extend)

**Interfaces:**
- `{ op: "extinguishFires", radiusFeet: 5 }` (validator: positive number; entry `requirements` unchanged). Executor: collect fires, extinguish non-magical, counteract magical (`deps.counteractFire(combatant, item, source) -> { counteracted, detail }` using `rollCounteract` per Global Constraints), report `"extinguished n, resisted m"`; nothing in range -> `{ performed: false }` (nothing spent).
- Vocabulary summary: `extinguish N fire(s) within 5 ft` built from the live count.

- [ ] **Step 1: Write failing tests**: validator accepts/rejects the new ops; Drench vocabulary hidden with no fires and offered with one (summary count); executor: non-magical extinguished automatically, magical counteracted with the item's stated modifier or the DC-10 / rank 1 default (injected rng), failure leaves lit and reports, usage text, no fire -> `performed: false`.
- [ ] **Step 2: Run** `npx vitest run tests/npc-prose-execute-fire.test.mjs tests/npc-prose-table.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces; hand-write the Drench entries per real hash.
- [ ] **Step 4: Run** `npx vitest run tests/npc-prose*.test.mjs tests/fire-sources.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts data tests
git commit -m "#1078: Drench extinguishes fires, counteracting magical ones"
```

---

### Task 3: The movable aura source and Direct Halo

**Files:**
- Create: `scripts/aura-source.mjs`
- Modify: `scripts/dungeon-combat.mjs` (`auraCenterOf`; the `resolveAreaHealRecipients` consumer and any other aura reader found by grep; turn-start `auraDisplaced` cleanup; defeat and combat-end cleanup), `scripts/npc-prose-execute.mjs` (`deployAuraSource` / `recallAuraSource` ops), `scripts/npc-prose-abilities.mjs` (placement entries and the recall companion entry), `data/npc-prose-abilities.json` (Direct Halo entries)
- Test: `tests/aura-source.test.mjs` (new), `tests/npc-prose-execute-halo.test.mjs` (new)

**Interfaces:**
- `deployedAuraSource(actor, scene) -> { x, y, markerId } | null` (null and cleaned when the marker is gone), `deployAura(actor, scene, point, { marker }) -> Promise`, `recallAura(actor, scene) -> Promise<boolean>` (idempotent), `candidateHaloSquares(combat, combatant, { rangeFeet, auraRadiusFeet }) -> [{ x, y, allies, enemies, score, distanceFeet }]` (pure over the board; best three returned).
- `auraCenterOf(combatant)` per Global Constraints; vocabulary entries for the three best squares and the generated recall entry (`mode: "recall"`) while deployed.

- [ ] **Step 1: Write failing tests**: `candidateHaloSquares` ranking (allies minus enemies), range and wall limits; deploy writes flags and marker, recall removes them, double recall no-op; `auraCenterOf` returns the point while deployed and the token otherwise, including after the marker is deleted; Halo Pulse recipients (`resolveAreaHealRecipients`) follow the halo; defeat/combat end/turn-start dangling-flag cleanups; Direct Halo hidden for a dragon with no readable Inspiring Presence radius.
- [ ] **Step 2: Run** `npx vitest run tests/aura-source.test.mjs tests/npc-prose-execute-halo.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** per Interfaces (run the marker and `pf2eDistanceFeet`-point discoveries from Global Constraints).
- [ ] **Step 4: Run** `npx vitest run tests/aura-source.test.mjs tests/npc-prose*.test.mjs tests/dungeon-combat*.test.mjs tests/npc-area-heal*.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add scripts data tests
git commit -m "#1078: movable aura source and Direct Halo deploy/recall"
```

---

### Task 4: Ranked audit, growth and ratchet

**Files:**
- Create: `tools/audit-prose-long-tail.mjs`, `tests/fixtures/npc-prose-long-tail-audit.json` (generated), `tests/audit-prose-long-tail.test.mjs`, `tests/npc-prose-long-tail-coverage.test.mjs`
- Modify: `data/npc-prose-abilities.json` (up to 8 further entries), `tests/npc-prose-coverage.test.mjs` (`MIN_TABLE_ENTRIES`)

**Interfaces:**
- `classifyLongTail(row) -> { cls: "fire/light" | "aura-source" | "sense/communication" | "item-handling" | "unmodeled", served: boolean, reason }` (pure, heuristic text matching with the reviewed regex table in the file), `rankLongTail(rows, { environments }) -> ranked[]`; CLI writes the fixture `{ source, counts, groups: [{ ability, hash, cls, served, reason, creatureCount, score }] }` with no timestamps.

- [ ] **Step 1: Write failing tests**: classifier cases (a fire-extinguish text, a halo/aura text, a telepathy text -> `sense/communication`, a stowing text -> `item-handling`, a contract text -> `unmodeled`); ranking and tie-break; deterministic output; the coverage ratchet (served groups have entries; `MIN_LONG_TAIL_ENTRIES` never drops; stale hash disables).
- [ ] **Step 2: Run** `npx vitest run tests/audit-prose-long-tail.test.mjs tests/npc-prose-long-tail-coverage.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement** the tool, generate the fixture, post the counts (per class, top 20) on the issue, hand-write the extra entries (cap 8, reviewed against the real text), set the ratchet constants.
- [ ] **Step 4: Run** `npx vitest run tests/npc-prose*.test.mjs tests/audit-prose-long-tail.test.mjs`. Expected: PASS.
- [ ] **Step 5: Commit**
```bash
git add tools tests data
git commit -m "#1078: ranked long-tail audit, growth entries and ratchet"
```

---

### Task 5: Docs and version

**Files:**
- Modify: `docs/architecture.md`, `module.json`

- [ ] **Step 1:** Run the `update-architecture-docs` skill (new modules `fire-sources.mjs`, `aura-source.mjs`; the audit tool; the changed `auraCenterOf` consumers); add one sentence on the fire-source registry and the movable aura source to the prose-table paragraph.
- [ ] **Step 2:** Bump `module.json` `version` (patch) after re-reading `origin/main`'s.
- [ ] **Step 3: Run** the full suite `npx vitest run`. Expected: PASS.
- [ ] **Step 4: Commit**
```bash
git add docs/architecture.md module.json
git commit -m "#1078: docs and version for the prose long tail"
```

## Live verification (after merge, in-game; ticket goes to `verification`)

Merge with an explicit `--subject/--body` (no closing keyword). A water mephit next to a tagged lit brazier is offered Drench and puts it out (light off, chat line); with no fire nearby Drench is not offered; a magical fire needs a counteract. An empyreal dragon is offered Direct Halo with the best three squares; after the toss the aura's allies/enemies follow the halo (Halo Pulse heals around the halo), recall returns it; defeating the dragon removes the halo.

## Self-review

- Spec coverage: fire registry, Drench with counteract defaults (Tasks 1-2); movable aura source, Direct Halo, recall, cleanup, `auraCenterOf` consumers (Task 3); audit classification, ranked growth and ratchet (Task 4); sense/communication left to #1194; error handling (empty registry, blocked/off-scene point, dangling flag, failed counteract) in Tasks 1-3; docs (Task 5).
- Deviations (planning-time): fire-source population is data-driven (tags, a reviewed fire-light config, and a registration API) because no current generator places fires; the halo marker is an `AmbientLight` (discovered in Task 3) rather than a token; the first batch is capped at Drench, Direct Halo and up to 8 more rows; Recall's cost follows the item's Sustain wording, defaulting to 1 action.
- Names consistent: `fire-sources.mjs`, `FIRE_LIGHT_CONFIG`, `fireSourcesOnScene`, `registerSpellFire`, `fireSourcesInEmanation`, `extinguish`, `extinguishFires`, `aura-source.mjs`, `deployedAuraSource`, `deployAura`, `recallAura`, `candidateHaloSquares`, `deployAuraSource`, `recallAuraSource`, `auraCenterOf`, `classifyLongTail`, `rankLongTail`, `MIN_LONG_TAIL_ENTRIES`.
