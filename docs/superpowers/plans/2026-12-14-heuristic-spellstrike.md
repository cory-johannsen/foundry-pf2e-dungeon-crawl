# Heuristic Spellstrike (#2801) plan

- [x] Wiring tests through the real `armAgentTimeout` -> `playHeuristicTurn` path, red captured
- [x] `scripts/heuristic-spellstrike.mjs`: rank the offered plain Spellstrike entries, run the pick through `applyAgentDecision`
- [x] Minimal call in `playHeuristicTurn` (plain Strike only when none performed); `recordAgentAction` source follows `decisionInfo.source`
- [x] Negative cases: no slot, not charged, non-Magus, executor failure (one plain Strike, one nextTurn)
- [x] Mutation table, guards, architecture docs refresh
