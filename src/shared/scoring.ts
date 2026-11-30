// Badminton match model and scoring rules. Pure functions, shared by the
// server (which owns the match) and the browser views (which render it).
//
// A match is its configuration plus the list of actions taken so far. The
// current score, server, and service courts are always derived by replaying
// the actions, which makes undo a matter of dropping the last one.

export type Side = 0 | 1;
export type PlayerIndex = 0 | 1;
export type EventType = "MS" | "WS" | "MD" | "WD" | "XD";

export const EVENT_NAMES: Record<EventType, string> = {
  MS: "Men's Singles",
  WS: "Women's Singles",
  MD: "Men's Doubles",
  WD: "Women's Doubles",
  XD: "Mixed Doubles",
};

export interface Player {
  name: string;
  /** Flag code as used by /flags/<code>.svg (ISO 3166 alpha-2, lowercase), or "" for none. */
  country: string;
  /** Id of an uploaded portrait, served at /photos/<id>. */
  photo?: string;
}

export interface Format {
  bestOf: 1 | 3 | 5;
  /** Points needed to win a game (with a two point lead). */
  points: number;
  /** Score at which the game ends regardless of lead. */
  cap: number;
}

export const FORMATS: Record<string, { label: string; format: Format }> = {
  "3x21": { label: "Best of 3 to 21 (cap 30)", format: { bestOf: 3, points: 21, cap: 30 } },
  "3x15": { label: "Best of 3 to 15 (cap 21)", format: { bestOf: 3, points: 15, cap: 21 } },
  "5x11": { label: "Best of 5 to 11 (cap 15)", format: { bestOf: 5, points: 11, cap: 15 } },
  "1x21": { label: "Single game to 21 (cap 30)", format: { bestOf: 1, points: 21, cap: 30 } },
};

export function formatKey(format: Format): string {
  const found = Object.entries(FORMATS).find(
    ([, f]) =>
      f.format.bestOf === format.bestOf && f.format.points === format.points && f.format.cap === format.cap,
  );
  return found ? found[0] : "3x21";
}

export interface MatchConfig {
  /** Tournament or stream title, shown above the score. */
  title: string;
  /** Free text such as "Final" or "Court 1 - Round of 16". */
  round: string;
  event: EventType;
  format: Format;
  /** One player per side for singles, two for doubles. */
  teams: [Player[], Player[]];
}

export type Action =
  | { t: "point"; side: Side }
  | { t: "nextGame" }
  /** Chooses who serves first in the current game; only valid at 0-0.
   *  `players` is the player on each side who starts in the right service
   *  court, i.e. the first server and the first receiver. */
  | { t: "serve"; side: Side; players: [PlayerIndex, PlayerIndex] }
  /** Manual correction of the current game's score. */
  | { t: "score"; score: [number, number] };

export interface Match {
  id: string;
  config: MatchConfig;
  actions: Action[];
}

export type Command =
  | Action
  | { t: "undo" }
  /** Edits names, countries, title and round without touching the score. */
  | { t: "details"; title: string; round: string; teams: [Player[], Player[]] }
  | { t: "newMatch"; config: MatchConfig };

export interface Game {
  score: [number, number];
  winner: Side | null;
}

export type Phase = "playing" | "gameOver" | "matchOver";

export interface MatchView {
  games: Game[];
  /** Index of the game in progress (or just finished). */
  current: number;
  gamesWon: [number, number];
  phase: Phase;
  winner: Side | null;
  servingSide: Side;
  /** Player index of the server on the serving side. */
  server: PlayerIndex;
  /** Player index of the receiver on the other side. */
  receiver: PlayerIndex;
  serviceCourt: "right" | "left";
  /** For each side, the player currently in the right service court. */
  right: [PlayerIndex, PlayerIndex];
  /** True when no point has been played in the current game. */
  gameStart: boolean;
  /** True immediately after the point that brings up the mid-game interval. */
  interval: boolean;
  /** True when players change ends: at the interval of a deciding game. */
  changeEnds: boolean;
  gamePoint: Side | null;
  matchPoint: Side | null;
}

