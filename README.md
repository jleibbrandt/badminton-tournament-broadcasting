# Badminton Scoreboard

Offline tournament software for badminton with a broadcast scoreboard. One small program runs on the
streaming PC and serves:

- an **app** for running the tournament and scoring matches, and
- a **display** per court that goes into OBS as a browser source, or full screen on a TV.

Every screen stays in sync over the local network. Nothing needs the internet.

## Using it

1. Put `BadmintonScoreboard.exe` somewhere permanent and create a desktop
   shortcut to it. To give the shortcut the scoreboard icon, open its
   Properties, choose Change Icon, and pick `assets/icon.ico`.
2. Double-click it. The app opens in its own window (it uses Edge or Chrome,
   which are already on the PC, without tabs or an address bar). A small console
   window also opens; closing that one stops the scoreboard. Double-clicking the
   icon again while it is running just brings the app window back.
3. Windows may ask to allow the program through the firewall the first time.
   Allow it on private networks if a TV or tablet needs to connect.

### Running a tournament

1. On the home screen, create a tournament.
2. **Players**: add players one at a time, or paste a list (one per line,
   optionally followed by a comma and the country).
3. **Events & draws**: add an event (singles, doubles or mixed), enter players
   or pairs with optional seeds, then make a knockout draw or a round robin.
   Knockout draws keep seeds apart and give byes to the top seeds.
4. **Matches**: give each match a court and a time. **Start** opens the scoring
   screen for a match you are broadcasting. **Enter result** records the score
   of a match played elsewhere, or a walkover. Winners move through the bracket
   on their own, and round-robin tables update as results come in.
5. **Settings**: change the tournament name and the number of courts.
6. **Broadcast**: copy each court's display address into an OBS Browser source. A court's display shows the match being
   scored there and keeps the final score up until the next one starts.

### Importing draws from BWF

BWF only shows its draws to a person using an ordinary browser, so the import
uses a button kept on that browser's bookmarks bar.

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
its place in the main draw on its own (the first match's winner is Q1, the
second Q2, and so on). Importing again later replaces an event, as long as none
of its matches has been played. Group
(round-robin) draws are not imported.

**Quick match**, on the home screen, scores a single match with typed-in names
and no tournament set-up. It shows on court 1.

The displays follow whichever tournament (or the quick match) you worked on last.

### Scoring a match

- Each side has a large up arrow that gives that side a point (or press ← / →),
  and a smaller down arrow that takes a point off that side.
- **Undo** (Z or Backspace) takes back the last action, as many times as needed.
- The scoreboard follows the rules: games to 21 with a two point lead, capped
  at 30, best of three (other formats can be chosen per event). It tracks who
  is serving and, in doubles, which player serves and receives.
- Before the first point of each game you can choose who serves first, at the
  bottom of the scoring screen.
- When a tournament match ends, **Confirm result** records it. Until then you
  can still undo the last point.

### Displays

- OBS: `http://localhost:3001/display?court=1`. The background is transparent.
  Add `&zoom=2` (or any number) to make it larger without blurring.
- TV: `http://<streaming-pc-address>:3001/display?court=1&layout=tv`, opened in
  a browser on the TV or a device plugged into it. The Broadcast tab shows the
  exact addresses.
- The app itself can be opened from a tablet at `http://<streaming-pc-address>:3001`.

Everything is saved as you go in `.badminton-scoreboard` in your user folder,
so restarting the program or the PC mid-match loses nothing. Set the `PORT`
environment variable to use a port other than 3001.

## Development

Requires [Bun](https://bun.sh).

```sh
bun install
bun run dev        # server with live reload at http://localhost:3001
bun test           # scoring rule tests
bun run typecheck
bun run build:win  # dist/BadmintonScoreboard.exe (can be built from macOS or Linux)
bun run build      # executable for the machine you are on
```

Building on Windows itself (`bun run build`) also embeds the icon in the `.exe`.

### Layout

| Path | What it is |
| --- | --- |
| `src/shared/scoring.ts` | One match: the badminton rules, as pure functions |
| `src/shared/tournament.ts` | Players, events, draws, schedule and results, as pure functions |
| `src/shared/bwf.ts` | Reading draws from bwfbadminton.com: the bookmark button and the converter |
| `src/shared/protocol.ts` | Messages between the server and the screens |
| `src/server/main.ts` | HTTP and WebSocket server; owns all data |
| `src/server/db.ts` | SQLite storage |
| `src/server/window.ts` | Opens the app window |
| `src/web/app.*`, `Tournament.tsx`, `BwfImport.tsx`, `Quick.tsx`, `Scoring.tsx` | The app |
| `src/web/display.*` | OBS / TV display |
| `scripts/` | Flag bundling and the executable build |

A match is stored as its settings plus the list of actions taken. The score,
server and service courts are worked out by replaying those actions, which is
what makes undo reliable.

## License

[MIT](LICENSE). Free to use, change and share, including commercially, as long
as the copyright notice and licence text stay with any copy. The bundled flag
images come from [flag-icons](https://github.com/lipis/flag-icons), also MIT.
