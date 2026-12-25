# Hazard Parts: a Token HUD Control for `hazardPartDisabled` Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A GM clicks a button in the token HUD of a hazard part token to mark it disabled (and click again to re-enable it), instead of running a README macro; the click rolls nothing and whispers the live-part count.

**Architecture:** A new leaf `scripts/hazard-part-hud.mjs` exports `handlePartDisableHud(app, element, overrides?)`, registered once in `scripts/module.mjs` beside the other `renderTokenHUD` lines (the `handleRegurgitateHud` pattern, `scripts/regurgitate-hud.mjs`); it reads the token's reviewed routine row (`routineFor`, `hazard-turn.mjs`) for `parts`, reads and writes the token flag `hazardPartDisabled` (`PART_DISABLED_FLAG`, `hazard-parts.mjs`), and counts through `liveParts`/`bindParts`.

**Tech Stack:** Foundry VTT 14, PF2e 8.7.2, ESM `scripts/*.mjs`, vitest.

**Spec:** `docs/superpowers/specs/2026-12-25-hazard-part-hud-design.md` (Refs #3689, #3451, #3581, #3688).

**Depends on:** nothing unmerged. It reads the flag registry of the #3678 plan only if that has merged (the flag's name and shape are the registry's; no hard dependency).

## Global Constraints

- **Pack Disable text (read from the pack):** Malevolent Mannequins: Thievery (master) to jam one, or Religion (expert) twice to exorcise one; Telekinetic Swarm Trap: Thievery DC 32 per decoration or Dispel Magic. Disabling is a skill-check outcome the GM judges; the control records it and **rolls nothing**.
- **When it shows:** GM only (`game.user.isGM`), on a token whose actor's reviewed routine row (`routineFor(token.actor)`) has `parts`. It does not require the whole set to bind (a part can be marked before the encounter). Nothing shows for a player, a token with no parts row, or a token with no actor.
- **Button:** a `control-icon` `<button type="button">` with `data-action="pf2edc-part-disable"` appended to `.col.right` (else the root); any earlier button of ours is removed first so a re-render never duplicates it. Enabled part: a "disable" icon, title and aria-label "Mark <parts.name> disabled (it costs the haunt 3 actions)" (the 3 from `ACTIONS_PER_PART`). Disabled part: the `active` class and the title "<parts.name> is disabled: click to re-enable". State is always read from the token's flag, never cached. Both strings are language keys (`PF2EDC.Hazard.PartHud.*`) in `lang/en.json`.
- **Click:** sets the token flag `hazardPartDisabled` true, or `unsetFlag`s it on re-enable (a v14 `unsetFlag` is a ForcedDeletion in update diffs: nothing reads the diff here, the readers use `getFlag`), then whispers one GM line: "<token name> disabled: 2 of 3 parts still act (6 actions)" with counts from `liveParts(bindParts(...), { lostWhen })` and `actionBudget`, the counts omitted when the set does not bind. A failing write is a console error and a GM whisper "could not mark ...", never a throw.
- **Status marker:** a disabled part also gets a core inactive-style status on the token (`toggleActiveEffect`); Task 1 checks it works on an unlinked hazard token in Foundry 14; if it does not, the button and whisper are the whole control (the plan then drops this step).
- **README:** the macro paragraph for `hazardPartDisabled` becomes "use the token HUD button", the macro kept as a fallback line.
- **Left out:** a hazard sheet control (no pattern in the module) and automating the disable checks.
- `dungeon-combat.mjs` is not edited. Agents never bump `module.json`. Deployment impact: world reload.

## Live data shape

| Field | Live shape | Compendium shape | How checked |
|---|---|---|---|
| HUD | `renderTokenHUD(app, element)`: `app.object.document` the token document, `element` an HTMLElement (v14; jQuery tolerated as `element[0]`) | n/a | regurgitate-hud.mjs:171 |
| flag | token flag `flags["pf2e-dungeon-crawl"].hazardPartDisabled` boolean, read with `getFlag` | n/a | hazard-parts.mjs:43 |
| row | `routineFor(actor).parts = { count, name, lostWhen? }` | `data/hazard-routines.json` | hazard-parts.mjs |
| parts | `bindParts(scene, anchorToken, { count, combatants })` the bound part tokens or null | n/a | hazard-parts.mjs:25 |
| unlinked token | `token.actor` a synthetic actor of the world actor | n/a | hazard-parts.mjs:8 |

## Review Focus

- A GM sees the button on a part token; a player does not; a non-parts hazard and a creature token have none.
- A click sets the flag and `isPartLive` returns false; a second click clears it and the part is live again; the Swarm Trap (`lostWhen: "disabled"`) counts the part lost on the flag alone.
- The whisper's counts match `liveParts`/`actionBudget`; with an unbound set the line has no counts.
- A re-render never duplicates the button; the title reflects the flag at render time.
- A throwing flag write or an unreadable row never throws out of the HUD hook.

## File Structure

- Create `scripts/hazard-part-hud.mjs`, `tests/hazard-part-hud.test.mjs`.
- Modify `scripts/module.mjs` (one `renderTokenHUD` line and the import), `lang/en.json`, `README.md`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs` GROUPS.

---

### Task 1: Live check on an unlinked hazard token

**Files:** none (read-only; results go in the PR body).

- [ ] **Step 1: Read-only live check** (ops-verifier, one scratch write under its own approval): on a scratch unlinked Malevolent Mannequins token in Foundry 14, (a) `renderTokenHUD` fires with `app.object.document` the token and an HTMLElement with a `.col.right`; (b) `token.setFlag("pf2e-dungeon-crawl", "hazardPartDisabled", true)` and `unsetFlag` work and `getFlag` reads them back, and `isPartLive` follows; (c) `token.toggleActiveEffect({ id: "dead" or the inactive status id, ... })` or its v14 equivalent adds and removes a status icon on an unlinked token without touching the base actor. Record the status id.

### Task 2: The HUD control

**Files:** Create `scripts/hazard-part-hud.mjs`, `tests/hazard-part-hud.test.mjs`; Modify `scripts/module.mjs`, `lang/en.json`, `README.md`, `docs/architecture.md`, `tools/generate-architecture-graph.mjs`.

**Interfaces:**
- Produces: `handlePartDisableHud(app, element, overrides?)` (`overrides = { run?, deps? }` test seams); `togglePartDisabled(token, deps): Promise<{ disabled: boolean, live?: number, total?: number }>`; `partHudTitle(row, disabled): string`.

- [ ] **Step 1: Write the failing tests** (a token document with `getFlag`/`setFlag`/`unsetFlag` as Foundry 14 provides, on the real Mannequins and Swarm Trap actors; an HTMLElement stub with `.col.right`): a GM sees the button on a part token, a player does not, a non-parts hazard and a creature token have none; a re-render leaves one button; a click sets the flag and `isPartLive` then returns false, a second click clears it; the Swarm Trap counts the part lost on the flag alone; the whisper "2 of 3 parts still act (6 actions)" matches `liveParts`/`actionBudget` and omits counts when the set does not bind; the title and `active` class follow the flag; a throwing `setFlag` whispers "could not mark" and does not throw; the status marker is toggled with the flag only if Task 1 confirmed it (otherwise no `toggleActiveEffect` call).
- [ ] **Step 2: Run to verify failure:** `flock -w 3600 ~/.claude/locks/test-suite.lock npx vitest run tests/hazard-part-hud.test.mjs` Expected: FAIL.
- [ ] **Step 3: Implement** the leaf, the `module.mjs` `renderTokenHUD` line, the language keys and the README paragraph (the macro kept as a fallback line); the leaf imports `routineFor` (`hazard-turn.mjs`), `PART_DISABLED_FLAG`, `bindParts`, `liveParts`, `actionBudget` (`hazard-parts.mjs`) and confirms no import cycle.
- [ ] **Step 4: Run to verify pass:** the new file, `tests/hazard-parts*.test.mjs`, the `lang/en.json` key guards, `tests/combat-module-cycles.test.mjs` and the whole-`scripts/` scan guards (`grep -ln readdirSync tests/*.test.mjs`). Expected: PASS.
- [ ] **Step 5: Architecture docs** via `update-architecture-docs`: `hazard-part-hud.mjs` imported by `module.mjs`, importing `hazard-turn.mjs` and `hazard-parts.mjs`; the #3451 paragraph and `GROUPS`; no Mermaid edit.
- [ ] **Step 6: Ops-verifier live check (zz scratch scope, `noRewards`, `holdAi`):** on a scratch Mannequins token the GM sees the button and clicks it: the flag is set, the whisper counts, the routine's action budget drops by 3 on the hazard's next turn; clicking again restores it; a player login sees no button.
- [ ] **Step 7: Commit** `git commit -m "feat(#3689): a token HUD button to mark a hazard part disabled"`.

## Gate

- Targeted tests, the cycle check and the whole-`scripts/` scan guards pass; CI `test` is green.
- **Deployment impact:** world reload. Architecture: documented in the same PR.
- Live check (Task 2 Step 6); the ticket goes to `verification`.

## Self-review

- Spec coverage: the leaf and its registration (Task 2); when it shows (Task 2); the button and its state (Task 2); the click, flag and whisper (Task 2); the status marker gated on Task 1; the README (Task 2); the four spec tests (Task 2); rolls nothing (Global Constraints, no roll import).
- Found beyond the spec: language keys are needed for the title strings; `unsetFlag` on re-enable is read through `getFlag` only (the v14 ForcedDeletion note).
- Left to code reads at implementation: Task 1's status id and the exact README macro paragraph.
- Types: `handlePartDisableHud`, `togglePartDisabled`, `partHudTitle`, `PART_DISABLED_FLAG` are named the same in every task.
