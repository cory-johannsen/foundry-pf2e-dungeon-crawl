# The AI casts the Shield cantrip (#4026)

Refs #4026, #3984. Date 2026-12-27. Follows `docs/superpowers/specs/2026-12-26-barrier-shield-design.md` (its AI policy is blocked on this ticket).

## What the pack, the system and the code show (pf2e 8.7.2)

- Shield is a 1-action cantrip with an empty target and range, so `isBuffSpellInScope` (`scripts/combat-leaves.mjs:964`, which needs a target starting with "1") rejects it. `castBuffSpellAndApply` is ally-targeted and fetches the linked effect UUID. Neither has a self path, so the AI never casts it.
- "Spell Effect: Shield" has three rules: it overrides `system.attributes.shield` with `raised: true`, `ac: 1` and hardness `5*ceil(@item.level/2)`, and sets the `self:shield:equipped` roll option. Once the effect is on the caster, the AI's Shield Block collector (`scripts/combat-leaves-4.mjs`, which reads `attributes.shield`) sees a raised shield with hardness 5. No Shield Block collector code is needed.
- Casting makes no effect: `scripts/barrier-shield.mjs`'s header records the live check (the effect is created on Apply). The AI path must create the effect copy itself, as `castBuffSpellAndApply` does.
- Nothing handles the end of the spell: "After you use Shield Block, the spell ends and you can't cast it again for 10 minutes." Nothing in `scripts/` mentions Shield Immunity and the system does not either.

## Design (owner approved 2026-12-27)

1. A new leaf `scripts/shield-cantrip.mjs`, with the Shield spell pinned by name and `descriptionHash` (a changed text turns it off): `isShieldCantrip(spell)` and the self-cast candidate `castShieldCantrip`, in the style of #3958's `executeBattleFormSpell` self-cast route. `isBuffSpellInScope` is not touched.
2. Executing it: cast the spell entry on the caster with the check dialogs off (restored after, as `castBuffSpellAndApply` does), then create a copy of the linked effect on the caster's own actor with its level set to the cast rank, so hardness `5*ceil(level/2)` heightens as the text says.
3. Offer policy (my call, flagged): offered when no shield is raised, "Spell Effect: Shield" is not already on the caster, "Effect: Shield Immunity" is not on the caster, and the caster cannot raise a real shield (none equipped, or its hands are full), because Raise a Shield costs the same action, is not consumed by a block, and a spell shield would be strictly worse. It ranks as a last-action filler: considered only after the caster's Strikes and its attack, debuff and heal spells, so it never replaces an attack.
4. Shield Block closes the loop: after a Shield Block that used the spell's shield (`attributes.shield.itemId` equals the Spell Effect: Shield id), the module deletes that effect and creates Effect: Shield Immunity (10 minutes). It applies in the module's own Shield Block resolution, for AI and players alike; Plan Task 1 finds where the block executes.
5. #3984's AI policy rides on this: when the caster holds Barrier Shield and cannot Shield Block anyway (no Shield Block reaction), the AI sets the `spell-trickster:barrier-shield` toggle before the cast and clears it afterward; #3984's own hook then creates the Barrier Shield effect when the Shield effect is created. Otherwise the default is kept.

My calls, flagged for the owner: the "no real shield to raise" condition and the filler ranking are my reading; the text only says Shield "doesn't require a hand to use", which I use as the reason to offer it.

## Left out

Shield cast on an ally (it is self-only); a player's own cast (stays manual).

## Plan Task 1 (live)

Check the live slugs and ids of "Spell Effect: Shield" and "Effect: Shield Immunity" (neither has a pack `system.slug`); what `attributes.shield` looks like on a character and on an NPC once the effect exists; whether setting the copy's `system.level.value` heightens the hardness; and where the module resolves a Shield Block.

## Tests (live-shaped)

A live character and a live NPC with real Shield spell items and effects:

- offered with no shield; refused with a raised shield, with Shield Immunity present, or with a real shield equipped;
- the cast creates the effect at the cast rank and the Shield Block collector then sees hardness 5 (10 at rank 3);
- a block deletes the effect and creates the immunity, and a recast is refused for 10 minutes;
- a drifted spell text is ignored;
- a Barrier Shield holder without Shield Block sets the toggle for the cast and clears it.

## Architecture impact

A new leaf `scripts/shield-cantrip.mjs`; the plan refreshes `docs/architecture.md`.

## Deployment impact

World reload (module code under `scripts/`).
