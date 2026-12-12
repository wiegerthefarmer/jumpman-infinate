# Botman Infinite

An endless girder-climbing platformer in the style of the Commodore 64 platform
games of the early 1980s.

Climb ladders, hop gaps and collect every bolt on the screen while dodging sparks
and crawlers. Each level is built from a seed, so level 12 is always the same
level 12, and the levels never run out.

The look and sound follow real C64 hardware limits. All the art, music and level
designs are original.

- **Screen:** 320×200 (inside a PAL border, 384×272, on the demo and menus), using only the C64's 16 colours.
- **Sprites and tiles:** sprites are multicolor (double-wide pixels, two shared
  colours), and girders and ladders are 8×8 character tiles.
- **Sound:** a software SID chip (`src/sid.js`) with triangle, sawtooth, pulse and
  noise waveforms, ADSR envelopes, ring modulation, sync and a resonant filter.
  A 50 Hz driver plays the music and sound effects, the way C64 music players did.
- **Music:** endless, upbeat title themes.
  - Tune 0 is a hand-written fanfare in C major. Every later tune number is generated
    from its seed, mostly in major keys with fanfare rhythms and melodies that climb:
    a key, a chord progression, a bassline, drums, arpeggios and a two-part melody.
  - Each tune opens the old cartridge way: its home chord built one slow,
    held note at a time (do... mi... so...), ringing right up to the downbeat,
    where the tune comes straight in on the high "do" over the same chord.
  - The title moves on to the next tune each time you come back to it, and T skips
    to the next tune.
  - There are also jingles for level start, level clear and game over.
  - While the robot lies dazed, the opening of Chopin's funeral march (public
    domain) plays, slow and plain: the tune on its own, a low toll, and the
    march's dark rocking between two notes. The robot lies still until the march
    is done; only then is it rebuilt, or the game ends, or the turn passes.
- **Switching on:** the page starts like a C64 being switched on: the blue screen,
  with `LOAD"*",8,1` typed out, waiting for you to press RETURN (or tap). That one
  press is also what lets the browser play sound, which browsers block until the
  visitor does something. Then the drive searches and loads (you hear its head
  rattle), READY., RUN is typed for you, and the demo starts with its music.
  Another key skips the loading.
- **Demo scene:** then a crack intro, as if a crew had cracked the game, with its
  own fast SID tune: raster bars, a starfield, the WTF CREW logo bouncing, release
  notes typed out line by line, a machine-code monitor dumping memory, dancing
  robots and a sine scroller full of greetings.
  - Its music starts as soon as the demo does, where the browser allows it.
    Browsers often block sound until the visitor has clicked, tapped or pressed
    something; then a tap or click on the demo starts the music.
  - Any key stops the demo music and goes on to the title.
  - Along the bottom it shows which build you're playing: the date and time it was
    published and its commit (DEV when played from the files directly).
- **Title robot:** the robot rises out of the rainbow bar in time with the tune's
  opening, a third at a time on do, mi and so, holds its arms wide while the chord
  rings, and sets off when the tune starts. Its routine is made up as it goes from
  its real moves (walks, blinks, looking round, running jumps, jumping jacks,
  cheers, lying flat, a trip into a tumble and a daze), so no two visits look alike.
- **Players online:** with the world database on, the title shows how many people
  are playing right now, and the initials of some of them (also starred on the
  high-score tables). A new world best set by someone else is announced on the
  title: NEW CHALLENGER!
- **Beat the best:** online, HI during play is the best score anyone has posted on
  that run code. Beating it brings a celebration and a free life.
- **Title tunes change:** every minute on the title, the robot comes
  apart, the next tune starts, and the robot rises again with its opening.
- **Saving a run:** SAVE AND QUIT on the pause menu sets the run aside; CONTINUE
  SAVED RUN on the title brings it back exactly where it was. The game replays your
  inputs at full speed to get there (a moment, with a progress bar), so the run
  stays recorded: it keeps its replay code and can still go on the world table.
- **Screen:** the C64 border frames the demo and the menus. During play it goes,
  and the 4:3 game screen fills the available window space.

