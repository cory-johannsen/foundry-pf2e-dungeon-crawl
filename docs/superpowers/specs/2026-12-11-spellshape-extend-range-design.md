# Spellshape executors: `extendRange` (#1856)

Refs #1856, stays open as the tracker. Follow-up from #1120 (owner approved only Dizzying Spell; Reach Spell left out because it would be inert). Source of truth is the feat text in pf2e 8.7.2.

**Builds on:** `scripts/spellshape-pending.mjs` (`EXECUTABLE_KINDS`, `modificationRunnable`), `scripts/spellshape-state.mjs` (`classifySpellshape`, `validateModification`), `applySpellshapeEffects` in `scripts/dungeon-combat.mjs`, `docs/superpowers/specs/2026-10-10-kinetic-and-spellshape-state-design.md`.

## Finding

Three modification kinds validate but have no executor: `extendRange`, `extraTargets`, `changeDamageType`. Against the real feat text only `extendRange` has a feat that fits the plain kind: Reach Spell ("increase that spell's range by 30 feet; a touch spell becomes 30 feet"). Split Shot needs one attack roll against two targets with half damage to the second; Split Hex lowers the spell's rank by 2 for the second target; Chaotic Spell rolls a d6 to choose the new damage type and adds a rider. Executors for the other two kinds would be dead code, the inert shape #1120 declined for Reach Spell itself.

A pending spellshape is consumed by the next cast, but spell candidates are built before the cast, so today a target beyond the spell's normal range is never offered. `EXECUTABLE_KINDS` also filters every spell candidate while an unexecutable kind is pending.

## Approaches

1. **Build `extendRange` fully; ticket the other two (chosen).**
2. Build all three executors now, as the ticket reads. Two of the three would ship with no feat to use them and need rework when the real feats' extra rules arrive. Rejected.

## Design

1. **Executable kinds.** `extendRange` joins `EXECUTABLE_KINDS`; `modificationRunnable` accepts it when `feet` is a positive integer (and `touchFeet`, if present, is). `extraTargets` and `changeDamageType` stay valid but non-executable, and the guard stays: a pending record of an unexecutable kind still filters every spell candidate.
2. **Candidate generation.** While a pending `extendRange` record exists, the spell candidate builders (`cast`, `castArea`, `castAttack`) widen the range they check by `feet`. A touch spell is treated as `touchFeet` (30 ft), the standard rule for increasing a touch range. A spell with no range is unaffected (`appliesTo: { hasRange: true }`). Targets legal only through the extension are offered and labelled with the feat's name in the summary.
3. **Cast.** No range change at execution beyond the legal-target set. The record is consumed by the cast as today and kept when the cast fails to start. A target out of the extended range at cast time is refused with the normal out-of-range reason and the record kept.
4. **Reach Spell.** The existing parse (`parses-with-modification`) is approved for AI casters alongside Dizzying Spell in the reviewed allowlist, with the text pinned by hash like the other reviewed entries; its text is checked against pf2e 8.7.2 at plan time.
5. **Audit.** `tests/fixtures/caster-feat-audit.json` is regenerated: Reach Spell moves to approved. The 57 spellshape feats in the audit, and why the others stay out, are below.
6. **Left out, ticketed.** `extraTargets` (Split Shot, Split Hex need richer kinds first) and `changeDamageType` (Chaotic Spell): one follow-up ticket each.

## The 57 spellshape feats

Dizzying Spell is approved (#1953). Reach Spell is approved by this spec. Every other feat below stays out: none reduces to `extendRange`, and each needs a pending-state kind beyond the three (an extra effect, a resource spend, a choice, or a different spell parameter). Feats whose text mentions range, extra targets or a damage type (Split Shot, Forcible Energy, Portentous Spell, Echoing Channel, Chaotic Spell, Ebb and Flow, Divine Infusion, Current Spell, Garland Spell, Bizarre Transformation) were read and each adds its own effect on top.

- Bizarre Transformation
- Bloodline Conduit
- Bond Conservation
- Cast Down
- Chaotic Spell
- Command Undead
- Conceal Spell
- Consecrate Spell
- Cryptic Spell
- Current Spell
- Defensive Recovery
- Detonating Spell
- Divine Infusion
- Dizzying Spell
- Ebb and Flow
- Echoing Channel
- Echoing Spell
- Elaborate Flourish
- Elemental Defense
- Energy Fusion
- Explosive Arrival
- Explosive Metamorphosis
- Forcible Energy
- Form Control
- Garland Spell
- Healing Transformation
- Heroic Recovery
- Incriminating Spell
- Interweave Dispel
- Knockback Spell
- Knowledge of Shapes
- Ley Line Conduit
- Martyr
- Mystery Conduit
- Nonlethal Spell
- Overwhelming Energy
- Portentous Spell
- Purifying Spell
- Quickened Casting
- Reach Spell
- Remediate
- Safeguard Spell
- Scintillating Spell
- Secondary Detonation Array
- Sepulchral Sublimation
- Shared Sight
- Snowdrift Spell
- Sow Spell
- Spell Shroud
- Split Hex
- Split Shot
- Surging Might
- Through Spell
- Thunderclap Spell
- Unlimited Potential
- Widen Spell
- Worldsphere Gravity

## Testing

A pending `extendRange` makes a target 40 ft away legal for a 30 ft spell and a touch spell's target legal at 25 ft; a spell with no range is unaffected; the record is consumed by the cast and kept when the cast fails to start; an out-of-range target is refused with the record kept; a pending `extraTargets` or `changeDamageType` record still filters every spell candidate; Reach Spell is offered when the caster has the feat and no pending record, and not twice in one turn; the audit fixture. After merge the ticket goes to `verification`: a wizard NPC with Reach Spell, a target beyond normal range, and a touch spell.

## Architecture impact

None expected: edits to existing files.

## Deployment impact

`scripts/` changes, so a world reload after the update; no restart.
