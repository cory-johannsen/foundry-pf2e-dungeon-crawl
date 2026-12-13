# Scent of Blood: +4 to every unarmed Strike (#2260 follow-up)

Owner decision: the +4 status bonus applies to every unarmed Strike, not only Horn and Hoof. Mechanism: one `FlatModifier` on `strike-damage` with predicate `item:category:unarmed` (pf2e 8.7.2 sets `category` "unarmed" on a melee item with the unarmed trait and lists `item:category:unarmed` in its roll options).

- [x] Read the real Beast Eidolon items and the pf2e roll options/selectors.
- [x] Failing tests first (red saved), real Horn/Hoof/Fist/Longsword/Shortbow fixtures, plain and live-shaped.
- [x] Table grammar: optional `modifiers[].predicate` (validator, schema, `rageMarkerRules`, `describeRage`).
- [x] Data entry `strike-damage` + `item:category:unarmed`; update existing expectations; regenerate the audit golden with `UPDATE_NPC_SELF_AUDIT=1`.
- [x] Mutation checks and the related targeted run.
