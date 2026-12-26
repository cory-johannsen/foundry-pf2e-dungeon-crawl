# A leader commands an allied troop to use an ability as a reaction (#3735)

Refs #3735, #3651, #1949, #3481. Date 2026-12-26.

## What exists today

- Pack text (`fists-of-the-ruby-phoenix-bestiary/book-3-king-of-the-mountain/laruhao.json`): **Dance, Puppets, Dance!** (2 actions, auditory and linguistic): "Laruhao plays an invigorating melody that signals his horde to attack. The dancing night parade can use either Seiya! Soiya! or the two-action version of Wasshoi! Wasshoi! as a reaction." Laruhao has neither named ability himself.
- The troop is the Dancing Night Parade (a creature of that exact name; Call Dancers already identifies it that way, `2026-12-19-body-shield-call-dancers-design.md`). Seiya! Soiya! is 2 actions, a 10-ft burst within 20 feet, Will DC 41. Wasshoi! Wasshoi! is 1 to 3 actions, frequency once per round, adjacent creatures, Reflex DC 41 and pushed 10 feet; its two-action form deals 4d10+14 bludgeoning.
- Seiya! Soiya! is a GM card waiting on #3651 (a second damage line with no trait limit).
- `scripts/ally-reaction-grants.mjs` and `data/npc-ally-reaction-grants.json` (#1949) are the precedent: a reviewed, hash-pinned table whose entries let an ability grant allies a reaction at once (kinds `strike` and `step`). The offer, the ally selection (AI-controlled, same side, standing, hearing and understanding when the text is auditory, reaction unspent via `getReactionUsed`), the spend (`markReactionUsed`) and the failure notes exist. A player-controlled ally is only named on the card, never acted for. No kind runs a named ability of the ally.

## Design (owner approved 2026-12-26): a third kind, `useAbility`

1. **The entry** is Dance, Puppets, Dance! (hash-pinned, cost 2, `hears: true`, `rangeFeet: null`) with `allyName: "Dancing Night Parade"` and `abilities: [{ name: "Seiya! Soiya!" }, { name: "Wasshoi! Wasshoi!", actions: 2 }]`, each ability pinned by its own `descriptionHash` from the troop's items.
2. **Who:** allies of the leader, AI-controlled, with exactly that creature name, not defeated, hearing and understanding, with their reaction unspent this round. A player-controlled troop is named on the card and never acted for.
3. **The troop's own planner chooses.** The offer takes the ally's normal ability candidates, keeps only the named ones at the stated cost (Wasshoi at 2 actions), and picks the one the ally's own planner ranks best, then table order. If neither can run now (no foe in range, Wasshoi already used this round, an ability that is still a GM card), the troop declines and the leader is not offered the command. The plan states the ranking function it reuses; this is AI tuning for the dispatcher to accept.
4. **Execution** runs the chosen ability through the ally's usual executor, so its frequency is spent, its save and damage use the troop's own rows and its text applies. The cost is the ally's reaction (`markReactionUsed` for the round), not its actions; its actions on its own turn are unchanged. A failed run is a GM note and nothing is spent.
5. **Seiya! Soiya! stays a GM card until #3651 lands,** so today the command can use only Wasshoi! Wasshoi! The entry names both, so it works for Seiya! when its row exists. Nothing here changes #3651.
6. **Plan Task 1** finds how an ability candidate is executed off the ally's turn, and the planner's ranking function.
7. **Left out:** other leader commands (each is its own reviewed entry) and Call Dancers' healing (already specced).

## Tests (live-shaped)

Laruhao and a Dancing Night Parade as unlinked actors, with the real items.

- With a foe adjacent to the troop the command is offered and Wasshoi! runs as a reaction at 2 actions: the troop's reaction and once-per-round frequency are spent, its actions untouched.
- With Wasshoi! already used and Seiya! not runnable, the command is not offered.
- A different creature name, a deaf troop, a defeated troop, a spent reaction and a player-controlled troop are each skipped or only named.
- Changed text disables the entry.

## Architecture impact

`scripts/ally-reaction-grants.mjs` gains a kind and its `core` gains the ability-candidate and executor collaborators. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
