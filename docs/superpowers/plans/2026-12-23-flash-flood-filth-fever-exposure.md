# Perilous Flash Flood: Filth Fever Exposure from a GM-Set Flood Kind Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Perilous Flash Flood's GM card names a GM-set flood kind and, for Repulsive Refuse only, carries a GM-whispered button that exposes the creatures the GM has targeted to filth fever (Fortitude DC 20) through the existing `applyExposure` path, skipping any creature immune to disease.

**Architecture:** One new leaf `scripts/hazard-flood-exposure.mjs` (the flood kinds, the card lines and button, the click handler) following the `hazard-action-trigger.mjs` button pattern (`data-` attribute button, a message flag marking the card used, `renderChatMessageHTML` binding); `hazardTurn`'s GM-card whisper in `hazard-turn.mjs` appends the leaf's card block for a Perilous Flash Flood; the affliction deps arrive through the existing `setHazardAfflictionCore` seam, so nothing imports `dungeon-combat.mjs`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-flash-flood-filth-fever-exposure-design.md` (Refs #3606, #3562, #3448, #3671, #3678).

**Depends on:** nothing unmerged: #3562's DC 20 filth-fever row (PR #3664) and #3448's GM card (`hazard-turn.mjs`) are on `main`.

## Global Constraints

- **Text (pf2e 8.7.2, hazard `Perilous Flash Flood`, level 10; read it from `~/pf2e-data/packs/pf2e/hazards/perilous-flash-flood.json`, never from memory):** five kinds: Acidic Runoff, Battering Waves, Repulsive Refuse, Sharp Debris, Sticky Goo. **Only Repulsive Refuse adds disease:** "Additionally, creatures who come into contact with the flood waters are exposed to filth fever (Fortitude DC 20)." The other four kinds have no disease. The hazard carries two passive items: `Burst Free` and `Filth Fever` (an `action` item, `system.traits.value` = `["disease"]`, no slug).
- **The flag:** `floodKind`, a module flag on the hazard ACTOR (`flags.pf2e-dungeon-crawl.floodKind`), one of `acidicRunoff`, `batteringWaves`, `repulsiveRefuse`, `sharpDebris`, `stickyGoo`. GM-set; read with `readHazardFlag(actor, "floodKind")` from `hazard-room-state.mjs` (never read from an update diff: a v14 `unsetFlag` is a ForcedDeletion object there). An unknown value counts as unset.
- **The card:** with a kind set the Flash Flood GM card names it; unset, it adds one line asking the GM to set the flag (the hint style #3678 standardises: a plain `<p><em>` line naming the flag and its five values). Only `repulsiveRefuse` adds the button "Expose the targeted creatures to filth fever (DC 20)". The card says the GM chooses who was in contact (the text says "come into contact", and the module cannot see the flood's path).
- **The click:** takes the creatures the GM has targeted (`game.user.targets`; the clicking GM), skips any immune to disease (`isImmuneToAffliction(actor, ["disease"])`; `applyExposure` already skips and posts "is unaffected" for it, so the plan reuses that and adds the note to the card summary), and runs each through `applyExposure({ combatant: { actor: hazardActor, token, name }, item: <the hazard's Filth Fever item>, target: <the creature's combatant>, afflictions }, { affliction: "Filth Fever" })`. The variant resolves from the hazard's own item (`resolveAfflictionForItem`, `afflictions.mjs:128`); the DC 20 save and stage track follow. With nothing targeted the card says so and applies nothing. The card is marked used by a message flag after the first click that exposes anyone (a second click is disabled); a click with nothing targeted leaves the button live.
- **Nothing else about the flood is modelled:** the Sickened save, damage, DC 30 save, forced move (#3671) and Swim rule stay GM-run. The reporter is asked to ticket the full Repulsive Refuse routine after #3671 lands (a File request; send it when the dispatcher says).
- `dungeon-combat.mjs` is NOT touched (frozen, #2388). `hazard-turn.mjs` gets one import and one appended expression in the GM-card whisper (~line 262). Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| hazard actor flag | `actor.getFlag("pf2e-dungeon-crawl", "floodKind")` a string; `actor.flags[MODULE_ID].floodKind` on a plain object | n/a | `hazard-room-state.mjs:19` (`readHazardFlag`) |
| Filth Fever item | `actor.items` a Collection (`Array.from(actor.items)`), `type: "action"`, `system.description.value` HTML, `system.traits.value` an Array | `items[]` with the same fields, `slug` null | pf2e pack read at planning; Task 1 reads it live |
| the exposing actor | `ctx.combatant = { actor, token, name }` (the shape `triggerHazardStrike` passes, `hazard-action-trigger.mjs:83`) | n/a | afflictions.mjs:429-440 |
| targeted creatures | `game.user.targets` a Set of Token **objects** (`token.actor`, `token.document`/`token.id`) | n/a | `battle-medicine.mjs:173` |
| the victim | a combatant of the module combat (`combat.combatants`), found by `tokenId` (the `triggerHazardStrike` rule); a targeted token with no combatant is reported, not exposed | n/a | hazard-action-trigger.mjs:78 |
| affliction deps | `afflictions = { table, hashOf, whisper, post, ... }` from `setHazardAfflictionCore` (a function of `combat`) | n/a | hazard-action-trigger.mjs:42-73 |
| chat card flag | `message.flags[MODULE_ID][CARD_FLAG] = { sceneId, hazardTokenId, used }`; the button carries a `data-pf2edc-flood` attribute | n/a | hazard-action-trigger.mjs:178-203 |

## Review Focus

- The button appears only when `floodKind` is `repulsiveRefuse`; any other kind, an unset flag and an unknown value show none.
- Unset (or unknown) flag: the card shows the hint and no button, and the rest of the card is unchanged.
- Clicking exposes each targeted creature once through the DC 20 row; a second click on the same card is disabled and exposes nobody twice.
- A creature immune to disease is skipped with a note (and `applyExposure` posts its own "unaffected" line).
- Nothing targeted: the card line says so, applies nothing and leaves the button live.
- A targeted token that is not in the combat, or whose exposure throws, is reported on the card without stopping the others.
- A Flash Flood whose `Filth Fever` text no longer matches the DC 20 row: `applyExposure` whispers "apply by hand" and throws; the click handler catches it per creature.
- A non-GM client never gets a live button.

## File Structure

- Create `scripts/hazard-flood-exposure.mjs`, `tests/hazard-flood-exposure.test.mjs`.
- Modify `scripts/hazard-turn.mjs` (import and one expression in the GM-card whisper), `scripts/module.mjs` (install the binder, one line beside `installHazardActionTrigger()`, ~972), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS (add the new leaf beside `hazard-action-trigger.mjs`).

---

### Task 1: Read the live Filth Fever item and the exposure seam

**Files:** none (a read-only live check; the result is a comment on the ticket and a note in the PR body).

- [ ] **Step 1: Read-only live check** (the ops-verifier or a read-only REST query; no writes): on a live Perilous Flash Flood hazard actor (or an unlinked scratch copy), read the `Filth Fever` item's `type`, `system.traits.value` (must contain `disease`) and `system.description.value`, and confirm `descriptionHash` of it equals the DC 20 row's `descriptionHash` in `data/npc-afflictions.json` (computed with a throwaway script via `npc-prose-table.mjs descriptionHash`, never typed). Confirm `applyExposure` accepts a hazard combatant as the source (`{ actor, token, name }`): `triggerHazardStrike` already passes that shape for Flesset Poison. Record any difference (an item name with trailing text, a differing hash) and stop the plan's Task 2 until it is reconciled.

### Task 2: The flood-exposure leaf, the card line and the button

**Files:** Create `scripts/hazard-flood-exposure.mjs`, `tests/hazard-flood-exposure.test.mjs`; Modify `scripts/hazard-turn.mjs`, `scripts/module.mjs`.

**Interfaces:**
- Consumes: `readHazardFlag(actor, key)` (`hazard-room-state.mjs`); `applyExposure(ctx, effect)`, `isImmuneToAffliction(actor, traits)` (`afflictions.mjs`); `whisperGmContent` (`combat-primitives.mjs`); the afflictions seam of `hazard-action-trigger.mjs` (export a read accessor `getHazardAfflictionCore()` there if none exists; the leaf must not import `dungeon-combat.mjs`).
- Produces: `FLOOD_KINDS` (the five slugs); `FLASH_FLOOD_NAME = "Perilous Flash Flood"`; `floodKindOf(actor): string | null`; `floodCardHtml(actor): string` (the kind line or the hint, the contact sentence, and the button only for `repulsiveRefuse`; empty string for any other hazard); `exposeFloodTargets(card, deps): Promise<{ exposed: string[], skipped: string[], failed: string[] }>`; `bindFloodButton(message, html, deps?)`; `installHazardFloodExposure(deps?)` (registers the `renderChatMessageHTML` hook only).

- [ ] **Step 1: Write the failing tests** (unlinked hazard actor with the pack's real `Filth Fever` item in the live shape: `items` a Collection-like with `Array.from`, `getFlag` live and a plain-`flags` variant; creature targets as Token-shaped objects; `applyExposure` injected through `deps.applyExposure`, `deps.targets`, `deps.afflictions`, `deps.whisper`): 
  - `floodCardHtml` for a non-Flash-Flood hazard returns `""`.
  - `repulsiveRefuse` returns a card with the kind named, the contact sentence and one `data-pf2edc-flood` button labelled "Expose the targeted creatures to filth fever (DC 20)"; each of the other four kinds names the kind and has no button; an unset flag and an unknown value return the hint line (naming `floodKind` and the five values) and no button.
  - `exposeFloodTargets` with two targets calls `applyExposure` twice with `{ affliction: "Filth Fever" }`, `ctx.combatant.actor` the hazard, `ctx.item` the hazard's Filth Fever item, `ctx.target` the victim combatant; returns both names in `exposed`.
  - A disease-immune target (`isImmuneToAffliction` true) is in `skipped` and `applyExposure` is not called for it.
  - Nothing targeted returns empty arrays, calls nothing and the card gets the line "No creatures are targeted: target the creatures the flood touched, then click again."
  - A targeted token with no combatant is in `failed`; `applyExposure` throwing for one is in `failed` and the rest still run.
  - `bindFloodButton`: a used card or a non-GM client disables the button; a GM click runs once, sets the card flag `used: true` only when someone was exposed, and a second click is a no-op.
  - A source-pin test: `hazard-turn.mjs` imports `floodCardHtml` from `./hazard-flood-exposure.mjs`, and `hazard-flood-exposure.mjs` does not import `dungeon-combat.mjs`.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-flood-exposure.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement** the leaf per the Interfaces (esc and listOf helpers as in `hazard-action-trigger.mjs`; the message flag key `floodCard` holding `{ sceneId, hazardTokenId, used }`; the victim combatant found by `tokenId` in `combat.combatants`, the `triggerHazardStrike` rule; each creature wrapped in its own try/catch that logs `#3606: ...` and records the name in `failed`; the click writes a summary whisper listing exposed, skipped (disease-immune) and failed names).
