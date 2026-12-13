# Trick Shot: read the Strike's chat message fresh (#2251)

`game.messages.contents` is a cached array Foundry replaces on every change, so `executeTrickShot` must not hold it across the Strike's await.

- [x] Fixture: a live-shape message Collection (replaced `contents` array) plus refusal, prior-history and foreign-message options
- [x] Red run on the old code (live-shape hit, miss and unreadable-degree cases fail)
- [x] Fix: fresh count before the roll, fresh read after it, degree from the last new message that carries one
- [x] Wiring tests green through getPendingAgentTurn and applyAgentDecision in both shapes; mutation checks per guard
- [x] Repo-wide audit of the same stale-array pattern (no other hit)
