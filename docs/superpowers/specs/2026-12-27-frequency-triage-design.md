# Triage of twelve feats with prose frequency and no `system.frequency` (#4039)

Refs #4039, #4034. Date 2026-12-27. Follows #4034's Ghost Strike fix (`oncePerDay` allow-list flag, `dailyUseRecordUpdate` in `scripts/frequency-refill.mjs`).

## Finding

The module's own classifier (`explainTargetedFeat`, `scripts/feat-action-shapes.mjs`), run read-only on the real pack text of all twelve (pf2e 8.7.2), refuses every one: "outside the first-slice classes". None is in `CHOICE_EFFECT_ALLOWLIST`, a sequence override or any other offering table, so none has a route to be offered. An `oncePerDay` allow-list entry for any of them would be a dead entry with nothing to test it against; the AI never uses these feats today, so the frequency gap is not live for any of them.

## Triage (quoted from the pack)

| Category | Feat | Phrase and reason |
|---|---|---|
| (b) real, needs the marker the day it gets an offering route | Call Sprite Swarm (sprite 17, 2 actions) | "Frequency once per day": a real frequency block; the shape parser refuses any feat with one (`feat-action-shapes.mjs:385`) |
| (b) | Draxie Dust (sprite 5, 2 actions) | "Frequency once per day": same |
| (b) | Profane Bargain (archfiend 18, 3 actions) | "Once per day, you can take control of the target as an activity that takes three actions": a real daily limit on one activity inside a multi-part mythic feat |
| (b) | Terrifying Countenance (gray gardener, free) | "Once per day, you can cast Mask of Terror as an innate occult spell": the spell is not granted (`rules: []`), so it needs a spell-grant route too |
| (b) | Glass Skin (aftermath, reaction) | "Once per day, you can cast Mountain Resilience on yourself as an innate primal spell": the same missing spell grant |
| (b) | True Shapeshifter (druid 20, 2 actions) | "Once per day you can cast Nature Incarnate": and Nature Incarnate is never offered (#3958 group B), so this one is blocked on that |
| (c) false positive | Fearsome Familiar (kineticist 6) | "if you use this impulse on your familiar more than once per day, it dies": a penalty clause, not a use limit |
| (c) | Seal of the Golden Dragon | "Once per day, if your familiar's resistance is a different damage type, ... changes": a sub-clause of a reaction that is not itself daily |
| (c) | High-Speed Regeneration (deviant, free) | "Once per day, you can use it when your Hit Points would be reduced to 0 instead of the usual trigger": the Awakening variant of one trigger, not the main use |
| (c) | Improvise Strategy (skill 7) | "Special Once per day, if you lead a troop that has a skirmish bond": a troop-leader variant, not the main action |
| (c) | Seasoned Command (skill 7) | "Special Once per hour, you can Take the Lead of a troop as a free action": the same troop-leader kind |
| (c) | Brightness Seeker (elf 9) | "Once per day, you can spend 10 minutes studying your surroundings": an exploration activity the AI never uses in combat |

Six in (b), six in (c), none in (a) (handled today by the module): no feat needs an allow-list entry now.

## Design (owner approved 2026-12-27)

1. The table above is the ticket's deliverable; after the spec merges it is also posted on #4039 as a comment.
2. A ratchet, `tests/fixtures/frequency-triage-review.json`, with all twelve rows (category, quoted phrase, reason) and a test that: checks each pack text still contains its quoted phrase (a pack change is noticed); fails if a category (b) feat gains an offering route (in `CHOICE_EFFECT_ALLOWLIST` or any sequence or reviewed-table entry) without its `oncePerDay` marker; and requires every row to carry a category and a reason.
3. No hourly record is built: the only hourly one (Seasoned Command) is a category (c) troop clause. `dailyUseRecordUpdate` is day-only and stays so; a future hourly feat needs its own record.

My call, flagged for the owner: the two troop-leader feats are marked (c) for this ticket; if the troop work (`docs/superpowers/specs/2026-12-26-leader-commands-troop-ability-design.md`) later adopts them, their daily or hourly clause needs a record then.

## Left out

Making any of the six (b) feats offerable (each is its own feature with no ticket yet; the reporter files them if the owner wants them).

## Plan Task 1 (live)

Read a real character's `system.frequency` on these items (null vs an object), to confirm what the day record would write.

## Tests

The ratchet above, plus a case where a (b) slug is added to a copy of the allow-list without its marker and the test fails.

## Architecture impact

None.

## Deployment impact

None (a test fixture and a test only).
