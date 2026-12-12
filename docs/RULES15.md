# Rules 15: the plan

Agreed with Aaron on 2026-12-12 after his DAILY-2026-12-12 run (rules 14, level 55),
which felt like the same few levels over and over, with no change in difficulty
from level 10 to 45. Rules 15 replaces rules 14 for the daily from 2026-12-12 (no
one else had played it). Everything ships at once.

## What the run showed (rules 14)

- 55 levels from 15 styles. Each style has 8 names, so they repeated: HILL STREET
  came up 3 times, and SHAKY YARD, HARD HAT ZONE and PENDULUM twice each.
- Bullets were capped at 2 at least 5 s apart from about level 10 (the rules 10
  cap in `generateLevel`), and their speed stopped growing early.
- Bolts per level were 8 + level, up to 18 (22 on busy levels).
- Boulders only came on the stones style (6 of the 55 levels).

## Kit: the bot queue

- What a bot wears is lost with it. Spares bought in the store wait in the Bot Bay
  and go on the next bot when it launches.
- **Shield:** at most one per bot. A broken shield isn't replaced until the next bot.
- **Boots:** one pair per bot (no levels), and spares queue.
- **Rotor:** 3 glides, then it folds away for good. Spares queue. No rotor levels.
- The store installs an item on the current bot if it doesn't have one; otherwise
  the item queues.
- While falling with a rotor, the warning reads HOLD JUMP TO GLIDE, not HOLD UP.

## Economy

- Bolts per level: 8 at level 1, rising to at most 12 (14 on busy levels). A life
  still costs 30, and salvaging one still gives 30.

## Difficulty ramp

- **Bullets:** 2 bullets every 5 s up to level 10, 3 every 3.5 s by level 20, and
  4 every 2.5 s, a bit faster, by level 40. Harder beyond that.
- **Boulders:** from level 3, a level's hazard is bullets or bouncing boulders,
  about half and half, on any style. From about level 20 some levels have both.
  The UNDER COVER shelter style stays.
- **Walls:** the screen edges wrap (a tunnel) or are walled, decided per level.
  There are no walls up to level 5, then walls on a growing share of levels, most
  of them by level 30. A wall is a solid girder column; a tunnel shows open mouths
  with chevrons on both edges.
- **Par time:** generous, about twice a direct, careful route, worked out from
  the layout. It tightens a little as the levels go up.

## Layout

- Ladders on the same floor are never closer than 4 columns.
- More fall-away floors, on more styles, increasing with level.
- Bridges: 2 or 3 cyan switches per level, each building a different span, so the
  order matters. The shapes vary. The explanation shows only on a player's first
  few bridge levels.
- Names: a much bigger pool, and no name repeats within a run.

## New threats (debut, then mix)

Each one debuts alone on a level between 4 and 20, with a one-line intro the first
time. After level 20 a level can mix up to 2 extras, and up to 3 after level 35.

Hazards (from the endless mode, but as part of a level):

- **Lava or flood pit:** a pool in a gap that swells and ebbs.
- **Live girder:** a stretch carries current on a beat, and crackles before it goes live.
- **Gas vent:** puffs upward on a timer.
- **Hell hands:** reach up through gaps now and then.

Enemies:

- **Bolt stealer:** harmless. It comes when par time runs out, then another every
  10 s. Its target bolt is marked so Botman can race for it. A stolen bolt is gone.
- **Drone:** hovers along one floor and drifts toward Botman, then backs off. It
  can't pass walls.
- **Wall turret:** on walled levels only, it fires a slow shot along its floor.
- **Magnet:** pulls Botman sideways while he's under it.

## Favourites

- A **level** can be favourited on its end screen. A **run** can be favourited on
  the run summary.
- A favourite keeps the replay (to watch) and the level or run (to play again,
  scored on its own).
- They are listed under FAVOURITES in the replay menu.
- They are stored online, by initials.
- They shape future levels: each day's daily, and runs started that day, weight
  styles, hazards and enemies by everyone's favourites up to yesterday. The
  weights are frozen into the run record so replays match. Nothing ever drops to
  zero.

## Scores

- Every finished run is posted online (not quits or practice).
- YOURS becomes MINE, read online by initials.
- Local scores and replays are removed.
- **Dev clearing** (never a player feature): `scripts/clear-runs.js` takes initials and a date. It lists the matching documents (`runs/`, `scores/`, `daily-YYYY-MM-DD/`, MINE and favourites) and deletes them only with `--yes`. It signs in with a Firebase service-account key kept outside the repo (for example `~/.config/botman/admin.json`), which bypasses the security rules. On 2026-12-12 that clears WAV's run 457153277158.
- **Resign** (pause menu): ends the run as a game over, so its score is posted and initials entered as usual. Quit still throws the run away.

## As built (notes)

- The bolt stealer, once it has debuted, comes on every level whose par runs
  out; it never takes a bridge switch.
- Level 1 isn't weighted by favourites: it's made before they've been fetched.
- Favourites are posted when the run ends (a quit run keeps its level
  favourites, without a replay to watch).
- Walls before level 6 only come with a turret, which needs one.
- The level-clear dialog stays up 3.6 s (2.6 before) so there's time to favourite.
