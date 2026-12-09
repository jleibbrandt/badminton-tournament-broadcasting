// Everything for one tournament: matches, events and draws, players, and
// the broadcast settings, plus the live scoring screen for a match.
import { useContext, useEffect, useMemo, useState } from "react";
import type { AppMessage, DocMessage } from "../shared/protocol";
import { deriveView, EVENT_NAMES, FORMATS, isDoubles, type EventType, type Side } from "../shared/scoring";
import {
  bracketPartName,
  bracketStartRounds,
  courtGraphics,
  courtMatch,
  courtQueue,
  entryName,
  eventMatches,
  eventTitle,
  groupCount,
  groupName,
  groupsFinished,
  orderOfPlay,
  resultText,
  roundName,
  standings,
  toScoringMatch,
  type DrawType,
  type Panel,
  type TCommand,
  type TEvent,
  type TMatch,
  type Tournament,
} from "../shared/tournament";
import { BwfSetup } from "./BwfImport";
import { PrintPage } from "./Print";
import { BugModeButtons } from "./Control";
import {
  CopyField,
  CountrySelect,
  Flag,
  go,
  InfoContext,
  matchCountry,
  SettingsContext,
  useCountries,
} from "./common";
import { useSocket } from "./socket";
import { preloadMedia, VideoStatus } from "./VideoFeed";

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

const scoreText = resultText;

/** A link to one of the pages made for printing; it opens in its own tab. */
function PrintLink({ doc, to, children }: { doc: Tournament; to: string; children: string }) {
  return (
    <a className="print-link" href={`#/t/${doc.id}/print/${to}`} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}

// ---------------------------------------------------------------- matches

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
  const typed = () =>
    games.filter((g) => g[0] !== "" || g[1] !== "").map((g): [number, number] => [Number(g[0]) || 0, Number(g[1]) || 0]);
  const retired = (side: Side) => {
    run({ t: "retire", matchId: match.id, winner: side === 0 ? 1 : 0, scores: typed() });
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
      <div className="buttons">
        <span className="muted">Stopped early? Enter the score as it stood, then:</span>
        <button className="small" onClick={() => retired(0)}>
          {sideName(doc, match, 0)} retired
        </button>
        <button className="small" onClick={() => retired(1)}>
          {sideName(doc, match, 1)} retired
        </button>
      </div>
      <p className="muted">A walkover is a match that never started; a retirement is one that stopped part-way.</p>
    </div>
  );
}

/** How many matches the Matches tab draws before asking. */
const MATCH_ROWS = 80;

