# Putting Botman Infinite online

Two parts, both free:

1. **The website**, on GitHub Pages, published from this repository.
2. **The world leaderboard**, on Google Firebase (Cloud Firestore, free "Spark" plan).

The game works without either. Offline play keeps a local score table and
supports Save and quit.

## 1. The website (GitHub Pages)

The workflow in `.github/workflows/pages.yml` runs the tests on every pull request.
On every push to `main` it also publishes the game.

1. Merge the pull request with the game into `main`.
2. In the repository, open **Settings → Pages**.
3. Under **Build and deployment → Source**, choose **GitHub Actions**.
4. Open **Actions → Test and publish → Run workflow** (or push anything to `main`).

Play at `https://wiegerthefarmer.github.io/botman-infinate/`. The original
`https://wiegerthefarmer.github.io/jumpman-infinate/` link forwards to the new
site through the account Pages repository.

## 2. The world leaderboard (Firebase)

You need a Google account. The free Spark plan is plenty: it allows 50,000 reads
and 20,000 writes a day, and a free project is never paused for being quiet.
Don't add billing.

1. Go to <https://console.firebase.google.com> and choose **Create a project**.
   Name it, for example, `botman-infinite`. Google Analytics isn't needed.
2. In the project, open **Build → Firestore Database → Create database**. Pick the
   location nearest your players, and start in **production mode**.
3. On the database's **Rules** tab, replace everything with the contents of
   [`firestore.rules`](firestore.rules) and choose **Publish**. The rules:
   - let anyone read the tables and post a run;
   - let nobody change or delete a run;
   - refuse anything that doesn't look like a real run (bad initials, impossible
     scores, a daily-table entry with another day's code, and so on).
4. Open **Project settings** (the gear) **→ General → Your apps → Add app → Web**
   (the `</>` icon). Register it with any nickname; you don't need Firebase Hosting.
5. From the config it shows, copy two values, **projectId** and **apiKey**, into
   [`src/online-config.js`](../src/online-config.js), or send them to Claude to
   commit.

The web API key isn't a secret. It only says which project to talk to, and the
security rules decide what anyone may do. It belongs in the page.

To stop other websites from using your key, you can restrict it. In the
[Google Cloud console](https://console.cloud.google.com/apis/credentials), open
the browser key for the project, and under **Application restrictions** choose
**Websites** and add `https://wiegerthefarmer.github.io/*`.

### Publish Firestore rules from the repository

Run `npm ci` to install the pinned Firebase CLI. Sign in with a Google account
that can deploy rules to `botman-infinite`, then verify that project appears in
the list.

```sh
npm run firebase:login
npm run firebase:projects
```

When a change edits `docs/firestore.rules`, run `npm run firebase:deploy-rules`
after verification and confirm the CLI reports a successful deploy. Changes
that leave the rules file untouched do not require a Firebase deployment. The command uses the default project in
[`.firebaserc`](../.firebaserc) and publishes the rules file named in
[`firebase.json`](../firebase.json). Publishing replaces the project's active
Firestore rules with that file. Keep console edits in sync with the repository.

## How it works

- When a run ends, the game stores it under its 12-digit replay code
  (`runs/<code>`), with its recording and, for one-player runs, the robot's path
  for ghosts. Its score goes on the all-time table (`scores`), and a daily run's
  also on that day's table (`daily-YYYY-MM-DD`); each table row names the replay
  code. A single commit writes the replay and all its rows. Each new row uses
  the replay code as its document ID and must match the replay's metadata and
  mode. Ghost paths use compact position differences to make longer runs fit.
  Firestore rules limit recordings to under 300,000 characters and paths to
  under 400,000 characters. If posting fails, select Retry on the results screen.
- Anyone can then type the replay code under **Challenge a replay** to race that
  run (ghost on or off) or watch it.
- Each open page checks in once a minute (`presence/<id>`, with the player's
  initials if known), so the title can show how many people are on, and who.
- **Publish the updated `docs/firestore.rules` alongside the updated game** in
  the Firebase console (Firestore Database → Rules). Players with an older build
  open will need to reload before they can submit scores.
- The first time you post, the game asks for your three initials. After that it
  remembers them.
- The high-score screen has five tables: **WORLD** (all-time), **DAILY** (the
  daily run), **MINE** (your best, by your initials), **ENDLESS** and **CLIMB**.
  Pick a run and press fire to watch it, or R to challenge it. Every finished run
  is posted, not only the top 10.
- **Favourites** (rules 15) are kept in `favs/<20 hex digits>`: initials, a level
  or a whole run, what it takes to play it again (run code, level, rules,
  weights) and the run's replay code. Like everything else they can be added but
  never changed or deleted by the game. A new run reads the level favourites from
  before its day and stores the resulting `weights` (JSON) on its run, so the
  replay rebuilds the same levels. **Publish the updated rules before deploying
  rules 15**, or runs that carry weights, and favourites, can't be stored.
- Replays are what keep the table honest. Every posted score comes with the
  inputs that earned it, so anyone can watch exactly how it was done. The rules
  can't prove a score is real, though: someone determined could post a fake one
  with a made-up replay. If that ever happens, the fake can be deleted in the
  Firebase console. Automatic checking (re-playing each posted run to confirm its
  score) could be added later.

## Clearing test runs (developers only)

The rules let nobody delete anything, so test runs are cleared with an admin key:

```sh
node scripts/clear-runs.js --name WAV --date 2026-12-12          # lists only
node scripts/clear-runs.js --name WAV --date 2026-12-12 --yes    # deletes
```

It needs a service-account key (Firebase console → Project settings → Service
accounts → Generate new private key), kept outside the repo: by default at
`~/.config/botman/admin.json`, or given with `--key` or `$BOTMAN_ADMIN_KEY`. It
deletes that player's runs from that day (and their rows on every table) and their
favourites from that day.

## Players online

The title screen shows how many people have the page open. Each browser keeps one
document in `presence` up to date every 45 seconds; those seen in the last 100
seconds are counted. Publish the updated `firestore.rules` for this to work.

### Rules versions (runs)

A run may carry `rules` (an integer, 2 or more): the version of the game's rules it
was played under. A run without it is from rules 1. Publish the updated
`docs/firestore.rules` before deploying a game that sends it, or new runs can't be
stored.
