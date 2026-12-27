# Unified Stance: resolving "your united companion" (#4015)

Refs #4015, #3985, #2960, #3129. Date 2026-12-27. Follows `docs/superpowers/specs/2026-12-26-we-are-one-shared-space-design.md` (the pair flag) and `docs/superpowers/specs/2026-12-26-shared-restricted-quickened-design.md`.

## The beast-lord feats (pf2e 8.7.2)

Twelve feats; eleven name the united companion (We Are One was done in #3985).

| Feat | Needs the pair | Modellable now? |
|---|---|---|
| Unified Stance (1-action stance) | "You and your united companion are within 15 feet of each other"; on entry the companion gains Quickened and "when Commanded, can use the extra action to Stride or Strike" | Yes: this spec |
| Defend Our Union (reaction) | pair within 15 feet; a foe hits the companion; Stride, Strike, reduce the damage by your level (twice on a critical) | Yes (the `damageIncoming` reaction seam, as in #3336) but a separate feature: recorded for the reporter |
| Chosen Ward, Bat Around, Pack of the Beast Lord, Creature of Myth, Guarded Domain | a daily ward choice, a two-creature Strike sequence, Mythic Point effects, downtime | Not modelled |
| Beast Lord Dedication, Telepathic Union, One Life Two Vessels | mental-save fan-out, telepathy, a resurrection ritual | Not modelled |

## Design (owner approved 2026-12-27)

1. A new `unitedCompanionWithin` predicate (`{ feet }`) added to `STANCE_PREDICATE_FIELDS` in `scripts/stance-requirements.mjs`; Unified Stance moves out of `NOT_ENFORCEABLE_STANCES` (7 becomes 6) into a hash-pinned requirement entry. The "7 of the 45" counts in the file and its test are updated.
2. Resolving the companion: `unitedCompanionOf(actor, scene)` in #3985's `united-companions.mjs`. It reads the pair flag on the stance's actor and finds the companion's token by the recorded `tokenId` first (an unlinked token's actor id does not match the base actor's), then by `actorId` when exactly one token matches. Both flag directions must agree: a one-sided flag, or two tokens of the same actor, is unreadable (`ok: null`, "check it by hand").
3. Verdicts: no pair recorded is `ok: false` ("no united companion is recorded"), so the stance stays not offered; a companion on another scene, dead or unconscious is `ok: false`; distance is edge to edge between their spaces, at most 3 squares (15 feet), measured with `footprintGapSquares`.
4. Entering the stance creates a module-built effect on the companion: restricted Quickened (Stride or Strike only) through #2960's merged-seeds leaf. It ends when the stance ends; the stance's own removal clears it.
5. The AI offers the stance only when the verdict is true; no reason to enter it is added beyond the existing stance policy.

My calls, flagged for the owner: "when Commanded" has no Command action in the module, so the extra action is simply used on the companion's own turn for a Stride or Strike (a named reading); ending a stance whose requirement later fails stays #3129.

## Left out

Defend Our Union (a separate ticket through the reporter); every feat marked not modelled; the AI choosing to move within 15 feet.

## Depends on

#3985 (the pair and `united-companions.mjs`) and #2960 (the merged quickened seeds).

## Plan Task 1 (live)

Read how a real companion token and its actor carry the flag, linked and unlinked; the live token-to-actor id relationship; and whether a companion on another scene is findable at all.

## Tests (live-shaped)

A live character and companion, linked and unlinked:

- no pair: refused with the reason;
- a pair within 15 feet: entered, and the companion gets restricted Quickened;
- a pair at 20 feet, or a companion on another scene or unconscious: refused;
- a one-sided flag: "check it by hand";
- ending the stance removes the companion's effect;
- the "6 of 45" count test passes.

## Architecture impact

None beyond #3985's new leaf.

## Deployment impact

World reload (module code under `scripts/` and `data/`).
