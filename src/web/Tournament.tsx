// Everything for one tournament: matches, events and draws, players, and
// the broadcast settings, plus the live scoring screen for a match.
import { useContext, useEffect, useState } from "react";
import type { AppMessage, DocMessage } from "../shared/protocol";
import { deriveView, EVENT_NAMES, FORMATS, isDoubles, type Command, type EventType, type Side } from "../shared/scoring";
import {
  courtMatch,
  entryName,
  eventMatches,
  isQualifying,
  roundName,
  standings,
  toScoringMatch,
  type DrawType,
  type TCommand,
  type TEvent,
  type TMatch,
  type Tournament,
} from "../shared/tournament";
import { BwfSetup } from "./BwfImport";
import { CopyField, CountrySelect, Flag, go, InfoContext, matchCountry, useCountries } from "./common";
import { Scoring } from "./Scoring";
import { useSocket } from "./socket";

type Run = (command: TCommand) => void;
interface TabProps {
  doc: Tournament;
  run: Run;
}

const TABS = [
  ["matches", "Matches"],
  ["events", "Events & draws"],
  ["players", "Players"],
  ["broadcast", "Broadcast"],
  ["settings", "Settings"],
] as const;

function sideName(doc: Tournament, match: TMatch, side: Side): string {
  return entryName(doc, match.sides[side]) || "To be decided";
}

function scoreText(match: TMatch): string {
  if (match.walkover) return "Walkover";
  return match.scores.map((s) => `${s[0]}–${s[1]}`).join("  ");
}

// ---------------------------------------------------------------- matches

/** Sorts matches into the order they would be played: live matches first,
 *  then by scheduled time, then qualifying before main draws, earlier rounds
 *  before later ones, and finished matches last. */
function orderOfPlay(doc: Tournament): (a: TMatch, b: TMatch) => number {
  const eventOrder = new Map(doc.events.map((e, i) => [e.id, i]));
  const qualifying = new Map(doc.events.map((e) => [e.id, isQualifying(e) ? 0 : 1]));
  // Events differ in size, so compare rounds by how many matches they hold:
  // a round of 64 is played before another event's round of 32.
  const roundSize = new Map<string, number>();
  for (const m of doc.matches) {
    const key = `${m.eventId}:${m.round}`;
    roundSize.set(key, (roundSize.get(key) ?? 0) + 1);
  }
  const size = (m: TMatch) => roundSize.get(`${m.eventId}:${m.round}`) ?? 0;
  const status = (m: TMatch) => (m.status === "live" ? 0 : m.status === "done" ? 2 : 1);
  return (a, b) =>
    status(a) - status(b) ||
    (a.time || "~").localeCompare(b.time || "~") ||
    qualifying.get(a.eventId)! - qualifying.get(b.eventId)! ||
    size(b) - size(a) ||
    eventOrder.get(a.eventId)! - eventOrder.get(b.eventId)! ||
    a.round - b.round ||
    a.index - b.index;
}

