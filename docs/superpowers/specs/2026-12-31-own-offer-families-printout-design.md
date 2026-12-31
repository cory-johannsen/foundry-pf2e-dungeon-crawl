# The ability-gate printout names every own-offer family (#4520)

Refs #4520, #4441, #2970. Stays open as the tracker. Owner approved the design 2026-12-31.

## Intent

`explainNpcAbilityGates` gives noise ("parse: not a save or movement ability") for abilities with their own offer path, and the verifier misread those rows as "not offered" in its #4441 table (v0.134.818).

## Finding

`ownOfferSkip` (`scripts/npc-ability-gates.mjs` ~111) names 5 families (Blindheim, ongoing, Sound Mimicry's Luring Cry, ended-by, Light of Avarice). The real offer loop in `combat-self-and-casts.mjs` (~363-620) has about 25 own-offer guards that each `continue` past the parser: inhabit, fire (area, attunement switch, self families), fungal possession, nearby creature, drain, grab-save, marked, check, cast-with-ability, glide, two-strike, Word of Advice, ally-reaction grant, Infested Shadow, Consume Soul, Sound Mimicry and Luring Cry, False Foe, ongoing, ended-by, area-degree, basic-burst, Blindheim, gated-self. Any ability on an unnamed one falls through to the parse message.

## Design

1. A new leaf `scripts/npc-own-offer-families.mjs`: one registry of `{ family, issue, test(item) }` entries, reusing the same `*EntryFor` matchers the offer loop calls. `ownOfferSkip` reads the registry.
2. A matched ability's row is `offered: null` (not false) with the reason `own-offer: family <name> (#issue): read the candidate list; this printout does not evaluate it`. A row with its own offer path is never printed as not offered.
3. **Drift guard.** A scan test reads the offer loop's source, extracts every `*EntryFor(item, ...)` guard that ends in `continue`, and fails when the registry lacks that family, so a new family cannot be added without the printout naming it.
4. Tests first, live shape: one fixture item per family (live-shape items: derived frequency, Set traits), asserting the family name, `offered: null` and no "parse:" reason; an ordinary save ability keeps its rows unchanged.

## Approaches

- **Registry plus scan test (chosen).** Names every family; the loop is untouched.
- Refactor the 25 branches onto the registry: rejected for now (larger and riskier). The owner can ask for it later.

## Left to the planner

The exact name of the candidate-list reader the reason points to (the list `runCandidate` takes its family and item from).

## Architecture impact

New leaf `scripts/npc-own-offer-families.mjs`, imported by `npc-ability-gates.mjs`; `docs/architecture.md` prose and `GROUPS` gain it.

## Deployment impact

`scripts/` is installed module code: the release job assigns a version. No restart.
