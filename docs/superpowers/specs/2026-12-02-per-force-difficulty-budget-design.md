# Advanced Encounter Builder: Independent Difficulty Tier and Budget per Force

**Issue:** #1226 — independent difficulty tier and budget per force.

**Builds on:** #1083 (`docs/superpowers/specs/2026-10-10-advanced-encounter-builder-design.md`), `scripts/force-budget.mjs` (`splitBudget`, `validateShares`), `scripts/encounter-roster.mjs` (`xpBudget`), `scripts/encounter-forces-dialog.mjs` (`chooseEncounterForces`, `defaultForce`, `normalizeForce`, `forceSectionHtml`, `refreshBudget`), `scripts/encounter-generator.mjs` (`generateEncounter`, the multi-force path). Related: #1222 (pinned creatures), #1223 (presets): `docs/superpowers/specs/2026-12-02-encounter-builder-pinned-creatures-design.md`, `docs/superpowers/specs/2026-12-02-encounter-builder-force-presets-design.md`.

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

#1083 gives the encounter **one overall difficulty tier**, and the GM splits that budget across forces by percentage share. This spec adds a second mode, selectable with a switch in the dialog: **each force gets its own tier**, and its cap is that tier's PF2e budget. A **combined readout** shows the total XP the party faces and where it falls on the tier table. "Split one budget" stays the default, so existing encounters and presets are unchanged.

**Why (owner):** build encounters whose forces are sized separately, for example a Moderate goblin force and a Severe ogre force, and be told how dangerous the combined fight is for the party.

## Investigation findings

- `splitBudget(total, shares)` and `validateShares` (shares must be positive and total exactly 100) are the only budget math in `force-budget.mjs`.
- `generateEncounter` computes `caps = splitBudget(xpBudget(difficulty, partySize), shares)` and passes each force's cap to the generator as `xpCapOverride`, with `depthBias: null` for the multi-force path. A force's tier therefore influences generation **only through its cap**; no depth-bias plumbing is needed.
- `xpBudget(tier, partySize)` is the GM Core table (Trivial 40, Low 60, Moderate 80, Severe 120, Extreme 160 at four PCs, adjusted per PC from the baseline).
- PF2e judges encounter difficulty by the **total XP of all opposition**, so the sum of per-force budgets is the combined difficulty measure.
- The dialog's `refreshBudget` already renders one budget line from the tier and the shares.
- #1222 subtracts pinned XP from a force's cap, and #1223 stores a force with its `share`; both work unchanged with a per-force cap source.

## Resolved decisions

1. **Both aims (owner):** independent per-force tiers and a combined readout against the party.
2. **A switch in the dialog (owner):** "Split one budget" (default) or "Set each force's tier". The existing mode is not removed.
3. **Combined readout is advisory** (proposed, approved): the sum of force budgets, the closest tier at or below it, and a warning above Extreme; it never blocks generation.
4. **Shares are kept in the data** when the mode is `perForce`, so switching back restores them (proposed, approved).
5. **Presets save `tier` with the force but not the budget mode** (proposed, approved), consistent with presets holding forces only.

## Approaches considered

- **A mode switch with split as default (chosen).** Keeps shipped behavior, saved presets and #1222's budget math intact.
- **Replace shares with per-force tiers outright.** Simpler, but removes an approved and shipped feature and forces a preset migration. Rejected by the owner.
- **A free per-force XP number instead of a tier.** More flexible, but leaves the PF2e tier table and loses the readable "Severe" label. Rejected as inventing a budget unit the rules don't have.

## Design

### Model

- Dialog result: `{ difficulty, forces, scene, budgetMode: "split" | "perForce" }`; a missing or unknown `budgetMode` reads as `"split"`.
- Force: `tier: "trivial" | "low" | "moderate" | "severe" | "extreme"`, default `"moderate"`; `defaultForce` and `normalizeForce` coerce unknown values to `"moderate"` (the convention `xpBudget` callers already assume). `share` is unchanged.

### Pure helpers (`scripts/force-budget.mjs`)

```js
perForceCaps(tiers, partySize) → number[]       // xpBudget(tier, partySize) per force
combinedBudget(caps) → number                    // sum
tierForTotal(total, partySize) → "trivial" | "low" | "moderate" | "severe" | "extreme" | "beyond" | "under"
```

`tierForTotal` returns the highest tier whose budget is at or below `total`; `"beyond"` when `total` exceeds Extreme's budget; `"under"` when it is below Trivial's.

### Dialog (`chooseEncounterForces`)

- A **Budget** switch with two choices: "Split one budget" (default) and "Set each force's tier".
- **Split mode:** today's dialog (overall difficulty selector, share fields, shares total 100).
- **Per-force mode:** the overall selector and the share fields are hidden; each force shows a tier select. When the GM switches modes, forces whose tier has not been touched take the overall selector's current tier. Shares stay in the data and reappear on switching back.
- The budget line becomes a table in per-force mode:

```
Per-force mode (4 PCs)
Goblins  Moderate   80 XP
Ogres    Severe    120 XP
Combined           200 XP   ▲ beyond Extreme (160)
```

  The combined row shows the sum, the closest tier at or below it, and a warning above Extreme. `refreshBudget` also runs when a tier select changes.
- `readForcesFromForm` reads `tier`; the dialog result carries `budgetMode`. All strings are localized in `lang/en.json`.

### Generation (`generateEncounter`)

- `split`: unchanged: `splitBudget(xpBudget(difficulty, partySize), shares)` after `validateShares`.
- `perForce`: `caps = perForceCaps(forces.map((f) => f.tier), partySize)`; `validateShares` is skipped. Each cap is passed as `xpCapOverride`, as today.
- Pinned XP from #1222 subtracts from `caps[i]` in both modes.
- Each force's chat card states its tier and cap in per-force mode, and one line states the combined total and its tier position.

### Presets (#1223)

A saved force includes `tier`. The budget mode is not stored. Loading a preset into a dialog in per-force mode uses the stored tiers; into split mode it ignores them.

## Error handling

- An unknown tier reads as Moderate; an unknown or missing `budgetMode` reads as `split`.
- In per-force mode, caps are never negative or NaN; a force whose cap is 0 behaves as an empty force, as in #1083.
- The combined readout is advisory only. Nothing blocks generation.

## Testing

- **Helpers:** `perForceCaps` for each tier and several party sizes; `combinedBudget`; `tierForTotal` just below, at and above each tier boundary, `"under"` and `"beyond"`.
- **Model:** `defaultForce` and `normalizeForce` for `tier`; `budgetMode` fallback to `split`.
- **Dialog:** mode switching shows and hides the right fields; shares are restored on switching back; the budget table and combined row; untouched forces take the overall tier on switching.
- **Generation (mocked generator):** per-force caps reach `xpCapOverride`; split mode is identical to today (regression); pinned XP subtracts in both modes; a force at cap 0 is handled as in #1083.
- **Presets:** `tier` round trips.
- **Live verification:** a Moderate goblin force plus a Severe ogre force at four PCs; the dialog shows 80, 120 and the combined 200 with the beyond-Extreme warning; generation respects each cap; switching back to split restores the shares.

## Architecture impact

None expected: changes are in existing files. If a new `scripts/` file or import is added, the plan runs `update-architecture-docs` in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- Changing the PF2e XP tier table or `xpBudget`.
- A cap on the combined total, or blocking generation based on it.
- The dungeon-room encounter path (single implicit force).
- Free-form per-force XP numbers.

## Left to the plan

The switch markup and localization keys; how untouched forces are detected when the mode changes; the wording of the chat-card lines; where the helpers' tests live.
