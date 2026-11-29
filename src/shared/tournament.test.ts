import { describe, expect, test } from "bun:test";
import type { EventType } from "./scoring";
import {
  applyTournamentCommand,
  bracketOrder,
  courtMatch,
  entryName,
  eventMatches,
  newTournament,
  roundName,
  standings,
  toScoringMatch,
  type Env,
  type TCommand,
  type Tournament,
} from "./tournament";

let clock = 1000;
const env: Env = { random: () => 0.5, now: () => clock++ };

function run(doc: Tournament, ...commands: TCommand[]): Tournament {
  for (const command of commands) {
    const outcome = applyTournamentCommand(doc, command, env);
    if (outcome.error) throw new Error(`${command.t}: ${outcome.error}`);
    doc = outcome.doc;
  }
  return doc;
}

function error(doc: Tournament, command: TCommand): string | undefined {
  const outcome = applyTournamentCommand(doc, command, env);
  if (outcome.error) expect(outcome.doc).toBe(doc);
  return outcome.error;
}

/** A singles event with `count` players named P1..Pn, the first `seeds` of them seeded in order. */
function singles(count: number, seeds = 0, type: EventType = "MS"): Tournament {
  let doc = run(
    newTournament("Test Open"),
    { t: "tournament", name: "Test Open", courts: 2 },
    { t: "addPlayers", players: Array.from({ length: count }, (_, i) => ({ name: `P${i + 1}`, country: "za" })) },
    { t: "addEvent", name: "", type, format: "3x21" },
  );
  const eventId = doc.events[0]!.id;
  doc.players.forEach((p, i) => {
    doc = run(doc, { t: "addEntry", eventId, players: [p.id], seed: i < seeds ? i + 1 : null });
  });
  return doc;
}

const names = (doc: Tournament, eventId: string, round: number) =>
  eventMatches(doc, eventId)
    .filter((m) => m.round === round)
    .map((m) => `${entryName(doc, m.sides[0]) || "-"} v ${entryName(doc, m.sides[1]) || "-"}`);

describe("knockout draw", () => {
  test("bracket order keeps top seeds apart", () => {
    expect(bracketOrder(2)).toEqual([1, 2]);
    expect(bracketOrder(4)).toEqual([1, 4, 2, 3]);
    expect(bracketOrder(8)).toEqual([1, 8, 4, 5, 2, 7, 3, 6]);
  });

  test("eight seeded entries fill a full bracket", () => {
    let doc = singles(8, 8);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    expect(names(doc, eventId, 1)).toEqual(["P1 v P8", "P4 v P5", "P2 v P7", "P3 v P6"]);
    const all = eventMatches(doc, eventId);
    expect(all.length).toBe(7);
    expect(roundName(doc, all[0]!)).toBe("Quarter-final");
    expect(roundName(doc, all[4]!)).toBe("Semi-final");
    expect(roundName(doc, all[6]!)).toBe("Final");
  });

  test("with five entries the top three seeds get byes and advance", () => {
    let doc = singles(5, 5);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const first = eventMatches(doc, eventId).filter((m) => m.round === 1);
    expect(first.filter((m) => m.bye).length).toBe(3);
    expect(names(doc, eventId, 1)).toEqual(["P1 v -", "P4 v P5", "P2 v -", "P3 v -"]);
    expect(names(doc, eventId, 2)).toEqual(["P1 v -", "P2 v P3"]);
  });

  test("every entry is placed exactly once when unseeded", () => {
    let doc = singles(6);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const placed = eventMatches(doc, eventId)
      .filter((m) => m.round === 1)
      .flatMap((m) => m.sides)
      .filter(Boolean);
    expect(new Set(placed).size).toBe(6);
  });

  test("entries are locked once the draw is made, and unlocked by clearing it", () => {
    let doc = singles(4);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    expect(error(doc, { t: "removeEntry", eventId, id: doc.events[0]!.entries[0]!.id })).toContain("draw");
    doc = run(doc, { t: "clearDraw", eventId });
    expect(doc.matches.length).toBe(0);
    doc = run(doc, { t: "removeEntry", eventId, id: doc.events[0]!.entries[0]!.id });
    expect(doc.events[0]!.entries.length).toBe(3);
  });
});

