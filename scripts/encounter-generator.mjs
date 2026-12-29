/**
 * GM-facing orchestration for "Generate Encounter" — dialog-driven,
 * modelled on scene-divination.mjs's direct-call style rather than the
 * card-effects plan/replay system. That machinery exists to make a single,
 * irreversible draw from the shared depleting play deck previewable; this
 * generator never touches that deck.
 * #93: the dealt roster is always accepted outright — there is no
 * Accept/Reroll preview step (see generateEncounter below).
 */
import { makeFoundryApi } from "./foundry-api.mjs";
import { buildEncounterDeck, dealEncounter } from "./encounter-deck.mjs";
import { getGenerator } from "./generator-registry.mjs";
import {
  loadCreatureArt,
  loadCreatureActivity,
  loadCreatureEnvironments,
  loadEncounterMaps,
} from "./data-loader.mjs";
import {
  buildEnvironmentLookup,
  normalizeEnvironmentList,
  roomTerrainFor,
} from "./environments.mjs";
import { withRoomTerrain } from "./npc-ambush.mjs";
import {
  chooseSceneMap,
  planForceEnvironments,
  chooseEdges,
  edgeStrip,
} from "./encounter-maps.mjs";
import {
  createEncounterScene,
  enterEncounterScene,
  returnFromEncounterScene,
} from "./encounter-scene.mjs";
import { repairTokenLevels } from "./scene-level.mjs";
import { pairGuardians } from "./guardian-pairing.mjs"; // #2012
import { setGeneratedFormFlags } from "./generated-form-flags.mjs"; // #2181
import { weigherForNow, isTimeOfDayEnabled } from "./time-of-day.mjs";
import { findCreatureArt } from "./creature-art.mjs";
import { creatureArtUrl } from "./art-module.mjs";
import {
  startCombatForEncounterId,
  stageCombatForEncounterId,
} from "./dungeon-combat.mjs";
import { chooseCoverItemTypes } from "./cover-items.mjs";
import { depthBiasForDifficultyTier, xpBudget, xpCeilingTierForDepth, xpFor } from "./encounter-roster.mjs";
import { normalizePins, pinnedXp, fillerCap, mergePinsIntoRoster } from "./encounter-pins.mjs";
import { chooseEncounterForces } from "./encounter-forces-dialog.mjs";
import { normalizeParticipants, subsetMembers } from "./encounter-participants.mjs"; // #3078
import { isEmptyLoot, normalizeLoot } from "./encounter-loot.mjs"; // #1562
import {
  splitBudget,
  validateShares,
  perForceCaps,
  combinedBudget,
  tierForTotal,
  normalizeBudgetMode,
  TIERS,
} from "./force-budget.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

