// #4270: the seeded quest plan of a generated dungeon. A pure leaf (imports only prng.mjs): `buildQuestPlan` turns the run's final seed and its room
// list into the plan stored once in run state (`state.quests`); nothing here reads the model, the canvas or the settings. The plan has its OWN seeded
// stream (`<seed>:quests`), so the rooms of an existing seed are untouched.
import { splitmix32, seedFromString, shuffle } from "./prng.mjs";

/** The salt that keeps the quest stream apart from every other stream derived from the run seed. */
export const QUEST_SALT = ":quests";

const BEAT_KINDS = new Set(["narrative", "puzzle"]);
const isReal = (room) => room && room.kind !== "safe_entry" && room.kind !== "safe_rest";
const pick = (list, rand, fallback) => (Array.isArray(list) && list.length ? list[Math.floor(rand() * list.length)] : fallback);

/** The goal types a room can host: the seeded pick runs over these (combat: a named foe; an `ally` narrative room: an ally; a puzzle room: a puzzle; any of them: an item). */
export function sideTypesFor(room, archetypeOf = () => null) {
  if (room.kind === "combat") return ["foe", "item"];
  if (room.kind === "narrative") return archetypeOf(room.setpieceId) === "ally" ? ["ally", "item"] : ["item"];
  if (room.kind === "puzzle") return ["puzzle", "item"];
  return ["item"];
}

/**
 * The quest plan for a run, or null (a scratch run, or fewer than 2 real rooms). `rooms` is the run's room array (`{ id, kind, isGoal, setpieceId }`), `hiddenRooms`
 * the ids of rooms the layout hides, `setpieceArchetypes` maps a setpiece id to its archetype (an `ally` narrative room can host an ally goal), `templates` the
 * reviewed text (data/quest-templates.json). Shape: `{ version: 1, main: { title, giver, story, beats: [{ id, roomId, text, gathered }], rewardPaid } | null,
 * side: [{ id, type, roomId, text, done, paidGp }] }`. Deterministic for a seed; its text is a pure function of the structure and the stream.
 */
export function buildQuestPlan({ seed, rooms, hiddenRooms = [], layoutPositionByRoomId = null, setpieceArchetypes = {}, templates = {}, scratch = false } = {}) {
  // The run's `rooms` is an object keyed by room id once the layout is chosen (an array before); both are read.
  const list = Array.isArray(rooms) ? rooms : rooms && typeof rooms === "object" ? Object.values(rooms) : null;
  if (scratch || !list || seed === undefined || seed === null) return null;
  const hidden = new Set(hiddenRooms ?? []);
  const real = list.filter((r) => isReal(r) && !hidden.has(r.id));
  if (real.length < 2) return null;
  const rand = splitmix32(seedFromString(`${seed}${QUEST_SALT}`));
  // Dungeon order: by the layout's rank then column when it is known, else the order the rooms are listed in.
  const posKey = (r, i) => { const p = layoutPositionByRoomId?.[r.id]; return p ? [p.rank ?? 0, p.col ?? 0, i] : [0, 0, i]; };
  const keys = new Map(list.map((r, i) => [r.id, posKey(r, i)]));
  const orderOf = { get: (id) => { const [a, b, c] = keys.get(id) ?? [0, 0, 0]; return a * 1e6 + b * 1e3 + c; } };
  const inOrder = (list) => list.slice().sort((a, b) => orderOf.get(a.id) - orderOf.get(b.id));
  const archetypeOf = (id) => setpieceArchetypes?.[id] ?? null;

  // The main quest: 3 beats (4 when there are 5 or more narrative and puzzle rooms and the roll says so), each on a distinct one; fewer rooms bind fewer beats.
  const beatRooms = real.filter((r) => !r.isGoal && BEAT_KINDS.has(r.kind) && !hidden.has(r.id));
  const roll = rand();
  const beatCount = beatRooms.length < 5 ? Math.min(3, beatRooms.length) : roll < 0.5 ? 3 : 4;
  const title = pick(templates.titles, rand, "A Quest");
  const giver = pick(templates.givers, rand, "a stranger");
  const story = pick(templates.stories, rand, "Explore the dungeon and learn what it hides.");
  const beatPool = Array.isArray(templates.beats) ? shuffle(templates.beats, rand) : [];
  const chosen = inOrder(shuffle(beatRooms, rand).slice(0, beatCount));
  const main = beatCount > 0
    ? {
        title, giver, story,
        beats: chosen.map((room, i) => ({ id: `beat-${i}`, roomId: room.id, text: beatPool.length ? beatPool[i % beatPool.length] : "You find a clue.", gathered: false })),
        rewardPaid: false,
      }
    : null;

  // Side quests: floor(real rooms / 4), none below 4 rooms, each on its own non-boss, non-entry, non-rest, non-hidden room.
  const sideCount = Math.floor(real.length / 4);
  const sideRooms = inOrder(shuffle(real.filter((r) => !r.isGoal && !hidden.has(r.id)), rand).slice(0, sideCount));
  const side = sideRooms.map((room, i) => {
    const type = pick(sideTypesFor(room, archetypeOf), rand, "item");
    return { id: `side-${i}`, type, roomId: room.id, text: pick(templates.side?.[type], rand, "Finish what was started here."), done: false, paidGp: null };
  });
  return { version: 1, main, side };
}