function MatchesTab({ doc, run }: TabProps) {
  const [eventId, setEventId] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [editing, setEditing] = useState("");

  const ready = (m: TMatch) => !!m.sides[0] && !!m.sides[1];
  const all = useMemo(
    () =>
      doc.matches
        .filter((m) => !m.bye && (!eventId || m.eventId === eventId) && (showDone || m.status !== "done"))
        .sort(orderOfPlay(doc)),
    [doc, eventId, showDone],
  );
  // A big tournament has hundreds of matches; the next ones to play are what
  // matter, so the rest are drawn only when asked for.
  const [showAll, setShowAll] = useState(false);
  const rows = showAll ? all : all.slice(0, MATCH_ROWS);

  // Ticked matches can be sent to a court together; they join its queue in the order shown.
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [sendTo, setSendTo] = useState("");
  const pickedRows = rows.filter((m) => picked.has(m.id) && m.status === "scheduled");
  const togglePick = (id: string) => {
    const next = new Set(picked);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setPicked(next);
  };
  const assign = () => {
    run({ t: "assign", matchIds: pickedRows.map((m) => m.id), court: sendTo === "none" ? null : Number(sendTo) });
    setPicked(new Set());
  };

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
        <PrintLink doc={doc} to="matches">
          Print order of play
        </PrintLink>
        {pickedRows.length > 0 && (
          <span className="bulk">
            {pickedRows.length} selected
            <select aria-label="Send to court" value={sendTo} onChange={(e) => setSendTo(e.target.value)}>
              <option value="">Send to court…</option>
              {Array.from({ length: doc.courts }, (_, i) => (
                <option key={i} value={i + 1}>
                  Court {i + 1}
                </option>
              ))}
              <option value="none">No court</option>
            </select>
            <button className="small go" disabled={!sendTo} onClick={assign}>
              Send
            </button>
          </span>
        )}
      </div>
      <table className="list">
        <thead>
          <tr>
            <th />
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
                <td className="pick-col">
                  {m.status === "scheduled" && (
                    <input
                      type="checkbox"
                      aria-label="Select this match"
                      checked={picked.has(m.id)}
                      onChange={() => togglePick(m.id)}
                    />
                  )}
                </td>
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
                          go(`/control/${m.court}`);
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
                    <button className="small go" onClick={() => go(`/control/${m.court}`)}>
                      Score
                    </button>
                  )}
                  {m.status === "done" && (
                    <button className="small" onClick={() => run({ t: "reopen", matchId: m.id })}>
                      Reopen
                    </button>
                  )}
                  {/* Before a match has a court its sheet would only add clutter. */}
                  {ready(m) && (m.status !== "scheduled" || m.court !== null) && (
                    <PrintLink doc={doc} to={`scoresheet/${m.id}`}>
                      Scoresheet
                    </PrintLink>
                  )}
                </td>
              </tr>,
              editing === m.id && m.status === "scheduled" && (
                <tr key={m.id + "-edit"}>
                  <td colSpan={8}>
                    <ResultEditor doc={doc} run={run} match={m} onClose={() => setEditing("")} />
                  </td>
                </tr>
              ),
            ];
          })}
        </tbody>
      </table>
      {rows.length === 0 && <p className="empty">Nothing left to play here.</p>}
      {all.length > rows.length && (
        <p>
          <button onClick={() => setShowAll(true)}>Show all {all.length} matches</button>
        </p>
      )}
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
                        {m.retired && m.winner !== side && " ret."}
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

