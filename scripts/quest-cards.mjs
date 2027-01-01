// #4270: posts the public quest chat cards (the quest given at the start, a clue gathered, a side quest done). The wording comes from `questCards` (quests.mjs);
// this only delivers it, once per card, and never throws: a card that fails to post is logged and the run carries on.
import { questCards } from "./quests.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";

const realPost = (html) => ChatMessage.create({ content: html });

async function postAll(cards, post) {
  for (const { html } of cards) {
    try {
      await post(html);
    } catch (err) {
      console.error(`${MODULE_ID} | #4270: a quest card failed to post:`, err?.message ?? err);
    }
  }
}

const helpers = () => ({ format: (k, d) => game.i18n.format(k, d), escape: (s) => foundry.utils.escapeHTML(String(s ?? "")) });

export async function postQuestCards(changes, quests, { post = realPost } = {}) {
  try {
    await postAll(questCards(changes, quests, helpers()), post);
  } catch (err) {
    console.error(`${MODULE_ID} | #4270: building the quest cards failed:`, err?.message ?? err);
  }
}

/** The card that gives the main quest at the start of a run (nothing for a run without one). */
export const postQuestGiven = (quests, opts) => (quests?.main ? postQuestCards([{ kind: "given" }], quests, opts) : Promise.resolve());
