// The rally-by-rally grid of an umpire's scoresheet, worked out from a
// match's actions. Laid out the usual way: one row per player, one column per
// rally, and the score of the side that won the rally written in the row of
// the player who serves next. "S" and "R" mark the first server and receiver.
import { deriveView, isDoubles, type Match, type PlayerIndex, type Side } from "./scoring";

export interface SheetGame {
  /** One row per player: side 0's players first, then side 1's. Each holds one cell per column. */
  rows: string[][];
  score: [number, number];
  winner: Side | null;
}

export function sheetGames(match: Match): SheetGame[] {
  const size = isDoubles(match.config.event) ? 2 : 1;
  const row = (side: Side, player: PlayerIndex) => side * size + player;
  const blank = (): string[] => Array.from({ length: size * 2 }, () => "");

  interface Building {
    opening: { server: number; receiver: number } | null;
    columns: string[][];
    rallies: number;
  }
  const building: Building[] = [];
  const game = (index: number): Building => (building[index] ??= { opening: null, columns: [], rallies: 0 });

  let view = deriveView({ ...match, actions: [] });
  const noteOpening = () => {
    if (!view.gameStart) return;
    const other: Side = view.servingSide === 0 ? 1 : 0;
    game(view.current).opening = { server: row(view.servingSide, view.server), receiver: row(other, view.receiver) };
  };
  noteOpening();

  match.actions.forEach((action, i) => {
    const before = view;
    view = deriveView({ ...match, actions: match.actions.slice(0, i + 1) });
    const now = view.games[view.current]!.score;
    if (action.t === "point") {
      const was = before.games[before.current]!.score;
      if (before.current !== view.current || now[action.side] === was[action.side]) return;
      const column = blank();
      column[row(view.servingSide, view.server)] = String(now[action.side]);
      const g = game(view.current);
      g.columns.push(column);
      g.rallies++;
    } else if (action.t === "score") {
      // A score typed in rather than played: both sides' scores, side by side.
      const column = blank();
      column[row(0, 0)] = String(now[0]);
      column[row(1, 0)] = String(now[1]);
      game(view.current).columns.push(column);
    }
    noteOpening();
  });

  return view.games.map((g, index) => {
    const built = game(index);
    const columns = [...built.columns];
    // Who served first only means something for a game that was played point by point.
    if (built.opening && (built.rallies > 0 || columns.length === 0)) {
      const marks = blank();
      const zeros = blank();
      marks[built.opening.server] = "S";
      marks[built.opening.receiver] = "R";
      zeros[built.opening.server] = "0";
      zeros[built.opening.receiver] = "0";
      columns.unshift(marks, zeros);
    }
    return {
      rows: blank().map((_, r) => columns.map((column) => column[r]!)),
      score: g.score,
      winner: g.winner,
    };
  });
}