The subdued parallax backdrop frames the title menu and the playfield. On wide
screens, the maintenance bots work around the playfield. Collected
bolts move from storage to the rebuild press, and the bot bay shows how many
lives are ready. Nursery bots tend the younger robots. On phones all four stations sit in a small rail above the playfield in
portrait, or in pairs above the controls in landscape.

Game menus use the C64 character grid, including Practice, Patch Notes, and
replay entry and sharing. New artwork follows the early-1980s C64 reference
used for Botman: crisp pixels, flat C64 colours, and compact sprites.

## Movement

The robot moves in fixed steps on a frame counter, as early-80s C64 platform
games did, not with smooth physics. The step sizes, timing and poses were
measured from a 1983 C64 game of this genre:

- **Walk:** 4 pixels a step, two alternating leg poses.
- **Climb:** 2 pixels a step through a four-pose limb cycle.
- **Jump:** a fixed arc, 12 pixels high and 44 long, with no steering once airborne.
  Fire alone jumps straight up.
- **Ladders:** a jump that passes a ladder catches it. You can jump off a ladder
  at any height: a direction and fire leaps off, up and fire hops straight up.
  At a floor, or up to 12 pixels under one, left or right steps off the ladder and
  climbs up through the floor.
- **Ledges:** a sideways jump that brings the feet within 12 pixels under a girder
  climbs up onto it.
- **Chains (up only):** they hang under girders and stop short of the floor. Reach
  up to grab one, or catch it mid-jump. It then climbs you up hand over hand,
  automatically, onto the girder above. A direction and fire jumps off.
- **Poles (down only):** press down at the top and the robot slides to the floor
  below. There's no fall damage, and you can't climb back up.
- **Lifts:** moving ladders ride up and down a shaft. Walk off the edge onto one,
  jump at it or fall past it and the robot grabs hold; climb on to be carried, and
  step off at any floor. Hold a diagonal (up or down with left or right) to keep
  climbing and step off as soon as a floor on that side is in reach.
- **Tunnel:** the left and right edges of the screen join up, like a maze game's
  tunnel: walk or jump off one side and the robot comes in at the other (where a
  girder runs off the edge on both sides).
- **Fall:** straight down. One floor is survivable; two are fatal.
- **Death:** each girder the robot falls onto knocks it into a spinning bounce,
  in place or sideways. Between girders it plummets, falling through everything to
  the bottom of the screen, where it bounces once more and falls to pieces, its
  parts scattered along the girder while stars and little birds circle its head.
- **Lying flat:** down on a girder with no ladder or pole below drops the robot
  flat for as long as down is held. It's only two pixels high then, so shots
  along the floor fly over it; walking or letting go gets it up.
- **Jumping straight up:** a jumping jack, arms and legs spread.
- **New life:** the robot assembles itself. Its parts fly in from all around,
  feet first, clank into place, its eyes power up, and it raises its arms.
- **Death sounds:** each bounce makes a "boing", each girder hit adds a crash and a
  clang, and a whistle falls in pitch as the robot falls.
- **Sparks:** a warning arrow shows where one will come in; it drifts across. The
  moment it and the robot line up, whether it crosses the robot's row or column
  or the robot steps into its line, it fires along that line at the robot at
  once, with a bang and a flash, and glows red. A shot never arrives sooner than
  leaves time to react (a moment plus a few of your own steps), shots along a
  row fly at leg height so a jump always clears them, and shots down a column
  miss if you step aside.
- **Level cleared:** the robot cheers, then comes apart, its parts clanking off
  one by one, and is built afresh on the next level.
- **Speed (1–8):** chosen per player on the title screen. It is the number of
  video frames between steps (60 a second, as on a North American C64), so 1 is
  fastest. Sparks and crawlers keep pace.

## Level styles

Every level has a name, picked from its seed to suit its style (like GOING UP for
a lifts level). It shows on the level's intro and on the status line.

