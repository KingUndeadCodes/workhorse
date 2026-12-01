# How to use `/ui-review`

`/ui-review` is a Claude skill that reviews Workhorse's interface by using it in a browser. It's the UI counterpart to
`/code-review`, which reads code.

It has two modes:

| Mode | Command | Answers | You get |
|---|---|---|---|
| Full review | `/ui-review` | "What's wrong, and what could be better?" | Ranked findings and a table of suggestions |
| Style review | `/ui-review style` | "How does this look, and how should it look?" | Scores, critiques and design options |

## Before you start

- Use Claude Code in the **desktop app**. The skill needs its built-in browser.
- Start the session in the Workhorse repository.
- Install the dependencies once, with `npm install` in both `app/` and `server/`.
- Leave ports **8791** and **5183** free. Your usual app on 5173 and 8787 can keep running, and doesn't need to be.
- Type the command yourself. Claude can't start it for you.

If `/ui-review` isn't in the command list, start a new session.

## Keeping the cost down

- **Start a new session for each review.** A review makes dozens of requests, and each re-reads the whole conversation.
  In one style review started in a very long session, the first six requests re-read about 5.7 million tokens, over a
  third of the run's total. Claude is told to ask before starting in a long session.
- **Review only what you need.** A named screen or `low` costs much less than `high all`.

## Command format

```
/ui-review [style] [low|medium|high] [target] [--fix]
```

Everything is optional and can go in any order. With nothing added, you get a full `medium` review of the whole app.

### Targets

| Target | Reviews |
|---|---|
| `all` (default) | The whole app, to the depth of the level |
| A screen or flow, such as `board`, `backlog` or `teams` | Just that part. The screens are listed in [screens.md](../.claude/skills/ui-review/screens.md) |
| `changed` | Only what your changes can affect |
| An image or mockup (style only) | The picture you attach or give the path to |
| A description in quotes (style only) | Something you haven't built yet |

`changed` includes uncommitted work **and every commit on your branch that isn't in the default branch**. On a branch
that's far ahead, that can be most of the app.

### Levels

A higher level takes longer. To try the skill out, start with `low` or name one screen.

| Full review | low | medium | high |
|---|---|---|---|
| Screens | Main screens and flows | Every screen | Every screen |
| What's checked | First-time and everyday use, plus automated checks | All 8 perspectives | All 8 perspectives |
| Widths | Computer and phone | Computer and phone | Four widths |
| Themes | One | Both | Both |
| Languages | English | Three | All eight |
| Roles | Owner | Owner, plus guest and member on main screens | All four |
| Failure cases | None | Stopped server, one refused save | Also slow network, each kind of save refused and reconnecting |
| Findings, at most | 8 | 15 | 30 |
| Suggestions, at most | 8 | 20 | 40 |

The eight perspectives are: first-time user, everyday work, keyboard and screen reader, phone and tablet, visual
consistency, long content and languages, user roles, and failures.

## Full review

```
/ui-review
/ui-review low
/ui-review medium board
/ui-review high changed
```

### Findings

A finding is something broken, confusing, hard to access or inconsistent. Claude is told to reproduce each one before
reporting it. They appear in a findings card, ranked:

| Rank | Meaning |
|---|---|
| **Important** | Blocks or breaks a task, loses or misstates data, shuts out keyboard, screen reader or phone users, or fails accessibility standards (WCAG 2.1 AA) on a main flow |
| **Pre-existing** | Used only with `changed`: a real problem your changes didn't cause or worsen |
| **Nit** | Minor or cosmetic, but still wrong |

Open a row to see the steps that reproduce it. The file shown is the code behind the problem.

### Suggestions

A suggestion is about something that's acceptable now but could be better: faster to use, more modern or more complete.
Suggestions have their own table in Claude's reply and in the report. **They aren't in the findings card.**

| Column | Meaning |
|---|---|
| `#` | `S1`, `S2` and so on. Use it to ask for a suggestion |
| Impact | `High`, `Medium` or `Low` |
| Effort | `S` (one contained change), `M` (several parts, or some server work) or `L` (a new feature, data change or new dependency) |

The rule that separates them: if leaving it alone means something stays broken, wrong, confusing, inaccessible or
inconsistent, it's a finding.

## Style review

A style review judges **appearance only**. It doesn't test whether features work.

```
/ui-review style
/ui-review low style board
/ui-review style changed
/ui-review style "a notification settings page"
```

For a mockup, attach the image and type `/ui-review style`.

### What you get

- **Scores** from 1 to 10, overall and by area: layout, spacing, typography, color, consistency, components and their
  states, density, themes, phone, and character. Areas that weren't seen aren't scored.
- **Keep:** what already works and shouldn't be lost.
- **Critiques**, numbered `A1`, `A2` and so on. Each is marked as a **problem** or a **preference** (a matter of taste).
- **Design options** for anything unbuilt, anything scoring 5 or lower, or whenever you ask what something should look
  like: two or three different approaches and a recommendation. Ask if you want them mocked up. Unbuilt designs aren't
  scored.

| Score | Meaning |
|---|---|
| 1–3 | Looks broken or unfinished |
| 4–5 | Works, but looks dated, cluttered or inconsistent |
| 6 | Acceptable and unremarkable |
| 7 | Good, with a few things a designer would fix |
| 8 | Very good, with minor polish left |
| 9–10 | Exceptional, and rare |

