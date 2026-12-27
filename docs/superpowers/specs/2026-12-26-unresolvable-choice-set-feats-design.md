# Per-feat allow-list review: the one-unresolvable-ChoiceSet group (#3335)

Refs #3335, #3214, #3359, #3360, #3611. Date 2026-12-26. Follows `docs/superpowers/specs/2026-12-20-choice-effect-code-groups-design.md` (group 2). The #3359 code is merged: `legalChoices` resolves `config: "skills"` and `{attacks: true}`, with `skill:{choice|value}:rank` substitution. All five texts and effects were read (pf2e 8.7.2).

## Decisions (owner approved 2026-12-26)

| Feat | Text and effect | Decision |
|---|---|---|
| Inspiring Recitation (Lion Blade, 1 action, once per hour) | "+1 status bonus to one skill of your choice until the beginning of your next turn. You can Sustain this effect for up to 1 minute. Expert in Performance +2, master +3, legendary +4." The effect's value is the Performance rank number. | Build. Choice: the skills the module's AI actually rolls in combat (Plan Task 1 derives the set from the agent candidates' skill actions). Requires Performance trained or better (untrained gives +0). Sustaining is not modelled: the bonus lasts one round (named limit). |
| Memory of Skill (samsaran 9, once per day) | "Choose one skill. You temporarily increase your proficiency rank with that skill by one step for 1 minute... can't increase a skill's proficiency rank beyond master." The pack's predicate keeps the choice at rank 2 or lower. | Build. Choice: the same combat-skill set, narrowed by the pack's own rank predicate; the AI picks the legal skill with the highest modifier gain. Lasts 1 minute and ends with the combat. |
| Psi Strikes (psychic 4, free, once per turn) | "Requirements: Your most recent action was to Cast a Spell or to Unleash your Psyche. One weapon you're wielding or one of your unarmed attacks deals an extra 1d6 force damage until the end of the current turn (until your psyche subsides if Unleashed)." | Build for the Cast a Spell case. Choice: the actor's primary Strike (`weaponPick: "primary"`, as Inventive Offensive does). Gated by a new `requiresLastActionCast` flag (the `requiresLastActionDivineCast` pattern); mindshift's mental damage is the system's own predicate. Unleash Psyche is not an AI action today, so that half of the requirement and its duration are named limits. |
| Herald's Weapon (Mortal Herald, 1 action, once per hour) | "Choose a weapon you are currently wielding or an unarmed attack, wreathed in spiritual energy for 1 minute: it deals spirit damage instead of its regular damage, gains the sanctified trait and deals an additional 2d4 spirit damage." | Build. Choice: the primary Strike; lasts 1 minute and ends with the combat. Sanctified holy/unholy is the system's own predicate on the deity. |
| Apparition's Enhancement (animist 4, free, once per turn) | "Requirements: Your most recent action was to cast a non-cantrip spell. Until the end of your turn, one wielded weapon or unarmed attack you have deals an extra 1d6 spirit damage and gains the divine trait." | Build. Choice: the primary Strike. Gated by `requiresLastActionCast` with `nonCantrip: true`. |

## Live-shape check the plan must settle

The #3214 spec says an `attacks` choice's value is an item id, but Psi Strikes' and Apparition's Enhancement's damage selectors read `{weapon}-damage` and Herald's Weapon's trait predicate reads `item:slug:{weapon}`. Those only match if the system stores the slug as the value. This is unverified live. Plan Task 1 reads it from a real actor; the fixtures carry the live shape beside the compendium shape.

## My calls (flagged for the owner)

- The "primary Strike" pick (the held weapon or unarmed attack with the highest average Strike damage) follows #3611's precedent for Inventive Offensive.
- Inspiring Recitation's skill set is the skills the module already rolls, not all of them.

## Left out

Sustaining Inspiring Recitation; Unleash Psyche for Psi Strikes.

## Tests (live-shaped)

Live characters with real skills (ranks, Performance), real weapon and unarmed Strike items and a real last-action record:

- each feat offers only its legal picks (skills by rank, one Strike);
- `requiresLastActionCast` admits Psi Strikes and Apparition's Enhancement only after a cast, and refuses a cantrip for Apparition's;
- Memory of Skill refuses a master skill;
- the attack-value shape is the live one;
- the ratchet record (`tests/fixtures/stance-choice-review.json`) has five rows.

## Architecture impact

None expected.

## Deployment impact

World reload (module code under `scripts/`).
