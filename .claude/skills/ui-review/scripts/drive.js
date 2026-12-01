/**
 * Page helpers for /ui-review. They keep a review cheap: one call does what would otherwise take a click, a wait, a
 * screenshot and a hand-written script, and every answer is a few lines of plain text. Load once per page load:
 *
 *   await import('/@fs/<absolute path>/drive.js');      // only the review dev server allows this path
 *
 *   __ui.fresh()                         first thing in a new copy, before signing in
 *   await __ui.go('Settings', 'Teams')   click through by visible text, aria-label or CSS selector; wait; report
 *   await __ui.sweep([['Labels'], ['Fields']])   visit several screens and report each in one line, no screenshots
 *   __ui.leads('.drawer')                the page checks in audit.js, as short text
 *   __ui.measure('.card .title', ['fontSize'])   position, size and chosen computed styles of matching elements
 *
 * These are for getting around and measuring. `go` clicks from script, so test behaviour with real clicks and keys.
 */
import audit from './audit.js';

const CLICKABLE = 'button, a[href], summary, [role=button], [role=tab], [role=menuitem], [role=option], [role=link]';
const CHECKS_SHOWN = 3;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const squash = (s) => (s ?? '').replace(/\s+/g, ' ').trim();
const clip = (s, n = 40) => (squash(s).length > n ? `${squash(s).slice(0, n)}…` : squash(s));
const shown = (el) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
const label = (el) => squash(el.getAttribute('aria-label') || el.textContent);

/** Wait until the page stops changing, then jump finite animations to their end (a hidden pane freezes them partway). */
async function settle(quiet = 300, limit = 4000) {
  let last = performance.now();
  const watcher = new MutationObserver(() => (last = performance.now()));
  watcher.observe(document.body, { subtree: true, childList: true, attributes: true, characterData: true });
  const start = performance.now();
  await sleep(100);
  while (performance.now() - last < quiet && performance.now() - start < limit) await sleep(50);
  watcher.disconnect();
  for (const animation of document.getAnimations()) {
    if (Number.isFinite(animation.effect?.getComputedTiming().endTime)) animation.finish();
  }
}

function find(target) {
  if (/^[.#[]/.test(target)) return [...document.querySelectorAll(target)].find(shown);
  const all = [...document.querySelectorAll(CLICKABLE)].filter(shown);
  return (
    all.find((el) => label(el) === target) ??
    all.find((el) => squash(el.textContent) === target) ??
    all.find((el) => label(el).startsWith(target))
  );
}

/** The audit's hits, one line per check. With `seen`, hits already listed are only counted. */
function leads(root, seen) {
  const report = audit(root ? { root } : undefined);
  if (report.error) return report.error;
  let repeats = 0;
  const lines = Object.entries(report.results).flatMap(([check, { count, first }]) => {
    const fresh = seen
      ? first.filter((hit) => {
          const key = `${check} ${hit.at} ${hit.text ?? hit.name ?? ''}`;
          if (!seen.has(key)) return seen.add(key);
          repeats += 1;
          return false;
        })
      : first;
    if (!fresh.length) return [];
    const total = count - (first.length - fresh.length);
    const examples = fresh.slice(0, CHECKS_SHOWN).map((hit) => {
      const where = hit.at.split(' > ').pop();
      const detail = hit.gaps?.join('/') ?? hit.ratio ?? hit.size ?? hit.by ?? '';
      return squash(`${where} ${hit.text || hit.name ? `“${clip(hit.text || hit.name, 30)}”` : ''} ${detail}`);
    });
    return [`${check} ${total}: ${examples.join(' · ')}`];
  });
  const none = repeats ? 'nothing new' : 'no leads';
  const also = repeats ? [`(${repeats} listed above not repeated)`] : [];
  return [`${report.viewport} ${report.theme}`, ...(lines.length ? lines : [none]), ...also].join('\n');
}

/** Where we are: the headings on screen, the selected tab, and an open dialog if there is one. */
function where() {
  const headings = [...document.querySelectorAll('h1, h2')].filter(shown).map((h) => clip(h.textContent, 30));
  const onScreen = (el) => {
    const box = el.getBoundingClientRect(); // a closed sheet can stay in the page, parked below the screen
    return box.top < innerHeight - 1 && box.bottom > 1 && box.left < innerWidth - 1 && box.right > 1;
  };
  const dialog = [...document.querySelectorAll('[role=dialog], dialog[open]')].find((el) => shown(el) && onScreen(el));
  const name = dialog && clip(dialog.getAttribute('aria-label') || dialog.querySelector('h1, h2, h3')?.textContent || 'unnamed', 30);
  const selected = [...document.querySelectorAll('[aria-current]:not([aria-current=false]), [aria-selected=true], .view-tab.active')]
    .filter(shown)
    .map((el) => clip(label(el), 24));
  const tabs = selected.length ? ` | selected: ${[...new Set(selected)].slice(0, 3).join(', ')}` : '';
  return `${document.title} | ${headings.slice(0, 3).join(' / ') || 'no heading'}${tabs}${dialog ? ` | dialog: ${name}` : ''}`;
}

/** Click through `targets` in order. Stops at the first that isn't there and says what is. */
async function click(targets) {
  for (const target of targets) {
    const el = find(target);
    if (!el) {
      const there = [...new Set([...document.querySelectorAll(CLICKABLE)].filter(shown).map((e) => clip(label(e), 24)).filter(Boolean))];
      return `NOT FOUND “${target}”. At: ${where()}. Clickable: ${there.slice(0, 40).join(' | ')}`;
    }
    el.click();
    await settle();
  }
  return null;
}

async function go(...targets) {
  return (await click(targets)) ?? `${where()}\n${leads()}`;
}

async function sweep(paths, root) {
  const out = [];
  const seen = new Set();
  for (const path of paths) {
    const failed = await click(path);
    out.push(`## ${path.join(' > ')}\n${failed ?? `${where()}\n${leads(root, seen)}`}`);
  }
  return out.join('\n');
}

/** Forget what an earlier copy of the app left in this browser (a saved project that no longer exists breaks loading). */
function fresh() {
  if (location.host !== 'localhost:5183') return `refused: this is ${location.host}, not the review copy`;
  localStorage.clear();
  sessionStorage.clear();
  location.reload();
  return 'cleared, reloading';
}

/** One line per match: text, x,y, width×height, then any computed styles asked for. */
function measure(selector, styles = [], limit = 12) {
  const all = [...document.querySelectorAll(selector)].filter(shown);
  const lines = all.slice(0, limit).map((el) => {
    const box = el.getBoundingClientRect();
    const computed = getComputedStyle(el);
    const extra = styles.map((s) => `${s}=${computed[s]}`).join(' ');
    return squash(`“${clip(el.textContent || el.value || el.placeholder, 24)}” ${Math.round(box.x)},${Math.round(box.y)} ${Math.round(box.width)}×${Math.round(box.height)} ${extra}`);
  });
  return [`${all.length} match ${selector}`, ...lines].join('\n');
}

window.__ui = { go, sweep, leads, measure, settle, fresh };
