# Sneak Attack Sound Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A landed Strike that is a sneak attack plays its own sound (new slot `strikeSneakAttack`) in place of the weapon's normal hit sound, for player characters and NPC rogues alike, with the existing priorities kept: blocked, then critical sting, then sneak attack, then the weapon hit; misses unchanged.

**Architecture:** A pure reader `attackIsSneakAttack(attackMessage)` beside `attackSawOffGuard` in `scripts/npc-own-event.mjs`; a `sneakAttack` field on the strike sound context (`strikeSoundContext` in `scripts/dungeon-combat.mjs`, both Strike call sites); the priority in `strikeSlotKey` (and `strikeSoundPath`) in `scripts/dungeon-sound.mjs`; the slot, its bundled fallback and its shortlist in `scripts/sound-slots.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, vitest.

**Spec:** `docs/superpowers/specs/2026-12-12-sneak-attack-sound-design.md`; builds on #2120 (slots, shortlist), #1701 (`attackSawOffGuard`), #2200 (shortlist layout), #2326.

## Global Constraints

- Detection: the attack message's roll options (`flags.pf2e.context.options`) hold **both** `item:tag:sneak-attack` and `target:condition:off-guard`. Read both an Array and a Set.
- Slot `strikeSneakAttack` with a bundled fallback and a GM override like every slot. Shortlist folder names only, nothing copied into the repo (PSFX licence: no redistribution, no AI/ML use): PSFX `weapon-attacks/sword`, `weapon-swooshes/light`, `impacts/slashing`; Game Audio Bundles `gAudioBundle-1/src/Airy Whooshes`, `gAudioBundle-4/src/Whooshes`.
- Priority on a landed hit (`outcome === "success"`): `blocked` first, then the weapon hit when the outcome is a critical (`criticalSuccess` keeps the shared sting, which already comes first), then sneak attack, then the weapon hit slot. Misses and critical failures unchanged.
- Players and NPC rogues alike, at both call sites that play strike sounds. An NPC "Sneak Attack" that adds precision damage only in prose carries no weapon tag and stays silent; the audit notes it.
- Runtime change (`scripts/`): world reload, no restart. The worker bumps `module.json` `version` (fetch first; never reuse a number) and the manifest `download` URL, unless #2386's assign-version job is live; this plan PR is docs-only. "Refs #2233, stays open".

## Live shape of the fields read

Read from the pf2e source and the module; Task 2 Step 1 is the live confirmation.

| Field | Compendium shape | Live shape |
|---|---|---|
| tag source | `class-features/sneak-attack` has an `ItemAlteration` `other-tags` = `sneak-attack` on agile, finesse and non-thrown ranged weapons, plus `DamageDice` predicated on `item:tag:sneak-attack` and `target:condition:off-guard` | the prepared weapon's `system.traits.otherTags` is an **Array** holding `sneak-attack`; pf2e's `getRollOptions("item")` turns each into `item:tag:<tag>` (pf2e.mjs `...i.map((t) => \`${e}:tag:${t}\`)`), so the Strike's attack roll options should hold `item:tag:sneak-attack` |
| attack message options | n/a | `message.flags.pf2e.context.options` is an **Array** of strings once the message is created (flags are serialised); a Set can appear only on an in-memory roll context, so the reader accepts both |
| off-guard half | n/a | `target:condition:off-guard` in the same Array (read today by `attackSawOffGuard`, Array only) |
| NPC glossary Sneak Attack | `bestiary-ability-glossary-srd/sneak-attack`: `DamageDice` predicated only on `target:condition:off-guard` (no item tag) | an NPC carrying that ability has no `item:tag:sneak-attack` on its Strikes, so it is silent under the spec's rule (owner-review point 1) |
| slot tables | `BUNDLED_FILES`, `SLOT_DEFAULTS`, `BUNDLED_FALLBACK`, `SHORTLIST` | plain objects; `tests/sound-slots.test.mjs` pins the slot count (`14 + 2 + 20 + 1`) |

Type branches: options as Array and as Set; both, either one and neither option; outcome success, critical success, blocked success, failure; each in the tests with the live Array and the Set.

## Review Focus

