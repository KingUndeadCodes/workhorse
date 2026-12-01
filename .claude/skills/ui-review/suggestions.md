# Suggestions

A **suggestion** is about something that is acceptable as it is. It works, nothing is wrong with it, and changing it
would still make Workhorse feel more modern, be nicer or faster to use, or be a better product.

## Finding or suggestion?

Ask: **"If this is never changed, is anything broken, wrong, confusing, inaccessible or inconsistent?"**

- **Yes** → it is a finding (`important`, `pre_existing` or `nit`). It is never softened into a suggestion, however
  attractive the fix, and a suggestion never wraps up a bug ("add a confirmation" to a delete that loses work is a
  finding).
- **No, but it could clearly be better** → a suggestion.

Something that is both gets both: the finding for what is wrong now, and a suggestion only for what goes beyond fixing it.

## How hard to look

Be an unforgiving critic. "It works" is where this review starts. Imagine the people who use this all day, and who have
used the best current trackers and productivity tools: where would they sigh, count clicks, or think it feels dated?
Don't stop at the first idea for a screen, and don't accept a screen as good because nothing on it is broken. On every
screen you open, go through the lenses below and ask:

- What takes more clicks, typing, scrolling or waiting than it should?
- What would a polished product do here that this one doesn't?
- What would I be embarrassed by if I showed this screen to a demanding new user?
- What would I miss on my hundredth day that I didn't on my first?

Being harsh is about the standard, not the tone or the count. Say exactly what falls short. A screen may honestly have
nothing worth suggesting.

## Lenses

1. **Speed of work**: keyboard shortcuts and a way to find them; a command palette or quick switcher; creating several
   things in a row; editing in place; bulk selection and actions; copying a link or key; sensible defaults that
   remember the last choice.
2. **Direct manipulation**: dragging where people will try to drag (backlog ranking, moving into sprints, reordering
   columns, labels, statuses), always with a keyboard and touch alternative.
3. **Feedback**: saving, saved and failed states next to what changed; undo in place of "are you sure?"; skeletons that
   match what is loading; progress for slow things; instant response with a safe rollback.
4. **Finding things**: search across projects, recent items, sorting, grouping, counts, filters that can be seen and
   removed one at a time, links that can be shared, the back button.
5. **Information design**: hierarchy, what the eye lands on first, density, what is missing from a card or row and what
   is noise, relative and exact dates, charts that can be read and clicked through.
6. **Visual polish**: spacing rhythm, alignment, type scale, consistent icons, hover, pressed and selected states, small
   purposeful transitions that respect reduced motion, how both themes feel (not only whether they pass).
7. **Empty, first-run and learning**: empty states that teach and offer the action, templates or examples, hints that
   appear when useful and stay dismissed.
8. **Phone**: reach with one thumb, swipe actions with a visible alternative, sheets instead of long forms, the right
   keyboard, pull to refresh, keeping your place.
9. **Collaboration and trust**: seeing who changed what and when, presence, notification control and grouping, drafts
   that survive closing, history you can act on.
10. **Product completeness**: what a team would expect from this screen that doesn't exist yet. Keep these sized
    honestly; a whole new feature is `L`.

## The bar for including one

Each suggestion must be:

- **Grounded.** It starts from something you saw or did in this run, and says what happens now ("moving 8 tickets into a
  sprint took 8 ticket panels and 24 clicks"). No generic best-practice lines.
- **New.** Check the running app and the code first: don't suggest what already exists, even if it's hard to find
  (that may be a finding). Check `docs/removed-ui.md`: if something was removed on purpose, say so and what has changed.
- **A fit.** Respect `docs/ui-style-guide.md`. It is a draft, but "modern" must not mean the things it rules out, such
  as gradients, glass blur, neon or pastel colors, shadows everywhere, staggered entrance animations, marketing-style
  hero blocks or copy, or more than one primary button in a view. Workhorse is self-hosted: nothing that needs an outside
  service. Say so if it needs a new dependency, server work or a data change.
- **Specific and buildable.** One change someone could make and check, not "improve the dashboard".
- **Worth it.** If you wouldn't defend it to the project's owner, leave it out.

Merge duplicates: one idea that applies to five screens is one suggestion naming all five.

## Rating each one

- **Impact**: `High` (changes a daily task or the overall feel), `Medium` (noticeably better), `Low` (polish).
- **Effort**: `S` (a contained change to one place), `M` (several components, or some server work), `L` (a new feature,
  data change or dependency). It's an estimate; say what makes it uncertain.

Order by impact, then the smaller effort first. Number them `S1`, `S2`, … in that order, so they can be asked for by
number. Over the level's limit, keep the best and say how many were cut.

## Where they go

**Never into `ReportFindings`.** Not as a finding, a `nit`, a category or a note inside one. The findings card has an
**Apply fixes** button that acts on everything in it; keeping suggestions out of the card is what keeps that button from
applying them. They go in their own table, in two places.

**In the reply**, under a heading `Suggestions`:

| # | Suggestion | Where | Why it helps | Impact | Effort |
|---|---|---|---|---|---|

Keep each cell short. After it, one line: these aren't included in **Apply fixes**; ask for them by number once the
findings are fixed.

**In the report file**, in a `## Suggestions` section after the findings and coverage: the same table plus a `Status`
column (`open`, `applied`, `declined`), then for each number a short block: what happens now (with width and screen), the
proposed change, the likely files, what it depends on, and how to tell it worked. This has to be enough to build from in a
later session, when the conversation is gone.
