import { describe, expect, test } from "bun:test";
import {
  applyCommand,
  deriveView,
  FORMATS,
  newMatch,
  type Command,
  type EventType,
  type Match,
  type Side,
} from "./scoring";

function match(event: EventType = "MS", format = "3x21"): Match {
  return newMatch({ event, format: FORMATS[format]!.format });
}

function run(m: Match, ...commands: Command[]): Match {
  return commands.reduce(applyCommand, m);
}

/** Plays points from a string such as "AABAB". */
function rally(m: Match, points: string): Match {
  return run(m, ...[...points].map((c): Command => ({ t: "point", side: c === "A" ? 0 : 1 })));
}

function points(m: Match, side: Side, count: number): Match {
  return rally(m, (side === 0 ? "A" : "B").repeat(count));
}

describe("game scoring", () => {
  test("a game is won at 21 with a two point lead", () => {
    let m = points(points(match(), 1, 19), 0, 20);
    expect(deriveView(m).phase).toBe("playing");
    expect(deriveView(m).gamePoint).toBe(0);
    m = points(m, 0, 1);
    const v = deriveView(m);
    expect(v.games[0]).toEqual({ score: [21, 19], winner: 0 });
    expect(v.phase).toBe("gameOver");
    expect(v.gamesWon).toEqual([1, 0]);
  });

  test("at 20-all play continues until a two point lead", () => {
    let m = points(points(match(), 0, 20), 1, 20);
    expect(deriveView(m).gamePoint).toBeNull();
    m = rally(m, "A");
    expect(deriveView(m).phase).toBe("playing");
    expect(deriveView(m).gamePoint).toBe(0);
    m = rally(m, "B");
    expect(deriveView(m).gamePoint).toBeNull();
    m = rally(m, "BB");
    expect(deriveView(m).games[0]).toEqual({ score: [21, 23], winner: 1 });
  });

  test("at 29-all the 30th point wins", () => {
    let m = points(points(match(), 0, 20), 1, 20);
    m = rally(m, "AB".repeat(9));
    let v = deriveView(m);
    expect(v.games[0]!.score).toEqual([29, 29]);
    expect(v.gamePoint).not.toBeNull();
    m = rally(m, "B");
    v = deriveView(m);
    expect(v.games[0]).toEqual({ score: [29, 30], winner: 1 });
  });

  test("points are ignored once the game is over", () => {
    const m = points(match(), 0, 21);
    expect(points(m, 0, 1)).toBe(m);
    expect(points(m, 1, 1)).toBe(m);
  });

  test("15 point format caps at 21", () => {
    let m = points(points(match("MS", "3x15"), 0, 14), 1, 14);
    m = rally(m, "AB".repeat(6));
    expect(deriveView(m).games[0]!.score).toEqual([20, 20]);
    m = rally(m, "A");
    expect(deriveView(m).games[0]!.winner).toBe(0);
  });
});

describe("match flow", () => {
  test("best of three ends after two games and the game winner serves next", () => {
    let m = points(match(), 1, 21);
    expect(deriveView(m).phase).toBe("gameOver");
    m = run(m, { t: "nextGame" });
    let v = deriveView(m);
    expect(v.current).toBe(1);
    expect(v.servingSide).toBe(1);
    expect(v.gameStart).toBe(true);
    m = points(m, 1, 20);
    expect(deriveView(m).matchPoint).toBe(1);
    m = points(m, 1, 1);
    v = deriveView(m);
    expect(v.phase).toBe("matchOver");
    expect(v.winner).toBe(1);
    expect(run(m, { t: "nextGame" })).toBe(m);
  });

  test("a deciding game is played at one game all", () => {
    let m = points(match(), 0, 21);
    m = points(run(m, { t: "nextGame" }), 1, 21);
    expect(deriveView(m).phase).toBe("gameOver");
    m = points(run(m, { t: "nextGame" }), 0, 21);
    const v = deriveView(m);
    expect(v.gamesWon).toEqual([2, 1]);
    expect(v.winner).toBe(0);
  });

  test("nextGame is ignored mid-game", () => {
    const m = points(match(), 0, 5);
    expect(run(m, { t: "nextGame" })).toBe(m);
  });

  test("undo steps back through points and game changes", () => {
    let m = points(match(), 0, 21);
    m = run(m, { t: "nextGame" }, { t: "point", side: 1 });
    m = run(m, { t: "undo" }, { t: "undo" });
    expect(deriveView(m).phase).toBe("gameOver");
    m = run(m, { t: "undo" });
    const v = deriveView(m);
    expect(v.phase).toBe("playing");
    expect(v.games[0]!.score).toEqual([20, 0]);
    const empty = match();
    expect(run(empty, { t: "undo" })).toBe(empty);
  });
});

