import { describe, expect, test } from "bun:test";
import {
  bwfBookmarklet,
  convertBwfDraw,
  flagCode,
  parseBwfLink,
  parseBwfPayload,
  type BwfDrawData,
  type BwfDrawInfo,
} from "./bwf";
import fixture from "./fixtures/bwf-5276.json";
import { applyTournamentCommand, entryName, eventMatches, newTournament, roundName } from "./tournament";

// A trimmed copy of the men's singles draw of tournament 5276 as published.
const draws = fixture.draws as BwfDrawInfo[];
const ms = fixture.ms as BwfDrawData;
const info = draws.find((d) => d.text === "MS")!;

describe("BWF links", () => {
  test("tournament links are recognised whatever page they point at", () => {
    const base = "https://bwfbadminton.com/tournament/5276/yonex-sunrise-guwahati-masters-2026";
    for (const tail of ["/draws/", "/draws/full-draw/ms", "/results/2026-12-01", ""]) {
      expect(parseBwfLink(base + tail)).toEqual({ tournamentId: "5276", base });
    }
    expect(parseBwfLink("  https://www.bwfbadminton.com/tournament/12/some-open/draws ")?.tournamentId).toBe("12");
  });

  test("other links are rejected", () => {
    expect(parseBwfLink("https://example.com/tournament/5276/x/draws/")).toBeNull();
    expect(parseBwfLink("https://bwfbadminton.com/news/")).toBeNull();
    expect(parseBwfLink("not a link")).toBeNull();
  });
});

