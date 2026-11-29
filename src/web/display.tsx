// The scoreboard graphic for one court (?court=, default 1). Used as an OBS
// browser source (transparent background, sized by ?zoom=) or full screen on
// a TV (?layout=tv). It shows nothing when the court has no match.
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { deriveView, EVENT_NAMES, type Match, type MatchView, type Side } from "../shared/scoring";
import type { CourtMessage } from "../shared/protocol";
import { useSocket } from "./socket";

const params = new URLSearchParams(location.search);
const tv = params.get("layout") === "tv";
const zoom = Number(params.get("zoom")) || 1;
const court = Math.max(1, Math.trunc(Number(params.get("court"))) || 1);

function Row({ match, view, side }: { match: Match; view: MatchView; side: Side }) {
  const players = match.config.teams[side];
  // A pair from the same country shows one flag, as on tour broadcasts.
  const sameCountry = players.every((p) => p.country === players[0]!.country);
  const serving = view.phase === "playing" && view.servingSide === side;
  return (
    <div className="row">
      <div className="players">
        {players.map((p, i) => (
          <div key={i} className="player">
            <span className="flag">
              {p.country && (!sameCountry || i === 0) && <img src={`/flags/${p.country}.svg`} alt="" />}
            </span>
            <span className="name">{p.name || " "}</span>
          </div>
        ))}
      </div>
      <div className={serving ? "serve on" : "serve"} />
      {view.games.map((game, i) => {
        const live = i === view.current && game.winner === null;
        const lost = game.winner !== null && game.winner !== side;
        return (
          <div key={i} className={`game${live ? " live" : ""}${lost ? " lost" : ""}`}>
            {game.score[side]}
          </div>
        );
      })}
    </div>
  );
}

function Display() {
  const [match, setMatch] = useState<Match | null>(null);
  useSocket<CourtMessage, never>(`court=${court}`, (message) => {
    if (message.type === "court") setMatch(message.match);
  });
  if (!match) return tv ? <div className="stage tv" /> : null;
  const view = deriveView(match);
  const { title, round, event } = match.config;
  const caption = [title, EVENT_NAMES[event], round].filter(Boolean).join(" – ");
  const note = view.matchPoint !== null ? "Match point" : view.gamePoint !== null ? "Game point" : "";
  return (
    <div className={tv ? "stage tv" : "stage"} style={tv ? undefined : { fontSize: `${16 * zoom}px` }}>
      <div className="board">
        <div className="caption">{caption}</div>
        <Row match={match} view={view} side={0} />
        <Row match={match} view={view} side={1} />
        {note && <div className="note">{note}</div>}
      </div>
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Display />);
