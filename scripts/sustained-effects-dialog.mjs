/**
 * #1624 / #1625 / #1628: GM combat-tracker dialog on a source combatant's
 * sustained abilities -- a Dismiss button for Mark Target (#1624) and a
 * trusted-ally editor (#1625). The form is pure-built and pure-read so it
 * tests without Foundry. Every Foundry/combat dependency is injected (`deps`,
 * built by dungeon-combat.mjs's gmSustainedDeps), so this file imports only
 * sustained-effects.mjs and never the 20k-line dungeon-combat.mjs. A defeated
 * source works the same: its mark persists (#1628) and stays editable here.
 */
import { applyAllyEdit, executeDismissMark, planDismissal, readSustaining, recordSustaining } from "./sustained-effects.mjs";
import { seatDialog } from "./agent-seat.mjs";

const MODULE_ID = "pf2e-dungeon-crawl";
const K = "PF2EDC.Dungeon.Combat.SustainedEffects.";
const esc = (s) => globalThis.foundry?.utils?.escapeHTML?.(String(s)) ?? String(s);
const tr = (k) => globalThis.game?.i18n?.localize?.(k) ?? k;

function currentLabels() {
  return {
    dismiss: tr(`${K}Dismiss`), allies: tr(`${K}Allies`), targets: tr(`${K}Targets`),
    rounds: tr(`${K}Rounds`), allyCap: tr(`${K}AllyCap`),
  };
}

const notify = (level, key) => {
  try {
    globalThis.ui?.notifications?.[level]?.(tr(`${K}${key}`));
  } catch {
    /* cosmetic */
  }
};

/** Pure: the dialog's form markup. `entries` is the `readSustaining` map,
 * `alliesOf()` -> [{ tokenId, name }] (the source's allies), `names` maps a
 * target combatant id to its display name. */
export function sustainedFormHtml({ entries = {}, alliesOf = () => [], names = {}, labels = {} } = {}) {
  const allies = alliesOf() ?? [];
  const sections = Object.entries(entries).map(([slug, entry]) => {
    const targets = (entry.targets ?? []).map((t) => esc(names[t.id] ?? t.id)).join(", ");
    const rounds = `${entry.roundsSustained ?? 0}/${typeof entry.maxRounds === "number" ? entry.maxRounds : "-"}`;
    let body = `<h3>${esc(entry.abilityName ?? slug)}</h3>
      <p>${esc(labels.targets)}: ${targets || "-"}</p>
      <p>${esc(labels.rounds)}: ${esc(rounds)}</p>`;
    if (entry.dismissible) body += `<button type="button" data-dismiss="${esc(slug)}">${esc(labels.dismiss)}</button>`;
    if (entry.allyDesignation) {
      const max = Number(entry.allyDesignation.max) || 0;
      const trusted = new Set(entry.trustedAllies ?? []);
      const checkedCount = allies.filter((a) => trusted.has(a.tokenId)).length;
      const atCap = checkedCount >= max;
      const boxes = allies
        .map((a) => {
          const on = trusted.has(a.tokenId);
          return `<label><input type="checkbox" data-ally="${esc(a.tokenId)}"${on ? " checked" : ""}${!on && atCap ? ` disabled title="${esc(labels.allyCap)}"` : ""}> ${esc(a.name)}</label>`;
        })
        .join("");
      body += `<fieldset data-max="${max}"><legend>${esc(labels.allies)} <span data-count>${checkedCount}/${max}</span></legend>${boxes}</fieldset>`;
    }
    return `<section data-ability="${esc(slug)}">${body}</section>`;
  });
  return `<form class="pf2edc-sustained-form">${sections.join("")}</form>`;
}

/** Pure-ish: the checked ally token ids of one ability's checklist, in DOM order. */
export function readAllyForm(root, slug) {
  const boxes = root?.querySelectorAll?.(`section[data-ability="${slug}"] input[data-ally]`) ?? [];
  return Array.from(boxes).filter((b) => b.checked && b.dataset?.ally != null).map((b) => b.dataset.ally);
}

/** Re-applies the cap to a live form: with `max` boxes ticked, the rest switch off. */
export function applyAllyCap(root, labels = {}) {
  for (const fs of root?.querySelectorAll?.("fieldset[data-max]") ?? []) {
    const max = Number(fs.dataset?.max) || 0;
    const boxes = Array.from(fs.querySelectorAll("input[data-ally]"));
    const n = boxes.filter((b) => b.checked).length;
    for (const b of boxes) {
      b.disabled = !b.checked && n >= max;
      b.title = b.disabled ? String(labels.allyCap ?? "") : "";
    }
    const count = fs.querySelector?.("[data-count]");
    if (count) count.textContent = `${n}/${max}`;
  }
}

async function whisperSafe(deps, html) {
  try {
    await deps.whisper?.(html);
  } catch (err) {
    console.error(`${MODULE_ID} | #1624: whisper failed:`, err?.message ?? err);
  }
}

/** GM Dismiss: removes every target's mark and clears the record (the AI's
 * hostile-alive check does not apply). deps: { targetOf, removeMark, whisper }. Never throws. */
