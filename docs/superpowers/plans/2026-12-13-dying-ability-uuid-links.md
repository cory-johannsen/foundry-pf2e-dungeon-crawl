# #1064 follow-up: Drain Soul / Trap Soul on pf2e 8.7.2 link text

Refs #1064 (stays open). Finding: `recognizeDyingAbility` already reads the
id-form links the compiled 8.7.2 pack writes (#1680, v0.131.153); the failed
live check ran on 0.131.114, before that fix. This change pins the behaviour
on the real entries and the real offer path.

- [x] Verify on main: real entries (source JSON name-form, compiled LevelDB id-form) all recognised
- [x] Audit other name-link regexes in `scripts/` (follow-ups listed on the issue)
- [x] Tests: `tests/npc-dying-abilities-real-pack.test.mjs` (recognised fields, label negatives, vocabulary, #1188 confirm, Trap Soul)
- [x] Red captured against the pre-#1680 module; green on main
- [x] Mutation check of the link regex hunks
- [x] Targeted tests and combat guards green
