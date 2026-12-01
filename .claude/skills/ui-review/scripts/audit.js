/**
 * Mechanical checks run inside the page by /ui-review. A review loads it through drive.js, which prints its results as
 * short text. Used on its own, load it once per page load, then call it on each screen:
 *
 *   await import('/@fs/<absolute path>/audit.js');      // only the review dev server allows this path
 *   window.__uiAudit()                                  // or window.__uiAudit({ root: '.drawer' })
 *
 * What it returns are LEADS, not findings: each one has to be looked at before it is reported. Each check gives how many
 * hits there were and the first few. `root` limits the checks to one part of the page, such as an open panel or dialog.
 */

// The app's own English text, for the names its translation keys start with. Served from the app's folder by Vite.
import en from '/src/lib/i18n/locales/en.json';

/** A whole piece of text that is a key: one of en.json's top-level names, then dotted parts. */
const TRANSLATION_KEY = new RegExp(`^(?:${Object.keys(en).join('|')})(?:\\.[A-Za-z0-9_]+)+$`);

const SHOWN = 12;
const PHONE_WIDTH = 768;
const INTERACTIVE = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=option], [role=tab], [role=menuitem], [role=checkbox], [role=switch], [tabindex]:not([tabindex="-1"])';

/** A short, readable way to point at an element. Svelte's hash classes are left out. */
function describe(el) {
  const one = (e) => {
    const classes = [...e.classList].filter((c) => !/^(s|svelte)-/.test(c)).slice(0, 3);
    return e.tagName.toLowerCase() + (e.id ? `#${e.id}` : '') + classes.map((c) => `.${c}`).join('');
  };
  const parts = [one(el)];
  for (let p = el.parentElement; p && p !== document.body && parts.length < 3; p = p.parentElement) parts.unshift(one(p));
  return parts.join(' > ');
}

const clip = (s, n = 60) => {
  const text = (s ?? '').replace(/\s+/g, ' ').trim();
  return text.length > n ? `${text.slice(0, n)}…` : text;
};

function isVisible(el) {
  const box = el.getBoundingClientRect();
  if (box.width <= 1 || box.height <= 1) return false; // includes text hidden for screen readers only
  // Parked off the page's top or left, where nobody can scroll to: a skip link waiting for focus.
  if (box.bottom + scrollY <= 0 || box.right + scrollX <= 0) return false;
  if (typeof el.checkVisibility === 'function') return el.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  const style = getComputedStyle(el);
  return style.visibility !== 'hidden' && style.display !== 'none' && Number(style.opacity) > 0;
}

const ownText = (el) => [...el.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('').trim();

/**
 * Whether `el`, reaching past the window's side, can still be got to: something above it scrolls sideways and itself sits
 * within the window. A box that merely hides or clips what spills out of it doesn't count, since that can't be reached.
 */
function reachableByScrolling(el, width) {
  for (let p = el.parentElement; p && p !== document.body && p !== document.documentElement; p = p.parentElement) {
    if (!/auto|scroll/.test(getComputedStyle(p).overflowX)) continue;
    const box = p.getBoundingClientRect();
    if (box.left >= -1 && box.right <= width + 1) return true;
  }
  return false;
}

// ---- Colour --------------------------------------------------------------------------------------------------------------

const canvas = document.createElement('canvas');
canvas.width = canvas.height = 1;
const brush = canvas.getContext('2d', { willReadFrequently: true });
const colours = new Map();

/** Any CSS colour as [r, g, b, a], by letting the browser paint it. */
function rgba(css) {
  if (!colours.has(css)) {
    brush.clearRect(0, 0, 1, 1);
    brush.fillStyle = '#000';
    brush.fillStyle = css;
    brush.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = brush.getImageData(0, 0, 1, 1).data;
    colours.set(css, [r, g, b, a / 255]);
  }
  return colours.get(css);
}

const over = ([r, g, b, a], [R, G, B]) => [r * a + R * (1 - a), g * a + G * (1 - a), b * a + B * (1 - a), 1];

/** The colour behind `el`, or null when a picture or gradient makes it unknowable here. */
function background(el) {
  const layers = [];
  for (let node = el; node; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (style.backgroundImage !== 'none') return null;
    const colour = rgba(style.backgroundColor);
    if (colour[3] > 0) layers.push(colour);
    if (colour[3] >= 1) break;
  }
  return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255, 1]);
}

