# AI control on a scene with combat but no module run (#2778)

Refs #2778 and #2321. The party mark is a combatant flag `pf2e-dungeon-crawl.partyAiControlled`, used only when the scene has no run (the run list stays the store when a run exists). No version bump (assign-version job).

- [x] Tests first (`tests/gm-ai-control-no-run.test.mjs`, `tests/gm-ai-control.test.mjs`): real red with `getRunState` null, live-shaped fixtures, both guard reasons, order, run-based pins.
- [x] `isPartyMarkedAi(combatant)` in `scripts/combat-leaves.mjs`, ORed into `livePlayerReactionOwners` and `toggleAgentControlled`.
- [x] `aiControlGuard`: `hasRun || hasCombatant`; new reason `no-combat` replaces `no-run`; lang key swapped.
- [x] `setPartyMemberAiControlled`: no-run branch sets/clears both flags; `onAiControlTurnEnd` clears `partyAiControlled`.
- [x] `isPartyAiControlled` reads the scene's module combats; token HUD shows with a run or a module-combat combatant.
- [ ] Mutation checks per wiring point; targeted and guard test runs.
- [ ] Commit.
