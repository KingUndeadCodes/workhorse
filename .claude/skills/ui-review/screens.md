# Screens and flows

There are no URLs inside the signed-in app: reach screens by clicking. Components are in `app/src/lib/components/`.
★ = covered at `low`. Check this list against the code at the start of a run; if a screen is missing here, cover it anyway
and say the list needs updating.

## Signed out

| Screen | How to reach it | Components |
|---|---|---|
| Landing ★ | `/` when signed out | `LandingPage`, `LandingShowcase` |
| Log in, sign up ★ | "Log in" / "Get started" | `Login`, `PasswordToggle` |
| Privacy, terms, accessibility | `/privacy`, `/terms`, `/accessibility`; check back and forward | `PrivacyPolicy`, `TermsOfUse`, `AccessibilityStatement`, `PolicyPage` |

## Signed in

| Screen | How to reach it (computer · phone) | Components |
|---|---|---|
| Frame ★ | sidebar and top bar · top bar and bottom bar | `AppShell`, `Sidebar`, `TopBar`, `MobileNav`, `LoadingShell` |
| Board ★ | "Board"; also the sprint/all-issues switch | `Board`, `MobileBoard`, `IssueCard`, `BoardScope`, `EmptyBoard`, `KeyboardNavHint` |
| Search and filters ★ | above board and backlog | `SearchFilterBar` |
| Issue panel ★ | click a card or row | `IssueDrawer`, `AssigneePicker`, `LabelPicker`, `LinkedIssues`, `LinkPicker`, `CommentThread`, `MarkdownEditor` |
| New issue ★ | "+ New…" · centre "+" | `NewIssueModal` |
| Backlog ★ | "Backlog"; sprints: create, start, complete | `Backlog` |
| My Issues | sidebar · "More" | `MyIssuesView` |
| Stats | bar-chart icon · "More" | `Stats` |
| Notifications ★ | bell | `NotificationBell` |
| Profile card | click or hover a person's name or avatar | `ProfileCard` |
| Account menu | top-right avatar · "More" | `TopBar`, `MobileNav` |
| Toasts | appear after actions and failures | `ui/Toaster` |

## Settings (gear icon · "More")

A tab list on a computer; on a phone, a menu you drill into with a Back button. Component: `Settings` plus those named.

| Tab (`SETTINGS_TABS` id: label) | Extra components |
|---|---|
| Profile | `AccountSettings` |
| Appearance: theme and language | |
| Project | `ProjectSettings` |
| ProjectGit: Repository | `ProjectSettings` |
| Members: roles, invites, removal | `MembersSettings` |
| Teams ★: tree, members, leads, loans | `TeamsSettings` |
| Labels | |
| Fields | |
| Workflow | `WorkflowDiagram`, `StatusNode` |
| Automations | `AutomationsSettings` |
| Agents | `AgentsSettings`, `AgentForm`, `AgentOverviewModal` |
| Git: Connections (don't connect anything) | `GitConnectionsSettings` |
| Webhooks (don't enable one) | `WebhooksSettings` |
| Features: switching modules off hides screens; check each still makes sense | `FeaturesSettings` |

## Core flows ★

1. Sign up as a new person and land somewhere useful. Log out and back in.
2. Create an issue with a type, epic, priority, assignees and labels, and find it on the board.
3. Open it; edit title, description (with an @mention) and fields; comment and reply; link another issue.
4. Move it to done by dragging, by the panel's status control and by keyboard; try a move the workflow refuses.
5. Find it by search text and by filters; save a view and use it.
6. Plan a sprint: create it, move issues in, start it, complete it with unfinished work.
7. Check the notifications that a second person receives from the steps above.

A flow counts as covered only when every step in it was done, including each way of moving a ticket.

`low` runs flows 2 to 5. Higher levels run all of them, plus create, edit and delete on every Settings tab (do Features
and Members removal last: they change what the rest of the run can see).

## The seeded copy

Projects `Checkout Platform` (CHK: closed, active and upcoming sprints, every status), `Mobile App` (MOB), `STRESS`
(long and hostile content, 40+ backlog issues) and `Empty project` (EMPTY). Teams nest under Engineering, with one very
long name, an empty team and a loan to QA. One person has a very long name and email. There is an automation, an agent
(its runs fail, on purpose) and a switched-off webhook. The server also creates an empty "My Project", which the owner lands
on at first sign-in.
