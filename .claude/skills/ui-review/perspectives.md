# The eight perspectives

Put yourself in each person's place. These lists are a floor: report what else you notice. What is wrong is a finding;
what is acceptable but could be better is a suggestion ([suggestions.md](suggestions.md)).

## Try to break it

Do the unkind thing on every screen, to whichever of these its controls allow (only ever in the throwaway copy):

- **Hurry:** double and triple click; press Enter twice; change something, then change it again before it saves; click a
  second thing while the first is loading.
- **Interrupt:** close, press Escape, click outside, switch project or screen, reload, or use Back while something is
  half typed or saving. Was work lost, saved to the wrong thing, or saved without being asked?
- **Bad input:** nothing, only spaces, leading and trailing spaces, thousands of characters, one unbroken word, emoji,
  right-to-left text, markup; duplicate names, including ones differing only in case; negative, huge and decimal numbers;
  past, far-future and half-typed dates.
- **Change the ground:** delete or rename something that is open or chosen elsewhere; remove the last item; filter
  everything out; resize or switch theme with a dialog open.
- **Two places:** change the same thing from the board, the panel and Settings. Do all of them agree afterwards?
- **Real hands:** drag with the mouse as well as using menus and keys; scroll while a menu is open; open menus near the
  window's edges and at the bottom of long lists.

## 1. First-time user (`first-time`)

Pretend you have never seen the app and don't know its words.

- Can you tell what this screen is for and what to do first? Is the main action the most obvious thing on it?
- Are labels, icons and terms understandable without knowing the code? Does every icon-only button have a tooltip?
- Empty screens: do they say why they're empty and offer the next step? (Use the `Empty project` and `Empty team`.)
- Dead ends: is there a way back from every screen, panel and state?
- After an action, is it clear that it worked, and where the result went (a new issue hidden by a filter or a sprint scope)?
- Errors: do they say what went wrong and what to do, in plain words next to the thing that failed?
- Landing page, sign-up and log-in: field requirements shown before you fail them; wrong-password and taken-email messages.

## 2. Everyday work (`everyday`)

You use this all day and move fast.

- Create, read, edit, delete and cancel for each kind of thing on the screen. Reload: did it stick? Did cancel save nothing?
- Do other places that show the same thing update (board, drawer, counts, search, profile card, notifications)?
- Double-click every submit button: one result, not two.
- Make a second change before the first has saved (two assignees, labels or members in quick succession).
- Typing: does anything save, jump, reorder or reset while you are mid-word or mid-date? Is typed text lost when a panel
  closes, a click lands outside or a live update arrives?
- Destructive actions: confirmation that names what will go; no destructive button where a safe one is expected.
- Drag and drop, and moving by menu or keyboard: same result, and refused moves explain themselves.
- Search and filters: every `key:value` kind, combining them, the filter count, clearing, saved views.
- Does switching project or view keep or drop the state you would expect (filters, open panel, scroll)?

## 3. Keyboard and screen reader (`keyboard-a11y`)

Put the mouse down. Use real `key` presses (`Tab`, `shift+Tab`, `Return`, `space`, arrows, `Escape`).

- Reach and use everything, in an order that follows the layout. Hover-only controls must also appear on focus.
- Focus is always visible, in both themes. Check where it is with `document.activeElement` when you can't see it.
- Opening a dialog, drawer, menu or sheet moves focus into it and keeps it there if modal; `Escape` closes just the top one
  (once); focus returns to what opened it. Focus is never dropped to the page body after saving or deleting.
- `read_page`: every control has a sensible name and role; state is exposed (expanded, selected, pressed, checked);
  one main heading per screen and headings in order.
- Changes announced where they need to be: errors, toasts, saved states, results appearing.
- Nothing relies on colour alone (priority, status, labels, selected tab, required or invalid fields).
- With reduced motion, nothing essential depends on an animation.

## 4. Phone and tablet (`phone`)

At 375 wide (and 768, 1024 at high). Reload after changing size: the phone layout uses different components.