- [ ] **Step 4: Wire it:** in `hazard-turn.mjs` import `floodCardHtml` and append `${floodCardHtml(actor)}` to the GM-card whisper content (the `hazardTurn` whisper, ~line 262), so the card gains the block only for a Perilous Flash Flood; carry the card flag through `whisperGmContent` by extending it with an optional second `flags` argument (a backward-compatible change in `combat-primitives.mjs:3500`, covered by its existing tests plus one new case) or post the card with `ChatMessage.create` inside the leaf; in `module.mjs` add `installHazardFloodExposure();` beside `installHazardActionTrigger();`.
- [ ] **Step 5: Run to verify pass:** the new test, `tests/hazard-action-trigger.test.mjs`, `tests/hazard-turn-routine.test.mjs`, `tests/hazard-turn-wiring.test.mjs`, `tests/hazard-turn-room-state.test.mjs`, `tests/afflictions.test.mjs`, the `module.mjs` source-pin tests (`grep -ln "module.mjs" tests/*.test.mjs | xargs grep -ln readFileSync`) and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 6: Architecture docs** via `update-architecture-docs`: add the leaf to the prose of `docs/architecture.md` beside the #3446 / #3448 hazard paragraphs (imports `hazard-room-state.mjs`, `afflictions.mjs`, `combat-primitives.mjs`, `hazard-action-trigger.mjs`; imported by `hazard-turn.mjs` and `module.mjs`) and in `tools/generate-architecture-graph.mjs` GROUPS; run the cycle check (`hazard-turn.mjs` -> the leaf -> `hazard-action-trigger.mjs` -> `hazard-turn.mjs` is a cycle: if the leaf needs the afflictions accessor, move `getHazardAfflictionCore` into the leaf's own seam set from `module.mjs` instead, as `setHazardFloodAfflictionCore`); do not edit the Mermaid block.
- [ ] **Step 7: Commit** `git commit -m "feat(#3606): Perilous Flash Flood exposes targeted creatures to filth fever"`.