Scores are Claude's judgment, not a measurement. Use the reasons given for each score to decide whether you agree.
Later reports compare scores only when they cover the same target at the same level.

### Using it while you design

1. Before building, describe the screen: `/ui-review style "a notification settings page"`.
2. Pick a design option, or say what you'd change about it.
3. While building, run `/ui-review style changed`, or name the screen if your branch has many other changes.
4. When it works, run a full review of that screen.

Critiques follow the project's [style guide](ui-style-guide.md). It's still a draft, so if a rule is holding a design
back, the review should put that to you as a question.

## Making changes

A review changes no project code unless you ask. It never commits.

### Fixing findings

Any of these fixes findings:

- Add `--fix`: `/ui-review low board --fix`
- Click **Apply fixes** on the findings card.
- Ask, for example "fix findings 1 and 3".

Claude is told to recheck each fix in a temporary copy, run the tests and say which fixes it couldn't verify.

**Apply fixes**, `--fix` and "fix everything" don't include suggestions.

### Applying suggestions

Ask by number: "apply S2 and S5". If findings are still open or were skipped, Claude lists them first and asks whether
to fix them before continuing. Fixing them first is recommended, but you can choose to go ahead.

### Applying style critiques

Ask by number ("apply A1 and A4") or name a design option. You don't need to fix functional findings first. `--fix`
does nothing in a style review.

### In a new session

In the session that ran the review, just ask. A new session doesn't have the skill's instructions loaded, and typing
`/ui-review` starts another review. Point Claude to both files instead, using your report's real name:

> Apply S2 and S5 from `.ui-review/reports/<report>.md`. Follow `SKILL.md` and `fix.md` in `.claude/skills/ui-review/`.

For a style report, name `style.md` instead of `fix.md`.

## Your data and safety

Every review runs against a **temporary copy** (a sandbox) of Workhorse at `http://localhost:5183`. That includes every
style review, even of a mockup or a screen you haven't built: it's compared with the app in the copy. If the copy can't be
set up, the review stops.

- The setup script copies the server's **code only**. The copy starts with an empty database and new keys. Your data,
  keys, GitHub connections and `.env` settings aren't copied.
- It's filled with demo data and temporary demo accounts, including awkward cases such as very long names.
- The copy's server accepts connections only from your computer.
- The skill tells Claude not to touch your usual app, connect to GitHub, turn on webhooks or follow outside links, and
  to delete the copy when it finishes.

The copy is separate for **data**, not for code. It shows your real app code, so fixes made during a review change your
project. Check them before committing.

The first three points are built into the setup script. The fourth is an instruction Claude follows, not a technical
block.

## Reports

Reports are saved in `.ui-review/reports/`, named by date and time. Style reports end in `-style.md`. They include
what was and wasn't covered, and stay after the copy is deleted.

Git ignores this folder, so reports aren't committed. Copy one elsewhere if you want to share or keep it with the
project.

**Read the coverage section.** A short list of findings doesn't mean that untested areas are fine.

## Limits

- It doesn't replace testing on a real phone, with a real screen reader or with real users.
- It uses emulated screen sizes in one built-in browser, so it can miss problems specific to other browsers or devices.
- The automated page checks only point to possible problems. They can miss things and raise false alarms.
- It isn't a security review. Use `/security-review` for permissions and other security concerns.
- Claude checks translations only where it can judge them. Ask fluent speakers to confirm wording.

## Troubleshooting

| Problem | What to do |
|---|---|
| The command is missing | Start a new session in the Workhorse repository |
| The copy says "Couldn't reach the Workhorse API" and "No project found" | The browser remembers a project from an earlier copy. Ask Claude to run `__ui.fresh()` and sign in again |
| A port is already in use | Ask Claude to stop servers left over from an earlier review. If another program has the port, close it |
| `server/node_modules is missing` | Run `npm install` in `server/` |
| A run stopped partway | Ask Claude to run the skill's cleanup steps |
| Server changes don't show in the copy | The copy doesn't reload server code. Ask Claude to stop its server, sync the copy and start it again |

To delete a leftover copy yourself, first make sure both review servers are stopped, then run this from the repository
root:

```bash
node .claude/skills/ui-review/scripts/sandbox.mjs clean
```

## Changing the skill

Everything is in `.claude/skills/ui-review/`.

| File | What it controls |
|---|---|
| `SKILL.md` | What every run needs: modes, arguments, safety rules, setup, browser habits and cleanup |
| `full.md` | The full review: levels, steps and how findings are reported |
| `fix.md` | Fixing findings and applying suggestions. Read only when changes are asked for |
| `perspectives.md` | What each perspective checks, and ways to try to break the UI |
| `screens.md` | The list of screens and main flows. Update it when you add a screen |
| `suggestions.md` | What counts as a suggestion and how it's rated |
| `style.md` | The style review, its scoring and design options |
| `scripts/sandbox.mjs` | Creates, runs and deletes the temporary copy |
| `scripts/seed-extras.mjs` | Extra demo data |
| `scripts/drive.js` | Page helpers that move around, measure and report in a few lines of text |
| `scripts/audit.js` | Automated page checks, run through the helpers |

The skill also relies on the `ui-review-api` and `ui-review-app` entries in `.claude/launch.json`.

If you change what the skill does, update this guide too.