function freshSeed() {
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/** #1083/#1328: distinct Dynamic Token Ring colors, one per force (wraps). */
export const FORCE_RING_COLORS = [
  "#ff6b6b",
  "#4dabf7",
  "#69db7c",
  "#ffd43b",
  "#da77f2",
  "#ffa94d",
];
export const forceRingColor = (index) =>
  FORCE_RING_COLORS[index % FORCE_RING_COLORS.length];

// #1225: mirrors force-hostility's RETALIATIONS (kept local to avoid a new import edge).
const RETALIATION_MODES = ["force", "attackerOnly", "victimOnly"];

/**
 * #1083: the combat forces table for the surviving forces. #1443: an allied
 * force (spawned friendly) gets `allied: true` and `flipped`, the tokens created
 * for it (`flippedByForce[forceId]`, tokenId -> original disposition -1) so the
 * mid-combat editor can restore them later.
 */
export function buildForceTable(forces, flippedByForce = {}) {
  return Object.fromEntries(
    forces.map((f) => [
      f.id,
      {
        hostility: f.hostility,
        hostileTo: [],
        retaliation: RETALIATION_MODES.includes(f.retaliation) ? f.retaliation : "force",
        ...(f.allied === true ? { allied: true, flipped: { ...(flippedByForce[f.id] ?? {}) } } : {}),
        // #2208: the force's own loot list, paid when the whole force is defeated; omitted when empty.
        ...(f.loot && !isEmptyLoot(f.loot) ? { loot: normalizeLoot(f.loot) } : {}),
      },
    ]),
  );
}

const NEAR_PARTY_OFFSETS = [
  { dx: 0, dy: 0 },
  { dx: 4, dy: 0 },
  { dx: -4, dy: 0 },
  { dx: 0, dy: 4 },
  { dx: 0, dy: -4 },
  { dx: 4, dy: 4 },
];

async function postEncounterChatCard(api, roster, force = null, extra = null) {
  const content = await renderTemplate(
    `modules/${MODULE_ID}/templates/encounter-chat.hbs`,
    force ? { roster, force, ...(extra ?? {}) } : { roster },
  );
  await api.postChatCard({ content, whisperGM: true });
}

/** The party member (by actor id) whose token is on the current scene, to place the encounter near. */
function findFocusActorId(partyMembers) {
  const onScene = new Set(
    (canvas.tokens?.placeables ?? []).map((t) => t.actor?.id).filter(Boolean),
  );
  return (
    partyMembers.find((m) => onScene.has(m.id))?.id ??
    partyMembers[0]?.id ??
    null
  );
}

/** Full module-relative art URL for a creature-art.json filename, or null. */
function resolveArt(creatureArt, ref) {
  const filename = findCreatureArt(creatureArt, ref);
  return filename ? creatureArtUrl(filename, game) : null;
}

/** extraFlags minus the per-force identity keys (non-force flags are kept). */
function friendFlags(extraFlags) {
  const mod = extraFlags?.[MODULE_ID];
  if (!mod) return extraFlags;
  const { forceId, forceName, originalName, ...rest } = mod;
  return { ...extraFlags, [MODULE_ID]: rest };
}

async function spawnEncounterTokens(
  api,
  roster,
  partyMembers,
  {
    originArea = null,
    forceHidden = false,
    extraFlags = null,
    creatureArt = [],
    // #1083: per-force spawn options. placementArea (a region) is separate
    // from originArea so it never triggers the dungeon-room branches.
    placementArea = null,
    // #1296: scene encounters place the Friend (an ally) in the party strip.
    friendArea = null,
    originOffsetCells = null,
    ringColor = null,
    nameSuffix = null,
    // #1443: an allied force's creatures are created friendly (disposition 1:
    // spawnCreatures sets the party alliance and skips loot/ambush for them).
    allied = false,
    // #2012: the scene the tokens were placed on (pairGuardians reads them back from it).
    scene = null,
  } = {},
) {
  const foeDisposition = allied ? 1 : -1;
  const spawned = [];
  const nearActorId = findFocusActorId(partyMembers);
  const place = (hidden) => ({
    nearActorId,
    originArea: placementArea ?? originArea,
    extraFlags,
    hidden: hidden || forceHidden,
    ...(originOffsetCells ? { originOffsetCells } : {}),
    ...(ringColor ? { ringColor } : {}),
    ...(nameSuffix ? { nameSuffix } : {}),
  });
  const withArt = (e) => ({ ...e, imgFallback: resolveArt(creatureArt, e) });

  if (roster.foes.length) {
    const entries = roster.foes
      .flatMap((f) => Array(f.count ?? 1).fill({ pack: f.pack, id: f.id }))
      .map(withArt);
    spawned.push(...((await api.spawnCreatures(entries, { ...place(false), disposition: foeDisposition })) ?? []));
  }
  if (roster.friend) {
    const entries = [
      withArt({ pack: roster.friend.pack, id: roster.friend.id }),
    ];
    // #1083: the Friend is the party's ally, never a member of the force --
    // no forceId/forceName flags, ring or name suffix.
    const placement = { ...place(false), extraFlags: friendFlags(extraFlags) };
    if (friendArea) placement.originArea = friendArea;
    delete placement.ringColor;
    delete placement.nameSuffix;
    const [spawned] =
      (await api.spawnCreatures(entries, {
        ...placement,
        disposition: 1,
      })) ?? [];
    // #810: a Friend spawned hidden (full dungeon pregeneration, #93) is
    // announced later, when its room is revealed (dungeon-scene.mjs's
    // revealSlotTokens), not here -- that would spoil every ally in the
    // dungeon at once. A non-hidden Friend (standalone macro) is still
    // announced immediately.
    if (spawned && !placement.hidden) {
      await api.postChatCard({
        content: game.i18n.format("PF2EDC.Encounter.FriendAnnounceChat", {
          name: spawned.name,
        }),
      });
    }
  }
  if (roster.twins) {
    const entries = roster.twins.map((t) =>
      withArt({ pack: t.pack, id: t.id }),
    );
    spawned.push(...((await api.spawnCreatures(entries, { ...place(false), disposition: foeDisposition })) ?? []));
  }
  if (roster.lurker) {
    // Hidden: the book has the lurker ambush once the party is distracted, not
    // stand revealed on the table from the moment the encounter is generated.
    const entries = [
      withArt({ pack: roster.lurker.pack, id: roster.lurker.id }),
    ];
    spawned.push(...((await api.spawnCreatures(entries, { ...place(true), disposition: foeDisposition })) ?? []));
  }
  await pairGuardians(scene, spawned); // #2012: a generated Chakanaj / Tattoo / Thorn Guardian starts bonded to its group (never throws)
  await setGeneratedFormFlags(scene, spawned, { seed: extraFlags?.[MODULE_ID]?.encounterId ?? extraFlags?.[MODULE_ID]?.dungeonSlot ?? "" }); // #2181: a generated Barghest gets its goblinoid form, once (never throws)
  return spawned;
}

/**
 * #1083: bounding rectangle of a Foundry region's shapes (rectangle x/y/
 * width/height, ellipse/circle centre + radii, polygon flat points), or null.
 */
export function regionBoundsFromShapes(shapes) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  const add = (x1, y1, x2, y2) => {
    if (![x1, y1, x2, y2].every(Number.isFinite)) return;
    minX = Math.min(minX, x1);
    minY = Math.min(minY, y1);
    maxX = Math.max(maxX, x2);
    maxY = Math.max(maxY, y2);
  };
  for (const sh of Array.isArray(shapes) ? shapes : []) {
    if (!sh) continue;
    if (sh.type === "rectangle") {
      add(sh.x, sh.y, sh.x + sh.width, sh.y + sh.height);
    } else if (sh.type === "ellipse") {
      add(sh.x - sh.radiusX, sh.y - sh.radiusY, sh.x + sh.radiusX, sh.y + sh.radiusY);
    } else if (sh.type === "circle") {
      add(sh.x - sh.radius, sh.y - sh.radius, sh.x + sh.radius, sh.y + sh.radius);
    } else if (sh.type === "polygon" && Array.isArray(sh.points)) {
      for (let i = 0; i + 1 < sh.points.length; i += 2) {
        add(sh.points[i], sh.points[i + 1], sh.points[i], sh.points[i + 1]);
      }
    }
  }
  return Number.isFinite(minX)
    ? { x: minX, y: minY, width: maxX - minX, height: maxY - minY }
    : null;
}

