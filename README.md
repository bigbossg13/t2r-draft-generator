# T2R Draft Generator

**Live site:** https://bigbossg13.github.io/t2r-draft-generator/

Offseason Fantasy FIRST picklist generator for Tractor2Robotics. Static site, made for GitHub Pages. There's no build step.

## What it does

- **Data**
  - Statbotics EPA for 2023–2026 loads automatically, no key needed.
  - TBA OPR and awards load with a TBA read key.
- **T2R desirability formula**, ported from [T2R-SeasonBot](https://github.com/bigbossg13/T2R-SeasonBot) `AutoRank.py`:
  - Shooter EPA = average normalized EPA for 2024 and 2026 (shooter games).
  - Pick/place EPA = average normalized EPA for 2023 and 2025 (pick-and-place games).
  - Awards = Impact 60 · Engineering Inspiration 45 · Technical 20 · Culture 5, matched by keyword.
  - Desirability = 0.50·shooter + 0.25·pick/place + 0.25·awards. Each part is min-max scaled to 0–100 within the team pool.
  - EPA trend = slope of normalized EPA per season (increasing / flat / decreasing, threshold 0.5) plus the first→last change.
  - Weights and award keywords and points can be edited. EPA trend and OPR can be added as extra weights (both 0 by default).
- **Team pools**: a 2027 SLFF region (Northeast, South, Central, Midwest, West/Pacific, Europe, Brazil). These come straight from the league sheet's Regions tab (each team in one region as a 1-Play or 2-Play), frozen in `js/region-rosters.js`. Re-sync after the sheet changes with `node scripts/freeze-regions.mjs`, an event roster (TBA event key, including offseason events), an FRC district (2027 rosters from TBA, or 2023–2026 rosters from Statbotics; you can also type a key like `2027fim` in the event box), pasted team numbers, or all teams active in 2026.
- **Picklists**
  - Lists save automatically in your browser. You can rename, duplicate, or delete them, and back up or import them as JSON. Each list can be exported to CSV.
  - Reorder teams by dragging, by typing a rank, or by saving a column sort as the order (with undo).
  - Mark teams as taken, and undo the last one. Clicking a column header sorts the view only; **Save this order** makes it the list's order. In **double-picks mode** a team can be picked twice before it leaves the board.
  - Notes for each list, plus notes for each team that carry across all lists.
  - **Copy for Discord** copies only the team numbers still available, in list order. Options: one per line, comma, or space; top N; numbered.

## Deploy on GitHub Pages

1. Settings → Pages → Source: **GitHub Actions**.
2. (Optional but recommended) Settings → Secrets and variables → Actions → add `TBA_KEY` with your TBA read key. The deploy workflow then builds `data/snapshot.json` with EPA, OPR and awards, so the site loads instantly for everyone. The snapshot rebuilds on each push to `main` and weekly.
3. Push to `main`, or run the workflow by hand.

Without the secret, the site still works. EPA loads live from Statbotics. Anyone can paste their own TBA key in ⚙ Settings, which is stored only in their browser, then use **Data → Load OPR & awards**.

## Local

```bash
python3 -m http.server 8000
```

Then open http://localhost:8000. To build a data snapshot locally:

```bash
TBA_KEY=yourkey node scripts/build-data.mjs
```

## Match 13 ratings (optional second source)

The snapshot build also pulls [Match 13](https://www.match13.com) xP ratings for 2023–2026 when the repo secret `M13_KEY` is set (make a key at match13.com/account). Pick **Rating source → Match 13 xP** in the Generate panel to score with them instead of Statbotics EPA. If Statbotics is down at build time, the build keeps the last good Statbotics data; if there is none at all, it runs on Match 13. Match 13's API doesn't allow browser requests, so its data only refreshes when the site redeploys (every push and weekly).

## Region rosters stay in sync with the league sheet

`.github/workflows/sync-regions.yml` re-reads the Regions tab of the league sheet every hour. When a team's region or 1-Play/2-Play changes, it commits the new `js/region-rosters.js` (the commit message lists every change, e.g. `2481: Midwest 2-Play → Central 2-Play`) and redeploys. If the sheet looks broken mid-edit (an empty region, dozens of teams changed at once), it changes nothing and the run fails, so GitHub emails you. Run it on demand from the Actions tab (**Sync regions from league sheet → Run workflow**), or locally with `node scripts/freeze-regions.mjs`. Saved lists made before a change show a **Region list changed · Sync** button.

## Live SLFF drafts

The SLFF API needs a free key (message Brennan on the Fantasy First Discord). One person on the team board pastes it into **Settings → SLFF API key** with **Share with the team board** ticked; it's stored on the passcode-protected board (`meta/slffKey`) and everyone who joins gets live picks with nothing to paste. Untick the box to keep a key in just your own browser (a personal key wins over the board's). It's never committed to the repo. Without a key the site makes no SLFF requests.

Region lists and 2027 district lists link themselves to the matching draft on [slff.brennanbibic.com](https://slff.brennanbibic.com) when opened, with our team picked out. Use **Link SLFF draft** to choose a different one; **Unlink** keeps a list unlinked.

A linked list strikes off every drafted team with who took it and the pick number, highlights our picks, and shows who's on the clock. The next-pick card and Copy for Discord skip drafted teams. The link is saved with the list; the picks always come from SLFF.

How often it checks, while the list is open:

| When | Live draft | Not started yet |
| --- | --- | --- |
| 5 to 8 PM Pacific | every 15 seconds | every minute |
| After 8 PM, while picks are still being made (2 AM at the latest) | every 15 seconds | hourly |
| Rest of the day | hourly | hourly |

Closed and Finalized drafts are saved in the browser and never checked again. SLFF allows 20 requests a minute per key, so on the team board one browser does each check and shares the result with everyone through `meta/slffLive`. Click "updated …" in the draft bar to check right away.

**Drafts** in the top bar shows every draft we're in. Together those get at most one request every 5 seconds for the whole team, with drafts where our turn is close going first.

## Draft night

- **Draft mode** is a full-screen view with the clock, next pick, search and list. It opens by itself when the open list's draft is picking, and stays closed for the day once you exit it.
- **Will they last?** Percentages show the chance a team is still available at our next turn. `js/snake.js` simulates the picks before ours. The spread was fitted to 311 real picks from the first five 2027 district drafts; checked against those same picks, teams given about 30% lasted 32% of the time and teams given about 70% lasted 68–73%.
- **Alerts** (Settings) play a sound and show a browser notification when our turn is close in any draft. The site has to be open in a tab. Phone browsers show the message on the page only.
- **Tags** (Must have, Sleeper, Avoid) are shared through `meta/tags`. Avoid teams are skipped by the next-pick card and left out of Copy for Discord.
- **Compare rosters** in the draft bar scores every fantasy team's picks with our formula.
- **Earlier versions** (⋯ menu) keeps up to about 30 past saves of each team list in `meta/history`. **Archive list** folds old lists away for everyone.

## Formula check

**Formula → Test on past seasons** ranks 2025 and 2026 teams using only the seasons before, then measures how many event points the top picks went on to earn. The points are TBA's district-style event points from each team's first two regionals or district events, added to the snapshot at build time.

## Team board (shared lists)

Lists can be shared live with the whole team through Firebase Realtime Database (project `t2r-drafts`, config in `js/team.js`).

- **Join:** click **Join team board** under Saved lists, enter the team passcode and your name. The first person to use a new passcode creates the board.
- **What's shared:** team-board lists (order, picks, double picks, list notes, name) and per-team scouting notes. Once you join, every new, duplicated or imported list goes on the board. Lists saved in your browser before you joined show under "Not on the team board" until you **Share to team** or delete them. The list groups stay folded to the open list; **Show all** expands them.
- **Simultaneous edits** are merged field by field; picks merge team by team, so two people marking picks at once never lose one.
- **Security:** a board lives at `/boards/<sha256 of passcode>`, and the rules deny listing `/boards`, so only people who know the passcode can find or edit it. Use a passphrase that's hard to guess. To lock everyone out, change the passcode (start a new board) and share lists to it.

The security rules live in `firebase/database.rules.json`. Paste them into Firebase console → Realtime Database → **Rules** → Publish whenever they change.

## Code map

Plain ES modules with no build step. The deploy swaps `__BUILD__` in each import for the commit, so browsers always load matching files.

| File | What it does |
| --- | --- |
| `js/app.js` | Starts the site |
| `js/store.js`, `js/dom.js` | Shared state and saved settings; small page helpers |
| `js/scoring.js` | The T2R formula |
| `js/api.js`, `js/data.js` | Statbotics, TBA and Match 13 requests; loading them into the site |
| `js/regions.js`, `js/region-rosters.js`, `js/pools.js` | Regions, their rosters (generated, don't edit) and team pools |
| `js/generator.js`, `js/settings.js` | New list panel; Settings window and theme |
| `js/lists.js`, `js/picks.js`, `js/transfer.js` | Saved lists; marking teams taken; Discord copy, CSV and backups |
| `js/list-view.js`, `js/table.js`, `js/next-pick.js`, `js/drawer.js` | The list, its sorting and dragging, the next-pick card, team details |
| `js/slff.js`, `js/draft.js`, `js/draft-link.js` | SLFF requests; following a live draft; linking a list to one |
| `js/draft-mode.js`, `js/all-drafts.js`, `js/alerts.js`, `js/rosters.js` | Draft mode; the all-drafts page; turn alerts; roster comparison |
| `js/snake.js`, `js/odds.js` | Snake order and survival odds; showing them for a list |
| `js/tags.js`, `js/compare.js`, `js/history.js` | Shared tags; side-by-side teams; earlier versions |
| `js/backtest.js`, `js/formula-check.js` | The formula check and its window |
| `js/team.js`, `js/board.js` | Firebase sync; the team board window |
| `scripts/` | Builds the data snapshot and syncs regions from the league sheet |
