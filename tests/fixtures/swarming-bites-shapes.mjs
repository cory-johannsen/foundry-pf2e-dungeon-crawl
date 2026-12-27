// #2993: the reviewed Swarming Bites rows of the other swarms, BY SHAPE, as read from the real pf2e 8.7.2 item texts (each `read` line quotes what the text says).
// `row` is exactly what data/npc-swarming-bites.json must carry besides the key, name, hash, reviewer, limitations and fixture;
// tests/swarming-bites-table.test.mjs pins every row to its pack item (hash, numbers) and checks these fields one by one.
// A pack text shared by two carriers (Cockroach and Hoarding Bat; Monkey and Tern Flock) is ONE row with both carriers in `heldBy`
// (the validator drops a second row with the same name and hash).
const piercing = (formula) => ({ formula, type: "piercing" });
const reflex = (dc) => ({ type: "reflex", dc });
const R = 6; // one round, in seconds
const failed = (conditions) => ({ failure: { conditions }, criticalFailure: { conditions } }); // "a creature that fails its save" = a failure or a critical failure

const ANT_NOTE = (who) => `${who}: a creature Clumsy from this bite that attempts a concentrate or manipulate action must succeed at a DC 5 flat check or the action is lost (roll the check after spending the action, before any effects); the module does not apply that, resolve it by hand.`;
const FAILED = ["failure", "criticalFailure"]; // "a creature that fails its save is exposed"
const EVERY = ["criticalSuccess", "success", "failure", "criticalFailure"]; // "plus <affliction>": the exposure is the bite's, not the save's (dispatcher ruling 2026-12-26: RAW-literal, the affliction's own initial save decides)

