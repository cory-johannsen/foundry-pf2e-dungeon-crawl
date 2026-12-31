// #4376: one epoch-ms deadline per timed player dialog, a rendered countdown element and one shared ticker that rewrites every such
// element from `deadline - Date.now()`. Each dialog arms its own timeout from the same deadline, never from a second duration.
// Import-free leaf (no Foundry global at load). Clock skew between clients is an accepted limit: each client reads its own clock
// against the GM's epoch deadline; the GM's registry decides the outcome.

const URGENT_MS = 10_000;
const TICK_MS = 250;

/** The epoch-ms instant a dialog opened at `now` times out. */
export function makeDeadline(timeoutMs, now = Date.now()) {
  return now + timeoutMs;
}

/** Milliseconds left (never below 0; 0 for anything that is not a number). */
export function remainingMs(deadline, now = Date.now()) {
  return Number.isFinite(deadline) ? Math.max(0, deadline - now) : 0;
}

/** `m:ss`, rounded UP to whole seconds so `0:00` shows only at zero. */
export function formatCountdown(ms) {
  const total = Number.isFinite(ms) && ms > 0 ? Math.ceil(ms / 1000) : 0;
  return `${Math.floor(total / 60)}:${String(total % 60).padStart(2, "0")}`;
}

/** The countdown line: label and figure, carrying the deadline and the text to show at zero. `esc` escapes the two texts. */
export function countdownHtml({ deadline, label, zeroLabel, esc = String, now = Date.now() }) {
  return `<span class="pf2edc-countdown-line" data-pf2edc-deadline="${esc(deadline)}" data-pf2edc-zero="${esc(zeroLabel)}"><span class="pf2edc-countdown-label">${esc(label)}</span> <span class="pf2edc-countdown">${formatCountdown(remainingMs(deadline, now))}</span></span>`;
}

/**
 * Rewrites every unexpired countdown under `root` from `now`: the figure, the urgent class at 10 s or less; at zero the zero text, the
 * expired mark, and every `button[data-pf2edc-prompt-choice]` of the enclosing reaction card disabled. An element whose deadline
 * attribute is missing, empty or not a number is left alone. Returns how many unexpired countdowns remain.
 */
export function tickDeadlines(root, now = Date.now()) {
  let live = 0;
  for (const el of root?.querySelectorAll?.("[data-pf2edc-deadline]:not([data-pf2edc-expired])") ?? []) {
    const raw = el.getAttribute("data-pf2edc-deadline");
    const deadline = raw === null || raw.trim() === "" ? NaN : Number(raw);
    if (!Number.isFinite(deadline)) continue;
    const left = deadline - now;
    if (left > 0) {
      const figure = el.querySelector(".pf2edc-countdown");
      if (figure) {
        figure.textContent = formatCountdown(left);
        figure.classList.toggle("pf2edc-countdown-urgent", left <= URGENT_MS);
      }
      live++;
      continue;
    }
    el.textContent = el.getAttribute("data-pf2edc-zero") ?? "";
    el.setAttribute("data-pf2edc-expired", "1");
    for (const button of el.closest?.(".pf2edc-reaction-prompt")?.querySelectorAll?.("button[data-pf2edc-prompt-choice]") ?? []) button.disabled = true;
  }
  return live;
}

let ticker = null;

/** Starts the one shared ticker (idempotent) and ticks once at once; it stops itself when no unexpired countdown is left. Returns a stopper. */
export function startDeadlineTicker({ root = globalThis.document, now = () => Date.now(), setInterval: setIntervalFn = globalThis.setInterval, clearInterval: clearIntervalFn = globalThis.clearInterval } = {}) {
  const stop = () => {
    if (!ticker) return;
    clearIntervalFn(ticker.handle);
    ticker = null;
  };
  if (ticker) return stop;
  if (tickDeadlines(root, now()) === 0) return stop;
  const tick = () => { if (tickDeadlines(root, now()) === 0) stop(); };
  ticker = { handle: setIntervalFn(tick, TICK_MS), root, now };
  return stop;
}

/** A small fixed countdown for a prompt the module cannot put markup in (Foundry's own roll resolver). Returns the remover; a missing or non-finite deadline shows nothing. */
export function showCountdownBanner({ deadline, label, zeroLabel, document: doc = globalThis.document, now = () => Date.now(), setInterval: setIntervalFn, clearInterval: clearIntervalFn }) {
  if (!Number.isFinite(deadline) || !doc?.body) return () => {};
  const banner = doc.createElement("div");
  banner.className = "pf2edc-countdown-banner";
  banner.style.cssText = "position:fixed;top:8px;left:50%;transform:translateX(-50%);z-index:10000;padding:4px 12px;background:rgba(0,0,0,.8);color:#fff;border-radius:4px;pointer-events:none";
  banner.innerHTML = countdownHtml({ deadline, label, zeroLabel, now: now() });
  doc.body.append(banner);
  const options = { root: doc, now };
  if (setIntervalFn) options.setInterval = setIntervalFn;
  if (clearIntervalFn) options.clearInterval = clearIntervalFn;
  const stop = startDeadlineTicker(options);
  let removed = false;
  return () => {
    if (removed) return;
    removed = true;
    banner.remove();
    if (tickDeadlines(doc, now()) === 0) stop();
  };
}