- A critical sneak attack plays the critical sting, not the sneak sound (Task 1).
- A blocked sneak attack plays the block sound (Task 1).
- Only one of the two options, or an off-guard target without the tag, plays the normal weapon hit (Task 2).
- A message with no options at all (an NPC synthetic Strike) does not throw (Task 2).
- A GM override and an absent pack fall back to the bundled sound like every slot (Task 1).
- Both Strike call sites pass the attack message (Task 2).

## Planner findings

- **The spec's damage-dice fallback cannot work at the sound's moment.** Strike sounds play at the attack roll, before damage is rolled, so "read the damage roll's precision dice" is unavailable there. The live gate (Task 2 Step 1) therefore has one alternative that is available then: read the Strike item's own `item:tag:sneak-attack` through `strike.item.getRollOptions("item")`. If neither the message options nor the item carry the tag, the slot ships with the reader returning false and the audit says why (the spec's "ship it off").
- **pf2e already builds `item:tag:<tag>` from `otherTags`** (source above), so the primary path is expected to work.
- **NPC glossary Sneak Attack is silent** under the spec's rule (no item tag, only the off-guard predicate); that is Owner-review point 1, not extended here.
- **Bundled fallback reuses an existing file.** The fallback for the new slot is the existing bundled `strike-hit-piercing.ogg` (no new binary asset in this plan); a distinct bundled sound would be an owner decision.
- **Slot count tests** (`tests/sound-slots.test.mjs`: `14 + 2 + 20 + 1`, and `BUNDLED_FALLBACK` keys equal `SLOT_DEFAULTS` keys) move to 39.

---

### Task 1: The slot, its shortlist and the priority

**Files:**
- Modify: `scripts/sound-slots.mjs` (`BUNDLED_FILES`, `SHORTLIST`), `scripts/dungeon-sound.mjs` (`strikeSlotKey`, `strikeSoundPath`, header comment: remove the "no sound" scope note)
- Test: `tests/sound-slots.test.mjs`, `tests/dungeon-sound-slots.test.mjs`, `tests/sound-shortlist-layout.test.mjs`, `tests/dungeon-sound.test.mjs`

**Interfaces:**
- Produces: slot key `strikeSneakAttack` (default pool `[<bundled strike-hit-piercing.ogg path>]`, fallback the same); `strikeSlotKey(outcome, { isRanged, weaponGroup, damageType, blocked, sneakAttack })` returns `"strikeSneakAttack"` for `success` when not blocked and `sneakAttack === true`, in front of the weapon hit slot, behind `blocked`; `criticalSuccess` is unchanged. `strikeSoundPath` gets the same rule through `soundPath`.

- [x] **Step 1: Write the failing tests:** `strikeSlotKey("success", { sneakAttack: true, damageType: "slashing" })` is `strikeSneakAttack`; with `blocked: true` it is `strikeBlocked`; `criticalSuccess` with `sneakAttack` is `strikeCriticalHit`; `failure` and `criticalFailure` with `sneakAttack` are unchanged; `sneakAttack` absent or false is today's mapping (the existing assertions stay); the slot table has the new slot (count `14 + 2 + 20 + 1 + 1`), `BUNDLED_FALLBACK` and `SLOT_DEFAULTS` agree; the shortlist for `strikeSneakAttack` is exactly the five folder names above, each passing `isAllowedSoundFolder`, none under PSFX's `creature/`; an override for the slot validates and plays; an absent pack falls back to the bundled path.
- [x] **Step 2: Run to verify they fail.** `npx vitest run tests/sound-slots.test.mjs tests/dungeon-sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs tests/dungeon-sound.test.mjs` FAIL.
- [x] **Step 3: Implement.** The sound preview lists the slots from the tables; verify the new slot appears in `tests/sound-preview-app.test.mjs` (add an assertion if it enumerates).
- [x] **Step 4: Run to verify they pass.** PASS.
- [x] **Step 5: Commit** `feat(#2233): sneak attack sound slot and priority`.

---

### Task 2: Detection at both Strike call sites

**Files:**
- Modify: `scripts/npc-own-event.mjs` (new `attackIsSneakAttack`), `scripts/dungeon-combat.mjs` (`strikeSoundContext(strike, target, attackMessage)` and its two call sites near `playStrikeSound`, ~14892 and ~21670)
- Test: `tests/npc-own-event.test.mjs` (or the file that tests `attackSawOffGuard`: `grep -ln attackSawOffGuard tests`), a new `tests/strike-sound-context.test.mjs`