describe("playing a knockout", () => {
  function drawn(): { doc: Tournament; eventId: string } {
    const doc = singles(4, 4);
    const eventId = doc.events[0]!.id;
    return { doc: run(doc, { t: "draw", eventId, type: "knockout" }), eventId };
  }

  test("a typed-in result advances the winner", () => {
    let { doc, eventId } = drawn();
    const semi = eventMatches(doc, eventId)[0]!;
    doc = run(doc, { t: "result", matchId: semi.id, scores: [[21, 15], [18, 21], [21, 19]] });
    const after = eventMatches(doc, eventId);
    expect(after[0]!.status).toBe("done");
    expect(after[0]!.winner).toBe(0);
    expect(after[0]!.scores).toEqual([[21, 15], [18, 21], [21, 19]]);
    expect(names(doc, eventId, 2)).toEqual(["P1 v -"]);
  });

  test("invalid results are refused", () => {
    const { doc, eventId } = drawn();
    const id = eventMatches(doc, eventId)[0]!.id;
    expect(error(doc, { t: "result", matchId: id, scores: [[21, 15]] })).toBeDefined();
    expect(error(doc, { t: "result", matchId: id, scores: [[21, 20], [21, 10]] })).toBeDefined();
    expect(error(doc, { t: "result", matchId: id, scores: [[21, 15], [21, 10], [21, 5]] })).toBeDefined();
    const final = eventMatches(doc, eventId)[2]!;
    expect(error(doc, { t: "result", matchId: final.id, scores: [[21, 15], [21, 10]] })).toContain("not known");
  });

  test("live scoring: start, score, finish", () => {
    let { doc, eventId } = drawn();
    const semi = eventMatches(doc, eventId)[1]!;
    expect(error(doc, { t: "start", matchId: semi.id })).toContain("court");
    doc = run(doc, { t: "schedule", matchId: semi.id, court: 1, time: "10:30" }, { t: "start", matchId: semi.id });
    const other = eventMatches(doc, eventId)[0]!;
    doc = run(doc, { t: "schedule", matchId: other.id, court: 1, time: "" });
    expect(error(doc, { t: "start", matchId: other.id })).toContain("Court 1");

    for (let game = 0; game < 2; game++) {
      for (let i = 0; i < 21; i++) doc = run(doc, { t: "score", matchId: semi.id, command: { t: "point", side: 1 } });
      if (game === 0) {
        expect(error(doc, { t: "finish", matchId: semi.id })).toContain("not over");
        doc = run(doc, { t: "score", matchId: semi.id, command: { t: "nextGame" } });
      }
    }
    expect(courtMatch(doc, 1)?.id).toBe(semi.id);
    doc = run(doc, { t: "finish", matchId: semi.id });
    const done = doc.matches.find((m) => m.id === semi.id)!;
    expect(done.winner).toBe(1);
    expect(done.scores).toEqual([[0, 21], [0, 21]]);
    expect(names(doc, eventId, 2)).toEqual(["- v P3"]);
    // The final score stays on the court display until the next match starts.
    expect(courtMatch(doc, 1)?.id).toBe(semi.id);
    doc = run(doc, { t: "start", matchId: other.id });
    expect(courtMatch(doc, 1)?.id).toBe(other.id);
  });

  test("scoring a single match reports only that match as changed", () => {
    let { doc, eventId } = drawn();
    const semi = eventMatches(doc, eventId)[0]!;
    doc = run(doc, { t: "schedule", matchId: semi.id, court: 2, time: "" }, { t: "start", matchId: semi.id });
    const outcome = applyTournamentCommand(doc, { t: "score", matchId: semi.id, command: { t: "point", side: 0 } }, env);
    expect(outcome.matchId).toBe(semi.id);
    const ignored = applyTournamentCommand(doc, { t: "score", matchId: semi.id, command: { t: "undo" } }, env);
    expect(ignored.doc).toBe(doc);
  });

  test("walkover and reopen", () => {
    let { doc, eventId } = drawn();
    const [semiA, semiB] = eventMatches(doc, eventId);
    doc = run(doc, { t: "walkover", matchId: semiA!.id, winner: 1 });
    expect(names(doc, eventId, 2)).toEqual(["P4 v -"]);
    doc = run(doc, { t: "reopen", matchId: semiA!.id });
    expect(names(doc, eventId, 2)).toEqual(["- v -"]);
    expect(doc.matches.find((m) => m.id === semiA!.id)!.status).toBe("scheduled");

    doc = run(
      doc,
      { t: "walkover", matchId: semiA!.id, winner: 0 },
      { t: "result", matchId: semiB!.id, scores: [[21, 10], [21, 10]] },
    );
    const final = eventMatches(doc, eventId)[2]!;
    doc = run(doc, { t: "result", matchId: final.id, scores: [[21, 10], [21, 10]] });
    expect(error(doc, { t: "reopen", matchId: semiA!.id })).toContain("already started");
  });
});