function ResultEditor({ doc, match, run, onClose }: TabProps & { match: TMatch; onClose: () => void }) {
  const event = doc.events.find((e) => e.id === match.eventId)!;
  const [games, setGames] = useState<[string, string][]>(
    Array.from({ length: event.format.bestOf }, (): [string, string] => ["", ""]),
  );
  const set = (game: number, side: Side, value: string) =>
    setGames(games.map((g, i): [string, string] => (i === game ? (side === 0 ? [value, g[1]] : [g[0], value]) : g)));
  const save = () => {
    // A game counts once either side has a score; a side left blank scored nothing.
    const scores = games
      .filter((g) => g[0] !== "" || g[1] !== "")
      .map((g): [number, number] => [Number(g[0]) || 0, Number(g[1]) || 0]);
    run({ t: "result", matchId: match.id, scores });
    onClose();
  };
  const walkover = (winner: Side) => {
    run({ t: "walkover", matchId: match.id, winner });
    onClose();
  };
  return (
    <div className="result-editor">
      <table className="result-grid">
        <tbody>
          {([0, 1] as Side[]).map((side) => (
            <tr key={side}>
              <th>{sideName(doc, match, side)}</th>
              {games.map((g, i) => (
                <td key={i}>
                  <input
                    type="number"
                    min={0}
                    aria-label={`Game ${i + 1}`}
                    value={g[side]}
                    onChange={(e) => set(i, side, e.target.value)}
                  />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="buttons">
        <button className="go" onClick={save}>
          Save result
        </button>
        <button onClick={() => walkover(0)}>Walkover to {sideName(doc, match, 0)}</button>
        <button onClick={() => walkover(1)}>Walkover to {sideName(doc, match, 1)}</button>
        <button className="plain" onClick={onClose}>
          Cancel
        </button>
      </div>
    </div>
  );
}

function MatchesTab({ doc, run }: TabProps) {
  const [eventId, setEventId] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState("");

  const ready = (m: TMatch) => !!m.sides[0] && !!m.sides[1];
  const rows = doc.matches
    .filter((m) => !m.bye && (!eventId || m.eventId === eventId) && (showDone || m.status !== "done"))
    .sort(orderOfPlay(doc));

  if (doc.matches.length === 0) {
    return (
      <p className="empty">
        No matches yet. Add players, create an event, enter the players in it and make the draw. The matches then
        appear here.
      </p>
    );
  }

  return (
    <>
      <div className="toolbar">
        <select value={eventId} onChange={(e) => setEventId(e.target.value)} aria-label="Event">
          <option value="">All events</option>
          {doc.events.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </select>
        <label className="check">
          <input type="checkbox" checked={showDone} onChange={(e) => setShowDone(e.target.checked)} />
          Show finished matches
        </label>
      </div>
      <table className="list">
        <thead>
          <tr>
            <th>Event</th>
            <th>Round</th>
            <th>Match</th>
            <th>Court</th>
            <th>Time</th>
            <th>Score</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => {
            const event = doc.events.find((e) => e.id === m.eventId)!;
            const live = m.status === "live";
            const liveView = live ? deriveView(toScoringMatch(doc, m)) : null;
            return [
              <tr key={m.id} className={live ? "live" : undefined}>
                <td>{event.name}</td>
                <td>{roundName(doc, m)}</td>
                <td>
                  <span className={m.winner === 0 ? "won" : undefined}>{sideName(doc, m, 0)}</span>
                  <span className="versus"> v </span>
                  <span className={m.winner === 1 ? "won" : undefined}>{sideName(doc, m, 1)}</span>
                </td>
                <td>
                  <select
                    aria-label="Court"
                    disabled={m.status !== "scheduled"}
                    value={m.court ?? ""}
                    onChange={(e) =>
                      run({
                        t: "schedule",
                        matchId: m.id,
                        court: e.target.value ? Number(e.target.value) : null,
                        time: m.time,
                      })
                    }
                  >
                    <option value="">–</option>
                    {Array.from({ length: doc.courts }, (_, i) => (
                      <option key={i} value={i + 1}>
                        {i + 1}
                      </option>
                    ))}
                  </select>
                </td>
                <td>
                  <input
                    className="time"
                    aria-label="Time"
                    key={m.time}
                    defaultValue={m.time}
                    disabled={m.status === "done"}
                    onBlur={(e) => {
                      if (e.target.value !== m.time) {
                        run({ t: "schedule", matchId: m.id, court: m.court, time: e.target.value });
                      }
                    }}
                  />
                </td>
                <td className="score">
                  {liveView
                    ? liveView.games.map((g) => `${g.score[0]}–${g.score[1]}`).join("  ")
                    : scoreText(m)}
                </td>
                <td className="actions">
                  {m.status === "scheduled" && ready(m) && (
                    <>
                      <button
                        className="small go"
                        disabled={m.court === null}
                        title={m.court === null ? "Choose a court first" : undefined}
                        onClick={() => {
                          run({ t: "start", matchId: m.id });
                          go(`/t/${doc.id}/score/${m.id}`);
                        }}
                      >
                        Start
                      </button>
                      <button className="small" onClick={() => setEditing(editing === m.id ? "" : m.id)}>
                        Enter result
                      </button>
                    </>
                  )}
                  {live && (
                    <button className="small go" onClick={() => go(`/t/${doc.id}/score/${m.id}`)}>
                      Score
                    </button>
                  )}
                  {m.status === "done" && (
                    <button className="small" onClick={() => run({ t: "reopen", matchId: m.id })}>
                      Reopen
                    </button>
                  )}
                </td>
              </tr>,
              editing === m.id && m.status === "scheduled" && (
                <tr key={m.id + "-edit"}>
                  <td colSpan={7}>
                    <ResultEditor doc={doc} run={run} match={m} onClose={() => setEditing("")} />
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty">Nothing left to play here.</p>}
    </>
  );
}

// ------------------------------------------------------------------ events

function Bracket({ doc, event }: { doc: Tournament; event: TEvent }) {
  const matches = eventMatches(doc, event.id);
  const rounds = [...new Set(matches.map((m) => m.round))];
  return (
    <div className="bracket">
      {rounds.map((round) => {
        const inRound = matches.filter((m) => m.round === round);
        return (
          <div key={round} className="bracket-round">
            <h3>{roundName(doc, inRound[0]!)}</h3>
            <div className="bracket-matches">
              {inRound.map((m) => (
                <div key={m.id} className={m.status === "live" ? "bracket-match live" : "bracket-match"}>
                  {([0, 1] as Side[]).map((side) => (
                    <div key={side} className={m.winner === side ? "bracket-side won" : "bracket-side"}>
                      <span className="bracket-name">
                        {entryName(doc, m.sides[side]) || (m.bye ? "Bye" : " ")}
                      </span>
                      <span className="bracket-score">
                        {m.walkover ? (m.winner === side ? "w/o" : "") : m.scores.map((s) => s[side]).join(" ")}
                      </span>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function RoundRobin({ doc, event }: { doc: Tournament; event: TEvent }) {
  const matches = eventMatches(doc, event.id);
  return (
    <>
      <table className="list">
        <thead>
          <tr>
            <th />
            <th>Entry</th>
            <th>Played</th>
            <th>Won</th>
            <th>Lost</th>
            <th>Games</th>
            <th>Points</th>
          </tr>
        </thead>
        <tbody>
          {standings(doc, event.id).map((row, i) => (
            <tr key={row.entryId}>
              <td>{i + 1}</td>
              <td>{entryName(doc, row.entryId)}</td>
              <td>{row.played}</td>
              <td>{row.won}</td>
              <td>{row.lost}</td>
              <td>
                {row.gamesFor}–{row.gamesAgainst}
              </td>
              <td>
                {row.pointsFor}–{row.pointsAgainst}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <table className="list">
        <tbody>
          {matches.map((m) => (
            <tr key={m.id}>
              <td>{roundName(doc, m)}</td>
              <td>
                <span className={m.winner === 0 ? "won" : undefined}>{sideName(doc, m, 0)}</span>
                <span className="versus"> v </span>
                <span className={m.winner === 1 ? "won" : undefined}>{sideName(doc, m, 1)}</span>
              </td>
              <td className="score">{m.status === "live" ? "Live" : scoreText(m)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

function Entries({ doc, run, event }: TabProps & { event: TEvent }) {
  const doubles = isDoubles(event.type);
  const entered = new Set(event.entries.flatMap((e) => e.players));
  const available = doc.players.filter((p) => !entered.has(p.id));
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [seed, setSeed] = useState("");

  const add = () => {
    run({
      t: "addEntry",
      eventId: event.id,
      players: doubles ? [first, second] : [first],
      seed: seed ? Number(seed) : null,
    });
    setFirst("");
    setSecond("");
    setSeed("");
  };
  const playerSelect = (value: string, onChange: (v: string) => void, label: string, exclude: string) => (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">{label}</option>
      {available
        .filter((p) => p.id !== exclude)
        .map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
    </select>
  );

  return (
    <>
      {event.entries.length > 0 && (
        <table className="list">
          <thead>
            <tr>
              <th className="seed-col">Seed</th>
              <th>{doubles ? "Pair" : "Player"}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {event.entries.map((entry) => (
              <tr key={entry.id}>
                <td>
                  <input
                    className="seed"
                    type="number"
                    min={1}
                    aria-label="Seed"
                    key={String(entry.seed)}
                    defaultValue={entry.seed ?? ""}
                    onBlur={(e) => {
                      const value = e.target.value ? Number(e.target.value) : null;
                      if (value !== entry.seed) run({ t: "updateEntry", eventId: event.id, id: entry.id, seed: value });
                    }}
                  />
                </td>
                <td>{entryName(doc, entry.id)}</td>
                <td className="actions">
                  <button className="small" onClick={() => run({ t: "removeEntry", eventId: event.id, id: entry.id })}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {doc.players.length === 0 ? (
        <p className="empty">Add players on the Players tab first.</p>
      ) : (
        <div className="row">
          {playerSelect(first, setFirst, doubles ? "First player" : "Player", second)}
          {doubles && playerSelect(second, setSecond, "Partner", first)}
          <input
            className="seed"
            type="number"
            min={1}
            placeholder="Seed"
            aria-label="Seed"
            value={seed}
            onChange={(e) => setSeed(e.target.value)}
          />
          <button disabled={!first || (doubles && !second)} onClick={add}>
            Add entry
          </button>
          {!doubles && available.length > 1 && (
            <button
              className="plain"
              onClick={() =>
                available.forEach((p) => run({ t: "addEntry", eventId: event.id, players: [p.id], seed: null }))
              }
            >
              Enter all {available.length} players
            </button>
          )}
        </div>
      )}

      <div className="buttons section">
        {(["knockout", "roundrobin"] as DrawType[]).map((type) => (
          <button
            key={type}
            className="go"
            disabled={event.entries.length < 2}
            onClick={() => run({ t: "draw", eventId: event.id, type })}
          >
            {type === "knockout" ? "Make knockout draw" : "Make round robin"}
          </button>
        ))}
      </div>
    </>
  );
}

function EventsTab({ doc, run }: TabProps) {
  const [selected, setSelected] = useState("");
  const [type, setType] = useState<EventType>("MS");
  const [name, setName] = useState("");
  const [format, setFormat] = useState("3x21");
  const event = doc.events.find((e) => e.id === selected) ?? doc.events[0];

  return (
    <>
      <div className="row">
        <select aria-label="Event type" value={type} onChange={(e) => setType(e.target.value as EventType)}>
          {Object.entries(EVENT_NAMES).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
        <input placeholder="Name (optional), e.g. U19 Boys" value={name} onChange={(e) => setName(e.target.value)} />
        <select aria-label="Scoring" value={format} onChange={(e) => setFormat(e.target.value)}>
          {Object.entries(FORMATS).map(([key, f]) => (
            <option key={key} value={key}>
              {f.label}
            </option>
          ))}
        </select>
        <button
          onClick={() => {
            run({ t: "addEvent", name, type, format });
            setName("");
            setSelected("");
          }}
        >
          Add event
        </button>
      </div>

      <BwfSetup />

      {doc.events.length > 0 && event && (
        <div className="section">
          <div className="subtabs">
            {doc.events.map((e) => (
              <button key={e.id} className={e.id === event.id ? "tab on" : "tab"} onClick={() => setSelected(e.id)}>
                {e.name}
              </button>
            ))}
          </div>

          <div className="event-head">
            <span>
              {EVENT_NAMES[event.type]} · {event.entries.length} {event.entries.length === 1 ? "entry" : "entries"}
              {event.draw && ` · ${event.draw === "knockout" ? "Knockout" : "Round robin"}`}
            </span>
            {event.draw && (
              <button className="small" onClick={() => run({ t: "clearDraw", eventId: event.id })}>
                Clear draw
              </button>
            )}
            <button
              className="small"
              onClick={() => {
                if (confirm(`Delete ${event.name} and all its matches?`)) run({ t: "removeEvent", id: event.id });
              }}
            >
              Delete event
            </button>
          </div>

          {!event.draw && <Entries doc={doc} run={run} event={event} />}
          {event.draw === "knockout" && <Bracket doc={doc} event={event} />}
          {event.draw === "roundrobin" && <RoundRobin doc={doc} event={event} />}
        </div>
      )}
    </>
  );
}

// ----------------------------------------------------------------- players

function PlayersTab({ doc, run }: TabProps) {
  const countries = useCountries();
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [bulk, setBulk] = useState("");

  const add = () => {
    if (!name.trim()) return;
    run({ t: "addPlayers", players: [{ name, country }] });
    setName("");
  };
  const addBulk = () => {
    const players = bulk
      .split("\n")
      .map((line) => line.split(/[,\t;]/))
      .filter((parts) => parts[0]?.trim())
      .map((parts) => ({ name: parts[0]!.trim(), country: matchCountry(countries, parts[1] ?? "") }));
    if (players.length) run({ t: "addPlayers", players });
    setBulk("");
  };

  return (
    <>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <input placeholder="Player name" value={name} onChange={(e) => setName(e.target.value)} />
        <CountrySelect value={country} onChange={setCountry} />
        <button type="submit">Add player</button>
      </form>

      <details className="section">
        <summary>Paste a list of players</summary>
        <div className="stack">
          <textarea
            rows={6}
            placeholder={"One player per line. Country is optional:\nJane Smith, South Africa\nLee Wei, my"}
            value={bulk}
            onChange={(e) => setBulk(e.target.value)}
          />
          <div>
            <button onClick={addBulk}>Add all</button>
          </div>
        </div>
      </details>

      {doc.players.length > 0 && (
        <table className="list section">
          <thead>
            <tr>
              <th />
              <th>Name ({doc.players.length})</th>
              <th>Country</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {doc.players.map((p) => (
              <tr key={p.id}>
                <td className="flag-col">
                  <Flag code={p.country} />
                </td>
                <td>
                  <input
                    aria-label="Name"
                    key={p.name}
                    defaultValue={p.name}
                    onBlur={(e) => {
                      if (e.target.value.trim() && e.target.value !== p.name) {
                        run({ t: "updatePlayer", id: p.id, name: e.target.value, country: p.country });
                      }
                    }}
                  />
                </td>
                <td>
                  <CountrySelect
                    value={p.country}
                    onChange={(code) => run({ t: "updatePlayer", id: p.id, name: p.name, country: code })}
                  />
                </td>
                <td className="actions">
                  <button className="small" onClick={() => run({ t: "removePlayer", id: p.id })}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

// --------------------------------------------------------------- broadcast

function SettingsTab({ doc, run }: TabProps) {
  const [name, setName] = useState(doc.name);
  const [courts, setCourts] = useState(String(doc.courts));
  const [saved, setSaved] = useState(false);
  useEffect(() => {
    setName(doc.name);
    setCourts(String(doc.courts));
  }, [doc.name, doc.courts]);
  const changed = name.trim() !== doc.name || Number(courts) !== doc.courts;

  return (
    <form
      className="settings stack"
      onSubmit={(e) => {
        e.preventDefault();
        run({ t: "tournament", name, courts: Number(courts) });
        setSaved(true);
      }}
    >
      <label>
        Tournament name (shown on the displays)
        <input
          value={name}
          onChange={(e) => {
            setName(e.target.value);
            setSaved(false);
          }}
        />
      </label>
      <label>
        Number of courts
        <input
          type="number"
          min={1}
          max={32}
          value={courts}
          onChange={(e) => {
            setCourts(e.target.value);
            setSaved(false);
          }}
        />
      </label>
      <p className="hint">
        Each court can have one live match and has its own display link on the Broadcast tab. If you remove a court,
        matches assigned to it go back to having no court.
      </p>
      <div className="row">
        <button type="submit" className="go" disabled={!changed || !name.trim()}>
          Save
        </button>
        {saved && !changed && <span className="muted">Saved</span>}
      </div>
    </form>
  );
}

function BroadcastTab({ doc }: TabProps) {
  const info = useContext(InfoContext);
  const port = info?.port ?? location.port;
  const lan = info?.addresses[0];

  return (
    <>
      <p className="hint">
        Each court has its own display. It shows the match being scored on that court, and keeps the final score up
        until the next match there starts. In OBS, add a Browser source with the court's address; the background is
        transparent. Add <code>&amp;zoom=2</code> to enlarge it. The number of courts is set on the Settings tab.
      </p>

      <table className="list">
        <thead>
          <tr>
            <th>Court</th>
            <th>Showing now</th>
            <th>OBS browser source</th>
            {lan && <th>TV on this network</th>}
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: doc.courts }, (_, i) => {
            const court = i + 1;
            const showing = courtMatch(doc, court);
            return (
              <tr key={court}>
                <td>{court}</td>
                <td>{showing ? `${sideName(doc, showing, 0)} v ${sideName(doc, showing, 1)}` : "Nothing"}</td>
                <td>
                  <CopyField value={`http://localhost:${port}/display?court=${court}`} />
                </td>
                {lan && (
                  <td>
                    <CopyField value={`http://${lan}:${port}/display?court=${court}&layout=tv`} />
                  </td>
                )}
              </tr>
            );
          })}
        </tbody>
      </table>
    </>
  );
}

// -------------------------------------------------------------------- page

export function TournamentPage({ id, rest }: { id: string; rest: string[] }) {
  const [doc, setDoc] = useState<Tournament | null>(null);
  const [error, setError] = useState("");
  const { connected, send } = useSocket<DocMessage, AppMessage>(`doc=${id}`, (message) => {
    if (message.type === "tournament") setDoc(message.doc);
    else if (message.type === "match") {
      setDoc((d) => d && { ...d, matches: d.matches.map((m) => (m.id === message.match.id ? message.match : m)) });
    } else if (message.type === "error") setError(message.message);
    else if (message.type === "gone") go("/");
  });
  const run: Run = (command) => {
    setError("");
    send({ type: "tournament", command });
  };

  const scoring = rest[0] === "score" ? doc?.matches.find((m) => m.id === rest[1]) : undefined;
  const scoringEnded = rest[0] === "score" && doc && (!scoring || scoring.status === "done");
  useEffect(() => {
    if (scoringEnded) go(`/t/${id}/matches`);
  }, [scoringEnded]);

  if (!doc) return <p className="waiting">Opening…</p>;

  if (rest[0] === "score" && scoring && scoring.status === "live") {
    return (
      <Scoring
        match={toScoringMatch(doc, scoring)}
        connected={connected}
        send={(command: Command) => {
          if (command.t !== "details" && command.t !== "newMatch") run({ t: "score", matchId: scoring.id, command });
        }}
        bar={<button onClick={() => go(`/t/${id}/matches`)}>Back to matches</button>}
        whenOver={
          <button className="go" onClick={() => run({ t: "finish", matchId: scoring.id })}>
            Confirm result
          </button>
        }
      />
    );
  }

  const tab = TABS.find(([key]) => key === rest[0])?.[0] ?? "matches";
  return (
    <div className="page">
      <div className="bar">
        <button onClick={() => go("/")}>Home</button>
        <span className="bar-title">{doc.name}</span>
        {!connected && <span className="offline">Reconnecting…</span>}
      </div>
      <div className="tabs">
        {TABS.map(([key, label]) => (
          <button key={key} className={key === tab ? "tab on" : "tab"} onClick={() => go(`/t/${id}/${key}`)}>
            {label}
          </button>
        ))}
      </div>
      {error && (
        <div className="error" role="alert">
          {error}
          <button className="plain" onClick={() => setError("")}>
            Dismiss
          </button>
        </div>
      )}
      <div className="content">
        {tab === "matches" && <MatchesTab doc={doc} run={run} />}
        {tab === "events" && <EventsTab doc={doc} run={run} />}
        {tab === "players" && <PlayersTab doc={doc} run={run} />}
        {tab === "broadcast" && <BroadcastTab doc={doc} run={run} />}
        {tab === "settings" && <SettingsTab doc={doc} run={run} />}
      </div>
    </div>
  );
}
