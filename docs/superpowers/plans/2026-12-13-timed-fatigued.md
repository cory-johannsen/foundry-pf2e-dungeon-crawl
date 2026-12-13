# Timed Fatigued after a rage Implementation Plan (#2703)

**Goal:** the Fatigued a rage leaves behind lasts as long as its feat text says (Scent of Blood: 1 minute) and expires on world time; a rage whose text states no duration stays indefinite.

**Architecture:** a per-entry `fatiguedSeconds` (null = the text states no duration) in `data/npc-rage-abilities.json`, validated by `validateRageTable` and the schema; a new `scripts/timed-fatigued.mjs` builds a pf2e effect (`duration` in minutes, `GrantItem` of Fatigued with `inMemoryOnly`) so the condition lives and dies with the effect; `endRage` passes the entry's duration to `deps.applyFatigued`, wired in `rageDeps`.

**Texts read (pf2e 8.7.2):** only Scent of Blood states a Fatigued duration (1 minute). Drunken Rage, Armag's Rage, Blood Frenzy, Poison Frenzy say "is fatigued" with none.

- [x] Read each rage's real pack text and record its Fatigued duration.
- [x] Failing tests first: `tests/timed-fatigued.test.mjs` (unit, real rage-end path, wiring, validator), changed rage-end and table expectations; save the red run.
- [x] Data: `fatiguedSeconds` on the 7 `fatiguedAfter` entries, `validateRageTable` clause, schema property.
- [x] `scripts/timed-fatigued.mjs` and the `endRage` call and `rageDeps` dep line.
- [x] Green on the targeted files; mutation checks per wiring point.
- [x] Architecture docs (GROUPS entry, mermaid block, prose paragraph).
- [x] Final related run (after the mutation sweep) and the data-dir guard test; commit.