/** `{ quests }` for a run's state, or `{}` (a scratch run, or too small): what startDungeonRun spreads into the persisted state once the final layout is known. */
export function questStateFields(args) {
  const quests = buildQuestPlan(args);
  return quests ? { quests } : {};
}

/**
 * #4270: the pure reducer. `event` is one of `{ type: "roomResolved", roomId, succeeded, kind? }`, `{ type: "foeDefeated", roomId, tokenId? }`,
 * `{ type: "puzzleSolved" | "trapDisarmed", roomId }`, `{ type: "itemTaken", roomId, itemId? }` or `{ type: "bossDefeated" }`. Returns
 * `{ quests, changes }`: `changes` lists what this event newly completed (`{ kind: "beat" | "side", id }`, or `{ kind: "main", id: "boss" }` when the boss
 * fell and the main reward is still unpaid); a repeated event, a failed room, an unrelated room or no plan changes nothing (`quests` is then the input,
 * the same reference). Never mutates its input. The plan's text is never read.
 */
export function recordQuestEvent(quests, event) {
  const none = { quests, changes: [] };
  if (!quests || typeof quests !== "object" || !event || typeof event !== "object") return none;
  const changes = [];
  const beats = quests.main?.beats ?? [];
  const side = Array.isArray(quests.side) ? quests.side : [];
  const beatIds = new Set();
  const sideIds = new Set();
  const gather = (roomId) => { for (const b of beats) if (b.roomId === roomId && !b.gathered) beatIds.add(b.id); };
  const finish = (roomId, types) => { for (const s of side) if (s.roomId === roomId && !s.done && types.includes(s.type)) sideIds.add(s.id); };
  switch (event.type) {
    case "roomResolved":
      if (event.succeeded !== true) return none;
      gather(event.roomId);
      finish(event.roomId, event.kind === "treasure" ? ["ally", "puzzle"] : ["ally", "puzzle", "item"]); // a treasure room's item is taken by claiming it
      break;
    case "puzzleSolved":
    case "trapDisarmed":
      gather(event.roomId);
      finish(event.roomId, ["puzzle"]);
      break;
    case "foeDefeated":
      finish(event.roomId, ["foe"]);
      break;
    case "itemTaken":
      finish(event.roomId, ["item"]);
      break;
    case "bossDefeated":
      return quests.main && !quests.main.rewardPaid ? { quests, changes: [{ kind: "main", id: "boss" }] } : none;
    default:
      return none;
  }
  if (!beatIds.size && !sideIds.size) return none;
  const next = {
    ...quests,
    ...(beatIds.size ? { main: { ...quests.main, beats: beats.map((b) => (beatIds.has(b.id) ? { ...b, gathered: true } : b)) } } : {}),
    ...(sideIds.size ? { side: side.map((s) => (sideIds.has(s.id) ? { ...s, done: true } : s)) } : {}),
  };
  for (const b of beats) if (beatIds.has(b.id)) changes.push({ kind: "beat", id: b.id });
  for (const s of side) if (sideIds.has(s.id)) changes.push({ kind: "side", id: s.id });
  return { quests: next, changes };
}

const wholeGp = (n) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