function GroupTable({ doc, event, group }: { doc: Tournament; event: TEvent; group?: number }) {
  const matches = eventMatches(doc, event.id).filter((m) => group === undefined || m.group === group);
  return (
    <>
      {group !== undefined && <h3 className="group-title">{groupName(group)}</h3>}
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
          {standings(doc, event.id, group).map((row, i) => (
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
              <td>Round {m.round}</td>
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

function RoundRobin({ doc, event }: { doc: Tournament; event: TEvent }) {
  const groups = groupCount(event);
  return (
    <>
      {groups > 1 ? (
        Array.from({ length: groups }, (_, g) => <GroupTable key={g} doc={doc} event={event} group={g} />)
      ) : (
        <GroupTable doc={doc} event={event} />
      )}
    </>
  );
}

/** Turns a finished round robin into a knockout between its top finishers. */
function Playoff({ doc, run, event }: TabProps & { event: TEvent }) {
  const groups = groupCount(event);
  const [advance, setAdvance] = useState(groups > 1 ? 2 : 4);
  const made = doc.events.find((e) => e.source === `playoff:${event.id}`);
  if (made) return <p className="muted no-print">The playoff is its own event: {made.name}.</p>;
  if (!groupsFinished(doc, event)) {
    return <p className="muted no-print">When every match here is finished, you can make a playoff from the final places.</p>;
  }
  return (
    <div className="row section no-print">
      <span>All matches are finished.</span>
      <select aria-label="Who goes through" value={advance} onChange={(e) => setAdvance(Number(e.target.value))}>
        {[1, 2, 3, 4].map((n) => (
          <option key={n} value={n}>
            {groups > 1 ? `Top ${n} of each group` : `Top ${n}`}
          </option>
        ))}
      </select>
      <button className="go" onClick={() => run({ t: "playoff", eventId: event.id, advance })}>
        Make playoff draw
      </button>
    </div>
  );
}

function Entries({ doc, run, event }: TabProps & { event: TEvent }) {
  const doubles = isDoubles(event.type);
  const entered = new Set(event.entries.flatMap((e) => e.players));
  const available = doc.players.filter((p) => !entered.has(p.id));
  const [first, setFirst] = useState("");
  const [second, setSecond] = useState("");
  const [seed, setSeed] = useState("");
  const [groups, setGroups] = useState(1);
  const maxGroups = Math.min(8, Math.floor(event.entries.length / 2));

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
        <button className="go" disabled={event.entries.length < 2} onClick={() => run({ t: "draw", eventId: event.id, type: "knockout" })}>
          Make knockout draw
        </button>
        <button
          className="go"
          disabled={event.entries.length < 2}
          onClick={() => run({ t: "draw", eventId: event.id, type: "roundrobin", groups: Math.min(groups, Math.max(1, maxGroups)) })}
        >
          Make round robin
        </button>
        {maxGroups > 1 && (
          <select aria-label="Groups" value={Math.min(groups, maxGroups)} onChange={(e) => setGroups(Number(e.target.value))}>
            {Array.from({ length: maxGroups }, (_, i) => (
              <option key={i} value={i + 1}>
                {i === 0 ? "in one group" : `in ${i + 1} groups`}
              </option>
            ))}
          </select>
        )}
      </div>
      <p className="muted">
        Knockout: lose and you are out. Round robin: everyone in a group plays each other; seeds are spread across
        the groups.
      </p>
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
              {groupCount(event) > 1 && ` in ${groupCount(event)} groups`}
            </span>
            {event.draw && (
              <PrintLink doc={doc} to={`draw/${event.id}`}>
                Print draw
              </PrintLink>
            )}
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
          {event.draw === "roundrobin" && (
            <>
              <RoundRobin doc={doc} event={event} />
              <Playoff doc={doc} run={run} event={event} />
            </>
          )}
        </div>
      )}
    </>
  );
}

// ----------------------------------------------------------------- players

/** Shrinks a chosen image to portrait-graphic size and stores it. Returns its id. */
async function uploadPortrait(file: File): Promise<string | null> {
  try {
    const image = await createImageBitmap(file);
    const scale = Math.min(1, 800 / Math.max(image.width, image.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(image.width * scale);
    canvas.height = Math.round(image.height * scale);
    canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
    // PNG keeps a cut-out's transparent background; photos are smaller as JPEG.
    const type = file.type === "image/png" ? "image/png" : "image/jpeg";
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.88));
    if (!blob) return null;
    const response = await fetch("/api/photos", { method: "POST", headers: { "Content-Type": type }, body: blob });
    return response.ok ? ((await response.json()) as { id: string }).id : null;
  } catch {
    return null;
  }
}

function PlayersTab({ doc, run }: TabProps) {
  const countries = useCountries();
  const [name, setName] = useState("");
  const [country, setCountry] = useState("");
  const [bulk, setBulk] = useState("");
  const [editingCountry, setEditingCountry] = useState("");
  const countryNames = useMemo(() => new Map(countries.map((c) => [c.code, c.name])), [countries]);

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
              <th>Portrait</th>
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
                  {/* The full country list is only built for the row being edited: a
                      dropdown per row would be hundreds of options times every player. */}
                  {editingCountry === p.id ? (
                    <CountrySelect
                      autoFocus
                      value={p.country}
                      onBlur={() => setEditingCountry("")}
                      onChange={(code) => {
                        run({ t: "updatePlayer", id: p.id, name: p.name, country: code });
                        setEditingCountry("");
                      }}
                    />
                  ) : (
                    <button className="cell-button" onClick={() => setEditingCountry(p.id)}>
                      {countryNames.get(p.country) ?? "No flag"}
                    </button>
                  )}
                </td>
                <td className="portrait-cell">
                  {p.photo && <img src={`/photos/${p.photo}`} alt="" />}
                  <label className="file-button">
                    {p.photo ? "Change" : "Add"}
                    <input
                      type="file"
                      accept="image/*"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        const photo = await uploadPortrait(file);
                        if (photo) run({ t: "updatePlayer", id: p.id, name: p.name, country: p.country, photo });
                        else alert("That image could not be used. Try a JPEG or PNG.");
                      }}
                    />
                  </label>
                  {p.photo && (
                    <button
                      className="small plain"
                      onClick={() => run({ t: "updatePlayer", id: p.id, name: p.name, country: p.country, photo: null })}
                    >
                      Remove
                    </button>
                  )}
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
        Each court can have one live match. If you remove a court, matches assigned to it go back to having no
        court. Which courts are broadcast, and their cameras and sound, are set once for this PC in{" "}
        <a href="#/settings">Settings on the home screen</a>.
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

/** The on-air controls and links for one court. */
function CourtControl({ doc, run, court }: TabProps & { court: number }) {
  const info = useContext(InfoContext);
  const port = info?.port ?? location.port;
  const lan = info?.addresses[0];
  const graphics = courtGraphics(doc, court);
  const showing = courtMatch(doc, court);

  // Matches this court can make a graphic for: live first, then upcoming, then finished.
  const order = { live: 0, scheduled: 1, done: 2 };
  const matches = doc.matches
    .filter((m) => m.court === court && !m.bye && m.sides[0] && m.sides[1])
    .sort((a, b) => order[a.status] - order[b.status] || (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  const [matchId, setMatchId] = useState("");
  const match = matches.find((m) => m.id === matchId) ?? matches[0];

  const knockouts = doc.events.filter((e) => e.draw === "knockout");
  const [eventId, setEventId] = useState("");
  const event = knockouts.find((e) => e.id === eventId) ?? knockouts[0];
  const starts = event ? bracketStartRounds(doc, event.id) : [];
  const [fromRound, setFromRound] = useState(0);
  // Start from the first round that fits on one screen unless another is chosen.
  const from = starts.find((r) => r.round === fromRound) ?? starts.find((r) => r.parts === 1) ?? starts[0];
  const [partChoice, setPartChoice] = useState(0);
  const part = from ? Math.min(partChoice, from.parts - 1) : 0;

  const queue = courtQueue(doc, court);
  const panel = graphics.panel;
  const air = (next: Panel | null) => run({ t: "graphics", court, panel: next });
  const onAir = (kind: Panel["kind"]) => panel?.kind === kind;
  const describe = () => {
    if (!panel) return "";
    if (panel.kind === "bracket") {
      const shown = doc.events.find((e) => e.id === panel.eventId);
      return `Bracket: ${shown ? eventTitle(shown) : ""}`;
    }
    const m = doc.matches.find((x) => x.id === panel.matchId);
    const title = panel.kind === "versus" ? "Match intro" : panel.kind === "next" ? "Up next" : "Result";
    return m ? `${title}: ${sideName(doc, m, 0)} v ${sideName(doc, m, 1)}` : title;
  };

  return (
    <section className="court-control">
      <div className="court-head">
        <h2>Court {court}</h2>
        <span className="muted">
          {showing ? `${sideName(doc, showing, 0)} v ${sideName(doc, showing, 1)}` : "No match on this court"}
        </span>
        <span className={panel ? "on-air" : "muted"}>{panel ? `On air: ${describe()}` : "No graphic on air"}</span>
        <button className="small" disabled={!panel} onClick={() => air(null)}>
          Take graphic off
        </button>
        <a className="preview-link" href={`/graphics?court=${court}&preview=1`} target="_blank" rel="noreferrer">
          Preview
        </a>
        <button className="small go" onClick={() => go(`/control/${court}`)}>
          Control panel
        </button>
      </div>

      <div className="control-grid">
        <span className="control-label">Score bug</span>
        <div className="row">
          <BugModeButtons value={graphics.bug} onChange={(bug) => run({ t: "graphics", court, bug })} />
          <span className="muted">
            "Names only" is for a match nobody is scoring; "Off" leaves just the picture.
          </span>
        </div>

        <span className="control-label">Match</span>
        <div className="row">
          {matches.length === 0 ? (
            <span className="muted">Give a match this court on the Matches tab to make graphics for it.</span>
          ) : (
            <>
              <select aria-label="Match" value={match?.id ?? ""} onChange={(e) => setMatchId(e.target.value)}>
                {matches.map((m) => (
                  <option key={m.id} value={m.id}>
                    {sideName(doc, m, 0)} v {sideName(doc, m, 1)} ({m.status === "done" ? "finished" : m.status})
                  </option>
                ))}
              </select>
              <button
                className={onAir("versus") ? "small go" : "small"}
                onClick={() => match && air({ kind: "versus", matchId: match.id })}
              >
                Match intro
              </button>
              <button
                className={onAir("result") ? "small go" : "small"}
                disabled={match?.status !== "done"}
                onClick={() => match && air({ kind: "result", matchId: match.id })}
              >
                Result
              </button>
            </>
          )}
        </div>

        <span className="control-label">Queue</span>
        <div className="stack">
          {queue.length === 0 ? (
            <span className="muted">
              Nothing queued. Tick matches on the Matches tab and send them to this court; otherwise the next match
              in order of play is offered.
            </span>
          ) : (
            <>
              <ol className="queue">
                {queue.map((m, i) => (
                  <li key={m.id}>
                    <span className="queue-name">
                      {sideName(doc, m, 0)} v {sideName(doc, m, 1)}
                    </span>
                    <button
                      className="small"
                      aria-label="Move up"
                      disabled={i === 0}
                      onClick={() => run({ t: "queueMove", matchId: m.id, by: -1 })}
                    >
                      ↑
                    </button>
                    <button
                      className="small"
                      aria-label="Move down"
                      disabled={i === queue.length - 1}
                      onClick={() => run({ t: "queueMove", matchId: m.id, by: 1 })}
                    >
                      ↓
                    </button>
                    <button className="small plain" onClick={() => run({ t: "assign", matchIds: [m.id], court: null })}>
                      Remove
                    </button>
                  </li>
                ))}
              </ol>
              <div>
                <button
                  className={onAir("next") ? "small go" : "small"}
                  disabled={!queue.some((m) => m.sides[0] && m.sides[1])}
                  onClick={() => {
                    const first = queue.find((m) => m.sides[0] && m.sides[1]);
                    if (first) air({ kind: "next", matchId: first.id });
                  }}
                >
                  Show "Up next"
                </button>
              </div>
            </>
          )}
        </div>

        <span className="control-label">Bracket</span>
        <div className="row">
          {!event ? (
            <span className="muted">No knockout draw yet.</span>
          ) : (
            <>
              <select aria-label="Event" value={event.id} onChange={(e) => setEventId(e.target.value)}>
                {knockouts.map((e) => (
                  <option key={e.id} value={e.id}>
                    {eventTitle(e)}
                  </option>
                ))}
              </select>
              <select
                aria-label="From round"
                value={from?.round ?? ""}
                onChange={(e) => {
                  setFromRound(Number(e.target.value));
                  setPartChoice(0);
                }}
              >
                {starts.map((r) => (
                  <option key={r.round} value={r.round}>
                    From the {r.name.toLowerCase()}
                  </option>
                ))}
              </select>
              {from && from.parts > 1 && (
                <select aria-label="Part of the draw" value={part} onChange={(e) => setPartChoice(Number(e.target.value))}>
                  {Array.from({ length: from.parts }, (_, i) => (
                    <option key={i} value={i}>
                      {bracketPartName(i, from.parts)}
                    </option>
                  ))}
                </select>
              )}
              <button
                className={onAir("bracket") ? "small go" : "small"}
                disabled={!from}
                onClick={() => from && air({ kind: "bracket", eventId: event.id, fromRound: from.round, part })}
              >
                Show bracket
              </button>
            </>
          )}
        </div>

        <span className="control-label">OBS source</span>
        <div className="stack">
          <CopyField value={`http://localhost:${port}/graphics?court=${court}`} />
          <span className="muted">
            All graphics. Add as a Browser source the size of your picture, e.g. 1920 × 1080.
          </span>
        </div>

        <span className="control-label">Umpire tablet</span>
        <div className="stack">
          <CopyField value={`http://${lan ?? `localhost`}:${port}/umpire?court=${court}`} />
          <span className="muted">Scoring only, for a tablet at the court on this network.</span>
        </div>

        <span className="control-label">Other links</span>
        <div className="stack">
          <CopyField value={`http://localhost:${port}/display?court=${court}`} />
          <span className="muted">Score bug only, as a small source.</span>
          {lan && (
            <>
              <CopyField value={`http://${lan}:${port}/display?court=${court}&layout=tv`} />
              <span className="muted">Scoreboard for a TV on this network.</span>
            </>
          )}
        </div>
        <span className="control-label">Video feed</span>
        <VideoStatus court={court} settingsHref="#/settings" />
      </div>
    </section>
  );
}

function BroadcastTab({ doc, run }: TabProps) {
  const { settings } = useContext(SettingsContext);
  // The broadcast courts this tournament actually has.
  const courts = settings.broadcastCourts.filter((court) => court <= doc.courts);
  const missing = settings.broadcastCourts.filter((court) => court > doc.courts);
  return (
    <>
      <p className="hint">
        Each broadcast court has one graphics page that holds everything: add it once in OBS, then choose here what
        is on air. One full-screen graphic shows at a time. Broadcast courts are chosen in{" "}
        <a href="#/settings">Settings on the home screen</a>.
      </p>
      {missing.length > 0 && (
        <p className="import-error">
          {missing.length === 1 ? `Court ${missing[0]} is a broadcast court` : `Courts ${missing.join(" and ")} are broadcast courts`}
          , but this tournament has only {doc.courts} {doc.courts === 1 ? "court" : "courts"}. Raise the number of
          courts on the Settings tab to use {missing.length === 1 ? "it" : "them"}.
        </p>
      )}
      {courts.map((court) => (
        <CourtControl key={court} doc={doc} run={run} court={court} />
      ))}
    </>
  );
}

// -------------------------------------------------------------------- page

type TabKey = (typeof TABS)[number][0];

/** The one thing to do next while a tournament is being set up. Once matches
 *  are under way the screens speak for themselves, so this goes away. */
function nextStep(doc: Tournament): { text: string; tab?: TabKey } | null {
  const undrawn = doc.events.find((e) => !e.draw);
  if (doc.events.length === 0) {
    return doc.players.length === 0
      ? { text: "Add the players. If the draw is on the BWF website, import it from Events & draws instead.", tab: "players" }
      : { text: "Create an event, for example Men's Singles, then enter players in it.", tab: "events" };
  }
  if (undrawn && undrawn.entries.length < 2) {
    return doc.players.length < 2
      ? { text: "Add the players who are taking part.", tab: "players" }
      : { text: `Enter players in ${undrawn.name}.`, tab: "events" };
  }
  if (undrawn) return { text: `Make the draw for ${undrawn.name}. This creates its matches.`, tab: "events" };
  const playable = doc.matches.filter((m) => !m.bye);
  if (playable.length > 0 && playable.every((m) => m.status === "scheduled" && m.court === null)) {
    return { text: "Give a match a court, then press Start. The scoring screen opens by itself.", tab: "matches" };
  }
  return null;
}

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

  const { settings } = useContext(SettingsContext);
  const feedCourts = settings.broadcastCourts.join();
  useEffect(() => preloadMedia(settings.broadcastCourts), [feedCourts]);

  if (!doc) return <p className="waiting">Opening…</p>;

  if (rest[0] === "print") {
    return (
      <PrintPage
        doc={doc}
        rest={rest.slice(1)}
        draw={(event) => (event.draw === "knockout" ? <Bracket doc={doc} event={event} /> : <RoundRobin doc={doc} event={event} />)}
      />
    );
  }

  const tab = TABS.find(([key]) => key === rest[0])?.[0] ?? "matches";
  const step = nextStep(doc);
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
      {step && (
        <div className="guide">
          <span className="guide-label">Next step</span>
          <span>{step.text}</span>
          {step.tab && step.tab !== tab && (
            <button className="small" onClick={() => go(`/t/${id}/${step.tab}`)}>
              Go to {TABS.find(([key]) => key === step.tab)![1]}
            </button>
          )}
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