function regionArea(scene, regionId) {
  const region = scene.regions?.get?.(regionId);
  const b = region?.bounds;
  if (b && [b.x, b.y, b.width, b.height].every(Number.isFinite)) {
    return { x: b.x, y: b.y, width: b.width, height: b.height };
  }
  const shapes = region?.shapes;
  return regionBoundsFromShapes(shapes ? Array.from(shapes) : null);
}

const FILTER_NAMES = [
  ["levelRange", (f) => f.levelOffsetMin != null || f.levelOffsetMax != null],
  ["rarity", (f) => !!f.rarity],
  ["environment", (f) => f.environments?.length > 0],
];

/** #1083: the multi-force generate/spawn path (stand-alone macro only). */
async function generateForces({
  chosen,
  scene,
  api,
  creatureArt,
  partyLevel,
  partyMembers,
  partySize,
  participants = null,
  originArea,
  forceHidden,
  extraFlags,
  levelOffsetBias,
  locationTag,
  isBoss,
}) {
  const { difficulty, forces } = chosen;
  // #1443: a build with no opposition at all is not a fight.
  if (forces.length > 0 && forces.every((f) => f.allied === true)) {
    ui.notifications.warn(game.i18n.localize("PF2EDC.Encounter.ForceAllAllied"));
    return;
  }
  const sceneOpts = chosen.scene?.enabled ? chosen.scene : null;
  // #1226: "perForce" gives every force its own tier budget and skips the
  // shares gate (shares stay in the data, unused); anything else is "split".
  const perForce = normalizeBudgetMode(chosen.budgetMode) === "perForce";
  const shares = forces.map((f) => f.share);
  let caps;
  if (perForce) {
    caps = perForceCaps(forces.map((f) => f.tier), partySize);
  } else {
    const check = validateShares(shares);
    if (!check.ok) {
      ui.notifications.warn(
        game.i18n.format("PF2EDC.Encounter.ForceSharesInvalid", { total: check.total }),
      );
      return;
    }
    caps = splitBudget(xpBudget(difficulty, partySize), shares);
  }
  const capFor = (i) => caps[i]; // #1222 subtracts pinned XP from this per force
  const seed = freshSeed();
  const deckSlots = buildEncounterDeck({ seed });

  // #1296: choose the battle map first (nothing is created yet) so a failure
  // leaves no scene behind and the chosen Environment can steer force 1.
  let chosenMap = null;
  if (sceneOpts) {
    chosenMap = chooseSceneMap({
      catalogue: await loadEncounterMaps(),
      environments: chosen.environments,
      mapId: sceneOpts.mapId || null,
      seed: `${seed}-scene`,
    });
    if (!chosenMap) {
      ui.notifications.warn(game.i18n.localize("PF2EDC.Encounter.NoMapsAvailable"));
      return;
    }
  }
  const forceEnvs = planForceEnvironments({
    tickedEnvironments: chosen.environments,
    sceneEnvironment: chosenMap?.environment ?? null,
    forceOverrides: forces.map((f) => f.filters?.environments ?? []),
  });

  const survivors = [];
  for (const [i, force] of forces.entries()) {
    const seedI = `${seed}-${force.id}`;
    const dealt = dealEncounter(deckSlots, { seed: seedI, partySize });
    const fl = force.filters ?? {};
    const forceEnv = forceEnvs[i];
    // #1222: pinned creatures are charged to the force's budget share; the
    // generator only fills what is left (and is skipped when nothing is).
    const pins = normalizePins(force.pinned);
    const pinXp = pinnedXp(pins, partyLevel, xpFor);
    const filler = pins.length ? fillerCap(capFor(i), pinXp) : capFor(i);
    // #1226: a perForce cap of 0 is an empty force (ForceEmpty), as in #1083.
    const skipGenerator = (pins.length > 0 && filler === 0) || (perForce && capFor(i) <= 0 && !pins.length);
    const generated = skipGenerator
      ? { foes: [], friend: null, twins: null, lurker: null, warnings: [] }
      : await getGenerator().generateEncounterRoster({
      resolved: dealt.resolved,
      api,
      partyLevel,
      traits: fl.traits ?? [],
      excludeTraits: fl.excludeTraits ?? [],
      levelOffsetMin: fl.levelOffsetMin ?? null,
      levelOffsetMax: fl.levelOffsetMax ?? null,
      rarity: fl.rarity ?? "",
      xpCapOverride: filler,
      levelOffsetBias,
      requireTrait: locationTag,
      partySize,
      isBoss,
      depthBias: null,
      ...(await environmentArgs(forceEnv, creatureArt)),
      ...(await activityArgs()),
    });
    const roster = await mergePinsIntoRoster({ ...generated }, pins, {
      resolve: ({ pack, id }) => game.packs?.get(pack)?.getDocument(id),
      partyLevel,
      cap: capFor(i),
      xpFor,
      forceName: force.name || force.id,
      format: (k, d) => game.i18n.format(k, d),
    });
    const applied = roster.appliedFilters ?? [];
    for (const [name, requested] of FILTER_NAMES) {
      if (!skipGenerator && requested({ ...fl, environments: forceEnv ?? [] }) && !applied.includes(name)) {
        roster.warnings = [
          ...(roster.warnings ?? []),
          game.i18n.format("PF2EDC.Encounter.ForceFilterUnsupported", { name }),
        ];
      }
    }
    // Only force 1 keeps the Friend/Twins/Lurker extras.
    if (i > 0) {
      roster.friend = null;
      roster.twins = null;
      roster.lurker = null;
    }
    const empty =
      !roster.foes?.length && !roster.friend && !roster.twins && !roster.lurker;
    if (empty) {
      ui.notifications.warn(
        game.i18n.format("PF2EDC.Encounter.ForceEmpty", {
          name: force.name || force.id,
        }),
      );
      continue;
    }
    survivors.push({ force, roster, index: i });
  }
  if (!survivors.length) return;

  // #1226: perForce cards state the force's tier and cap; the first card also
  // carries the advisory combined line. Split-mode cards are unchanged.
  const cardExtra = (index, force, first) => {
    if (!perForce) return null;
    const tier = TIERS.includes(force.tier) ? force.tier : "moderate";
    const cap = capFor(index);
    const tl = (t) => game.i18n.localize(`PF2EDC.Encounter.Tier.${t[0].toUpperCase()}${t.slice(1)}`);
    const extra = {
      budget: { tier, cap },
      budgetLine: game.i18n.format("PF2EDC.Encounter.BudgetRow", { name: force.name || force.id, tier: tl(tier), cap }),
    };
    if (first) {
      const total = combinedBudget(caps);
      const pos = tierForTotal(total, partySize);
      const position =
        pos === "beyond"
          ? game.i18n.format("PF2EDC.Encounter.BudgetBeyondExtreme", { n: xpBudget("extreme", partySize) })
          : pos === "under"
            ? game.i18n.localize("PF2EDC.Encounter.BudgetUnderTrivial")
            : tl(pos);
      extra.combinedLine = game.i18n.format("PF2EDC.Encounter.CombinedLine", { total, position });
    }
    return extra;
  };

  const encounterId = freshSeed();
  let spawnApi = api;
  let combatScene = scene;
  let enemyArea = null;
  let friendArea = null;
  let newScene = null;
  try {
  if (chosenMap) {
    const { map, environment } = chosenMap;
    const edges = chooseEdges({ seed: `${seed}-scene`, axis: map.axis ?? null });
    newScene = await createEncounterScene({
      map,
      originSceneId: scene.id,
      encounterId,
      environment,
      outdoorTimeLighting: isTimeOfDayEnabled(),
    });
    await enterEncounterScene(newScene);
    spawnApi = makeFoundryApi(newScene);
    combatScene = newScene;
    const strip = (edge) =>
      edgeStrip({
        edge,
        sceneWidth: newScene.width,
        sceneHeight: newScene.height,
        gridSize: newScene.grid.size,
      });
    enemyArea = strip(edges.enemy);
    friendArea = strip(edges.party);
    await spawnApi.spawnPartyTokens(partyMembers, { area: strip(edges.party) });
    // #1708: the repair in enterEncounterScene ran before any token existed;
    // check again now that the party tokens are created.
    await repairTokenLevels(newScene);
  }
  const flippedByForce = {};
  for (const { force, roster, index } of survivors) {
    const mode = force.placement?.mode ?? "nearParty";
    // Per-force region placement is ignored while a battle-map scene is created.
    const placementArea = enemyArea
      ? enemyArea
      : mode.startsWith("region:")
        ? regionArea(scene, mode.slice("region:".length))
        : null;
    if (!enemyArea && mode.startsWith("region:") && !placementArea) {
      roster.warnings = [
        ...(roster.warnings ?? []),
        game.i18n.format("PF2EDC.Encounter.ForceRegionUnresolved", {
          name: force.name || force.id,
        }),
      ];
    }
    await postEncounterChatCard(spawnApi, roster, force, cardExtra(index, force, survivors[0].index === index));
    const flags = foundry.utils.mergeObject(
      { [MODULE_ID]: { encounterId, forceId: force.id, forceName: force.name } },
      extraFlags ?? {},
      { inplace: false },
    );
    const spawnedForForce = await spawnEncounterTokens(spawnApi, roster, partyMembers, {
      scene: combatScene,
      originArea,
      forceHidden,
      // #1393: a swamp force's room supplies mud (Rise Up reads it).
      extraFlags: withRoomTerrain(flags, roomTerrainFor(forceEnvs[index])),
      creatureArt,
      placementArea,
      friendArea,
      allied: force.allied === true,
      originOffsetCells:
        placementArea ? null : NEAR_PARTY_OFFSETS[index % NEAR_PARTY_OFFSETS.length],
      ringColor: forceRingColor(index),
      nameSuffix: force.name || null,
    });
    if (force.allied === true) {
      // #1443: record the created tokens as flipped from hostile (-1).
      flippedByForce[force.id] = Object.fromEntries(
        (spawnedForForce ?? []).filter((t) => t?.tokenId).map((t) => [t.tokenId, -1]),
      );
    }
  }
  if (!originArea) {
    const forceTable = buildForceTable(survivors.map((s) => s.force), flippedByForce);
    // #1562: the GM's loot list rides with the forces; an empty list leaves the call exactly as before.
    // #3078: the chosen subset rides with the encounter; null (the whole party) leaves the call exactly as before.
    const combatOpts = {
      forces: forceTable,
      ...(chosen.loot && !isEmptyLoot(chosen.loot) ? { loot: normalizeLoot(chosen.loot) } : {}),
      ...(participants ? { participants } : {}),
    };
    if (chosenMap && sceneOpts.start !== "auto") {
      await stageCombatForEncounterId(combatScene, encounterId, combatOpts);
    } else {
      await startCombatForEncounterId(combatScene, encounterId, combatOpts);
    }
  }
  } catch (err) {
    // #1296: do not strand the party on, or leave behind, a half-built scene.
    if (newScene) await returnFromEncounterScene(newScene);
    throw err;
  }
}

