# Changelog

What changed in each release. The newest is first. Downloads are on the
[releases page](https://github.com/jleibbrandt/badminton-tournament-broadcasting/releases).

## 1.3.1 (9 December 2026)

### Changed

- **Gain** is now a slider that takes effect as it is moved, with nothing to
  save and without restarting the feed. It is also on the control panel's
  Sound row.
- **Quit** no longer asks "are you sure", the same as closing the window.
- **Level meter** is calmer: the bar falls slowly, and it only says "Silent"
  after twenty seconds with nothing heard, so quiet spells between rallies no
  longer set it flashing.

## 1.3.0 (9 December 2026)

### Added

- **Preview picture and sound** in a video feed's settings, to look and
  listen in on what the feed sends out.
- **Sound row on the control panel** while a court's feed is on: the level
  meter during the match, and a list to swap the sound input.

### Fixed

- The test card always played its test tone, whatever sound was chosen, so
  the level meter moved in a loop even with "No sound". It now follows the
  sound setting: its tone, a microphone, or nothing.
- The feed settings now say when the running feed is still using the saved
  settings rather than the ones on screen.

## 1.2.1 (9 December 2026)

### Changed

- **Closing the app window now stops the app**, the same as Quit. Before, it
  kept running in the background. Starting it with `--keep-running` keeps the
  old behaviour.

## 1.2.0 (9 December 2026)

### Added

- **Quick match**: the shuttle counter, officials, retirement and printable
  scoresheet that tournament matches have.
- **Sound level meter** in a video feed's settings, showing that sound is
  arriving and warning when it clips.
- **Gain** for a feed's sound, in decibels, for a quiet microphone.
- **App icon**: a new shuttlecock icon, also shown on the Windows taskbar and
  on the app window.

### Changed

- **End of a match**: the final score stays on air for five seconds, the
  result card then shows for 20 seconds (adjustable), and after that the
  output is clear until the next match starts. No score is left up between
  matches. The video feed stays on throughout. This now also happens for a
  quick match. "Up next" no longer goes on air by itself; it is still a
  button.
- A TV scoreboard in the hall still keeps the final score between matches.
- **Quick match setup**: "Keep score, update names only" is now "Save names,
  keep the score" and is offered only while a match is in progress, not when
  setting up the next one.

## 1.1.0 (9 December 2026)

### Added

- **Retirements**, from the scoring screen or entered afterwards with the
  score as it stood.
- **Round robins in groups**, with a playoff draw from the top of each group.
- **Printing**: a scoresheet for every match, the order of play, and draws.
- **Guidance**: a "Next step" line while a tournament is set up, and "How it
  works" on the home screen.
- **Quit** button on the home screen.

### Changed

- **Windows**: the app no longer opens a console window.

### Fixed

- On Windows, the first server and receiver dropdowns closed as soon as they
  opened.

## 1.0.0 (30 November 2026)

First release of the rewritten app: tournaments with knockout and round-robin
draws, import of draws from the BWF website, quick matches, scoring from a
control panel or an umpire's tablet, broadcast graphics (score bug, match
intro, result, bracket, up next), an experimental video feed, and a TV
scoreboard.