describe("round robin", () => {
  test("everyone plays everyone once", () => {
    for (const count of [3, 4, 5]) {
      let doc = singles(count);
      const eventId = doc.events[0]!.id;
      doc = run(doc, { t: "draw", eventId, type: "roundrobin" });
      const pairs = eventMatches(doc, eventId).map((m) => [...m.sides].sort().join("|"));
      expect(pairs.length).toBe((count * (count - 1)) / 2);
      expect(new Set(pairs).size).toBe(pairs.length);
    }
  });

  test("standings rank by wins then game difference", () => {
    let doc = singles(3);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "roundrobin" });
    const entry = (name: string) => doc.events[0]!.entries.find((e) => entryName(doc, e.id) === name)!.id;
    const result = (a: string, b: string, scores: [number, number][]) => {
      const m = doc.matches.find((x) => x.sides.includes(entry(a)) && x.sides.includes(entry(b)))!;
      const flipped = m.sides[0] === entry(b);
      doc = run(doc, {
        t: "result",
        matchId: m.id,
        scores: flipped ? scores.map(([x, y]): [number, number] => [y, x]) : scores,
      });
    };
    result("P1", "P2", [[21, 10], [21, 10]]);
    result("P2", "P3", [[21, 10], [21, 10]]);
    result("P3", "P1", [[21, 19], [19, 21], [21, 19]]);
    const table = standings(doc, eventId);
    // All won one match; P1 has the best game difference (+1), then P2 (0), then P3 (-1).
    expect(table.map((s) => entryName(doc, s.entryId))).toEqual(["P1", "P2", "P3"]);
    expect(table[0]).toMatchObject({ played: 2, won: 1, lost: 1, gamesFor: 3, gamesAgainst: 2 });
  });
});

describe("players, events and entries", () => {
  test("doubles entries need two different, unentered players", () => {
    let doc = singles(4);
    doc = run(doc, { t: "addEvent", name: "Mixed", type: "XD", format: "3x21" });
    const eventId = doc.events[1]!.id;
    const [a, b, c] = doc.players.map((p) => p.id);
    expect(error(doc, { t: "addEntry", eventId, players: [a!], seed: null })).toBeDefined();
    expect(error(doc, { t: "addEntry", eventId, players: [a!, a!], seed: null })).toBeDefined();
    doc = run(doc, { t: "addEntry", eventId, players: [a!, b!], seed: 1 });
    expect(error(doc, { t: "addEntry", eventId, players: [b!, c!], seed: null })).toContain("already entered");
    expect(entryName(doc, doc.events[1]!.entries[0]!.id)).toBe("P1 / P2");
  });

  test("a player in an entry cannot be removed", () => {
    const doc = singles(2);
    expect(error(doc, { t: "removePlayer", id: doc.players[0]!.id })).toContain("entered");
  });

  test("the scoring view of a match carries names, event and round", () => {
    let doc = singles(2);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const config = toScoringMatch(doc, doc.matches[0]!).config;
    expect(config.title).toBe("Test Open");
    expect(config.round).toBe("Final");
    expect(config.event).toBe("MS");
    expect(config.teams.map((t) => t[0]!.country)).toEqual(["za", "za"]);
  });

  test("reducing the number of courts unassigns matches on removed courts", () => {
    let doc = singles(2);
    doc = run(doc, { t: "draw", eventId: doc.events[0]!.id, type: "knockout" });
    const id = doc.matches[0]!.id;
    doc = run(doc, { t: "schedule", matchId: id, court: 2, time: "" }, { t: "tournament", name: "Test Open", courts: 1 });
    expect(doc.matches[0]!.court).toBeNull();
    expect(error(doc, { t: "schedule", matchId: id, court: 2, time: "" })).toContain("court");
  });
});