### Task 3: Live check

**Files:** none.

- [ ] **Step 1: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Perilous Flash Flood with `floodKind` unset shows the hint and no button; set to `repulsiveRefuse` and with two scratch creatures targeted (one with disease immunity), the button exposes one, notes the other, a DC 20 Fortitude save is rolled and the stage track starts; a second click does nothing. Set to `sharpDebris`: no button.

## Gate

- Targeted tests, the `module.mjs` source-pin tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3); the ticket goes to `verification`.

## Self-review

- Spec coverage: the GM-set `floodKind` flag, the kind line and the unset hint (Task 2); the `repulsiveRefuse`-only button and click through `applyExposure` with the hazard as source (Task 2); disease-immune skip; nothing-targeted note; the read-only live check first (Task 1); the five spec tests (Task 2, plus the used-card and failure cases); the live check (Task 3). The full Repulsive Refuse routine stays out (#3671).
- Found beyond the spec: `whisperGmContent` takes no flags (`combat-primitives.mjs:3500`), so the card's used flag needs a small backward-compatible extension or a leaf-owned `ChatMessage.create`; the leaf importing `hazard-action-trigger.mjs` for the afflictions seam would close a cycle with `hazard-turn.mjs`, so Task 2 Step 6 names the cycle check and its fix; the spec gives no UI to set `floodKind`, so the hint names the flag and the GM sets it with a macro or the flags editor (a settable control is left to a later ticket).
- Left to code reads at implementation: whether `getHazardAfflictionCore` exists as an accessor, the exact whisper line in `hazard-turn.mjs`, and the summary wording.
- Types: `FLOOD_KINDS`, `floodKindOf`, `floodCardHtml`, `exposeFloodTargets`, `bindFloodButton`, `installHazardFloodExposure` and the `floodCard` message flag are named the same in every task.
