// #4270: pays the quest rewards. The amounts are pure (quests.mjs `mainRewardGp` / `sideRewardGp`, from the existing depth-scaled treasure table); this module moves
// the coins once: the claim is recorded in the plan BEFORE the coins move (so a second call, a double boss-defeat or a reload pays nothing), and a failed payment
// releases the claim so it can retry. The module decides the amounts; the model never does. Never throws.
import { getRunState, patchQuests } from "./dungeon-runner.mjs";
import { postQuestCards } from "./quest-cards.mjs";
import { mainRewardGp, sideRewardGp } from "./quests.mjs";
import { lootGpForTreasureRoom } from "./dungeon-deck.mjs";
import { levelAdjustedPartyLevel } from "./dungeon-scene.mjs"; // the one place the run's party level is read (the #95 call-site ratchet)
import { makeFoundryApi } from "./foundry-api.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const realDeps = () => ({
  lootGp: lootGpForTreasureRoom,
  partyLevel: (state) => levelAdjustedPartyLevel(state),
  addCoins: async (gp) => {
    const party = game.actors?.party;
    if (!party) throw new Error("no party actor to pay");
    await makeFoundryApi().addCoins(party.id, { gp });
  },
  post: async (content) => { await ChatMessage.create({ content }); },
});

/** The card is the announcement, not the payment: a failure to post it is logged and the coins stay paid. */
async function announce(d, key, data) {
  try {
    await d.post(game.i18n.format(key, data));
  } catch (err) {
    console.error(`${MODULE_ID} | #4270: the quest reward card failed:`, err?.message ?? err);
  }
}

const claim = (sceneId, settingsRef, fn) => patchQuests(sceneId, fn, settingsRef ? { settingsRef } : undefined);

async function payOne(sceneId, change, d) {
  const state = getRunState(sceneId, d.settingsRef ? { settingsRef: d.settingsRef } : undefined);
  const quests = state?.quests;
  if (!quests) return null;
  const depth = (roomId) => ({ rank: state.layoutPositionByRoomId?.[roomId]?.rank ?? 0, maxRank: state.maxRank ?? 0 });
  const partyLevel = await d.partyLevel(state);
  if (change.kind === "side") {
    const quest = quests.side?.find((s) => s.id === change.id);
    if (!quest?.done || quest.paidGp !== null) return null;
    const gp = sideRewardGp({ partyLevel, ...depth(quest.roomId), lootGp: d.lootGp });
    const claimed = await claim(sceneId, d.settingsRef, (q) => {
      const s = q.side.find((x) => x.id === change.id);
      return s && s.done && s.paidGp === null ? { ...q, side: q.side.map((x) => (x.id === change.id ? { ...x, paidGp: gp } : x)) } : q;
    });
    if (!claimed) return null;
    try {
      await d.addCoins(gp);
    } catch (err) {
      await claim(sceneId, d.settingsRef, (q) => ({ ...q, side: q.side.map((x) => (x.id === change.id ? { ...x, paidGp: null } : x)) }));
      throw err;
    }
    await announce(d, "PF2EDC.Dungeon.Quest.SideRewardPaid", { gp, text: quest.text });
    return { kind: "side", id: change.id, gp };
  }
  if (change.kind === "main") {
    if (!quests.main || quests.main.rewardPaid) return null;
    const goal = Object.values(state.rooms ?? {}).find((r) => r.isGoal) ?? (Array.isArray(state.rooms) ? state.rooms.find((r) => r.isGoal) : null);
    const gathered = quests.main.beats.filter((b) => b.gathered).length;
    const gp = mainRewardGp({ partyLevel, ...depth(goal?.id), beatsGathered: gathered, beatsTotal: quests.main.beats.length, lootGp: d.lootGp });
    const claimed = await claim(sceneId, d.settingsRef, (q) => (q.main && !q.main.rewardPaid ? { ...q, main: { ...q.main, rewardPaid: true } } : q));
    if (!claimed || gp <= 0) return null; // nothing gathered: nothing extra, and the claim stays so it is never offered again
    try {
      await d.addCoins(gp);
    } catch (err) {
      await claim(sceneId, d.settingsRef, (q) => ({ ...q, main: { ...q.main, rewardPaid: false } }));
      throw err;
    }
    await announce(d, "PF2EDC.Dungeon.Quest.MainRewardPaid", { gp, title: quests.main.title, gathered, total: quests.main.beats.length });
    return { kind: "main", id: change.id, gp };
  }
  return null;
}

/**
 * Pays the rewards named by `changes` (`{ kind: "side", id }` for a completed side quest, `{ kind: "main", id: "boss" }` when the boss fell) and returns what was paid
 * (`[{ kind, id, gp }]`). Each is paid once. `deps` (tests): `{ settingsRef, lootGp, partyLevel(state), addCoins(gp), post(html) }`.
 */
export async function payQuestRewards(sceneId, changes, deps = {}) {
  const d = { ...realDeps(), ...deps };
  const paid = [];
  for (const change of changes ?? []) {
    try {
      const r = await payOne(sceneId, change, d);
      if (r) paid.push(r);
    } catch (err) {
      console.error(`${MODULE_ID} | #4270: paying a quest reward failed (it stays unpaid):`, err?.message ?? err);
    }
  }
  return paid;
}

/** The handler module.mjs registers with `setQuestChangeHandler`: pays what the saved changes earned, then posts the clue and side-quest cards. */
export async function handleQuestChanges(sceneId, changes, deps = {}) {
  const paid = await payQuestRewards(sceneId, changes, deps);
  const quests = getRunState(sceneId, deps.settingsRef ? { settingsRef: deps.settingsRef } : undefined)?.quests;
  await postQuestCards(changes, quests, deps.postCard ? { post: deps.postCard } : undefined);
  return paid;
}
