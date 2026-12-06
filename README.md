<h1>Workhorse</h1>

**Workhorse is a self-hosted issue tracker**: projects, boards, backlogs, sprints and workflows you define yourself. Its twist is AI agents you can attach to a ticket and let work it, within limits you set: what they may do, what needs your approval, and how much they can spend. It runs on your own machine, and every change is recorded in an auditable event log.

<!--
<p align="center">
  <img src="docs/assets/banner.svg" alt="Workhorse: issue tracking that does some of the work itself" width="100%">
</p>
-->

<!-- Badges, hidden for now:
<p align="center">
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-blue.svg"></a>
  <img alt="Svelte 5" src="https://img.shields.io/badge/Svelte-5-ff3e00?logo=svelte&logoColor=white">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178c6?logo=typescript&logoColor=white">
  <img alt="Hono" src="https://img.shields.io/badge/Hono-API-e36002?logo=hono&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-WASM-003b57?logo=sqlite&logoColor=white">
  <img alt="Ollama" src="https://img.shields.io/badge/Ollama-local%20agents-111111">
</p>
-->

<p align="center">
  <img src="docs/screenshots/hero.png" alt="Workhorse's board and backlog" width="100%">
</p>

<p align="center">
  <a href="#-what-you-get">Features</a> &nbsp;·&nbsp;
  <a href="#-take-a-tour">Tour</a> &nbsp;·&nbsp;
  <a href="#-agents-on-a-leash">Agents</a> &nbsp;·&nbsp;
  <a href="#-quick-start">Quick start</a> &nbsp;·&nbsp;
  <a href="#-project-docs">Docs</a>
</p>

---

## ✨ What you get

<table>
  <tr>
    <td width="33%" valign="top">
      <h4>🗂️ Plan and track</h4>
      Projects, a drag-and-drop board, a backlog, sprints, epics, story points, labels, priorities, due dates and custom fields.
    </td>
    <td width="33%" valign="top">
      <h4>🔀 Your own workflow</h4>
      Define statuses and transitions, require fields before a move, and let the editor check every to-do can still reach done.
    </td>
    <td width="33%" valign="top">
      <h4>🤖 Agents with limits</h4>
      An agent works a ticket for its whole life, using local Ollama models. Allowed actions, approvals and budgets are per agent.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>⚙️ Automations and webhooks</h4>
      No-code rules (trigger, conditions, actions) and HMAC-signed outbound webhooks for everything else.
    </td>
    <td valign="top">
      <h4>👥 Teams</h4>
      Nested teams, loans of people between teams, and notifications for the people who need them.
    </td>
    <td valign="top">
      <h4>🔍 Search that predicts</h4>
      Type <code>assignee:</code> or <code>label:bug</code> and pick from the list. Every member, label and status is one arrow key away.
    </td>
  </tr>
  <tr>
    <td valign="top">
      <h4>📈 Insights</h4>
      Time spent and the most active tickets over a day, a week or 30 days.
    </td>
    <td valign="top">
      <h4>✍️ Writing that works</h4>
      Markdown with <code>@mentions</code>, <code>:emoji:</code> shortcodes, highlighted code and numbered lines you can customise.
    </td>
    <td valign="top">
      <h4>🌍 For everyone</h4>
      Keyboard-first drag and drop, a phone layout, accessibility built in, and 8 languages.
    </td>
  </tr>
</table>

Self-hosted, single workspace, and **auditable**: every change is an event in an append-only log. The only outside
service is optional GitHub linking, where each person connects their own account.

---

## 🎬 Take a tour

### Plan the sprint

Sprints sit above the backlog with their points. Start the next one, complete the current one, and drag
work between them. Everything stays reachable from the keyboard too.

<img src="docs/screenshots/backlog.png" alt="The backlog, split into an active sprint, a closed sprint and a future sprint" width="100%">

### Dig into a ticket

The ticket slides in beside the board, so you never lose your place. It even warns you when the story
points and the due date don't add up.

<img src="docs/screenshots/issue.png" alt="A ticket open beside the board, with assignees, labels, epic, priority, story points and a due-date warning" width="100%">

### Know where the time went

The Stats screen charts the time logged across the workspace and ranks the tickets with the most activity. Switch between the last 24 hours, a week and 30 days to see where the team's effort is actually going.

<img src="docs/screenshots/insights.png" alt="Time spent chart and the most active tickets" width="100%">

---

## 🤖 Agents on a leash

An agent is a teammate you configure, not a black box. Every run goes through the same gates.

```mermaid
flowchart LR
    E(["Something happens<br/>on a ticket"]) --> A["Agent reads the ticket,<br/>its comments and its own history"]
    A --> D{"Proposes<br/>actions?"}
    D -- "no" --> N(["Nothing happens"])
    D -- "yes" --> P{"Approval<br/>needed?"}
    P -- "no" --> X["Actions run"]
    P -- "yes" --> H(["You approve or reject"]) --> X
    X --> L[("Recorded in the<br/>event log")]
```

