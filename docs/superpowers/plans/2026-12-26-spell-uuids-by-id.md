# Id-Based Spell UUIDs at the Remaining Call Sites Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every spell uuid the module builds or hardcodes is an id-based `Compendium.pf2e.spells-srd.Item.<16-char id>` (Foundry resolves a compendium uuid by document id only, #2088), so none of them relies on the module's slow slug-index fallback.

**Architecture:** `data/npc-spell-equivalents.json` rows gain a whole-string `spellUuid`; `loadSpellEquivalents` validates it and `loadSpellOutcomeSupport` (`npc-spell-outcome.mjs:439`) uses it; a new leaf `scripts/spell-uuid.mjs` exports `spellUuidFor(nameOrSlug)` (a name-to-id map built once at `ready` from the `pf2e.spells-srd` index); `parseSpellEffectEntry` (`npc-random-table.mjs:67`) passes a 16-character id through and turns a readable name into an id.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-spell-uuids-by-id-design.md` (Refs #2268, #2088, #1105).

**Depends on:** nothing unmerged.

## Global Constraints

- **`spellUuid` on each equivalents row:** whole-string `Compendium.pf2e.spells-srd.Item.<id>`, the id read from the pinned pf2e 8.7.2 pack (Task 1; never typed from memory). The loader rejects a row whose `spellUuid` is not that shape; `tests/compendium-uuid-resolve.test.mjs` (every whole-string `Compendium.pf2e.…` in `data/*.json` is an id that exists) then covers it unchanged.
- **`spellUuidFor(nameOrSlug): string | null`** (`scripts/spell-uuid.mjs`, a leaf importing no combat core): case- and hyphen-insensitive name or slug to an id-based uuid from the index map; unknown returns `null` (the existing unresolvable path applies, today's behaviour). The map is built once where `loadSpellOutcomeSupport` already reads the compendium at `ready`; before it is built the function returns null. **No `game` read at module load; any `module.mjs` line goes through `safeRegister` (module-load test).**
- **`parseSpellEffectEntry`:** a 16-character id passes through unchanged (the link is already right); a readable name becomes an id through `spellUuidFor`; an unknown name keeps `resolvable: false`. No other behaviour change; the slug-index fallback stays as the safety net.
- **Third call site found beyond the spec:** `scripts/npc-initiative-spells.mjs:19` hardcodes `INITIATIVE_SPELL_UUIDS = { calm: "Compendium.pf2e.spells-srd.Item.Calm" }`, a name-style uuid, invisible to the data test (it is in `scripts/`). Task 2 replaces it with the real id from the pack and adds it to the id-exists test; `dungeon-combat.mjs` only imports the constant (no edit there).
- **Left out:** other code-built uuids (Task 1 re-runs `grep -n "Compendium.pf2e.spells-srd\|spells-srd.Item" scripts/*.mjs`; the validators in `hazard-routine-cast.mjs`, `npc-cast-with-ability.mjs` and `spell-degree-cast.mjs` already require ids). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Shape | How checked |
|---|---|---|
| equivalents row | `{ slug, name, textHash, reviewedText, ... }` in `data/npc-spell-equivalents.json` (the `name` is today the uuid's tail) | npc-spell-outcome.mjs:189-440 |
| spell pack | `pf2e.spells-srd` documents with a 16-character `_id` and `name` | ~/pf2e-data/packs/pf2e/spells |
| link in ability text | `@UUID[Compendium.pf2e.spells-srd.Item.<id|Name>]{label}`; group 1 is the id or name | npc-random-table.mjs SPELL_ENTRY_RE |

## Review Focus

- Every equivalents row has an id-based `spellUuid` that exists in the pack.
- `parseSpellEffectEntry` gives an id-based `spellUuid` for both a name-style and an id-style link; an unknown name stays unresolvable.
- `spellUuidFor`: a known name, an unknown name and a differently-cased name.
- The Calm constant is an id that exists.

## File Structure

- Create `scripts/spell-uuid.mjs`, `tests/spell-uuid.test.mjs`.
- Modify `data/npc-spell-equivalents.json`, `scripts/npc-spell-outcome.mjs`, `scripts/npc-random-table.mjs`, `scripts/npc-initiative-spells.mjs`, `scripts/module.mjs` (index map at `ready`, only if the existing `ready` path cannot host it), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; tests `tests/compendium-uuid-resolve.test.mjs`, `tests/npc-spell-outcome*.test.mjs`, `tests/npc-random-table*.test.mjs`.

---

### Task 1: Read the ids and re-run the grep

**Files:** none (read-only; the ids go into Task 2).

- [ ] **Step 1:** For each row of `data/npc-spell-equivalents.json` read the spell's `_id` from `~/pf2e-data/packs/pf2e/spells` (match by name, check the pack tag is pf2e-8.7.2) and list slug, name, id; read Calm's id the same way. Re-run `grep -n "spells-srd" scripts/*.mjs` and list any other code-built or hardcoded name-style uuid (known at planning time: `npc-spell-outcome.mjs:439`, `npc-random-table.mjs:67`, `npc-initiative-spells.mjs:19`).

### Task 2: The leaf, the data and the three call sites

**Files:** Create `scripts/spell-uuid.mjs`; Modify the files above; Test the spell-uuid, spell-outcome, random-table and uuid-resolve tests.

**Interfaces:**
- Produces: `spellUuidFor(nameOrSlug): string | null`; `buildSpellUuidMap(indexEntries): void` (called once at `ready`); equivalents row field `spellUuid`.

- [ ] **Step 1: Write the failing tests** (data-dependent ones skipped when the pf2e checkout is missing, like the existing ones): every equivalents row has an id-based `spellUuid` that exists in the pack; the loader rejects a bad shape; `parseSpellEffectEntry` on a name-style and an id-style link both give an id-based `spellUuid` and an unknown name stays unresolvable; `spellUuidFor` with a known name, an unknown name and a differently-cased name, and null before the map is built; `INITIATIVE_SPELL_UUIDS.calm` is an id that exists; `loadSpellOutcomeSupport` warms with the row's `spellUuid`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/spell-uuid.test.mjs tests/compendium-uuid-resolve.test.mjs tests/npc-spell-outcome*.test.mjs tests/npc-random-table*.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the row field with the Task 1 ids, the loader check and the three call-site changes; build the map where `loadSpellOutcomeSupport` reads the compendium.
- [ ] **Step 4: Run to verify pass:** the same files, `tests/npc-initiative-spells*.test.mjs`, the module-load test, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `spell-uuid.mjs` leaf imported by `npc-random-table.mjs` and `npc-spell-outcome.mjs`, the `GROUPS` list; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, read-only):** after a reload, the console shows no slug-index fallback warning for Charm/Sleep or Calm; a scratch creature with a Charm-style outcome and the Calm initiative spell still resolve.
- [ ] **Step 7: Commit** `git commit -m "fix(#2268): spell uuids by id at the remaining call sites"`.

## Gate

- Targeted tests, the module-load test, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the row `spellUuid` and loader check (Task 2); `spellUuidFor` and its map (Task 2); `parseSpellEffectEntry` (Task 2); the unchanged fallback; Task 1's id reads and re-run grep; the spec tests (Task 2).
- Found beyond the spec: a third name-style uuid, `INITIATIVE_SPELL_UUIDS.calm` (`npc-initiative-spells.mjs:19`), hardcoded in `scripts/` where the data test cannot see it; it is fixed and tested here.
- Left to code reads at implementation: the ids (Task 1) and where the `ready` map build sits.
- Types: `spellUuidFor`, `buildSpellUuidMap`, `spellUuid` are named the same in every task.
