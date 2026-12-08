# Sense and Communication Screen (#1194)

**Issue:** #1194 — sense and communication prose abilities, deferred from #1078. Related: #1078 (prose long tail), #1584–#1590 (gap-screen series), #1758, #1761.

**Builds on:** `tests/fixtures/npc-prose-long-tail-audit.json`, `tools/audit-prose-long-tail.mjs`, `tests/audit-prose-long-tail.test.mjs` (#1078), and the screen pattern of `2026-12-07-unmodeled-target-screen-design.md`.

**Status:** Approved by the owner on 2026-12-08 (design reviewed in the foreground session). Owner chose: the re-screen; the "hear and understand" model; the narrative abilities stay unmodeled.

## Summary

#1078 filed 28 audit rows under "senses and communication belong to #1194". Reading the real ability text shows most are not sense or communication; the classifier matched loosely on words like "see", "hear" and "gaze". #1194 becomes a screen-and-tracker ticket in the #1584–#1590 pattern: every row is re-pointed to a capability ticket or marked unmodeled with a reason. It ships no runtime change and widens nothing; #1194 stays open as the tracker.

## Intent and why

The ticket asked for GM notices or light mechanics for senses and communication. A GM notice for an ability that changes nothing on the table is noise, and the largest group (Focus Gaze, about 40 creatures) is a combat mechanic that a notices ticket would bury.

## Goals, non-goals, anti-goals

- **Goals:** every one of the 28 rows has a ticket or a stated reason; the capability tickets are group-level and unwidened; the misleading classification is fixed.
- **Non-goals:** implementing any ability here; a GM-notice mechanism; changes to #1078's served rows.
- **Anti-goals:** an ability left under #1194 with no destination; a capability widened without a ticket.

## Findings

Real text for each name was read from the pf2e compendium. The 28 rows are 17 distinct ability names.

## Approaches

1. **Re-screen (chosen).** Re-point each row to where it belongs, as #1584–#1590 did.
2. Keep all 28 under #1194 as one "misc prose" batch. Simpler, but it buries a 40-creature gaze mechanic inside a notices ticket. Rejected by the owner.

## Design

### The "hear and understand" model (ticket #1772)

An ally qualifies when it is in range (30 ft, or the user's telepathy range), is not Deafened, the user is not gagged or silenced, and the ally shares a language with the user. Telepathic abilities (Tactician of Cocytus) need only the range. Qualifying allies get the stated effect, and the AI picks the command when at least one ally would benefit. Language data is on the actors already (`system.details.languages`).

### Row dispositions (28 rows, 17 names)

| Ability | Rows | Disposition |
|---|---|---|
| Bellowing Command | 1 | #1772 |
| Tactician of Cocytus | 1 | #1772 |
| Bark Orders | 1 | #1758 (already owns it); consumes #1772's predicate when it lands |
| Focus Gaze | 8 | #1773 |
| Focused Gaze | 1 | #1773 |
| Consume Death | 2 | #1773 |
| Ink Cloud | 3 | #1774 |
| Negate Levitation | 1 | #1761 (counteracts) |
| Rider's Bond | 1 | Unmodeled: no AI combat decision. Its mount-acts-on-rider-initiative half is a possible later ticket only if AI mounts are wanted. |
| Diabolic Eye | 1 | Unmodeled: replays witnessed events to a touched creature; no combat decision. |
| Word Caller | 1 | Unmodeled: reads nearby writing or Recalls Knowledge on a scroll; no combat decision. |
| Body Thief (2 rows) | 2 | Unmodeled: control of a dead creature's body. |
| Claim Trophy | 1 | Unmodeled: soul-claiming, like Seize Soul. |
| Manifest | 1 | Unmodeled: a trigger that spawns a haunt effect. |
| Ethereal Step | 1 | Unmodeled: plane shift. |
| Grab and Go | 1 | Unmodeled: item theft on a Stride (item handling). |
| Burrowing Concealment | 1 | Unmodeled: a Hide action the module already has. |

### Annotation work (what a planner plans)

- Each of the 28 rows in `tests/fixtures/npc-prose-long-tail-audit.json` gets a `ticket` or an `unmodeledReason`; the "senses and communication belong to #1194" wording is replaced.
- The classifier in `tools/audit-prose-long-tail.mjs` stops matching loosely on "see", "hear" and "gaze". The `sense/communication` class is retired or narrowed to what the per-row map names, and the test in `tests/audit-prose-long-tail.test.mjs` is updated to match.
- A test pins the per-row map, that no row cites #1194, and that each ticket's abilities match the table above.
- A ratchet keeps new rows from falling back to a generic reason.

### Capability tickets filed

- #1772: allies who hear and understand a command (Bellowing Command, Tactician of Cocytus).
- #1773: a targeted gaze that forces a save against the creature's own gaze ability (11 rows, about 43 creatures).
- #1774: a concealing cloud in water (Ink Cloud, 5 creatures).

## Error handling and edge cases

- A row whose name is shared by different texts (Focus Gaze has eight distinct hashes) is mapped per hash.
- A future audit that finds a new sense/communication row must name a ticket or a reason or the test fails.

## Testing

Per-row map pinned in the golden fixture and its test; the classifier test for loose-word false positives (Ink Cloud, Ethereal Step and Grab and Go no longer classify as sense/communication).

## Architecture impact

None.

## Deployment impact

None. Tools, tests and fixtures only.

## Left to the builder

How to narrow the classifier (retire the class versus tighten the patterns); wording of the `unmodeledReason` strings.
