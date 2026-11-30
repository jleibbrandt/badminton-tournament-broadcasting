// The score bug: the small live scoreboard, in the style used on badminton
// tour coverage. Shared by the simple court display and the graphics page.
import { deriveView, EVENT_NAMES, type Match, type MatchView, type Side } from "../shared/scoring";

function Row(props: { match: Match; view: MatchView; side: Side; namesOnly: boolean }) {
  const { match, view, side, namesOnly } = props;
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
      {!namesOnly && <div className={serving ? "serve on" : "serve"} />}
      {!namesOnly && view.games.map((game, i) => {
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

export function matchCaption(match: Match): string {
  const { title, round, event } = match.config;
  return [title, EVENT_NAMES[event], round].filter(Boolean).join(" – ");
}

/** `namesOnly` leaves out everything that depends on the score, for a match
 *  nobody is scoring. `tag` is shown under the bug in place of the usual
 *  game-point note, e.g. an interval countdown. */
export function ScoreBug(props: { match: Match; namesOnly?: boolean; tag?: string }) {
  const { match, namesOnly = false } = props;
  const view = deriveView(match);
  const point = view.matchPoint !== null ? "Match point" : view.gamePoint !== null ? "Game point" : "";
  const note = namesOnly ? "" : (props.tag ?? point);
  return (
    <div className="board">
      <div className="caption">{matchCaption(match)}</div>
      <Row match={match} view={view} side={0} namesOnly={namesOnly} />
      <Row match={match} view={view} side={1} namesOnly={namesOnly} />
      {note && <div className="note">{note}</div>}
    </div>
  );
}
