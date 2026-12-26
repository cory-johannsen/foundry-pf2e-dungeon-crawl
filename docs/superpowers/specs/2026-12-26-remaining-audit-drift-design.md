# Audit drift outside the six fixture tools (#2182)

Refs #2182, #1909, #2180, #2700, #1046, #1272. Date 2026-12-26.

## Findings

Each remaining audit tool was run against the pinned pf2e 8.7.2 data in a throwaway worktree and compared with the committed output. The feat audits are covered by the #2700 spec and the transformation audit by #2180.

- **Character reactions** (`tools/audit-character-reactions.mjs --check`): no drift, 2 offered and 2 in the fixture.
- **Marked toggles** (`tools/audit-toggle-marked-effects.mjs`): the five audit rows are identical in content. The tool wrote `slug: null` for every row and an empty `effects` list, because the checkout's JSON files carry no `system.slug` and the tool reads `eff.system?.slug ?? null`. This is the same root cause #2700 found in the feat audits. The only real change is `totalEffects` 850 to 878 (new 8.7.2 effects, none of them marked-toggle rows).
- **Creature environments** (`tools/audit-creature-environments.mjs`): two creatures are new in 8.7.2 and unmapped today, Vexgit and Nuglub (Bestiary 2). The tool's own `--merge` maps both to `planar` with source `audit`; the merge was reverted, since a mapping is an owner review item.

## Design

1. **Fix the slug fallback in the marked-toggle tool** with pf2e's `sluggify` of the document name (drop `'` and `’`, then slug), through the shared helper #2700 introduces in `tools/lib`. If #2700 has not landed when this is built, the plan adds the helper and #2700 reuses it; the plan checks which lands first.
2. **Regenerate `tests/fixtures/marked-toggle-audit.json` once.** The diff must change only `totalEffects` (850 to 878), with the same five rows, the same slugs and the same `effects`; any other movement fails review.
3. **Creature environments:** merge Vexgit and Nuglub through the tool's `--merge` only after the owner accepts `planar` for them. The plan reads their pack entries and names the rule that produced `planar` (a fiend or celestial trait, or habitat prose, in `tools/creature-environment-patterns.mjs`). If the owner declines they stay unmapped, which is today's behaviour. This is the owner decision flagged by this spec.
4. **No reviewed table is re-pinned.** Nothing here touches a `descriptionHash` table.
5. **Tests:** a unit test that the marked-toggle tool writes the sluggified slug for a document with no `system.slug`; `tests/marked-toggle-effects.test.mjs` passes against the regenerated fixture.

## Left out

The feat audits (#2700), the transformation audit (#2180), and the six #1909 fixture tools, which show no drift.

## Architecture impact

None.

## Deployment impact

None for the tool and fixture. The environments merge changes `data/` and needs a world reload.
