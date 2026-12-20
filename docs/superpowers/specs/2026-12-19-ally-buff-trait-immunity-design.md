# Emotion and mental immunity for the ally table buffs (#3130)

Refs #3130, #3122. Builds on `docs/superpowers/specs/2026-12-19-emotion-mental-heal-immunity-design.md` (the pure helper `immuneToEffectTraits`, not built when this was written), `data/npc-ally-area-effects.json`, `data/npc-ally-single-effects.json`, `scripts/npc-ally-area-table.mjs`, `scripts/npc-ally-single-table.mjs` and `scripts/npc-ally-area-apply.mjs`.

## Problem

By Player Core p. 408 ("Immunity"), a creature immune to an effect trait is "unaffected by effects with that trait", and "You can still be targeted by an ability... you just don't apply that particular effect." The ally buffs in the tables ignore this for the `emotion` and `mental` traits. #3122 covers only There, There and Inspiring Display.

## Which table rows carry the traits (real pf2e 8.7.2 item texts)

24 rows across 12 abilities in the two ally tables:

- `data/npc-ally-area-effects.json`: Dire Warning (auditory, concentrate, emotion, linguistic, mental), Battle Cry (four texts: `mental`, plus `emotion` on three), Call to Blood (mental), Lantern of Hope (two texts: mental), Stoke the Fervent (two texts: emotion, mental).
- `data/npc-ally-single-effects.json`: Word of Heroism (two texts) and Word of Caution (four texts) (mental); Words of Encouragement, Bosun's Command, Leader's Command, Plunderer's Command and Captain's Command (emotion, mental); Spotlight (emotion only); Inspiring Display (two texts), already covered by #3122.

The other 24 table rows carry neither trait and are untouched (Enraging Whistle, Inspired Recitation, Healing Pulse, Scraping Clamor, Chaotic Spawning, Commanding Shout, Sting of the Lash, Medic!, Damned Restoration, Interpose, Raise Defenses). The marked-target table's ally effects (Denounce, Guiding Words, Davai!, Magnificent...!) carry neither trait either.

## Design

1. **Reuse #3122's pure helper** `immuneToEffectTraits(actor, traits)` (live `Immunity` objects through `test()`, plain `{ type, exceptions }` rows by type, an unreadable list fails closed). The traits come from the ability's own item at run time (`item.system.traits.value`), intersected with `emotion` and `mental`, so no table field is added and a future row is covered automatically.
2. **Offer.** The ally target lists in `npc-ally-area-table.mjs` and `npc-ally-single-table.mjs` drop an ally immune to a trait the ability carries, including the user when the entry affects itself (`includeSelf`). An ability left with no non-immune target is not offered, as one with no ally in range already is.
3. **Application.** `npc-ally-area-apply.mjs` re-checks each target at apply time, so a stale offer cannot buff an immune ally. An immune ally gets no effect and no immunity window, and the result summary names them: "Orc Warrior is immune to mental effects and is unaffected."
4. **Failure behaviour.** Unreadable immunities fail closed (the ally is skipped), matching #3122.

## Left out

Traits other than `emotion` and `mental` (damage-type immunities such as electricity on Healing Pulse are a separate decision, and that table's `ignoreImmunity` rule is deliberate); other ability families that apply effects (their allied effects carry neither trait).

## Owner-review points

None. This follows the rule and the helper from #3122.

## Testing

Dire Warning, Battle Cry and Word of Caution skip an ally immune to `mental`; an ally immune to `emotion` skips only abilities carrying `emotion` (Battle Cry's `mental`-only text still reaches it); Spotlight skips an emotion-immune ally only; an exception covering the trait does not block; an ability whose targets are all immune is not offered; a stale offer is re-checked at apply and the summary names the immune ally; the untouched rows behave as before. Fixtures use live `Immunity` objects with `test()` and the plain compendium rows.

## Architecture impact

None expected.

## Deployment impact

`scripts/` changes: a world reload after the update. The plan waits for #3122's helper to be built.
