# Form swaps that replace Strikes and Speeds (#1931)

Refs #1931, stays open as the tracker. Split from #1743 (group C; `docs/superpowers/specs/2026-12-10-timed-self-states-and-teleports-design.md`).

**Builds on:** #1077's `assumeForm` (`scripts/form-state.mjs`, `scripts/npc-prose-execute.mjs`, `data/npc-prose-abilities.json`), #1554's `formDropsCandidate` filter (`docs/superpowers/specs/2026-12-10-prose-immunity-rule-and-sand-form-design.md`), #1556's `suspends` and stale-record sweep (`docs/superpowers/specs/2026-12-10-turn-to-mist-restrictions-design.md`), and #1701's choose-one options (`docs/superpowers/specs/2026-12-10-choose-one-abilities-design.md`).

## Scope

Change Shape (Quasit, Barrow Quasit, Greater Barghest), Fold Form (Kinzaruk) and Metabolize Mutagen (Darius). Change Characters (Taljjae) is split out to #2130.

- **Quasit and Barrow Quasit:** each form (Bat, Centipede, Toad, Wolf) has its own senses, Speeds and Strikes that replace the creature's own.
- **Greater Barghest:** the goblinoid form loses its jaws and claw Strikes, becomes Small if it is a goblin and has Speed 20; the wolf form has Speed 40 and its jaws gain Knockdown. Each individual barghest has one goblinoid and one wolf form.
- **Kinzaruk:** takes the movement Speeds and Strikes of a chosen Animal Form option, nothing else; attack bonus unchanged, damage bonus +3; returns when it uses the action again or falls Unconscious.
- **Darius:** heals 2d6 from an active mutagen; then loses his jaws and claw unarmed attacks, Athletics -2, AC +1, Reflex +2. The same change applies if a stealthy party confronts him before he drinks.

## Approaches

1. **A module-built effect with `Strike` rule elements plus a `replacesStrikes` option (chosen).** The form's Strikes exist only while the effect does, and the form record restores everything the form replaced.
2. Add the form's Strikes as real items and delete them on exit. A crash or a deleted effect leaves orphaned items, the failure #1556's stale-record sweep exists to avoid. Rejected.

## Design

1. **Form records.** Each form is a reviewed table record in `data/npc-prose-abilities.json`, pinned by `descriptionHash`, giving the form's name, Speeds, senses, size where it changes and Strikes (name, attack bonus, damage, traits). The module builds an effect from the record when the form is assumed. The effect carries `BaseSpeed` and sense rule elements and PF2e `Strike` rule elements, so the form's Strikes exist only while the effect does.
2. **Replacing Strikes.** A new `replacesStrikes` option on the `assumeForm` step: `"all"`, or a list of named Strikes (`["jaws", "claw"]`). While the form lasts, `formDropsCandidate` drops the actor's own item-based Strikes it names, and the form's own `Strike` rule elements stay usable. The form record stores what it replaced, and every exit (Dismiss, Revert, combat end, effect deletion, a stale record at load) restores it by the same sweep as #1556, so a deleted effect never leaves a creature without its Strikes.
3. **Quasit and Barrow Quasit.** Each carries its four forms with their own senses, Speeds and Strikes from the real text. The two creatures have different numbers, so there are two entry sets pinned by their own hashes. Choosing a form uses #1701's choose-one options.
4. **Greater Barghest.** The goblinoid form drops jaws and claw (named drop), sets Speed 20 and Small size for a goblin; the wolf form sets Speed 40 and adds Knockdown to jaws. The form is read from the creature's own items; a creature whose forms cannot be read is not offered.
5. **Fold Form.** Clones the system's Animal Form option the creature chooses, takes only its Speeds and Strikes, keeps the creature's attack bonus, sets the damage bonus to +3, and returns on Dismiss or when the creature falls Unconscious. The plan checks the 8.7.2 Animal Form effect.
6. **Metabolize Mutagen.** Heals 2d6 and requires an active mutagen effect. It then drops the named jaws and claw unarmed Strikes (one-way; no Dismiss), Athletics -2, AC +1, Reflex +2. The plan covers the "confronted by a stealthy party" case as the same change without the heal.
7. **Left out.** Change Characters is #2130. The other Change Shape variants across the bestiary (about 68 stat blocks) are marked unmodeled by the audit; a follow-up ticket can take the next batch.

## Testing

The validator accepts `replacesStrikes` and rejects an unlisted value; each Quasit form gives the right Speeds, senses and Strikes and drops the creature's own named Strikes; every exit restores them, including a deleted effect and a stale record at load; the Barghest, Fold Form and Metabolize Mutagen entries match their texts; the hash pins and the audit fixture.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` and `data/` change, so a world reload after the update; no restart.
