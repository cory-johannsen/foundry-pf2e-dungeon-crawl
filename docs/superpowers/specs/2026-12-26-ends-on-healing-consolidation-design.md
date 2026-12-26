# One "ends when healed" mechanism (#2773)

Refs #2773, #1688, #2367, #2730, #2766, #2642. Date 2026-12-26.

## The two mechanisms today

| | #1688 `endsOnHealing` | #2367 `untilHealed` |
|---|---|---|
| What it deletes | a condition item flagged `endsOnHealing` | an effect item flagged `untilHealed`, which grants the condition |
| Used by | Feed on Blood's Drained (`scripts/npc-event-history-apply.mjs` riders) | the Blood Drain family (Giant Leech, Giant Mosquito, the Mandragoras, Manananggal, Bloodsiphon, Wraithvine Offshoot, `scripts/npc-blood-drain-apply.mjs`) and Gnaw's Clumsy (`scripts/npc-gnaw-apply.mjs`, #2730) |
| HP before the update | module-level `Map` keyed by actor | stashed in the update `options` |
| Healing test | HP rose against the stash | HP rose against the stash, else pf2e's `damageTaken < 0` marker |
| The module's own non-healing writes | not ignored | ignored through `IGNORED_RISE_OPTIONS` (Fated Duel and Suspend Soul reverts) |
| Registration | `scripts/module.mjs` line 1504 and the big top-level `updateActor` hook (line 1530) | `safeRegister("registerUntilHealedHooks")` |

Both ignore temporary HP, falls and unchanged HP, and both run on the active GM only.

## Design (owner approved 2026-12-26)

1. **The #2367 pair becomes the single mechanism and deletes both kinds of target.** `handleHpRise` in `scripts/until-healed.mjs` selects its targets from one function, `endsOnHealingTargets(actor)`: the `untilHealed` effect items plus the condition items flagged `endsOnHealing`. It deletes them in one `deleteEmbeddedDocuments("Item", ids)` call. The stash, the healing test and the ignore list stay as they are.
2. **The #1688 half is removed:** `rememberHpBeforeHealingUpdate`, `handleEndsOnHealingActorUpdate`, `endsOnHealingConditions` and the `hpBefore` map leave `npc-event-history-apply.mjs`, and their two lines leave `module.mjs`. The flag the riders write (`flags.pf2e-dungeon-crawl.endsOnHealing` on the condition) is unchanged, so existing data is unaffected.
3. **Nothing about what is written changes:** Feed on Blood still creates a flagged condition and the Blood Drain family still creates an effect.
4. **One deliberate behaviour difference** (flagged for the owner): with the shared handler the Fated Duel and Suspend Soul reverts no longer end a flagged Feed on Blood Drained. They never should have: those writes are not healing, and the #1688 path just lacked the ignore list, a latent bug in the old path. The healing test also gains the `damageTaken < 0` fallback for an update with no stash. This is the only change.
5. **Registration:** the pair stays registered through `safeRegister` in `module.mjs`, as the #2642 source guard requires; the removed `Hooks.on("preUpdateActor", ...)` at `module.mjs:1504` was the only top-level registration of the old pair.

## Left out

Changing the item type Feed on Blood creates; that would change behaviour, which the ticket forbids.

## Tests (through the real hook path on live-shaped actors)

- A Feed on Blood Drained (flagged condition) ends on a heal of 1 and on a larger heal.
- A Blood Drain effect ends the same way (unchanged).
- Damage, unchanged HP, a temp HP change and the Fated Duel revert leave both kinds.
- An actor carrying both kinds loses both in one heal.
- The existing cases in `tests/dungeon-combat-npc-event-history-execution.test.mjs` (lines 266 and 293) are rewritten onto the new entry point with the same assertions.
- A source test pins that the removed functions and the `module.mjs:1504` registration are gone and that `updateActor` carries one pair, not two.

## Architecture impact

`scripts/npc-event-history-apply.mjs` loses its HP-rise code and `scripts/until-healed.mjs` gains the selector. Run `update-architecture-docs` in the implementing PR if imports change.

## Deployment impact

World reload (module code under `scripts/`).
