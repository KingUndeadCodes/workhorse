# Style review

`/ui-review style …` judges **how the UI looks**, not whether it works. It is a design critique: scores, what to keep,
what to change, and direction for UI that is still being decided.

This file replaces **Review**, **Confirm**, **Report**, **Fix** and **Apply suggestions** in [SKILL.md](SKILL.md). The
**Safety rules**, **Set up**, **Clean up** and tool traps there still apply. So does the demanding attitude: look hard,
and don't call something good because nothing is wrong with it.

## What to review

The target says which of these it is. If it could be more than one, say how you read it before starting.

| Target | Example | What you do |
|---|---|---|
| `all` (default), a screen or a flow | `style board` | Look at it in the throwaway copy. |
| `changed` | `style changed` | Only what the current diff changes visually, for UI being built now. Include new parts not yet linked in, if you can reach them; say if you can't. Compare each with the established screens around it. |
| An image or mockup | `style` with a screenshot attached, or a path to one | Critique the picture. Compare it with the screen in the throwaway copy where it is meant to live. Say what a still image can't show (hover, motion, other widths and themes) and don't score those. |
| Something not built yet | `style "a page for managing notification settings"` | There is nothing to score. Look at the closest existing screens in the throwaway copy, then give **Design direction** (below). |

**Every style review runs with the sandbox**, whatever the target. Before judging anything, do **Set up** from
[SKILL.md](SKILL.md): prepare the throwaway copy, start both `ui-review` previews, seed it and sign in. This includes an
image, a mockup and something not built yet, which are judged against the real app as it appears in that copy. Never look
at the app on any other address instead. If the copy can't be set up, say why, **Clean up** and stop: don't give scores,
critiques or design direction without it. Finish with **Clean up**, as in a full review.

Levels set how much is looked at (default `medium`):

| | low | medium | high |
|---|---|---|---|
| Screens (for `all`) | main screens (★) | every screen | every screen and its panels, dialogs and sheets |
| Widths | 1280, 375 | 1280, 375 | 1440, 1024, 768, 375 |
| Themes | one | both | both |
| States seen | as it loads | also empty, full, long content, open menus, hover, focus, selected, disabled | all of those, plus loading and error looks |
| Critiques, at most | 8 | 20 | 40 |

`--fix` has no meaning here: say so and ignore it.

## Looking, not testing

- Click, hover, type and resize only as far as needed to **see** something. Don't run flows, try to break controls, switch
  roles or stop the server. Don't save or delete anything just to see it; open the form or dialog and cancel.
- Take screenshots and study them. Judge what the eye sees first, then measure (`getBoundingClientRect`,
  `getComputedStyle`) to say exactly what is off: "the gaps are 8, 20 and 12px", not "spacing feels uneven".
- The page checks in `audit.js` help only with visual leads (contrast, tiny text, uneven gaps, cut-off text, overflow).
- Legibility is part of appearance: contrast, text size and targets that look too small count. Keyboard, screen reader and
  behaviour problems don't. If you happen to see something broken, mention it in one line under "Noticed, not reviewed"
  and suggest a normal `/ui-review`; don't investigate it.

## Scores

Score each area from 1 to 10 for the target as a whole, with one or two sentences of evidence naming what you saw. When
more than one screen is covered, also give each screen one overall score, so the weakest stand out.

| Area | What it asks |
|---|---|
| Layout and hierarchy | Does the eye land on the right thing first? Is it clear what belongs together? |
| Spacing and alignment | A consistent rhythm; things line up; padding matches between similar parts. The owner of this project notices spacing first. |
| Typography | A small, clear scale; readable sizes and line lengths; weight used with purpose. |
| Color and contrast | Restrained, meaningful color; legible; status readable without guessing. |
| Consistency | The same job looks the same everywhere; shared controls and tokens are used. |
| Components and states | Buttons, inputs, chips, menus and their hover, focus, selected, disabled and empty looks. |
| Density and breathing room | Neither cramped nor wastefully empty, for how often the screen is used. |
| Themes | Light and dark both look designed, not inverted. Leave out if only one was seen. |
| Phone | Looks made for a phone, not shrunk. Leave out if not seen. |
| Character and polish | Does it feel current, finished and like one product, or generic? |

