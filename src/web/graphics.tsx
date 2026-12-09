// The full broadcast graphics output for one court (?court=, default 1).
// Added once in OBS as a browser source the size of the whole picture
// (e.g. 1920x1080, transparent). What is on air is chosen in the app's
// Broadcast tab: the score bug, and one full-screen graphic at a time.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import type { CourtMessage, CourtTime, VideoMessage } from "../shared/protocol";
import { deriveView, type Match, type Player, type Side } from "../shared/scoring";
import type { BracketSide, PanelView } from "../shared/tournament";
import { matchCaption, ScoreBug } from "./Bug";
import { useBreakClock } from "./clock";
import { useSocket } from "./socket";

const params = new URLSearchParams(location.search);
const court = Math.max(1, Math.trunc(Number(params.get("court"))) || 1);
/** ?preview=1 gives the page a backdrop, for looking at the graphics in a browser tab. */
const preview = params.get("preview") === "1";
/** How long a graphic takes to fade out; matches the CSS. */
const OUT_MS = 500;

function Flags({ players }: { players: Player[] }) {
  const codes = [...new Set(players.map((p) => p.country).filter(Boolean))];
  return (
    <span className="g-flags">
      {codes.map((code) => (
        <img key={code} src={`/flags/${code}.svg`} alt="" />
      ))}
    </span>
  );
}

/** One side of a match card: portraits when there are any, then flag and names. */
function CardSide({ players, side, winner }: { players: Player[]; side: Side; winner?: boolean }) {
  const photos = players.filter((p) => p.photo);
  return (
    <div className={`card-side side-${side}${winner ? " winner" : ""}`}>
      {photos.length > 0 && (
        <div className="portraits">
          {photos.map((p) => (
            <img key={p.photo} src={`/photos/${p.photo}`} alt="" />
          ))}
        </div>
      )}
      <Flags players={players} />
      <div className="card-names">
        {players.map((p, i) => (
          <span key={i}>{p.name || " "}</span>
        ))}
      </div>
    </div>
  );
}

/** `heading` replaces the usual caption, e.g. "Coming up next on court 3". */
function Versus({ match, heading }: { match: Match; heading?: string }) {
  return (
    <div className="card">
      <div className="card-caption">{heading ? `${heading} \u2013 ${matchCaption(match)}` : matchCaption(match)}</div>
      <div className="card-body">
        <CardSide players={match.config.teams[0]} side={0} />
        <div className="card-middle">
          <span className="vs">VS</span>
        </div>
        <CardSide players={match.config.teams[1]} side={1} />
      </div>
    </div>
  );
}

function Result({ view }: { view: Extract<PanelView, { kind: "result" }> }) {
  const { match, winner, walkover, retired } = view;
  const games = deriveView(match).games.filter((g) => g.score[0] + g.score[1] > 0);
  return (
    <div className="card">
      <div className="card-caption">{matchCaption(match)}</div>
      <div className="card-body">
        <CardSide players={match.config.teams[0]} side={0} winner={winner === 0} />
        <div className="card-middle">
          {walkover ? (
            <span className="vs">Walkover</span>
          ) : (
            <div className="card-games">
              {games.map((g, i) => (
                <div key={i} className="card-game">
                  <span className={g.score[0] > g.score[1] ? "won" : undefined}>{g.score[0]}</span>
                  <span className={g.score[1] > g.score[0] ? "won" : undefined}>{g.score[1]}</span>
                </div>
              ))}
              {retired && <span className="card-note">Retired</span>}
            </div>
          )}
        </div>
        <CardSide players={match.config.teams[1]} side={1} winner={winner === 1} />
      </div>
    </div>
  );
}

// The bracket's measurements in vw, mirroring graphics.css, so a name can be
// sized to the room its column really has. [normal, compact]
const BRACKET = {
  panel: [90, 95],
  padding: [2, 1.4],
  gap: [2.4, 1.6],
  font: [1.05, 0.8],
  sidePadding: [1, 0.75],
  sideGap: [0.6, 0.4],
};
/** Average width of a capital letter in this typeface, as a share of the
 *  font size: [regular, bold]. A winner's name is bold, so a little wider. */
const LETTER = [0.53, 0.58];

/** A shorter form of a name for a tight space: the family name, which draws
 *  imported from BWF write in capitals ("Arnaud MERKLE" gives "MERKLE"). */
function shortName(name: string): string {
  return name
    .split(" / ")
    .map((player) => {
      const words = player.trim().split(/\s+/);
      const family = words.filter((w) => w.length > 1 && w === w.toUpperCase() && /[A-Z]/.test(w));
      return (family.length ? family : words.slice(-1)).join(" ");
    })
    .join(" / ");
}

/** Chooses how to show a name so that it is never cut off: full size if it
 *  fits, otherwise smaller, and for a very long one the family name instead. */
