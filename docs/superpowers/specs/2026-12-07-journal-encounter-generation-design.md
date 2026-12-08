# Generate an Encounter from a Journal Entry (Job-Board Descriptions)

**Issue:** #1719 — a GM-authored journal entry (for example a job-board entry) should let the GM generate an encounter that thematically matches the description.

**Builds on:** `scripts/encounter-generator.mjs` (`generateEncounter`), the stand-alone Generate Encounter builder and forces (#1083, `docs/superpowers/specs/2026-10-10-advanced-encounter-builder-design.md`), pinned creatures (#1222), `scripts/ai-history-journal-controls.mjs` (journal header controls), `tools/agent-service/` (`/v1/flavor-customization`, `tier-selection.mjs`).

**Follow-up (out of scope):** #1733, a structured Encounter block for exact parameters, named creatures and prescribed loot, blocked on this ticket.

**Status:** Approved by the owner on 2026-12-07 (design reviewed in the foreground session; derive from the prose with the agent service and let the GM confirm; structured block as a follow-up).

## Summary

A GM-only "Generate encounter" control on a journal sheet sends the entry's text to the agent service, which suggests generator parameters. The existing Generate Encounter builder opens pre-filled; the GM edits and presses Generate, and the normal builder flow takes over.

## Intent and why

The owner keeps job-board journal entries in game and wants the generator to build encounters that match each job's description, with more control later (named creatures, loot). The entries are prose, so the parameters must be derived from text.

## Goals, non-goals, anti-goals

- **Goals:** work on the entries as they exist; the GM sees and corrects every parameter before anything spawns; derived values are limited to what the builder understands.
- **Non-goals:** a structured entry format, named creatures, prescribed loot (#1733); linking the generated encounter back to the entry; automatic generation on a trigger.
- **Anti-goals:** spawning anything without the GM pressing Generate; letting a description override the PF2e encounter budget; sending world data other than the entry text.

## Approaches

- **A. Agent service derives parameters, GM confirms (chosen).** Handles free prose; needs the service.
- **B. Keyword matching, no AI.** Deterministic and offline, but brittle; misses most themes. Rejected.
- **C. GM writes a structured block.** Exact, but does not help existing entries. Kept as the follow-up #1733, which overrides derived values when present.

## Design

1. **Entry point.** A GM-only "Generate encounter" control in a journal sheet's header controls (the `ai-history-journal-controls.mjs` pattern), on any journal entry or page.
2. **Derive.** The module sends the entry text (truncated to a safe length, with nothing else from the world) to a new protected agent-service route. It uses the same tiers and fallback as flavor customization and returns suggested parameters, each with a one-line reason.
3. **Pre-fill.** The Generate Encounter builder opens pre-filled with the suggestions; the reasons are shown beside them. The GM edits and presses Generate; everything after is the normal builder flow (forces, budget, scene, loot).
4. **Derived parameters.** Only values the builder understands: creature traits and excluded traits that exist in the compendia, an environment from the known list, boss or not, and a difficulty hint. Anything outside those lists is dropped. The service never names creatures and never sets loot.
5. **Budget.** Suggestions are hints. The builder's budget, party level and the pinned-creature rules (#1222) decide the roster, so a description cannot break the encounter budget.
6. **Failure.** If the service is down, or its answer is empty or invalid, the builder opens unfilled and the GM gets a notice. Nothing is spawned without the GM pressing Generate.

## Error handling and edge cases

- An empty or very short entry: a notice, and the builder opens unfilled.
- Unknown traits or environments in the response are dropped and listed in the notice.
- A re-press while a request is running is ignored.

## Testing

- Pure mapping: response to builder fields, dropping unknown traits and environments, clamping the difficulty hint, truncation of the text.
- Control: shown to the GM only; the builder opens pre-filled; the failure paths open it unfilled with a notice.
- Agent-service route: auth, invalid body, tier fallback, response schema.

## Architecture impact

A new `scripts/journal-encounter.mjs` (control and mapping) imported from `scripts/module.mjs`, and a new route module under `tools/agent-service/`. The plan runs `update-architecture-docs` and refreshes `docs/architecture.md`.

## Deployment impact

A new route under `tools/agent-service/`: the agent-service container needs a rebuild and restart. The worker files an `ops` ticket after merge. The module side deploys with the module.

## Specifier's calls (marked for owner review)

- The control works on any journal entry, not only the job board, so no job-board format is required.
- Each suggestion carries a one-line reason shown in the builder.
- The text is truncated and nothing else about the world is sent.
- The generated encounter is not linked back to the entry in this version.

## Left to the builder

The prompt and response schema; where the control sits in the sheet; the truncation length.
