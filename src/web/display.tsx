// Displays for one court (?court=, default 1) other than the broadcast
// graphics (see graphics.tsx): the score bug on its own as a small OBS
// browser source (transparent, sized by ?zoom=), and a full-screen scoreboard
// for a TV at the venue (?layout=tv).
import { useState } from "react";
import { createRoot } from "react-dom/client";
import type { CourtMessage } from "../shared/protocol";
import { deriveView, type Match, type Side } from "../shared/scoring";
import { matchCaption, ScoreBug } from "./Bug";
import { useSocket } from "./socket";

const params = new URLSearchParams(location.search);
const tv = params.get("layout") === "tv";
const zoom = Number(params.get("zoom")) || 1;
const court = Math.max(1, Math.trunc(Number(params.get("court"))) || 1);

/** The scoreboard for a TV at the venue (?layout=tv). It fills the whole
 *  screen, whatever its size, and is built to be read from across a hall
 *  rather than laid over a picture. */
function TvBoard({ match }: { match: Match | null }) {
  if (!match) {
    return (
      <div className="tv-board">
        <div className="tv-head">
          <span>Court {court}</span>
        </div>
        <div className="tv-empty">No match on court</div>
      </div>
    );
  }
  const view = deriveView(match);
  const status =
    view.phase === "matchOver"
      ? "Final score"
      : view.matchPoint !== null
        ? "Match point"
        : view.gamePoint !== null
          ? "Game point"
          : view.interval
            ? "Interval"
            : "";
  // Names share the row with the flag and the score cells, and must fit on one
  // line each, so their size follows the longest name and the room left over.
  const lines = match.config.teams[0].length;
  const longest = Math.max(4, ...match.config.teams.flat().map((p) => p.name.length));
  // Width left for names, in vw: the screen less the flag, serve marker and score cells.
  const room = 100 - 13 - 6 - (view.games.length - 1) * 10 - 16;
  const nameSize = `min(${lines > 1 ? 11 : 15}vh, ${(room / (longest * 0.56)).toFixed(2)}vw)`;

  return (
    <div className="tv-board">
      <div className="tv-head">
        <span>{matchCaption(match)}</span>
        <span className={status ? "tv-status" : undefined}>{status || `Court ${court}`}</span>
      </div>
      {([0, 1] as Side[]).map((side) => {
        const players = match.config.teams[side];
        const flags = [...new Set(players.map((p) => p.country).filter(Boolean))];
        const serving = view.phase === "playing" && view.servingSide === side;
        return (
          <div key={side} className={view.winner === side ? "tv-row winner" : "tv-row"}>
            <div className="tv-flags">
              {flags.map((code) => (
                <img key={code} src={`/flags/${code}.svg`} alt="" />
              ))}
            </div>
            <div className="tv-names" style={{ fontSize: nameSize }}>
              {players.map((p, i) => (
                <span key={i}>{p.name || "\u00a0"}</span>
              ))}
            </div>
            <div className={serving ? "tv-serve on" : "tv-serve"} />
            {view.games.map((game, i) => {
              const live = i === view.current && game.winner === null;
              const lost = game.winner !== null && game.winner !== side;
              return (
                <div key={i} className={`tv-game${live ? " live" : ""}${lost ? " lost" : ""}`}>
                  {game.score[side]}
                </div>
              );
            })}
          </div>
        );
      })}
    </div>
  );
}

function Display() {
  const [match, setMatch] = useState<Match | null>(null);
  useSocket<CourtMessage, never>(`court=${court}`, (message) => {
    // On a stream nothing stays up between matches: a finished match leaves
    // after a few seconds. A TV in the hall keeps the final score instead.
    if (message.type === "court") setMatch(tv || message.onShow ? message.match : null);
  });
  if (tv) return <TvBoard match={match} />;
  if (!match) return null;
  return (
    <div className="stage" style={{ fontSize: `${16 * zoom}px` }}>
      <ScoreBug match={match} />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Display />);