Use the whole scale, and be strict:

| Score | Meaning |
|---|---|
| 1–3 | Looks broken or unfinished; gets in the way. |
| 4–5 | Works, but looks dated, cluttered or inconsistent. |
| 6 | Acceptable and unremarkable. Where most competent first versions land. |
| 7 | Good: clearly designed, with a few things a designer would fix. |
| 8 | Very good: holds up next to the best current products, with minor polish left. |
| 9–10 | Exceptional. Rare; say exactly what earns it. |

The **overall** score is your judgment, not an average; say what holds it back most. Don't raise scores to be kind or
lower them to look tough. If an earlier style report in `.ui-review/reports/` covered the same target at the same level,
show the old score beside each new one and say what changed. If the coverage differs, don't compare.

## Taste and rules

- Measure against `docs/ui-style-guide.md` (a draft, but the project's stated taste), the tokens in `app/src/app.css`, the
  colors and font in `app/ui.config.json`, and the app's best screens. Check `docs/removed-ui.md` before proposing
  something that was taken out.
- Don't propose what the style guide rules out. If you believe a rule is holding the design back, say so openly as a
  question for the owner.
- Separate **a problem** (misaligned, unreadable, inconsistent) from **a preference** (taste, where a reasonable designer
  could disagree), and label which each critique is.

## Design direction

Give this when the target isn't built yet, when the user asks what something should look like, or for any area scoring 5
or lower.

- Offer **two or three options that really differ** (in layout or hierarchy, not just color). For each: what it looks
  like, described concretely enough to build (structure, hierarchy, spacing and type from the app's tokens, which existing
  components it reuses, how it behaves visually on a phone, its empty state), what it's good at and what it costs.
- A small text wireframe helps. If the user wants to see options drawn, mock them with whatever visual tool is available,
  or as a scratch HTML file outside the project using the app's tokens. Never put mockups in project code.
- **Recommend one** and say why for this app and this use. If it depends on something you don't know (how often it's used,
  how much data it holds), say what, and ask.

## Report

**Don't call `ReportFindings`.** There are no findings in a style review, so nothing reaches the **Apply fixes** button.

Reply, in this order, keeping it scannable:

1. **Overall score** and two sentences on the verdict.
2. **Scorecard**: `| Area | Score | Why |`, then per-screen scores if there are several.
3. **Keep**: the few things that work well and shouldn't be lost in a redesign.
4. **Critiques**, strongest first, numbered `A1`, `A2`, …:

   | # | Type | Where | What you see | Change to | Impact | Effort |
   |---|---|---|---|---|---|---|

   Type is `problem` or `preference`. Impact is `High`, `Medium` or `Low`; effort `S`, `M` or `L`. Merge repeats into one
   row. Keep cells short. Over the level's limit, keep the best and say how many were cut.
5. **Design direction**, when it applies.
6. What wasn't looked at, "Noticed, not reviewed" if anything, and a link to the report.

Write the same to `.ui-review/reports/<YYYY-MM-DD-HHMM>-style.md`, with the arguments and coverage, a `Status` column on
the critiques (`open`, `applied`, `declined`), and under each critique enough detail (screen, width, theme, measurements,
likely files) to build it in a later session. Text only: don't promise saved screenshots.

## Applying critiques

Change nothing during the review. Apply only when the user asks in their own words, by number ("apply A1 and A4") or by
naming a design option. A style review doesn't require fixing functional findings first.

1. If it isn't clear which are meant, ask. For "all of them", leave out preferences until the user confirms them, since
   those are their call.
2. Make only the visual change asked for. If it would need behaviour, server or data changes, say so before doing it.
3. Recheck in the throwaway copy at the widths and themes concerned, check that screens sharing the changed styles still
   look right, and run the tests and type checks as in SKILL.md's **Fix**. Never commit.
4. Update each status in the report. Don't re-score unless asked; a new `style` run does that.

Then **Clean up**.
