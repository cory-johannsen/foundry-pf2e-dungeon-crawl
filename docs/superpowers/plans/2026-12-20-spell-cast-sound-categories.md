# Spell Cast Sound Categories Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A cast card for a spell that rolls nothing plays a category sound (human casters and the AI path), through new empty-pool slots that fall back to the bundled `card-arcane.ogg`.

**Architecture:** A pure `scripts/spell-cast-sounds.mjs` (`castSlotForSpell(spell)`); new slots registered in `scripts/sound-slots.mjs` through the existing `SLOT_FALLBACK` mechanism (empty default pool, fallback slot `spellHit`, whose bundled file is `card-arcane.ogg`); a no-roll branch in `scripts/human-combat-sounds.mjs` `soundSlotForMessage` and its hook; the AI cast path calls the same mapper; an audit tool with a ratchet fixture.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-20-spell-cast-sound-categories-design.md` (#2974, a tracker; stays open)

## Global Constraints

- Today `soundSlotForMessage` returns `null` when `message.flags.pf2e.context` is missing (`human-combat-sounds.mjs` ~67-70), and a spell cast card has `flags.pf2e.origin.type === "spell"` and no `context`. The new branch applies ONLY then: `origin.type === "spell"`, no `context` → `castSlotForSpell(message.item)`; every message with a `context` is unchanged and keeps its precedence. No new audio files.
- Categories and projected pack counts (the spec's; the audit tool re-measures them): castTeleport 49, castDetect 40, castLight 18, castIllusion 94, castPolymorph 84, castWind 28, castEarth 44, castWater 23, castBlessing 85, castSummon 14, castGeneric 602. The spec's override table starts with Shield → `castWard` and Bless → `castBlessing` (so `castWard` is a slot too: the worker adds it to the list and the projected count). Rules read the spell's traits and name in order, first match wins; overrides (by slug) beat trait rules. Exact rule order, the final override list and pool names are the worker's, recorded in the audit fixture.
- Slot mechanics: each new key `castX` is added to `SLOT_FALLBACK` with value `"spellHit"`, gets `SLOT_DEFAULTS[k] = []` by the existing loop, and so lands in `SLOTS_WITHOUT_BUNDLED` (as the #2236 reaction slots do); `tests/condition-slot-audit.test.mjs` and `tests/sound-slots.test.mjs` show what else a new slot key must satisfy (sound index tag header #2788, SHORTLIST/`SHORTLIST_NAME_PATTERNS`, preview app listing: grep for `reactionShieldBlock` across `scripts/`, `tools/sound-index.mjs` and `tests/` and mirror every place it appears). Shortlist/pattern fixtures use fake `modules/fake-pack` names, never the real PSFX layout.
- Human path plays through the existing hook (`createHumanCombatSoundHandler`, once per message id, active GM only, module combat only) — no change to those guards. AI path: find where the module's own spell cast posts its cast without a roll (`grep -n "castSpell\|origin.*spell" scripts/combat-leaves*.mjs scripts/dungeon-combat.mjs` and where `playSpellAttackSound`/`playSlotKey` in `scripts/dungeon-sound.mjs` ~334-376 are called) and add one call to `playSlotKey(castSlotForSpell(spell))` for a spell with no attack, no save and no damage roll; new logic in the new module, only the call site in `dungeon-combat.mjs` if that is where the cast lives (#2388).
- Live shape: cast card `flags.pf2e.origin.type` plus the spell uuid; `system.traits.value` is an Array on the live item and in the pack. Task 1 Step 1 confirms both with a read-only live query (a cast card in chat history) before fixtures are written; fixtures carry the live message shape next to the compendium spell shape.
- Deployment impact: `scripts/` change, world reload. Run `update-architecture-docs` in the PR (new module; `GROUPS` list). No `module.json` edits; targeted tests only.

## Review Focus

- A rolled message (attack, save, damage, heal) plays exactly what it did before; precedence untouched. Task 2.
- A cast card for Shield plays `castWard`; Bless `castBlessing`; an unmatched spell `castGeneric`; a spell whose own traits match two rules gets the first. Task 1.
- An empty pool plays `card-arcane.ogg` (never silence); a configured pool plays its file. Task 2.
- A non-spell message with no context (a plain chat line) plays nothing. Task 2.
- A spell with no traits or an unreadable item does not throw and maps to `castGeneric`/null as the mapper states. Task 1.
- The ratchet fails when a pack spell changes category without a regenerated, reviewed fixture. Task 3.

---

### Task 1: The mapper

**Files:** Create `scripts/spell-cast-sounds.mjs`; Test `tests/spell-cast-sounds.test.mjs`.

**Interfaces:** Produces `CAST_SLOTS: string[]`, `castSlotForSpell(spell): string` (always a member of `CAST_SLOTS`; `castGeneric` when nothing matches or the spell is unreadable), `CAST_SLOT_OVERRIDES: Record<slug, slot>`.

- [ ] **Step 1:** Read-only live check of a cast card and a spell's traits (see Global Constraints); note the result on #2974. **Step 2: Write the failing tests:** each category with a real pack spell in the compendium shape and a live-shaped copy (a trait-rule hit per category; Shield → castWard and Bless → castBlessing by override even if a trait rule would say otherwise; rule order; unreadable spell → castGeneric).
- [ ] **Step 3:** `npx vitest run tests/spell-cast-sounds.test.mjs`, FAIL. **Step 4: Implement. Step 5:** PASS. **Commit** `feat(#2974): a pure spell-to-cast-sound mapper`.

### Task 2: Slots, the human hook and the AI path

**Files:** Modify `scripts/sound-slots.mjs` (slots), `scripts/human-combat-sounds.mjs` (no-context spell branch), the AI cast call site (see Global Constraints), the sound index/shortlist/tag-header files found by the `reactionShieldBlock` grep. Tests: `tests/sound-slots.test.mjs`, `tests/human-combat-sounds.test.mjs`, `tests/human-combat-sound-hook.test.mjs`, `tests/dungeon-sound-slots.test.mjs`, the AI path's test file, `tests/sound-index-tag-list.test.mjs`.

- [ ] **Step 1: Write the failing tests:** every `CAST_SLOTS` key resolves with an empty pool to the `spellHit` fallback (`fallbackSlotFor`) and is in `SLOTS_WITHOUT_BUNDLED`; `soundSlotForMessage` on a live-shaped cast card (no `context`, `origin.type` "spell", `item` a Shield-like spell) returns `castWard`; a card for a spell with rolls but that arrives WITH a `context` returns what it did before (reuse existing cases); a no-context non-spell message returns `null`; the handler plays once per message id; the AI cast of a no-roll spell plays its slot and an attack/save spell plays what it did.
- [ ] **Step 2: Run to verify failure. Step 3: Implement. Step 4: Run, PASS. Commit** `feat(#2974): non-rolling spells play a cast category sound`.

### Task 3: The audit tool and ratchet

**Files:** Create `tools/audit-spell-sounds.mjs` (reads `~/pf2e-data` like `tools/audit-toggle-marked-effects.mjs`: `pf2eDataDirOrExit`, `readPackDocs`), `tests/fixtures/spell-sound-audit.json` (generated: category per spell slug, counts, the generic list), `tests/spell-sound-audit.test.mjs`.

- [ ] **Step 1: Write the failing tests:** the tool's pure `buildSpellSoundAudit(spells)` on a fixture slice is deterministic and sorted; the ratchet: the committed fixture equals a fresh regeneration from the pack (skipped locally without a pf2e checkout, failing under `CI` like #2197's test; reuse its helper if `tools/lib/pf2e-description-hashes.mjs` has merged), and every category in it is a member of `CAST_SLOTS`.
- [ ] **Step 2: Run to verify failure. Step 3:** implement, run the tool against `~/pf2e-data` (8.7.2), compare counts with the spec's projection, and record the differences in the PR body. **Step 4: Run, PASS. Commit** `feat(#2974): a spell cast sound audit and ratchet`.

### Task 4: Docs and gate

- [ ] **Step 1:** Run `update-architecture-docs`. **Step 2:** run every new and touched test file plus the ~31 whole-`scripts/` scan guards, `tests/combat-module-cycles.test.mjs`, `tests/dungeon-combat-reexports.test.mjs` and the sound tests above through `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run <files>`; green.
- [ ] **Step 3:** PR "Refs #2974, stays open" (no closing keyword; the ticket is a tracker), automerge with explicit `--subject/--body`; #2974 to `in review`, then `verification`. The ops-verifier checks live in the zz scratch scope (`noRewards`, `holdAi` set): a Shield cast by a scratch actor in module combat plays a sound (the fallback `card-arcane.ogg` with empty pools). Deployment impact: world reload.

## Self-review

Spec design bullets: mapper Task 1; overrides Task 1; hooks Task 2; slots/index/header/shortlist Task 2; audit tool and ratchet Task 3; live shape Task 1 Step 1; architecture Task 4.