**Interfaces:**
- Consumes: Task 1's `sneakAttack` field.
- Produces: `attackIsSneakAttack(attackMessage, strikeItem = null) => boolean`: true when the message's options (Array or Set) hold `item:tag:sneak-attack` **and** `target:condition:off-guard`; when the tag is absent from the message but `strikeItem?.getRollOptions?.("item")` holds it, that counts for the tag half (the available fallback); never throws on a missing message, options or method. `strikeSoundContext` returns `sneakAttack` from it; both call sites pass `attackMessage` and the Strike item they already hold.

- [x] (skipped: live gate, left to the ops-verifier) **Step 1 (live gate, worker):** on a live rogue's Strike with a sneak-attack-eligible weapon, read-only: print the attack message's `flags.pf2e.context.options` and `strike.item.getRollOptions("item")` filtered for `sneak-attack` / `off-guard`, once at an off-guard target and once at a target that is not. Record on the ticket which source carries the tag. If neither does, ship the reader returning false and say so on the ticket. A live Strike is a Foundry write (a roll message): do it only with the owner's explicit confirmation, or ask for the owner's playtest.
- [x] **Step 2: Write the failing tests:** both options as an Array: true; as a Set: true; only the tag: false; only off-guard: false; neither: false; no message, no flags, options missing or not a collection: false without throwing; tag only on the item (`getRollOptions` returns the Array) plus off-guard on the message: true; a throwing `getRollOptions`: false; `strikeSoundContext` carries `sneakAttack: true` for the live-shaped message and `false` for an NPC synthetic Strike with no options; both call sites pass the message (assert through the existing source-shape test style or a spy on `playStrikeSound`).
- [x] **Step 3: Run to verify they fail.** FAIL.
- [x] **Step 4: Implement.**
- [x] **Step 5: Run to verify they pass,** plus the neighbours: `npx vitest run tests/npc-own-event.test.mjs tests/strike-sound-context.test.mjs tests/dungeon-sound-slots.test.mjs`. PASS.
- [x] **Step 6: Commit** `feat(#2233): detect sneak attacks for strike sounds`.

---

### Task 3: The audit and the version bump

**Files:**
- Modify: `scripts/dungeon-sound.mjs` header (the NPC prose-only and glossary note), `module.json` (`version`, `download`)
- Test: `tests/module-manifests.test.mjs`

- [x] **Step 1: Write the audit note** in the `dungeon-sound.mjs` header: the sneak attack is detected from the weapon tag plus off-guard; an NPC ability that adds precision damage only in prose or through the glossary Sneak Attack (no item tag) is silent.
- [x] **Step 2: Bump the version** (fetch first; never reuse a number; edit the `download` URL), unless #2386's job is live; `npx vitest run tests/module-manifests.test.mjs tests/sound-slots.test.mjs tests/dungeon-sound-slots.test.mjs tests/sound-shortlist-layout.test.mjs tests/dungeon-sound.test.mjs tests/strike-sound-context.test.mjs` PASS; one full suite on the branch before the PR.
- [x] **Step 3: Commit** `feat(#2233): sneak attack sound (v<version>)`. Open the PR with `--auto` and an explicit `--subject/--body` ("Refs #2233, stays open"); the ticket moves to `verification`.

---

## Gate

- **Architecture impact:** none (edits to the sound files and the strike call site); no import changes, so no `docs/architecture.md` refresh.
- **Deployment impact:** `scripts/`: world reload after the update, no restart, no `ops` ticket. The packs must be present on the live Foundry for the pack sounds to play, as for the other slots.
- **Verification (live, ticket to `verification`):** the owner picks the sound by ear in the sound preview first; a live rogue Strike at an off-guard target plays it, at a target that is not off-guard plays the normal weapon hit.
- **Owner-review points:** (1) an NPC using the bestiary glossary Sneak Attack (no weapon tag) stays silent under the spec's rule; extending detection to "owns that ability" is a scope decision; (2) the bundled fallback reuses `strike-hit-piercing.ogg` instead of a new asset; (3) if the live gate finds the tag nowhere, the slot ships inert.
