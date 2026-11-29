// Quick match: one stand-alone match with typed-in names, shown on court 1.
// For a single streamed match where setting up a tournament is overkill.
import { useContext, useEffect, useState } from "react";
import { QUICK, type AppMessage, type DocMessage } from "../shared/protocol";
import {
  cleanConfig,
  deriveView,
  EVENT_NAMES,
  formatKey,
  FORMATS,
  teamLabel,
  type Command,
  type EventType,
  type Match,
  type MatchConfig,
  type Side,
} from "../shared/scoring";
import { CopyField, CountrySelect, go, InfoContext } from "./common";
import { Scoring } from "./Scoring";
import { useSocket } from "./socket";

function Setup({ match, send, onDone }: { match: Match; send: (c: Command) => void; onDone: () => void }) {
  const info = useContext(InfoContext);
  const view = deriveView(match);
  const [draft, setDraft] = useState<MatchConfig>(match.config);
  const saved = JSON.stringify(match.config);
  useEffect(() => setDraft(match.config), [saved]);

  const game = view.games[view.current]!;
  const [score, setScore] = useState<[string, string]>([String(game.score[0]), String(game.score[1])]);
  useEffect(() => setScore([String(game.score[0]), String(game.score[1])]), [game.score[0], game.score[1], view.current]);

  const rulesChanged =
    draft.event !== match.config.event || formatKey(draft.format) !== formatKey(match.config.format);
  const started = view.games.some((g) => g.score[0] + g.score[1] > 0);
  const inProgress = started && view.phase !== "matchOver";

  const setPlayer = (side: Side, index: number, patch: { name?: string; country?: string }) => {
    const teams = draft.teams.map((team) => team.map((p) => ({ ...p }))) as MatchConfig["teams"];
    teams[side][index] = { ...teams[side][index]!, ...patch };
    setDraft({ ...draft, teams });
  };

  const startNew = () => {
    if (inProgress && !confirm("The current match is not finished. Start a new one anyway?")) return;
    send({ t: "newMatch", config: draft });
    onDone();
  };

  return (
    <div className="page">
      <div className="bar">
        <span className="bar-title">Quick match</span>
        <button onClick={() => go("/")}>Home</button>
        <button onClick={onDone}>Scoring</button>
      </div>

      <div className="form">
        <div className="pair">
          <label>
            Event
            {/* cleanConfig re-shapes the teams for singles or doubles, keeping names already typed. */}
            <select
              value={draft.event}
              onChange={(e) => setDraft(cleanConfig({ ...draft, event: e.target.value as EventType }))}
            >
              {Object.entries(EVENT_NAMES).map(([key, name]) => (
                <option key={key} value={key}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Scoring
            <select
              value={formatKey(draft.format)}
              onChange={(e) => setDraft({ ...draft, format: FORMATS[e.target.value]!.format })}
            >
              {Object.entries(FORMATS).map(([key, f]) => (
                <option key={key} value={key}>
                  {f.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {([0, 1] as Side[]).map((side) => (
          <div key={side} className="stack">
            <h2>{side === 0 ? "Side A" : "Side B"}</h2>
            {draft.teams[side].map((player, i) => (
              <div key={i} className="pair wide-first">
                <input
                  aria-label="Player name"
                  value={player.name}
                  placeholder="Name"
                  onChange={(e) => setPlayer(side, i, { name: e.target.value })}
                />
                <CountrySelect value={player.country} onChange={(country) => setPlayer(side, i, { country })} />
              </div>
            ))}
          </div>
        ))}

        <div className="pair">
          <label>
            Tournament
            <input value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          </label>
          <label>
            Round
            <input value={draft.round} onChange={(e) => setDraft({ ...draft, round: e.target.value })} />
          </label>
        </div>

        <div className="buttons">
          <button className="go" onClick={startNew}>
            Start new match
          </button>
          {started && (
            <button
              disabled={rulesChanged}
              onClick={() => {
                send({ t: "details", title: draft.title, round: draft.round, teams: draft.teams });
                onDone();
              }}
            >
              Keep score, update names only
            </button>
          )}
          <button className="plain" onClick={() => setDraft(cleanConfig({ ...draft, teams: undefined }))}>
            Clear names
          </button>
        </div>

        {inProgress && (
          <form
            className="section stack"
            onSubmit={(e) => {
              e.preventDefault();
              send({ t: "score", score: [Number(score[0]) || 0, Number(score[1]) || 0] });
              onDone();
            }}
          >
            <h2>Fix the score of game {view.current + 1}</h2>
            <div className="row">
              <label className="narrow">
                {teamLabel(match, 0)}
                <input type="number" min={0} value={score[0]} onChange={(e) => setScore([e.target.value, score[1]])} />
              </label>
              <label className="narrow">
                {teamLabel(match, 1)}
                <input type="number" min={0} value={score[1]} onChange={(e) => setScore([score[0], e.target.value])} />
              </label>
              <button type="submit">Set</button>
            </div>
          </form>
        )}

        <div className="section stack">
          <h2>OBS browser source</h2>
          <CopyField value={`http://localhost:${info?.port ?? location.port}/display?court=1`} />
        </div>
      </div>
    </div>
  );
}

export function Quick() {
  const [match, setMatch] = useState<Match | null>(null);
  const [setup, setSetup] = useState(false);
  const { connected, send } = useSocket<DocMessage, AppMessage>(`doc=${QUICK}`, (message) => {
    if (message.type === "quick") setMatch(message.match);
  });
  const command = (c: Command) => send({ type: "quick", command: c });

  if (!match) return <p className="waiting">Connecting…</p>;
  if (setup) return <Setup match={match} send={command} onDone={() => setSetup(false)} />;
  return (
    <Scoring
      match={match}
      send={command}
      connected={connected}
      bar={
        <>
          <button onClick={() => setSetup(true)}>Match setup</button>
          <button onClick={() => go("/")}>Home</button>
        </>
      }
      whenOver={
        <button className="go" onClick={() => setSetup(true)}>
          Next match
        </button>
      }
    />
  );
}
