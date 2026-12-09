# Badminton Scoreboard

Offline tournament software for badminton with broadcast graphics. One small
program runs on the streaming PC and serves:

- an **app** for running the tournament, scoring matches and choosing what is on air;
- a **graphics page** per court that goes into OBS as a single browser source;
- a **scoreboard** per court for a TV at the venue, and a scoring page for an umpire's tablet.

Every screen stays in step over the local network. Nothing needs the internet
during play.

## Contents

- [Install and start](#install-and-start)
- [Settings for this PC](#settings-for-this-pc)
- [Running a tournament](#running-a-tournament)
- [Importing draws from BWF](#importing-draws-from-bwf)
- [Quick match](#quick-match)
- [Scoring a match](#scoring-a-match)
- [Retirements, officials and shuttles](#retirements-officials-and-shuttles)
- [From one match to the next](#from-one-match-to-the-next)
- [Printing and scoresheets](#printing-and-scoresheets)
- [Broadcast graphics](#broadcast-graphics)
- [Video feed (experimental)](#video-feed-experimental)
- [Addresses](#addresses)
- [Where data is kept](#where-data-is-kept)
- [Development](#development)

Changes in each release are in the [changelog](CHANGELOG.md).

## Install and start

1. Download `BadmintonScoreboard` for your computer from the
   [latest release](https://github.com/jleibbrandt/badminton-tournament-broadcasting/releases/latest).
   There is nothing to install: it is one file.
2. Put it somewhere permanent and create a desktop shortcut to it. On Windows,
   to give the shortcut the scoreboard icon, download `icon.ico` from the same
   release, open the shortcut's Properties, choose Change Icon, and pick it.
3. Double-click it. The app opens in its own window (it uses Edge or Chrome,
   already on the PC, without tabs or an address bar). Keep that window open
   while you broadcast: closing it stops the scoreboard, and with it the
   graphics in OBS and the displays, the same as **Quit** on the home screen.
   (A second app window, such as a scoresheet opened for printing, keeps it
   running until that is closed too.) On macOS a Terminal window opens
   alongside; closing it also stops the scoreboard. To keep the scoreboard
   running with no window open, start it with `--keep-running`.
4. Windows may ask to allow the program through the firewall the first time.
   Allow it on private networks if a TV or tablet needs to connect.

On macOS the downloaded file is not signed, so the first time you must
right-click it and choose Open.

## Settings for this PC

**Settings**, on the home screen, holds what stays the same from one event to
the next. It belongs to the PC, not to a tournament.

- **Broadcast courts**: the courts you put on air, for example 3 and 4. These
  are the courts shown on a tournament's Broadcast tab and the ones a quick
  match can use.
- **Between matches**: whether graphics go on air automatically, how long a
  result stays up, whether the interval countdown shows on air, and whether an
  umpire's tablet may call the next match to court.
- **Video feeds**: the camera and sound for each broadcast court (see
  [Video feed](#video-feed-experimental)).

## Running a tournament

Create a tournament on the home screen. Until the first match is on court, a
**Next step** line under the tabs says what to do next and takes you there;
the home screen has a short **How it works** list. A tournament has five tabs:

1. **Players**: add players one at a time, or paste a list (one per line,
   optionally followed by a comma and the country). A portrait can be added
   per player for the match graphics. Click a country to change it.
2. **Events & draws**: add an event (singles, doubles or mixed), enter players
   or pairs with optional seeds, then make a knockout draw or a round robin.
   Knockout draws keep seeds apart and give byes to the top seeds. A round
   robin can be played in one group or several (Group A, Group B and so on);
   seeds are spread across the groups and each group has its own table. When
   every group match is finished, **Make playoff draw** creates a knockout
   event from the top one to four of each group, arranged so that two players
   from the same group do not meet in the first round. Draws can also be
   [imported from BWF](#importing-draws-from-bwf).
3. **Matches**: the matches in order of play, qualifying first. Give a match a
   court and a time, or tick several and send them to a court together.
   **Start** calls a match to its court and opens the control panel. **Enter
   result** records the score of a match played elsewhere, a walkover, or a
   retirement (type the score as it stood, then choose who retired).
   Winners move through the bracket on their own, qualifiers take their places
   in the main draw, and round-robin tables update as results come in. The
   list shows the next 80 matches; **Show all** shows the rest.
4. **Broadcast**: for each broadcast court, what is on air, its queue of
   matches to come, and its addresses for OBS, a TV and the umpire's tablet.
5. **Settings**: the tournament's name and its number of courts.

The displays follow whichever tournament (or quick match) you worked on last.

## Importing draws from BWF

BWF only shows its draws to a person using an ordinary browser, so the import
uses a button kept on that browser's bookmarks bar. This step needs the
internet.

1. Once per PC: open the scoreboard in your usual browser
   (`http://localhost:3001`), open a tournament, go to **Events & draws**, expand
   **Import draws from BWF**, and drag the **Send draws to Scoreboard** button
   onto the bookmarks bar.
2. Open the tournament's Draws page on bwfbadminton.com.
3. Click **Send draws to Scoreboard**. The scoreboard opens listing the draws;
   choose which to import and into which tournament.

Each draw becomes an event with the same bracket, seeds and byes. Places still
waiting for a qualifier come in as named placeholders. If you also import and
play the qualifying draw, the winner of each last-round qualifying match takes
its place in the main draw on its own: the first match's winner is Q1, the
second Q2, and so on. Importing again later replaces an event, as long as none
of its matches has been played. Group (round-robin) draws are not imported.

## Quick match

**Quick match**, on the home screen, scores a single match with no tournament
set-up. It opens on its setup screen, where you enter the players and choose
which broadcast court it shows on; the match is then scored from that court's
control panel. **Next match** afterwards keeps the tournament, round and court
and clears only the names, and people who have played before are offered as
you type.

## Scoring a match

A match is scored from its court, in one of two places:

- **Control panel** (the booth): opened with **Start** or **Score** on the
  Matches tab, or **Control panel** on the Broadcast tab. It has the scoring
  screen plus a row for what is on air on that court.
- **Umpire tablet**: `http://<streaming-pc-address>:3001/umpire?court=3`, opened
  on a tablet at the court. It has the scoring screen and nothing else, and
  follows the court from one match to the next.

Both can be open at once and stay in step.

On the scoring screen:

- Each side has a large up arrow that gives that side a point, and a smaller
  down arrow that takes a point off that side.
- **Undo** takes back the last action, as many times as needed.
- Before the first point of each game you can choose who serves first, and in
  doubles who receives.
- The scoreboard follows the rules: games to 21 with a two point lead, capped
  at 30, best of three (other formats can be chosen per event). It tracks who
  is serving and from which court, and in doubles which player serves and
  receives.
- **Swap sides** changes which side is on the left of this screen only.

## Retirements, officials and shuttles

Under the on-air row, the scoring screen has a second row for the things a
scoresheet records. It is there for tournament matches and quick matches
alike:

- **Shuttles**: plus and minus count the shuttles used.
- **Officials…**: the umpire, the service judge and the line judges.
- **Retirement…**: ends the match when a player cannot go on. Choose who
  retired; the score stands as it is and the other side wins and moves on. It
  shows as "ret." after the score, and "Retired" on the result graphic. Like
  any result it can be taken back for 30 seconds, or reopened later from the
  Matches tab.

The app records when play started (the end of the warm-up) and when the result
was confirmed.

## From one match to the next

One button at the bottom right of the control panel (and the tablet) always
offers the next step, so a changeover is a few presses in one place:

1. **Call to court** puts the next match on the court. It comes from the
   court's queue or, if nothing is queued, is the next match in order of play.
   The players are now warming up: the first server can be chosen, and no
   points count yet.
2. **Start play** begins the match.
3. **Start game 2** (and 3) after each game.
4. **Confirm result** shows the final score to check, then records it. It can
   be taken back for 30 seconds from the same screen.

To fill a court's queue, tick matches on the **Matches** tab and send them to
the court together; the queue can be reordered on the **Broadcast** tab.

Graphics follow along by themselves: the match intro is up during the warm-up.
When a match ends, the final score stays for five seconds, then the result
card shows for 20 seconds (this can be changed), then it fades and the output
is clear until the next match starts: no score is left up between matches.
The video feed, if on, stays throughout. A quick match does the same when its
last point is scored. Choosing a graphic by hand takes over. A TV scoreboard
in the hall keeps the final score instead. The interval (one minute at 11 points)
and the break between games (two minutes) are counted down on the control
panel and tablet, and under the score bug on air. These can be changed in
**Settings** on the home screen.

### Keys

On the control panel, with nothing typed into:

| Key | Does |
| --- | --- |
| ← / → | Point to the left / right side |
| Z or Backspace | Undo |
| N | Start the next game |
| Space or Enter | The next step (the bottom-right button) |
| 1 / 2 / 3 | Score bug: scores / names only / off |
| I / R / B / U | Match intro / result / bracket / up next, on or off |
| Esc | Close the result check |

The umpire's tablet has the first three only.

## Printing and scoresheets

Three pages are made for paper. Each opens in its own tab with a **Print**
button, on landscape A4; choose "Save as PDF" in the print window to keep a
copy instead.

- **Scoresheet**: from a match's row on the Matches tab (once it has a court),
  from the scoring screen, or from the "Match finished" screen. A quick match
  has one too, from its scoring screen. It carries the
  event, round, court, date, start and finish times, duration, umpire, service
  judge, line judges, shuttles used, the winner and the result, with room for
  signatures. The grid is laid out like an umpire's sheet: a row per player,
  a column per rally, the winning side's score written in the row of the
  player who serves next, and S and R marking the first server and receiver
  of each game. Printed before the match, it is a blank sheet with the names
  filled in. A result typed in afterwards has game scores but no rallies.
- **Order of play**: **Print order of play** on the Matches tab.
- **Draw**: **Print draw** on an event, for a bracket or the group tables.

## Broadcast graphics

Each court has one graphics page holding everything. Add it once in OBS as a
Browser source the size of your picture (for example 1920 × 1080):
`http://localhost:3001/graphics?court=3`. The background is transparent.

What is on air is chosen per court, from the control panel or the **Broadcast**
tab:

- **Score bug**: the live score in the top-left corner. It can show the
  **scores**, the players' **names only** (for a match nobody is scoring), or
  be **off** to leave just the picture. It steps aside while another graphic
  is up.
- **Match intro**: player against player, with flags, and portraits where
  players have one.
- **Result**: the final score of a finished match.
- **Up next**: the next match waiting for that court.
- **Bracket**: a knockout event from the round you choose, with results so far.
  A round of 32 or 64 is too big for one screen, so it is shown as a top half
  and a bottom half, each running through to its semi-final. Names are sized
  to fit; a very long one is shown as the family name. From the control panel,
  the bracket shown is the part of the draw the current match sits in.

One full-screen graphic shows at a time; **Take graphic off** clears it.
Graphics fade in and out, and switching from one to another fades the first
out before the next comes in. **Preview** opens a court's graphics in a new
tab, on a plain backdrop, to see what is on air without OBS.

## Video feed (experimental)

The app can also bring a court's camera and sound into its graphics page, so
OBS needs only that one browser source. It has been proven with the built-in
test card; treat it as experimental with real cameras.

It needs [FFmpeg](https://ffmpeg.org) installed on the PC. In **Settings** on
the home screen, under **Video feeds (experimental)**, enter for each broadcast
court:

- the camera's address (RTSP is read over TCP), or use the test card;
- whether to pass the camera's H.264 picture through untouched or re-encode it;
- the sound for that court: the camera's own, or any microphone the PC can
  see, with a delay to line it up with the picture.

While a feed with sound is live, a level meter and a **Gain** slider show
under its settings. The bar is the sound going out, after the gain; aim for
speech to reach the marked band. The gain makes a quiet microphone louder
(6 dB is twice as loud) or a loud one quieter, and takes effect as the slider
moves: there is nothing to save and the feed keeps running. The meter is made
to be glanced at: the bar falls slowly, and the words beside it change only
when something has lasted, so it says "Clipping" for five seconds after the
sound hits the top and "Silent" only after twenty seconds with nothing heard.

**Preview picture and sound**, under the meter, plays the feed as it goes out
so you can look and listen in; use headphones if the microphone is close by.
With the test card, "the camera's own sound" is a test tone that beeps once a
second; choose a microphone or "No sound" to hear or silence the real thing.

On a court's control panel, a **Sound** row appears while its feed is on. It
shows the same level meter and gain slider during the match, and a list to
swap the sound input (another microphone, the camera, or none). Swapping restarts the feed
for a moment.

A feed that is on starts again with the app. Each court's feed can be switched
on and off from a tournament's **Broadcast** tab or the quick match setup
screen.

In the OBS browser source, tick **Control audio via OBS** to hear the sound.
The picture runs a second or two behind the camera, with picture and sound in
step with each other. The graphics are not delayed to match yet. The camera
address, including any password in it, is visible to anyone who can open the
app.

## Addresses

Replace `3` with the court number. The Broadcast tab lists the exact addresses
for each broadcast court, with copy buttons.

| For | Address |
| --- | --- |
| The app | `http://localhost:3001` |
| OBS, all graphics for a court | `http://localhost:3001/graphics?court=3` |
| OBS, the score bug alone | `http://localhost:3001/display?court=3` (add `&zoom=2` to enlarge) |
| A TV at the venue | `http://<streaming-pc-address>:3001/display?court=3&layout=tv` |
| An umpire's tablet | `http://<streaming-pc-address>:3001/umpire?court=3` |

The TV scoreboard is a design of its own that fills the whole screen at any
size. The app itself can also be opened from another device on the network at
`http://<streaming-pc-address>:3001`.

There is no login: anyone on the same network who has an address can use it.
Run it on a private network.

## Where data is kept

Everything is saved as you go in `.badminton-scoreboard` in your user folder,
in one file, `scoreboard.db`. Restarting the program or the PC mid-match loses
nothing. Copy that file to back up or move your tournaments.

Set the `PORT` environment variable to use a port other than 3001, and
`SCOREBOARD_DATA` to keep the data somewhere else.

## Development

Requires [Bun](https://bun.sh).

```sh
bun install
bun run dev        # server with live reload at http://localhost:3001
bun test           # tests for the rules, tournament logic, BWF import and video stream
bun run typecheck
bun run build:win  # dist/BadmintonScoreboard.exe (can be built from macOS or Linux)
bun run build:mac  # dist/BadmintonScoreboard for Apple silicon
bun run build      # executable for the machine you are on
```

Building on Windows itself (`bun run build`) also embeds the icon in the `.exe`.

### Layout

| Path | What it is |
| --- | --- |
| `src/shared/scoring.ts` | One match: the badminton rules, as pure functions |
| `src/shared/tournament.ts` | Players, events, draws, queues, results and graphics state, as pure functions |
| `src/shared/scoresheet.ts` | The rally-by-rally grid of a scoresheet, worked out from a match's actions |
| `src/shared/bwf.ts` | Reading draws from bwfbadminton.com: the bookmark button and the converter |
| `src/shared/protocol.ts` | Messages between the server and the screens |
| `src/server/main.ts` | HTTP and WebSocket server; owns all data |
| `src/server/db.ts` | SQLite storage |
| `src/server/window.ts` | Opens the app window |
| `src/server/media.ts`, `mediaformat.ts` | Experimental video feed: runs FFmpeg and relays its output to the graphics page |
| `src/web/app.tsx` | The app shell and home screen |
| `src/web/Tournament.tsx`, `BwfImport.tsx` | A tournament's tabs |
| `src/web/Print.tsx` | The scoresheet, order of play and draw, for printing |
| `src/web/Control.tsx`, `Scoring.tsx`, `clock.ts` | A court's control panel and umpire screen |
| `src/web/Quick.tsx` | Quick match setup |
| `src/web/Settings.tsx`, `VideoFeed.tsx` | Settings for the PC |
| `src/web/graphics.*` | The full graphics output for a court |
| `src/web/display.*`, `Bug.tsx` | The score bug alone, and the TV scoreboard |
| `scripts/` | Flag bundling and the executable build |

A match is stored as its settings plus the list of actions taken. The score,
server and service courts are worked out by replaying those actions, which is
what makes undo reliable. A tournament is one document; every change is a
command applied to it, so the same rules run on the server and in tests.

## License

[MIT](LICENSE). Free to use, change and share, including commercially, as long
as the copyright notice and licence text stay with any copy. The bundled flag
images come from [flag-icons](https://github.com/lipis/flag-icons), also MIT.