Each level's style comes from its seed, so one run's level 4 is not another's
(level 1 always opens plainly); later levels mix them. Break-away floors (a stretch
of girder that drops when its bolt is taken) turn up from the first level:
- **classic:** evenly spaced floors.
- **ledges:** short girders between the floors.
- **chains:** chains, poles, and ladders that run through a floor.
- **lifts:** a shaft with moving ladders.
- **stones:** no bullets; instead stones drop from the top (after a grey warning
  arrow), land on a girder, roll off one way or the other and drop to the next,
  like a ball through pegs. Rolling along a floor, they can be jumped.
- **pieces:** ladders in pieces: up a short ladder to a little girder part way, a
  few steps along, then up the next.
- **roomy:** fewer girders and bolts and more open space, with hills: stretches of
  floor that rise a row or two, with slanted sides, which the robot walks up and
  down. Most other styles get a hill or two as well.
- **towers:** a few very tall ladders, reaching up through two to four floors.
- **open:** each floor broken into separate platforms with room between them, each
  with its own ladder up from the platform below.
- **busy:** lots of short platforms crowded between the floors.
- **ropes:** not a ladder in sight: up by the chains, down by the poles. (Most other
  levels mix ropes in with their ladders.)

- **mirror:** left and right match: each floor flat, dipping in the middle, arching
  up or split open, with sloped sides, a tall ladder up the middle, and ladders and
  ropes in pairs. Different every time, and one of the styles level 1 can start with.

- **Bridge Shift:** two routes lead to a cyan bolt that opens the bridge to the
  far deck. It first appears on level two of a rules 7 Normal run and returns
  with different seeded layouts.
- **Transfer Shift:** ride a short moving ladder from a lower landing to a deck
  on the other side of its shaft. It can carry you back down, too.
- **Under Cover:** stone-catching shelves give you sheltered stretches between
  exposed crossings.
- **Switchback and Offset Towers:** climb alternating shelves or work two
  staggered towers with tall ladders.

In rules 14 these five are generated like the rest, not drawn: each keeps its
idea but gets a layout of its own every time. Bridges sit at different heights
and widths, sometimes with more to climb beyond them. Lift levels have one or two
shafts, sometimes from the ground. Stone shelters come in tiers split by lanes,
and switchbacks and towers vary in shelf count, height and length. Each run also
shuffles the order of the styles. Level 1 still opens plainly; after that every
nine levels bring one of each kind of level, in an order of the run's own, and
never the same kind twice running.

Every level is checked for bolt reachability and return routes after its traps
have gone off. Bridge Shift checks access to the switch and both deck states. One-way
chains and poles never leave you stranded.

## Runs, the daily run and replays

