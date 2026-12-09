// Retirements, round robins in groups with a playoff, and the scoresheet.
import { describe, expect, test } from "bun:test";
import { sheetGames } from "./scoresheet";
import { newMatch, type Action, type Side } from "./scoring";
import {
  applyTournamentCommand,
  entryName,
  eventMatches,
  groupsFinished,
  newTournament,
  resolvePanel,
  resultText,
  roundName,
  standings,
  type Env,
  type TCommand,
  type Tournament,
} from "./tournament";

let clock = 1000;
const env: Env = { random: () => 0.5, now: () => (clock += 60000) };

function run(doc: Tournament, ...commands: TCommand[]): Tournament {
  for (const command of commands) {
    const outcome = applyTournamentCommand(doc, command, env);
    if (outcome.error) throw new Error(`${command.t}: ${outcome.error}`);
    doc = outcome.doc;
  }
  return doc;
}
const error = (doc: Tournament, command: TCommand) => applyTournamentCommand(doc, command, env).error;

function singles(count: number, seeds = 0): Tournament {
  let doc = run(
    newTournament("Test"),
    { t: "tournament", name: "Test", courts: 2 },
    { t: "addPlayers", players: Array.from({ length: count }, (_, i) => ({ name: `P${i + 1}`, country: "" })) },
    { t: "addEvent", name: "", type: "MS", format: "3x21" },
  );
  const eventId = doc.events[0]!.id;
  doc.players.forEach((p, i) => {
    doc = run(doc, { t: "addEntry", eventId, players: [p.id], seed: i < seeds ? i + 1 : null });
  });
  return doc;
}

const points = (side: Side, n: number): Action[] => Array.from({ length: n }, () => ({ t: "point", side }));

describe("retirement", () => {
  test("a live match ends with the score as it stands and the other side goes through", () => {
    let doc = singles(4);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const semi = eventMatches(doc, eventId)[0]!;
    doc = run(doc, { t: "schedule", matchId: semi.id, court: 1, time: "" }, { t: "start", matchId: semi.id }, { t: "play", matchId: semi.id });
    for (const action of [...points(0, 21), { t: "nextGame" } as Action, ...points(1, 4), ...points(0, 2)]) {
      doc = run(doc, { t: "score", matchId: semi.id, command: action });
    }
    doc = run(doc, { t: "retire", matchId: semi.id, winner: 1 });
    const after = doc.matches.find((m) => m.id === semi.id)!;
    expect(after).toMatchObject({ status: "done", winner: 1, retired: true, walkover: false, scores: [[21, 0], [2, 4]] });
    expect(resultText(after)).toBe("21–0  2–4  ret.");
    expect(after.finishedAt! - after.startedAt!).toBeGreaterThan(0);
    // The player who did not retire is in the final, despite having lost a game.
    expect(eventMatches(doc, eventId)[2]!.sides[0]).toBe(semi.sides[1]);
    expect(resolvePanel(doc, { kind: "result", matchId: semi.id })).toMatchObject({ winner: 1, retired: true });

    // Taken back, it is live again with nothing lost.
    doc = run(doc, { t: "unfinish", matchId: semi.id });
    const back = doc.matches.find((m) => m.id === semi.id)!;
    expect(back.status).toBe("live");
    expect(back.retired).toBeUndefined();
    expect(back.actions.length).toBe(28);
  });

  test("a retirement can be entered afterwards with the score as it stood", () => {
    let doc = singles(2);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const final = eventMatches(doc, eventId)[0]!;
    expect(error(doc, { t: "retire", matchId: final.id, winner: 0, scores: [[21, 10], [21, 10]] })).toContain("finished match");
    expect(error(doc, { t: "retire", matchId: final.id, winner: 0, scores: [[11, 10], [3, 2]] })).toContain("as it stood");
    doc = run(doc, { t: "retire", matchId: final.id, winner: 0, scores: [[18, 21], [5, 3]] });
    expect(doc.matches[0]).toMatchObject({ winner: 0, retired: true, scores: [[18, 21], [5, 3]] });
    // Retiring before a point is played leaves no games at all.
    doc = run(doc, { t: "reopen", matchId: final.id });
    expect(doc.matches[0]!.retired).toBeUndefined();
  });
});