export const BATCHES = [
  {
    shape: "plain damage, enemies only",
    rows: [
      { slug: "cockroach-swarm", heldBy: ["Cockroach Swarm", "Hoarding Bat Swarm"], read: "each enemy in the swarm's space takes 1d8 piercing (basic Reflex DC 18)", row: { cost: 1, damage: piercing("1d8"), save: reflex(18) } },
      { slug: "locust-swarm", heldBy: ["Locust Swarm"], read: "each enemy takes 1d8 piercing (basic Reflex DC 17)", row: { cost: 1, damage: piercing("1d8"), save: reflex(17) } },
      { slug: "ravenous-locust-swarm", heldBy: ["Ravenous Locust Swarm"], read: "each enemy takes 2d8 piercing (basic Reflex DC 20)", row: { cost: 1, damage: piercing("2d8"), save: reflex(20) } },
      { slug: "vibrant-pup-swarm", heldBy: ["Vibrant Pup Swarm"], read: "each enemy takes (2d6) piercing (basic Reflex DC 30)", row: { cost: 1, damage: piercing("2d6"), save: reflex(30) } },
    ],
  },
  {
    shape: "each creature (audience all)",
    rows: [
      { slug: "monkey-swarm", heldBy: ["Monkey Swarm", "Tern Flock"], read: "EACH CREATURE in the swarm's space (allies too) takes 1d8 piercing (basic Reflex DC 18)", row: { cost: 1, damage: piercing("1d8"), save: reflex(18), audience: "all" } },
      { slug: "sportlebore-swarm", heldBy: ["Sportlebore Swarm"], read: "each creature in the swarm's area (read as its own space; allies too) takes 3d6 piercing (basic Reflex DC 25)", row: { cost: 1, damage: piercing("3d6"), save: reflex(25), audience: "all" }, limitations: ["The text says the swarm's \"area\"; the swarm's own space is the only area modelled."] },
    ],
  },
  {
    shape: "extra damage inside the basic save",
    rows: [
      { slug: "krooth-hatchlings", heldBy: ["Krooth Hatchlings"], read: "each enemy takes 1d8 piercing (basic Reflex DC 20) and 1d4 bleed (the same roll, scaled by the save)", row: { cost: 1, damage: [piercing("1d8"), { formula: "1d4", type: "bleed" }], save: reflex(20) } },
      { slug: "sarcovalt-swarm", heldBy: ["Sarcovalt Swarm"], read: "each enemy takes 4d6 piercing and 2d4 persistent bleed (basic Fortitude DC 27: the persistent bleed is scaled by the save, critical failure doubles it)", row: { cost: 1, damage: [piercing("4d6"), { formula: "2d4", type: "bleed", persistent: true }], save: { type: "fortitude", dc: 27 } }, limitations: ["The item's save has no area-effect option in its text; the module rolls it as an area save like the other swarms."] },
      { slug: "gibtas-spawn-swarm", heldBy: ["Gibtas Spawn Swarm"], read: "each enemy takes 2d8 piercing and 1d6 acid (basic Reflex DC 22, one roll); a creature that fails its save also takes 1d4 persistent acid (failure or critical failure, applied as written)", row: { cost: 1, damage: [piercing("2d8"), { formula: "1d6", type: "acid" }], save: reflex(22), degrees: { failure: { persistent: { formula: "1d4", type: "acid" } }, criticalFailure: { persistent: { formula: "1d4", type: "acid" } } } } },
    ],
  },
  {
    shape: "a condition on a failed save",
    rows: [
      { slug: "ice-worm-swarm", heldBy: ["Ice Worm Swarm"], read: "each enemy takes 3d6 cold (basic Reflex DC 22); creatures that fail the save become Sickened 1 (no stated duration, so none)", row: { cost: 1, damage: { formula: "3d6", type: "cold" }, save: reflex(22), degrees: failed([{ slug: "sickened", value: 1 }]) } },
      { slug: "bore-worm-swarm", heldBy: ["Bore Worm Swarm"], read: "each enemy takes 3d6 acid (basic Reflex DC 22); creatures that fail the save become Sickened 1 (no stated duration, so none)", row: { cost: 1, damage: { formula: "3d6", type: "acid" }, save: reflex(22), degrees: failed([{ slug: "sickened", value: 1 }]) } },
      { slug: "lava-worm-swarm", heldBy: ["Lava Worm Swarm"], read: "each enemy takes 3d6 fire (basic Reflex DC 22); creatures that fail the save become Sickened 1 (no stated duration, so none)", row: { cost: 1, damage: { formula: "3d6", type: "fire" }, save: reflex(22), degrees: failed([{ slug: "sickened", value: 1 }]) } },
      { slug: "necral-worm-swarm", heldBy: ["Necral Worm Swarm"], read: "each enemy takes 3d6 void (basic Reflex DC 22); creatures that fail the save become Sickened 1 (no stated duration, so none)", row: { cost: 1, damage: { formula: "3d6", type: "void" }, save: reflex(22), degrees: failed([{ slug: "sickened", value: 1 }]) } },
      { slug: "mage-eater-worm-swarm", heldBy: ["Mage-Eater Worm Swarm"], read: "each enemy takes 3d6 acid (basic Reflex DC 22); creatures that fail the save become Sickened 1; the worms also attempt a counteract check against a single spell affecting the creature (rank 3, +12), which is a GM note", row: { cost: 1, damage: { formula: "3d6", type: "acid" }, save: reflex(22), degrees: failed([{ slug: "sickened", value: 1 }]), gmNote: "Mage-Eater Worm Swarm: the worms also attempt a counteract check (rank 3, modifier +12) against a single spell affecting each creature in the swarm's space; resolve it by hand." }, limitations: ["The counteract check against one spell is not modelled: the row applies the damage and the Sickened and whispers the rest to the GM once per cast."] },
      { slug: "silverfish-swarm", heldBy: ["Silverfish Swarm"], read: "each enemy takes 1d4 piercing (basic Fortitude DC 14); a creature that fails its save is Sickened 1 (no stated duration, so none)", row: { cost: 1, damage: piercing("1d4"), save: { type: "fortitude", dc: 14 }, degrees: failed([{ slug: "sickened", value: 1 }]) } },
      { slug: "bhanyada-swarm", heldBy: ["Bhanyada Swarm"], read: "each enemy takes 2d6 bludgeoning (basic Reflex DC 30); on a failed save a creature is also Slowed 1 for 1 round", row: { cost: 1, damage: { formula: "2d6", type: "bludgeoning" }, save: reflex(30), degrees: failed([{ slug: "slowed", value: 1, durationSeconds: R }]) } },
      { slug: "bejeweled-rat-swarm", heldBy: ["Bejeweled Rat Swarm"], read: "each enemy takes 1d8 piercing (basic Reflex DC 18); a creature that fails its saving throw becomes Clumsy 1 for 1 round", row: { cost: 1, damage: piercing("1d8"), save: reflex(18), degrees: failed([{ slug: "clumsy", value: 1, durationSeconds: R }]) } },
    ],
  },
  {
    shape: "critical-failure results",
    rows: [
      { slug: "abyssal-bunny-swarm", heldBy: ["Abyssal Bunny Swarm"], read: "each enemy takes 1d6 piercing (basic Reflex DC 14); a creature that CRITICALLY fails its save becomes Clumsy 1 (no stated duration, so none; a plain failure applies nothing)", row: { cost: 1, damage: piercing("1d6"), save: reflex(14), degrees: { criticalFailure: { conditions: [{ slug: "clumsy", value: 1 }] } } } },
      { slug: "vicious-abyssal-bunny-swarm", heldBy: ["Vicious Abyssal Bunny Swarm"], read: "each enemy takes 5d4 piercing (basic Reflex DC 21); a failure becomes Clumsy 1 for 1 round; on a critical failure the creature ALSO takes 1d6 persistent bleed (applied as written, not doubled)", row: { cost: 1, damage: piercing("5d4"), save: reflex(21), degrees: { failure: { conditions: [{ slug: "clumsy", value: 1, durationSeconds: R }] }, criticalFailure: { conditions: [{ slug: "clumsy", value: 1, durationSeconds: R }], persistent: { formula: "1d6", type: "bleed" } } } } },
    ],
  },
  {
    shape: "persistent damage on a failed save",
    rows: [
      { slug: "riptide-octopus-swarm", heldBy: ["Riptide Octopus Swarm"], read: "each enemy takes 1d4 piercing (basic Reflex DC 16); a creature that fails its save takes 1d4 persistent piercing (failure or critical failure, applied as written)", row: { cost: 1, damage: piercing("1d4"), save: reflex(16), degrees: { failure: { persistent: { formula: "1d4", type: "piercing" } }, criticalFailure: { persistent: { formula: "1d4", type: "piercing" } } } } },
    ],
  },
  {
    shape: "afflictions",
    rows: [
      { slug: "spider-swarm", heldBy: ["Spider Swarm"], read: "each enemy takes 1d4 piercing (basic Reflex DC 14); a creature that fails its save is exposed to spider swarm venom (DC 14)", row: { cost: 1, damage: piercing("1d4"), save: reflex(14), exposure: { affliction: "spider-swarm-venom", on: FAILED } } },
      { slug: "weak-spider-swarm", heldBy: ["Weak Spider Swarm"], read: "each enemy takes (1d4-1) piercing (basic Reflex DC 13); a creature that fails its save is exposed to spider swarm venom (this swarm's own DC 13 wording)", row: { cost: 1, damage: piercing("1d4-1"), save: reflex(13), exposure: { affliction: "spider-swarm-venom-dc13", on: FAILED } } },
      { slug: "centipede-swarm", heldBy: ["Centipede Swarm"], read: "each enemy takes 1d8 piercing (basic Reflex DC 20) plus centipede swarm venom (the exposure is not tied to the save: every degree exposes)", row: { cost: 1, damage: piercing("1d8"), save: reflex(20), exposure: { affliction: "centipede-swarm-venom", on: EVERY } } },
      { slug: "rat-swarm", heldBy: ["Rat Swarm"], read: "each enemy takes 1d6 piercing (basic Reflex DC 17); a creature that fails its save is exposed to putrid plague", row: { cost: 1, damage: piercing("1d6"), save: reflex(17), exposure: { affliction: "putrid-plague", on: FAILED } } },
      { slug: "partially-decomposed-rat-swarm", heldBy: ["Partially Decomposed Rat Swarm"], read: "each enemy takes 1d6 piercing (basic Reflex DC 17); a creature that fails its save is exposed to zombie plague", row: { cost: 1, damage: piercing("1d6"), save: reflex(17), exposure: { affliction: "zombie-plague", on: FAILED } } },
      { slug: "skeletal-rat-swarm", heldBy: ["Skeletal Rat Swarm"], read: "each enemy takes 3d4 piercing (basic Fortitude DC 18); a creature that fails this save is exposed to ravenous sickness", row: { cost: 1, damage: piercing("3d4"), save: { type: "fortitude", dc: 18 }, exposure: { affliction: "ravenous-sickness", on: FAILED } } },
      { slug: "fen-mosquito-swarm", heldBy: ["Fen Mosquito Swarm"], read: "each enemy takes 1d6 piercing (basic Reflex DC 20) and is exposed to pyrexic malaria (every degree); creatures that fail the saving throw also take 1d4 bleed (plain bleed in the pack text, not persistent: immediate damage on a failure or critical failure, applied as written)", row: { cost: 1, damage: piercing("1d6"), save: reflex(20), exposure: { affliction: "pyrexic-malaria", on: EVERY }, degrees: { failure: { damage: { formula: "1d4", type: "bleed" } }, criticalFailure: { damage: { formula: "1d4", type: "bleed" } } } } },
      { slug: "bone-skipper-swarm", heldBy: ["Bone Skipper Swarm"], read: "each enemy takes 3d6 piercing (basic Reflex DC 24) plus exposure to marrow rot (every degree)", row: { cost: 1, damage: piercing("3d6"), save: reflex(24), exposure: { affliction: "marrow-rot", on: EVERY } }, limitations: ["Marrow rot affects only creatures with a skeletal system; the module does not check for one: a creature without a skeleton is exposed anyway, and the GM clears it."] },
      { slug: "tick-swarm", heldBy: ["Tick Swarm"], read: "each enemy takes 3d6 piercing (basic Reflex DC 28) plus Cling and exposure to tick fever (every degree); Cling is the swarm's own reaction, a GM note", row: { cost: 1, damage: piercing("3d6"), save: reflex(28), exposure: { affliction: "tick-fever", on: EVERY }, gmNote: "Tick Swarm: Cling (its reaction, 3d6 persistent bleed on a creature that leaves the swarm's space) is not applied by the module; resolve it by hand if a bitten creature leaves." }, limitations: ["Cling is not modelled: the row applies the damage and the exposure and whispers the rest to the GM once per cast."] },
      { slug: "karumzek-swarm", heldBy: ["Karumzek Swarm"], read: "each enemy takes 2d6 piercing (basic Reflex DC 27) plus karumzek venom (every degree)", row: { cost: 1, damage: piercing("2d6"), save: reflex(27), exposure: { affliction: "karumzek-venom", on: EVERY } } },
    ],
  },
  {
    shape: "the Army Ant family",
    rows: [
      { slug: "army-ant-swarm", heldBy: ["Army Ant Swarm"], read: "each enemy takes 3d6 piercing (basic Fortitude DC 21); a creature that fails its save becomes Clumsy 1 for 1 round; the \"flat DC 5 on a concentrate or manipulate action or the action is lost\" rider is a GM note", row: { cost: 1, damage: piercing("3d6"), save: { type: "fortitude", dc: 21 }, degrees: failed([{ slug: "clumsy", value: 1, durationSeconds: R }]), gmNote: ANT_NOTE("Army Ant Swarm") }, limitations: ["The lost-action rider (flat DC 5 on a concentrate or manipulate action) is not modelled: the row applies the damage and the Clumsy and whispers the rest to the GM once per cast."] },
      { slug: "vicious-army-ant-swarm", heldBy: ["Vicious Army Ant Swarm"], read: "each enemy takes 7d6 piercing (basic Fortitude DC 31); a creature that fails its save becomes Clumsy 1 for 1 round; the flat DC 5 lost-action rider is a GM note", row: { cost: 1, damage: piercing("7d6"), save: { type: "fortitude", dc: 31 }, degrees: failed([{ slug: "clumsy", value: 1, durationSeconds: R }]), gmNote: ANT_NOTE("Vicious Army Ant Swarm") }, limitations: ["The lost-action rider (flat DC 5 on a concentrate or manipulate action) is not modelled: the row applies the damage and the Clumsy and whispers the rest to the GM once per cast."] },
      { slug: "apocalypse-ant-swarm", heldBy: ["Apocalypse Ant Swarm"], read: "each enemy takes 7d8 piercing (basic Fortitude DC 39); a creature that fails its save becomes Clumsy 1 for 1 round (1 minute on a critical failure); the flat DC 5 lost-action rider is a GM note", row: { cost: 1, damage: piercing("7d8"), save: { type: "fortitude", dc: 39 }, degrees: { failure: { conditions: [{ slug: "clumsy", value: 1, durationSeconds: R }] }, criticalFailure: { conditions: [{ slug: "clumsy", value: 1, durationSeconds: 60 }] } }, gmNote: ANT_NOTE("Apocalypse Ant Swarm") }, limitations: ["The lost-action rider (flat DC 5 on a concentrate or manipulate action) is not modelled: the row applies the damage and the Clumsy and whispers the rest to the GM once per cast."] },
    ],
  },
  {
    shape: "Young Bloodseeker (temporary Hit Points, Drained until healed)",
    rows: [
      { slug: "young-bloodseeker-swarm", heldBy: ["Young Bloodseeker Swarm"], read: "each enemy takes 1d8 piercing (basic Reflex DC 20) and 1 bleed (one roll); the swarm gains temporary Hit Points equal to the damage dealt; a creature that takes damage from the swarm is Drained 1 until it receives healing (any save degree, but only a creature that really lost Hit Points)", row: { cost: 1, damage: [piercing("1d8"), { formula: "1", type: "bleed" }], save: reflex(20), tempHpFromDamage: true, degrees: { success: { conditions: [{ slug: "drained", value: 1, untilHealed: true }] }, failure: { conditions: [{ slug: "drained", value: 1, untilHealed: true }] }, criticalFailure: { conditions: [{ slug: "drained", value: 1, untilHealed: true }] } } }, limitations: ["The temporary Hit Points are the Hit Points the victims really lost, summed over them; a creature that took no damage (a critical success, or a hit fully absorbed) is not made Drained."] },
    ],
  },
  {
    shape: "Skin Beetle (extra bleed and a bleed-linked Clumsy)",
    rows: [
      { slug: "skin-beetle-swarm", heldBy: ["Skin Beetle Swarm"], read: "each enemy takes 5d6 piercing (basic Reflex DC 23); a creature that fails the saving throw also takes 1d4 bleed (plain bleed in the pack text, immediate damage on a failure or critical failure, as written) and is Clumsy 1 as long as it's taking bleed damage (applied without a duration; the bleed-linked end is a GM note)", row: { cost: 1, damage: piercing("5d6"), save: reflex(23), degrees: { failure: { damage: { formula: "1d4", type: "bleed" }, conditions: [{ slug: "clumsy", value: 1 }] }, criticalFailure: { damage: { formula: "1d4", type: "bleed" }, conditions: [{ slug: "clumsy", value: 1 }] } }, gmNote: "Skin Beetle Swarm: the Clumsy 1 lasts only as long as the creature is taking bleed damage; the module applies it without an end, so remove it when the bleed stops." }, limitations: ["The text says plain bleed damage (not persistent), so it is dealt once; the Clumsy that is tied to \"taking bleed damage\" cannot be timed by the module and is removed by the GM (the row whispers a note once per cast)."] },
    ],
  },
];
