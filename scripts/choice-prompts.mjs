/**
 * The dialogs a card uses to ask a question.
 *
 * Shared because either side of the table may be answering: the GM resolving a
 * card, or the player whose character it landed on, prompted across a socket.
 * Both must see the same question.
 *
 * #1269 audit (GM-less Agent seat): the socket only delivers a `choice-request`
 * to the user it is addressed to (`player-choice.mjs`), so these four dialogs
 * reach the automated Agent seat only when the seat user OWNS the card being
 * resolved. Each goes through `seatDialog` so that case never waits on a
 * screen nobody reads: choose-ability / choose-option / choose-many answer the
 * first option(s) (logged); keep-one discards the other card, which is
 * destructive, so it declines with `null` instead -- the existing "no choice"
 * contract the GM-side asker already handles. Flagged for the owner; no new
 * routing to players was invented.
 */
import { seatDialog } from './agent-seat.mjs';
import { countdownHtml, startDeadlineTicker } from './dialog-deadline.mjs'; // #4376

const ABILITIES = [
  ['str', 'Strength'], ['dex', 'Dexterity'], ['con', 'Constitution'],
  ['int', 'Intelligence'], ['wis', 'Wisdom'], ['cha', 'Charisma']
];

/**
 * #4376: the countdown line a player's choice dialog shows when the asking GM sent a deadline (`askPlayer`'s one deadline, so the
 * figure and the GM's timeout agree). No deadline (a GM answering locally), no line. At zero the line reads "the GM decides".
 */
export function choiceCountdown(deadline) {
  if (!Number.isFinite(deadline)) return '';
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  return `<p>${countdownHtml({
    deadline,
    label: game.i18n.localize('PF2EDC.Countdown.Label'),
    zeroLabel: game.i18n.localize('PF2EDC.Countdown.ZeroChoice'),
    esc
  })}</p>`;
}

/** #4376: starts the shared ticker once the dialog is on screen, after the dialog's own `render` work. */
function renderWithCountdown(deadline, own) {
  return (event, dialog) => {
    own?.(event, dialog);
    if (Number.isFinite(deadline)) startDeadlineTicker();
  };
}

export async function promptChooseAbility(card, delta, { deadline } = {}) {
  const options = ABILITIES
    .map(([k, label]) => `<option value="${k}">${label}</option>`).join('');
  return seatDialog({
    window: { title: card.name },
    content: `
      <form>
        ${choiceCountdown(deadline)}<p>${game.i18n.format('PF2EDC.GM.ChooseAbility.Prompt', { delta })}</p>
        <div class="form-group">
          <label>${game.i18n.localize('PF2EDC.GM.ChooseAbility.Label')}</label>
          <select name="ability" style="width:100%;">${options}</select>
        </div>
      </form>`,
    buttons: [
      {
        action: 'apply',
        label: game.i18n.localize('PF2EDC.GM.Apply'),
        default: true,
        callback: (_e, _b, dialog) => dialog.element.querySelector('[name="ability"]').value
      },
      { action: 'cancel', label: game.i18n.localize('PF2EDC.GM.Cancel') }
    ],
    rejectClose: false,
    ...(Number.isFinite(deadline) ? { render: renderWithCountdown(deadline) } : {})
  }, { autoResult: ABILITIES[0][0] });
}

/**
 * A card that says "choose one" — which element, which hoard, XP or draws.
 * The options come from the handler, so a new choice needs no new dialog.
 */
export async function promptChooseOption(card, prompt, options, { deadline } = {}) {
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const html = options
    .map((o) => `<option value="${esc(o.value)}">${esc(o.label)}</option>`).join('');
  return seatDialog({
    window: { title: card.name },
    content: `
      <form>
        ${choiceCountdown(deadline)}<p>${esc(prompt)}</p>
        <div class="form-group">
          <select name="choice" style="width:100%;">${html}</select>
        </div>
      </form>`,
    buttons: [
      {
        action: 'pick',
        label: game.i18n.localize('PF2EDC.GM.Apply'),
        default: true,
        callback: (_e, _b, dialog) => dialog.element.querySelector('[name="choice"]').value
      },
      { action: 'cancel', label: game.i18n.localize('PF2EDC.GM.Cancel') }
    ],
    rejectClose: false,
    ...(Number.isFinite(deadline) ? { render: renderWithCountdown(deadline) } : {})
  }, { autoResult: options[0]?.value ?? null });
}


/**
 * A card that says "choose several" — Book's languages, for instance.
 *
 * One dialog rather than a run of single-choice prompts: asking eight times in
 * a row for eight languages is a worse experience than one list, and it also
 * keeps the socket round trip to a single exchange when a player is answering.
 *
 * The Apply button stays disabled until exactly the right number is ticked, so
 * an under- or over-filled answer cannot be submitted at all.
 */
