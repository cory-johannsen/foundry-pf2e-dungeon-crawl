# Hazard GM Card: A Button That Fills the `channels` Flag Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A hazard's GM card, when `channels` is the missing prerequisite (the Lava Flume Tube), gets a button that sets the `channels` actor flag from exactly four selected tokens or drawings in reading order, with a confirmation before replacing a full valid set.

**Architecture:** A new leaf `scripts/hazard-channels-button.mjs` builds the button markup, bound for the GM in `renderChatMessageHTML` (the Flash Flood button precedent, `hazard-flood-exposure.mjs`), and does the pure point-picking and the `setFlag` write; `hazard-flag-hints.mjs`' card hint (#3678, merged) and `hazard-turn.mjs`' card builder include the button beside the hint; `module.mjs` registers the binding.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-26-hazard-channels-button-design.md` (Refs #3757, #3678, #3448, #3606).

**Depends on:** #3678's flag registry (`scripts/hazard-flag-hints.mjs`), merged (`160ad0d32`). Nothing unmerged.

## Global Constraints

- **The button:** "Set the channels from the selected tokens or drawings" (a `data-pf2edc-channels` button), rendered beside the #3678 hint only when `channels` is in the card's `problems` (`cardHintsHtml`); bound for the GM only (`game.user.isGM`). When the actor already holds a full valid set (`channelsState(actor).valid === 4`) the label reads "Replace the channels (4 valid now)" and a confirmation dialog precedes the write; declining changes nothing.
- **Sources:** the GM's controlled tokens OR the GM's controlled drawings, never both. A token gives its centre in scene pixels (`x + width * gridSize / 2`, `y + height * gridSize / 2`); a drawing the centre of its bounds. The hazard's own token is ignored. Tokens and drawings both selected: nothing is written and the GM is whispered "select tokens or drawings, not both".
- **Exactly four:** fewer or more than four sources write nothing and whisper "N selected; the channels need exactly 4"; the module never guesses which four.
- **Order:** reading order (top to bottom by y, then left to right by x), not click order; Task 1 checks the routine uses only the index.
- **Overwrite:** no flag or fewer than four valid points writes at once; a full valid set asks first. The new array is four `{ x, y }` with NO `disabled` markers (a re-pick starts fresh), and the whisper says old markers were reset when it replaced any.
- **The write:** `actor.setFlag(MODULE_ID, "channels", points)` on the hazard token's own actor (so it works for unlinked hazards, as #3678's console line does); whisper "channels set: (x, y) ...". The next hazard turn runs the routine; the click does not. The written flag passes the four-valid-points check `roomStepsProblems` uses, so the hint disappears from later cards.
- **Left out:** a hazard sheet field (#3759) and dragging points.
- `dungeon-combat.mjs` is not edited. The leaf imports no combat code. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| channels flag | actor flag `pf2e-dungeon-crawl.channels`: `[{ x, y, disabled? }]`, four valid points | n/a | hazard-room-state.mjs:7, hazard-flag-hints.mjs:50-66 |
| selection | `canvas.tokens.controlled` (TokenObjects with `document.x/y/width/height`), `canvas.drawings.controlled` (DrawingObjects with `document.x/y`, `shape.width/height`) | n/a | Task 1 |
| card | chat message flags on the hazard card (hazard token id, scene id); `cardHintsHtml(found, problems, actor, { tokenId, hazardName })` | n/a | hazard-turn.mjs:324 |
| precedent | `bindFloodButton(message, html, deps)` finds `[data-pf2edc-flood]`, GM only, marks the card used | n/a | hazard-flood-exposure.mjs:104 |

## Review Focus

- Four tokens write four sorted centre points; four drawings do the same.
- Three, five, mixed or none write nothing and whisper.
- An existing full set asks first and declining leaves it; a partial set is replaced without asking, markers reset.
- The hazard's own token in the selection is ignored; a player's click does nothing.
- The written flag satisfies `roomStepsProblems` (the hint disappears); a throwing `setFlag` is reported to the GM and never thrown.

## File Structure

- Create `scripts/hazard-channels-button.mjs`, `tests/hazard-channels-button.test.mjs`.
- Modify `scripts/hazard-flag-hints.mjs` or `scripts/hazard-turn.mjs` (the card builder, to append the button), `scripts/module.mjs`, `lang/en.json` (button, confirmation and whisper words), `README.md` (one line), `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS; extend the hazard card tests.

