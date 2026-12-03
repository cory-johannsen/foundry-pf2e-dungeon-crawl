# Advanced Encounter Builder: Per-Creature Retaliation Grudges

**Issue:** #1225 — per-creature retaliation grudges instead of force-level retaliation.

**Builds on:** #1083 (`docs/superpowers/specs/2026-10-10-advanced-encounter-builder-design.md`), `scripts/force-hostility.mjs` (`areHostile`, `areHostileForces`, `forceIdOf`, `withRetaliation`, `recordAttack`), `scripts/dungeon-combat.mjs` (the three `recordAttack` call sites), `scripts/encounter-forces-dialog.mjs` (`defaultForce`, `normalizeForce`, `forceSectionHtml`), `scripts/encounter-generator.mjs` (`buildForceTable`). Related: #1224 (`docs/superpowers/specs/2026-12-02-force-hostility-mid-combat-design.md`) and #1223 (`docs/superpowers/specs/2026-12-02-encounter-builder-force-presets-design.md`).

**Status:** Approved. Scope decided in a foreground session with the owner on 2026-12-02 (see "Resolved decisions").

## Summary

Today, once any creature of force B attacks a creature of force A, **all** of A and B treat each other as hostile for the rest of the encounter (#1083, force-level retaliation). This spec adds two finer responses, selectable **per force**:

- **Victim's force vs that attacker only** (`attackerOnly`): the whole victim force becomes hostile to that one attacker.
- **Only the victim** (`victimOnly`): only the creature that was hit and the attacker become hostile to each other.

Force-level retaliation stays the default, so existing encounters are unchanged.

**Motivating case (owner):** two Party-only forces, an ogre force and a goblin force, both after the party and ignoring each other. The ogre hits one goblin. Only that goblin fights back; goblins 2 and 3 stay indifferent to the ogre, and the ogre does not turn on the goblins' whole force.

## Investigation findings

- `recordAttack(combat, attacker, victim)` is the single entry point (called from `dungeon-combat.mjs` at three attack paths). `withRetaliation` adds the attacker's force to the victim force's `hostileTo`, and symmetrically adds the victim's force to the attacker force's `hostileTo` when the attacker's force is `players` mode.
- Retaliation only acts between two **non-party** forces: the party is always hostile to every non-party force and `withRetaliation` returns early for any party side.
- `areHostileForces` already treats two forces as hostile when **either** is `all` mode. An `all`-mode attacker is therefore already hostile to every victim, so per-creature responses are only meaningful between two `players`-mode forces (the owner's scenario).
- The `forces` table is `{ [forceId]: { hostility, hostileTo } }`, built by `buildForceTable` from the builder's forces and edited by #1224's hostility editor. Per-creature pairings have no home in it.

## Resolved decisions

1. **Scenario (owner):** two Party-only forces; the ogre hits one goblin and only that goblin hits back.
2. **All three granularities are offered (owner):** `force` (today), `attackerOnly`, `victimOnly`.
3. **Default stays `force` (owner):** a missing or unknown value reads as `force`.
4. **The setting belongs to the victim's force** (proposed, approved): it decides how that force responds when attacked.
5. **Storage is a separate combat flag `grudges`** (proposed, approved), so #1224's table normalization never touches these pairs.
6. **Mutual pairs; no force-wide hostility from a per-creature response** (proposed, approved).

## Approaches considered

- **A separate `grudges` pair list (chosen).** One generic pair type (`token:<id>` or `force:<id>` on each side) covers both new modes and keeps `force` mode on the existing edges. Isolated from #1224's table edits.
- **Extend `forces[id].hostileTo` to hold token ids.** One store, but it mixes id kinds in a table the #1224 editor normalizes (it drops ids not in the table), so it would silently lose pairs.
- **Per-token flags** (`flags.pf2e-dungeon-crawl.grudges` on each token). Easy per-token lookup, but pairs are mutual, so every write touches two documents and combat end must clean up both.

## Design

### Force model

`force.retaliation`: `"force" | "attackerOnly" | "victimOnly"`, default `"force"`.

- `defaultForce` returns `retaliation: "force"`; `normalizeForce` coerces any other value to `"force"`.
- `buildForceTable` copies it into the combat table: `{ hostility, hostileTo, retaliation }`. A table without it (older combats) reads as `"force"`.

### Storage

Combat flag `pf2e-dungeon-crawl.grudges`: an array of pairs, each side a string `token:<tokenId>` or `force:<forceId>`.

```
[ ["token:ogre1", "token:gob1"],           // victimOnly
  ["token:ogre1", "force:f2"] ]            // attackerOnly (victim force f2)
```

A missing or malformed flag reads as `[]`. The flag is created when the first per-creature response is recorded and is removed with the combat.

### Relation (`scripts/force-hostility.mjs`)

`areHostile(combat, a, b)` keeps every existing rule, then adds: two combatants are hostile if some grudge pair matches `(a, b)` in either order, where `token:<id>` matches the combatant's token id and `force:<id>` matches `forceIdOf(combatant)`. Party and same-force rules are unchanged; a grudge never makes two members of one force hostile and never involves the party. `areHostileForces` stays force-level and pure; a new pure helper `grudgeMatches(grudges, a, b)` holds the matching.

### Recording (`recordAttack`)

`recordAttack` stays the single entry point. It reads the **victim force's** `retaliation`:

- `force`: unchanged (`withRetaliation`).
- `attackerOnly`: add `[token:<attacker>, force:<victimForce>]`.
- `victimOnly`: add `[token:<attacker>, token:<victim>]`.

Pairs are de-duplicated. Attacks by or on party members, and attacks within one force, still do nothing. A write failure is logged and never blocks damage or the turn (as today).

### Dialog and presets

`forceSectionHtml` gains a per-force select, **When attacked by another force**, with the three choices; `readForcesFromForm` reads it. #1223's presets store `retaliation` with the force (it passes through `normalizeForce`).

### Interactions

- **#1224 (mid-combat hostility editor):** it edits the `forces` table (modes and force-level pairs) only. Grudge pairs are not shown in it and are not undone by it. This is a known gap, noted rather than expanded here.
- **Dead or removed tokens:** a pair naming one is inert and is left in the flag.
- **`all`-mode forces:** `all` already implies hostility, so a grudge involving one has no extra effect.

## Error handling

- A missing or malformed `grudges` flag reads as `[]`.
- An unknown `retaliation` value reads as `force`.
- `recordAttack` failures are logged and swallowed; a malformed pair is skipped by the matcher.
- Grudges are never written for party or same-force attacks.

## Testing

- **`grudgeMatches` and `areHostile` (pure):** both pair kinds; either order; the ogre/goblin case (ogre hostile to goblin 1 only; goblins 2 and 3 indifferent); `attackerOnly` makes every goblin hostile to that ogre but not to the ogre's allies; party and same-force unaffected; malformed pairs skipped.
- **`recordAttack`:** per mode, correct pair written; de-duplication on a repeat attack; a second victim adds a second pair; `force` mode identical to today (regression); party and same-force attacks write nothing; a missing `retaliation` reads as `force`; an `all`-mode attacker adds nothing useful but does not error.
- **Model and dialog:** `defaultForce` and `normalizeForce` for `retaliation`; the select renders and reads back; presets round trip it.
- **Live verification:** two Party-only forces (ogre, goblins ×3) with the goblin force on `victimOnly`; the ogre hits goblin 1; only goblin 1 fights back, goblins 2 and 3 ignore the ogre, and hitting goblin 2 adds a second pair. Repeat with `attackerOnly` and `force`.

## Architecture impact

None expected: all changes are in existing files (`force-hostility.mjs`, `encounter-forces-dialog.mjs`, `encounter-generator.mjs`). If a new `scripts/` file or import is added, the plan runs `update-architecture-docs` in the same PR.

## Deployment impact

None. Foundry module code only (`scripts/`, `lang/`); no agent-service container, image or host changes. Installed copies pick it up through the `module.json` version bump.

## Out of scope

- A GM control to view or undo grudge pairs mid-combat (a gap against #1224; file a ticket if wanted).
- An "allied with the party" state (#1443) and permanent peace (#1444).
- Retaliation involving the party, which is always hostile to non-party forces.
- Independent budgets per force (#1226).

## Left to the plan

The exact flag-write helper and read path in `force-hostility.mjs`; the dialog label and localization keys; whether `buildForceTable` or the combat creation code passes `retaliation` through; how the three `recordAttack` call sites are covered by tests.
