# Bespoke Overrides for the Remaining NPC Save Abilities (#988 batch)

**Issue:** #1352 — author bespoke overrides for the NPC save abilities the parser grammars do not cover. Follow-up to #988 (PR #1334).

**Builds on:** #935 (the reviewed override table `scripts/npc-ability-overrides.mjs`), #988 (the ranked remainder in `tests/fixtures/npc-save-ability-audit.json`), #1096 (a reviewed override may state a shape).

**Status:** Approved by the owner on 2026-12-03 (small change; short design). The owner picked the cut-off (names with 4 or more creatures) and approach 1 (overrides only, no new mechanics).

## Summary

An override supplies only the outcome of a save ability: per-degree conditions and penalties, immunity, target filter, and optionally a shape. The save, DC, traits, cost and frequency still come from the item. So an ability qualifies only if its whole effect is an outcome the pipeline already applies. This change screens the highest-ranked remainder names against their real text, writes overrides for those that qualify, and tickets everything that does not, so no gap lives only in the audit file.

## Intent and why

The owner wants more NPC save abilities offered to the AI without inventing house rules or stretching the grammar. The issue left batch size to the specifier; the owner chose the cut-off.

## Goals, non-goals, anti-goals

- **Goals:** a recorded fit verdict per candidate; an override for each that fits; the audit regenerated and its floor raised; a ticket for every remaining gap.
- **Non-goals:** new effect kinds or mechanics (the owner rejected that approach); rewriting the parser grammars; Trample (#986); Focus Beauty (#1214); anything owned by #1102 (sustained effects), #1103 (afflictions), #1104 (area forced movement, mixed zone-plus-save) or #1105 (spell-casting outcomes, Charm/Sleep).
- **Anti-goals:** offering an ability whose text the override only partly models; trusting the parser's output as the reference for its own override; shipping an override to hit a number. If none fit, the PR says so.

## Scope

`remainder.ranked` entries with `creatureCount >= 4`, minus the exclusions above. At planning time these are: Diplomatic Solution (6), Petrifying Gaze (6), Shape Ice (6), Steal Knowledge (6), Treasure Dive (6), Inexorable March (5), Corrupt Water (4), Desert Wind (4), Entangling Rune (4), Focus Gaze (4), Unveil Secret (4). The plan re-checks the list against current `main`, since later PRs may have changed it.

## Design

1. **Fit screen.** For each candidate, read the real compendium text and record a verdict in the plan: "fits an override as written", or "does not fit" with the missing capability named. The preliminary read, to be confirmed against the text: Petrifying Gaze needs per-target history (Slowed escalates to Petrified); Steal Knowledge has a chosen skill and a matching bonus to the creature; Entangling Rune is a placed rune that triggers later; Unveil Secret has a reveal reaction with roll-twice; Diplomatic Solution is an initiative reaction casting Calm; Treasure Dive and Inexorable March are movement plus a push; Desert Wind adds Gust of Wind; Shape Ice is terrain plus an alternative check; Focus Gaze is a counteract; Corrupt Water affects items. Few or none are expected to fit.
2. **Entries.** Each qualifying ability gets an entry in `scripts/npc-ability-overrides.mjs`: `name`, `save`, `verifiedText` strings from the real text, the `descriptor` (degrees, `immuneSeconds`, `targetFilter`, `shape` only when the text states one), and a reviewer note that names the source book and the PF2e rule read as written.
3. **Tests.** `tests/npc-ability-overrides.test.mjs` covers each new entry: a positive test on the real item, a near-miss negative test, and the existing changed-text guard that disables an entry whose compendium text changed.
4. **Audit and ratchet.** After the entries land, regenerate `tests/fixtures/npc-save-ability-audit.json` with `UPDATE_NPC_SAVE_AUDIT=1 npx vitest run tests/npc-ability-parse-coverage.test.mjs`, and raise `MIN_AUTO_COUNT` (58 today) to the new automatic count in the same change. The count assertion in that test is updated with it.
5. **Ticketing.**
   - One issue per **missing capability** among candidates that do not fit, listing the abilities, creature counts and the blocking text.
   - One umbrella issue for the rest of `remainder.ranked` (names below the cut-off, about 200), grouped by `shape`, so the audit file is not their only record.
   - Where an existing ticket already owns a capability (#1102 to #1105, #1214), the ability is added to that ticket by comment, not duplicated.
   - Tickets are filed before the final regenerate, and their numbers are recorded in the PR description.

## Error handling and edge cases

- An entry whose `verifiedText` no longer matches is disabled at runtime and fails the test (existing behavior).
- Two creatures carrying the same ability share one entry, matched by name and save type.
- A compendium misspelling, as in Unnatural Shriek's "stupefed", is read as written and noted, never fuzzy-matched.

## Testing

Per entry as above; the regenerated audit must show the new automatic rows and a higher `autoCount`; the full parser coverage and override suites pass.

## Architecture impact

None. Data in an existing file plus tests; no new imports.

## Deployment impact

None. Module code under `scripts/` only; nothing under `tools/agent-service/`, so no container rebuild or restart.

## Left to the builder

The fit verdict for each candidate, which depends on the real text; the exact grouping and wording of the capability tickets.
