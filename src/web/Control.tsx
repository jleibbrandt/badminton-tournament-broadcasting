// Scoring for whatever match is on a court, in two forms:
//  - the booth's control panel (#/control/<court>): scoring plus what is on air;
//  - the umpire's tablet (/umpire?court=<court>): scoring and nothing else.
// Both talk to the server about the court, not a particular match, so they
// follow the court from one match to the next. One button at the bottom
// right always offers the next step: call the next match, start play, start
// the next game, confirm the result.
import { useEffect, useRef, useState } from "react";
import {
  QUICK,
  type CourtCommand,
  type CourtError,
  type CourtMessage,
  type CourtPanel,
  type CourtTime,
} from "../shared/protocol";
import { deriveView, teamLabel, type Match, type Side } from "../shared/scoring";
import type { BugMode } from "../shared/tournament";
import { useBreakClock } from "./clock";
import { go } from "./common";
import { Scoring } from "./Scoring";
import { useSocket } from "./socket";
import { CourtSound } from "./VideoFeed";

const BUG_LABELS: [BugMode, string][] = [
  ["score", "Scores"],
  ["names", "Names only"],
  ["off", "Off"],
];

/** How long after confirming a result the take-back button stays. */
const UNDO_MS = 30000;

/** The score bug setting, as three buttons. Also used on the Broadcast tab. */
export function BugModeButtons({ value, onChange }: { value: BugMode; onChange: (mode: BugMode) => void }) {
  return (
    <span className="segmented">
      {BUG_LABELS.map(([mode, label]) => (
        <button key={mode} className={value === mode ? "small go" : "small"} onClick={() => onChange(mode)}>
          {label}
        </button>
      ))}
    </span>
  );
}

function gameScores(match: Match): string[] {
  return deriveView(match)
    .games.filter((g) => g.score[0] + g.score[1] > 0)
    .map((g) => `${g.score[0]}–${g.score[1]}`);
}

/** The step the main button offers now. */
interface Step {
  label: string;
  run: () => void;
}