---

### Task 1: Read the selection shapes and the routine's use of channel order

**Files:** none (read-only; findings go in the PR body and the table above).

- [ ] **Step 1: Read** how `hazard-routine-room.mjs` uses `channelsOf` (index only, or does it assume an order?), how the Flash Flood card flags carry the scene and token ids (`floodCardFlags`) and `hazard-turn.mjs` ~324, and the Foundry v14 shapes of controlled Tokens and Drawings (origin, width, height, `shape`) to compute the centre points.
- [ ] **Step 2: Live read (ops-verifier, read-only):** with two scratch tokens and two scratch drawings selected, the values of `canvas.tokens.controlled[i].document` and `canvas.drawings.controlled[i].document` (`x`, `y`, `width`, `height`, `shape`).

### Task 2: The leaf and the pure picking

**Files:** Create `scripts/hazard-channels-button.mjs`, `tests/hazard-channels-button.test.mjs`.

**Interfaces:**
- Produces: `pickChannels(selection, { hazardTokenId, gridSize }): { points } | { problem: "mixed" | "count", n }`; `channelsButtonHtml(actor, { tokenId }): string`; `applyChannels(card, deps): Promise<{ set, replaced }>` (the whisper and the write).

- [ ] **Step 1: Write the failing tests** (an unlinked Lava Flume Tube hazard token, Foundry-shaped controlled tokens and drawings): four tokens give four reading-order centre points, four drawings the same; three, five, mixed and none give the problems and no write; the hazard's own token is ignored; an existing full set asks (`deps.confirm`) and declining leaves it; a partial set is replaced without asking and markers are dropped; a non-GM click does nothing; the button label switches to "Replace the channels (4 valid now)" on a full set; the written flag leaves `roomStepsProblems` without `channels`; a throwing `setFlag` whispers and does not throw.
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-channels-button.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf (importing only `hazard-flag-hints.mjs`' `channelsState`/registry helpers and `combat-primitives.mjs`' `whisperGmContent`; confirm no cycle) and the lang keys.
- [ ] **Step 4: Run to verify pass.** Expected: PASS.
- [ ] **Step 5: Commit** `git commit -m "feat(#3757): the channels picker"`.

### Task 3: Wire the card, the hook, docs and the live check

**Files:** Modify the card builder, `scripts/module.mjs`, `README.md`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`; Test the hazard card tests.

- [ ] **Step 1: Write the failing tests:** a Lava Flume Tube card with the `channels` problem contains the button and the #3678 hint; a card without the problem has no button; `bindChannelsButton` finds `[data-pf2edc-channels]`, is GM-only and never throws; the existing card and flood tests are unchanged.
- [ ] **Step 2: Run to verify failure:** the card tests. Expected: FAIL.
- [ ] **Step 3: Implement** the card inclusion, `bindChannelsButton` (modelled on `bindFloodButton`) and its `renderChatMessageHTML` registration in `module.mjs`; one README line.
- [ ] **Step 4: Run to verify pass:** the card tests, `tests/hazard-flag-hints*.test.mjs`, `tests/hazard-flood-exposure*.test.mjs`, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-channels-button.mjs` imported by the card builder and registered in `module.mjs`; the hazard paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** a scratch Lava Flume Tube with no channels: its GM card shows the button; select four scratch tokens, click: the flag holds four reading-order points and the next card has no hint; click again with four others: a confirmation appears; declining leaves the flag; one token fewer: a whisper and no write.
- [ ] **Step 7: Commit** `git commit -m "feat(#3757): the hazard card sets the channels"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 3 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the button and its GM-only binding (Task 3); tokens or drawings, exactly four, reading order, the hazard's token ignored (Task 2); overwrite with confirmation and marker reset (Task 2); the write and whisper (Task 2); the live selection read first (Task 1); the six spec tests (Tasks 2-3).
- Found beyond the spec: #3678 has merged (`hazard-flag-hints.mjs` exports `channelsState`, `cardHintsHtml`), so the button depends on nothing unmerged; the leaf takes the confirm dialog by dep so it is testable.
- Left to code reads at implementation: Task 1's selection shapes and card-flag ids, and which file appends the button.
- Types: `pickChannels`, `channelsButtonHtml`, `applyChannels`, `bindChannelsButton`, `data-pf2edc-channels` are named the same in every task.