/** How long the break now due lasts, in seconds: a minute at the mid-game
 *  interval, two minutes between games. Null when play should be going on. */
export function breakSeconds(view: MatchView): number | null {
  if (view.phase === "gameOver") return 120;
  return view.interval ? 60 : null;
}

export function isDoubles(event: EventType): boolean {
  return event === "MD" || event === "WD" || event === "XD";
}

export function gamesToWin(format: Format): number {
  return Math.floor(format.bestOf / 2) + 1;
}

function gameWinner(score: [number, number], format: Format): Side | null {
  const [a, b] = score;
  const top = Math.max(a, b);
  if (top >= format.cap || (top >= format.points && Math.abs(a - b) >= 2)) {
    return a > b ? 0 : 1;
  }
  return null;
}

const other = (side: Side): Side => (side === 0 ? 1 : 0);
const flip = (p: PlayerIndex): PlayerIndex => (p === 0 ? 1 : 0);

export function deriveView(match: Match): MatchView {
  const { format, event } = match.config;
  const doubles = isDoubles(event);
  const need = gamesToWin(format);
  const mid = Math.ceil(format.points / 2);

  const games: Game[] = [{ score: [0, 0], winner: null }];
  const gamesWon: [number, number] = [0, 0];
  const right: [PlayerIndex, PlayerIndex] = [0, 0];
  let servingSide: Side = 0;
  let phase = "playing" as Phase;
  let winner = null as Side | null;
  let interval = false;

  const settle = () => {
    const game = games[games.length - 1]!;
    game.winner = gameWinner(game.score, format);
    gamesWon[0] = games.filter((g) => g.winner === 0).length;
    gamesWon[1] = games.filter((g) => g.winner === 1).length;
    if (game.winner === null) {
      phase = "playing";
      winner = null;
    } else if (gamesWon[game.winner] >= need) {
      phase = "matchOver";
      winner = game.winner;
    } else {
      phase = "gameOver";
      winner = null;
    }
  };

  for (const action of match.actions) {
    const game = games[games.length - 1]!;
    interval = false;
    switch (action.t) {
      case "point": {
        if (phase !== "playing") break;
        game.score[action.side]++;
        if (action.side === servingSide) {
          // The serving side won the rally: same server, partners swap courts.
          if (doubles) right[action.side] = flip(right[action.side]);
        } else {
          servingSide = action.side;
        }
        settle();
        if (
          phase === "playing" &&
          game.score[action.side] === mid &&
          game.score[other(action.side)] < mid
        ) {
          interval = true;
        }
        break;
      }
      case "nextGame": {
        if (phase !== "gameOver") break;
        servingSide = game.winner!;
        right[0] = 0;
        right[1] = 0;
        games.push({ score: [0, 0], winner: null });
        phase = "playing";
        break;
      }
      case "serve": {
        if (phase !== "playing" || game.score[0] !== 0 || game.score[1] !== 0) break;
        servingSide = action.side;
        right[0] = doubles ? action.players[0] : 0;
        right[1] = doubles ? action.players[1] : 0;
        break;
      }
      case "score": {
        const [a, b] = action.score;
        game.score = [clampScore(a, format), clampScore(b, format)];
        settle();
        break;
      }
    }
  }

  const current = games.length - 1;
  const game = games[current]!;
  const serverScore = game.score[servingSide];
  const even = serverScore % 2 === 0;
  // The server stands in the right court on an even score and serves
  // diagonally, so the receiver is whoever holds the same-named court.
  const pick = (side: Side): PlayerIndex => (doubles ? (even ? right[side] : flip(right[side])) : 0);

  let gamePoint: Side | null = null;
  let matchPoint: Side | null = null;
  if (phase === "playing") {
    for (const side of [0, 1] as Side[]) {
      const next: [number, number] = [game.score[0], game.score[1]];
      next[side]++;
      if (gameWinner(next, format) === side) {
        gamePoint = side;
        if (gamesWon[side] === need - 1) matchPoint = side;
      }
    }
  }

  return {
    games,
    current,
    gamesWon,
    phase,
    winner,
    servingSide,
    server: pick(servingSide),
    receiver: pick(other(servingSide)),
    serviceCourt: even ? "right" : "left",
    right,
    gameStart: phase === "playing" && game.score[0] === 0 && game.score[1] === 0,
    interval,
    changeEnds: interval && format.bestOf > 1 && current === format.bestOf - 1,
    gamePoint,
    matchPoint,
  };
}