Every run has a code, like `K7QF-2M9X`, that decides all of its levels and sparks.
The title screen asks one short question at a time:
1. **Play**, then **Normal** or **Endless**, then which run:
   - **Random run:** a fresh random code.
   - **Daily run:** today's code; it changes at midnight US Eastern time. Everyone gets the same levels.
   - **Enter a run code:** play a friend's run.

   Every run is one player; you only pick a speed. **Endless** is always
   today's tower, the same for everyone, so it skips the run question: a
   never-ending tower made of the normal levels stacked one on
   another, each standing on the top floor of the one below and keeping its own
   colours. Once you stand on the second floor from the top, the view glides up a
   floor, lava and all. Climb as high as you can while today's hazard rises from below,
   faster the higher you get. There's one hazard a day, the same for everyone:
   lava, a flood, a black hole, an electric current, poison gas, or hell, whose
   hands reach up out of it and pull down anyone they catch. In hell the ground
   itself is safe to stand on (it carries you up as it rises); only the hands kill.
   Each hazard has a death of its own: sinking into the lava in smoke, bubbling
   under the flood, spiralling into the black hole, zapped to bits by the current,
   slumping into the gas, or grabbed, crushed and dragged down by a hand from hell.
   You have lives, and extra lives come as in a normal run; a spark, a crawler or a
   bad fall costs one, and the robot is rebuilt on the last girder it stood on.
   But falling into the hazard takes every life at once. There's no break between
   levels: the climb never stops. 100 points a floor, plus bolts. Endless runs have
   their own world tables: ENDLESS (today's) and TOP CLIMB (the best on any day).
2. **Replays:** browse the 12 latest world runs or enter a replay code to watch or
   challenge a run. The game records joystick inputs and uploads the replay with
   the finished run's score.
3. **High scores:** the WORLD, DAILY, ENDLESS and TOP CLIMB tables, until you press Esc.

4. **Practice:** pick a Normal style or one of the six Endless hazards. Choose a
   seed, level number, and speed. A Normal practice round ends after you collect
   all the bolts. An Endless round ends when you reach the highest landing in its
   tower section or lose your last life. Practice scores stay off the tables.
5. **Patch notes:** read the latest changes and open the GitHub Issues link to
   give feedback. The demo cycles through highlights and opens the full notes
   with N or by tapping the Patch Notes line.

Esc goes back one question. A saved run shows as a flashing **C  CONTINUE SAVED RUN**
line (press C or click it). P or Esc on the title pauses, with **Reset the C64**
(back to the power-on screen); that's also on the pause menu during a run.
Below the title: the WORLD, DAILY and ENDLESS bests,
and at the bottom the players online with their initials. On touch screens the
II button pauses the title. A run you quit is thrown away: no replay, no tables.

**Replay codes.** Every saved run gets a 12-digit replay code, like a friend code
(`1974-4974-2679`). It's shown after the game, on the replays screen, and on the
tables. When the world database is switched on, runs are stored there under their
codes, so a friend only needs the code: they open **Replays**, pick I TYPE A CODE, and type
it. The challenge screen shows whose run it is and lets you:
- **race it** (fire): the same run code at the same speed, with its **ghost** on
  or off (left/right);
- **watch it** (W).

R on a world table row opens its challenge. Replay codes look up runs in the world database.

With the world database on, the replays screen lists the latest runs anyone has
played, newest first; picking one (or a score on the high-score tables) offers to
race it, with its ghost on or off, or to watch it.

While watching a replay, press P or the pause button to pause. Left/right
switches between 1×, 2× and 4×, and holding fire temporarily plays at 4×.
Tap the speed on the status line to change it on a phone. Esc exits the replay.
On the replays screen you can also
**share** it (S shows its code). Press I to enter a world replay code or play an
old long replay text.

## Music, sound and C64 touches

- **Music:** every title tune opens with its slow do... mi... so... and then a
  generated theme. Every third tune takes its manner from classical music: a
  rolling Alberti bass, a plucked harpsichord-like melody in flowing eighths over a
  sustained string line, and a second half that turns to the dominant key, a fifth
  up, before coming home. Music plays on the title screen and in the Bolt Store
  (its own easy bossa); play itself has just the sound effects.
- **Sound cues:** a blip going back in menus, two-note blips for pause and resume,
  a soft chime for an extra life (with EXTRA LIFE! in the status line), and a
  twinkle on a level's last bolt. Endless keeps quiet, so you can concentrate.
- **C64 touches:** a hard landing shakes the screen up and down, as the fine-scroll
  register did. Losing your last life, in any mode, the view closes in on the
  robot. A fired bullet leaves a streak behind it. Sound effects play on a second
  sound chip, so they never cut out the music, and a floor giving way rumbles. The first few runs show the controls on the level's opening.
- **Easing in:** every level has a danger budget that grows slowly with the level.
  Its style spends some (a lift shaft or falling stones cost the most), crawlers
  take some, and what's left sets how often bullets come and how many at once. So
  early levels have no crawlers and a new bullet only every five or six seconds
  (though two can be about at once), and a
  level with moving ladders or stones is calmer in other ways.
- **Bonus stages:** after every fifth level, a bonus stage: no dangers, sixteen
  bolts and 30 seconds, rainbow girders, and Rimsky-Korsakov's *Flight of the
  Bumblebee* (public domain) buzzing along. Four kinds take turns: ROPE GARDEN
  (chains and poles), HILL RUN, LIFT RIDE and STEP BY STEP (ladders in pieces). Every bolt in time: a big bonus and an extra life. Falling
  or running out of time just ends it; no life is lost.
- **Rules versions:** every run remembers which version of the game's rules it was
  played under, so a run recorded before a change (and its replay and ghost) still
  plays back exactly, and racing it uses its rules. Runs from before versions were
  kept count as rules 1; rules 2 brought the calmer sparks; new runs are rules 3
  (the danger budget, the new styles and bonus stages). Rules 4 added rope levels, mirrored levels, hills in most styles and four kinds of
  bonus stage; rules 5 adds towers, open and busy levels. Rules 6 brought falling stones more often and hell's ground safe to stand on.
  Rules 7 introduced Bridge Shift and a seeded trap shuffle. Rules 8 adds Transfer
  Shift, Under Cover, Switchback and Offset Towers, alternates featured and quieter
  Normal levels, and checks reachable pickup orders. Rules 9 adds boulder bounces.
  Rules 13 adds swinging ropes, and rules 14 generates the route styles and
  shuffles the style order for each run. Rules 15 is the big difficulty pass
  (below, and [`docs/RULES15.md`](docs/RULES15.md)).
  Dailies on December 11 use rules 12. Dailies starting December 12, new random
  and shared-code Normal runs, and Practice use rules 15.
- **Rules 15:** fewer bolts (8 rising to 12 a level); bullets and boulders keep
  ramping all the way up (2 bullets every 5 s to level 10, 3 every 3.5 s by 20,
  4 every 2.5 s by 40), and from level 3 a level's hazard is bullets or
  boulders, on any style, with both now and then from level 20. From level 6
  more and more levels are walled at the edges (a girder column) instead of
  wrapping round (chevrons mark a tunnel). Ladders keep 4 columns apart; more
  floors fall away. Bridge levels are puzzles of two or three cyan switches,
  each closing its own gap. Eight new threats debut one at a time between
  levels 4 and 18, each explained on its first intro, then mix in (up to two a
  level after 20, three after 35): lava pits, live girders, gas vents, hell
  hands, drones, wall turrets, magnets (crouch to hold on), and bolt stealers,
  which come once a level's par time (the bar under BOLTS) runs out and fly off
  with a marked bolt. Level names never repeat in a run.
- **Sparks:** in rules 10, at most two sparks are active, including ones about to
  enter. Spawns are at least four seconds apart and sparks flash before firing
  along the robot's row or column.
- **Falls and repairs:** hold Up within reach of a ladder or rope to save a
  fall. In rules 12, every fall is measured from the highest point Botman
  reached, including the top of a jump (but not the extra height from jump
  boots). Up to 40 pixels (one floor) is safe. Past that, a "!" shows over
  Botman (from the moment he leaves the ground: the game plays the fall ahead
  to see how it ends) and a flashing HARD LANDING bar shows in the status line; landing
  after 41–56 pixels damages the legs and slows walking by 25%, so jumping
  off a floor down to the next one hurts. Past 56 pixels, Botman starts
  tumbling in midair and the status line flashes HOLD UP TO GRAB: you can
  still catch a ladder or rope from
  a fall-induced tumble. Crouch and press Jump to call the Bolt Store, then
  choose Repair to spend ten bolts or Cancel to resume. Botman and the store
  tech both stay visible during installation. The tech gives a thumbs-up
  before the level resumes.
- **Swinging ropes:** rules 13 adds a featured style (level 5, then every ninth
  level; in rules 14, once in every nine levels; and in Practice as SWINGING ROPES). Each upper floor but the top has a
  gap of six or seven tiles (too wide to jump) with a rope hanging over it from
  the girder above, swinging like a pendulum. Jump into the rope's end to grab
  it, ride it, and press Jump to let go: Botman leaps off the way it's swinging.
  Miss, and it's a drop to the floor below.
- **Lifts:** in rules 12, moving ladders pause with a usable end level with
  a permanent platform at both ends of their route.
- **Crawlers:** rules 11 allows at most two patrols per level, on separate
  floors, and keeps their routes clear of ladder landings and low ceilings.
  Rules 12 keeps the limit of two but lets each patrol its whole girder run.
- **The crew:** on a desktop, the crew's rooms stack to the right of the game;
  on a phone held upright, the game and controls sit at the bottom and the rooms
  fill the space above in a 2x2 grid. On a phone held sideways, the stick and
  Jump sit in the bottom corners, and the rooms stand two either side of the
  game above them (small cards instead, if a screen is too small for rooms).
  Each bolt beams into the Bolt Store, drops down a chute to the Rebuild Bay
  and is pressed into the next bot, built up from the feet. A finished bot
  rides the lift to the Bot Bay, or is cashed in when the bay is full. In the
  Bot Bay the next bot waits in the lift and the rest wait in storage: the
  two together are the spare lives. When Botman is lost, the lift takes the
  waiting bot up to the hatch and the status line flashes NEW BOT INBOUND!;
  as it appears, its parts fly out of the hatch to where it stands, and the
  next bot in storage steps into the lift. In the
  TV Room the crew watch a live close-up of Botman, and panic when he's in
  trouble. A display case in the Bolt Store shows what the current bot has
  fitted: shields, boots level and rotor level.
- **Bolt Store:** 30 banked bolts automatically build one extra life if there
  is room in the Bot Bay. In rules 12, with the Bot Bay full (six lives), those
  30 bolts are cashed in for 1,000 points instead. Spending bolts on repairs or upgrades reduces that
  balance. The store opens between levels after each Normal bonus stage. A
  12-bolt shield charge absorbs one bullet, and 18-bolt jump boots stack up to
  level 3 for a higher, longer jump. The 18-bolt fold-out rotor also stacks
  to level 3. Hold Jump while falling to slow your descent and steer with
  Left or Right. It can recover a fall-induced tumble. At the store only, a spare life can be
  salvaged for 20 bolts. The run summary lists upgrades bought and lives salvaged.
- **The store screen:** between levels the Bolt Store fills the screen: a
  cut-away of the repair shop. The owner, an old shop bot with goggles and a
  leather apron, works the counter and talks you through each part. Your bot
  stands on the turntable and wears what you buy; the owner's telescopic arm
  fits each part. Behind them the shop shows your run: the next bot on the
  press, built as far as the bolt bank goes (22/30), your spare bots charging in
  the rack, and spare parts on the crate for the next bot. A relaxed bossa plays
  on the radio. Pick a part from the cards along the bottom with Left/Right (or
  Up/Down) and Fire, or tap a card once to look and again to buy. The room is
  drawn as a C64 multicolor bitmap (black plus three colours in each 8×8 cell)
  with sprites moving over it. Drawing only: the store's rules are unchanged.
- **Upgrades in rules 15:** a bot wears one of each: a shield, jump boots, a
  rotor with 3 glides (a glide is used up when it ends). Buying one the bot
  already has puts a spare in the Bot Bay (up to 3 of each), and the next bot
  goes up wearing one of each spare. So a broken shield isn't replaced until the
  next bot. The display case shows the rotor's glides left, with a green dot
  for each spare.
- **Upgrades in rules 14:** upgrades are fitted to the bot, so they're all
  lost when it is (a fall that's caught, or a bonus stage that ends, costs
  nothing). A shield charge now stops any hazard (bullets, crawlers and
  stones), then the robot flickers for a second and a half while it gets
  clear. Falls and the endless hazards still can't be shielded. A salvaged
  life gives 30 bolts, a whole bot's worth of parts. Unspent, it builds the
  life again when you leave the store. The bot shows what it has: a blue
  outline for a shield, orange, red or yellow boots for each boots level, and
  a folded rotor on its head. The display case in the Bolt Store shows the
  same, with counts. (On the small cards, the icons are on the Bot Bay card.)

## Title screen and robot looks

Every run is one player. After choosing a run, the title screen asks one question,
in the manner of early-80s C64 games: **SPEED (1–8)**. Answer with a number key, or
with left/right and fire, which also works on a joystick or a touch screen.

The default robot is two-tone green. The colours come from a list of robot looks in
`src/gfx.js`, which also holds looks for rewards to unlock later. None of them is
yellow, purple or orange, so a robot never looks like a spark, a crawler or a bolt.

## World leaderboard and website

The game can be published as a website with GitHub Pages, with a world
leaderboard on a free Firebase project:
- an all-time table and a table for each day's daily run;
- every posted score comes with its replay, so anyone can watch how it was earned.

The setup steps are in [`docs/ONLINE.md`](docs/ONLINE.md). A game saved with
Save and quit stays in the browser.

## High scores

Every finished run is posted online with its replay (quitting throws a run away;
**End run and score it** on the pause menu ends it and counts it, for when you're
out of time). The first time, you enter three initials: up/down changes a
letter, left/right moves between letters, and fire finishes; typing works too.
They're remembered and sign your runs; you're asked again whenever a score makes
the world's top 10 (today's, on a daily run). The tables are WORLD, DAILY, MINE
(your best runs, by your initials), ENDLESS and CLIMB. Nothing is kept in the
browser any more; the old local table and ghosts are cleared away. (Offline, with
no world database, there's a local table again.)

Scores link to the recording. Pick a score with up/down and press fire, or click
it, to open its watch and race options. Racing a run shows its robot as a
see-through grey **ghost**, where it was at that same moment of play on each level.

**Favourites (rules 15):** press F (or tap the line) on a LEVEL CLEAR to
favourite that level, or on the run summary to favourite the whole run. They're
posted when the run ends, under your initials, and listed under F: FAVOURITES in
the replay menu: fire plays a level again (one level, like Practice) and W
watches it (the run's replay, raced through to that level). Everyone's level
favourites also weight what later days' runs are made of: each new run fetches
them (up to the day before) and the styles and threats people liked come up
more; the weights are stored with the run, so its replay rebuilds the same
levels.

## Play

Open `index.html` in a browser. Or serve the folder, which lets the sound run on
the browser's audio thread:

```sh
npm start        # then visit http://localhost:8000
```

| Key | Action |
| --- | --- |
| ← → or A D | walk (in menus: change; holding repeats) |
| ↑ ↓ or W S | climb ladders |
| Z, X or Space | jump |
| P / Esc | pause (then Resume, Save and quit, Restart run or Quit to title; R restarts and Q quits at once). Saved runs come back with C (CONTINUE SAVED RUN) on the title screen; P or Esc on the title opens a pause menu with RESET THE C64. Extra life every 30 bolts in rules 10 (3,000 points in older rules) and for every fifth level cleared (up to 6) |
| B | boss key: hides the game behind a dull spreadsheet, paused and silent; B again to come back |
| M | sound on/off |
| T | next title tune (on the title screen) |

Gamepads and USB joysticks work too: stick or d-pad to move, any face button to
jump, Start to start or pause. On phones and tablets a thumb joystick and a jump
button appear: under the picture in portrait, beside it in landscape. Pause and
boss buttons sit in the top corner during play (with a mouse, they appear when you
move it).

Falling one floor is fine, but falling two will scrap your robot.

## Code

| File | What it does |
| --- | --- |
| `src/level.js` | Seeded level generator, plus a reachability check that every level must pass |
| `src/online.js` | World leaderboard (Firestore REST); off until `src/online-config.js` names a project |
| `src/runs.js` | Run codes, the daily code, per-level seeds, and replay packing and sharing |
| `src/player.js` | Step-based movement: walking, climbing, jumping, falling, dying, assembling |
| `src/sid.js` | SID chip emulation, music/sfx driver, instruments and songs |
| `src/gfx.js` | C64 palette, 8×8 font, sprite and tile artwork |
| `src/shop.js` | The Bolt Store screen: the workshop scene, the owner, the close-up bot and the parts cards |
| `src/game.js` | Game loop, physics, enemies, screens |

## Tests

```sh
npm test
```

The tests generate levels 1–1000 and check that every bolt can be reached. They
check the movement against the measured step sizes, jump arc and fall rules. They
also render the music and every sound effect to check that each makes sound and
never clips.
