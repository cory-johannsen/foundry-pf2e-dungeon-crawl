# When a multi-ChoiceSet row counts as allow-list-only (#3364)

Refs #3364, #3214, #3361, #3334, #3360. Date 2026-12-21.

## Problem

`tools/lib/choice-effect-classify.mjs` sets `allowlistOnly = choiceSets.length === 1 && interpretable`. After #3214 (`legalChoices` and `applyChoice` take an ordered pick list with `priorPicks`; `scripts/choice-resolvers.mjs` resolves code-resolved groups) a row with several ChoiceSets can be admitted with an entry alone. The audit fixture (`tests/fixtures/choice-effects-audit.json`) has 9 candidate rows with more than one ChoiceSet, all `allowlistOnly: false`: Bespell Strikes (not interpretable), Energy Ablation, Energy Ward (feat), Exploding Bullet, Inventive Offensive, Mineral Deposits, Mutate Weapon, Sacred Defense, Shielding Wave.

`CHOICE_ENTRIES_PER_FEAT_CAP` (8) bounds the combinations a feat offers, and the array form of `allowedChoices` returns `[]` for a multi-set feat, so most multi-set rows need the per-flag object form to be legal (Energy Ward is 8x10, Mineral Deposits 3x3, Inventive Offensive owned weapons x 8 x 8).

## Design (owner approved 2026-12-21)

"Allow-list-only" means no module code, only an entry.

1. **The rule.** A multi-ChoiceSet row is `allowlistOnly` when every ChoiceSet is interpretable; every rule and choice predicate uses only atoms the module reads (`COMPARABLE_ATOMS`, the skill-rank and `item:hands-held` atoms, or plain roll options); and the effect has no `TokenMark` or foreign `GrantItem`. The same predicate-atom check applies to single-set rows.
2. **`needsNarrowing`.** A new boolean marks a row whose static option counts multiply past the cap, or whose counts are unknown (an ownedItems or resolver group). Its entry must use the per-flag object form of `allowedChoices`. The audit lists it.
3. **Expected per-row consequence** (confirmed by regenerating the fixture): Energy Ablation, Energy Ward (feat), Exploding Bullet, Mineral Deposits, Mutate Weapon and Shielding Wave become `allowlistOnly` with `needsNarrowing`; Sacred Defense becomes `allowlistOnly` (NPC readability is #3348); Inventive Offensive becomes `allowlistOnly` once #3360's atom lands; Bespell Strikes stays false. No row is admitted by this change: the audit only lists candidates.
4. **#3361's stale note** in the same file is rewritten to name the narrowing rule; the multi-set note keeps the count.
5. **Left to #3334's per-feat reviews:** which narrowed values each feat gets.

## Tests

The classifier on small synthetic effects: two lists under the cap, two over it (`needsNarrowing`), an unreadable atom, an uninterpretable set, a `TokenMark`, and a single-set row unchanged. The audit ratchet is regenerated and its diff shows exactly the expected flips.

## Architecture impact

None.

## Deployment impact

None: `tools/` and `tests/` only, no installed copy loads them.
