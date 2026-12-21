# Choice effects that need code first (#3214)

Refs #3214, stays open as the tracker. From worker-1's #3147 audit (PR #3204). On the #1574 list. Sibling of the stance spec (#3205 to #3209), the action-feat spec (#3210 to #3212) and the owned-item spec (#3213), whose review record and numeric-predicate support this spec reuses.

## Intent

Fifteen effect rows in `tests/fixtures/choice-effects-audit.json` cannot be allow-listed by
an entry alone. The ticket counts 13; the audit has 15 candidate rows, matching the 15
names it lists (Cover is one row for four feats: Barrier Shield, Shield Wall, Take Cover,
We Are One). This spec groups them by the code each needs and specs that code. No
allow-list entry is written here: the ticket requires the code first.

## Groups

1. **Several ChoiceSets, all free picks (5):** Mineral Deposits, Mutate Weapon, Shielding
   Wave, Exploding Bullet, Inventive Offensive. `applyChoice` today requires exactly one
   ChoiceSet.
2. **One ChoiceSet `legalChoices` cannot resolve (5):** Inspiring Recitation, Memory of
   Skill (both `{config: "skills"}`), Psi Strikes, Herald's Weapon, Apparition's
   Enhancement (all `{attacks: true}`).
3. **A set whose value another fact decides (5):** Energy Ward (monster: the triggering
   damage type; feat: the cast spell's rank), Energy Ablation (spell rank and damage type,
   `config`), Bespell Strikes (damage type of the spell just cast), Sacred Defense (the
   Religion check result), Cover (the creature's actual cover level, `cover-calc.mjs`;
   object-valued choices). A free pick could grant an unearned bonus, so group 3 is not
   designed here (see Follow-ups).

## Approaches

1. Design all three groups now. Rejected: each group 3 value depends on a fact the module
   would have to supply, and a guessed pick breaks the rules as written.
2. Code for groups 1 and 2, follow-up tickets for group 3. **Chosen.**
3. Allow-list by entry only. Rejected: the audit marks each of these as needing code.

## Design

- **Group 1 code.** `applyChoice` accepts an ordered list of picks, one per legal
  ChoiceSet (a set skipped by its own predicate takes none), each validated against its
  own legal options. `allowedChoices` may be an object keyed by the rule's flag
  (per-set), so the AI vocabulary lists only the surviving combinations; an entry whose
  combinations exceed `CHOICE_ENTRIES_PER_FEAT_CAP` (8) stays off with that reason. The
  single-set form is unchanged.
- **Group 2 code.** A closed table of resolvers in `legalChoices`:
  `config: "skills"` (the actor's skill slugs), `config: "ranks"` and
  `config: "energyDamageTypes"`; `attacks: true` (the actor's own weapon and unarmed Strike
  items, value an item id, as for `ownedItems`). Memory of Skill's per-choice predicate
  (`skill:{choice|value}:rank`) needs `{choice|value}` substitution. Any other shape stays
  uninterpretable, so the table cannot silently widen.
- **Numeric predicates.** The comparison support added for `self:size` and `self:level`
  (specs #3205 to #3212) extends to `skill:<slug>:rank` (Inventive Offensive's second
  trait needs Crafting rank 4; Memory of Skill needs rank at most 2). Any other numeric
  atom still marks the ChoiceSet uninterpretable.
- **Entries come later.** Per-feat entries for groups 1 and 2 are written after the code
  lands, each with a rules review against the real text (no entry is chosen here because
  several feat texts were not read for this spec). They use the shared
  `tests/fixtures/stance-choice-review.json` record and its ratchet.

## Follow-ups (through the reporter, after this merges)

- One per-feat review ticket for group 1 and one for group 2 (entries and `allowedChoices`).
- One ticket per source of a derived value for group 3: the triggering damage type
  (Energy Ward monster), the cast spell's rank and damage type (Energy Ward feat, Energy
  Ablation, Bespell Strikes), the Religion check result (Sacred Defense), and the actor's
  cover level (Cover).

## Live data shape

A live actor's skills are a keyed object (`actor.skills`) with `rank` numbers; Strike items
come from `actor.system.actions` and carry item ids; `ranks` and `energyDamageTypes` are
the system config lists; effect choice values are strings or numbers (Cover's are objects,
group 3). Fixtures give a live NPC actor with skills, strikes and multi-set effects
alongside the pack shape, including a skipped-by-predicate set.

## Left to the builder

The resolver table's file location; the exact encoding of the pick list in the agent
vocabulary.

## Architecture impact

None (extensions in existing modules; no new imports).

## Deployment impact

World reload; no containers or hosts.