- No sideways scrolling of the page; wide content scrolls inside its own box and looks scrollable.
- Everything available on a computer is reachable (bottom bar, sheets, "More"). Name anything that is missing.
- Nothing hidden under the bottom bar or the top bar; the last item in a long list can be scrolled clear.
- Touch targets big enough and not crowded; nothing needs hover; drag has a tap alternative.
- Inputs don't make the page zoom; the right keyboard type (email, number, date).
- Sheets and dialogs: scroll when taller than the screen, close by backdrop and button, don't scroll the page behind.
- At 768 and 1024 the layout is neither cramped nor mostly empty; check right at the breakpoint (767 and 768).

## 5. Visual consistency (`visual`)

- **Spacing first** (the owner of this project notices it): gaps between siblings that should match, padding that differs
  between similar panels, uneven icon spacing, off-centre dividers, content touching an edge. Judge what the eye sees (the
  icons and text), not just the boxes, and measure with `getBoundingClientRect()` before reporting.
- Alignment: columns, baselines, icons with their text, form fields and their buttons.
- The same job looks and behaves the same everywhere: buttons (`ui/Button`, `.btn`), choosers (`ui/Select`, `ui/Popover`),
  chips, avatars, headings, empty states, confirmations, date formats, capital letters, wording for the same action.
- Values follow the tokens in `app/src/app.css` (`--fs-*`, `--r-*`, `--dur-*`) and colours from `app/ui.config.json`.
- Both themes: no unreadable, invisible or glaring element; native controls (date boxes, scrollbars) match; hover, focus,
  selected and disabled states stay distinct.
- Loading: no jump when content arrives, no flash of an empty state or the wrong theme.

## 6. Stress and languages (`stress-i18n`)

- Use the `Stress test` project, the long person and team names, the long label and the formatting-heavy description, in
  **every** place they appear: cards, lists, drawer, chips, menus, pickers, profile card, notifications, stats, top bar,
  sidebar. Truncated text needs a way to read it all.
- Many items: long columns and backlog, long menus (do they scroll, and stay on screen near an edge?), many labels or
  assignees on one issue.
- The `<img … onerror>` title must show as text. If it renders as an element, that is a serious security finding: stop
  using it and report it first.
- Languages: change in Settings → Appearance. Look for English left behind, untranslated keys, overflow and wrapping from
  longer words, broken plurals (counts of 0, 1, 2, 5, 21 in `ru`/`uk`), dates and numbers in the wrong format, word order
  broken by joined-up strings, and CJK text wrapping. Server error messages in English are worth one finding, not many.
- Note translations that look wrong only if you are confident; say they need a native speaker.
- Set the language back to English afterwards.

## 7. Roles (`roles`)

Owner, admin, member, guest (accounts in the seed output). For each:

- Which controls and tabs are shown? Each shown control should work. A control that always fails for this role is a finding;
  so is a screen with nothing the role can do and no explanation.
- Is something the role should be able to do missing?
- When refused, is the reason clear, and does the screen go back to the truth?
- Rely on what the UI shows; probing the API for permission holes is `/security-review`'s job. If the UI itself lets a role
  do something its wording says it can't, report that.

## 8. Failures and health (`failures`)

- **Server stopped:** `preview_stop` the `ui-review-api` preview. Try loading, saving and navigating: a clear message, no
  spinner forever, no blank screen, typed text kept, nothing shown as saved. Start it again: does the app recover and
  catch up by itself?
- **Refused save:** in the copy's page, wrap `window.fetch` to answer one kind of request with a 400 and `{ "error": … }`,
  or a 500. The screen must go back to what is really saved and say why. Reload afterwards to remove the wrapper.
- **Slow network** (high): wrap `window.fetch` to wait a few seconds. Look for missing busy states, double submits, stale
  answers overwriting newer ones, and acting on the wrong item after switching.
- **Live updates:** change something with a request made from the page (or as a second step after switching views) and
  check what is on screen catches up. After the API restarts, check the live connection returns.
- Console errors or warnings, failed or repeated requests, and anything that takes noticeably long to appear.