function fitName(side: BracketSide, columns: number, compact: boolean): { text: string; scale: number } {
  const i = compact ? 1 : 0;
  const font = BRACKET.font[i]!;
  const column = (BRACKET.panel[i]! - 2 * BRACKET.padding[i]! - (columns - 1) * BRACKET.gap[i]!) / columns;
  const flags = Math.max(1, side.flags.length) * 1.5 * font + (side.flags.length - 1) * 0.3 * font;
  // Each game score sits in its own cell, flush with the right edge.
  const scores = side.scores.length * 1.8 * font;
  const seed = side.seed !== null ? 2.4 * font : 0;
  const room = column - BRACKET.sidePadding[i]! - flags - 2 * BRACKET.sideGap[i]! - scores - seed - 0.5;
  const letter = LETTER[side.won ? 1 : 0]!;
  const scaleFor = (text: string) => Math.min(1, room / (Math.max(1, text.length) * letter * font));

  const full = scaleFor(side.name);
  if (full >= 0.78) return { text: side.name, scale: full };
  const short = shortName(side.name);
  if (short.length < side.name.length) return { text: short, scale: Math.max(0.68, scaleFor(short)) };
  return { text: side.name, scale: Math.max(0.68, full) };
}

function BracketLine({ side, columns, compact }: { side: BracketSide; columns: number; compact: boolean }) {
  const name = fitName(side, columns, compact);
  const box = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  // The size above is an estimate from the letter count. Once the name is on
  // the page it is measured for real, and shrunk if it still overflows.
  useLayoutEffect(() => {
    if (!box.current || !text.current) return;
    text.current.style.fontSize = `${name.scale}em`;
    const over = box.current.scrollWidth / box.current.clientWidth;
    if (over > 1) text.current.style.fontSize = `${(name.scale / over) * 0.98}em`;
  }, [name.text, name.scale, side.scores.length, side.seed, side.won, columns, compact]);
  return (
    <div className={`bk-side${side.won ? " won" : ""}${side.name ? "" : " empty"}`}>
      <span className="g-flags">
        {side.flags.map((code) => (
          <img key={code} src={`/flags/${code}.svg`} alt="" />
        ))}
      </span>
      <span className="bk-name" ref={box}>
        <span ref={text}>{name.text || "\u00a0"}</span>
        {side.seed !== null && <span className="bk-seed"> [{side.seed}]</span>}
      </span>
      <span className="bk-scores">
        {side.scores.map((score, i) => (
          <span key={i}>{score}</span>
        ))}
      </span>
    </div>
  );
}

