# Controlled creatures: side audit, Dominate and similar, self-destruction check (#3289, #3290, #3291)

Refs #3289, #3290, #3291, #2965. Date 2026-12-21. Builds on `2026-12-19-controlled-creature-design.md` and `scripts/controlled-creature.mjs`. The four side helpers are `sameSideAs`, `combatantOpponents`, `areHostile` and `sideCombatant`.

## #3289: audit of direct side comparisons

Every `.disposition` and `forceIdOf` use in `scripts/` was grepped (2026-12-21). Three groups.

**Side questions that must go through the helpers** (a controlled creature's side is wrong there today):
- `technology-control.mjs:45`
- `icy-protection.mjs:28` (its own `sameSide`)
- `dispelling-spellstrike.mjs:26`
- `combat-leaves-2.mjs:1216-1219`, `:2428`, `:3421` (non-forces fallback)
- `combat-leaves-4.mjs:212-220` (sneaker sides)
- `combat-primitives.mjs:1617`, `:2227`
- `aura-linked-save.mjs:299`
- the prose-zone `dispositionOf` at `module.mjs:1671` (a token id, so the plan resolves its combatant)
- `dungeon-combat.mjs:2207`
- the `disposition` payload fields (`combat-leaves.mjs:2199`, `:2227`, `dungeon-combat.mjs:13807`, `:13867`)

**Not side questions, left alone** (reason recorded in the allow-list): `foundry-api.mjs` (sets a disposition when a token is created), `force-allied.mjs` (edits the allied flag itself), `force-loot.mjs:41` (groups loot by force), `combat-leaves.mjs:339` (display grouping; the plan checks it), the helpers' own bodies (`combat-primitives.mjs:423-429`, `combat-leaves.mjs:667-674`, already on `sideCombatant`).

**Guard.** A whole-scripts scan test (like the #1284 strike-damage guard; run with the scan guards in targeted runs) fails on any new direct `.disposition` or `forceIdOf` comparison outside an allow-list. The plan produces the final site list and routes each site through the helpers.

## #3290: other controlled-creature effects as reviewed entries

The generic record supports `untilEndOfNextTurn` and `unlimited`, an optional re-save, and an AI-played thrall turn. A scan of every bestiary ability that mentions Controlled, with the key texts read:

**In scope (reviewed entries, hash-pinned):**
- **Dominate** (spell, copied onto about 20 monsters): Will save. Critical success unaffected; success Stunned 1; failure Controlled, with a Will save at the end of each of its turns that ends the spell; critical failure as failure, but a new save only if the order is against its nature. Heightened (10th) the duration is unlimited. Uses `kind: unlimited` with the re-save; on a critical failure the automatic re-save is off and the GM gets the "against its nature" prompt.
- **Censorious Lash** (Exscinder, Will DC 30): a failure is Controlled for the first action of its next turn; a critical failure for its entire next turn. Needs one new record kind, `firstActionNextTurn`, beside the existing two.

**Out, reasons recorded:** possession-style abilities (Possession, Control Comatose, Body Thief, Control Body, Puppetmaster, Ride Corpse: the controller enters or replaces the body, a different model, stays with the GM); Corrupting Spite (creates a new creature); Whispering Scythe (consumes the thrall); PC feats that grant Controlled (not AI actors). The remaining family and glossary abilities (Apex Dominance, Mindbound, Command Zombie and the like): the plan reads each text and records in or out with its reason.

## #3291: self-destruction check for non-Stride choices

Dominate: "If you issue an obviously self-destructive order, the target doesn't act until you issue a new order." `thrallCandidateFilter` (`scripts/controlled-creature.mjs:203`) today drops only a Stride into hazard terrain and any candidate aimed at the thrall.
1. All movement candidate types (step, leap, fly, burrow, climb, swim, Stride) get the hazard-destination test.
2. A damaging area candidate (burst, cone, line, emanation) whose area covers the thrall's own cell is dropped, using the module's existing area-cell helpers.
3. Seek carries no movement, so nothing is dropped; the plan verifies this, and if the module's Seek can include a move the move test applies.
4. If the filter drops every candidate, the thrall does not act: the turn ends with a card naming the refusal, not a fallback to a harmful action.
5. "Obviously" stays limited to these clear cases (as in #2965), not a general judgment.

## Tests (live-shaped)

An unlinked, synthetic-actor thrall with the `controlled` flag read live. Each audited site gives the controller's side for a thrall and is unchanged without a record; the scan guard fails on a new direct comparison; Dominate across the five degrees; Censorious Lash ends after its first action and after the full turn; the filter per movement type and an area covering the thrall; an empty candidate list ends the turn.

## Architecture impact

None (the scan guard is a test; the new row and kind live in `scripts/controlled-creature.mjs` and `data/`).

## Deployment impact

World reload.
