# PF2e Dungeon Crawl

Foundry VTT v14 module for Pathfinder 2E: procedurally sequenced dungeon
rooms, encounter generation, traps, puzzles, skill challenges and
GM-less-capable combat AI, driven by a swappable generator interface.

## Install

Install by manifest URL in Foundry:

```
https://github.com/cory-johannsen/foundry-pf2e-dungeon-crawl/releases/latest/download/module.json
```

Requires the `pf2e` system (minimum v6.0.0), Foundry v14, and the
[PF2E Automated Action Tracker](https://foundryvtt.com/packages/pf2e-auto-action-tracker)
module (`pf2e-auto-action-tracker`, minimum v0.19.1; it brings `lib-wrapper` and
`socketlib`). Wasted and restricted actions for player characters (#1094) are
recorded through it; without it they are announced as reminders only.

Creature art and its compendium packs ship as a second module,
`pf2e-dungeon-crawl-art` (#1992), so a code update does not re-download
about 700 MB of images. It is listed in `relationships.requires`, so
Foundry installs it with the main module from the manifest URL above; to
install it on its own use
`https://raw.githubusercontent.com/cory-johannsen/foundry-pf2e-dungeon-crawl/main/modules/art/module.json`.
Without it creatures fall back to the system's art and the GM gets one
warning. On first load the GM client rewrites stored old art paths to the art
module once (world setting `artModuleMigrated`).

For local development, install the art module beside the code module by
symlinking or copying `modules/art` to
`<foundry data>/Data/modules/pf2e-dungeon-crawl-art`.

### Releases

Each module is released from this repo as its own GitHub release zip when
its own `module.json` `version` has no release tag yet
(`.github/workflows/release.yml`): the art module as `art-v<version>`
(from `modules/art/module.json`) and the code module as `v<version>`. The art
job runs first and the code job needs it, so a code release never exists
without the art release it requires. `download` in each manifest points at
that version's `module.zip` asset, never `releases/latest`. Zips are built by
`node tools/package-module.mjs <code|art> <out.zip>`.

Fallback (cut a release by hand with the same script):

```bash
node tools/package-module.mjs art /tmp/art.zip
gh release create art-v1.0.0 /tmp/art.zip#module.zip --title "Creature art 1.0.0"
```

If a workflow re-run follows a half-failed `gh release create`, check `gh release list` for a leftover draft first: `gh release view` may not see a draft, so delete it (`gh release delete <tag>`) before re-running.

## Usage

Two macros are installed automatically on first load (GM only):

- **Generate Encounter** — a standalone encounter generator, usable
  outside a dungeon run.
- **Dungeon Crawl** — opens the dungeon tracker; starts a new run or
  resumes/observes one already in progress.

Both are also reachable from script/console via the module API:

```js
game.modules.get('pf2e-dungeon-crawl').api.openDungeon();
game.modules.get('pf2e-dungeon-crawl').api.generateEncounter();
```

### Generate Encounter: multiple forces

The Generate Encounter dialog builds a stand-alone encounter from one or
more **forces**, all sharing a single PF2e XP budget (set by the difficulty
and party size). The first force behaves exactly like the classic
single-force encounter; use **Add force** for more. Each force has:

- **Filters** — include traits, exclude traits, level range (offsets
  relative to the party level), and a rarity.
- **Budget share** — a percentage of the encounter's XP budget (shares
  should total 100; the dialog shows each force's XP allotment and warns
  otherwise). Each force is generated and posted as its own chat card.
- **Hostility** — *Hostile to players* (attacks the party, ignores other
  forces) or *Hostile to all* (attacks the party and every other force).
- **Placement** — near the party (forces are offset so they don't stack),
  or a chosen scene region.

A force that is only hostile to players retaliates at the force level: once
any creature of another force attacks one of its members, the whole force
treats the attacker's force as hostile for the rest of the encounter.
Player attacks never create retaliation edges. Spawned tokens are labelled
and tinted per force (restored when combat ends). The combat ends in victory
when no living enemies remain hostile to each other or the party, and in
defeat if the party falls; XP is awarded once for every force.

Known limitation: PF2e treats every spawned creature as the `opposition`
alliance, so its flank indicator may count creatures of another force as
allies. The module's AI and targeting use the force hostility relation and
are not affected.

### Generate Encounter: who takes part (#3078)

The dialog lists the party's characters under **Party members taking part**,
all ticked. Untick a member to leave them out of this encounter (the choice is
per encounter and is not saved). The XP budget is for the members ticked, by
the PF2e Character Adjustment per character more or fewer than four, so every
budget, cap and warning in the dialog follows the number ticked; a party of one
is allowed and Generate stays disabled while nobody is ticked. Only the ticked
members become combatants, and on a **Use custom scene for combat** scene only
their tokens are placed. On the scene you are already on, a left-out member's
token stays where it is and is not a combatant, so it takes no turn and is not
targeted (an area effect can still catch it). Everyone still receives the XP,
because in PF2e the party is a team and the XP goes to all its members, and the
loot still goes to the shared Party stash. Dungeon-run rooms, the journal `Encounter:` block's own
defaults and hand-started fights take the whole party (the journal button opens
the same dialog, with every member ticked).

### The journal `Encounter:` block: forces and allies (#1733, #2406, #2407)

A GM-only **Generate encounter** button on a journal entry reads an optional
`Encounter:` block (one `Key: value` per line, keys in any case) and opens the
Generate Encounter builder pre-filled. The top block fills the first force and
the encounter-wide settings: `Traits`, `Exclude`, `Environment`, `Boss`,
`Difficulty`, `Creatures` (comma separated, `x2` for a count), `Loot` and
`Pay NPC gear`.

A line that is exactly `Force: <name>` starts another force, running to the
next `Force:` line or the end of the block. A force reads `Traits`, `Exclude`,
`Creatures`, `Hostility` (`players` or `all`) and `Allied` (`yes` or `no`);
`Environment`, `Boss`, `Difficulty`, `Loot` and `Pay NPC gear` are
encounter-wide, so in a force they are listed in the notice and ignored. A
creature name may end in `(ally)` or `(hostile)` (after any count marker, in any
case). The tag says which side that creature fights on: when it matches its
force (a non-allied force and `(hostile)`, an allied force and `(ally)`) nothing
changes; when it differs the creature moves to an automatic **Allies** (allied)
or **Hostiles** force, one of each shared by every section, because the builder
holds alignment per force, not per creature. A force whose creatures all moved
this way is dropped, and the notice says where they went.

```
Encounter:
Environment: forest
Creatures: Troll x2
Force: Bandits
Traits: humanoid
Creatures: Bandit Captain, Ruffian x3
Hostility: all
Force: Hunters
Creatures: Elf Scout (ally)
Allied: yes
```

The builder opens with three forces (the Hunters flagged allied), each with its
pinned creatures, and the builder's own equal budget shares. Anything that
cannot be used (an unknown key, trait or value, a repeated force name, an empty
force, a creature that is not in the compendium, more than 10 creatures in one
force) is dropped and listed in one notice; the rest still opens.

### Loot lists per force, and for hand-started fights (#2208)

The advanced Generate Encounter dialog's **Encounter loot (paid on any victory)** section (#1562) is unchanged. Each force
card also has its own **Loot when this force is defeated** section: drop items on it (with quantities), set coins, and tick
**Also pay the NPCs' own gear** if that force's creatures' own gear should be paid as well. A force's list is paid to the
party stash only when every creature of that force in the combat is defeated and the force is not allied with the party: a
force with a survivor, an allied force, and a force with no creature in the combat pay nothing. A force that owns a list pays
its creatures' own gear only through its own checkbox (the encounter-wide checkbox never applies to it); creatures of forces
without a list follow the encounter-wide rule as before. Each paying list is one transfer and the victory posts one chat card
with the combined totals; a failed transfer warns, the other lists still pay and the combat still resolves. A flee or a wipe
pays nothing, and with no list set anywhere a victory pays exactly what it did before. A force's list is not saved in a
force preset. A creature that left the combat (for example one that fled and was removed) is not counted as a member of its
force, so a force whose remaining creatures are all defeated pays.

For a fight started by hand, or to change the lists of a generated one, a GM right-clicks a combatant in the combat tracker and
chooses **Set loot...**: the dialog shows the encounter-wide list and, when the combat has a forces table, one list per force,
pre-filled with what is stored. An emptied list is removed. The entry is shown only to the GM, for a combat that still exists
and whose victory pays loot (an encounter scene or a standalone fight; a dungeon-room fight turns its defeated creatures into
lootable corpses instead).

### Scratch scenes pay no rewards (#3076)

A scene whose flag `pf2e-dungeon-crawl.noRewards` is `true` is a scratch scene: when a fight on it ends in victory the module awards no XP, no level-up flag, no loot and no coins, and the real Party actor is left untouched. It posts one chat line instead, `Rewards skipped (scratch scene "<name>"): N XP and M items would have been awarded.`, so the GM can see what an ordinary scene would have paid. The rest of the victory (corpse cleanup, returning from an encounter scene) runs as usual; fleeing or losing is unchanged.

To start a scratch fight from a script or macro, pass `noRewards: true` in the options: `module.api.startCombat(scene, flagKey, flagValue, { noRewards: true })`. It flags the scene before the combat is created. On a real-play scene (an encounter scene or a scene holding a dungeon run) it throws an error and starts no combat, so a request for a scratch fight can never turn into one that pays the Party. Without the option nothing changes.

### Holding AI turns for testing (#3082)

A scene whose flag `pf2e-dungeon-crawl.holdAi` is `true` holds the AI: an AI-controlled combatant (an NPC, or an AI-controlled party character) does not decide or play its own turn, and the fallback timer is not armed. The first held turn of a combat whispers the GM a note. Every vocabulary entry (feats, NPC abilities, moves, strike riders, self effects, summons) becomes a candidate while held, and the per-list vocabulary caps are lifted, because no reasoning model picks among them. Read the real candidate list with `module.api.getPendingAgentTurn` and choose one with `module.api.applyAgentDecision(combatId, combatantId, candidateId)`; you can keep applying candidates while the hold stays on. Clearing the flag (`unsetFlag`, or set it to false) restarts the current AI turn once, so the AI carries on. Reactions and automatic rolls are not held, and non-AI combatants play as usual. The hold has no timeout: a forgotten flag leaves the AI idle until it is cleared.

To start a held fight from a script or macro, pass `holdAi: true` in the options: `module.api.startCombat(scene, flagKey, flagValue, { holdAi: true })`. It flags the scene before the combat is created and can be combined with `noRewards: true` (each works alone too). On a real-play scene (an encounter scene or a scene holding a dungeon run) it throws an error and starts no combat. Without the option nothing changes.

#### Scratch dungeon test hook (#4177)

For live checks that need a dungeon without touching the real one, a GM script can call `module.api.testing.startDungeon({ levelCount, roomCount, seed, difficulty, environment, requiredEnemies, forceTrap: { name, pack? } })`. It builds the dungeon on a new scene named `zz-scratch <id>` (up to 3 levels, 12 rooms per level, 2 scratch dungeons at a time), never moves the party, never activates the scene, never starts a combat and makes no agent-service (external AI) call, so the rooms keep their template text unless you pass `fulfillCustomizations: true` (ask the owner first); it returns the scene id and the traps it placed. `forceTrap` puts a named table trap on a slot that suits it (it still needs an `on` row in the trap table). `module.api.testing.descendDungeon(sceneId)` builds the next level without moving the party; `module.api.testing.deleteScratchDungeon(sceneId)` deletes the scratch scenes, the actors the build made and the combats on those scenes, and refuses any scene that is not a scratch one. It is for testing only. A `forceTrap` is guaranteed to land when any room can take it: the first room (not the entry, a rest room or the goal) whose site fits the trap's placement takes it whatever the 1-in-12 trap roll says, and a door trap is linked to its door. The result carries `forced` and `forcedReason`; `forced: false` means no room could take it (a small dungeon can lack a free door cell), and the reason says so: rebuild with more rooms or another seed.

**Hosted (GM-less) scratch run and scratch combat (#4184).** `startDungeon({ hostUserId: "<player user id or exact name>" })` starts the run exactly as the real Start flow does for a player: that user's id is stored as the run's host, so the run counts as GM-less (`isGmLessCombat`): reactions run in their automatic branch and post no confirm card, and the host player may act on it. The user must exist and must not be a GM (anything else throws before a scene exists), and only one hosted run, real or scratch, may exist at a time. A hosted run is WORLD-VISIBLE: every non-GM client opens the read-only tracker for it and other players are told a run is already hosted, until it is deleted. It still cannot reproduce a world with no GM user logged in at all: the reaction hooks run on the active GM client, which stays logged in. The result carries `hostUserId`, `hostUserName` and `gmLess: true`. `startScratchCombat(sceneId, { roomId?, tokenIds? })` then starts a module combat on that scratch scene (flag `encounterId`, never `dungeonSlot`, so ending it never advances the run's room, rests or sweeps), with `noRewards` and `holdAi` set on the scene; only creatures this build created, or a scratch clone of a character (an actor flagged `zzScratch` whose name starts with `zz`, for the player's seat), may join; a real NPC or character is refused before anything is created, and so is a scene holding a token of a member of The Party. There is one combat per scratch dungeon. `deleteScratchDungeon` deletes it with the dungeon.

### Always-visible auras

With the world setting "Always show auras" on (the default), every client
draws a persistent overlay for each active pf2e aura (such as Champion's
Aura) around every token it can see, at the aura's true radius and colour,
instead of only while the token is hovered. Nothing is written to any scene
or actor. To hide one aura for everyone, set the flag on the item that
carries the Aura rule element (macro or console):

```js
await item.setFlag("pf2e-dungeon-crawl", "hideAura", true);
```

### Environment

Encounters can be themed by environment (forest, swamp, underwater, ...).

- **Start Dungeon** has an Environment choice: `Random` (seeded, so the same
  seed gives the same environment), `None` (unchanged behaviour), or a
  specific environment. The choice applies to every combat room in the run.
- The stand-alone **Generate Encounter** dialog has its own Environment
  choice, and each force can override it or use "same as encounter".
- Creature selection relaxes in order: strict match, then adjacent
  environments, then the environment is dropped. A chat-card note says when
  a fallback was used. The trait theme (include/exclude traits) is kept
  before the environment is dropped.
- Creatures are mapped to environments in `data/creature-environments.json`
  (with `data/creature-environments.sources.json` recording where each
  entry came from). Hand edits are never overwritten: `--merge` only adds
  ids that are not already present.
- `npm run audit:environments` rebuilds or checks the map from the local pf2e
  data checkout (`~/pf2e-data/packs/pf2e`, or `PF2E_DATA_PACKS_DIR`; the old
  name `PF2E_SYSTEM_PACKS_DIR` still works). The directory must be pf2e 8.7.2:
  the tool prints the version it read and exits 1 on any other
  (`PF2E_DATA_ALLOW_VERSION=<x>` accepts a deliberate other version).

Coverage is partial: about 48% of creatures are mapped. Creature prose
covers only about 5%, most mapped entries are derived from traits, and the
Monster Core creatures of levels -1..8 were hand-reviewed at about 94%.
Unmapped creatures are only used once the environment has been dropped.

### Broken firearms with no hit points

A Scatter Blast critical failure makes the firearm Broken. A firearm that has
hit points is broken through them. A firearm with none (the compendium
Blunderbuss has hit points 0/0 and hardness 0) cannot be, so the module marks
it with the item flag `flags.pf2e-dungeon-crawl.firearmBroken`, and the AI no
longer fires or reloads it. The module does not clear the flag on its own:
once the firearm is repaired, the GM clears it by hand, from the console:

```js
await item.unsetFlag("pf2e-dungeon-crawl", "firearmBroken");
```

### Rust and held metal weapons (#2829)

A Rust Monster (or vloriak, ore louse, ...) that hits can rust a metal item its target is holding, including a
weapon. The compendium gives every weapon hit points 0/0 and hardness 0, so the module fills in the Game Master's
Core numbers when the weapon is first damaged: a metal weapon is a thin iron or steel item (Hardness 5, HP 20,
Broken Threshold 10; GM Core Table 11-4), and a Shoddy one has half the HP and Broken Threshold (10 and 5; Player
Core, Item Damage). Rust ignores Hardness: 2d6 (doubled on a critical hit) comes straight off the HP. The first
hit writes `system.hp.max` and `system.hardness` onto that owned weapon (never the compendium), so Foundry itself
then shows it Broken (HP at or below half) or destroyed (0 HP), and the AI no longer uses a broken weapon.

- Which weapons are metal comes from a reviewed table of every weapon in the pf2e pack
  (`tests/fixtures/metal-base-items-review.json`, one cited reason per weapon). GM Core (Material Statistics) says an
  object of several materials uses the statistics of the strongest material involved, so a weapon with a metal head,
  blade or point is metal even on a wooden haft: spear, longspear, javelin, trident, harpoon, lance, halberd, glaive,
  guisarme, ranseur, fauchard, naginata, scythe, maul, thundermace, tetsubo (iron studs), frying pan (cast iron),
  and the other weapons whose pack description names a blade, spike, spearhead, hammer or pick head, metal part or
  iron/steel. Wood and leather weapons (club, greatclub, staff, whip, bows, slings, war javelin, thorn whip...) are
  never targets. Weapons whose pack description names no material at all (most firearms and crossbows, sap,
  nunchaku, scourge, gaff...) fail closed as not metal and are marked `unknown:` in the review file for the owner
  to rule on. A weapon with real HP data keeps it.
- Limits: 62 weapons are left as not metal because the pack text names no material: the firearms (a barrel being metal
  is real-life knowledge, not rules text), most crossbows and launchers, and weapons such as nunchaku, sap, scourge,
  fire-poi, mikazuki, phalanx-piercer, bow-staff, fighting-oar, gnome-flickmace, meteor-hammer, flying-talon,
  combat-grapnel, capturing-spetum, lancer, filchers-fork, forked-bipod and gaff (every one is a row whose reason
  starts `unknown:` in the review file). A GM can still adjudicate a rust hit on one of these by hand. Rows that
  were flipped to metal must cite `E:` (the pack text names the metal part) or `F:` (a family variant of a named
  `parent` weapon), and a test checks the whole table so a bad row cannot slip in.
- Assumption (owner approval needed): silver, cold iron, adamantine, mithral and other precious-metal weapons use
  the same iron/steel row, because the rules pages give no separate numbers (`OTHER_METAL_MATERIAL_ROW` in
  `scripts/weapon-material.mjs`).
- Order: worn armor, then a shield, then a held weapon, then other worn or held metal, then metal items lying on
  the ground within reach. A weapon that is stowed or merely carried is not held and is not touched.

### Trick Shot: explosive objects (#2251)

An AI Gunslinger with the Trick Shot feat and a loaded firearm or crossbow can shoot an explosive object instead of a foe.
Two things count as explosive: a **barrel** cover item (crates and rubble piles are not), and a scene Region carrying a
Scene marker behavior labelled `explosive`. With neither in line of sight and within the weapon's range, the feat is not
offered. The Strike is made against a fixed AC equal to an easy DC for the Gunslinger's level (the level DC minus 2); on a
success the barrel token is deleted (a Region's `explosive` marker is disabled, and you remove the Region by hand) and a
20-foot burst deals 6d6 damage (+1d6 for every 2 levels above 10th) to every creature in it, allies and the Gunslinger
included, each with a basic Reflex save against the Gunslinger's class DC. On a failure nothing is destroyed; the round is
still spent. The rules text leaves the damage type to the GM: the module uses **fire** unless the object carries a damage
type in the flag `flags.pf2e-dungeon-crawl.explosiveType` (on the cover token or its actor, or on the Region), for example:

```js
await token.setFlag("pf2e-dungeon-crawl", "explosiveType", "acid");
```

The text gives no distance from the foe, so the weapon's maximum range is used. The module does not offer Trick Shot's other
option, Dislodge Object: the GM rules it by hand.

### Troops: segments, lowered maximum HP and immunity (#2231)

An NPC with the `troop` trait uses the pf2e system's own HP thresholds
(`system.attributes.hp.thresholds`, which also gives the segment count and the
"threshold reached" chat message). On top of that the module follows the
Troop Defenses rule:

- **Lowered maximum HP.** When a troop drops to a lower threshold, healing
  cannot raise it above that threshold. The module records the threshold in
  the actor flag `flags.pf2e-dungeon-crawl.troopHpCap` (a number) in the same
  update that crosses it, and holds a later rise in HP at that number. The
  rule restores the maximum only through downtime (long-term treatment or new
  recruits), so the module never clears it itself. To restore it, clear the
  flag from the console (set the HP in the same or a later update):

  ```js
  await actor.unsetFlag("pf2e-dungeon-crawl", "troopHpCap");
  ```

  `unsetFlag` does nothing on the actor of an **unlinked token** (the usual
  placed troop): the token's own copy of the actor keeps the flag (#3517). There,
  write `null` instead, which the cap reader treats as no cap (`0` would hold the
  troop at 0 HP):

  ```js
  await token.actor.update({ "flags.pf2e-dungeon-crawl.troopHpCap": null });
  ```

  An update that itself writes the flag (setting a different cap) is not held
  back, so the GM can also set the cap by hand. A segment token of a placed
  troop has its own actor; each carries its own flag.
- **0 HP.** The GM gets a whisper that the troop disperses and the survivors
  surrender, flee or are easily dispatched; the module applies no condition
  and decides nothing (your call).
- **Immunity.** Troops are typically immune to non-damaging effects that
  target a single creature. The combat AI is never offered Demoralize or a
  single-target non-damaging spell (a save spell that applies a condition)
  against a troop, and a player's Demoralize aimed at a troop gets a GM note.
  Damaging effects, area effects, abilities that can target 5 or more
  creatures, and the other maneuvers and NPC abilities are not filtered.
- **Left to the GM.** Segment positions, flanking and cover from a segment's
  centre, per-segment area saves, targeting whole segments, Troop Movement,
  and removing a segment when a non-damaging effect would take it out.

### Guardians that bond with a host or ward (#2011)

The Chakanaj (Bond with Host), the Tattoo Guardian and the Thorn Guardian (Bond with Ward) can bond with an adjacent
willing creature: the guardian's token is hidden and moves with its host, and Peel Away or Fly Free (a free adjacent square
needed) unhides it. The AI offers Bond for an adjacent ally. A player character is offered only when you mark it as that
guardian's ward, by setting the actor flag to the guardian's token id (from the console, on the player character's actor):

```js
await pcActor.setFlag("pf2e-dungeon-crawl", "guardianWard", guardianToken.id);
await pcActor.unsetFlag("pf2e-dungeon-crawl", "guardianWard");   // no longer a legal ward
```

A guardian that has any bond record (bonded, or free after Peel Away or Fly Free) is not offered Bond again; clear its
`bond` flag (see the Interpose notes in `scripts/bond.mjs`) to bond it afresh. A host that is defeated or whose token is
deleted frees its bonded guardian. Not modelled: the Share Life effect (#2359), the higher AC or saving throw of guardian
and host and area effects on both (#2360), and the Chakanaj's Impersonating (the Retaliate card carries a note).

### Fated Duel (#2175)

An AI character with the Fated Duel feat (Prophesied Monarch, level 18) spends a Mythic Point and challenges one opponent
within 30 feet; the AI offers it once per week of world time (the use is spent even when the duel is refused). The opponent
decides first: an AI opponent by the same decision as Cover Fire's duck, a player character by a Use/Decline card on the
owner's client (a timeout, no connected owner or a closed card is a refusal). A refusal returns the Mythic Point and the
duelist attempts an Intimidation check to Demoralize at mythic proficiency (10 + level).

An accepted duel is a record on the combat (flag `pf2e-dungeon-crawl.fatedDuels`, an Array). While it lasts the module
cancels any move (including a push or teleport) that would leave either duelist more than 30 feet from the other, undoes
damage a third party deals to a duelist or a duelist deals to a third party (the HP is put back; it needs the damage's
source to be attributable, so persistent damage, hazards and falling are not blocked), and gives both duelists Doomed 1
once a minute of world time passes with no winner, +1 per further minute. The duel ends when either duelist reaches 0 HP
or is defeated, and with the combat. These guards also hold against GM-run effects: to end a duel by hand, clear the
record from the console on the active combat:

```js
await game.combat.unsetFlag("pf2e-dungeon-crawl", "fatedDuels");
```

Not modelled: duels between more than two creatures, a prompt for a player character to challenge (a player's attacks
and moves are still guarded), and elevation in the 30-foot distance.

### Blood Drain: Drained until healed (#2367)

An AI creature holding a grabbed creature can use its Blood Drain (Giant Leech, Giant Mosquito, the Mandragora family,
Manananggal, Bloodsiphon; Vitality Drain for the Wraithvine Offshoot). The module rolls the damage the text gives (a basic
Fortitude save where the text has one, no save where it has none) and, for a creature that took any of it, adds an
`Effect: Drained until healed (<creature>)` on the target: Drained 1 (2 for the Immense Mandragora). Any rise in the target's
HP value, by any means and by any amount, ends it; temporary Hit Points do not. Another source's Drained (a Drink Blood, a
spell, a plain condition) is not touched, a second Blood Drain from the same creature does not raise it or add another and is
not offered against that target, and the pf2e Drained rules (reduced by rest, the maximum-HP loss) are pf2e's own. The temporary
Hit Points the text gives go to the drinker: equal to the damage always (Giant Mosquito, Manananggal), only against a demon, a
fey or a sorcerer (Mandragora family), only against a plant (Wraithvine Offshoot), none (Giant Leech); the Bloodsiphon regains
8 HP and gains the excess as temporary Hit Points. The Giant Leech from Monster Core 2 needs a living target (not undead or a
construct). A creature that holds several captives can drain any one of them.

Not modelled: the 1-minute duration of the temporary Hit Points (they last until used), the abilities that need the drinker
to be attached to the target (Bloodseeker, Glass River Midge, Giant Tick and the like), the swarms' area bites, the Chupacabra's restricted Quickened and the Mandragora Swarm (#2370, see below).
Each is listed with its reason in `BLOOD_DRAIN_LEFT_OUT` (`scripts/npc-grab-save.mjs`). The reviewed table is
`data/npc-grab-save-abilities.json`, each entry pinned to its text by hash, so a changed text drops the entry.

#### Blood Drains that follow the creature's own Strike (#2368)

The Void Zombie Adventurer, Explorer and Busoborn Void Zombie's Blood Drain and the Giant Bloodseeker's Blood Drain are offered
only as the follow-up to the creature's own Strike: its previous action must be a Strike that hit, made with the feeding tendril
(Void Zombies) or the proboscis (Giant Bloodseeker), and the only target offered is the creature that Strike hit (still in reach
and standing). After a miss, a Strike with another limb, any other action (a Stride, a cast) or another Blood Drain, it is not
offered, so a Blood Drain never follows itself; if the previous action cannot be read, it is not offered. The Void Zombie Blood
Drain deals 2d4 bleed and a creature that took the damage is Drained 1 until healed (the #2367 effect: a target that resists or is
immune to bleed takes 0 and is not drained). The Giant Bloodseeker deals 2d4 untyped, gains temporary Hit Points equal to the
damage dealt and makes the target Drained 1: its text has no "until healed", so it is the plain Drained condition, which healing
does not end, is raised to 1 and never lowers a higher Drained, and is applied even when the damage was fully resisted (then
the bloodseeker gains no temporary Hit Points).

The Bloodseeker needs "a target with blood". No rule defines that set, so the module reads it from the rules' own wording
(Bloodsense: "creatures ... that have blood (this includes most creatures that aren't immune to bleed)"): a target with blood is
a target that is not immune to bleed, read from the creature's own immunities the way the system reads them. Traits do not decide
it, and a creature whose immunities cannot be read is treated as having no blood. This is the module's reading, not a rule
(`BLEED_ROLL_OPTIONS` in `scripts/blood-target.mjs`). The Void Zombie texts have no blood requirement, so there is no blood test
for them. The Void Zombie's Feed on Blood was already modelled (#1688, event history) and is not offered a second time here.

### The five other Drain Blood abilities (#2369)

Five creatures have a "Drain Blood" that is none of the drink shape (#1684), the Blood Drain family (#2367) or the last-action
Blood Drains (#2368). Each is a reviewed entry of `data/npc-grab-save-abilities.json` pinned to its text by hash (the item's own
`@Check` DC and `@Damage` must match too), so a changed text drops the entry. None of the five says "until healed": the Drained is
the ordinary condition, raised to the value and never lowering a higher one.

- **Sabosan** (1 action): needs a creature it holds Grabbed or Restrained. Fortitude DC 22 (not basic); on a failure or critical
  failure the creature is Drained 1 and the sabosan gains temporary Hit Points equal to the HP the creature actually lost to the
  Drained (read from its HP before and after the condition is applied). If no HP change can be read, the temporary Hit Points are 0
  and the GM is told to give them by hand.
- **Drainberry Bush** (1 action): needs a living creature it holds Grabbed. Every creature it holds Grabbed rolls its own Fortitude DC 25
  (not basic): a failure takes 2d8+10 piercing and is Drained 1, a critical failure takes double and is Drained 2, a success is
  unaffected. The cluster of blood berries per creature damaged is a GM note (the text gives it no rule).
- **Strangleroot** (2 actions): needs a creature it holds Restrained. No save: 3d10 bleed and Drained 1, and it regains HP equal to the
  bleed damage dealt (capped at its missing HP) when the creature was not already drained. An already-drained creature takes the
  damage and its Drained rises by 1 instead, with no healing, and it dies at Drained 5. Being "blood engorged" and the hourly
  decrease of Drained (#2746) are GM notes.
- **Fulthrethu** (1 action): an adjacent (5 ft) creature that is Restrained or Unconscious, held or not. No save: Drained 1 and the
  fulthrethu gains 4d4 temporary Hit Points (a larger existing amount stays). The 1-minute duration is not tracked (a GM note).
- **Anophilex** (passive, no action of its own): when its jaws Strike hits a creature that is taking persistent bleed damage, the
  creature rolls Fortitude DC 30 (not basic): Enfeebled 1 on a failure, Enfeebled 2 on a critical failure. The anophilex is Quickened
  on the following round (the combat round after the Strike), its extra action only for Strike or Stride. The old GM reminder for the
  drain-blood rider no longer posts for it.

Readings decided by the dispatcher (record these on the ticket; changing either is a one-line data/code change):

1. **Fulthrethu "an adjacent, Restrained, or Unconscious creature"** is read as adjacent AND (Restrained or Unconscious). The literal
   three-way list would make "adjacent" alone enough, or allow drinking from a distance. "The creature is Drained 1" is a floor: it
   sets Drained to 1 and never lowers a higher value.
2. **Anophilex "uses a jaws strike"** (the text does not say "hit") is read as an attack effect: it runs on a HIT of the jaws Strike
   only, only against a creature with persistent bleed damage; a miss does nothing.

Not modelled: the AI does not prefer the jaws Strike against a bleeding target (no Strike-target scoring seam reads conditions; the rider
still runs whenever it Strikes a bleeding creature with its jaws), the Drainberry's berries, the Strangleroot's engorged state and
its hourly decrease, and the timed end of the Fulthrethu's temporary Hit Points.

### The Middenworm's Blood Drain (#2370), and why the Mandragora Swarm's is not modelled

The **Middenworm** (level 5, Blood Drain, 1 action) is offered against any Grabbed, Paralyzed, Restrained or Unconscious opponent
within its longest melee reach (its tails, 10 ft), held by anyone or by no one. The victim rolls Fortitude DC 22 (not basic): on a
failure or critical failure it becomes Drained 1, and an already-drained creature's Drained rises by 1 to a maximum of Drained 4
(it never exceeds 4 and never dies of it); on a success nothing changes. Whatever the save, the worm becomes Quickened until the end
of its next turn: a restricted extra action for Strike or Stride only, created once however many times it drains in a turn
(Quickened does not stack). The entry is pinned to the item's text by hash (and its own `@Check` DC), so a changed text drops it.

Owner-review readings and limits:

1. **"Until the end of its next turn"** is read as the extra action on the worm's next turn (the combat round after the use), as
   Extract Bones, the Anophilex and Bellowing Command do, not on the turn it drains.
2. **"Or willing creature"** is not modelled: only opponents are offered, never an ally or a willing creature.
3. **Climb and Swim** (the extra action may also be used to Climb or Swim) are not offered: the module never plans those actions.

The **Mandragora Swarm's** Blood Drain (a free action after its own Swarming Bites: 9d6 untyped per damaged enemy, temporary Hit
Points against a demon, fey or sorcerer, Drained 2 until healed) is **not modelled** and stays in `BLOOD_DRAIN_LEFT_OUT`. The module
runs a follow-up only after a breath weapon, which needs the ability's text to carry an area template; Swarming Bites ("each enemy in
the swarm's space") carries none, so it is never offered as a breath weapon, and the trigger table's own-damage event is emitted only
from Strikes and tracked damage. Resolve the Mandragora Swarm's Blood Drain by hand.

### Invoke Defense and Invoke Movement (#3315)

An AI character with the Rivethun Invoker feats Invoke Defense or Invoke Movement is offered them (1 action) only while it
carries the Enter Spirit Trance effect, which is the feats' own Requirement ("You're under the effects of Enter Spirit
Trance"). The module does not apply Enter Spirit Trance for the character: a player or the GM applies that effect. Invoke
Defense offers one entry per damage type (bludgeoning, piercing, slashing) and Invoke Movement one per movement type (burrow,
climb, fly, swim); the resistance and the Speed values come from the compendium effect's own rule elements.

### Furious Finish (#3318)

An AI barbarian who is raging is offered Furious Finish (1 action): the module reads the rounds left in Rage from the Rage
effect on the character (the time left divided by 6 seconds, rounded up, at most 10; a Rage with no readable end time is not
offered) and applies the feat's own damage bonus with that number, makes the Strike, and then, whether the Strike hits or
misses, ends the bonus and the Rage and applies Fatigued, which lasts until the GM or a rest removes it (the same Fatigued
every other rage leaves behind; the module does not time the 10 minutes of rest). A Strike that cannot be made leaves the
Rage as it was.

### Guided by the Stars and Living Fortification (#3319)

An AI-controlled lizardfolk with Guided by the Stars (once per day) uses it on the first saving throw the module rolls for it
against a hostile effect (an effect from the other side; a save it makes against its own side or by itself does not count):
you roll twice and take the better result, and the feat's daily use is spent. Saving throws only: the character never uses it
for a skill check, and a save a player rolls on their own client is not touched. The +1 circumstance bonus applies only at night
when you can see the stars, which is never the case underground, so it is never granted.

Since #4104 this covers every save the module rolls: spell saves, breath weapons and area bursts as well as NPC ability saves (#3319 hooked only the NPC-ability path, so a breath weapon or a Frostbite cast never offered it). When a creature has the feat but it is not applied (no use left, a friendly origin, a player-controlled character), the browser console logs the reason at debug level.

An AI-controlled gunslinger (and any non-party creature) with Living Fortification uses it when it rolls initiative: it draws a
firearm or crossbow it carries at the ready (or uses one it already holds) when it has the hands free, preferring a weapon with
the parry trait, and gains a +2 circumstance bonus to AC (+1 without the parry trait) until the end of its first turn. With no
usable firearm or crossbow nothing happens. A player-controlled character is never offered either feat. Recall Under Pressure is
never offered: its benefit depends on the GM judging the recalled information helpful and positive, and the AI has no Recall
Knowledge action of its own to attach it to.

### Spirit Guide Form and Worm Form (#3316)

An AI character with the battle-form feats Spirit Guide Form (claws or jaws) or Worm Form (purple worm or hybrid) is offered
them (2 actions); the pf2e effect does the form itself (statistics, Strikes, size). Neither is offered while any battle form
is active. Worm Form is offered only when the Huge 4x4 block of squares from the token's top-left is free of walls between
its squares, other tokens and the scene's edge ("you must have enough space to expand into or the ability is lost"), and it
ends with the combat because the AI never Dismisses it. In a battle form the AI casts no spells, except the Worm Form hybrid,
which keeps spellcasting; while Spirit Guide Form lasts it uses none of the Scions of Domora archetype's other actions.

### United companion token seams (#4113)

A united minion companion (We Are One) has no combatant: pf2e refuses one for a minion, and the Minion trait has it act on its lord's
turn. A hit on its token now reaches the module's reaction seam through its lord, so the lord's reactions (and any reaction that
protects an ally) see the hit. And an AI lord whose Unified Stance gave the companion its effect is offered "Command the
companion": it spends one of the lord's actions and the companion takes one action, a Strike on the nearest foe in reach or else a
Stride toward it, once per turn. Limits: AI foes still do not target the companion, it has no turn or initiative of its own, and only
the Unified Stance companion is commanded this way.

### Defend Our Union (#4089)

An AI Beast Lord with the Defend Our Union feat reacts when a foe successfully Strikes its united companion while the two are within
15 feet: it Strides toward the foe (its full Speed, no reactions triggered) and makes a melee Strike at its first attack. A
successful Strike reduces the damage to the companion by the lord's level, a critical success by twice its level (never below 0);
the reaction is spent either way. The reduction is one fixed total (#4159), not a per-instance resistance: it is split over the
hit's damage types, largest first, as temporary typed resistances (20 fire + 5 cold at a reduction of 16 becomes 4 fire + 5 cold
damage). A player-controlled lord gets a GM note instead. Limits: only a melee Strike (not a ranged weapon's first range
increment); only hits from human-driven or GM attackers (AI foes do not target a minion companion); a hit by a spell is not a
Strike; pf2e takes the highest resistance of a type and does not add them, so a larger resistance the companion already has of the
same type, or a champion's all-damage resistance, is not added to; the text does not say whether the reduction comes before or after
immunities, weaknesses and resistances, so it is treated like a resistance.

### NPC battle forms (#4013)

An AI NPC that holds a battle-form spell (Animal Form, Elemental Form, Dinosaur Form and the other table spells) is offered it
under the same rules as an AI character: 2 actions, no ready spell on the list, and only when the form's best Strike beats the
NPC's own (its melee items' damage). pf2e's own battle-form rule skips NPCs, so the module applies the form itself: the form's
size, Speeds, temporary hit points, Strikes and AC (the form's "N + level" formula, kept as a bonus over the NPC's own AC so its
other AC effects still apply), plus the senses, resistances and weaknesses the spell effect lists for the chosen form. The
NPC's own Strikes are hidden and it casts no spells while in the form; the form ends when the spell expires, at Unconscious, or
if the effect is removed, and a Large or Huge form needs room, like the character version. Limits: a conditional extra damage
die and a resistance or weakness written as a formula of the spell's rank are not copied (the effect description says so); the
AI never Dismisses the spell. The NPC's attack modifier in the form is the form's, or its own best melee modifier when that is
higher ("if your unarmed attack bonus is higher, you can use it instead").

### Null Field (#3317)

The module records the damage types a creature takes (the types of the roll, when the damage lowered its hit points or
temporary hit points; damage fully resisted or immune records nothing) for one minute of world time. An AI character with
the Living Nexus feat Null Field is offered it (1 action) only while it carries the Overflowing effect and has taken
energy damage within the last minute, and may pick only an energy type it actually took. The module does not apply
Overflowing. Damage taken before the module loaded, damage applied from a client other than the GM's, and plain-number
damage (no types) are not recorded.

### Irabel of Eiseth: Asp Stance and Flurry of Blows (#2272)

An AI Irabel of Eiseth (The Dead God's Hand, level 3) can enter Asp Stance (1 action): she gains the compendium's own
`Effect: Asp Stance (Irabel)`, which lasts the encounter, makes her fist Strikes deal piercing damage and gives her a +1
circumstance bonus to AC. Entering it ends any other stance she is in, and it is not offered again while it lasts. Her
Flurry of Blows (1 action, once per round) makes two unarmed Strikes at one creature in reach, the second at the next
multiple attack penalty step, and applies the damage once as a combined roll (resistances and weaknesses count once). While
Asp Stance is on her, when both Strikes hit the target becomes Sickened 1 (no save, no timer: remove it by hand or with the
usual means). The reviewed table is `data/npc-two-strike-abilities.json`; the Monk's feat and class feature of the same names are
not matched. If a Strike's damage does not read piercing in chat while she is in the stance, tell the module's maintainer:
the stance's damage change relies on the system applying the effect's `fist-damage` alteration to her Fist.

### Stances a player enters (#2587)

The system's "apply effect" button on a stance's card only creates the stance's effect. The module adds what the **Stance** trait
asks for: entering a stance ends any other stance you are in, entering the stance you are already in leaves the first effect and
removes the new one (no second copy), and the stance's own **Requirements** are checked (#3124, below). Not covered: a stance effect
dragged onto a sheet by hand (it carries neither the stance trait nor an origin feat, so the module cannot tell it is a stance).

#### Stance requirements (#3124)

When a player enters a stance, the module checks that stance's own Requirements line against the character. Of the 45 stances
whose feat text has a Requirements line, **38 are checked** (including Mountain Stance): the 16 that say "You are unarmored"
(Crane, Dragon, Ironblood, Jellyfish, Kaiju, Rain of Embers, Reflective Ripple, Rushing Goat, Six Pillars, Sky and Heaven,
Stoked Flame, Stunt Performer, Tangled Forest, Tiger, Twisting Petal and Wolf), the shield stances (Cenotaph, Everstand, Paragon's Guard,
Buckler Dance), the weapon stances (Lunging, Point Blank, Multishot, Haft Striker, Peafowl, Disarming, both Dueling Dances, Twinned
Defense in both versions, Duelist's Form, Whirlwind, Monastic Archer, Bullet Dancer), Tenacious (wearing armor), Stellar Dance (not
encumbered, no medium or heavy armor), Defy Hell (not unholy) and Mountain Stance (unarmored and touching the ground: token elevation above 0, or flying or swimming, refuses it). Explorer's clothing,
bracers of armor, bands of force and mage armor count as unarmored. Armor, a held
shield, the weapons in your hands (a weapon counts only when carried "held"), the Fatigued and Encumbered conditions and your traits
are read from the character sheet. A failing stance is removed, nothing else ends (the stance you were in stays) and a whisper to you
and the GM says what it needs and what failed, for example "Crane Stance needs you unarmored, but you are wearing armor, so the
stance was not entered." If a value cannot be read, the stance is allowed and the whisper says to check by hand.

The check is one reviewed table (`data/stance-requirements.json`), pinned to each feat's text: if a feat's description changes in a
system update, its row switches off and that stance is allowed unchecked until the row is reviewed again. A stance with no row is
allowed. Readings of the text: "one-handed" and "two-handed" mean the number of hands the weapon is held in; Monastic Archer
accepts a longbow, a shortbow, or a bow with the monk trait (a composite bow without the trait is not accepted); you have two hands.

**Not checked (6), and why:** Anchor Stance (needs "in or under water"; the module reads no water state), Forest's Heart and
Jester's Gambol (need an attuned apparition's skills), Intensified Element Stance (needs elemental medicine from daily
preparations), Rough Terrain Stance (needs a terrain attunement benefit this turn), Spear of Doom (needs a damage-type history
and Doomed 1). These are always allowed; check them by hand.

**Unified Stance (#4015).** It needs your united companion within 15 feet (edge to edge, pf2e's diagonal counting), found through the We Are One
pair (#3985): with no pair recorded, a companion on another scene, or one that is dead, unconscious or at 0 HP, the stance is refused with
the reason; a pair whose two records disagree, or two tokens of one actor, is allowed with the check-by-hand whisper. On entering, the
companion's token gets a "Quickened (Unified Stance)" effect (Stride or Strike only), removed when the stance ends. "When Commanded" has no
Command action here, so the extra action is simply available on the companion's own turn. **The module's turn loop spends it only for a
companion that has a combatant**; a companion that joined the encounter without one (pf2e refuses a combatant for a minion on the add route
the module uses) shows the effect on its token and nothing spends it module-side. The #3129 check does not watch the distance: moving the
companion away does not end the stance.

**When a stance ends (#3129).** The requirement is checked again when something that can break it changes: an equipped-state change,
a deletion or a creation of a weapon, armor, shield or other equipment item (carry type, hands held, slot), gaining or losing
Fatigued or Encumbered, or your traits changing. The check runs one animation frame later and reads the character fresh, so swapping
weapons in two steps (stow, then draw) does not end the stance on the middle state. If the requirement now fails, the stance ends
(and its companion effects), and a whisper to you and the GM says why, for example "Crane Stance ended: it needs you unarmored, but
you are wearing armor." A value that cannot be read, a stance with no row and the six unchecked stances never end. Nothing
re-enters the stance: entering it again takes the action. Only the client of the user who made the change acts, once; an unrelated
item change (a potion) triggers no check. Limit: the settle is one frame, so a swap that takes longer between its two steps ends
the stance on the middle state.

### Taljjae: Change Characters and Second Act (#2130)

An AI Taljjae (the seven personas and the plain Taljjae, Monsters of Myth, level 18) can use **Change Characters** (1 action, stance,
frequency once per round): it removes its current mask and dons a new one, restoring 25 Hit Points (never above its maximum). It cannot
return to a mask it has removed until it has worn every unbroken mask once, after which the cycle starts again, and it never dons a broken
mask. The module keeps one record per actor (flag `changeCharacters`: the mask worn, the masks removed this cycle, the broken masks, the spent
limited-use counts); a token starts in the persona in its name (else the persona whose own items it holds; the plain Taljjae wears none, so
its first change removes nothing). The new mask's items come from the pf2e stat block `Taljjae (The X)` in the Lost Omens bestiary
compendium (its own items are the ones the plain `Taljjae` block lacks, so nothing is hand-written), carry the item flag `personaMask`, and
replace the old mask's flagged items; the shared abilities (Exit Stage, Jelly Sense, Jelly Gluttony, Change Characters, Prop Master, Second
Act, the Whirling Sash and Goblinfire), the mask items and every active effect stay. A limited-use count (such as Masterful Engagement) and a
spellcasting entry's spent slots are saved by name and come back unrestored ("removing a mask and later reapplying it doesn't restore any
limited-use abilities"). Both abilities are pinned to the pf2e 8.7.2 text by `descriptionHash`; changed text is not offered. The change is
all or nothing: a failure (an unreadable pack, a failed write) undoes what was done and whispers the GM.

**Second Act** (free, at the start of the turn, 200 or fewer Hit Points) makes it Change Characters, for no action. Because an ability's
frequency limits every use of it, Second Act spends Change Characters' once-per-round recharge: the one-action Change Characters is not
offered again that round, and Second Act does not fire while that recharge is still running. It fires through the same turn-start hook as
other "your turn begins" abilities (one try per turn, an agent-controlled combatant only).

Owner-review readings (the text is terse): (1) the text only forbids a worn mask until every unbroken mask was worn and a broken mask, so
choosing among the remaining masks is the AI's discretion; the module picks the candidate whose persona gives the most Strikes, spells and
non-passive actions, the first in the creature's mask order on a tie (not derived from the text). (2) "Taljjae Changes Characters" is read as
using Change Characters, hence the shared frequency above. (3) Spent limited-use counts persist across swaps by item name.

Limitations: **Exit Stage** (keep 1 HP, teleport, leave a mask broken) is not modelled (#2458); `markMaskBroken` and `markActorMaskBroken`
in `scripts/change-characters*.mjs` are its hook for the record's broken list, so nothing breaks a mask yet. The mask items' equipped and
invested state, a PC understudy's mask effects and daily mask repair are not modelled. The new items are created before the old ones are
deleted, so for a moment both exist. Unverified live: the spells re-attached to their re-created spellcasting entry (`system.location.value`)
and a prepared entry's slot ids remapped to the new spells are tested against the real Grandmother and Hermit pack data with a fake actor
only; check them on a throwaway Taljjae after an update.

### Warden of Oceans and Rivers: All Are One (#2266)

An AI Warden of Oceans and Rivers (Howl of the Wild, level 22) can use All Are One (1 action, once per turn): each use adds the
compendium's own `Effect: All Are One` (1 minute) to her, up to 3 at once ("a maximum of an additional 30 feet" at 10 feet per
use). The system does the widening: with 1, 2 or 3 of the effect on her, her Tentacle Strike's reach reads 40, 50 or 60 feet
(30 with none), and the AI's range check uses that reach. At 3 live effects the ability is not offered, and a second use in the
same turn is not either (the module's one-round recharge, since the use counter is never restored). The usage card names the
stack reached and the feet added.

For the owner to review: every use is its own effect with its own minute (the system's own model for this effect), so a stack
drops off when its own minute ends; the design spec described one effect that refreshes to a full minute on each use. The
Bioluminescent Maelstrom aura is modelled by #2545 (below): the system adds 10 feet per effect to the aura's radius
value (`flags.system.bioluminescentMaelstrom.radius`), and the aura check reads it. The effects are counted by the module's own `gatedSelfEffect` marker or by
the compendium source (a same-named effect from somewhere else is not counted). This shares the "once per round" rule with
Wallow: the once-per-turn and once-per-round abilities of the gated self table are limited by the module's recharge, never by
the item's use counter.

### Bioluminescent Maelstrom (Warden of Oceans and Rivers, #2545)

In a module combat, when a creature newly enters the warden's aura (30 feet, plus 10 per All Are One effect the system adds to
`flags.system.bioluminescentMaelstrom.radius`), the module rolls its Will save against DC 45 on the GM's client and posts a card.
"Newly" is judged by the token's position before and after each move (either token may be the mover: the warden walking onto a
creature counts; the warden never rolls for itself), and a creature rolls once per entry, not on every move inside. The aura is
read from the warden's own item text (the row only applies to the reviewed text, DC 45 and 30 feet).

- **Success or critical success:** nothing happens, and the creature is immune to that warden's aura for 24 hours of world time
  (the usual "Immune" effect shows on its sheet). An immune creature skips the entry roll, the turn-start pull and the re-save.
- **Failure:** Dazzled until the end of the creature's next turn, and a card line says it must use its first action on its next
  turn to move as close to the warden as possible. The module does not force that move: the line is a reminder, and the marker
  (a combat flag) is cleared when that next turn ends.
- **Critical failure:** Dazzled for as long as the creature stays in the aura, and at the start of each of its turns in the aura
  the pull line is posted again. At the end of its turn it rolls a new save: a success (or critical success) ends the effect and
  gives the 24 hour immunity; any other result keeps it. The effect also ends when the creature leaves the aura (by its own move
  or the warden's), when the warden is defeated or removed, and when the combat ends. Only the aura's own Dazzled is removed: a
  Dazzled from another source stays.
- **Difficult terrain:** the card ends with a note that the aura is difficult terrain. The module draws no terrain layer;
  movement cost is whatever the system applies.

Readings the module makes where the text is silent: a creature already inside when combat starts rolls only after it leaves and
re-enters; a creature that crosses the aura during a move without ending inside is not caught; the failure's "for 1 round" is
until the end of the creature's next turn (the same convention as the other aura table). If a save cannot be rolled the GM is
whispered to apply the effect by hand.

### Cloak of High Tide healing (Tide Giant, #3815)

While a Tide Giant's cloak is active, a creature other than a tide giant that enters the 10-foot aura or starts its turn in it regains 5 HP
(healing, vitality), once per round. The GM's client heals it (player characters too, capped at its maximum) and posts a card line. Two
readings, both named: each giant's cloak gates on its own (two giants' cloaks each heal the same creature once per round), and leaving and
re-entering in the same round heals nothing more. A creature at full HP is left alone and does not use up its heal. An undead creature
(vitality harms it) or a construct (it is not healed) is not healed: the GM gets a whisper instead. A tide giant is told apart by the Cloak
of High Tide item it carries (or its actor slug or compendium source), since the pack gives it no tide-giant trait. The row only applies to
the reviewed item text.

### Wasshoi! Wasshoi! (Dancing Night Parade, #3840)

The parade's once-per-round Wasshoi! Wasshoi! is offered at 1, 2 or 3 actions (1d10+7, 4d10+14 or 6d10+14 bludgeoning): each adjacent creature
makes a basic Reflex save (DC 41), and a creature that fails (a failure or a critical failure) is pushed 10 feet. "In any direction" lets the
parade choose; the module pushes straight away from the nearest segment of the troop (one of the allowed directions, a named limit). The push
keeps its walls, occupants and fall checks: a blocked push leaves the creature where it is, and the card says so. A success or critical
success is not pushed. The row only applies to the reviewed item text.

### Commanding Shout and Raise Defenses (#2270)

An AI **Vofnir** (Prey for Death, level 12) can use **Commanding Shout** (1 action, auditory): every Gorumite infantry on the scene
that is not Deafened gains the compendium's own `Effect: Commanding Shout` until the start of Vofnir's next turn (+2 status bonus
to saving throws). The infantry are matched by name or by their compendium actor id, so a renamed infantry is still affected and
a similarly named creature of another source is not. The effect's +2 to the save DC of **Fire Crossbows!** (31 -> 33) is applied when
the infantry's AI uses that volley. **Raise Swords!** is not changed: no part of the module reads its DC, so it stays at DC 31
(listed in `INLINE_DC_UNROUTED`, `scripts/inline-dc-bonus.mjs`).

- **Deviation from the text, for the owner:** the text says the troop must be "within earshot" and gives no distance. The module does
  **not** measure earshot: every hearing Gorumite infantry on the scene is affected, with no distance or line-of-sight check, and
  the usage card says "earshot was not measured".
- **Grounded in the PF2e auditory trait:** "A spell or effect with the auditory trait has its effect only if the target can hear
  it" and Deafened's "You are immune to auditory effects while deafened" (pf2e 8.7.2). A Deafened infantry is skipped, and one that
  becomes Deafened while the effect runs loses it (the module removes the effect on the `createItem` hook of the Deafened condition).

An AI **Clockwork Infantry** (Battlecry, level 11) can use **Raise Defenses** (1 action, once per round) on itself or on an adjacent
ally: the creature gains the compendium's own `Effect: Raise Defenses` (+2 circumstance bonus to AC) until the start of the
infantry's next turn, or until it is no longer adjacent, whichever comes first. The module removes the effect when either token
moves (position or elevation) so the two are no longer adjacent, and at every turn or round change. Adjacency is footprint-based:
the pack's Clockwork Infantry is a Gargantuan (4 x 4) troop, so any creature touching its footprint counts, diagonally too. Only
allies are offered. The Splinter Officer's different **Raise Defenses** (+1, "each undead that shares the officer's splintered soul")
is not modelled. The reviewed rows are in `data/npc-ally-area-effects.json` and `data/npc-ally-single-effects.json`.

### Fanatical Frenzy and Bully's Rage (#2833)

An AI **cultist** (the Cultist, Screaming Grub Cultist and Priest, Vaggas the Fanatic, Groetus's Chosen, the Deskari Cultist and the
Div Worshippers) can use **Fanatical Frenzy** (1 action) once it "has taken damage" and is neither Fatigued nor already in a
frenzy. The frenzy lasts 1 minute: +1 status bonus to attack rolls, +2 status bonus to damage rolls and a -2 penalty to AC (a
**status** penalty on the Groetus's Chosen, Vaggas, Deskari and Div texts, **untyped** on the Cultist texts, as each item's text
words it). The creature can't stop it (no Dismiss entry), it ends on falling Unconscious or at the end of the encounter, and the
creature is Fatigued afterwards. The text is RAW-silent on how long: the pack text is "After their frenzy, the cultist is fatigued."
and states no duration, so the module's `fatiguedSeconds` is null and the Fatigued stays until removed or a rest. The rows are in
`data/npc-rage-abilities.json`.

An AI **Bugbear Bully** can use **Bully's Rage** (1 action) once it has dealt damage to a creature or knocked a creature Prone since the
start of its previous turn (its event log for last turn or this turn holds a Strike or ability that damaged something, or a successful
Trip against a target that was not already Prone, which records the creature it knocked Prone; a Trip against a creature already Prone knocks nothing down and does not count). It gains the compendium's
`Effect: Bully's Rage` (+2 status bonus to Intimidation checks and damage), which the module ends at the end of the bully's turn
(the pack effect has no duration of its own). The row is in `data/npc-event-history-abilities.json`.

- **The damage record.** The module had no per-creature "has taken damage" record. `scripts/damage-taken-record.mjs` adds one: an
  `updateActor` handler (active GM client only, registered once in `scripts/module.mjs`) sets the actor flag
  `flags.pf2e-dungeon-crawl.tookDamage = { combatId, round }` when pf2e's own update option `damageTaken` is positive (it counts
  damage absorbed by temporary HP). Fanatical Frenzy reads it by the live combat's id, so healing back to full does not undo it
  and the next encounter starts clean.
- **Limits, for the owner to review:** (1) "has taken damage" is read as damage taken **in this encounter**; damage in an earlier
  encounter, off combat, or before the module recorded it is not counted. (2) pf2e fills the `damageTaken` update option on a direct
  HP edit only for player-owned actors, so a hand edit of an NPC's HP is not counted, and neither are the module's own direct HP
  writes that are not damage (heals, put-backs after a lethal hit such as Ferocity and Never Fall, deaths, a corpselight's 1 HP loss
  and summon HP, all classified in `tests/damage-taken-direct-writes.test.mjs`). The module's one direct write that deals damage,
  Share Life's guardian share (and the host's own share), records it; counting the host's own share as damage taken is a dispatcher-approved reading. (3) Bully's Rage's "or knocked a creature Prone" is read only
  for the module's own **Trip** against a target not already Prone (the target's Prone state is read before the Trip applies the condition; a successful such Trip leaves `knockedProneIds` on the creature's event, and a Trip against an already-Prone target does not). Every other site applies Prone
  with no record of who caused it (Knockdown and Improved Knockdown riders, an NPC ability's Prone rider, forced falls, a hazard or
  mount), so a bully that only knocked a creature Prone another way is not offered the rage; it would need an origin-carrying
  Prone record at those sites. (4) The module's log covers the bully's current and previous turn only, which is exactly the text's
  window. (5) The Bully's Rage effect's end at the end of its turn is pf2e's own `turn-end` expiry (`updateCombat` runs the effect
  tracker's refresh); the test drives a copy of pf2e's expiry rule, so the real engine's removal is unverified live.

### The Drunkard's Drunken Rage (#2834)

An AI **Drunkard** (Pathfinder NPC Core) can use its **Drunken Rage** (1 action) while it is drunk and neither Fatigued nor already
raging. Real text: "The drunkard flies into a drunken rage. They gain 6 temporary Hit Points that last until the drunken rage ends.
While raging, they deal 4 additional damage with melee attacks and take a -1 penalty to AC. The drunkard can't use concentrate
actions except Seek. The rage lasts for 1 minute, until the drunkard falls Unconscious, or until the drunkard sobers up. The drunkard
can't voluntarily stop raging. Once the rage ends, the drunkard can't gain temporary HP from this action for 1 minute." The module
applies exactly that: 6 temporary HP (lost when the rage ends), +4 (untyped) to Strike damage that is not ranged (the item's own `strike-damage` selector with a not-ranged predicate), an untyped -1 AC, no concentrate
action but Seek, no Dismiss entry, and it ends at 1 minute, on Unconscious or at the end of the encounter. The text has no Fatigued
and no cooldown, so neither is applied. After the rage ends the creature carries a 1-minute effect, **Drunken Rage: no temporary HP**
(slug `module-rage-temp-lockout`, no rules); a second rage started inside that minute still gives the +4 damage and -1 AC but no
temporary HP. The **Drunken Brawler's** different Drunken Rage text is a separate row and is unchanged. The rows are in
`data/npc-rage-abilities.json`.

- **For the GM: drunk and sobering up.** The module tracks no drunk state, so a Drunkard is treated as drunk (and offered the rage)
  unless you mark it sober: set the actor flag `flags.pf2e-dungeon-crawl.sober` to `true` (for example
  `await actor.setFlag("pf2e-dungeon-crawl", "sober", true)` in a macro). A sober Drunkard is not offered the rage. The rage's end
  "until the drunkard sobers up" is **not** automatic: the result line says so; delete the module's `Rage (module)` effect by hand to
  end it (that also restores the temporary HP and starts the minute with no temporary HP).
- **Not modelled:** the text's "The rage lasts for 1 minute, until the drunkard falls Unconscious, or until the drunkard sobers up." ends the rage on sobering up; the module has no drunk state, so the GM ends it by hand.
- **Naming (dispatcher-approved, #2834):** the `sober` actor flag, the lockout effect slug `module-rage-temp-lockout` and its flag
  `tempHpLockout` (all under `flags.pf2e-dungeon-crawl.*`) and the effect's name are implementation naming, not rules text.
- **Readings:** (1) "is drunk" is true unless the `sober` flag is set; "sobers up" is a GM action. (2) The one-minute
  bar on temporary HP is a rule-less effect on world time; it also starts when the rage ends with the encounter, and a second rage
  that ends early restarts it.

### Stoke the Fervent (#2835)

An AI **Urdefhan Tormentor** (level 5) or **Urdefhan High Tormentor** (level 10, and its PFS 4-11 copy) can use **Stoke the Fervent**
(2 actions, once per day; auditory, divine, emotion, mental). Real text: "The urdefhan lets out a battle cry, sending themself and
their allies into a fanatical frenzy. The tormentor and each ally that hears the call gains a +1 status bonus to attack rolls, damage
rolls, and saving throws, and takes a -1 status penalty to AC. Affected creatures must use at least one of their actions to Strike
each round, if they're able (even if it means attacking an ally, object, or thin air). This lasts for 2d4 rounds." (The High
Tormentor's text: "Each ally that hears the call gains a +4 status bonus to attack rolls and damage rolls, a +2 status bonus to saving
throws, and takes a -2 status penalty to AC. Affected allies must use at least one of their actions to Strike each round, if they are
able ...") The module gives the user and every ally on the scene that is not Deafened the compendium's own `Effect: Stoke the Fervent`
(or the High Tormentor's), so the numbers are the pack's. The 2d4 is rolled **once** per use (not the pack effect's fixed 5 rounds) and
written into every effect; the card says how many rounds. The two rows are in `data/npc-ally-area-effects.json`.

- **The forced Strike.** A creature the module drives, that wears the effect, has not made an attack action yet this turn and is on its
  **last action**, is offered only Strikes: against an enemy it can reach; else against an ally it can reach (the text allows it); else
  its turn ends with a GM whisper ("thin air": nothing to Strike, the action is spent). With more than one action left it may still
  Stride first. A creature with no usable Strike is not forced ("if they're able"). A **player-controlled** affected creature gets the
  effect and a GM note quoting the rule; the module cannot Strike for it.
- **Readings (owner review):** the user is affected for both texts (the High Tormentor's opening sentence says "sending itself and
  its allies"; its rule sentence says only "each ally"). The narrowing happens on the last action only, so a creature that ends its
  turn early with actions left, or whose last action is not its choice, can still avoid the Strike.
- **Named limits:** (a) "hears the call" has no range in the text, so it is scene-wide with a not-Deafened filter; walls, distance
  and line of effect are **not** modelled. (b) A non-Strike attack-trait action (an attack spell, an attack-trait maneuver) counts
  as the Strike because `attackActionUsed` is the approximation; this under-forces, never over-forces. (c) "Thin air / object" is
  modelled as End turn plus a GM whisper (RAW: a Strike at thin air).
- **Naming (implementation, not rules text):** the effect flag `flags.pf2e-dungeon-crawl.forcedStrike` and the table fields
  `durationRounds` and `forcedStrike`.

### Stay in the Fight! and Prepare Fangs (#1946)

An AI **Standard Bearer** (NPC Core, level 4) can use **Stay in the Fight!** (2 actions; auditory, mental): "Each ally affected by
inspiring aura gains 10 temporary Hit Points that last for 1 minute." The module gives the compendium's own `Effect: Stay in the
Fight!` (a `TempHP` 10 rule, 1 minute) to each ally that carries an effect from **this** bearer's Inspiring Aura (not another bearer's),
and not the bearer itself (it is not its own ally). The text gives no range, so the aura is the only limit and the ability is
scene-wide with a not-Deafened filter (the auditory trait). An **Aspis Enforcer, Oppressor or Usurper** (Pathfinder Society #3-98) can
use **Prepare Fangs** (2 actions): "For 1 round, all daggers wielded by the oppressor and allies within 30 feet of them deal an
additional 4 poison damage" (3 for the enforcer, 2 for the usurper). The module gives `Effect: Prepare Fangs` to the user and every ally
within 30 feet, with its counter set to the number the creature's own text names. The text's flavor line speaks of "Aspis allies"; the
mechanical sentence (every ally within 30 feet) is followed. The effect ends with the encounter. The table fields are `hasAuraEffect`
(a filter) and `badge`. Cleansing Earth (terrain half, ticket #3094) is not modelled.

**Laruhao** (Fists of the Ruby Phoenix, level 19) can use **Call Dancers** (#3142; 2 actions; auditory, healing): "restoring 30 Hit Points to the dancing night parade." The module heals each allied **Dancing Night Parade** 30 Hit Points (never above its maximum), and not Laruhao herself. A parade is matched by its name or its compendium actor id, so a renamed copy still counts; a deafened parade (the auditory trait) and a defeated one are skipped, and the ability is not offered while every parade is at full Hit Points. The text gives no range, so it reaches every hearing parade on the scene (no distance or line of sight is measured). **Body Shield** (the Favored Thrall) stays never offered: it is a Stride that must end next to Ilnaphrae or Xarbaene, then a +1 circumstance bonus to AC for the vampires adjacent at that moment, which no module family does.

### Allies that take a reaction at once: I Am the Law!, Bark Orders and Artificer's Command (#1949)

**Controlled creatures: Dominate and Censorious Lash** (#3290). A creature that becomes Controlled fights for its controller's side and the AI plays its turns until the control ends (a spectral thrall, #2965). **Dominate** (as a monster's "takes the effects of the Dominate spell" outcome or an initiative cast; a 6th-rank spell, Will save): a critical success changes nothing, a success makes the target Stunned 1, a failure controls it and it makes a new Will save at the end of each of its turns (a success ends the spell, and it is then Stupefied 2 for 1 hour), a critical failure controls it with **no automatic new save**: the turn card tells the GM that it re-saves only if its controller gives it a new order against its nature (such as killing its allies), and the GM rolls that save by hand. A Heightened (10th) cast is unlimited, which the module's record already is: control ends on a successful save, when the controller falls, or when the combat ends (the module has no daily-preparation clock). A thrall does not obey an obviously self-destructive order: it does not Stride or use a movement ability into hazard terrain, aim at itself, or place a damaging area over itself (a thrall with nothing else to do ends its turn with a card naming the refusal). **Censorious Lash** (the Exscinder, Will DC 30, incapacitation): when its binding chains Strike hits and deals damage, a failure controls the creature for the **first action** of its next turn (control ends after that action, then Stupefied 2 for 1 hour; if it takes no action, at the end of that turn), a critical failure for its **entire** next turn; a success or critical success changes nothing, and a higher-level target's save result is shifted by the system's own incapacitation rule. Not modelled: a binding chains hit that deals no damage does not trigger it. Possession-style abilities (Possession, Control Comatose, Body Thief, Control Body, Puppetmaster, Ride Corpse), Corrupting Spite and Whispering Scythe stay with the GM.

An AI **Grand Inquisitor** (NPC Core, level 15) can use **I Am the Law!** (2 actions; auditory, linguistic): "Up to three lower-level allies within 60 feet ... can use their reaction to Grapple, Strike, or Trip with a +2 status bonus." **Laslunn** (Tomorrow Must Burn, level 13) and the **Kholo Sergeant** (Monster Core, level 4) can use **Bark Orders** (1 action; auditory, linguistic): "Allies who hear and understand this order can use a reaction to Step." (The Hold Sergeant's and Chief Sootscale's Bark Orders are a different, status-bonus text.) The texts have no trigger, so the module takes the reaction at once, during the user's action. Only **AI-controlled** allies of the same side are granted one: a player's character is never moved or made to Strike by the module, and the card names that character as not granted a reaction (use it by hand). A defeated, Dying or Unconscious ally, and one whose reaction is already spent this round, is skipped, and each reaction that is taken is recorded as spent for the round (a decline records nothing). Both texts are auditory and linguistic, so an ally must hear and understand: a Deafened ally, one with no language in common with the speaker, or any ally while the speaker is silenced, is not granted a reaction.

- **I Am the Law!** goes to up to three allies of strictly **lower level** within 60 feet, chosen by best Strike modifier, then distance to the Grand Inquisitor, then name. Each takes a melee Strike at the nearest foe in its reach, with its best Strike, with a +2 status bonus on that attack roll only. It is not the ally's turn, so the Strike has no multiple attack penalty and does not touch the ally's own turn counters. **Not modelled:** Grapple and Trip are never chosen (only the Strike is), ranged Strikes are not used, and an ally with no foe in reach is not chosen.
- **Bark Orders** goes to every hearing AI ally of any level that has no foe in its reach: it takes a 5-foot **Step** toward the nearest foe (Step needs a land Speed of at least 10 feet and triggers no reactions; the module walks it as a one-square move, so a square that costs more than one square of movement is not entered). An ally with a foe already in reach, a Speed under 10 feet, or no room to Step declines and keeps its reaction. The text names no distance, so none is measured (every hearing ally on the scene is a candidate). An ally with no melee Strike counts a foe in an adjacent square as "in reach".
- **Dance, Puppets, Dance!** (#3735; **Laruhao**, Fists of the Ruby Phoenix book 3, level 19; 2 actions; auditory, linguistic): "The dancing night parade can use either Seiya! Soiya! or the two-action version of Wasshoi! Wasshoi! as a reaction." Every AI-controlled creature named exactly **Dancing Night Parade** that is Laruhao's ally, standing, hears and understands him and has its reaction unspent uses, as a reaction, the best of those two abilities that can run right now: the troop's own planner builds its ability candidates at the ability's stated cost and ranks them as it ranks them on its own turn (the table order, Seiya! first, breaks a tie), and the troop's normal executor resolves the one it picked. The cost is the troop's reaction for the round, never its actions or multiple attack penalty. If neither can run (for example no foe within 20 feet of the troop, or one the burst cannot catch without catching an ally), Laruhao is not offered the command. A player-controlled Dancing Night Parade is named on the card and never acted for. Today only **Seiya! Soiya!** has a reviewed row; **Wasshoi! Wasshoi!** is named in the entry but is offered once it has one (#3840).
- **Artificer's Command** (Ulistul, level 11; a free action, once per round) gives one **construct** within 60 feet that **can perceive her** and has a **lower level** than hers the +1 status bonus to attack rolls, damage rolls and saving throws until the start of her next turn. "Perceive" is any sense, as in PF2e: a construct with no line of sight to her, a Deafened one and a Blinded one still perceive her; one that is both Blinded and Deafened, or that the module's stealth detection has as undetected or unnoticed, does not. The 60 feet is the only distance limit (the module has no imprecise-sense range).

### Otari Ilvashti's Infested Shadow (#3743)

An AI **Otari Ilvashti** (Abomination Vaults book 1, level 9) can use **Infested Shadow** (2 actions; divine, teleportation): "Otari fades away, momentarily emerges from the shadow of another creature within 30 feet, and makes a ghostly hand Strike against a single target within reach of this creature (but not against the creature whose shadow he infests). On a successful Strike, the target is also Off-Guard until the start of Otari's next turn. Otari then reappears at his starting point. The creature whose shadow Otari infests is exposed to filth fever."

- The module picks the pair: the **host** is a foe within 30 feet (one not already carrying filth fever first, then the nearest: an AI choice, the text allows any creature) and the **target** is a different foe within 5 feet of the host.
- Otari's token is moved to a free square beside the host and the target, makes one Ghostly Hand Strike at the turn's multiple attack penalty, and is always moved back to the exact square he started on. **Named limit:** the host's own square is occupied, so the Strike is measured from the square beside it, one square off; cover, flanking and range read that square. A square with a wall in the way, barred terrain, lava, a hazardous Region, or a trap or hazard token is never used; with none the ability is not offered.
- A hit or critical hit gives the target Off-Guard until the start of Otari's next turn. The host is exposed to filth fever (DC 25 for Otari) whether or not the Strike hits; an immune or already-affected host is handled as for any exposure. A move or exposure that fails is a GM whisper naming what to do by hand.

### No Quarter! and Reminder of Doom: `expiry: "turn-end"` (#3044)

An AI **Naiad Commander** can use **No Quarter!** (1 action): every ally of equal or lower level within 20 feet (not the commander)
gains the compendium's `Effect: No Quarter!`, +1 status to attack and damage rolls. A **Thresholder Mystic** can use **Reminder of
Doom** (1 action): the mystic and every ally within 60 feet gain `Effect: Reminder of Doom`, +2 status to attack and damage rolls.
Both texts say "until the end of the ... next turn" while their compendium effects expire at the *start* of the next turn (one turn
short), so the two reviewed rows in `data/npc-ally-area-effects.json` carry the new optional field `expiry: "turn-end"` (the only legal
value): the module creates each effect with `system.duration.expiry` set to `turn-end` (the value and unit stay the effect's own,
1 round). An entry without `expiry` creates exactly the effect it always did (Dire Warning's own effect already ends at turn end;
Battle Cry's at turn start).

- **Reading (owner review):** both actions are auditory and linguistic, so the rows carry the table's usual `hears` filter
  (`understand: true`): an ally that cannot hear the user or shares no language with it is not affected (the same as Dire Warning).
  Emotion and mental immunity is read live per ally. The Ship Captain's and Captain Fraez's other **No Quarter!** texts keep the
  regex parser.
- **Never offered (reviewed, in `LEFT_OUT`):** **Song of the Skies** (its effect gives only a fly speed of 60 feet; Unfettered
  Movement and the off-guard-when-airborne benefit are missing) and **Living Shields** (its effect has no rules,
  so the +2 AC is missing, and the Archon's Aegis substitution has no model), as well as **Call to Action** and **Recount Epic**.
- **Not verified live:** that the end-of-turn expiry lasts through the user's next turn needs a live check.

### Regions for AI spell casts (#2115)

A player's placed area spell leaves a Region the module reads (a fire spell is a magical fire source Drench can counteract,
a darkness spell is magical darkness). An AI creature's area cast resolves its targets itself and placed none, so the module
now places one, on the active GM's client, right after the cast: a burst at the opposing creature the cast was aimed at, an
emanation on the caster. It carries the same `flags.pf2e.origin` a player's placed spell gets, so those readers see it
unchanged, with the spell's rank and the caster's spell DC.

Only a lasting area spell with the fire or darkness trait is placed. Not placed: an instant area (Fireball); a **sustained**
spell (Wildfire, Shroud of Flame, Earth's Bile, Flame Vortex), because the module never Sustains one and by the rules it
ends at the end of the caster's turn; Dehydrate and Pyroclastic Truth, whose 1-minute duration is on the creatures, not the
area; a cone, line or square (the cast has no facing or origin for them; the cast is logged as unplaced); spells with
another trait. A failed placement is logged and never stops the spell's damage and saves.

The Region is removed when the spell's duration passes (world time) and, for a spell of a minute or less, when the combat
ends; a Drench counteract removes it like any placed fire. These Regions carry the module flag
`pf2e-dungeon-crawl.spellRegion` (`{ castKey, expiresAtWorldTime, endsWithCombat }`); zones from the prose abilities and
Regions you place by hand are never touched. Delete one by hand like any Region if you want it gone sooner.

### Battle-map scenes for encounters

Generate Encounter has a **Use custom scene for combat** option. The
Environment choice becomes a multi-select (each force's override too). With
the option on, pick **Use Environment** to get a bundled battle map matching
one of the ticked Environments (seeded), or name a specific map. **Start
combat** is Manually (combat is created unstarted, the GM rolls initiative)
or Automatically.

A temporary scene is created from the map, all connected players are moved
to it, the party is placed on one edge and the enemies on the opposite edge.
When the fight ends, loot and XP go to the party on victory only, everyone
returns to the original scene and the temporary scene is deleted. Deleting
the Combat by hand also returns everyone, with no rewards.

To add a map, put the image in `assets/encounter-maps/` and add an entry
(`id`, `label`, `file`, `environments`, optional `axis`) to
`data/encounter-maps.json`. `tools/import-encounter-maps.py` converts source
images to the bundled `.webp` format.

### Terrain regions

AI-controlled creatures read terrain and elevation from scene Regions, so Fly,
Swim, Burrow and Climb differ from a plain Stride. A scene with no terrain
Regions behaves exactly as before; generated dungeons do not place any.

- Add the **Dungeon Crawl Terrain** behavior to a Region and pick a kind:
  `water` (open to swimmers, barred to walkers), `lava` and `chasm` (barred to
  walkers, open to flyers), `rubble` (difficult terrain), `stone` (blocks
  burrowing), `climbable` (a surface climbers can cross, even over a chasm),
  `ceiling` (blocks flying) and `uneven` (difficult ground that needs an
  Acrobatics Balance check, with a Balance DC) and `forest`. `forest` has no
  movement cost or other effect: it only satisfies Forest Step's precondition
  (see below).
- **Lava damage (#3472, #3668, #3669).** At the start of its turn a creature takes
  fire damage from a `lava` Region: immersion (default 20d6) when half or more of
  its squares are in the lava, unless it walks on liquids or is airborne; minor
  heat (default 2d6) when it walks on liquids, is above the lava, touches it with
  part of its space, or is within the **Lava heat reach** setting of it (default
  5 feet, 0 turns the reach off). A creature is airborne when its token elevation
  is above 0; a fly Speed alone does not lift it. Heat counts as area damage
  (an area-damage weakness or resistance applies); immersion does not. How a
  creature entered the lava is not tracked, only where it stands at turn start.
- **Keeping the AI out of solid art (`forbidden`).** A battle map whose walls and
  solid areas exist only in the art has no Foundry walls for the pathfinder to
  see. Draw a normal Region over each such area (Region tool in the scene
  controls, any shape), add the **Dungeon Crawl Terrain** behavior and set its
  kind to `forbidden`. AI-controlled creatures then never enter the Region on
  foot, flying, swimming, burrowing or climbing, and a creature's route goes
  around it (or the AI reports that the target was unreachable because of a
  forbidden zone when no way around exists). The module's own placements also
  skip it: teleport destinations, the end of a push or pull (the creature stops
  at the last square outside), squares where a carried or swallowed creature is
  set down, summoned creatures and a Phantom Steed. A creature already standing
  inside a forbidden Region may walk out of that Region, but cannot enter a
  different one. Players are never restricted or warned: their token drags are
  untouched. The module draws no overlay; Foundry's Regions layer shows the
  zones to the GM, and the Region visibility setting decides what players see.
  The Region is saved with the scene like any other, so it needs no migration.
- **Chasm outline walls in generated dungeons stop fliers too (#4008).** A generated
  chasm is ringed by movement-blocking walls (flag `generatedTerrainWall`; sight,
  light and sound pass). Walkers cannot cross, which is the point, but a flying or
  levitating token is stopped as well, because a Foundry wall blocks every
  movement action except the scripted `displace`. This departs from the rules as
  written, where a chasm is a fall hazard for creatures that are not flying; it
  is a named limit the owner approved for 1.0 (spec decision, 2026-12-26). The AI
  paths around these walls like any wall and never plans a flight over a chasm.
  **GM override:** move a flier across with the scripted move (`displace`), which
  skips walls, or delete the wall. A hand-drawn `chasm` Region (above) is not a
  wall and stays open to flyers. A live experiment (#4008) found no wall-side fix:
  Foundry levels are discrete floors keyed by the token's `level` id, and a token's
  `level` does not change with its elevation, so a level-bound wall cannot tell a
  flier at elevation 30 from a walker.
- Difficult terrain also comes from PF2e's own *Environment Feature* behavior and
  Foundry's *Modify Movement Cost* behavior; the highest applies. Flyers,
  swimmers and burrowers ignore it, and a creature that ignores difficult
  terrain pays nothing extra.
- A Fly move puts the token at 10 ft elevation (or leaves a higher one) before it
  moves, so a Region's elevation range applies along the path; any later Stride,
  Swim, Burrow or Climb lands it at 0. A token at 5 ft or higher does not
  trigger a walk-over trap.
- Reach, range and templates stay 2-D; the AI report notes when a flyer is
  elevated.
- **AI flyers take off to dive (#2917).** A grounded AI creature with a fly Speed (at least 20 ft, since climbing counts as
  difficult terrain) and a reviewed Powerful Dive (the Wyvern, Bloom Wyvern, Bloodwing, Minognos-Ushad) is offered a one-action
  "Take off": the PF2e Fly action, straight up to 10 ft in its own square. It is offered only when a dive can follow the same turn:
  at least 3 actions left and a legal dive (20 ft forward, 10 ft down, an enemy its size or smaller) to at least one enemy. It is
  not offered to a flyer that is already airborne, is held, holds a creature (moving ends the grab) or is immobilized, or whose
  take-off square is within reach of an enemy that could react to it (Fly has the move trait, so it would draw a Reactive Strike).
  The creature stays at 10 ft until a later land move lowers it; the module has no fall rule for a flyer that ends its turn
  airborne. There is no general-purpose Fly action for the AI yet.

#### Hazard reactions fired by an event (#2311)

Nine reviewed hazard reactions (seven below, plus the Poisoned Dart Gallery's Continuous Barrage and the Dance of Death's Prelude, next sections) fire from an event the module sees (the table is `data/hazard-reactions.json`, each entry pinned to the compendium text; a changed text turns its entry off and whispers the GM once). They need no setup, but the GM should know what to do by hand:

- **Steam Jet** (Steaming Fields): any failed skill check by a creature standing on the hazard's token fires it; discard the jet if the check was unrelated.
- **Topple, Apple Turnover**: a party character's failed secret Perception check rolls the better of Reflex and Fortitude (the creature's choice is approximated); a failure leaves Clumsy 1, which you remove when the adventure ends. The 1 AP accrual is not tracked.
- **Topple, Viper Urn**: the trip wire fires the urn's Strike; place the Viper by hand.
- **Topple, Toppling Shelves**: an attack that does not destroy the shelf topples it onto a 10-foot block on the side away from the attacker (the exact lateral placement is the module's reading), basic Reflex, difficult terrain left behind, chaining into a shelf it lands on. A touch or Shove is resolved by hand.
- **Spew Toxins** (Toxic Furnace, module-placed in a room): a living party creature entering the room draws one Boiling Toxin Strike; a creature Avoiding Notice is left to you, and the failed-Stealth trigger is not automated.
- **Toss** (By the Horns): any skill check to disable it triggers a Fortitude save by degree on that creature only.
- Spew Toxins and Toss end with "the hazard rolls initiative": the module posts a GM note, it does not add the hazard to the combat.

A hazard with such a reaction is no longer set off by walking onto it (only the Viper Urn's trip wire is).

#### Poisoned Dart Gallery: Continuous Barrage and Flesset Poison (#3446)

The Poisoned Dart Gallery's routine (one dart at every creature in the gallery, the module room the hazard stands in) runs on the hazard's turn, and its **Continuous Barrage** free action ("a creature within the active gallery finishes an action") is automated like this, once the gallery has joined the combat:

- **AI creatures** in the gallery draw one Poisoned Dart Strike (+21, 3d4 piercing, no multiple attack penalty) after each action they take (a Stride, hit or miss with a Strike, a cast; an action the module did not charge, or End Turn, does not count). It is a free action, so it costs the hazard no reaction. A disabled or destroyed gallery fires nothing, and neither do the hazard's own darts (no loop).
- **Player characters** are never shot automatically, because the module cannot see where a player's action ends. Each action-use message (an attack, a spell cast, a skill check or an action card; never a damage or save roll) in the gallery whispers you a **Continuous Barrage** button: click it once per action the character finished to fire the dart.
- If a joined gallery cannot fire (its token is off the scene, it is disabled or destroyed, it was renamed, or no dungeon room is under it) the active GM gets one whisper per cause per session naming the hazard and the fix. Only the active GM's client reports: with no GM online nothing in the module runs, so there is nothing to explain.
- A dart that hits starts **Flesset Poison** (Fortitude DC 22, up to 6 rounds, Clumsy 1 to 3 with 1d6 to 3d6 poison) through the module's affliction tracker.
- **Dart Volley** (the reaction when a creature enters or ends its turn in the hallway) stays with you.

#### Dance of Death: forced dancing (#3450)

The Dance of Death (a complex haunt) is automated in two halves, both pinned to the compendium text (a changed text turns its row off):

- **The Prelude.** A creature that settles within 30 feet of the orchestra makes the Prelude's Will save once (a character or an NPC; the DC is read from the item text). A critical success leaves it unaffected; any other result makes it Off-Guard (an effect the module adds), holds its reaction, and sets how many of its actions it must spend dancing each round: 1 on a success, 2 on a failure, 3 on a critical failure. Then the haunt joins the combat. A **Deafened** creature (a troop with a Deafened segment too) cannot hear it and is unaffected. A creature that can hear it from farther away is not compelled until it comes within 30 feet.
- **The routine.** On its turn the haunt has every creature in its room that can hear it make the routine's Will save: a critical success lowers its dancing count by 1, a success changes nothing, a failure raises it by 1 and a critical failure by 2 (never below 0). If the count is then more than the actions the creature can use on its turn (3, fewer when slowed or stunned), it takes the routine's 10d6, doubled on a critical failure of that save.
- **AI creatures dance automatically.** At the start of its turn an AI creature spends its counted actions first, each a Stride of up to half its Speed toward the nearest opponent (the text lets the creature choose; this is the module's reading), then plays the rest of its turn with the actions left. A creature that cannot move (no land Speed) still spends the action.
- **Player characters get a card.** The GM receives a whisper "Dancing: N actions this round" at the start of the character's turn and applies the Strides by hand; the character's reaction stays held, and the 10d6 still applies automatically.
- The dancing ends when the haunt is disabled or at the end of the combat. The disable checks (Frighten the Orchestra, Disrupt Compulsion, Banish Spirits) stay with you.

#### Aethusa's Prison: self-repair, eruption and reset (#3452)

Aethusa's Prison (Revenge of the Runelords, not in the module's hazards pack, so the module never places it: put it on the scene yourself, #3061) runs its routine and its two reactions, all pinned to the compendium text (a changed text turns that part off and you get a GM card instead):

- **Its turn.** **Self-Repair** heals 30 Hit Points (never above the maximum; hardness does not reduce a heal). If the prison is at maximum Hit Points afterwards it deactivates and resets: it leaves the combat when its turn ends, its immunities are cleared, and its second action is skipped. Below maximum it then uses **Chromatic Eruption**: a 20-foot emanation (counted from the edge of its token, 5/10/5 on diagonals) of 10d6 area damage, basic Reflex DC 37, of a type the module rolls on 1d4 (1 acid, 2 cold, 3 electricity, 4 fire) and shows in chat. Line of effect is not checked; if a wall should shield someone, apply that by hand.
- **Lockdown Protocol** (reaction: it takes any damage). Once the damage has landed it uses Chromatic Eruption, gains immunity to the triggering damage type until it resets (it turns on the prison's own Energy Immunity option for that type, the way a player would on its sheet; the reset turns it off). If the option cannot be turned on, the GM gets a warning card saying so, with the eruption already run, and no immunity is announced; turn the option on by hand, and rolls initiative (it joins the combat if it was not in it). The prison is already immune to all damage except acid, cold, electricity and fire, so only those four types count as damage it takes; damage that its hardness absorbs entirely triggers nothing.
- **Energy Immunity** (reaction: it takes acid, cold, electricity or fire damage). The immunity alone (the same option; a warning card instead if it cannot be turned on). The prison has one reaction a round, and the module spends it on Lockdown Protocol; Energy Immunity runs when there is no module combat on the scene to run the eruption in (you get a note to run the eruption and initiative by hand).
- Left to you: two energy types in one hit (a note asks which one it becomes immune to), the disable checks and their feedback damage (the arcana and thievery checks, and removing an immunity), damage the module cannot see (a player who applies damage from a client that is not the GM's), and untyped damage that bypasses the prison's immunities.

#### Malevolent Mannequins: three mannequins, one hazard (#3451)

The Malevolent Mannequins (a complex haunt: one actor for three clockwork mannequins) runs its routine on the hazard's turn, pinned to the compendium text (a changed text turns the row off and you get a GM card):

- **You place the three tokens.** Put exactly three tokens of the Malevolent Mannequins actor in the same dungeon room (the module's room, as for the other room-based hazards) and leave them **unlinked** (each token keeps its own Hit Points). The first one that joins the combat is the one on the tracker; the other two act with it. The module does not place them for you. Only one of the three should join the combat (set off one token): if a second mannequin joins as a combatant of its own, the others no longer count as its parts and both turns fall back to a GM card.
- **Whole or nothing.** With fewer or more than three tokens in the room (or no module room under them, or a mannequin whose Hit Points cannot be read), the hazard stays a GM card and nothing is applied. A mannequin you delete leaves two tokens, so the hazard turns into a GM card: leave a destroyed mannequin on the map at 0 Hit Points instead.
- **Its turn.** The haunt has 9 actions, 3 per mannequin. Each mannequin that is still acting Strides up to 50 feet toward the nearest creature (the text names no direction: this is the module's reading), then makes two clockwork fist Strikes at the nearest creature next to it (one target per Strike). Each mannequin has its own multiple attack penalty: its second Strike is at -5 and the next mannequin starts at 0. A mannequin with nobody in reach still moves; one that cannot move still Strikes. The turn card says how many mannequins are acting and how many actions that is.
- **A disabled or destroyed mannequin costs 3 actions.** A mannequin at 0 Hit Points is destroyed. To mark one disabled (a successful Thievery or Religion disable), click the **Mark disabled** button in its token HUD (it rolls nothing and whispers how many parts still act); click it again to let it act again. Fallback by macro: `token.setFlag("pf2e-dungeon-crawl", "hazardPartDisabled", true)`, and `token.unsetFlag("pf2e-dungeon-crawl", "hazardPartDisabled")` to undo it.
- **Left to you:** the **Awaken** reaction (a creature within 30 feet of a mannequin: all of them Stride toward it, then the haunt rolls initiative) and the two disable checks. The Telekinetic Swarm Trap is below.

#### Door traps fire from their real trigger (#4140)

A trap the generator places on a door is linked to that door and fires from the trigger its text names, not from a party member stepping on its square:

- **Electric Latch Rune and Hallucination Powder Trap:** when the door is opened.
- **Pharaoh's Ward:** when the door is opened from the side away from the trap's room (an opener standing on the wall line counts as outside).
- **Poisoned Lock:** when a party member within 5 feet of its locked door makes a Pick a Lock check.
- **Hammer Of Forbiddance:** still when a party member walks onto its square.

The creature that opened the door is the acting player's own token nearest the door within two squares. A GM open with no party token near fires nothing; a non-party creature opening it fires nothing and whispers the GM to resolve it by hand. Each trap fires once. Limits: breaking the powder tube and grasping the latch "with a tool" are not told apart; Pharaoh's Ward does not reset when the door shuts; Poisoned Lock fires when the Pick a Lock card appears, not before the roll; a trap placed before this change has no door link and keeps firing on its square.

#### Telekinetic Swarm Trap: three clouds, one hazard (#3581)

The Telekinetic Swarm Trap runs on the same three-token pattern as the Malevolent Mannequins (place exactly three **unlinked** tokens of the actor in one dungeon room; anything else, a changed compendium text or an unreadable Hit Points value keeps it a GM card):

- **Targets.** When the trap joins the combat, the creatures in its room become its targets (even if they leave or others enter), a different one for each cloud when there are enough. A target that is defeated or a mile or more away is replaced from the same set; with none left the trap deactivates and resets.
- **Its turn.** Each cloud moves up to 200 feet toward its own creature, Strikes it if it is then within 5 feet (no other creature), then adds objects: +1d12 each round up to 4d12+10 (the damage is the compendium's own *Objects* roll option, set on that cloud before its Strike). A cloud already at 4d12+10 does nothing with its third action.
- **Destroyed and disabled.** A destroyed cloud (0 Hit Points) is rebuilt at its starting place with the starting damage, then moves and Strikes with no growth that turn. A decoration is lost only when you mark its token disabled with the token HUD button (the `hazardPartDisabled` flag; it then costs the trap 3 actions). If the module cannot set a cloud's damage it does nothing that turn and posts a GM card saying why.
- **Left to you:** the Agitate reaction and the disable checks.

#### Hazard GM flags (#3678)

Some hazards need a flag you set yourself. When one is missing, the hazard's GM card names it, shows its current state (for example "2 of 4 valid") and one line you can paste into the console (F12). The line uses the hazard token's own actor, so it works for an unlinked hazard: replace the example value, keeping the shape. The Lava Flume Tube and Drowning Pit cards also show `disabledParts` with its current number.

<!-- hazard-gm-flags -->
| Flag | Set on | Shape | Effect |
| --- | --- | --- | --- |
| `channels` | the hazard token's own actor (`token.actor.setFlag`) | four points { x, y } in scene pixels; a point may carry disabled: true | where the four lava channels are; without four valid points the hazard's turn stays a GM card, with them each action spews one channel (Lava Flume Tube) |
| `disabledParts` | the hazard token's own actor (`token.actor.setFlag`) | a number, 0 or more | how many spouts or channels are blocked; each costs the hazard one action (Lava Flume Tube, Drowning Pit) |
| `floodKind` | the hazard token's own actor (`token.actor.setFlag`) | one of acidicRunoff, batteringWaves, repulsiveRefuse, sharpDebris, stickyGoo | names the flood on the card; Repulsive Refuse adds the filth fever button (Perilous Flash Flood) |
| `hazardPartDisabled` | the hazard part's token (`token.setFlag`) | true or false | marks one part (one token) disabled: it loses its actions (Malevolent Mannequins, Telekinetic Swarm Trap) |
<!-- /hazard-gm-flags -->

For the Lava Flume Tube's `channels` (#3757) the card also carries a **Set the channels from the selected tokens or drawings** button (GM only): select exactly four tokens or four rectangle or ellipse drawings, one at each lava channel, and click. The four centres are written in reading order (top to bottom, then left to right); on a hazard that already has four valid channels it asks first ("Replace the channels (4 valid now)") and resets any disabled markers. A different count, or tokens and drawings together, writes nothing and whispers why.
A GM who opens the sheet of a hazard that has a reviewed routine (#3759) also sees a collapsed, read-only **Dungeon Crawl GM flags** block after its Routine section: the flags that apply to that hazard, each with its shape, current state and the console line to set (or clear) it. Players never see it.

To clear one of these actor flags on an **unlinked** hazard token, do not use `actor.unsetFlag` (it does nothing there, #3517): write the empty form with `setFlag`: `channels` to `[]`, `disabledParts` to `0`, `trapDisabled` to `false`. `hazardPartDisabled` is a token flag, and `token.unsetFlag` works.

#### GM inputs for the timed self-state and teleport abilities

- **Ride the Moonbeams** (Moon Hag): teleports 30 ft. Set the Scene flag
  `moonlight` to `true` (module scope `pf2e-dungeon-crawl`, for example
  `canvas.scene.setFlag("pf2e-dungeon-crawl", "moonlight", true)`) to make it
  60 ft; unset means 30 ft.
- **Forest Step** (Zomok): needs forest at both the start and the destination.
  The `forest` kind comes from a Dungeon Crawl Terrain Region behavior (it is in
  the Region dropdown through `TERRAIN_KINDS`). A scene with no Terrain Regions,
  or one whose terrain cannot be read, never offers it.
- **Shadow Step** (Avathrael Realmshaper): needs dim light or darkness at both
  ends. It is not offered when the scene's light cannot be read.

#### GM inputs for the self-effect vocabulary abilities (#1747)

AI creatures use Harden Chitin, Crimson Shroud, Beseech the Spirits, Pray to the
Rotting God, Recalibrate, Defensive Slam, Hunter's Precision, Imbue
Righteousness, Monologue and Hobgoblin Phalanx. They need no setup; what you may
touch:

- **Recalibrate** (Clockwork Amalgam): each use heals 125 and permanently
  deactivates one melee Strike, the one with the lowest average damage (ties by
  name), never the last one. The module marks that attack item with the flag
  `deactivated` (module scope `pf2e-dungeon-crawl`); it is not rolled again.
  To bring an arm back, clear the flag, for example
  `item.unsetFlag("pf2e-dungeon-crawl", "deactivated")` on that attack.
- **Crimson Shroud** (Saviya, Talaro): a creature that dies while the shroud is
  up has its token flagged `vanished` (`token.getFlag("pf2e-dungeon-crawl", "vanished")`)
  and you get a whispered note. Nothing removes the body yet (#1938): delete the
  token or its corpse yourself.
- **Beseech the Spirits**, **Pray to the Rotting God** and **Crimson Shroud** are
  limited by the item's own frequency (once or several times per day); reset the
  item's uses as you would for a player. Pray to the Rotting God also applies
  its Slowed 1 drawback for 10 minutes.
- **Harden Chitin** ends when the creature next takes a move action (a Stride or
  an ability with the move trait). **Hunter's Precision** is a stance that ends
  with the encounter or when the creature takes another stance. **Monologue**
  ends when the creature cannot act, or when its turn passes without taking it
  again.

#### Light of Avarice (#2353)

The Nalfeshnee's Light of Avarice (2 actions, once per hour) is automatic. "Beams of unholy
light shoot from the nalfeshnee toward four items within 60 feet. If someone is holding or
wearing a targeted item, they can keep it from being affected with a successful Reflex DC 34
save. For 1 minute, the affected items glow in nauseating colors. Any non-demon is Sickened 2
and Slowed 1 as long as it holds, wears, or touches a glowing item. Recovering from the
sickness requires a successful Will DC 29 save instead of a Fortitude save. Ending the
sickness this way ends the slowed condition and makes the creature temporarily immune to Light
of Avarice for 24 hours. If the creature removes or drops the item, both conditions end
immediately but the creature doesn't become immune."

How the module reads it (the rules rulings are the dispatcher's; the AI's preferences are this
module's):

- **Four items** is up to four: fewer are affected when fewer are in range, and the ability is
  not offered with none in range. The hourly use is the item's own frequency (once per hour,
  refilled by the module's hourly refill).
- **The AI's choice**: items held or worn by an opposing non-demon first, then unattended
  items on loot tokens (the ones Claim Wealth can take), ties by item level (higher first)
  then name. It never picks an item that already glows, an ally's item, a demon's or an
  immune creature's item, or an item inside a container.
- **The save**: each targeted item has its own holder's Reflex DC 34 (the text lets the
  holder keep "it" from being affected). A critical success or success leaves the item
  unaffected; a failure or critical failure makes it glow. A demon holder rolls nothing and is
  never sickened, but its item still glows. An unattended item takes no save.
- **The glow** is the item flag `lightOfAvarice` (what Claim Wealth reads), for 60 seconds of
  world time, 10 rounds of the combat that cast it (a round is 6 seconds) or the combat
  ending, whichever comes first. When it ends, the conditions end with no immunity.
- **The conditions**: a non-demon that holds or wears a glowing item (held with a free hand, or
  worn; not stowed or dropped) carries one module effect per item granting Sickened 2 and
  Slowed 1. "Touches" is only read as an item just moved onto the creature's actor (for
  example picked up from a loot token): that counts until the item's equipped state changes.
  Any other contact (a hand on a stowed item, stepping on a dropped one) is not detected: a GM
  note. Removing, dropping, stowing, deleting or unequipping the item ends both conditions at
  once, with no immunity.
- **Retching**: an AI creature may spend 1 action to Retch: a Will DC 29 save in place of
  Fortitude, under the Sickened rule (a success reduces Sickened by 1, a critical success by
  2; a failure changes nothing and still costs the action). "Ending the sickness" is read as
  Sickened reaching 0 this way: then the Slowed ends and a 24-hour immunity effect
  (`lightOfAvariceImmune`) starts, and a later cast does not sicken it. A creature with two
  glowing items has one sickness: one retch lowers every one of its effects together.
  **Players retch by hand**: spend a single action, roll Will DC 29 and, if it succeeds, lower the
  Sickened value on the "Effect: Light of Avarice" effect by 1 (2 on a critical success); the
  card says so. At Sickened 0 delete those effects and add the 24-hour immunity by hand.
- The Sickened value of an effect is rewritten by creating a new effect and deleting the old
  one (a rewritten `badge-value` alteration is not a verified way to change the prepared
  condition).

#### GM inputs for Claim Wealth (#1979)

The Nalfeshnee's Claim Wealth steals every item "glowing with its Light of Avarice". The
module makes items glow itself now (Light of Avarice, #2353, see below); a GM can still mark
one by hand: set the item flag `lightOfAvarice` (module scope `pf2e-dungeon-crawl`) on an item
that lies in a loot actor (a corpse or loot token) on the scene, for example

```js
await item.setFlag("pf2e-dungeon-crawl", "lightOfAvarice", {
  sourceTokenId: "<the nalfeshnee's token id>",
  expiresAtWorldTime: game.time.worldTime + 60, // Light of Avarice lasts 1 minute
});
```

An expired flag, or one naming another token, is ignored. The AI offers Claim Wealth only
while such an item is within the Nalfeshnee's reach (the greatest `reach-N` of its Strikes,
15 feet); an item a creature holds or wears is never taken. The stolen items sit in the
actor's `stolenItems` flag. When it is defeated, or the module teleports it (an NPC
teleport, Dimensional Ambush, a return from removal), they appear unchanged as a loot token
"<name>'s vomit" on its square. A teleport the module does not perform is not detected: drop
the items yourself.

"If the demon ... consumes an extradimensional space (such as a bag of holding), they vomit up
all the items" (#2355). The module reads this as: Claim Wealth swallows what it claims, so
claiming an item with the `extradimensional` trait (a bag of holding, a Spacious Pouch, ...),
or one inside a claimed container, makes the demon vomit everything it holds, the new item
included, as one "<name>'s vomit" token on its square. One claim, one vomit: with several
such items the GM whisper names the first as the trigger. An item without the trait (even a
container whose text mentions extradimensional space) is simply stored, and the AI's choice
of items is unchanged: it does not avoid them. If the vomit fails, the items stay in the
record and a GM note says to use Regurgitate all. Limitation: any other way of consuming an
extradimensional space (for example the demon using or entering a bag it already holds) is
NOT modelled.

The demon can also "Interact to regurgitate any number of these items into their hand or
onto the ground" (#2354). Select the Nalfeshnee's token: while its actor holds stolen items,
the GM sees a hand-holding button on the token HUD (players never do). It lists the stored
items; tick the items and pick "Into hand" or "Onto the ground" for each, or tick "Regurgitate
all". Onto the ground makes the "<name>'s vomit" loot token on its square with the stored data
unchanged; into hand puts the item (a container with its contents) on the demon's sheet,
held when a hand is free (a two-handed item needs both). Limits:

- An item that cannot be held (armor, worn gear, treasure), or has no free hand, is added
  carried or goes to the ground, and the chat card says which.
- In a module combat on the demon's own turn it costs 1 action and is refused with nothing
  released when none is left. Out of combat, or on another creature's turn, it is free (the
  module's reading of "Interact", the demon's own action).
- Unchosen items stay in `stolenItems`. The AI never regurgitates; death and teleport still
  vomit everything.
  A death or teleport that lands while a regurgitate is still being created waits for it, then
  vomits whatever the record holds at that moment (items already regurgitated are not vomited
  twice; one whose creation failed is still in the record and is vomited).

### Arcane Consumption on an unattended magic item (#2334)

The Hexmoth (+16) and Hexworm (+11) have Arcane Consumption: "attempts to consume the magic of an
adjacent magical effect or unattended magic item. It attempts a counteract check against the target
... On a success, the magical effect ends. A magic item instead becomes a mundane item for 1 round.
The hexmoth gains 2d8 healing Hit Points." The effect half is #1956; the item half works like this:

- **Offered** only to a creature that has taken damage, when no recorded effect is in range (the
  effect half is preferred) and a magical item lies on a loot token within one square (a corpse's
  loot, a room prop, a dropped weapon). One option: the highest-level magical item (ties by name).
- **Check.** RAW gives no DC for counteracting an unattended item (GM-adjudicated), so the module
  uses the closest modelable reading: the standard DC for the item's level, and a counteract rank
  of half the item's level rounded up.
- **Success.** The item loses its `magical` trait (only that; runes and the effects an item
  grants are untouched). The flag `flags.pf2e-dungeon-crawl.mundaneItem` on the item records
  `originalTraits` and `restoreAtWorldTime` (6 seconds after the check, the module's one round of
  world time, as for Catchy Slogan). The trait is written back exactly once, on the first of: that
  world time, the combat's round changing, or the combat ending. If you put the trait back by hand
  first, only the leftover flag is cleared. An item a character picked up in the meantime is
  restored too. An item that is already mundane this way is not offered again.
- **Healing.** The 2d8 is its own sentence in the text with no "on a success", so the creature
  gains it on every outcome (a critical failure included), capped at its maximum Hit Points, for
  the item half and the effect half alike. The effect ends, or the item turns mundane, only on a
  success.
- Nothing reads an item's `magical` trait in combat or loot today, so "mundane" changes the data
  only; the chat card names the item and the round it is mundane until.

### The generator interface

Room sequencing and encounter rosters are produced by whatever generator
is currently registered, not hardcoded. A `DefaultGenerator` (this
module's own `dungeon-deck.mjs`/`encounter-roster.mjs` logic) self-registers
automatically at startup, so the module works standalone with no extra
setup. Another module (such as a card effect in a dependent module) can
supply its own room/encounter logic instead:

```js
game.modules.get('pf2e-dungeon-crawl').api.registerGenerator({
  buildRoomSequence({ seed, roomCount, setpieceIds, narrativeSetpieceIds }) { /* ... */ },
  findOutcomeTemplate(outcomeSlotId) { /* ... */ },
  resolveRoomOutcome(outcomeSlotTemplate, succeeded) { /* ... */ },
  applySequenceMutation(rooms, currentIndex, mutation, ctx) { /* ... */ },
  generateEncounterRoster({ resolved, api, partyLevel, traits, excludeTraits, levelOffsetBias, requireTrait, partySize }) { /* ... */ },
});
```

See `docs/superpowers/specs/2026-09-20-agent-bridge-combat-ai-design.md`
in this repo for the GM-less combat-AI design, and the deck repo's split
design doc (linked above) for the generator interface's full rationale.

### AI kineticists: Elemental Blast (#2494)

An AI-controlled kineticist with the kinetic aura up is offered Elemental Blast (1 or 2 actions) against an enemy it can see:
one candidate per element, damage type and melee/ranged, melee only against an adjacent enemy, ranged only within the blast's
range. The module drives the PF2e system's own blast (so the chat cards and the 2-action Constitution bonus are the system's),
sets the GM user's target to the chosen enemy for the roll and puts the previous targets back afterwards, and applies the damage
through the module's damage seam. As written ("make a melee or ranged impulse attack against the AC of one creature"): a hit
deals full damage, a critical hit double, a miss nothing. A damage type the enemy is weak to is preferred, one it resists or is
immune to is not; at most 8 blasts are offered per turn. Not offered with the aura down (Channel Elements raises it), for an NPC
sheet, or when the system's blast has no ready configuration.

After the blast's attack roll the target's AC-bonus reactions (Wing Deflection, Ghost Dodge, Swat Projectile) and an ally's
(Deflecting Shot) run as they do for a Strike (#2919): a hit one of them turns into a miss deals no damage and the card reads
"a miss (turned by <reaction>)". Swat Projectile answers only a physical ranged attack, so it is offered against a ranged
bludgeoning, piercing or slashing blast and never against an energy blast (fire, electricity and the like) or a melee blast. A
reaction is spent once even when it is chosen before the roll. Not run for a blast: Strike riders (a blast has no Strike), attack-triggered
counter-Strikes (Tail Lash and similar), ally assists, Shield Block, cover and the concealed flat check.

### AI attackers and targets hidden in darkness (#4075)

With the light-visibility setting on, a creature in total darkness is **Hidden** to an AI attacker with no darkvision or other precise
non-visual sense; low-light vision does not see in darkness (it only ignores dim-light concealment). Before this change such an attacker
was offered nothing at all against it. Now it is offered a **Strike** and a single **Elemental Blast** against the
hidden creature, and each rolls the Hidden flat check first (DC 11; on a failure the attack has no effect and the action is spent), as the
Hidden condition says ("must succeed at a flat check (DC 11) when targeting you with an attack, spell, or other effect"). The candidate
reads "[hidden: DC 11 flat check first]". **Named limits:** a creature the stealth detection says is hidden, undetected or unnoticed is
still never offered (no flat check is rolled for it, and an undetected target would need a guessed square); movement, maneuvers, feats,
NPC abilities, spell attacks (they now roll the flat check, #4081, but are not yet offered against a hidden creature), save and debuff spells, the Two-Element Infusion and its pair blasts, and every reaction, flanking or off-guard check keep
reading only creatures the attacker observes (they roll no flat check), so an AI with no darkvision does not Stride toward or Demoralize a
creature it cannot see. Area effects ignore the flat check by the rules and are unchanged.

### Spell attacks against concealed and hidden targets (#4081)

An AI-controlled caster's spell attack (a ray or other attack-roll spell) now rolls the same flat check a Strike and a single Elemental
Blast roll: DC 5 against a Concealed target, DC 11 against a Hidden one. The check comes after the cast and before the attack roll; a
failed check spends the action and the slot (the spell was cast), rolls no attack and does nothing to the target, and the card reads
"<caster>'s spell attack against <target> fails the DC <n> flat check". A clear target rolls nothing, and area spells are never subject
to it. **Named limits:** Cascading Ray's follow-up ray and the two spellshape attack casts (Split Shot, Split Hex) roll their own spell
attacks and still roll no flat check; players casting through the pf2e sheet are unaffected by the module.

### AI kineticists: Two-Element Infusion (#2169)

An AI-controlled kineticist (a `character` sheet) with Two-Element Infusion, the kinetic aura up and at least two kinetic elements
with a ready blast each is offered the infusion as a free action. Using it spends no action; the next action it takes must be an
Elemental Blast, so while the infusion is pending only the combined blasts are offered (any other action, or ending the turn, wastes
it, as the feat's text says "if the next action you use is an Elemental Blast"). The combined blast follows the feat as written: it
is a blast of two chosen elements with the highest range and damage die of the two (and the traits of both). The module makes one
attack and one damage roll with the PF2e system's own blast, then splits that total in half between the two elements' damage types,
one part each. With an odd total the chosen element's part is the higher; that choice is made when the blast is picked, and the
module prefers the element whose damage type the target is weak to. The amounts are fixed before halving, doubling, resistances and
weaknesses: a critical hit doubles each part after the split, and the target's resistances and weaknesses apply to each part by its
own type (a target resistant to fire only takes the fire part reduced). A one-point blast is a single one-point part. Not offered
with one element, with the aura down, for an NPC sheet, or if the feat's text differs from the reviewed pf2e 8.7.2 wording. At most
8 combined blasts are offered per turn. The chat shows the system's own base damage card and then the module's combined roll
with both typed parts. Not modelled: the elements' added effects (such as critical blast junction effects) are not applied (the
single blast applies none either), and a reaction the kineticist takes on its own turn between the infusion and the blast does not
waste the infusion.

### AI casters: Split Shot and Split Hex (#2162)

An AI sorcerer with Split Shot or an AI witch with Split Hex sets the spellshape as its action, and its next spell is offered as a
pair: the first target plus a second target the module picks (the first other enemy the same spell can reach and see, nearest
first; the rules let the caster choose). A spell with no second target to pair with is not offered while the shape is pending.

- **Split Shot** (sorcerer 4): only an attack-roll spell with no duration and a single target. One attack roll is made and compared
  with the AC of both targets (one multiple attack penalty). The first target resolves as a normal spell attack. The second target,
  on a hit, takes the spell's damage rolled once for it, scaled by its own degree of success (doubled on a critical hit unless
  immune), then halved, and nothing else: no condition, rider or critical card.
- **Split Hex** (witch 18): only a harmful single-target hex that is a cantrip or has a spell slot at maximum spell rank minus 2
  (never below rank 1). The hex is cast at that rank, and its save or attack is then resolved once for each of the two targets.

If the second target is no longer a legal target when the spell resolves (defeated, out of range, out of sight), the spell is cast
at its normal rank at the first target alone and a whisper to the GM says so; the shape is spent either way. Each feat is enabled
only while its text is the reviewed pf2e 8.7.2 text (a reworded feat is not offered).

### AI casters: Chaotic Spell (#2163)

An AI bard, oracle, sorcerer, witch or wizard with Chaotic Spell (level 8) sets the spellshape as its action, and its next spell is
offered only if it deals acid, cold, electricity, fire or sonic damage (read from the spell). When the spell is cast the module
rolls a d6 (posted in chat, once per cast, shared by every target of an area spell) and the damage of each of those types becomes the
type on the table; force, bludgeoning, persistent and precision parts of the spell are left alone. The dice are not re-rolled, and
immunity, resistance and weakness apply to the new type. The spell's own chat card is posted before the change, so it still names the
original type; the damage actually applied (and the damage card) uses the new one.

| d6 | Type | Added effect on each creature the spell damages |
|---|---|---|
| 1 | Acid | Sickened 1 |
| 2 | Cold | -10 ft Speed until the end of the caster's next turn (the system's own effect) |
| 3 | Electricity | Off-Guard until the end of the caster's next turn |
| 4 | Fire | Persistent fire damage equal to the spell's rank (a flat number, DC 15 flat check) |
| 5 | Force | None |
| 6 | Sonic | Deafened for 2 rounds |

A creature the spell did not damage (it missed, saved with a critical success, or resisted all of it) gets no effect, and the GM
gets one whispered line per creature that did. "Your next turn" is read as the caster's next turn. The feat is enabled only while
its text is the reviewed pf2e 8.7.2 text (a reworded feat is not offered).

### Measuring AI turn setup

`getPendingAgentTurn` builds the AI actor's vocabularies at the start of
every AI turn. To see where that time goes (GM only, read-only, applies
nothing): reload the world, start a combat, advance to the first NPC
(AI-controlled) turn and run

```js
await game.modules.get('pf2e-dungeon-crawl').api.measureAgentSetup();
// options: { runs: 3 (1..10), resetCaches: false (accepted, ignored: the
// module owns no lookup caches) }
```

It prints one `console.table` per run, slowest builder first (run 1 is
labelled `first`, the cold number right after a reload; the rest `warm`)
and returns the same data. Real AI turns also store the top five builders
as `meta.setup` on the turn's first record and log one console line when
setup exceeds 2 s.

### Why an NPC ability is or is not offered (#2970)

When an NPC ability (Stunning Screech, Blinding Mane, Powerful Dive, ...) is missing from the AI's vocabulary, ask the module
which gate rejects it. Read-only: nothing is written, rolled, posted or created (no template is placed). With the combat
running, run

```js
await game.modules.get('pf2e-dungeon-crawl').api.explainNpcAbilityGates({ actorName: 'Vrock' });
// options: { combatId?, combatantId?, actorName? } (default: the active combat's current turn)
```

It returns plain JSON: the combatant, its actions left, the viewed scene, every opponent (targetable or not, distance in
squares, line of sight) and, per action item, `{ ability, vocabulary, offered, reasons }`. `reasons` is empty when the ability
is offered; otherwise each entry is `gate: detail`, the first failing gate first and every other failing gate after it
(`feat-kind`, `table-miss`, `skip-if`, `requires`, `frequency`, `recharge`, `cost`, `immune`, `range`, `sight`, `elevation`,
`scene`, `count`, `allies`, `cap`, `dive-path` for Powerful Dive, and, for a move that rolls a save along its path (Wailing Dive and kin, #3676), `plan` for a posture and target the planner cannot route and `path-hit` for a route that catches no enemy, naming the nearest enemy and how many squares beyond the move's reach it is: at most 6 such pair lines, then `(+N more)`, then one summary line when no pair has a route that catches an enemy). `offered` is what the real builders return for the same
board; a cone's template is not evaluated (`offered: null` when nothing is held). A reason starting `unexplained:` means the
printout itself is out of date.

Manipulate Flames (the Red Dragon's fire counteract, #2346) gets a `vocabulary: "npcSelf"` row that also lists every fire source on the
combat's scene (`fires`: registry fields, distance against the 100 ft radius, resolvable or the failing field, recorded controller,
and whether it would be ended, taken under control, or neither, with the reason), whether the table row matched the item's text
(`prose`), and `candidateStage`: an offered entry becomes a candidate only when the AI's candidate stage picks it, and the turn
card's `Vocabulary: npcSelf N` counts offered entries, not picks.

## Development

```bash
npm install
npm test                       # Vitest — dungeon-crawl logic + generator interface
npm run validate:dungeon       # ajv schema validation for dungeon setpieces
npm run validate:creature-art  # ajv schema validation for creature art
```

### Regenerating token art

Creature token art lives under `modules/art/assets/creature-art/` (the art
module, #1992), generated via a ComfyUI server:

```bash
npm run tokens          # generate missing entries
npm run tokens:check    # verify existing entries
```

Art files live in per-source folders: `modules/art/assets/creature-art/<source>/<slug>.webp`
(`<source>` = the entry's compendium `pack` without `pf2e.`; a file used by more
than one pack goes in `shared/`), and `data/creature-art.json` ids are prefixed
`<source>__` (`shared__<pack source>__` for files in `shared/`). New or flat art added by other tooling is normalized into that
layout with `npm run art:normalize` (idempotent; safe to re-run), and
`npm run validate:creature-art` plus `tests/creature-art-layout.test.mjs` fail
until it has been run. Note: tokens already placed in an existing world keep the
old flat path and show broken images until recreated; new spawns use the new path.

### Regenerating party character art

`tools/generate-party-art.mjs` regenerates the Cleric/Thief portrait+token art
with the same ComfyUI pipeline (ComfyUI only, no paid fallback; needs
`.venv` with Pillow and numpy). Candidates, the manifest, the contact sheet and
the files copied into the Foundry data dir live outside the repo (suggested
staging dir `~/src/art-tools/out/party-art/<date>/`) and are **never
committed**.

```bash
node tools/generate-party-art.mjs --subjects subjects.json --out <dir> [--count 4] [--reroll N] [--only id] [--force]
node tools/generate-party-art.mjs --apply --manifest <dir>/manifest.json --pick cleric=2,thief=3 [--dry-run]
node tools/generate-party-art.mjs --revert <dir>/applied.json [--delete-new]
```

Apply copies the pick to a new versioned file (`party-portraits/<id>-vN.webp`),
updates the Actor, prototype token and placed tokens through the `foundry-rest`
skill, and writes `applied.json` for `--revert`. Old files are never deleted.

### Sound index (#2474)

`npm run sound-index` writes a markdown index of every audio file in the installed sound modules (the Game Audio Bundles, PSFX, and any module added with `-- --module <id>`) to `local/sound-index/sound-index.md`, with owner-editable tags. Set `FOUNDRY_DATA_DIR` to the Foundry data folder (default `/srv/foundry/data/Data`).

- Tags live in `local/sound-index/sound-tags.json` (the source of truth) and in the markdown bullets (`- <file> — tags: a, b`); either may be edited, and the next run reads both back, so a regenerate never loses a tag. A bullet that does not parse is reported with its line number and kept under "Unparsed lines"; a tagged file no longer on disk is kept under "Missing".
- Tag a file with a sound slot key (for example one from the sound preview window) to make it a candidate for that slot. Free tags (`hit`, `miss`, `impact`, `ambient`) only group files. A tag close to a slot key warns "did you mean ...".
- Files are listed by a readable name built from the file name (`fake_door_creak_012.ogg` reads `Fake Door Creak #12`; hover for the full path). Two files that read the same in different folders show their folder beside the name. The search box matches the readable name, the file name and the path.
- Each file also shows what is already configured, as marks after its tags: `· override:` (your saved pool), `· default:`, `· shortlist:` (a folder the module offers for the slot) and `· pattern:` (a bundle file whose name fits the slot's pattern), with `(replaced)` when your override replaces that slot's pool. The marks come from the module's own tables on every run, are never read back and never written to `sound-tags.json`; the header of the index explains them (#2774).
- In the sound preview window, "Import tags" loads `sound-tags.json` into the world setting `soundTags` (GM only); "Export overrides" downloads `sound-overrides.json`, which, placed in `local/sound-index/`, makes the next run mark each file a saved override uses.
- Licence: `local/` is gitignored. The index and tags name files from packs that may not be redistributed; never commit them.

### Compendium pack

`modules/art/packs/generated-creature-art/` holds one shipped Actor compendium per source
book (e.g. "Generated Creature Art \u2014 Monster Core"), each holding one copy
of each pf2e creature from that book in `data/creature-art.json` with its
generated art applied. Split by book (#744) so no single compiled file nears
GitHub's 100 MB limit. It is derived data: never edit it by hand.
`modules/art/module.json`'s `packs` array is regenerated by every build, one entry per
book; never hand-maintain it.

```bash
npm run packs:build    # rebuild; needs the local pf2e data checkout (pf2e 8.7.2)
npm run packs:check    # offline staleness report (add -- --strict to exit 1 if stale)
```

`packs:build` reads the pf2e packs from the version-checked pf2e data
directory: `PF2E_DATA_PACKS_DIR` (alias `PF2E_SYSTEM_PACKS_DIR`), default
`~/pf2e-data/packs/pf2e`. There is no live-install default: a directory that is
missing or not pf2e 8.7.2 stops the build with a message
(`PF2E_DATA_ALLOW_VERSION=<x>` builds from another version deliberately). It
reads a git checkout's JSON source files or a live install's LevelDB packs (a
live install needs its `system.json` beside `packs`); LevelDB packs are copied
first and the data directory is never modified. Rebuild and commit the result when an art
batch finishes or before a minor version bump, not on every PR (the shared
`_source/*.json` files are unchanged across rebuilds; each book's compiled
LevelDB pack is rewritten completely, so rebuilds still add binary blobs to
git history).

### GM-less combat AI (hosted agent service)

GM-less combat decisions and flavor-text customization are served by a
persistent hosted HTTP service under `tools/agent-service/`, not a
local-process poller. Run it locally with:

```bash
npm run agent-service   # starts the hosted agent service (tools/agent-service/entrypoint.mjs)
```

Point a running Foundry world at it via the module's `agentServiceUrl` and
`agentServiceApiKey` settings (client-scoped — each GM sets them in their
own browser). See [`tools/agent-service/README.md`](tools/agent-service/README.md)
for deployment (Docker), Foundry configuration, and troubleshooting, and
`docs/superpowers/specs/2026-09-22-hosted-agent-service-design.md` for the
full design.

### The Omox Slime Pool's Smothering Grasp (#2371)

The **Omox Slime Pool** (level 17, Smothering Grasp, 1 action) is offered against a creature it holds Grabbed or Restrained (the live
grab record plus a still-present condition) within reach that is not already Blinded by this ability. The creature rolls Fortitude
DC 38 (not a basic save, no damage). On a success nothing changes. On a failure or critical failure (the text has no worse degree, so a
critical failure is read as a failure) it becomes Blinded and must hold its breath or begin suffocating: the module gives it the
system's own `Effect: Remaining Air` (`5 + its Constitution modifier` rounds, the existing breath rules; a creature already tracking its
air keeps its counter), and when the air runs out the usual suffocation starts. A creature the module knows does not breathe (the
`No Breath` ability or a suffocation immunity) is only Blinded. The entry is pinned to the item's text by hash (and its own `@Check` DC,
which must not be basic), so a changed text drops it. The module's own Blinded is an effect named `Effect: Smothering Grasp (Blinded)`,
so another source's Blinded is never touched.

All of it lasts "as long as the omoxes have the creature grabbed or restrained": the moment the creature has neither Grabbed nor
Restrained (it escapes, the grabber moves or lets go, the GM removes the condition) the Blinded effect, the Remaining Air and a
suffocation marker that began from that air end together, not at the creature's next turn end. A Grabbed swapped for a Restrained is not a
release. The **Unconscious** that suffocation caused is a condition, not part of the effect, so it stays (the GM wakes the creature); the
end-of-hold card says so. Effects not made by the hold (another Blinded, a Drown air effect, a suffocation from other air) are never
touched.

Limits (recorded in the entry's `limitations`):

1. **The plural "omoxes"** is not modelled: the hold is any Grabbed or Restrained condition on the creature, not specifically this
   omox's grab (several captives per grabber are #1917's model).
2. **A grabber's death** only forgets the module's grab record and leaves the Grabbed condition on the victim (existing behaviour for
   every grab), so the effects wait until the condition is removed.
3. **Readings for the owner:** holding the breath first and suffocating when the air runs out ("hold its breath or begin suffocating");
   a critical failure read as a failure; the Unconscious staying after the hold ends.

### Wailing Dive: the optional beak Strike (#2809)

The **Kongamato** and the **Tamikan** (Wailing Dive, 2 actions) end their fly-over with "At the end of their movement, the kongamato can make a
beak Strike". The Strike is optional, so the module takes it whenever it can and skips it otherwise. The fly-over itself is unchanged
(#2380): every creature the kongamato flies over rolls the Will save and takes Frightened, and the hour of immunity is set whatever the
result. After the move, and after those saves, if a ready **beak** Strike reaches the dive's target from the square where the move ended
(its reach and a clear line), the module makes it as an ordinary Strike: the turn's multiple attack penalty applies (and rises), the
damage, traits and riders are the beak's own, and the agent card shows the Strike next to the save lines. Otherwise there is no Strike and
the card says why: `no Strike (no target in reach)`, or `no Strike (no ready Strike)` when the creature has no ready beak. A creature that
was defeated or whose movement was disrupted takes no Strike. A required end Strike (the Sudden Charge wording, "if they end their movement
within melee reach ... they can make a melee Strike") is unchanged: it is only offered when the target will be in reach.

Limits:

1. **The Strike is only at the dive's own target**, the creature the AI chose for the move, not at any creature that happens to be in reach.
2. **Water Sprint** (Bog Strider, "Strides up to three times in a straight line across smooth water. They can make a single Strike against a
   creature at the end of this movement") is **not offered**. The module has no movement across the surface of water for a land Stride, so a
   parsed Water Sprint would run on dry ground, which the text does not allow. **Rolling Charge** (Living Boulder) and **Aquatic Dash**
   (Merfolk Warrior) are also left out.

### Conditions ended by Escape or Interact (#2382)

Ten reviewed abilities hold a creature until it Escapes, takes Interact actions or a short timer runs out. Each row in
`data/npc-ended-by-abilities.json` is pinned to the item's text by hash, so a changed text drops it. The module puts the conditions on the
victim (the real PF2e conditions, or a speed penalty effect) and a module effect carrying a record at `flags.pf2e-dungeon-crawl.endedBy`.

| Ability | Held by | Ends |
| --- | --- | --- |
| Hair Snare (Korred) | -10 ft speed (failure), Immobilized (critical failure) | Escape DC 21, or the korred snares again (the earlier snare drops) |
| Ravenous Earthunholy (Urglid) | Restrained | Escape DC 30 |
| Amber Strikes (Sorvuth-Ka) | Crystallize: Immobilized and Off-Guard (a flying target falls); Inject: Sickened 2 or 3; Splash: Dazzled | Crystallize: Escape |
| Web Burst (Ether Spider) | Immobilized | Escape DC 22 |
| Stick a Fork in It (swarms) | -10 ft speed; Immobilized on a critical failure | critical failure: Escape DC 17 or 2 Interacts |
| Cone of Chalk | Blinded | 1 round or 1 Interact |
| Viscous Choke (Fuath) | holding its breath (Remaining Air) | 3 Interacts by the victim or an adjacent creature, then a Reflex save at +2 |
| Hydraulic Asphyxiation | Immobilized, loses 1d4 rounds of air (double on a critical failure) | 1 round |
| Rootbound (Gathlain) | Grabbed | the start of the gathlain's next turn |

The Omox's **Smother** is a row of the grab-save table: Blinded and holding its breath while the omox keeps the creature Grabbed or Restrained.

- **AI victims** get an Escape action (the existing Escape candidate, now also for these effects) and Interact candidates (the victim, and an
  adjacent AI ally where the text allows an adjacent creature). A successful Escape ends the effect and only the conditions it applied.
- **Player victims** Escape with the PF2e Escape action; the module ends the effect on a success. For Interact counts the GM gets a whispered
  card with an **Interact done (n of N)** button: click it each time the player (or an adjacent creature, where allowed) takes an Interact
  action. Only the GM's client shows the button, and it never counts past N. On the last one the follow-up save is rolled where the text has one.
- **Readings for the owner:** Amber Strikes' Crystallize Escape DC is not in the text, so the ability's own DC (48) is used; Ravenous
  Earthunholy has no stated range, so 30 feet is used; the AI picks Crystallize, then Inject once the target is Immobilized, then Splash once
  it is Sickened; Hydraulic Asphyxiation needs the target to carry a submerged Remaining Air effect (a submerged Region); Rootbound needs
  the gathlain not to be flying. A Fork's "while it remains in the swarm's space" and "can't Step" are not modelled (the log says so; the GM
  removes the effect). After a failed Viscous Choke follow-up save the Interact count starts again.

### The Imperfect Automaton's Mortal Reflection (#2372)

The **Imperfect Automaton** (level 6, Mortal Reflection, 1 action, no frequency) is offered against a creature it holds Grabbed or
Restrained (the live grab record plus a still-present condition) within reach. There is no save and no damage. The automaton gains the
system's own `Effect: Mortal Reflection` (+5-foot status bonus to Speed, 1 minute, counted from its turn); a repeat use deletes the earlier
one and creates a fresh one, so it refreshes and never stacks. If the held creature has an ongoing mental or emotion effect with a counteract
rank of 4 or lower, the automaton also gains a copy of it for 1 minute: a clone of the effect on the automaton (the original's rules, the
automaton as holder, 1 minute), flagged `mortalReflectionCopy`. The held creature keeps its own effect. The copy keeps the original's
counteract record, so a counteract against it uses the original's DC and rank. The entry is pinned to the item's text by hash, so a changed
text drops it. The AI lists a target carrying a copyable effect first and always takes the copy when one exists.

Which effect is copied: among the effects with a **recorded** counteract rank (the DC and rank the module stores on effects its own abilities
apply, #1105 and #1956), the highest rank of 4 or lower; ties go to the first by name. A rank-5 effect is never copied. An effect counts as
mental or emotion by its own traits, else by the traits of its origin item (the spell or ability that applied it, read through the effect's
`system.context.origin.item` uuid), because effects the module creates carry no traits of their own. A copy is never copied again, and the
automaton never holds two copies of the same source effect (a repeat refreshes the first).

Limits (recorded in the entry's `limitations`):

1. **Only recorded ranks are read.** A mental or emotion effect the module did not apply, or whose rank was not recorded, is never copied;
   the card and a GM note name it so the GM can rule on it (rank 4 or lower) by hand.
2. **The origin lookup** needs the origin item to resolve in the world; when it does not, the effect counts as mental only by its own traits.
3. **Readings for the owner:** "can gain a copy" read as the AI always taking the copy when one exists, highest rank first, ties by name; the
   origin-item trait fallback; the copy keeping the original's counteract record; the offer requiring the held creature within reach (the
   pattern of the other grab-save abilities).

### Spray Pollen and Bore into Brain (#2764)

**Snapdrake family Spray Pollen** (the Snapdrake, Marshy Snapdrake and Elite Mutant Cryptid Snapdrake; 2 actions, 1d6 recharge, 40-foot cone).
Each creature in the cone rolls a Reflex save; on a failure or critical failure it is exposed to the snapdrake pollen (the module's
affliction machinery, #1103: Fortitude DC 25, or 30 for the elite one, then dazzled, sickened and confused with poison damage by stage);
on a success or critical success nothing happens. The ability's save is "basic" in the text but has no damage of its own, so the module
reads it as pass or fail. The recharge is rolled and held by the module.

**Yellow Musk Creeper Spray Pollen** (2 actions, 30-foot line or 15-foot cone, whichever catches more foes and no allies; the first-listed
shape wins a tie). Each creature rolls a Will DC 20 save. A failure or critical failure is **Fascinated** with no duration: it must spend its
actions moving toward the creeper if able (the GM sees the compulsion), and rolls a new Will save at the **end of each of its turns**. A
success ends it and gives 24 hours of immunity to that creeper's Spray Pollen (a success on the first save does too). An attack by anyone on
the fascinated creature or one of its allies frees it on a failure; on a critical failure it stays. Only attack rolls are seen by the
module: any other hostile act against the carrier or its allies is the GM's call (end the effect by hand).

**Bore into Brain** (3 actions) is offered against a Small, Medium or Large humanoid within reach that is Unconscious or carries a Spray
Pollen record (Fascinated by Spray Pollen), and is not immune to mental effects. Fortitude DC 18: a failure is Stupefied 1, a critical
failure Stupefied 2; each later failed save raises the value by that amount (a marker effect on the creature tells a later failure from a
first). At **Stupefied 5** the card and a GM whisper say it becomes a **yellow musk thrall**; the module cannot replace a creature, so the GM
swaps it by hand. Bore into Brain never ends the Spray Pollen fascination.

Named limits: a willing creature is never offered (the AI reads its opponents only); the save's humanoid trait is not passed to the save
roll; the 24-hour immunity is per creeper, not shared between creepers; each ability is pinned to its text by hash, so a changed text drops it.