export function Control({ court, umpire }: { court: number; umpire: boolean }) {
  const [state, setState] = useState<CourtMessage | null>(null);
  const [error, setError] = useState("");
  const [confirming, setConfirming] = useState(false);
  const [retiring, setRetiring] = useState(false);
  const [showOfficials, setShowOfficials] = useState(false);
  // How far this device's clock is behind the server's.
  const [offset, setOffset] = useState(0);
  const [, tick] = useState(0);
  const { connected, send } = useSocket<CourtMessage | CourtError | CourtTime, CourtCommand>(`court=${court}`, (message) => {
    if (message.type === "court") setState(message);
    else if (message.type === "time") setOffset(message.now - Date.now());
    else if (message.type === "error") setError(message.message);
  });
  const command = (next: CourtCommand) => {
    setError("");
    send(next);
  };

  const match = state?.match ?? null;
  const live = !!state?.live;
  const view = match ? deriveView(match) : null;
  const over = view?.phase === "matchOver";
  const tournament = state?.source && state.source !== QUICK ? state.source : null;
  const clock = useBreakClock(live ? match : null, state?.lastActionAt ?? null, offset);

  // The take-back offer lapses by itself; re-render when it does.
  const undoLeft = state?.finishedAt ? state.finishedAt + UNDO_MS - (Date.now() + offset) : 0;
  useEffect(() => {
    if (undoLeft <= 0) return;
    const timer = setTimeout(() => tick((n) => n + 1), undoLeft + 50);
    return () => clearTimeout(timer);
  }, [state?.finishedAt, undoLeft > 0]);
  useEffect(() => {
    if (!over || !live) setConfirming(false);
    if (!live) setRetiring(false);
  }, [over, live]);

  // ---- The next step ----
  let step: Step | null = null;
  if (state) {
    if (state.stage === "idle") {
      if (state.upNext && (!umpire || state.umpireCanStart)) {
        step = { label: "Call to court", run: () => command({ type: "call" }) };
      } else if (!tournament && match && !umpire) {
        // A quick match that ended with a retirement.
        step = { label: "Next match", run: () => go("/quick/next") };
      }
    } else if (state.stage === "warmup") {
      step = { label: "Start play", run: () => command({ type: "play" }) };
    } else if (view?.phase === "gameOver") {
      step = { label: `Start game ${view.current + 2}`, run: () => command({ type: "score", command: { t: "nextGame" } }) };
    } else if (over && tournament) {
      // Confirming is two presses: the first shows the score to check.
      step = confirming
        ? { label: "Confirm result", run: () => command({ type: "finish" }) }
        : { label: "Confirm result…", run: () => setConfirming(true) };
    } else if (over && !umpire) {
      step = { label: "Next match", run: () => go("/quick/next") };
    }
  }

  const panel = state?.panel ?? null;
  const toggle = (kind: CourtPanel) => command({ type: "graphics", panel: panel?.kind === kind ? null : kind });

  // ---- Keys, for the booth: the main step and what is on air ----
  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    const target = e.target as HTMLElement;
    if (umpire || !state || e.ctrlKey || e.metaKey || e.altKey) return;
    if (["INPUT", "SELECT", "TEXTAREA", "BUTTON", "A"].includes(target.tagName)) return;
    const key = e.key.toLowerCase();
    if (key === " " || key === "enter") step?.run();
    else if (key === "escape") {
      setConfirming(false);
      setRetiring(false);
    }
    else if (key === "1") command({ type: "graphics", bug: "score" });
    else if (key === "2") command({ type: "graphics", bug: "names" });
    else if (key === "3") command({ type: "graphics", bug: "off" });
    else if (key === "i" && match) toggle("versus");
    else if (key === "r" && match && (over || !live)) toggle("result");
    else if (key === "b" && match && tournament) toggle("bracket");
    else if (key === "u" && state.upNext) toggle("next");
    else return;
    e.preventDefault();
  };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  if (!state) return <p className="waiting">Connecting…</p>;

  // The way back for the booth; an umpire's tablet has nowhere else to go.
  const nav = umpire ? null : tournament ? (
    <>
      <button onClick={() => go(`/t/${tournament}/matches`)}>Matches</button>
      <button onClick={() => go(`/t/${tournament}/broadcast`)}>Broadcast</button>
    </>
  ) : (
    <>
      <button onClick={() => go("/quick")}>Match setup</button>
      <button onClick={() => go("/")}>Home</button>
    </>
  );

  // What is on air for this court: only the booth gets these.
  const strip = umpire ? null : (
    <div className="air-strip">
      <span className="control-label">Score bug</span>
      <BugModeButtons value={state.bug} onChange={(bug) => command({ type: "graphics", bug })} />
      <span className="control-label on-air-label">On air</span>
      <button className={panel?.kind === "versus" ? "small go" : "small"} disabled={!match} onClick={() => toggle("versus")}>
        Match intro
      </button>
      <button
        className={panel?.kind === "result" ? "small go" : "small"}
        disabled={!match || (live && !over)}
        onClick={() => toggle("result")}
      >
        Result
      </button>
      {tournament && (
        <>
          <button className={panel?.kind === "bracket" ? "small go" : "small"} disabled={!match} onClick={() => toggle("bracket")}>
            Bracket
          </button>
          <button className={panel?.kind === "next" ? "small go" : "small"} disabled={!state.upNext} onClick={() => toggle("next")}>
            Up next
          </button>
        </>
      )}
      <a className="preview-link" href={`/graphics?court=${court}&preview=1`} target="_blank" rel="noreferrer">
        Preview
      </a>
      {error && <span className="import-error">{error}</span>}
    </div>
  );

  // The scoresheet's details, and a retirement.
  const officials = state.officials;
  const sheetHref = !match ? "" : tournament ? `/#/t/${tournament}/print/scoresheet/${match.id}` : "/#/quick/sheet";
  const officialInput = (field: "umpire" | "serviceJudge" | "lineJudges", label: string) => (
    <label className="official">
      {label}
      <input
        key={officials?.[field]}
        defaultValue={officials?.[field]}
        onBlur={(e) => {
          if (e.target.value !== officials?.[field]) command({ type: "officials", [field]: e.target.value });
        }}
      />
    </label>
  );
  const matchStrip = officials && live && (
    <div className="air-strip match-strip">
      <span className="control-label">Shuttles</span>
      <span className="segmented">
        <button
          className="small"
          aria-label="One shuttle fewer"
          disabled={officials.shuttles === 0}
          onClick={() => command({ type: "officials", shuttles: officials.shuttles - 1 })}
        >
          −
        </button>
        <span className="shuttle-count">{officials.shuttles}</span>
        <button className="small" aria-label="One more shuttle" onClick={() => command({ type: "officials", shuttles: officials.shuttles + 1 })}>
          +
        </button>
      </span>
      <button className="small" onClick={() => setShowOfficials(!showOfficials)}>
        {showOfficials ? "Hide officials" : officials.umpire ? `Umpire: ${officials.umpire}` : "Officials…"}
      </button>
      <button className="small" disabled={over} onClick={() => setRetiring(true)}>
        Retirement…
      </button>
      {!umpire && (
        <a className="preview-link" href={sheetHref} target="_blank" rel="noreferrer">
          Scoresheet
        </a>
      )}
      {showOfficials && (
        <div className="officials-row">
          {officialInput("umpire", "Umpire")}
          {officialInput("serviceJudge", "Service judge")}
          {officialInput("lineJudges", "Line judges")}
        </div>
      )}
    </div>
  );

  // The feed's sound, for the booth: is it arriving, and from which input.
  const sound = umpire ? null : <CourtSound court={court} />;

  const mainButton = step && (
    <button className="go next-step" onClick={step.run}>
      {step.label}
    </button>
  );

  // Clicking leaves the keyboard on the button just pressed, where Space or
  // Enter would press it again; hand the keys back to the page instead. Only
  // buttons and links: taking focus from a dropdown closes it as it opens
  // (on Windows), and a text box must keep it to be typed in.
  const releaseFocus = () =>
    setTimeout(() => {
      const active = document.activeElement as HTMLElement | null;
      if (active && ["BUTTON", "A"].includes(active.tagName)) active.blur();
    }, 0);

  if (!match || !live) {
    return (
      <div className="scoring" onClick={releaseFocus}>
        <div className="bar">
          <span className="bar-title">Court {court}</span>
          {!connected && <span className="offline">Reconnecting…</span>}
          {nav}
        </div>
        {strip}
        {sound}
        <div className="court-idle">
          {match ? (
            <>
              <p className="idle-title">Match finished</p>
              <p>
                {teamLabel(match, 0)} v {teamLabel(match, 1)}
              </p>
              <p className="idle-score">
                {state.ended === "walkover" ? "Walkover" : gameScores(match).join("  ")}
                {state.ended === "retired" && " ret."}
              </p>
              {!umpire && sheetHref && (
                <p>
                  <a href={sheetHref} target="_blank" rel="noreferrer">
                    Print the scoresheet
                  </a>
                </p>
              )}
              {undoLeft > 0 && (
                <p>
                  <button onClick={() => command({ type: "undoFinish" })}>Take back this result</button>
                </p>
              )}
            </>
          ) : (
            <p className="idle-title">No match on court {court}</p>
          )}
          {state.upNext ? (
            <div className="idle-next">
              <p className="muted">
                {state.upNext.suggested ? "Nothing is queued for this court. Next in order of play:" : "Up next on this court:"}
              </p>
              <p className="idle-upnext">{state.upNext.label}</p>
              {mainButton ?? <p className="muted">It will appear here when it is called to court.</p>}
            </div>
          ) : (
            (mainButton ?? (
              <p className="muted">
                {tournament
                  ? "No match is ready for this court. Send matches to it from the Matches tab."
                  : match
                    ? "Waiting for the next match."
                    : "Nothing is being scored."}
              </p>
            ))
          )}
          {umpire && error && <p className="import-error">{error}</p>}
        </div>
      </div>
    );
  }

  return (
    <div className="scoring-wrap" onClick={releaseFocus}>
      <Scoring
        match={match}
        connected={connected}
        send={(scoring) => command({ type: "score", command: scoring })}
        title={`Court ${court}`}
        strip={
          <>
            {strip ?? (error ? <div className="air-strip import-error">{error}</div> : null)}
            {matchStrip}
            {sound}
          </>
        }
        bar={nav}
        locked={state.stage === "warmup"}
        // At an interval the status line already says so; between games it names the winner.
        note={clock ? (clock.label === "Interval" ? clock.text : `Break ${clock.text}`) : undefined}
        action={mainButton}
      />
      {retiring && !over && (
        <div className="confirm-layer">
          <div className="confirm-box">
            <p className="confirm-match">Who retired?</p>
            <p className="muted">The match ends with the score as it stands and the other side wins.</p>
            <div className="buttons">
              {([0, 1] as Side[]).map((side) => (
                <button key={side} onClick={() => command({ type: "retire", winner: side === 0 ? 1 : 0 })}>
                  {teamLabel(match, side)} retired
                </button>
              ))}
            </div>
            <button className="plain" onClick={() => setRetiring(false)}>
              Back to scoring
            </button>
            <p className="muted">It can be taken back for 30 seconds afterwards.</p>
          </div>
        </div>
      )}
      {confirming && over && (
        <div className="confirm-layer">
          <div className="confirm-box">
            <p className="muted">Check the result before confirming</p>
            <p className="confirm-winner">{teamLabel(match, view!.winner!)} won</p>
            <p className="confirm-match">
              {teamLabel(match, 0)} v {teamLabel(match, 1)}
            </p>
            <p className="confirm-score">{gameScores(match).join("   ")}</p>
            <div className="buttons">
              <button className="go next-step" onClick={() => command({ type: "finish" })}>
                Confirm result
              </button>
              <button onClick={() => setConfirming(false)}>Back to scoring</button>
            </div>
            <p className="muted">It can be taken back for 30 seconds afterwards.</p>
          </div>
        </div>
      )}
    </div>
  );
}
