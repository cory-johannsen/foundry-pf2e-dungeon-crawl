# #3058: the Strike record's `dealtDamage` is the damage really dealt

Refs #3058, #2795, #1688. No spec (fast-track: the ticket is the plan).

RAW: "if the Strike damages" means the target takes damage after resistance and immunity (temporary HP absorbed counts as damage taken; a hit reduced to 0 does not).

- [x] Step 0: list every writer and reader of `dealtDamage` / the strike record; classify hit vs damage
- [x] Red first: real-path tests (Taste Blood offer via getPendingAgentTurn/applyAgentDecision; lastAction record; creature event) with a hit absorbed by resistance, immunity, temp HP only, a damaging hit, a crit, a miss; pure unit tests of the new module (inert stub first)
- [x] New `scripts/strike-damage-dealt.mjs`: snapshot hit points before the action, annotate the strike records' `damaged` from the drop
- [x] `applyAgentDecision` call-through: annotate once, feed recordLastAction and recordCreatureEvent; `recordLastAction` writes `dealtDamage: hit && damaged !== false`
- [x] Update the stale NAMED LIMIT / KNOWN GAP comments
- [x] Targeted tests + guards green, mutation table, architecture docs if an import edge was added
- [x] Commit (no push, no PR)
