# Emotion and mental healing riders honour immunity and full HP (#3122)

Refs #3122, #3041, #3121, #2368. Builds on `docs/superpowers/specs/2026-12-19-requirement-predicate-nine-design.md` (There, There, `scripts/npc-held-heal.mjs`, `scripts/npc-held-heal-apply.mjs`, PR #3121), `scripts/blood-target.mjs` (the immunity reader) and `data/npc-ally-single-effects.json`.

## Problem

There, There (Demom, traits emotion, healing, mental) heals the held creature 10 HP. It ignores that a creature immune to emotion or mental effects is unaffected, and it is offered when the held creature is at full HP, where it heals nothing. The same applies to the other emotion and mental healing riders.

## What was verified

- **Rule** (Player Core p. 408, "Immunity", AoN Rules ID 2313): "If you have immunity to effects with a certain trait (such as death effects, poison, or disease), you are unaffected by effects with that trait." And "You can still be targeted by an ability that includes an effect or condition you are immune to; you just don't apply that particular effect." The page has no exception for beneficial or healing effects, so the general sentence applies: a creature immune to `mental` or `emotion` is unaffected by There, There. The page says nothing specific about healing, so this is the rule as written, not a deviation.
- **Live shape:** `actor.attributes.immunities` is an Array of pf2e `Immunity` objects answering `test(rollOptionSet)`; the compendium shape is a plain `{ type, exceptions }`. `scripts/blood-target.mjs` (#2368) already reads both (live `test()` first, plain rows by `type` minus `exceptions`, fail closed when unreadable).
- **Affected riders.** Of the table entries that heal or grant temp HP, only two carry the `emotion` or `mental` traits: There, There and Inspiring Display (4 temp HP to another kobold; traits auditory, emotion, linguistic, mental). Healing Pulse, Medic!, Damned Restoration and Sting of the Lash carry neither.

## Design

1. **A pure helper** `immuneToEffectTraits(actor, traits)` beside `blood-target.mjs`, sharing its immunity reader: true when any given trait is covered by one of the actor's immunities. The traits checked are the ability's own item traits intersected with `emotion` and `mental`, so a trait the ability does not carry never blocks it. An unreadable immunity list fails closed (immune).
2. **There, There:** the held-heal target list drops a held creature that is immune; a held creature at full HP (`attributes.hp.value >= attributes.hp.max`, read live) is dropped; if none remain the ability is not offered. Execution re-checks both so a stale offer cannot heal an immune creature.
3. **Inspiring Display:** an immune ally is dropped from its target list. Temp HP is not healing, so there is no full-HP skip.

## Left out (for the reporter to ticket)

- The same rule applies to the tables' emotion and mental buffs (Dire Warning, Battle Cry and similar carry those traits): a mental-immune ally is unaffected by them. That is wider than this ticket.
- Whether the non-mental heals (Healing Pulse, Medic!, Damned Restoration) are offered when no ally is hurt; not checked here.

## Owner-review points

None that change the build. The judgment call is applying the general immunity sentence to a beneficial effect, since the page gives no beneficial exception.

## Testing

A Demom holding a creature immune to `mental`, or to `emotion`, is not offered There, There; an immunity whose exceptions cover the trait does not block; a held creature at full HP is not offered; a hurt, non-immune one still is; a stale offer is re-checked at execution. Inspiring Display skips an immune kobold. Fixtures carry the live shape (an `Immunity`-like object with `test()`) and the plain `{ type, exceptions }` shape, and live `hp.value`/`hp.max` next to the compendium form.

## Architecture impact

None expected (one small pure helper).

## Deployment impact

`scripts/` change: a world reload after the update. The plan waits for #3121 to merge.