export async function dismissSustained(combatant, slug, deps) {
  try {
    const entry = readSustaining(combatant?.actor)[slug];
    const plan = planDismissal(entry);
    const res = await executeDismissMark(combatant, { abilitySlug: slug }, deps);
    if (!res?.performed) return { ok: false, removed: 0 };
    await whisperSafe(deps, `<p><strong>${esc(combatant?.name)}:</strong> ${esc(plan.note)}</p>`);
    const removed = Number(/\((\d+) mark/.exec(res.text ?? "")?.[1] ?? 0);
    return { ok: true, removed };
  } catch (err) {
    console.error(`${MODULE_ID} | #1624: GM dismiss failed:`, err?.message ?? err);
    return { ok: false, removed: 0 };
  }
}

/** GM ally edit: rebuilds each live target's mark for the (capped, validated)
 * list and writes the record's `trustedAllies`. deps: { targetOf,
 * extendMark(target, t, entry, ids), alliesOf(combatant), whisper }. Never throws. */
export async function saveTrustedAllies(combatant, slug, tokenIds, deps) {
  try {
    const actor = combatant?.actor;
    const entry = readSustaining(actor)[slug];
    if (!entry) return { ok: false, rebuilt: 0, skipped: 0 };
    const valid = (deps.alliesOf?.(combatant) ?? []).map((a) => a.tokenId);
    const ids = applyAllyEdit(entry, tokenIds, valid);
    let rebuilt = 0;
    let skipped = 0;
    for (const t of entry.targets ?? []) {
      let target = null;
      try {
        target = deps.targetOf?.(t.id) ?? null;
      } catch {
        target = null;
      }
      if (!target) continue;
      try {
        await deps.extendMark(target, t, entry, ids);
        rebuilt += 1;
      } catch (err) {
        skipped += 1;
        console.error(`${MODULE_ID} | #1625: rebuilding a mark failed:`, err?.message ?? err);
        await whisperSafe(deps, `<p><strong>${esc(combatant?.name)}:</strong> ${esc(tr(`${K}MarkGone`))} (${esc(target?.name ?? t.id)})</p>`);
      }
    }
    const ok = await recordSustaining(actor, slug, { ...entry, trustedAllies: ids });
    return { ok, rebuilt, skipped };
  } catch (err) {
    console.error(`${MODULE_ID} | #1625: saving trusted allies failed:`, err?.message ?? err);
    return { ok: false, rebuilt: 0, skipped: 0 };
  }
}

const defaultConfirm = (content, title) =>
  globalThis.foundry.applications.api.DialogV2.confirm({ window: { title }, content, rejectClose: false });

/** Opens the dialog on `combatant`. deps as above plus optional { confirm, render, isSeat }. */
export async function openSustainedEffectsDialog(combatant, deps = {}) {
  const entries = readSustaining(combatant?.actor);
  if (!Object.keys(entries).length) return;
  const labels = currentLabels();
  const names = {};
  for (const entry of Object.values(entries)) {
    for (const t of entry.targets ?? []) {
      try {
        const target = deps.targetOf?.(t.id);
        if (target?.name) names[t.id] = target.name;
      } catch {
        /* name falls back to the id */
      }
    }
  }
  const hasAllies = Object.values(entries).some((e) => e?.allyDesignation);
  const title = `${tr(`${K}Title`)}: ${combatant.name ?? ""}`;
  const build = () => ({
    window: { title },
    content: sustainedFormHtml({ entries, alliesOf: () => deps.alliesOf?.(combatant) ?? [], names, labels }),
    render: (_event, dialog) => {
      const root = dialog?.element;
      if (!root?.addEventListener) return;
      root.addEventListener("change", () => applyAllyCap(root, labels));
      for (const btn of root.querySelectorAll("button[data-dismiss]")) {
        btn.addEventListener("click", async () => {
          const slug = btn.dataset.dismiss;
          const ok = await (deps.confirm ?? defaultConfirm)(`<p>${esc(tr(`${K}DismissConfirm`))}</p>`, labels.dismiss);
          if (!ok) return;
          const res = await dismissSustained(combatant, slug, deps);
          if (!res.ok) notify("error", "DismissFailed");
          else dialog.close?.();
        });
      }
    },
    buttons: [
      ...(hasAllies
        ? [{
          action: "save", label: tr(`${K}Save`), default: true,
          callback: async (_e, _b, dialog) => {
            const root = dialog.element;
            for (const [slug, entry] of Object.entries(entries)) {
              if (!entry?.allyDesignation) continue;
              const res = await saveTrustedAllies(combatant, slug, readAllyForm(root, slug), deps);
              if (!res.ok) notify("error", "SaveFailed");
            }
          },
        }]
        : []),
      { action: "close", label: tr(`${K}Close`), callback: () => null },
    ],
    rejectClose: false,
  });
  await seatDialog(build, { autoResult: null, render: deps.render, isSeat: deps.isSeat, title });
}
/** The combat-tracker context-menu entry (GM only; a combatant whose actor
 * has a sustained record -- a defeated one included, #1628). */
export function sustainedEffectsMenuItem({ getGame = () => globalThis.game, getDeps = () => ({}) } = {}) {
  const combatantOf = (li) => {
    const g = getGame();
    const id = li?.dataset?.combatantId ?? li?.[0]?.dataset?.combatantId;
    return g?.combat?.combatants?.get?.(id) ?? null;
  };
  return {
    name: `${K}Entry`,
    icon: '<i class="fa-solid fa-hourglass-half"></i>',
    condition: (li) => {
      if (!getGame()?.user?.isGM) return false;
      const c = combatantOf(li);
      return !!c && Object.keys(readSustaining(c.actor)).length > 0;
    },
    callback: (li) => {
      if (!getGame()?.user?.isGM) return undefined;
      const c = combatantOf(li);
      if (c) return openSustainedEffectsDialog(c, getDeps(c));
      return undefined;
    },
  };
}