describe("intervals", () => {
  test("interval when the leading score first reaches 11", () => {
    let m = rally(match(), "A".repeat(10) + "B".repeat(10));
    expect(deriveView(m).interval).toBe(false);
    m = rally(m, "B");
    expect(deriveView(m).interval).toBe(true);
    expect(deriveView(m).changeEnds).toBe(false);
    m = rally(m, "A");
    expect(deriveView(m).interval).toBe(false);
  });

  test("ends change at the interval of the deciding game only", () => {
    let m = points(match(), 0, 21);
    m = points(run(m, { t: "nextGame" }), 1, 21);
    m = points(run(m, { t: "nextGame" }), 0, 11);
    const v = deriveView(m);
    expect(v.interval).toBe(true);
    expect(v.changeEnds).toBe(true);
  });
});

describe("service", () => {
  test("singles: rally winner serves, court follows the server's score", () => {
    let m = match();
    let v = deriveView(m);
    expect([v.servingSide, v.serviceCourt]).toEqual([0, "right"]);
    m = rally(m, "A");
    v = deriveView(m);
    expect([v.servingSide, v.serviceCourt]).toEqual([0, "left"]);
    m = rally(m, "B");
    v = deriveView(m);
    expect([v.servingSide, v.serviceCourt]).toEqual([1, "left"]);
    m = rally(m, "B");
    v = deriveView(m);
    expect([v.servingSide, v.serviceCourt]).toEqual([1, "right"]);
  });

  test("first server can be chosen only at 0-0", () => {
    let m = run(match(), { t: "serve", side: 1, players: [0, 0] });
    expect(deriveView(m).servingSide).toBe(1);
    m = rally(m, "A");
    expect(run(m, { t: "serve", side: 1, players: [0, 0] })).toBe(m);
  });

  // The worked example from the BWF Laws of Badminton: A & B against C & D,
  // A serves to C first. Here A=side 0 player 0, B=side 0 player 1,
  // C=side 1 player 0, D=side 1 player 1.
  test("doubles follows the BWF worked example", () => {
    const names = [
      ["A", "B"],
      ["C", "D"],
    ];
    let m = match("MD");
    const state = () => {
      const v = deriveView(m);
      const recv = v.servingSide === 0 ? 1 : 0;
      return `${names[v.servingSide]![v.server]}>${names[recv]![v.receiver]} ${v.serviceCourt}`;
    };
    expect(state()).toBe("A>C right");
    m = rally(m, "A"); // 1-0
    expect(state()).toBe("A>D left");
    m = rally(m, "B"); // 1-1
    expect(state()).toBe("D>A left");
    m = rally(m, "A"); // 2-1
    expect(state()).toBe("B>C right");
    m = rally(m, "B"); // 2-2
    expect(state()).toBe("C>B right");
    m = rally(m, "B"); // 2-3
    expect(state()).toBe("C>A left");
    m = rally(m, "A"); // 3-3
    expect(state()).toBe("A>C left");
    m = rally(m, "A"); // 4-3
    expect(state()).toBe("A>D right");
  });

  test("doubles first server and receiver can be chosen", () => {
    const m = run(match("XD"), { t: "serve", side: 1, players: [1, 1] });
    const v = deriveView(m);
    expect([v.servingSide, v.server, v.receiver]).toEqual([1, 1, 1]);
  });
});

describe("corrections and details", () => {
  test("manual score replaces the current game score and re-settles it", () => {
    let m = run(points(match(), 0, 3), { t: "score", score: [20, 18] });
    expect(deriveView(m).games[0]!.score).toEqual([20, 18]);
    expect(deriveView(m).gamePoint).toBe(0);
    m = run(m, { t: "score", score: [21, 18] });
    expect(deriveView(m).phase).toBe("gameOver");
    m = run(m, { t: "score", score: [99, -4] });
    expect(deriveView(m).games[0]!.score).toEqual([30, 0]);
  });

  test("details edit names without touching the score", () => {
    let m = points(match("XD"), 0, 4);
    m = run(m, {
      t: "details",
      title: "Club Champs",
      round: "Final",
      teams: [[{ name: " Smith ", country: "ZA" }], [{ name: "Lee", country: "my" }, { name: "Tan", country: "my" }]],
    });
    expect(m.config.teams[0]).toEqual([
      { name: "Smith", country: "za" },
      { name: "", country: "" },
    ]);
    expect(m.config.teams[1]![1]!.name).toBe("Tan");
    expect(deriveView(m).games[0]!.score).toEqual([4, 0]);
  });

  test("singles has one player per side, doubles two", () => {
    expect(match("WS").config.teams.map((t) => t.length)).toEqual([1, 1]);
    expect(match("XD").config.teams.map((t) => t.length)).toEqual([2, 2]);
  });

  test("malformed commands are ignored", () => {
    const m = match();
    expect(applyCommand(m, { t: "point", side: 7 } as unknown as Command)).toBe(m);
    expect(applyCommand(m, { t: "bogus" } as unknown as Command)).toBe(m);
  });
});