| You control | How |
|---|---|
| **What it may do** | Allowed actions per agent: comment, change status, assign, set a field, read or write a repo file |
| **When it needs you** | Approve everything, approve only certain actions, or let it run |
| **How much it can spend** | Runs per hour, runs per day, and token use is recorded for every run |
| **What it sees** | Just the thread, the ticket, the whole project or the workspace |
| **Where it runs** | Your own [Ollama](https://ollama.com) server. Nothing is sent to a hosted model |

Anything an agent writes to a repo goes to its own branch. A person still does the merge.

---

## 🚀 Quick start

Requires **Node.js**.

```bash
(cd server && npm install)
(cd app && npm install)
./dev.sh
```

`./dev.sh` starts the API on <http://localhost:8787> and the app through Vite, and loads a gitignored
`.env` if there is one. Open the address Vite prints and sign up. The first account becomes the workspace owner.

<details>
<summary><b>Run the two halves separately</b></summary>

```bash
cd server && npm run dev   # API on http://localhost:8787
cd app && npm run dev      # Vite dev server, proxies /api and /ws to the API
```
</details>

<details>
<summary><b>⚙️ Configuration</b></summary>

All settings are environment variables, usually put in `.env`.

| Variable | What it does | Default |
|---|---|---|
| `OLLAMA_HOST` | Where agents find their Ollama server | `http://localhost:11434` |
| `OLLAMA_NUM_CTX` | Context window given to the model. Ollama's own default is small and drops the instructions when a prompt overflows | `8192` |
| `GITHUB_OAUTH_CLIENT_ID` / `GITHUB_OAUTH_CLIENT_SECRET` | Enables one-click **Connect GitHub** (without them, people paste a personal access token) | unset |
| `PUBLIC_URL` | Public address of the API, used to build the OAuth callback (for example `http://localhost:8787`) | unset |
| `JWT_SECRET` | Signing key for sign-in tokens | generated once and stored in `server/data/jwt.secret` |
</details>

<details>
<summary><b>🐙 GitHub integration (optional)</b></summary>

Each person can connect their own GitHub account in Settings, Git, so projects can link a repo, tickets
can create branches, and agents can commit under a real person's credential. The OAuth App's callback
URL is `<PUBLIC_URL>/api/git-connections/github/oauth/callback`. Setup, attribution rules, security
notes and troubleshooting are in [`docs/github-integration.md`](docs/github-integration.md).
</details>

<details>
<summary><b>🔍 Search syntax</b></summary>

The filter bar understands keys and plain words. Typing a key such as `assignee:` lists every match.

```text
assignee:ada label:bug priority:high login crash
```

Keys: `assignee`, `team`, `label`, `priority`, `type` and `status`. Words that aren't a filter match issue titles.
</details>

<details>
<summary><b>✍️ Markdown extras</b></summary>

Comments and descriptions take regular markdown, plus:

- **Mentions:** `@Ada Lovelace`. Typing `@` opens a people picker.
- **Emoji:** `:apple:`, `:tada:`, `:+1:`. Typing `:` and two letters opens a picker.
- **Code with options:** put them after the language on the opening fence.

````text
```js start=40 highlight=2,4-5
...
```
````

| Option | Effect |
|---|---|
| `start=N` | Number the first line N |
| `nolines` or `lines=false` | Hide the line numbers |
| `highlight=3,5-7` | Mark lines, counted from 1 at the top of the block |
</details>

<details>
<summary><b>🧱 How it fits together</b></summary>

```mermaid
flowchart LR
    App["Svelte 5 app<br/>(app/)"] -- "REST + WebSocket" --> API["Hono API<br/>(server/)"]
    API --> State[("state.db<br/>read model")]
    API --> Log[("events.db<br/>event log")]
    Log --> Rules["Automations"]
    Log --> Agents["AI agents"]
    Log --> Hooks["Webhooks"]
    Log --> Notes["Notifications"]
    Agents -. "Ollama" .-> Model(["Local model"])
```

- **Frontend** (`app/`): Svelte 5 and Vite, in TypeScript.
- **Backend** (`server/`): Hono and Kysely over sql.js (SQLite compiled to WebAssembly), with live updates over WebSocket.
- **Shared** (`domain/`): the TypeScript types used by both sides.

Data lives in two SQLite files. `state.db` is the source of truth for entities. `events.db` is a
durable, sequenced log that automations, agents, webhooks and notifications react to. The full
write-up is in [`docs/backend-architecture.md`](docs/backend-architecture.md).
</details>

<details>
<summary><b>🎨 Customising the look</b></summary>

`app/ui.config.json` sets the font and the colour styles, and Settings lets each person
pick one. The palette rules are in [`docs/ui-style-guide.md`](docs/ui-style-guide.md).
</details>

<details>
<summary><b>✅ Running the checks</b></summary>

```bash
cd server && npx tsc --noEmit && npx vitest run
cd app && npm run check && npm test
```
</details>

---

## 📚 Project docs

| Doc | What's in it |
|---|---|
| [`backend-architecture.md`](docs/backend-architecture.md) | Backend architecture reference |
| [`github-integration.md`](docs/github-integration.md) | GitHub setup, how commits are attributed, API, troubleshooting |
| [`ui-style-guide.md`](docs/ui-style-guide.md) | UI colour and style conventions |
| [`project-plan.md`](docs/project-plan.md) | Whole-project roadmap and subsystem status |
| [`plans/AGENTS_PLAN.md`](docs/plans/AGENTS_PLAN.md) | Spec for the agent and automation subsystem |
| [`plans/GIT_OAUTH_PLAN.md`](docs/plans/GIT_OAUTH_PLAN.md) | Design record for GitHub OAuth linking |

## 📄 License

[MIT](LICENSE)

---