export async function promptChooseMany(card, prompt, options, count, { deadline } = {}) {
  const esc = (s) => foundry.utils.escapeHTML?.(String(s)) ?? String(s);
  const boxes = options.map((o) => `
    <label style="display:block;padding:1px 0;">
      <input type="checkbox" name="pick" value="${esc(o.value)}"> ${esc(o.label)}
    </label>`).join('');

  return seatDialog({
    window: { title: card.name },
    position: { width: 420 },
    content: `
      <form>
        ${choiceCountdown(deadline)}<p>${esc(prompt)}</p>
        <p class="hint" data-counter>Chosen 0 of ${count}.</p>
        <div style="max-height:320px;overflow-y:auto;border:1px solid var(--color-border-light-2);padding:4px;">
          ${boxes}
        </div>
      </form>`,
    buttons: [
      {
        action: 'pick',
        label: game.i18n.localize('PF2EDC.GM.Apply'),
        default: true,
        callback: (_e, _b, dialog) => Array.from(
          dialog.element.querySelectorAll('[name="pick"]:checked')).map((i) => i.value)
      },
      { action: 'cancel', label: game.i18n.localize('PF2EDC.GM.Cancel') }
    ],
    rejectClose: false,
    render: renderWithCountdown(deadline, (_event, dialog) => {
      const root = dialog.element ?? dialog;
      const apply = root.querySelector('button[data-action="pick"]');
      const counter = root.querySelector('[data-counter]');
      const sync = () => {
        const n = root.querySelectorAll('[name="pick"]:checked').length;
        if (counter) counter.textContent = `Chosen ${n} of ${count}.`;
        if (apply) apply.disabled = n !== count;
        // Stop the player ticking past the allowance in the first place.
        for (const box of root.querySelectorAll('[name="pick"]')) {
          box.disabled = !box.checked && n >= count;
        }
      };
      root.querySelectorAll('[name="pick"]').forEach((b) => b.addEventListener('change', sync));
      sync();
    })
  }, { autoResult: options.slice(0, count).map((o) => o.value) });
}

/**
 * Two cards face-up, side by side, each showing what it would actually do.
 *
 * Tower asks which of two cards to keep, and a name alone is not enough to
 * choose on — the point of turning them over is seeing what you are picking
 * between. Each panel carries the card's art and the outcome the planner
 * worked out for it, so the choice is made on consequences rather than titles.
 */
export async function promptKeepOne(card, prompt, options, { deadline } = {}) {
  const esc = (s) => foundry.utils.escapeHTML?.(String(s ?? '')) ?? String(s ?? '');
  const panels = options.map((o) => `
    <label class="pf2edc-keep__panel" style="
        flex:1 1 0; display:flex; flex-direction:column; gap:0.4rem; cursor:pointer;
        border:2px solid transparent; border-radius:6px; padding:0.4rem;">
      <input type="radio" name="keep" value="${esc(o.value)}" style="align-self:center;">
      ${o.img ? `<img src="${esc(o.img)}" alt="${esc(o.label)}"
                     style="width:100%; height:auto; border-radius:4px;">` : ''}
      <strong style="text-align:center;">${esc(o.label)}</strong>
      <div style="font-size:0.9em; opacity:0.85;">${esc(o.detail)}</div>
    </label>`).join('');

  return seatDialog({
    window: { title: card.name },
    position: { width: 620 },
    content: `
      <form>
        ${choiceCountdown(deadline)}<p>${esc(prompt)}</p>
        <div style="display:flex; gap:0.6rem; align-items:stretch;">${panels}</div>
      </form>`,
    buttons: [
      {
        action: 'pick',
        label: game.i18n.localize('PF2EDC.GM.Apply'),
        default: true,
        callback: (_e, _b, dialog) =>
          dialog.element.querySelector('[name="keep"]:checked')?.value ?? null
      },
      { action: 'cancel', label: game.i18n.localize('PF2EDC.GM.Cancel') }
    ],
    rejectClose: false,
    render: renderWithCountdown(deadline, (_event, dialog) => {
      const root = dialog.element ?? dialog;
      const apply = root.querySelector('button[data-action="pick"]');
      const sync = () => {
        const picked = root.querySelector('[name="keep"]:checked');
        if (apply) apply.disabled = !picked;
        for (const panel of root.querySelectorAll('.pf2edc-keep__panel')) {
          const on = panel.querySelector('[name="keep"]')?.checked;
          panel.style.borderColor = on ? 'var(--color-border-highlight, #c9c7b8)' : 'transparent';
        }
      };
      root.querySelectorAll('[name="keep"]').forEach((r) => r.addEventListener('change', sync));
      sync();
    })
  }, { autoResult: null });
}
