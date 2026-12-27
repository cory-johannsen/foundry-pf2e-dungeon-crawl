// #2993: the reviewed Swarming Bites rows of the other swarms, BY SHAPE, as read from the real pf2e 8.7.2 item texts (each `read` line quotes what the text says).
// `row` is exactly what data/npc-swarming-bites.json must carry besides the key, name, hash, reviewer, limitations and fixture;
// tests/swarming-bites-table.test.mjs pins every row to its pack item (hash, numbers) and checks these fields one by one.
// A pack text shared by two carriers (Cockroach and Hoarding Bat; Monkey and Tern Flock) is ONE row with both carriers in `heldBy`
// (the validator drops a second row with the same name and hash).
const piercing = (formula) => ({ formula, type: "piercing" });
const reflex = (dc) => ({ type: "reflex", dc });
const R = 6; // one round, in seconds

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
];
