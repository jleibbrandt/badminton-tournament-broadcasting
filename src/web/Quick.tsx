// Quick match: one stand-alone match with typed-in names, for a single
// streamed match where setting up a tournament is overkill. This is its setup
// screen; the match is then scored from the control panel of its court.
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
import { CopyField, CountrySelect, go, InfoContext, SettingsContext } from "./common";
import { useSocket } from "./socket";
import { VideoStatus } from "./VideoFeed";

function Setup(props: {
  match: Match;
  /** True when arriving for the next match: the names start blank, the rest is kept. */
  fresh: boolean;
  court: number;
  setCourt: (court: number) => void;
  send: (c: Command) => void;
  onDone: () => void;
}) {
  const { match, fresh, court, setCourt, send, onDone } = props;
  const info = useContext(InfoContext);
  const { settings } = useContext(SettingsContext);
  // The broadcast courts, plus the current one in case it has since been removed from them.
  const courts = [...new Set([...settings.broadcastCourts, court])].sort((a, b) => a - b);
  const view = deriveView(match);
  // For the next match the tournament, round, event and court carry over; only the players change.
  const starting = (config: MatchConfig) => (fresh ? cleanConfig({ ...config, teams: undefined }) : config);
  const [draft, setDraft] = useState<MatchConfig>(() => starting(match.config));
  const saved = JSON.stringify(match.config);
  useEffect(() => setDraft(starting(match.config)), [saved]);

  // People who have played quick matches on this PC before, offered as you type.
  const [recent, setRecent] = useState<{ name: string; country: string }[]>([]);
  useEffect(() => {
    fetch("/api/recent-players")
      .then((r) => r.json())
      .then(setRecent)
      .catch(() => {});
  }, [match.id]);
  const setName = (side: Side, index: number, name: string) => {
    // Picking a known player brings their flag with them.
    const known = recent.find((p) => p.name.toLowerCase() === name.trim().toLowerCase());
    setPlayer(side, index, known && !draft.teams[side][index]!.country ? { name, country: known.country } : { name });
  };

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
        <button onClick={onDone}>Control panel</button>
      </div>

      <div className="form">
        <datalist id="recent-players">
          {recent.map((p) => (
            <option key={p.name} value={p.name} />
          ))}
        </datalist>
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
                  list="recent-players"
                  value={player.name}
                  placeholder="Name"
                  onChange={(e) => setName(side, i, e.target.value)}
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
          {/* For correcting a name mid-match; once the match is over there is nothing to keep. */}
          {inProgress && !fresh && (
            <button
              disabled={rulesChanged}
              onClick={() => {
                send({ t: "details", title: draft.title, round: draft.round, teams: draft.teams });
                onDone();
              }}
            >
              Save names, keep the score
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
          <h2>Broadcast</h2>
          <div className="control-grid">
            <span className="control-label">Court</span>
            <div className="row">
              <select aria-label="Court" value={court} onChange={(e) => setCourt(Number(e.target.value))}>
                {courts.map((c) => (
                  <option key={c} value={c}>
                    Court {c}
                  </option>
                ))}
              </select>
              <span className="muted">The match shows on this court's graphics.</span>
            </div>
            <span className="control-label">Video feed</span>
            <VideoStatus key={court} court={court} settingsHref="#/settings" />
            <span className="control-label">OBS source</span>
            <CopyField value={`http://localhost:${info?.port ?? location.port}/graphics?court=${court}`} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function Quick({ next }: { next: boolean }) {
  const [match, setMatch] = useState<Match | null>(null);
  const [court, setCourt] = useState(1);
  const { send } = useSocket<DocMessage, AppMessage>(`doc=${QUICK}`, (message) => {
    if (message.type !== "quick") return;
    setMatch(message.match);
    setCourt(message.court);
  });

  if (!match) return <p className="waiting">Connecting…</p>;
  return (
    <Setup
      key={next ? "next" : "setup"}
      match={match}
      fresh={next}
      court={court}
      setCourt={(next) => send({ type: "quickCourt", court: next })}
      send={(command) => send({ type: "quick", command })}
      // Scoring happens on the court's control panel.
      onDone={() => go(`/control/${court}`)}
    />
  );
}