describe("converting a draw", () => {
  const converted = convertBwfDraw("5276", info, ms, "3x21");
  if (!("command" in converted)) throw new Error(converted.skipped);
  const command = converted.command;

  test("the bracket shape and round names carry over", () => {
    expect(command.type).toBe("MS");
    expect(command.source).toBe("bwf:5276:2");
    expect(command.rounds).toEqual([
      { label: "Round of 64", matches: 32 },
      { label: "Round of 32", matches: 16 },
      { label: "Round of 16", matches: 8 },
      { label: "Quarter-final", matches: 4 },
      { label: "Semi-final", matches: 2 },
      { label: "Final", matches: 1 },
    ]);
    expect(command.slots.length).toBe(64);
  });

  test("seeds, byes, countries and qualifier places are read", () => {
    expect(command.slots[0]).toMatchObject({ seed: 1, players: [{ country: "in" }] });
    expect(command.slots[1]).toBeNull();
    expect(command.slots[2]).toEqual({
      players: [{ name: "Qualification - Q2", country: "" }],
      seed: null,
      placeholder: "Qualification - Q2",
    });
    expect(command.slots[63]).toMatchObject({ seed: 2 });
    expect(command.slots.filter((s) => s === null).length).toBe(16);
    expect(command.slots.filter((s) => s?.seed).map((s) => s!.seed).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  });

  test("importing creates the event with byes already through", () => {
    let doc = applyTournamentCommand(newTournament("Guwahati Masters"), command).doc;
    const event = doc.events[0]!;
    expect(event.draw).toBe("knockout");
    expect(event.entries.length).toBe(48);
    const matches = eventMatches(doc, event.id);
    expect(matches.length).toBe(63);
    expect(matches.filter((m) => m.bye).length).toBe(16);
    expect(roundName(doc, matches[0]!)).toBe("Round of 64");
    expect(roundName(doc, matches.at(-1)!)).toBe("Final");
    // The top seed had a bye, so is already placed in the second round.
    const top = event.entries.find((e) => e.seed === 1)!;
    expect(matches.find((m) => m.round === 2 && m.index === 0)!.sides[0]).toBe(top.id);
    expect(entryName(doc, top.id)).not.toBe("");

    // Importing again replaces the event rather than duplicating it or its players.
    const players = doc.players.length;
    doc = applyTournamentCommand(doc, command).doc;
    expect(doc.events.length).toBe(1);
    expect(doc.players.length).toBe(players);

    // ...unless play has started.
    const playable = eventMatches(doc, doc.events[0]!.id).find((m) => !m.bye && m.sides[0] && m.sides[1])!;
    doc = applyTournamentCommand(doc, { t: "walkover", matchId: playable.id, winner: 0 }).doc;
    expect(applyTournamentCommand(doc, command).error).toContain("left alone");
  });

  test("qualifying rounds are labelled as such", () => {
    const quali = convertBwfDraw("5276", draws.find((d) => d.text === "MS - Qualification")!, ms, "3x21");
    expect("command" in quali && quali.command.rounds[0]!.label).toBe("Qualifying Round of 64");
  });

  test("unusable draws are skipped with a reason", () => {
    expect(convertBwfDraw("1", { ...info, text: "Team Event" }, ms, "3x21")).toHaveProperty("skipped");
    expect(convertBwfDraw("1", info, {}, "3x21")).toHaveProperty("skipped");
    const { "5-0": _final, ...noFinalHalf } = ms;
    const broken = { ...noFinalHalf, "4-2": ms["4-0"]! };
    expect(convertBwfDraw("1", info, broken, "3x21")).toHaveProperty("skipped");
  });
});

test("country codes map to flags", () => {
  expect(flagCode("IND")).toBe("in");
  expect(flagCode("TPE")).toBe("tw");
  expect(flagCode("INA")).toBe("id");
  expect(flagCode("ENG")).toBe("gb-eng");
  expect(flagCode("RSA")).toBe("za");
  expect(flagCode(null)).toBe("");
  expect(flagCode("XXX")).toBe("");
});

describe("the bookmark button", () => {
  test("is a javascript: address containing valid code aimed at the app", () => {
    const address = bwfBookmarklet("http://localhost:3001");
    expect(address.startsWith("javascript:")).toBe(true);
    const code = decodeURIComponent(address.slice("javascript:".length));
    expect(code).toContain('"http://localhost:3001"+\'/#/bwf-import/\'');
    expect(code).not.toContain("\n");
    // Compiles without running: a syntax error here would make the button do nothing.
    expect(() => new Function(code)).not.toThrow();
  });

  // Runs the button's code against a stand-in for the BWF page.
  test("reads every draw through the page and hands a trimmed payload to the app", async () => {
    const requested: string[] = [];
    const page = {
      document: {
        title: "",
        querySelectorAll: () => [
          {},
          {
            __vue__: {
              drawChange() {},
              drawOptions: [...draws, { value: "99", text: "Group A", qualification: 0, type: 1, slug: "group-a", doubles: false }],
              extranetLvUrl: "https://data.example",
              tournamentId: 5276,
              tournamentInfo: { name: "Guwahati Masters" },
            },
          },
        ],
      },
      axios: {
        get: async (url: string, options: { params: { drawId: string } }) => {
          requested.push(`${url}?drawId=${options.params.drawId}`);
          const results = Object.fromEntries(
            Object.entries(ms).map(([k, v]) => [k, { match: { ...v.match, code: "x", courtName: "", score: [] } }]),
          );
          return { data: { results } };
        },
      },
      location: { href: "" },
      alert: (message: string) => {
        throw new Error(message);
      },
    };
    const code = decodeURIComponent(bwfBookmarklet("http://localhost:3001").slice("javascript:".length));
    await new Function("document", "axios", "location", "alert", `return ${code}`)(
      page.document,
      page.axios,
      page.location,
      page.alert,
    );

    expect(requested.length).toBe(10);
    expect(requested[1]).toBe("https://data.example/api/vue-tournament-draw-data?drawId=2");
    const prefix = "http://localhost:3001/#/bwf-import/";
    expect(page.location.href.startsWith(prefix)).toBe(true);
    const payload = parseBwfPayload(page.location.href.slice(prefix.length))!;
    expect(payload.name).toBe("Guwahati Masters");
    expect(payload.draws.length).toBe(11);
    expect(payload.draws.at(-1)).toMatchObject({ info: { text: "Group A" }, data: null });
    // Later rounds are reduced to their names; the first round keeps its teams.
    const sent = payload.draws[1]!.data!;
    expect(sent["5-0"]).toEqual({ match: { roundName: "Final" } });
    expect(Object.keys(sent["0-0"]!.match)).toEqual(["roundName", "team1", "team2", "team1seed", "team2seed"]);

    // And the trimmed data converts to the same import as the full data.
    const fromButton = convertBwfDraw("5276", payload.draws[1]!.info, sent, "3x21");
    expect(fromButton).toEqual(convertBwfDraw("5276", info, ms, "3x21"));
    expect(convertBwfDraw("5276", payload.draws.at(-1)!.info, {}, "3x21")).toHaveProperty("skipped");
    // Small enough to travel in an address.
    expect(page.location.href.length).toBeLessThan(400_000);
  });

  test("a damaged payload is rejected", () => {
    expect(parseBwfPayload("%7Bnot json")).toBeNull();
    expect(parseBwfPayload(encodeURIComponent(JSON.stringify({ id: 1 })))).toBeNull();
  });
});

describe("qualifiers", () => {
  // A small qualifying draw of four (two qualifiers) feeding a main draw of four.
  const entrant = (name: string) => ({ players: [{ name, country: "za" }], seed: null });
  const place = (n: number) => ({
    players: [{ name: `Qualification - Q${n}`, country: "" }],
    seed: null,
    placeholder: `Qualification - Q${n}`,
  });
  const quali = {
    t: "importDraw" as const,
    source: "bwf:1:1",
    name: "MS - Qualification",
    type: "MS" as const,
    format: "3x21",
    rounds: [{ label: "Qualifying Round of 4", matches: 2 }],
    slots: [entrant("A"), entrant("B"), entrant("C"), entrant("D")],
  };
  const main = {
    t: "importDraw" as const,
    source: "bwf:1:2",
    name: "MS",
    type: "MS" as const,
    format: "3x21",
    rounds: [
      { label: "Semi-final", matches: 2 },
      { label: "Final", matches: 1 },
    ],
    slots: [entrant("Seed"), place(2), place(1), entrant("Other")],
  };
  const apply = (doc: ReturnType<typeof newTournament>, command: Parameters<typeof applyTournamentCommand>[1]) => {
    const outcome = applyTournamentCommand(doc, command);
    if (outcome.error) throw new Error(outcome.error);
    return outcome.doc;
  };
  const semis = (doc: ReturnType<typeof newTournament>) => {
    const event = doc.events.find((e) => e.name === "MS")!;
    return eventMatches(doc, event.id)
      .filter((m) => m.round === 1)
      .map((m) => `${entryName(doc, m.sides[0])} v ${entryName(doc, m.sides[1])}`);
  };
  const qualiMatches = (doc: ReturnType<typeof newTournament>) =>
    eventMatches(doc, doc.events.find((e) => e.name === "MS - Qualification")!.id);

  test("winners of the last qualifying round take their places in the main draw", () => {
    let doc = apply(apply(newTournament("T"), quali), main);
    expect(semis(doc)).toEqual(["Seed v Qualification - Q2", "Qualification - Q1 v Other"]);
    const [first, second] = qualiMatches(doc);
    doc = apply(doc, { t: "result", matchId: first!.id, scores: [[21, 10], [21, 10]] });
    expect(semis(doc)).toEqual(["Seed v Qualification - Q2", "A v Other"]);
    doc = apply(doc, { t: "walkover", matchId: second!.id, winner: 1 });
    expect(semis(doc)).toEqual(["Seed v D", "A v Other"]);
    // The stand-in players are gone once their places are filled.
    expect(doc.players.some((p) => p.name.startsWith("Qualification"))).toBe(false);
  });

  test("reopening a qualifying match hands the place back, unless the qualifier has played", () => {
    let doc = apply(apply(newTournament("T"), quali), main);
    const [first] = qualiMatches(doc);
    doc = apply(doc, { t: "result", matchId: first!.id, scores: [[21, 10], [21, 10]] });
    doc = apply(doc, { t: "reopen", matchId: first!.id });
    expect(semis(doc)).toEqual(["Seed v Qualification - Q2", "Qualification - Q1 v Other"]);

    doc = apply(doc, { t: "result", matchId: first!.id, scores: [[10, 21], [10, 21]] });
    expect(semis(doc)).toEqual(["Seed v Qualification - Q2", "B v Other"]);
    const mainEvent = doc.events.find((e) => e.name === "MS")!;
    const semi = eventMatches(doc, mainEvent.id)[1]!;
    doc = apply(doc, { t: "result", matchId: semi.id, scores: [[21, 10], [21, 10]] });
    expect(applyTournamentCommand(doc, { t: "reopen", matchId: first!.id }).error).toContain("already played");
  });

  test("a main draw imported after qualifying was played is filled straight away", () => {
    let doc = apply(newTournament("T"), quali);
    for (const m of qualiMatches(doc)) doc = apply(doc, { t: "result", matchId: m.id, scores: [[21, 10], [21, 10]] });
    doc = apply(doc, main);
    expect(semis(doc)).toEqual(["Seed v C", "A v Other"]);
  });
});