function Bracket({ view }: { view: Extract<PanelView, { kind: "bracket" }> }) {
  const columns = view.rounds.length;
  // The caption is "tournament – event – part"; the event is the headline.
  const [tournament, ...rest] = view.title.split(" \u2013 ");
  return (
    <div className={view.compact ? "bracket-panel compact" : "bracket-panel"}>
      <div className="bk-head">
        <span className="bk-event">{rest.join(" \u2013 ") || tournament}</span>
        {rest.length > 0 && <span className="bk-tournament">{tournament}</span>}
      </div>
      <div className="bk-rounds">
        {view.rounds.map((round, r) => (
          <div key={round.name} className="bk-round">
            <div className="bk-round-name">{round.name}</div>
            {/* Each match sits in a slot of equal height, so the lines that join
                a pair of matches to the next round meet exactly between them. */}
            <div className="bk-matches">
              {round.matches.map((m, i) => {
                const decided = m.sides[0].won || m.sides[1].won;
                const waiting = !m.sides[0].name && !m.sides[1].name;
                const joins = r < columns - 1 && round.matches.length > 1;
                return (
                  <div key={i} className={`bk-slot${joins ? " joins" : ""}${r > 0 ? " joined" : ""}`}>
                    <div
                      className={`bk-match${m.live ? " live" : ""}${decided ? " decided" : ""}${waiting ? " waiting" : ""}`}
                    >
                      {m.live && <span className="bk-live">Live</span>}
                      <BracketLine side={m.sides[0]} columns={columns} compact={view.compact} />
                      <BracketLine side={m.sides[1]} columns={columns} compact={view.compact} />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function PanelContent({ view }: { view: PanelView }) {
  if (view.kind === "versus") return <Versus match={view.match} />;
  if (view.kind === "next") {
    return <Versus match={view.match} heading={view.court ? `Up next on court ${view.court}` : "Up next"} />;
  }
  if (view.kind === "result") return <Result view={view} />;
  return <Bracket view={view} />;
}

/** Fades between graphics. When what is on air changes to something else,
 *  the old graphic fades out first and the new one then fades in; while the
 *  same graphic stays up (same `key`), its contents just update in place. */
function useFade<T>(value: T | null, key: string): { shown: T | null; shownKey: string; leaving: boolean } {
  const [current, setCurrent] = useState<{ value: T | null; key: string }>({ value, key });
  const changed = key !== current.key;
  useEffect(() => {
    if (!changed) return;
    // Nothing is showing: no fade-out to wait for.
    if (!current.value) {
      setCurrent({ value, key });
      return;
    }
    const timer = setTimeout(() => setCurrent({ value, key }), OUT_MS);
    return () => clearTimeout(timer);
  }, [key, changed]);
  return {
    // The same graphic, updated: show the newest data straight away.
    shown: changed ? current.value : value,
    shownKey: current.key,
    leaving: changed && !!current.value,
  };
}

/** What makes a graphic "the same one": its kind and what it is about. */
function panelKey(view: PanelView | null): string {
  if (!view) return "";
  return view.kind === "bracket" ? `bracket:${view.title}` : `${view.kind}:${view.match.id}`;
}

/** The experimental camera feed, behind the graphics. The server sends a
 *  fragmented MP4 stream over a WebSocket: a text message naming the codec,
 *  the stream header, then fragments, which are fed to the video element. */
function VideoLayer() {
  const ref = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    const video = ref.current!;
    let closed = false;
    let socket: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let source: MediaSource | null = null;
    let buffer: SourceBuffer | null = null;
    let queue: ArrayBuffer[] = [];
    let objectUrl = "";

    const reset = () => {
      queue = [];
      buffer = null;
      source = null;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = "";
      video.classList.remove("on");
      video.removeAttribute("src");
      video.load();
    };

    // Feeds the next piece in, and when idle drops what has already been shown.
    const pump = () => {
      if (!buffer || buffer.updating) return;
      const next = queue.shift();
      try {
        if (next) buffer.appendBuffer(next);
        else if (video.buffered.length && video.currentTime - video.buffered.start(0) > 12) {
          buffer.remove(video.buffered.start(0), video.currentTime - 6);
        }
      } catch (error) {
        // Out of room, or the stream changed under us: start again from the next header.
        console.warn("Video feed restarted:", error);
        reset();
      }
    };

    const begin = (codecs: string) => {
      reset();
      const type = `video/mp4; codecs="${codecs}"`;
      if (!("MediaSource" in window) || !MediaSource.isTypeSupported(type)) {
        console.warn(`This browser cannot play ${type}`);
        return;
      }
      const mine = new MediaSource();
      source = mine;
      objectUrl = URL.createObjectURL(mine);
      video.src = objectUrl;
      mine.addEventListener("sourceopen", () => {
        if (source !== mine) return;
        buffer = mine.addSourceBuffer(type);
        buffer.mode = "segments";
        buffer.addEventListener("updateend", pump);
        pump();
      });
    };

    const connect = () => {
      const scheme = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${scheme}://${location.host}/ws?video=${court}`);
      socket.binaryType = "arraybuffer";
      socket.onmessage = (event) => {
        if (typeof event.data === "string") {
          const message = JSON.parse(event.data) as VideoMessage;
          if (message.type !== "video") return;
          if (message.codecs) begin(message.codecs);
          else reset();
        } else if (source) {
          queue.push(event.data as ArrayBuffer);
          pump();
        }
      };
      socket.onclose = () => {
        reset();
        if (!closed) retry = setTimeout(connect, 1000);
      };
      socket.onerror = () => socket?.close();
    };
    connect();

    // Keep playing close to the newest picture, and catch up if we fall behind.
    const watch = setInterval(() => {
      const ranges = video.buffered;
      if (!ranges.length) return;
      const start = ranges.start(0);
      const end = ranges.end(ranges.length - 1);
      if (video.currentTime < start || end - video.currentTime > 3) video.currentTime = Math.max(start, end - 0.4);
      if (video.paused) {
        video.play().catch(() => {
          // An ordinary browser will not start sound unasked; OBS will.
          video.muted = true;
          video.play().catch(() => {});
        });
      }
      video.classList.add("on");
    }, 500);

    return () => {
      closed = true;
      clearTimeout(retry);
      clearInterval(watch);
      socket?.close();
      reset();
    };
  }, []);

  return <video ref={ref} className="feed" playsInline />;
}

function Graphics() {
  const [state, setState] = useState<CourtMessage | null>(null);
  const [offset, setOffset] = useState(0);
  useSocket<CourtMessage | CourtTime, never>(`court=${court}`, (message) => {
    if (message.type === "court") setState(message);
    else if (message.type === "time") setOffset(message.now - Date.now());
  });
  // The interval countdown, shown under the bug when the PC's settings ask for it.
  const clock = useBreakClock(state?.live && state.airInterval ? state.match : null, state?.lastActionAt ?? null, offset);

  // The bug steps aside while a full-screen graphic is up.
  const bugMatch = state && state.onShow && state.bug !== "off" && !state.panel ? state.match : null;
  const namesOnly = state?.bug === "names";
  const bug = useFade(bugMatch, bugMatch ? `${bugMatch.id}:${namesOnly}` : "");
  const panel = useFade(state?.panel ?? null, panelKey(state?.panel ?? null));

  return (
    <div className={preview ? "frame preview" : "frame"}>
      <VideoLayer />
      {bug.shown && (
        <div key={bug.shownKey} className={bug.leaving ? "bug-slot out" : "bug-slot"}>
          <ScoreBug
            match={bug.shown}
            namesOnly={bug.shownKey.endsWith(":true")}
            tag={clock && clock.seconds > 0 ? `${clock.label} ${clock.text}` : undefined}
          />
        </div>
      )}
      {panel.shown && (
        <div key={panel.shownKey} className={`panel-slot kind-${panel.shown.kind}${panel.leaving ? " out" : ""}`}>
          <PanelContent view={panel.shown} />
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Graphics />);