/**
 * #4270: the main quest's extra reward, paid in the boss room once the boss is defeated: the full treasure-table gp at the BOSS room's depth (`lootGp` is
 * `lootGpForTreasureRoom` in production) times `beatsGathered / beatsTotal`, rounded down to a whole gp; nothing at 0 beats. Module-controlled: the model never sets it.
 */
export function mainRewardGp({ partyLevel, rank, maxRank, beatsGathered, beatsTotal, lootGp }) {
  if (!(beatsTotal > 0) || !(beatsGathered > 0)) return 0;
  const full = wholeGp(lootGp({ partyLevel, rank, maxRank, isGoal: true }));
  return Math.floor((full * Math.min(beatsGathered, beatsTotal)) / beatsTotal);
}

/** #4270: a side quest's reward, paid on completion and never reduced: half the treasure-table gp at that room's own depth, rounded down, at least 1 gp. */
export function sideRewardGp({ partyLevel, rank, maxRank, lootGp }) {
  return Math.max(1, Math.floor(wholeGp(lootGp({ partyLevel, rank, maxRank, isGoal: false })) / 2));
}

const EMPTY_VIEW = () => ({ main: null, side: [], any: false });

/**
 * #4270: what the tracker shows every player. Only what the party has found: a beat's clue text once its room has been entered or resolved, a side quest's goal
 * once its room is found (an undiscovered one is just `{ rumour: true }`). No room ids, quest ids, gp figures or giver: the view carries text and flags only.
 * `foundRoomIds` = rooms entered or resolved.
 */
export function questPanelView(quests, { foundRoomIds = [] } = {}) {
  if (!quests || (!quests.main && !quests.side?.length)) return EMPTY_VIEW();
  const found = new Set(foundRoomIds);
  const main = quests.main
    ? {
        title: quests.main.title,
        gatheredCount: quests.main.beats.filter((b) => b.gathered).length,
        total: quests.main.beats.length,
        beats: quests.main.beats.map((b) => ({ text: b.gathered || found.has(b.roomId) ? b.text : null, gathered: !!b.gathered })),
      }
    : null;
  const side = (quests.side ?? []).map((s) => (found.has(s.roomId) ? { text: s.text, done: !!s.done } : { rumour: true }));
  return { main, side, any: !!main || side.length > 0 };
}

/**
 * #4270: the tracker context's quest fields from the stored run: `quests` (the panel view over the rooms in `history` plus the current one) and `objective`
 * (the narrative objective when one is set, otherwise the main quest's title so the objective line shows the quest; null without either).
 */
export function questTrackerContext(state) {
  const found = [...(state?.history ?? []).map((h) => h.roomId), state?.currentRoomId].filter(Boolean);
  const quests = questPanelView(state?.quests, { foundRoomIds: found });
  return { quests, objective: state?.objective ?? state?.quests?.main?.title ?? null };
}

/**
 * #4270: public chat cards for saved quest changes (`{ kind: "beat" | "side", id }` or `{ kind: "given" }`): `[{ html }]`. Public-safe by construction: a card
 * carries only text the party has earned (the gathered clue, the completed goal, the given quest), never a room id, id or gp figure. The reward has its own
 * card, posted with the payment. `format(key, data)` and `escape(text)` are injected (`game.i18n.format`, `foundry.utils.escapeHTML`).
 */
export function questCards(changes, quests, { format, escape }) {
  const cards = [];
  const card = (key, data) => cards.push({ html: `<div class="pf2edc-quest-card"><p>${format(key, data)}</p></div>` });
  for (const change of changes ?? []) {
    if (change.kind === "given" && quests?.main) {
      card("PF2EDC.Dungeon.Quest.Given", { title: escape(quests.main.title), giver: escape(quests.main.giver), story: escape(quests.main.story) });
    } else if (change.kind === "beat") {
      const beat = quests?.main?.beats.find((b) => b.id === change.id);
      if (beat) card("PF2EDC.Dungeon.Quest.BeatGathered", { text: escape(beat.text), gathered: quests.main.beats.filter((b) => b.gathered).length, total: quests.main.beats.length });
    } else if (change.kind === "side") {
      const side = quests?.side?.find((s) => s.id === change.id);
      if (side) card("PF2EDC.Dungeon.Quest.SideComplete", { text: escape(side.text) });
    }
  }
  return cards;
}
