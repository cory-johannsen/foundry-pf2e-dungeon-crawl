# Diabolic Impalement multiple attack penalty (#2213)

Owner decision (option 2): Diabolic Impalement has the attack trait, so its Athletics check takes the MAP and counts toward later MAP.

- [x] Red tests (Athletics roll carries the MAP Modifier, entry reports `attacks: 1`, a later Strike counts it)
- [x] `rollSkillAgainstDc` accepts optional `modifiers`
- [x] Executor builds the MAP Modifier from `getAgentTurnState(...).mapIncrement`; vocabulary entry reports `attacks: 1`
- [x] Mutation checks, related run, architecture check, commit