describe("round robin in groups", () => {
  test("seeds are spread across groups and each group plays among itself", () => {
    let doc = singles(8, 4);
    const eventId = doc.events[0]!.id;
    expect(error(doc, { t: "draw", eventId, type: "roundrobin", groups: 5 })).toContain("at least 10");
    doc = run(doc, { t: "draw", eventId, type: "roundrobin", groups: 2 });
    const event = doc.events[0]!;
    const group = (name: string) => event.entries.find((e) => entryName(doc, e.id) === name)!.group;
    // Snake: 1 to A, 2 and 3 to B, 4 to A.
    expect([group("P1"), group("P2"), group("P3"), group("P4")]).toEqual([0, 1, 1, 0]);
    expect(event.entries.filter((e) => e.group === 0).length).toBe(4);

    const matches = eventMatches(doc, eventId);
    expect(matches.length).toBe(12);
    for (const m of matches) {
      const groups = m.sides.map((id) => event.entries.find((e) => e.id === id)!.group);
      expect(groups).toEqual([m.group!, m.group!]);
    }
    expect(new Set(matches.map((m) => `${m.round}:${m.index}`)).size).toBe(12);
    expect(roundName(doc, matches.find((m) => m.group === 1)!)).toBe("Group B · Round 1");
    expect(standings(doc, eventId, 0).length).toBe(4);

    doc = run(doc, { t: "clearDraw", eventId });
    expect(doc.events[0]!.groups).toBeUndefined();
    expect(doc.events[0]!.entries.every((e) => e.group === undefined)).toBe(true);
  });

  test("a playoff takes the top of each group and keeps group-mates apart", () => {
    let doc = singles(8, 8);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "roundrobin", groups: 2 });
    expect(error(doc, { t: "playoff", eventId, advance: 2 })).toContain("Finish all");
    // The better seed always wins, so places follow seeding.
    const seedOf = (id: string | null) => doc.events[0]!.entries.find((e) => e.id === id)!.seed!;
    for (const m of eventMatches(doc, eventId)) {
      const firstWins = seedOf(m.sides[0]) < seedOf(m.sides[1]);
      doc = run(doc, { t: "result", matchId: m.id, scores: firstWins ? [[21, 10], [21, 10]] : [[10, 21], [10, 21]] });
    }
    expect(groupsFinished(doc, doc.events[0]!)).toBe(true);
    doc = run(doc, { t: "playoff", eventId, advance: 2 });
    const playoff = doc.events[1]!;
    expect(playoff).toMatchObject({ name: "Men's Singles Playoff", draw: "knockout" });
    // Group A: P1, P4, P5, P8. Group B: P2, P3, P6, P7.
    const semis = eventMatches(doc, playoff.id).filter((m) => m.round === 1);
    const pairs = semis.map((m) => m.sides.map((id) => entryName(doc, id)).sort().join(" v "));
    expect(pairs.sort()).toEqual(["P1 v P3", "P2 v P4"]);
    expect(error(doc, { t: "playoff", eventId, advance: 2 })).toContain("already been made");
  });
});

describe("officials and shuttles", () => {
  test("are kept with the match and only what is sent changes", () => {
    let doc = singles(2);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const id = doc.matches[0]!.id;
    doc = run(doc, { t: "officials", matchId: id, umpire: " A. Umpire ", shuttles: 3 }, { t: "officials", matchId: id, shuttles: -2 });
    expect(doc.matches[0]).toMatchObject({ umpire: "A. Umpire", shuttles: 0 });
    expect(doc.matches[0]!.serviceJudge).toBeUndefined();
  });
});

describe("scoresheet grid", () => {
  test("singles: each rally's score sits in the row of whoever serves next", () => {
    const match = { ...newMatch({ event: "MS" }), actions: [...points(0, 2), ...points(1, 1), ...points(0, 1)] };
    const [game] = sheetGames(match);
    expect(game!.rows).toEqual([
      ["S", "0", "1", "2", "", "3"],
      ["R", "0", "", "", "1", ""],
    ]);
  });

  test("doubles: partners take the serve in turn", () => {
    const serve: Action = { t: "serve", side: 1, players: [1, 0] };
    const match = { ...newMatch({ event: "MD" }), actions: [serve, ...points(1, 1), ...points(0, 1), ...points(1, 1), ...points(0, 1)] };
    const [game] = sheetGames(match);
    // Side 1's first player serves first to side 0's second player.
    expect(game!.rows.map((r) => r.slice(0, 2))).toEqual([["", ""], ["R", "0"], ["S", "0"], ["", ""]]);
    const rallies = game!.rows.map((r) => r.slice(2).join(","));
    // 1-0 (same server), 1-1 (odd: side 0's left-court player), 2-1, 2-2.
    expect(rallies).toEqual([",1,,", ",,,2", "1,,,", ",,2,"]);
  });

  test("a new game starts a new grid, and typed scores show side by side", () => {
    const match = {
      ...newMatch({ event: "MS" }),
      actions: [{ t: "score", score: [21, 15] } as Action, { t: "nextGame" } as Action, ...points(1, 1)],
    };
    const games = sheetGames(match);
    expect(games.length).toBe(2);
    expect(games[0]!.rows).toEqual([["21"], ["15"]]);
    expect(games[0]!.winner).toBe(0);
    // The winner of the first game serves first in the second.
    expect(games[1]!.rows).toEqual([["S", "0", ""], ["R", "0", "1"]]);
  });
});
