# Sound Mimicry and Luring Cry: card controls and the spent flag (#3294, #3295)

Refs #3294, #3295, #2765. Date 2026-12-21. Builds on `scripts/sound-mimicry.mjs` (#2765).

## What exists

Sound Mimicry rolls one Deception check against each listener's Will DC and stores the deceived ids in the combat flag `soundMimicry` = `{ casterId, round, deceivedIds }`. The +4 (listened for 10 minutes) is the actor flag `soundMimicryListened`; Luring Cry's -2 circumstance penalty for speaking a name (exactly a DC 2 higher) is the actor flag `luringCrySpeaksNames`. Luring Cry clears the record with `setFlag(..., null)`.

## #3294: card controls (owner approved 2026-12-21)

The AI rolls the moment it acts, so a card posted after the roll cannot change that roll, and the module cannot pause an AI turn to ask first. The controls are therefore corrections that re-evaluate the roll already made.

1. **Sound Mimicry card, "+4: it has listened for at least 10 minutes".** The result card stores the Deception total, the natural roll and each listener's Will DC in its message flag. The button re-runs `degreeVsDc` with +4 (a natural 20 or 1 still moves the degree) and adds the newly deceived listeners to the record. It works only while the record is unspent.
2. **Luring Cry card, one "name spoken: -2" button per deceived creature.** It re-evaluates that creature's save against DC +2 from the stored total and natural. If the creature now fails where it succeeded, the module applies the failure outcome (Fascinated, Off-Guard and the compulsion record) and removes its 24-hour immunity; if it already failed, nothing changes. The button then shows as used.
3. The two actor flags stay as standing pre-use defaults.
4. GM only: the buttons render for the GM and the click re-checks it. The rules are pure, in a new `scripts/sound-mimicry-controls.mjs`; nothing goes in `scripts/dungeon-combat.mjs`.

## #3295: when a deceived flag is spent

The `soundMimicry` record is deleted at once with `unsetFlag` (no `null` left behind) when:
- Luring Cry resolves (today it writes `null`);
- the caster's next action is anything other than Luring Cry (checked where the creature log appends an action, the seam `lastActionWas` reads);
- the caster's turn ends;
- the caster is defeated or leaves the combat;
- a new Sound Mimicry overwrites it;
- Sound Mimicry deceives nobody: no record is written, instead of an empty `deceivedIds`.

The existing round check and the combat-end cleanup stay as the safety net. The card buttons check the record exists; a spent card shows "spent" and does nothing. Readers use `getFlag`, so the v14 `unsetFlag` operator shape in update diffs does not affect them.

## Tests (live-shaped)

An unlinked synthetic-actor Leucrotta, the combat flag read live, the message flag carrying the stored rolls. Cases: +4 flips a listener within 4 of the DC; name -2 flips a success to a failure and removes the immunity; a spent record disables both buttons; each spent trigger deletes the flag; Sound Mimicry with nobody deceived writes none.

## Architecture impact

New `scripts/sound-mimicry-controls.mjs`, imported by `scripts/sound-mimicry.mjs` and the chat-card click hook in `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
