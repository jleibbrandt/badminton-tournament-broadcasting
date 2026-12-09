// Pages made for paper: a match's scoresheet, the order of play, and a draw.
// Each opens in its own tab with a Print button; the browser does the rest.
import { useEffect, useState, type ReactNode } from "react";
import type { QuickSheet } from "../shared/protocol";
import { sheetGames } from "../shared/scoresheet";
import { deriveView, EVENT_NAMES, isDoubles, type Match, type Side } from "../shared/scoring";
import {
  entryName,
  eventTitle,
  officialsOf,
  orderOfPlay,
  resultText,
  roundName,
  toScoringMatch,
  type Officials,
  type TEvent,
  type TMatch,
  type Tournament,
} from "../shared/tournament";

/** Rally columns across one band of the scoresheet grid. */
const COLUMNS = 38;

const clockTime = (at: number | null | undefined): string =>
  at ? new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";

function Field({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={wide ? "sheet-field wide" : "sheet-field"}>
      <span className="sheet-label">{label}</span>
      <span className="sheet-value">{value}</span>
    </div>
  );
}

/** One band of the grid: a row per player, `COLUMNS` cells each. */
function Band({ names, rows, from }: { names: string[]; rows: string[][]; from: number }) {
  const half = names.length / 2;
  return (
    <table className="sheet-grid">
      <tbody>
        {names.map((name, r) => (
          <tr key={r} className={r === half ? "other-side" : undefined}>
            <th>{name}</th>
            {Array.from({ length: COLUMNS }, (_, c) => (
              <td key={c}>{rows[r]?.[from + c] ?? ""}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** Everything a scoresheet shows, wherever the match comes from. */
interface Sheet {
  title: string;
  event: string;
  court: string;
  scheduled: string;
  startedAt: number | null;
  finishedAt: number | null;
  officials: Officials;
  /** The match as scored: names, format and the actions taken. */
  match: Match;
  /** Set once the match has a result. */
  winner: Side | null;
  result: string;
  retired: boolean;
}

function SheetView({ sheet }: { sheet: Sheet }) {
  const { match, officials } = sheet;
  const { format, teams } = match.config;
  const names = teams.flatMap((team) => team.map((p) => (p.country ? `${p.name} (${p.country.toUpperCase()})` : p.name)));
  const played = match.actions.length > 0 ? sheetGames(match) : [];
  const games = Array.from({ length: Math.max(format.bestOf, played.length) }, (_, i) => played[i] ?? null);
  const done = sheet.winner !== null;
  const side = (s: Side) => teams[s].map((p) => p.name).filter(Boolean).join(" / ") || "To be decided";
  const when = sheet.finishedAt ?? sheet.startedAt;
  const minutes =
    sheet.startedAt && sheet.finishedAt && sheet.finishedAt >= sheet.startedAt
      ? `${Math.max(1, Math.round((sheet.finishedAt - sheet.startedAt) / 60000))} min`
      : "";

  return (
    <div className="sheet">
      <div className="sheet-head">
        <h1>{sheet.title}</h1>
        <span>Scoresheet</span>
      </div>
      <div className="sheet-fields">
        <Field label="Event" value={sheet.event} />
        <Field label="Round" value={match.config.round} />
        <Field label="Court" value={sheet.court} />
        <Field label="Date" value={when ? new Date(when).toLocaleDateString() : ""} />
        <Field label="Scheduled" value={sheet.scheduled} />
        <Field label="Started" value={clockTime(sheet.startedAt)} />
        <Field label="Finished" value={clockTime(sheet.finishedAt)} />
        <Field label="Duration" value={minutes} />
        <Field label="Umpire" value={officials.umpire} />
        <Field label="Service judge" value={officials.serviceJudge} />
        <Field label="Shuttles" value={done || officials.shuttles ? String(officials.shuttles) : ""} />
        <Field label="Scoring" value={`Best of ${format.bestOf} to ${format.points}`} />
        <Field label="Line judges" value={officials.lineJudges} wide />
      </div>

      <div className="sheet-sides">
        {([0, 1] as Side[]).map((s) => (
          <div key={s} className={sheet.winner === s ? "sheet-side won" : "sheet-side"}>
            {side(s)}
          </div>
        ))}
      </div>

      {games.map((game, g) => {
        const columns = game?.rows[0]?.length ?? 0;
        const bands = Math.max(1, Math.ceil(columns / COLUMNS));
        return (
          <div key={g} className="sheet-game">
            <div className="sheet-game-head">
              <span>Game {g + 1}</span>
              <span>{game && game.score[0] + game.score[1] > 0 ? `${game.score[0]} – ${game.score[1]}` : ""}</span>
            </div>
            {Array.from({ length: bands }, (_, b) => (
              <Band key={b} names={names} rows={game?.rows ?? []} from={b * COLUMNS} />
            ))}
          </div>
        );
      })}

      <div className="sheet-fields sheet-foot">
        <Field label="Winner" value={sheet.winner !== null ? side(sheet.winner) : ""} wide />
        <Field label="Result" value={sheet.result} wide />
        <Field label="Umpire's signature" value="" wide />
        <Field label="Referee's signature" value="" wide />
      </div>
      <p className="sheet-key">
        S first server, R first receiver. Each column is a rally: the winning side's score, in the row of the player
        who serves next.{sheet.retired ? " The match ended with a retirement." : ""}
      </p>
    </div>
  );
}

function Scoresheet({ doc, match }: { doc: Tournament; match: TMatch }) {
  const event = doc.events.find((e) => e.id === match.eventId)!;
  const done = match.status === "done";
  const sheet: Sheet = {
    title: doc.name,
    event: eventTitle(event),
    court: match.court ? String(match.court) : "",
    scheduled: match.time,
    startedAt: match.startedAt ?? null,
    finishedAt: match.finishedAt,
    officials: officialsOf(match),
    match: { ...toScoringMatch(doc, match), config: { ...toScoringMatch(doc, match).config, round: roundName(doc, match) } },
    winner: done ? match.winner : null,
    result: done ? resultText(match) : "",
    retired: !!match.retired,
  };
  return <SheetView sheet={sheet} />;
}

/** The quick match's scoresheet, at #/quick/sheet. */
export function QuickSheetPage() {
  const [data, setData] = useState<QuickSheet | null>(null);
  useEffect(() => {
    fetch("/api/quick")
      .then((r) => r.json())
      .then(setData)
      .catch(() => {});
  }, []);
  if (!data) return <p className="waiting">Opening…</p>;
  const view = deriveView(data.match);
  const winner = data.retired ?? view.winner;
  const games = view.games.filter((g) => g.score[0] + g.score[1] > 0).map((g) => `${g.score[0]}–${g.score[1]}`);
  const sheet: Sheet = {
    title: data.match.config.title || "Badminton Scoreboard",
    event: EVENT_NAMES[data.match.config.event],
    court: String(data.court),
    scheduled: "",
    startedAt: data.startedAt,
    finishedAt: data.finishedAt,
    officials: data.officials,
    match: data.match,
    winner,
    result: winner === null ? "" : [...games, ...(data.retired !== null ? ["ret."] : [])].join("  "),
    retired: data.retired !== null,
  };
  return (
    <PrintFrame>
      <SheetView sheet={sheet} />
    </PrintFrame>
  );
}

function OrderOfPlay({ doc }: { doc: Tournament }) {
  const matches = doc.matches.filter((m) => !m.bye && m.sides[0] && m.sides[1]).sort(orderOfPlay(doc));
  return (
    <div className="sheet">
      <div className="sheet-head">
        <h1>{doc.name}</h1>
        <span>Order of play · {new Date().toLocaleDateString()}</span>
      </div>
      {matches.length === 0 ? (
        <p>No matches have both players yet.</p>
      ) : (
        <table className="list print-list">
          <thead>
            <tr>
              <th>Time</th>
              <th>Court</th>
              <th>Event</th>
              <th>Round</th>
              <th>Match</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {matches.map((m) => (
              <tr key={m.id}>
                <td>{m.time}</td>
                <td>{m.court ?? ""}</td>
                <td>{doc.events.find((e) => e.id === m.eventId)?.name}</td>
                <td>{roundName(doc, m)}</td>
                <td>
                  <span className={m.winner === 0 ? "won" : undefined}>{entryName(doc, m.sides[0])}</span>
                  <span className="versus"> v </span>
                  <span className={m.winner === 1 ? "won" : undefined}>{entryName(doc, m.sides[1])}</span>
                </td>
                <td>{m.status === "done" ? resultText(m) : m.status === "live" ? "On court" : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function PrintPage(props: { doc: Tournament; rest: string[]; draw: (event: TEvent) => ReactNode }) {
  const { doc, rest } = props;
  const [kind, arg] = rest;
  const match = doc.matches.find((m) => m.id === arg);
  const event = doc.events.find((e) => e.id === arg);

  let page: ReactNode = <p>There is nothing to print here.</p>;
  if (kind === "scoresheet" && match) page = <Scoresheet doc={doc} match={match} />;
  else if (kind === "matches") page = <OrderOfPlay doc={doc} />;
  else if (kind === "draw" && event) {
    page = (
      <div className="sheet">
        <div className="sheet-head">
          <h1>{doc.name}</h1>
          <span>
            {event.name === event.type ? EVENT_NAMES[event.type] : event.name}
            {isDoubles(event.type) ? " · Doubles" : ""}
          </span>
        </div>
        {props.draw(event)}
      </div>
    );
  }

  return <PrintFrame>{page}</PrintFrame>;
}

function PrintFrame({ children }: { children: ReactNode }) {
  return (
    <div className="print-page">
      <div className="bar no-print">
        <span className="bar-title">Ready to print</span>
        <span className="muted">Landscape fits best. Choose "Save as PDF" in the print window to keep a copy.</span>
        <button className="go" onClick={() => window.print()}>
          Print
        </button>
        <button onClick={() => window.close()}>Close</button>
      </div>
      {children}
    </div>
  );
}
