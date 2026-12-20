# What the empty Magus and Gunslinger allowlist blocks (#3148)

Refs #3148, #3134, #3147, #2240, #997, #999. Builds on `scripts/feat-action-allowlist.mjs` (`magusGunslinger`), `tests/fixtures/magus-gunslinger-feat-audit.json` and `tests/feat-action-allowlist.test.mjs`.

## Problem

`scripts/feat-action-allowlist.mjs` has `magusGunslinger: new Set([])`: an empty allowlist for the Magus and Gunslinger feats. 88 feats were audited and none was added. The ticket asks whether any of the 88 may be safely automatable but blocked.

## Finding: the premise does not hold

The allowlist admits only feats that classify `parses` in the audit, meaning the shape-based "choose a target / make a Strike" path handles them. In `tests/fixtures/magus-gunslinger-feat-audit.json` none of the 88 classify `parses`: 38 `override` (handled by dedicated machinery: the Spellstrike variants and Gunslinger shapes such as Cover Fire, Headshot, Trick Shot), 21 `partial` (every one: "requirement outside the closed set"), 29 `unsupported`. The empty set blocks nothing a shape could safely run. The set is empty for a correct reason; the comment ("follow-up machinery is a new ticket") is stale.

## Reviewed outcomes for the 50 feats not handled by an override

Each text was read in pf2e 8.7.2; every one stays off the allowlist.

- **Reaction or initiative feats, not actions (9):** Dazzling Block, Greenwatch Veteran, Into the Fray, One Shot One Kill, Spell Retaliation, Spring the Trap, Stolen Spell, Sustaining Steel, Ten Paces. Their triggers (a block, a spell, rolling initiative) belong to the reaction and initiative families.
- **Strike sequences with firearm state (13):** Bullet Split, Rebounding Assault, Drifter's Juke, Two-Weapon Fusillade, Finish The Job, Stab and Blast, Triggerbrand Salvo, Triggerbrand Blitz, Break Them Down, Wind Them Up, Touch and Go, Dance of Thunder, Drifter's Wake. They need several Strikes in order, two-weapon or combination-weapon mode and loaded-firearm state.
- **Reload compositions (7):** Covered Reload, Raconteur's Reload, Thoughtful Reload, Quick Draw, Spinning Crush, Clear a Path, Black Powder Boost. They combine an Interact or reload with another action.
- **Single Strikes with a rider (4):** Flesh Wound, Ricochet Shot, Ghost Shot, Deadeye.
- **Needs tracked state or a target the module lacks (8):** Blood in the Air (a foe damaged in the last minute and now concealed), Seize an Advantage (last action was Dirty Trick), Cauterize (an ally taking persistent bleed damage), Grim Swagger (a check against every creature's Will DC), Blast Lock (a lock), Surface Tension (a broken weapon), Bullet and a Broadside (a siege weapon), Shattering Shot (an alchemical bomb).
- **Magus recharge and special (7):** Recharging Flurry, Spell Crash, Unsheathing the Sword-Light, Running Recharge and Whirlpool's Pull sit on Spellstrike state; Halyard Strike needs a rope or grappling target; Cannonball Fall is a fall rider.
- **A choice effect (1):** Pistolero's Challenge, also a candidate in #3147's audit.
- **Spellstrike** is "unsupported" by shape but handled by `scripts/spellstrike.mjs`.

## Design

1. **A reviewed record** `tests/fixtures/magus-gunslinger-review.json`: one row per audited feat with `outcome` (`handled`, with its override shape, or `not offered`), a `route` from the closed list above (`reaction-or-initiative`, `strike-sequence`, `reload-composition`, `strike-rider`, `tracked-state`, `magus-recharge-or-special`, `choice-effect`, `handled-elsewhere`) and the one-line reason. The 38 overrides copy their shape names from the audit.
2. **A ratchet test:** every audited feat has a review row, every `not offered` row has a route and a reason, and the allowlist set equals the audit's `parses` rows (still empty). A newly audited feat fails the test until reviewed.
3. **The stale comment** in `feat-action-allowlist.mjs` is replaced by a pointer to the record.
4. **Follow-up tickets** (via the reporter, one per route with a clear AI value, after the record lands): Strike sequences with firearm state, reload compositions, and the Spellstrike-recharge feats. Each is its own bespoke-override review.

## Left out

Building any override here; the 38 handled feats (covered by their own tests); Spellstrike itself.

## Owner-review points

None that change the build. The decision is that the empty set is correct and the useful output is the reviewed record plus the route tickets.

## Testing

The ratchet passes on today's audit and fails on a new unreviewed feat, a missing reason, or a non-empty allowlist without a `parses` row. Fixtures are the real 8.7.2 feat texts already in the audit.

## Architecture impact

None.

## Deployment impact

A `tests/` fixture and a comment change only: no world reload.
