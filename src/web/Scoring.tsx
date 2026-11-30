// The live scoring screen, used for both tournament matches and the quick
// match. Each side has an up arrow to award a point and a down arrow to take one off.
import { useEffect, useState, type ReactNode } from "react";
import {
  deriveView,
  isDoubles,
  teamLabel,
  type Command,
  type Match,
  type MatchView,
  type PlayerIndex,
  type Side,
} from "../shared/scoring";

type Send = (command: Command) => void;

function playerName(match: Match, side: Side, player: PlayerIndex): string {
  const name = match.config.teams[side][player]?.name;
  if (name) return name;
  const label = side === 0 ? "A" : "B";
  return isDoubles(match.config.event) ? `Player ${label}${player + 1}` : `Player ${label}`;
}

function statusText(match: Match, view: MatchView): string {
  if (view.phase === "matchOver") return `Match to ${teamLabel(match, view.winner!)}`;
  if (view.phase === "gameOver") return `Game to ${teamLabel(match, view.games[view.current]!.winner!)}`;
  if (view.changeEnds) return "Interval, change ends";
  if (view.interval) return "Interval";
  if (view.matchPoint !== null) return "Match point";
  if (view.gamePoint !== null) return "Game point";
  return "";
}

function Arrow({ up }: { up: boolean }) {
  return (
    <svg viewBox="0 0 100 60" aria-hidden="true">
      <path d={up ? "M50 4 L96 56 L4 56 Z" : "M4 4 L96 4 L50 56 Z"} />
    </svg>
  );
}

/** One side of the scoring screen: names, the score, and an arrow either
 *  side of it. Up awards a point; down takes one off that side. */
function Half(props: { match: Match; view: MatchView; side: Side; send: Send; locked: boolean }) {
  const { match, view, side, send } = props;
  const playing = view.phase === "playing" && !props.locked;
  const serving = playing && view.servingSide === side;
  const score = view.games[view.current]!.score;
  const name = teamLabel(match, side);

  const takeOff = () => {
    const last = match.actions.at(-1);
    // Taking back the point just given is an undo, which also restores who
    // was serving. Otherwise it is a correction to this side's score.
    if (last?.t === "point" && last.side === side) return send({ t: "undo" });
    const corrected: [number, number] = [score[0], score[1]];
    corrected[side]--;
    send({ t: "score", score: corrected });
  };

  return (
    <div className={serving ? "half serving" : "half"}>
      <span className="half-names">
        {match.config.teams[side].map((_, i) => {
          const player = i as PlayerIndex;
          return (
            <span key={i} className={serving && view.server === player ? "server" : undefined}>
              {playerName(match, side, player)}
            </span>
          );
        })}
      </span>
      <button
        className="arrow up"
        aria-label={`Point to ${name}`}
        disabled={!playing}
        onClick={() => send({ t: "point", side })}
      >
        <Arrow up />
      </button>
      <span className="half-score">{score[side]}</span>
      <button
        className="arrow down"
        aria-label={`Take a point off ${name}`}
        disabled={!playing || score[side] === 0}
        onClick={takeOff}
      >
        <Arrow up={false} />
      </button>
      <span className="half-foot">{serving ? `Serving from the ${view.serviceCourt}` : "\u00a0"}</span>
    </div>
  );
}

/** Shown only before the first point of a game. */
function FirstServe({ match, view, send }: { match: Match; view: MatchView; send: Send }) {
  const doubles = isDoubles(match.config.event);
  const receivingSide: Side = view.servingSide === 0 ? 1 : 0;
  const players: PlayerIndex[] = doubles ? [0, 1] : [0];

  const setServer = (value: string) => {
    const side = Number(value[0]) as Side;
    const right: [PlayerIndex, PlayerIndex] = [view.right[0], view.right[1]];
    right[side] = Number(value[1]) as PlayerIndex;
    send({ t: "serve", side, players: right });
  };
  const setReceiver = (value: string) => {
    const right: [PlayerIndex, PlayerIndex] = [view.right[0], view.right[1]];
    right[receivingSide] = Number(value) as PlayerIndex;
    send({ t: "serve", side: view.servingSide, players: right });
  };

  return (
    <div className="first-serve">
      <label>
        First server
        <select value={`${view.servingSide}${view.right[view.servingSide]}`} onChange={(e) => setServer(e.target.value)}>
          {([0, 1] as Side[]).flatMap((side) =>
            players.map((p) => (
              <option key={`${side}${p}`} value={`${side}${p}`}>
                {playerName(match, side, p)}
              </option>
            )),
          )}
        </select>
      </label>
      {doubles && (
        <label>
          Receiver
          <select value={view.right[receivingSide]} onChange={(e) => setReceiver(e.target.value)}>
            {players.map((p) => (
              <option key={p} value={p}>
                {playerName(match, receivingSide, p)}
              </option>
            ))}
          </select>
        </label>
      )}
    </div>
  );
}

export function Scoring(props: {
  match: Match;
  send: Send;
  connected: boolean;
  /** Shown first in the top bar, e.g. "Court 3". */
  title?: string;
  /** Buttons for the top bar, e.g. Back. */
  bar: ReactNode;
  /** An extra row under the top bar, e.g. the booth's on-air controls. */
  strip?: ReactNode;
  /** The next thing to do, at the right of the bottom row: start the next
   *  game, confirm the result, and so on. The screen that owns the match decides. */
  action: ReactNode;
  /** True while points must not be scored yet (the warm-up). */
  locked?: boolean;
  /** Extra text for the status line, e.g. an interval countdown. */
  note?: string;
}) {
  const { match, send, connected } = props;
  const view = deriveView(match);
  const [swapped, setSwapped] = useState(false);
  const order: [Side, Side] = swapped ? [1, 0] : [0, 1];

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (props.locked) return;
      if (e.key === "ArrowLeft") send({ t: "point", side: order[0] });
      else if (e.key === "ArrowRight") send({ t: "point", side: order[1] });
      else if (e.key === "Backspace" || e.key.toLowerCase() === "z") send({ t: "undo" });
      else if (e.key.toLowerCase() === "n") send({ t: "nextGame" });
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [send, order[0], props.locked]);

  const finished = view.games.filter((g) => g.winner !== null);
  const heading = [props.title, match.config.round, `Game ${view.current + 1}`].filter(Boolean).join(" · ");

  return (
    <div className="scoring">
      <div className="bar">
        <span className="bar-title">
          {heading}
          {finished.length > 0 && (
            <span className="bar-games">
              {finished.map((g) => `${g.score[order[0]]}–${g.score[order[1]]}`).join("  ")}
            </span>
          )}
        </span>
        {!connected && <span className="offline">Reconnecting…</span>}
        <button onClick={() => setSwapped(!swapped)}>Swap sides</button>
        {props.bar}
      </div>
      {props.strip}

      <div className="halves">
        <Half match={match} view={view} side={order[0]} send={send} locked={!!props.locked} />
        <Half match={match} view={view} side={order[1]} send={send} locked={!!props.locked} />
      </div>

      <div className="foot">
        <button
          className="undo"
          disabled={match.actions.length === 0 || props.locked}
          onClick={() => send({ t: "undo" })}
        >
          Undo
        </button>
        <span className="status">
          {props.locked ? "Warm-up" : statusText(match, view)}
          {props.note && <span className="status-note">{props.note}</span>}
        </span>
        {view.gameStart && <FirstServe match={match} view={view} send={send} />}
        {props.action}
      </div>
    </div>
  );
}
