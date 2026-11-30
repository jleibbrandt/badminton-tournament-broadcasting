import { describe, expect, test } from "bun:test";
import type { EventType } from "./scoring";
import {
  applyTournamentCommand,
  bracketAround,
  bracketOrder,
  bracketPartName,
  bracketParts,
  bracketStartRounds,
  courtGraphics,
  courtQueue,
  nextForCourt,
  resolvePanel,
  courtMatch,
  entryName,
  eventMatches,
  eventTitle,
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
    // Called to court, the match is in warm-up: no point counts until play starts.
    expect(doc.matches.find((m) => m.id === semi.id)!.warmup).toBe(true);
    expect(error(doc, { t: "score", matchId: semi.id, command: { t: "point", side: 1 } })).toContain("not started");
    doc = run(doc, { t: "score", matchId: semi.id, command: { t: "serve", side: 1, players: [0, 0] } });
    doc = run(doc, { t: "play", matchId: semi.id });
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
    doc = run(
      doc,
      { t: "schedule", matchId: semi.id, court: 2, time: "" },
      { t: "start", matchId: semi.id },
      { t: "play", matchId: semi.id },
    );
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

describe("broadcast graphics", () => {
  function drawn() {
    const doc = singles(16, 4);
    const eventId = doc.events[0]!.id;
    return { doc: run(doc, { t: "draw", eventId, type: "knockout" }), eventId };
  }

  test("a court shows the score bug and no panel until told otherwise", () => {
    const { doc } = drawn();
    expect(courtGraphics(doc, 1)).toEqual({ bug: "score", panel: null });
    // A tournament saved when the bug was a plain on/off still reads correctly.
    const old = { ...doc, graphics: { 1: { bug: false, panel: null }, 2: { bug: true, panel: null } } } as unknown as Tournament;
    expect([courtGraphics(old, 1).bug, courtGraphics(old, 2).bug]).toEqual(["off", "score"]);
  });

  test("a match intro, then its result, can be put on air and taken off", () => {
    let { doc, eventId } = drawn();
    const m = eventMatches(doc, eventId)[0]!;
    doc = run(doc, { t: "updatePlayer", id: doc.players[0]!.id, name: "P1", country: "za", photo: "abc-123" });
    doc = run(doc, { t: "graphics", court: 1, panel: { kind: "versus", matchId: m.id } });
    const versus = resolvePanel(doc, courtGraphics(doc, 1).panel);
    expect(versus?.kind).toBe("versus");
    expect(versus?.kind === "versus" && versus.match.config.teams[0]![0]).toEqual({ name: "P1", country: "za", photo: "abc-123" });

    expect(error(doc, { t: "graphics", court: 1, panel: { kind: "result", matchId: m.id } })).toContain("no result");
    doc = run(doc, { t: "result", matchId: m.id, scores: [[21, 15], [21, 18]] });
    doc = run(doc, { t: "graphics", court: 1, panel: { kind: "result", matchId: m.id } });
    expect(resolvePanel(doc, courtGraphics(doc, 1).panel)).toMatchObject({ kind: "result", winner: 0, walkover: false });

    doc = run(doc, { t: "graphics", court: 1, bug: "names" });
    expect(courtGraphics(doc, 1).bug).toBe("names");
    doc = run(doc, { t: "graphics", court: 1, bug: "off" });
    expect(error(doc, { t: "graphics", court: 1, bug: "loud" as never })).toContain("score bug");
    expect(courtGraphics(doc, 1).panel).not.toBeNull();
    doc = run(doc, { t: "graphics", court: 1, panel: null });
    expect(courtGraphics(doc, 1)).toEqual({ bug: "off", panel: null });
    // Other courts are unaffected.
    expect(courtGraphics(doc, 2)).toEqual({ bug: "score", panel: null });
  });

  test("a bracket starts from a round small enough to read", () => {
    let { doc, eventId } = drawn();
    expect(bracketStartRounds(doc, eventId).map((r) => r.name)).toEqual([
      "Round of 16",
      "Quarter-final",
      "Semi-final",
      "Final",
    ]);
    const first = eventMatches(doc, eventId)[0]!;
    doc = run(doc, { t: "result", matchId: first.id, scores: [[21, 15], [21, 18]] });
    doc = run(doc, { t: "graphics", court: 2, panel: { kind: "bracket", eventId, fromRound: 2 } });
    const view = resolvePanel(doc, courtGraphics(doc, 2).panel);
    if (view?.kind !== "bracket") throw new Error("expected a bracket");
    expect(view.rounds.map((r) => [r.name, r.matches.length])).toEqual([
      ["Quarter-final", 4],
      ["Semi-final", 2],
      ["Final", 1],
    ]);
    // The winner of the first match is through to the first quarter-final.
    expect(view.rounds[0]!.matches[0]!.sides[0]).toMatchObject({ name: "P1", seed: 1, flags: ["za"], won: false });

    const whole = resolvePanel(doc, { kind: "bracket", eventId, fromRound: 1 });
    expect(whole?.kind === "bracket" && whole.rounds[0]!.matches[0]!.sides[0]).toMatchObject({ won: true, scores: [21, 21] });
  });

  test("graphics that cannot be shown are refused, and stale ones resolve to nothing", () => {
    let { doc, eventId } = drawn();
    const final = eventMatches(doc, eventId).at(-1)!;
    expect(error(doc, { t: "graphics", court: 9, bug: "off" })).toContain("court");
    expect(error(doc, { t: "graphics", court: 1, panel: { kind: "versus", matchId: final.id } })).toContain("both sides");
    doc = run(doc, { t: "graphics", court: 1, panel: { kind: "bracket", eventId, fromRound: 2 } });
    doc = run(doc, { t: "removeEvent", id: eventId });
    expect(resolvePanel(doc, courtGraphics(doc, 1).panel)).toBeNull();
  });
});

test("imported event codes are spelled out for viewers without repeating themselves", () => {
  let doc = singles(2);
  const eventId = doc.events[0]!.id;
  doc = run(doc, { t: "draw", eventId, type: "knockout" });
  const caption = (name: string, label?: string) => {
    const named = { ...doc, events: [{ ...doc.events[0]!, name }], matches: [{ ...doc.matches[0]!, label }] };
    return [eventTitle(named.events[0]!), toScoringMatch(named, named.matches[0]!).config.round];
  };
  expect(caption("Men's Singles")).toEqual(["Men's Singles", "Final"]);
  expect(caption("MS")).toEqual(["Men's Singles", "Final"]);
  expect(caption("MS - Qualification", "Qualifying Round of 32")).toEqual([
    "Men's Singles Qualification",
    "Qualifying Round of 32",
  ]);
  expect(caption("U19 Boys")).toEqual(["U19 Boys", "U19 Boys Final"]);
});

describe("large brackets are shown in parts", () => {
  test("how many parts a starting round needs", () => {
    expect([1, 4, 8, 16, 32, 64].map(bracketParts)).toEqual([1, 1, 1, 2, 2, 4]);
    expect([bracketPartName(0, 1), bracketPartName(0, 2), bracketPartName(1, 2), bracketPartName(2, 4)]).toEqual([
      "",
      "Top half",
      "Bottom half",
      "Part 3 of 4",
    ]);
  });

  test("a round of 32 splits into halves that each run to a semi-final", () => {
    let doc = singles(32, 8);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    expect(bracketStartRounds(doc, eventId).map((r) => [r.name, r.parts])).toEqual([
      ["Round of 32", 2],
      ["Round of 16", 1],
      ["Quarter-final", 1],
      ["Semi-final", 1],
      ["Final", 1],
    ]);
    const shape = (part: number) => {
      const view = resolvePanel(doc, { kind: "bracket", eventId, fromRound: 1, part });
      if (view?.kind !== "bracket") throw new Error("expected a bracket");
      return { title: view.title, compact: view.compact, rounds: view.rounds.map((r) => [r.name, r.matches.length]), view };
    };
    const top = shape(0);
    const bottom = shape(1);
    expect(top.rounds).toEqual([
      ["Round of 32", 8],
      ["Round of 16", 4],
      ["Quarter-final", 2],
      ["Semi-final", 1],
    ]);
    expect(bottom.rounds).toEqual(top.rounds);
    expect(top.title).toContain("Top half");
    expect(bottom.title).toContain("Bottom half");
    expect(top.compact).toBe(false);
    // Seeds 1 and 2 are in opposite halves, and no first-round match is in both.
    const names = (s: ReturnType<typeof shape>) => s.view.rounds[0]!.matches.flatMap((m) => m.sides.map((x) => x.name));
    expect(names(top)).toContain("P1");
    expect(names(bottom)).toContain("P2");
    expect(names(top).filter((n) => names(bottom).includes(n))).toEqual([]);
    expect(names(top).length + names(bottom).length).toBe(32);
    // A part number that no longer exists falls back to the last part.
    expect(shape(7).title).toContain("Bottom half");
  });

  test("a round of 64 is two halves of sixteen in smaller type", () => {
    let doc = singles(64, 8);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const view = resolvePanel(doc, { kind: "bracket", eventId, fromRound: 1, part: 1 });
    if (view?.kind !== "bracket") throw new Error("expected a bracket");
    expect(view.compact).toBe(true);
    expect(view.rounds.map((r) => [r.name, r.matches.length])).toEqual([
      ["Round of 64", 16],
      ["Round of 32", 8],
      ["Round of 16", 4],
      ["Quarter-final", 2],
      ["Semi-final", 1],
    ]);
  });

  test("the bracket around a match is the part of the draw it sits in", () => {
    let doc = singles(32);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const matches = eventMatches(doc, eventId);
    expect(bracketAround(doc, matches[2]!)).toEqual({ kind: "bracket", eventId, fromRound: 1, part: 0 });
    expect(bracketAround(doc, matches[13]!)).toEqual({ kind: "bracket", eventId, fromRound: 1, part: 1 });
    expect(bracketAround(doc, matches.at(-1)!)).toEqual({ kind: "bracket", eventId, fromRound: 5, part: 0 });
  });

  test("a whole bracket still runs to the final", () => {
    let doc = singles(16);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    const view = resolvePanel(doc, { kind: "bracket", eventId, fromRound: 1 });
    expect(view?.kind === "bracket" && view.rounds.map((r) => r.matches.length)).toEqual([8, 4, 2, 1]);
  });
});

describe("court queues", () => {
  function drawn() {
    let doc = singles(8, 2);
    const eventId = doc.events[0]!.id;
    doc = run(doc, { t: "draw", eventId, type: "knockout" });
    return { doc, eventId, quarters: eventMatches(doc, eventId).filter((m) => m.round === 1) };
  }
  const queueOf = (doc: Tournament, court: number) => courtQueue(doc, court).map((m) => `${m.round}-${m.index}`);

  test("matches sent to a court queue up in the order they were sent", () => {
    let { doc, quarters } = drawn();
    doc = run(doc, { t: "assign", matchIds: [quarters[2]!.id, quarters[0]!.id], court: 1 });
    doc = run(doc, { t: "schedule", matchId: quarters[3]!.id, court: 1, time: "" });
    expect(queueOf(doc, 1)).toEqual(["1-2", "1-0", "1-3"]);
    expect(queueOf(doc, 2)).toEqual([]);
    expect(nextForCourt(doc, 1)).toMatchObject({ suggested: false, match: { id: quarters[2]!.id } });

    doc = run(doc, { t: "queueMove", matchId: quarters[3]!.id, by: -1 });
    expect(queueOf(doc, 1)).toEqual(["1-2", "1-3", "1-0"]);
    doc = run(doc, { t: "queueMove", matchId: quarters[2]!.id, by: 1 });
    expect(queueOf(doc, 1)).toEqual(["1-3", "1-2", "1-0"]);
    // Moving past either end does nothing.
    expect(applyTournamentCommand(doc, { t: "queueMove", matchId: quarters[3]!.id, by: -1 }, env).doc).toBe(doc);

    doc = run(doc, { t: "assign", matchIds: [quarters[2]!.id], court: null });
    expect(queueOf(doc, 1)).toEqual(["1-3", "1-0"]);
    expect(error(doc, { t: "assign", matchIds: [quarters[0]!.id], court: 9 })).toContain("court");
  });

  test("a court with an empty queue is offered the next match in order of play", () => {
    let { doc, quarters } = drawn();
    expect(nextForCourt(doc, 2)).toMatchObject({ suggested: true, match: { id: quarters[0]!.id } });
    doc = run(doc, { t: "assign", matchIds: [quarters[0]!.id], court: 1 });
    expect(nextForCourt(doc, 2)).toMatchObject({ suggested: true, match: { id: quarters[1]!.id } });
    // A queued match whose players are not known yet is passed over.
    const final = eventMatches(doc, doc.events[0]!.id).at(-1)!;
    doc = run(doc, { t: "assign", matchIds: [final.id], court: 2 });
    expect(nextForCourt(doc, 2)).toMatchObject({ suggested: true });
  });

  test("a started match leaves the queue, and the next one moves up", () => {
    let { doc, quarters } = drawn();
    doc = run(doc, { t: "assign", matchIds: [quarters[0]!.id, quarters[1]!.id], court: 1 });
    doc = run(doc, { t: "start", matchId: quarters[0]!.id });
    expect(queueOf(doc, 1)).toEqual(["1-1"]);
    expect(nextForCourt(doc, 1)!.match.id).toBe(quarters[1]!.id);
    doc = run(doc, { t: "graphics", court: 1, panel: { kind: "next", matchId: quarters[1]!.id } });
    expect(resolvePanel(doc, courtGraphics(doc, 1).panel)).toMatchObject({ kind: "next", court: 1 });
  });

  test("a confirmed result can be taken back to carry on scoring", () => {
    let { doc, quarters, eventId } = drawn();
    const id = quarters[0]!.id;
    doc = run(doc, { t: "assign", matchIds: [id], court: 1 }, { t: "start", matchId: id }, { t: "play", matchId: id });
    for (let game = 0; game < 2; game++) {
      for (let i = 0; i < 21; i++) doc = run(doc, { t: "score", matchId: id, command: { t: "point", side: 0 } });
      if (game === 0) doc = run(doc, { t: "score", matchId: id, command: { t: "nextGame" } });
    }
    doc = run(doc, { t: "finish", matchId: id });
    const semi = eventMatches(doc, eventId).find((m) => m.round === 2 && m.index === 0)!;
    expect(semi.sides[0]).not.toBeNull();

    doc = run(doc, { t: "unfinish", matchId: id });
    const back = doc.matches.find((m) => m.id === id)!;
    expect([back.status, back.warmup, back.winner, back.actions.length]).toEqual(["live", false, null, 43]);
    expect(eventMatches(doc, eventId).find((m) => m.round === 2 && m.index === 0)!.sides[0]).toBeNull();
    // The last point can now be undone and replayed.
    doc = run(doc, { t: "score", matchId: id, command: { t: "undo" } });
    expect(error(doc, { t: "finish", matchId: id })).toContain("not over");
  });

  test("resuming a reopened match skips the warm-up", () => {
    let { doc, quarters } = drawn();
    const id = quarters[0]!.id;
    doc = run(doc, { t: "result", matchId: id, scores: [[21, 10], [21, 10]] }, { t: "reopen", matchId: id });
    doc = run(doc, { t: "schedule", matchId: id, court: 1, time: "" }, { t: "start", matchId: id });
    expect(doc.matches.find((m) => m.id === id)!.warmup).toBe(false);
  });
});
