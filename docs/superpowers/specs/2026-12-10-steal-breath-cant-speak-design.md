# Steal Breath: can't speak and carrion breath (#1664)

Refs #1664, stays open as the tracker. Follow-up to #1103 (`docs/superpowers/specs/2026-10-10-affliction-save-abilities-design.md`). #1665 (the Requirements gate) was closed with no spec: the filter and one-square range already enforce it.

**Builds on:** #1103/#1097 (`scripts/npc-ability-overrides.mjs`), `scripts/save-outcome-effects.mjs`, #1094 (`scripts/action-restriction.mjs`), the candidate choke point #1554's plan uses for form restrictions (`formDropsCandidate`, `dropRestrictedStrikes` chain in `scripts/dungeon-combat.mjs`).

## Scope

Steal Breath (Kurobozu, 2 actions, Fortitude DC 22, adjacent). Regardless of the result the target is exposed to black apoxia and its breath reeks of carrion for 1 minute; critical success: unaffected; success: can't speak for 1 minute; failure: Sickened 2 and can't speak for 1 minute; critical failure: as failure, plus Unconscious and suffocating. The save, Sickened, Unconscious, suffocating and the exposure are modeled; "can't speak" and the carrion breath are GM notes. This spec models both.

The PF2e system's Auditory trait text: "An action with the auditory trait can be successfully performed only if the creature using the action can speak or otherwise produce the required sounds." A spell with a verbal component needs speech too.

## Approaches

1. **A marker effect plus a candidate filter for AI targets and a roll gate for player targets (chosen).**
2. A text-only marker; the GM reminds players and the AI keeps trying to talk. The same gap as the GM note. Rejected.

## Design

1. **Marker.** A "Steal Breath" marker effect on the target lasting 1 minute, created through the save-outcome path with a new `cantSpeak` outcome kind in `scripts/save-outcome-effects.mjs`. The override replaces its `gmNote` lines with the outcome on success, failure and critical failure. A repeat use by the same source replaces its stale marker.
2. **Carrion breath.** "Its breath reeks of carrion" has no mechanical effect in the text, so it goes in the marker's description only, applied on every result including a critical success ("regardless of the result"). This reading is noted in the entry. A critical success creates a description-only marker with no speech restriction.
3. **AI targets.** While the marker lives, the candidate filter drops any action with the `auditory` trait and any spell with a verbal component, as a second predicate beside `formDropsCandidate` at the same choke point. A missing trait list or component data is not dropped.
4. **Player-controlled targets.** The #1094 gate gains a "speech" kind: a roll that classifies as an auditory-trait action or a verbal-component spell is blocked with a reason while the marker lives. A GM is never blocked; deleting the marker is the escape hatch.
5. **Corrections.** The override's stale wording (`requirementsNoted` as a gap, the "extra added by #1103" note) is updated to say the gate is enforced by the target filter and the one-square range. The #1103 audit fixture shows Steal Breath as fully modeled.

## Testing

The marker is created on success, failure and critical failure with the speech restriction, and a critical success creates a description-only marker; a repeat use replaces the stale marker; the AI filter drops an auditory action and a verbal spell but not a non-verbal spell, and does not drop on missing data; the player gate blocks an auditory roll and a verbal spell with a reason, leaves other rolls alone and never blocks a GM; the verified-text pin and the audit fixture pass.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

None.