function luminance([r, g, b]) {
  const [R, G, B] = [r, g, b].map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * R + 0.7152 * G + 0.0722 * B;
}

function contrastRatio(a, b) {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

// ---- Names ---------------------------------------------------------------------------------------------------------------

function textWithoutHidden(el) {
  return [...el.childNodes]
    .map((n) => {
      if (n.nodeType === 3) return n.textContent;
      if (n.nodeType !== 1 || n.getAttribute('aria-hidden') === 'true') return '';
      if (n.tagName === 'IMG') return n.getAttribute('alt') ?? '';
      return n.getAttribute('aria-label') ?? textWithoutHidden(n);
    })
    .join(' ')
    .trim();
}

/** Roughly what a screen reader would call a control. */
function accessibleName(el) {
  const labelled = (el.getAttribute('aria-labelledby') ?? '').split(/\s+/).map((id) => id && document.getElementById(id)?.textContent).filter(Boolean).join(' ');
  if (labelled.trim()) return labelled;
  if (el.getAttribute('aria-label')?.trim()) return el.getAttribute('aria-label');
  if (el.labels?.length) {
    const text = [...el.labels].map(textWithoutHidden).join(' ').trim();
    if (text) return text;
  }
  if (el.tagName === 'INPUT' && ['button', 'submit', 'reset'].includes(el.type)) return el.value;
  const field = ['INPUT', 'SELECT', 'TEXTAREA'].includes(el.tagName);
  return (field ? '' : textWithoutHidden(el)) || el.getAttribute('title') || '';
}

// ---- Checks --------------------------------------------------------------------------------------------------------------

function audit({ root = 'body' } = {}) {
  const scope = document.querySelector(root);
  if (!scope) return { error: `nothing matches ${root}` };
  // A phone widens its page to fit anything too wide, and innerWidth grows with it. The screen doesn't, so measure by the
  // smaller of the two, or one overflowing element would hide itself and switch off every phone check below.
  const width = Math.min(innerWidth, screen.width || innerWidth);
  const phone = width < PHONE_WIDTH;
  const all = [...scope.querySelectorAll('*')].filter((el) => !el.closest('svg') || el.tagName.toLowerCase() === 'svg');
  const visible = all.filter(isVisible);
  const hits = {};
  const add = (check, el, detail) => (hits[check] ??= []).push({ at: describe(el), ...detail });

  // Sideways overflow.
  const pageOverflow = document.documentElement.scrollWidth - Math.min(document.documentElement.clientWidth, width);
  if (pageOverflow > 1) add('pageScrollsSideways', document.body, { by: pageOverflow });
  const past = new Set();
  for (const el of visible) {
    const box = el.getBoundingClientRect();
    if ((box.right <= width + 1 && box.left >= -1) || reachableByScrolling(el, width) || past.has(el.parentElement)) {
      if (past.has(el.parentElement)) past.add(el); // report the outermost element only
      continue;
    }
    past.add(el);
    add('pastWindowEdge', el, { text: clip(el.textContent), left: Math.round(box.left), right: Math.round(box.right), window: width });
  }

  for (const el of visible) {
    const style = getComputedStyle(el);
    const text = ownText(el);

    // Text cut off with no way to read the rest.
    if (text && /hidden|clip/.test(`${style.overflowX} ${style.overflowY}`)) {
      const sideways = el.scrollWidth > el.clientWidth + 1;
      const down = el.scrollHeight > el.clientHeight + 2;
      if ((sideways || down) && !el.closest('[title], [aria-label]')) {
        add(style.textOverflow === 'ellipsis' || style.webkitLineClamp !== 'none' ? 'truncatedWithoutTitle' : 'clippedText', el, { text: clip(el.textContent) });
      }
    }

    // Contrast (WCAG AA). Controls that are switched off are exempt.
    if (text && !el.closest(':disabled, [aria-disabled="true"]')) {
      const behind = background(el);
      if (behind) {
        const ratio = contrastRatio(over(rgba(style.color), behind), behind);
        const size = parseFloat(style.fontSize);
        const needed = size >= 24 || (size >= 18.66 && Number(style.fontWeight) >= 700) ? 3 : 4.5;
        if (ratio < needed - 0.05) add('lowContrast', el, { text: clip(text, 40), ratio: Math.round(ratio * 100) / 100, needed, size });
      }
      // Three characters or fewer are initials and counters, which are read as shapes.
      if (parseFloat(style.fontSize) < 11 && text.length > 3) add('tinyText', el, { text: clip(text, 40), size: parseFloat(style.fontSize) });
    }

    // Text that should never reach a reader.
    if (text) {
      const leak =
        /\[object Object\]|\bundefined\b|\bNaN\b|Invalid Date/.exec(text)?.[0] ??
        /\{\{?\s*[a-zA-Z_]+\s*\}?\}/.exec(text)?.[0] ??
        TRANSLATION_KEY.exec(text)?.[0]; // a translation key, like board.noIssues or teams.empty
      if (leak && !el.closest('code, pre')) add('leakedText', el, { text: clip(text, 80), match: leak });
    }
  }

  // Controls: names and size. A checkbox inside a label is as big as the label.
  for (const el of visible.filter((e) => e.matches(INTERACTIVE))) {
    if (!accessibleName(el).trim()) add('unnamedControl', el, el.getAttribute('placeholder') ? { onlyPlaceholder: el.getAttribute('placeholder') } : {});
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue; // links within text are exempt
    const target = el.matches('input[type=checkbox], input[type=radio]') ? (el.closest('label') ?? el) : el;
    const box = target.getBoundingClientRect();
    const smaller = Math.min(box.width, box.height);
    const size = `${Math.round(box.width)}×${Math.round(box.height)}`;
    if (smaller < 24) add('targetUnder24px', el, { size, name: clip(accessibleName(el), 30) });
    else if (phone && smaller < 40) add('smallTouchTarget', el, { size, name: clip(accessibleName(el), 30) });
    if (phone && el.matches('input:not([type=checkbox]):not([type=radio]):not([type=range]), select, textarea') && parseFloat(getComputedStyle(el).fontSize) < 16) {
      add('phoneZoomsOnFocus', el, { fontSize: getComputedStyle(el).fontSize });
    }
    if (el.closest('[aria-hidden="true"]')) add('focusableButHidden', el, {});
    if (Number(el.getAttribute('tabindex')) > 0) add('positiveTabindex', el, {});
  }

  for (const img of visible.filter((e) => e.tagName === 'IMG' && !e.hasAttribute('alt'))) add('imageWithoutAlt', img, {});

  const ids = new Map();
  for (const el of all) if (el.id) ids.set(el.id, (ids.get(el.id) ?? 0) + 1);
  for (const [id, count] of ids) if (count > 1) add('duplicateId', document.getElementById(id), { id, count });

  // Uneven gaps in a row of three or more. Buttons that hold only an icon are measured by the icon, which is what the eye
  // sees: equal gaps between boxes of different widths still look uneven.
  const seen = (el) => {
    const icon = !ownText(el) && !el.textContent.trim() ? el.querySelector('svg, img') : null;
    return (icon && isVisible(icon) ? icon : el).getBoundingClientRect();
  };
  for (const row of [scope, ...visible]) {
    const style = getComputedStyle(row);
    if (!style.display.includes('flex') || !style.flexDirection.startsWith('row') || /space-/.test(style.justifyContent) || style.flexWrap !== 'nowrap') continue;
    const items = [...row.children].filter((c) => isVisible(c) && !['absolute', 'fixed'].includes(getComputedStyle(c).position));
    if (items.length < 3) continue;
    const boxes = items.map(seen).sort((a, b) => a.left - b.left);
    const gaps = boxes.slice(1).map((b, i) => Math.round(b.left - boxes[i].right));
    const near = gaps.filter((g) => g >= 0 && g <= 48); // a wider space is a deliberate split between groups
    if (near.length >= 2 && Math.max(...near) - Math.min(...near) > 3) add('unevenGaps', row, { gaps });
  }

  return {
    viewport: `${width}×${innerHeight}`,
    phone,
    theme: document.documentElement.dataset.theme ?? `system (${matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'})`,
    checked: visible.length,
    results: Object.fromEntries(Object.entries(hits).map(([check, list]) => [check, { count: list.length, first: list.slice(0, SHOWN) }])),
  };
}

window.__uiAudit = audit;
export default audit;