// #903: the soft time-of-day bias, built per force. Empty (no key at all)
// when the setting is off, the clock unreadable, the phase dawn/dusk, or
// anything fails, so the roster call is then identical to before.
async function activityArgs() {
  try {
    const w = await weigherForNow({ loadActivity: loadCreatureActivity });
    return w.isNeutral ? {} : { activityWeight: w };
  } catch {
    return {};
  }
}

async function environmentArgs(environment, creatureArt) {
  const env = normalizeEnvironmentList(environment);
  if (env == null) return {};
  return {
    environment: env,
    environmentLookup: buildEnvironmentLookup(
      creatureArt,
      await loadCreatureEnvironments(),
    ),
  };
}

export async function generateEncounter({
  prefillTraits = [],
  prefillExcludeTraits = [],
  originArea = null,
  forceHidden = false,
  extraFlags = null,
  levelOffsetBias = 0,
  depthBias = null,
  locationTag = null,
  skipThemeDialog = false,
  scene: sceneOverride = null,
  isBoss = false,
  environment = null,
  // #95: a multi-level dungeon builds each level against its own level-adjusted
  // party level. Replaces api.partyLevel() for the roster only; XP is awarded
  // elsewhere against the real party level.
  partyLevelOverride = null,
  // #1719: initial builder values from a journal entry ({ prefill, reasons });
  // ignored when skipThemeDialog (no dialog opens).
  prefill = null,
  prefillReasons = [],
  // #4147: the creatures the plan assigned to this dungeon room (#1222 pins); only the dungeon-room path
  // (skipThemeDialog) takes them, the builder dialog has its own per-force pins.
  requiredCreatures = [],
} = {}) {
  const scene = sceneOverride ?? canvas?.scene;
  if (!scene) {
    ui.notifications.warn(game.i18n.localize("PF2EDC.Encounter.NoSceneWarning"));
    return;
  }
  if (!game.user.isGM) {
    ui.notifications.warn(game.i18n.localize("PF2EDC.Encounter.GmOnlyWarning"));
    return;
  }
  const api = makeFoundryApi(scene);
  const creatureArt = await loadCreatureArt();
  const partyLevel = partyLevelOverride ?? (await api.partyLevel());
  const wholeParty = (game.actors?.party?.members ?? []).filter(
    (m) => m.type === "character",
  );
  // #3078: the GM may leave members out in the dialog; the budget, the combatants and the spawned tokens then use the
  // subset (`participants` null = the whole party). XP and loot are untouched: every character still gets the XP.
  let partyMembers = wholeParty;
  let partySize = Math.max(1, partyMembers.length);
  let participants = null;
  if (!partyMembers.length) {
    ui.notifications.warn(game.i18n.localize("PF2EDC.Encounter.PartyTooSmall"));
  }

  // A dungeon room population already has final traits — captured once at
  // "Start Dungeon" and reused unchanged for every room (ITEM-1's own
  // design), not just a prefill suggestion — so it skips straight to
  // dealing the encounter instead of asking for the same traits again (ITEM-21).
  // The standalone "Generate Encounter" macro has no such prior
  // context, so it always shows the dialog (skipThemeDialog defaults false).
  let theme;
  if (skipThemeDialog) {
    theme = { traits: prefillTraits, excludeTraits: prefillExcludeTraits };
  } else {
    const chosen = await chooseEncounterForces({ api, scene, partySize, partyLevel, prefill, reasons: prefillReasons, members: wholeParty });
    if (!chosen || chosen === "cancel") return;
    participants = normalizeParticipants(chosen.participants, wholeParty);
    if (participants && !participants.length) {
      ui.notifications.warn(game.i18n.localize("PF2EDC.Encounter.NoParticipants"));
      return;
    }
    partyMembers = subsetMembers(wholeParty, participants);
    partySize = Math.max(1, partyMembers.length);
    if (Array.isArray(chosen.forces)) {
      return generateForces({
        chosen,
        scene,
        api,
        creatureArt,
        partyLevel,
        partyMembers,
        partySize,
        participants,
        originArea,
        forceHidden,
        extraFlags,
        levelOffsetBias,
        locationTag,
        isBoss,
      });
    }
    // A bare { traits, excludeTraits, difficulty } result: single implicit force.
    theme = chosen;
    environment = chosen.environments ?? chosen.environment ?? environment;
  }
  // #831: a dungeon room (skipThemeDialog) already supplies its own real
  // depth-based bias; the standalone macro has none, so its own dialog's
  // difficulty choice drives the identical cap mechanism instead.
  const effectiveDepthBias = skipThemeDialog
    ? depthBias
    : depthBiasForDifficultyTier(theme.difficulty);

  const seed = freshSeed();
  const deckSlots = buildEncounterDeck({ seed });
  const dealt = dealEncounter(deckSlots, { seed, partySize });
  // #93: the Accept/Reroll approval gate is removed outright — every run
  // pregenerates in bulk, and a synchronous per-room human approval can't
  // work against that. The roster generated above is always accepted.
  // #4147: required creatures are charged to this room's cap (the same cap the generator derives from depthBias and
  // partySize when it gets no override) and the generator fills only what is left; none = the call is unchanged.
  const pins = skipThemeDialog ? normalizePins(requiredCreatures) : [];
  const roomCap = xpBudget(xpCeilingTierForDepth(effectiveDepthBias), partySize);
  const filler = pins.length ? fillerCap(roomCap, pinnedXp(pins, partyLevel, xpFor)) : null;
  const generated =
    pins.length && filler === 0
      ? { foes: [], friend: null, twins: null, lurker: null, warnings: [] }
      : await getGenerator().generateEncounterRoster({
          resolved: dealt.resolved,
          api,
          partyLevel,
          traits: theme.traits,
          excludeTraits: theme.excludeTraits,
          levelOffsetBias,
          requireTrait: locationTag,
          partySize,
          isBoss,
          depthBias: effectiveDepthBias,
          ...(pins.length ? { xpCapOverride: filler } : {}),
          // #1272: only a run with an environment loads the lookup and passes it,
          // so the no-environment call is identical to before.
          ...(await environmentArgs(environment, creatureArt)),
          ...(await activityArgs()),
        });
  const roster = pins.length
    ? await mergePinsIntoRoster({ ...generated }, pins, {
        resolve: ({ pack, id }) => game.packs?.get(pack)?.getDocument(id),
        partyLevel,
        cap: roomCap,
        xpFor,
        forceName: extraFlags?.[MODULE_ID]?.dungeonSlot ?? scene?.name ?? "", // #4147: the room id reads in the existing "Force \"{name}\"" message
        format: (k, d) => game.i18n.format(k, d),
      })
    : generated;

  await postEncounterChatCard(api, roster);
  // Every spawned token carries an encounterId flag alongside whatever the
  // caller already asked for (a dungeon room's own dungeonSlot flag, say) —
  // ITEM-6's Combat wiring needs a way to find "this encounter's tokens"
  // that works even outside a dungeon room, where there's no slot at all.
  const encounterId = freshSeed();
  const flags = foundry.utils.mergeObject(
    { [MODULE_ID]: { encounterId } },
    extraFlags ?? {},
    { inplace: false },
  );
  await spawnEncounterTokens(api, roster, partyMembers, {
    scene,
    originArea,
    forceHidden,
    // #1393: a swamp room supplies mud (cover items keep the plain flags).
    extraFlags: withRoomTerrain(flags, roomTerrainFor(environment)),
    creatureArt,
  });
  // Cover (#96) only makes sense for a bounded room, not the standalone
  // macro's unbounded "wherever the party happens to be" placement — same
  // originArea-gated split spawnCreatures itself already draws below. Seeded
  // off this encounter's own seed, so the same accepted encounter always
  // gets the same cover if ever regenerated from its own seed.
  if (originArea) {
    const coverTypes = chooseCoverItemTypes(seed);
    if (coverTypes.length)
      await api.spawnCoverItems(coverTypes, {
        originArea,
        seed,
        extraFlags: flags,
      });
  }
  // Dungeon rooms (identified by `originArea`, which only a dungeon-room
  // population call ever sets) start their own Combat later, once the room
  // is actually revealed — starting it here would leak a hidden room's fight
  // the moment it's merely built. The standalone macro has no such reveal
  // step, so it starts Combat immediately for whatever just spawned.
  if (!originArea) {
    // #1562: the bare-result path forwards a loot list the same way (the dialog result is the only source).
    const startOpts = {
      ...(theme?.loot && !isEmptyLoot(theme.loot) ? { loot: normalizeLoot(theme.loot) } : {}),
      ...(participants ? { participants } : {}), // #3078
    };
    await startCombatForEncounterId(scene, encounterId, ...(Object.keys(startOpts).length ? [startOpts] : []));
  }
}
