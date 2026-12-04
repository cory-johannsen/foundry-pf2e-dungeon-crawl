// #1422: shared stubs for the Slink / Crumble / Overwhelming Light wiring tests
// (a trimmed copy of the #1344 proximity-reaction fixtures, plus token
// `update`/flag support for Crumble's burrow and a Region-bearing scene).
export const GRID = 100;
export const FT = 5;

export function installStubs() {
  globalThis.foundry = { utils: { randomID: () => "rid", escapeHTML: (s) => String(s) }, audio: { AudioHelper: { play: async () => {} } } };
  globalThis.CONST = {
    WALL_MOVEMENT_TYPES: { NONE: 0, NORMAL: 20 },
    WALL_DOOR_TYPES: { NONE: 0, DOOR: 1, SECRET: 2 },
    WALL_DOOR_STATES: { CLOSED: 0, OPEN: 1, LOCKED: 2 },
  };
  // setAbilityRecharge rolls "1d4"; a fixed total keeps the recharge deterministic.
  globalThis.Roll = class {
    constructor(formula) {
      this.formula = formula;
    }
    async evaluate() {
      this.total = 2;
      return this;
    }
  };
  globalThis.ChatMessage = {
    calls: [],
    create: async (data) => {
      ChatMessage.calls.push(data);
      return { id: `msg${ChatMessage.calls.length}`, ...data };
    },
    getWhisperRecipients: () => [{ id: "gm1" }],
  };
  globalThis.game = {
    user: { id: "gm1", isGM: true, flags: { pf2e: { settings: {} } }, update: async () => {} },
    users: { activeGM: { isSelf: true } },
    i18n: { format: (k, d) => `${k}|${JSON.stringify(d)}`, localize: (k) => k },
    messages: { contents: [], get(id) { return this.contents.find((m) => m.id === id) ?? null; } },
    combats: { contents: [], get(id) { return this.contents.find((c) => c.id === id) ?? null; } },
    settings: { get: (_m, key) => (key === "movementStepDelayMs" ? 0 : "") },
    pf2e: { Modifier: class { constructor(d) { Object.assign(this, d); } } },
  };
}

export const SLINK_HTML =
  "<p><strong>Trigger</strong> A creature ends its movement adjacent to the viper or within the viper's space.</p>\n<hr />\n<p><strong>Effect</strong> The viper Strides, Climbs, or Swims up to 10 feet (or up to the relevant Speed, if that Speed is less than 10 feet). It must end its movement in a location that isn't within 5 feet of a foe. This movement doesn't trigger reactions.</p>";

export const CRUMBLE_HTML =
  "<p><strong>Trigger</strong> The living landslide takes damage from a hostile source while atop rock or earth</p>\n<hr />\n<p><strong>Effect</strong> The living landslide crumbles into the ground, Burrowing down 10 feet. This Burrowing does not trigger reactions.</p>\n<p>The living landslide can't Crumble again for [[/gmr 1d4 #Recharge Crumble]]{1d4 rounds}.</p>";

export const OVERWHELMING_LIGHT_HTML =
  "<p><strong>Trigger</strong> The shining child enters an area of magical darkness or begins its turn in an area of magical darkness</p>\n<hr />\n<p><strong>Effect</strong> The shining child attempts to counteract the magical darkness (counteract rank 7, counteract modifier [[/r 1d20+23 #Counteract]]{+23}).</p>";

let itemId = 0;
let combatSeq = 0;

export function reactionItem(name, html) {
  return { id: `it${++itemId}`, type: "action", name, slug: name.toLowerCase().replace(/\s+/g, "-"), system: { actionType: { value: "reaction" }, rules: [], description: { value: html } } };
}

/** Positions are in squares. `reactions` is `[[name, html], ...]`. The token
 * records `update()` writes (`updates`) and holds flags in `tokenFlags`. */
export function creature(id, gx, gy, { disposition = 1, reactions = [], agent = true, defeated = false, speed = 30, hp = 30, elevation = 0 } = {}) {
  const flags = { agentControlled: agent };
  const tokenFlags = {};
  const token = {
    id: `${id}-t`,
    x: gx * GRID,
    y: gy * GRID,
    width: 1,
    height: 1,
    elevation,
    hidden: false,
    disposition,
    updates: [],
    flags: tokenFlags,
    getFlag: (_m, key) => tokenFlags[key],
    async move(c) {
      Object.assign(this, c);
    },
    async update(data) {
      this.updates.push(data);
      for (const [k, v] of Object.entries(data)) {
        const m = /^flags\.[^.]+\.(.+)$/.exec(k);
        if (m && m[1].startsWith("-=")) delete tokenFlags[m[1].slice(2)];
        else if (m) tokenFlags[m[1]] = v;
        else this[k] = v;
      }
    },
  };
  const combatant = {
    id,
    name: id,
    isDefeated: defeated,
    tokenId: token.id,
    token,
    getFlag: (_m, key) => flags[key],
    actorId: `${id}-a`,
    actor: {
      id: `${id}-a`,
      uuid: `Actor.${id}`,
      type: "npc",
      items: reactions.map(([n, h]) => reactionItem(n, h)),
      attributes: { shield: null },
      system: { actions: [], attributes: { hp: { value: hp, max: hp } }, movement: { speeds: { land: { value: speed } } } },
      applyDamage: async () => {},
    },
  };
  combatant.actor.combatant = combatant;
  return combatant;
}

export function makeCombat(combatants, { detection = null, walls = [], round = 2, regions = [] } = {}) {
  const flags = { detection, dungeonSlot: 1 };
  const combat = {
    // Unique per combat: module-level dedupe maps key on the combat id.
    id: `combat${++combatSeq}`,
    round,
    turn: 0,
    combatants: Object.assign([...combatants], { get: (id) => combatants.find((c) => c.id === id) }),
    turns: combatants,
    scene: {
      id: "scene1",
      grid: { size: GRID, distance: FT },
      tokens: [],
      walls: { contents: walls },
      regions: Object.assign([...regions], { contents: regions }),
    },
    combatant: null,
    getFlag: (_m, key) => (key === "reactionUsed" ? flags.reactionUsed : flags[key]),
    setFlag: async (_m, key, value) => {
      flags[key] = value;
    },
    flags,
  };
  for (const c of combatants) c.parent = combat;
  return combat;
}

/** A Region stub with terrain behaviors of the given kinds (plus any raw
 * extra behaviors) covering the square rectangle [x0..x1] x [y0..y1]. */
export function terrainRegion(kinds, { x0 = 0, y0 = 0, x1 = 99, y1 = 99, extra = [] } = {}) {
  return {
    behaviors: [...kinds.map((kind) => ({ type: "pf2e-dungeon-crawl.terrain", system: { kind } })), ...extra],
    testPoint: ({ x, y }) => x >= x0 * GRID && x < (x1 + 1) * GRID && y >= y0 * GRID && y < (y1 + 1) * GRID,
  };
}

export const sq = (gx, gy) => ({ x: gx * GRID, y: gy * GRID, width: 1, height: 1 });
