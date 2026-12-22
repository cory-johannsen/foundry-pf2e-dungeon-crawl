# Apply persistent damage now, outside the turn end (#3600)

Refs #3600, #3377, #2088, #2368. Date 2026-12-21.

## What the pack and system say (pf2e 8.7.2)

- **The system's own tick.** `ConditionPF2e#onEndTurn({ token })` builds the persistent roll (`evaluatePersistent: true`) and posts it as a damage message. It is how every end-of-turn tick works, and the module already reads those messages (`persistentBleedFrom`, #2088; `persistentDamageTaken`, #2368). `ConditionPF2e#rollRecovery()` is the separate DC 15 flat check. "Damage now" is a call to the system's own method on the persistent-damage condition, not new damage code.
- **Three NPC abilities share the shape, all on persistent bleed:**
  - Tissue Siphon (Fleshforged Conformer, Fortitude DC 26): "on a failure, they become Drained 1 and take damage from their persistent bleed damage, even though it isn't the end of their turn."
  - Blood Siphon (Bloodlash Bush): siphons blood "with persistent bleed damage, causing the victim to immediately take that amount of bleed damage (basic Reflex DC 17)"; the bush regains double the damage dealt.
  - Wound Thief (Harakasura, unholy): "it causes the target to immediately take damage equal to its persistent bleed value"; the harakasura gains temporary Hit Points equal to the damage taken until the start of its next turn.
- **Not this ability shape (audit entries):** Achaekek's Clutch and Take its Course (spells), Administer First Aid (a PC action), and the recovery-only effects (Dousing Spell, Dig Quickly, Snuff, Come In From the Wilderness), which roll the flat check and deal no damage.
- The module has no step that triggers a tick outside the system's end-of-turn call.

## Design (owner approved 2026-12-21)

1. **New `scripts/persistent-now.mjs`.** `applyPersistentNow(actor, { types, token, withRecovery = false })`: for each active `persistent-damage` condition whose `system.persistent.damageType` is in `types` (live shape: a `ConditionPF2e` item with `slug: "persistent-damage"` and the type under `system.persistent`), it calls the system's own `condition.onEndTurn({ token })`. That posts the same card and uses the same roll, resistance and immunity path as a real tick. The condition stays and still ticks at its real end of turn.
2. **Recovery stays at the real end of turn.** None of the three texts mention a check, so `withRecovery` defaults to false (a specifier call: the texts say only "take the damage"). A text that says otherwise passes `true`, which calls `rollRecovery()`.
3. **Return value.** `{ ticks: [{ type, formula, taken }], total }`, where `taken` is the HP and temp HP the creature actually lost (before and after, so resistance applies). A creature with no such condition, or immune, returns an empty result. Wound Thief's temp HP reads `total`.
4. **Rows, hash-pinned to their pack text:**
   - Tissue Siphon: on a failed save, Drained 1 and `applyPersistentNow(..., ["bleed"])`.
   - Wound Thief: the same call, then temporary HP on the harakasura equal to `total` until the start of its next turn, only if it has the `unholy` trait as the text states.
   - Blood Siphon is not a tick: it is a basic Reflex save for damage equal to the persistent bleed amount, with the bush regaining double the damage dealt. A helper `persistentAmountNow(actor, "bleed")` returns the rolled amount without applying it, and the existing basic-save damage path applies it. It lives in the same file.
5. **The plan's first task is a read-only live check** of the route a posted persistent tick takes to HP loss on a live actor, since the system source was read but that last step was not traced live.
6. **Left out.** The spells, the PC action and the recovery-only effects above, as audit entries.

## Tests (live-shaped)

A live-shaped condition item (`slug: "persistent-damage"`, `system.persistent: { formula, damageType, dc }`) on an unlinked actor and the system's tick message shape:

- One persistent bleed condition ticks once, and the tick is the same roll the system makes.
- A creature with no bleed, or immune to bleed, takes nothing and returns an empty result.
- Resistance reduces `taken`.
- The condition remains afterwards.
- `withRecovery: true` rolls the flat check and `false` does not.
- Wound Thief's temp HP equals the damage actually taken, and only for an unholy harakasura.
- A changed pack text disables the row.

## Architecture impact

New `scripts/persistent-now.mjs`, imported by the three ability executors and `scripts/module.mjs`. Run `update-architecture-docs` in the implementing PR.

## Deployment impact

World reload.
