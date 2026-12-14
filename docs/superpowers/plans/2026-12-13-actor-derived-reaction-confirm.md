# Actor-derived reaction confirm card (#1031 follow-up)

Cause: `answerReactionConfirm` looked a pending record's `defId` up with `reactionDefById` (static registry only), so an
actor-derived id (`character-derived-<itemId>`) gave `def === null` and every Use click was recorded as "declined by the GM".

- [x] Red test: `tests/answer-reaction-confirm-derived.test.mjs` (real `handleSaveRollForReactions` card, real `answerReactionConfirm`)
- [x] `resolveReactionDef(defId, actor)` in `scripts/npc-reactions.mjs` (registry first, then the reactor's own `reactionItemsFor`)
- [x] Wire it in `answerReactionConfirm`; a missing def on Use declines with its own reason
- [x] Targeted tests and combat guards green
- [x] Mutation check of each hunk