function clampScore(n: number, format: Format): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(format.cap, Math.trunc(n)));
}

function cleanPlayer(p: Partial<Player> | undefined): Player {
  return {
    name: String(p?.name ?? "").trim().slice(0, 60),
    country: String(p?.country ?? "").toLowerCase().replace(/[^a-z-]/g, "").slice(0, 8),
  };
}

function cleanTeams(teams: unknown, event: EventType): [Player[], Player[]] {
  const size = isDoubles(event) ? 2 : 1;
  const input = Array.isArray(teams) ? teams : [];
  const team = (i: number) => {
    const players = Array.isArray(input[i]) ? (input[i] as Partial<Player>[]) : [];
    return Array.from({ length: size }, (_, p) => cleanPlayer(players[p]));
  };
  return [team(0), team(1)];
}

export function cleanConfig(config: Partial<MatchConfig> | undefined): MatchConfig {
  const event: EventType = config?.event && config.event in EVENT_NAMES ? config.event : "MS";
  const format = FORMATS[formatKey(config?.format ?? FORMATS["3x21"]!.format)]!.format;
  return {
    title: String(config?.title ?? "").trim().slice(0, 80),
    round: String(config?.round ?? "").trim().slice(0, 80),
    event,
    format: { ...format },
    teams: cleanTeams(config?.teams, event),
  };
}

export function newMatch(config?: Partial<MatchConfig>): Match {
  return { id: crypto.randomUUID(), config: cleanConfig(config), actions: [] };
}

/** Applies a command and returns the resulting match. Commands that are not
 *  valid in the current state return the same match object unchanged. */
export function applyCommand(match: Match, command: Command): Match {
  switch (command.t) {
    case "undo":
      return match.actions.length ? { ...match, actions: match.actions.slice(0, -1) } : match;
    case "newMatch":
      return newMatch(command.config);
    case "details":
      return {
        ...match,
        config: {
          ...match.config,
          title: String(command.title ?? "").trim().slice(0, 80),
          round: String(command.round ?? "").trim().slice(0, 80),
          teams: cleanTeams(command.teams, match.config.event),
        },
      };
    case "point":
    case "nextGame":
    case "serve":
    case "score": {
      const action = cleanAction(command);
      if (!action) return match;
      const view = deriveView(match);
      if (action.t === "point" && view.phase !== "playing") return match;
      if (action.t === "nextGame" && view.phase !== "gameOver") return match;
      if (action.t === "serve" && !view.gameStart) return match;
      return { ...match, actions: [...match.actions, action] };
    }
    default:
      return match;
  }
}

function cleanAction(a: Action): Action | null {
  const side = (v: unknown): v is Side => v === 0 || v === 1;
  switch (a.t) {
    case "point":
      return side(a.side) ? { t: "point", side: a.side } : null;
    case "nextGame":
      return { t: "nextGame" };
    case "serve":
      return side(a.side) && Array.isArray(a.players) && side(a.players[0]) && side(a.players[1])
        ? { t: "serve", side: a.side, players: [a.players[0], a.players[1]] }
        : null;
    case "score":
      return Array.isArray(a.score) && a.score.length === 2
        ? { t: "score", score: [Number(a.score[0]), Number(a.score[1])] }
        : null;
  }
}

/** "Surname / Surname" style label for a side, with a fallback when unnamed. */
export function teamLabel(match: Match, side: Side): string {
  const names = match.config.teams[side].map((p) => p.name).filter(Boolean);
  return names.length ? names.join(" / ") : side === 0 ? "Side A" : "Side B";
}
