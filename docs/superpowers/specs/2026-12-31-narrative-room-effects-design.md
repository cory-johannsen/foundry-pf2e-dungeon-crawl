# Narrative rooms carry a real mechanical effect, chosen from a fixed list (#615)

Refs #615, #163, #208, #93, #50. Stays open as the tracker. Milestone 1.1 Narrative expansion. Owner decision (2026-12-31): a narrative room's own effect replaces the Journey Spread effect for that room.

## Intent

The customization agent must be able to give a narrative room a real consequence, without the model ever mutating game state. The ticket's guardrail ("Never invent mechanics") is deliberate; it is replaced by a closed vocabulary that trusted code applies, the same shape as `applyDirective` in `dungeon-critical-deck.mjs`.

## Finding

The ticket is partly stale. A narrative room does have a mechanical effect: `resolveCurrentRoom` (`scripts/ui/dungeon-app.mjs` ~157) takes an `effectKey` from `markRoomOutcome` (the Journey Spread) and runs `applyRoomEffect` (~385). Its keys are `treasure`, `ready_foraging`, `friendly_aid`, `exhaustion`/`restless_night`, `lost_gear`, `reduced_travel_time` and `extra_travel_time`. A narrative room always resolves as a success (`continueNarrativeRoom`, `chooseNarrativeOption`), so it only ever gets a reward-side effect, picked by the spread and unrelated to the room's story. What is missing is that the story chooses the effect: a `choice` room's consequence is objective text only, and an `ally` room's NPC never helps.

`reduced_travel_time` and `extra_travel_time` act on a hidden door the spread revealed (`revealedRoomId`), so outside the spread they would do nothing; `lost_gear` removes a player's item. Neither group is in the vocabulary.

## Design

1. **The vocabulary** (a new leaf `scripts/narrative-room-effects.mjs`, no imports): reward keys `treasure`, `friendly_aid` and `ready_foraging`; cost key `exhaustion`. Every key is an effect `applyRoomEffect` already applies, so no new game rule is added and the PF2e treasure, condition and rest handling stay where they are.
2. **Per archetype** (my call, the owner approved the mapping):
   - `ally`: the directive is `friendly_aid` (the NPC joins the party).
   - `choice`: each of the two options carries its own effect; one is a reward key and the other `exhaustion`, so the pick is a real trade-off.
   - `lore` and `goal`: no directive; the spread's effect applies as now.
3. **Generator.** `customization-generator.mjs`'s narrative schema gains `effect` (an enum of the vocabulary) on the narrative (ally) and on each option (choice). "Never invent mechanics" is replaced by "only the listed effect keys" in the tool description, with the archetype guidance above. The validator drops a directive that is missing, not in the enum, wrong for the archetype or (for a choice) not one reward plus one cost. A dropped directive is not an error: the room keeps the spread's effect (safe fallback).
4. **Persistence.** `narrative.customization` (applied by `applyNarrativeCustomization`) stores the validated effect key, and for a choice each option's key, next to the existing flavor fields. A room with no customization, or whose customization failed, has none.
5. **Applying.** `resolveCurrentRoom` reads the room's own effect for a narrative room: the ally's key on `continueNarrativeRoom`, the picked option's key on `chooseNarrativeOption`. When present it is the `effectKey` passed to `applyRoomEffect` **instead of** the spread's (replace, not stack), and the run history records the key used. Absent, the spread's key applies exactly as today. The duplicate-resolve guard (#152) is untouched.
6. **Player-facing text.** The options show their flavor `label` and `consequence` only. The effect is announced in chat after the room resolves, through the notification `applyRoomEffect` already posts (my call: a narrative choice carries a risk the players discover, as in the critical deck).
7. **Tests first, live shape**: the validator (every reject path and the fallback), the generator schema and tool description, `applyNarrativeCustomization` persisting the keys, and `resolveCurrentRoom` for narrative rooms: the directive replaces the spread's key, a missing directive leaves the spread's key, and a duplicate resolve applies once. Fixtures use the live run-state shape of `room.narrative`.

## Approaches

- **Closed vocabulary of existing effects, replace the spread's effect (chosen, owner's pick).** Same balance as today (one effect per room), nothing free-form.
- Stacking the directive on the spread's effect: rejected (narrative rooms would out-give the spread's budget).
- Lifting "never invent mechanics" wholesale: rejected (the guardrail's purpose).

## Non-goals

No new effect types, no XP or hero-point grants, no per-archetype effects for `lore` and `goal`, no hand-authored effects in the setpiece data (the customization path only), and nothing for the generated quests (#4270).

## Architecture impact

New leaf `scripts/narrative-room-effects.mjs` imported by the run-state/customization code and `ui/dungeon-app.mjs`; `docs/architecture.md` prose and GROUPS are refreshed in the same merge. The agent-service generator imports the leaf's key list or a copy pinned by a test (the planner picks).

## Deployment impact

`scripts/` and `tools/agent-service/` change. The release job assigns a version, and the agent-service container needs a rebuild and restart to serve the new schema (an `ops` ticket after the merge, per the project's restart rule).
