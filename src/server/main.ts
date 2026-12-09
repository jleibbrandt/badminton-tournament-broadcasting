// The whole backend: serves the app and display pages and the flags, owns
// all tournament data, and keeps every connected screen up to date.
import type { BunRequest, ServerWebSocket } from "bun";
import { networkInterfaces } from "node:os";
import app from "../web/app.html";
import display from "../web/display.html";
import graphics from "../web/graphics.html";
import {
  QUICK,
  type AppMessage,
  type AppSettings,
  type CourtCommand,
  type CourtError,
  type CourtTime,
  DEFAULT_SETTINGS,
  type CourtMessage,
  type DocMessage,
  type Info,
  type QuickExtra,
  type QuickSheet,
  type MediaConfig,
  type VideoMessage,
} from "../shared/protocol";
import { applyCommand, deriveView, newMatch, type Match } from "../shared/scoring";
import { convertBwfDraw, type BwfPayload } from "../shared/bwf";
import {
  applyTournamentCommand,
  bracketAround,
  BUG_MODES,
  courtGraphics,
  courtMatch,
  officialsOf,
  entryName,
  fillQualifiers,
  nextForCourt,
  newTournament,
  resolvePanel,
  toScoringMatch,
  type BugMode,
  type Panel,
  type PanelView,
  type TCommand,
  type Tournament,
} from "../shared/tournament";
import {
  dataDir,
  deleteTournament,
  getSetting,
  listTournaments,
  loadPhoto,
  loadTournament,
  savePhoto,
  saveTournament,
  setSetting,
} from "./db";
import { FLAGS } from "./flags.generated";
import { audioDevices, ffmpegPath, Stream } from "./media";
import { cleanMedia } from "./mediaformat";
import { openAppWindow } from "./window";

const PORT = Number(process.env.PORT ?? 3001);
const APP = "badminton-scoreboard";
const production = process.env.NODE_ENV === "production";
const localUrl = `http://localhost:${PORT}`;
const shouldOpen = !process.argv.includes("--no-open");
// Started from its icon, the app is its window: closing the window stops it,
// the same as Quit. --keep-running leaves it going with no window open.
const quitWithWindow =
  (shouldOpen || process.argv.includes("--quit-with-window")) && !process.argv.includes("--keep-running");
/** How long the app waits for its window to come back (a reload, say) before stopping. */
const WINDOW_GRACE_MS = 5000;
const LOOPBACK = ["127.0.0.1", "::1", "::ffff:127.0.0.1"];

type Subscription =
  | { kind: "doc"; id: string }
  | { kind: "court"; court: number }
  | { kind: "video"; court: number }
  /** An app window open on this PC; it carries no messages, only its presence. */
  | { kind: "window" };
type Socket = ServerWebSocket<Subscription>;

// ------------------------------------------------------------------ state

/** Tournaments that have been opened since start-up. */
const open = new Map<string, Tournament>();
let quick: Match = getSetting<Match>("quick") ?? newMatch();

const MAX_COURTS = 32;
const validCourt = (value: unknown): number | null => {
  const court = Math.trunc(Number(value));
  return court >= 1 && court <= MAX_COURTS ? court : null;
};

function cleanSettings(input: Partial<AppSettings> | null): AppSettings {
  const courts = (Array.isArray(input?.broadcastCourts) ? input.broadcastCourts : [])
    .map(validCourt)
    .filter((court): court is number => court !== null);
  const unique = [...new Set(courts)].sort((a, b) => a - b).slice(0, 8);
  const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  const seconds = Math.trunc(Number(input?.resultSeconds));
  return {
    broadcastCourts: unique.length ? unique : [1],
    autoGraphics: flag(input?.autoGraphics, DEFAULT_SETTINGS.autoGraphics),
    resultSeconds: seconds >= 3 && seconds <= 300 ? seconds : DEFAULT_SETTINGS.resultSeconds,
    umpireCanStart: flag(input?.umpireCanStart, DEFAULT_SETTINGS.umpireCanStart),
    airInterval: flag(input?.airInterval, DEFAULT_SETTINGS.airInterval),
  };
}

let appSettings = cleanSettings(getSetting<AppSettings>("app"));
/** The court whose displays show the quick match. */
let quickCourt = validCourt(getSetting<number>("quickCourt")) ?? appSettings.broadcastCourts[0]!;
/** What the displays follow: the quick match, or the tournament last worked on. */
let active: string = getSetting<string>("active") ?? QUICK;

function tournament(id: string): Tournament | null {
  let doc = open.get(id) ?? null;
  if (!doc) {
    doc = loadTournament(id);
    if (doc) {
      // Catches up tournaments saved before qualifiers were carried into main draws.
      if (fillQualifiers(doc)) saveTournament(doc);
      open.set(id, doc);
    }
  }
  return doc;
}

/** The quick match's own graphics; a tournament keeps its courts' graphics itself. */
interface QuickGraphics {
  bug: BugMode;
  panel: "versus" | "result" | null;
}
let quickGraphics: QuickGraphics = { bug: "score", panel: null, ...(getSetting<Partial<QuickGraphics>>("quickGraphics") ?? {}) };

let quickLastActionAt: number | null = null;

const blankExtra = (): QuickExtra => ({
  officials: { umpire: "", serviceJudge: "", lineJudges: "", shuttles: 0 },
  retired: null,
  startedAt: null,
  finishedAt: null,
});
/** The quick match's scoresheet details; they start afresh with each new match. */
let quickExtra: QuickExtra = { ...blankExtra(), ...(getSetting<Partial<QuickExtra>>("quickExtra") ?? {}) };

function setQuickExtra(next: QuickExtra): void {
  quickExtra = next;
  setSetting("quickExtra", quickExtra);
}

/** How long after a result is confirmed it can still be taken back from the court's own screens. */
const UNDO_MS = 30000;

function courtPayload(court: number): string {
  const common = { umpireCanStart: appSettings.umpireCanStart, airInterval: appSettings.airInterval };
  let message: CourtMessage = {
    type: "court",
    match: null,
    live: false,
    source: null,
    stage: "idle",
    upNext: null,
    finishedAt: null,
    lastActionAt: null,
    officials: null,
    ended: null,
    onShow: false,
    bug: "score",
    panel: null,
    ...common,
  };
  if (active === QUICK) {
    if (court === quickCourt) {
      const view = deriveView(quick);
      let panel: PanelView | null = null;
      if (quickGraphics.panel === "versus") panel = { kind: "versus", match: quick };
      else if (quickGraphics.panel === "result" && (view.winner ?? quickExtra.retired) !== null) {
        const retired = quickExtra.retired !== null;
        panel = { kind: "result", match: quick, winner: (quickExtra.retired ?? view.winner)!, walkover: false, retired };
      }
      const ended = quickExtra.retired !== null;
      const over = ended || view.phase === "matchOver";
      message = {
        ...message,
        match: quick,
        // A retirement ends the match; otherwise the quick match is always being scored.
        live: !ended,
        source: QUICK,
        stage: ended ? "idle" : "playing",
        finishedAt: ended ? quickExtra.finishedAt : null,
        officials: quickExtra.officials,
        ended: ended ? "retired" : null,
        onShow: !over || justEnded(quickExtra.finishedAt),
        lastActionAt: ended ? null : quickLastActionAt,
        bug: quickGraphics.bug,
        panel,
      };
    }
  } else {
    const doc = tournament(active);
    if (doc) {
      const onCourt = courtMatch(doc, court);
      const graphics = courtGraphics(doc, court);
      const live = onCourt?.status === "live";
      const next = live ? null : nextForCourt(doc, court);
      message = {
        ...message,
        match: onCourt ? toScoringMatch(doc, onCourt) : null,
        live,
        source: active,
        stage: live ? (onCourt!.warmup ? "warmup" : "playing") : "idle",
        upNext: next && {
          id: next.match.id,
          label: `${entryName(doc, next.match.sides[0])} v ${entryName(doc, next.match.sides[1])}`,
          suggested: next.suggested,
        },
        finishedAt: !live && onCourt && !onCourt.walkover ? onCourt.finishedAt : null,
        lastActionAt: (live && onCourt!.lastActionAt) || null,
        officials: onCourt ? officialsOf(onCourt) : null,
        ended: !onCourt || live ? null : onCourt.retired ? "retired" : onCourt.walkover ? "walkover" : null,
        onShow: live || (!!onCourt && justEnded(onCourt.finishedAt)),
        // In warm-up there is no score to show yet, only who is playing.
        bug: live && onCourt!.warmup && graphics.bug === "score" ? "names" : graphics.bug,
        panel: resolvePanel(doc, graphics.panel),
      };
    }
  }
  return JSON.stringify(message);
}

// ---- Graphics that put themselves on air as a match moves along ----

const autoTimers = new Map<number, ReturnType<typeof setTimeout>>();
/** How long the final score stays up before the result card replaces it. */
const RESULT_DELAY_MS = 5000;
/** Whether a match that ended at `finishedAt` is still on screen. After that
 *  a court shows nothing of it but the result card, and then nothing at all. */
const justEnded = (finishedAt: number | null | undefined): boolean =>
  !!finishedAt && Date.now() < finishedAt + RESULT_DELAY_MS;

function cancelAuto(court: number): void {
  clearTimeout(autoTimers.get(court));
  autoTimers.delete(court);
}

/** Called after a tournament command has been applied, with the match it was about. */
function autoGraphics(id: string, command: TCommand): void {
  // The score leaves the screen after the delay whether or not a card follows.
  if (command.t === "finish" || command.t === "retire") setTimeout(refreshCourts, RESULT_DELAY_MS + 50);
  if (!appSettings.autoGraphics) return;
  if (!["start", "play", "finish", "retire", "unfinish"].includes(command.t) || !("matchId" in command)) return;
  const doc = tournament(id);
  const m = doc?.matches.find((x) => x.id === command.matchId);
  if (!doc || !m || m.court === null) return;
  const court = m.court;
  const panel = courtGraphics(doc, court).panel;
  const showing = (kind: Panel["kind"]) => panel?.kind === kind && "matchId" in panel && panel.matchId === m.id;
  const air = (next: Panel | null) => applyToTournament(id, { t: "graphics", court, panel: next }, false);
  cancelAuto(court);

  if (command.t === "start" && m.warmup) {
    // Called to court: the intro stays up through the warm-up.
    air({ kind: "versus", matchId: m.id });
  } else if (command.t === "play" && showing("versus")) {
    air(null);
  } else if (command.t === "unfinish" && showing("result")) {
    // Back to scoring: the result does not belong on air now.
    air(null);
  } else if (command.t === "finish" || command.t === "retire") {
    // The final score stays a moment, then the result card takes over for a
    // while, then the court's output is clear until the next match.
    const stillThis = (kind: "none" | "result") => {
      const now = tournament(id);
      const current = now && courtGraphics(now, court).panel;
      const match = now?.matches.find((x) => x.id === m.id);
      if (!now || match?.status !== "done") return false;
      // Someone may have changed the graphic meanwhile; leave theirs alone.
      return kind === "none" ? !current : current?.kind === "result" && current.matchId === m.id;
    };
    autoTimers.set(
      court,
      setTimeout(() => {
        autoTimers.delete(court);
        if (!stillThis("none")) return;
        air({ kind: "result", matchId: m.id });
        autoTimers.set(
          court,
          setTimeout(() => {
            autoTimers.delete(court);
            if (stillThis("result")) air(null);
          }, appSettings.resultSeconds * 1000),
        );
      }, RESULT_DELAY_MS),
    );
  }
}

/** The quick match's result card: the same sequence as a tournament match's. */
let quickResultFor = "";
function quickAutoResult(): void {
  const over = quickExtra.retired !== null || deriveView(quick).phase === "matchOver";
  const key = over ? `${quick.id}:${quickExtra.finishedAt}` : "";
  if (key === quickResultFor) return;
  quickResultFor = key;
  cancelAuto(quickCourt);
  const show = (panel: QuickGraphics["panel"]) => {
    quickGraphics = { ...quickGraphics, panel };
    setSetting("quickGraphics", quickGraphics);
    refreshCourts();
  };
  if (!over) {
    // Back to scoring, or a new match: its result card has no place on air.
    if (quickGraphics.panel === "result") show(null);
    return;
  }
  const court = quickCourt;
  // The score leaves the screen after the delay whether or not a card follows.
  setTimeout(refreshCourts, RESULT_DELAY_MS + 50);
  if (!appSettings.autoGraphics) return;
  autoTimers.set(
    court,
    setTimeout(() => {
      autoTimers.delete(court);
      if (quickResultFor !== key || quickGraphics.panel !== null) return;
      show("result");
      autoTimers.set(
        court,
        setTimeout(() => {
          autoTimers.delete(court);
          if (quickResultFor === key && quickGraphics.panel === "result") show(null);
        }, appSettings.resultSeconds * 1000),
      );
    }, RESULT_DELAY_MS),
  );
}

/** A command from a court's control panel or umpire tablet. Returns an error to show, if any. */
function onCourtCommand(court: number, command: CourtCommand): string | undefined {
  if (active === QUICK) {
    if (court !== quickCourt) return "There is no match on this court.";
    if (command.type === "score") {
      if (quickExtra.retired !== null) return "This match has ended.";
      const next = applyCommand(quick, command.command);
      if (next === quick) return;
      setQuick(next);
    } else if (command.type === "officials") {
      const text = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);
      const officials = { ...quickExtra.officials };
      if (command.umpire !== undefined) officials.umpire = text(command.umpire, 60);
      if (command.serviceJudge !== undefined) officials.serviceJudge = text(command.serviceJudge, 60);
      if (command.lineJudges !== undefined) officials.lineJudges = text(command.lineJudges, 160);
      if (command.shuttles !== undefined) officials.shuttles = Math.max(0, Math.min(99, Math.trunc(Number(command.shuttles)) || 0));
      setQuickExtra({ ...quickExtra, officials });
    } else if (command.type === "retire") {
      if (command.winner !== 0 && command.winner !== 1) return "Choose who retired.";
      if (quickExtra.retired !== null || deriveView(quick).phase === "matchOver") return "This match is already over.";
      setQuickExtra({ ...quickExtra, retired: command.winner, finishedAt: Date.now() });
    } else if (command.type === "undoFinish") {
      if (quickExtra.retired === null) return "There is no result to take back.";
      setQuickExtra({ ...quickExtra, retired: null, finishedAt: null });
    } else if (command.type === "graphics") {
      const next = { ...quickGraphics };
      if (command.bug && BUG_MODES.includes(command.bug)) next.bug = command.bug;
      if (command.panel === null || command.panel === "versus") next.panel = command.panel;
      else if (command.panel === "result") {
        if (deriveView(quick).phase !== "matchOver" && quickExtra.retired === null) return "The match has no result yet.";
        next.panel = "result";
      } else if (command.panel === "bracket" || command.panel === "next") return "A quick match has no draw or queue.";
      quickGraphics = next;
      setSetting("quickGraphics", quickGraphics);
    } else {
      return;
    }
    server.publish(`doc:${QUICK}`, encode({ type: "quick", match: quick, court: quickCourt }));
    refreshCourts();
    if (command.type !== "graphics") quickAutoResult();
    return;
  }

  const doc = tournament(active);
  if (!doc) return "There is no match on this court.";
  const onCourt = courtMatch(doc, court);
  if (command.type === "graphics") {
    // A graphic chosen by hand overrides whatever the automatic sequence had planned.
    cancelAuto(court);
    let panel: Panel | null | undefined;
    if (command.panel === null) panel = null;
    else if (command.panel === "next") {
      const next = nextForCourt(doc, court);
      if (!next) return "No match is waiting for this court.";
      panel = { kind: "next", matchId: next.match.id };
    } else if (command.panel) {
      if (!onCourt) return "There is no match on this court.";
      panel = command.panel === "bracket" ? bracketAround(doc, onCourt) : { kind: command.panel, matchId: onCourt.id };
    }
    return applyToTournament(active, { t: "graphics", court, bug: command.bug, panel });
  }
  if (command.type === "call") {
    if (onCourt?.status === "live") return "This court already has a match on it.";
    const next = nextForCourt(doc, court);
    if (!next) return "No match is ready for this court.";
    // A suggested match has no court yet: give it this one first.
    if (next.suggested) {
      const error = applyToTournament(active, { t: "assign", matchIds: [next.match.id], court });
      if (error) return error;
    }
    return applyToTournament(active, { t: "start", matchId: next.match.id });
  }
  if (command.type === "undoFinish") {
    if (!onCourt || onCourt.status !== "done") return "There is no result to take back.";
    return applyToTournament(active, { t: "unfinish", matchId: onCourt.id });
  }
  if (!onCourt || onCourt.status !== "live") return "No match is being scored on this court.";
  if (command.type === "play") return applyToTournament(active, { t: "play", matchId: onCourt.id });
  if (command.type === "score") {
    const scoring = command.command;
    if (scoring.t === "details" || scoring.t === "newMatch") return;
    return applyToTournament(active, { t: "score", matchId: onCourt.id, command: scoring });
  }
  if (command.type === "finish") return applyToTournament(active, { t: "finish", matchId: onCourt.id });
  if (command.type === "retire") return applyToTournament(active, { t: "retire", matchId: onCourt.id, winner: command.winner });
  if (command.type === "officials") {
    const { type: _, ...details } = command;
    return applyToTournament(active, { ...details, t: "officials", matchId: onCourt.id });
  }
}

/** Replaces the quick match, noting when it changed and who has played. */
function setQuick(next: Match): void {
  const now = Date.now();
  if (next.id !== quick.id) {
    rememberPlayers(next);
    setQuickExtra(blankExtra());
  } else {
    // Play starts with the first action and ends when the last point is in.
    const over = deriveView(next).phase === "matchOver";
    const startedAt = next.actions.length === 0 ? null : (quickExtra.startedAt ?? now);
    const finishedAt = over ? (quickExtra.finishedAt ?? now) : null;
    if (startedAt !== quickExtra.startedAt || finishedAt !== quickExtra.finishedAt) {
      setQuickExtra({ ...quickExtra, startedAt, finishedAt });
    }
  }
  quick = next;
  quickLastActionAt = now;
  setSetting("quick", quick);
}

/** Names typed for quick matches, most recent first, offered again next time. */
let recentPlayers: { name: string; country: string }[] = getSetting<{ name: string; country: string }[]>("recentPlayers") ?? [];

function rememberPlayers(match: Match): void {
  const fresh = match.config.teams.flat().filter((p) => p.name).map((p) => ({ name: p.name, country: p.country }));
  if (!fresh.length) return;
  const names = new Set(fresh.map((p) => p.name.toLowerCase()));
  recentPlayers = [...fresh, ...recentPlayers.filter((p) => !names.has(p.name.toLowerCase()))].slice(0, 60);
  setSetting("recentPlayers", recentPlayers);
}

/** Last payload sent per court, so displays only hear about real changes. */
const sentToCourt = new Map<number, string>();

function refreshCourts(): void {
  for (const court of sentToCourt.keys()) {
    const payload = courtPayload(court);
    if (payload !== sentToCourt.get(court)) {
      sentToCourt.set(court, payload);
      server.publish(`court:${court}`, payload);
    }
  }
}

function setActive(id: string): void {
  if (active === id) return;
  active = id;
  setSetting("active", id);
  refreshCourts();
}

const encode = (message: DocMessage): string => JSON.stringify(message);

// ------------------------------------------------------------------ video

const streams = new Map<number, Stream>();
const videoHello = (stream: Stream): string =>
  JSON.stringify({ type: "video", codecs: stream.codecs, gainDb: stream.config.audioGainDb } satisfies VideoMessage);

/** The experimental video feed for a court, created on first use. */
function videoStream(court: number): Stream {
  let stream = streams.get(court);
  if (!stream) {
    const created: Stream = new Stream(court, {
      // A new header means a new stream: displays start over from it.
      init: () => {
        server.publish(`video:${court}`, videoHello(created));
        if (created.init) server.publish(`video:${court}`, created.init);
      },
      fragment: (data) => void server.publish(`video:${court}`, data),
      status: () => {},
      gain: () =>
        void server.publish(`video:${court}`, JSON.stringify({ type: "gain", gainDb: created.config.audioGainDb } satisfies VideoMessage)),
    });
    stream = created;
    streams.set(court, stream);
  }
  return stream;
}

const courtParam = (value: string): number | null => validCourt(value);

// --------------------------------------------------------------- handlers

function onAppMessage(ws: Socket, id: string, message: AppMessage): void {
  if (id === QUICK) {
    if (message.type === "quickCourt") {
      const court = validCourt(message.court);
      if (!court) return;
      quickCourt = court;
      setSetting("quickCourt", court);
    } else if (message.type === "quick") {
      const next = applyCommand(quick, message.command);
      if (next !== quick) setQuick(next);
    } else {
      return;
    }
    setActive(QUICK);
    server.publish(`doc:${QUICK}`, encode({ type: "quick", match: quick, court: quickCourt }));
    refreshCourts();
    quickAutoResult();
    return;
  }

  if (message.type !== "tournament") return;
  if (!tournament(id)) return void ws.send(encode({ type: "gone" }));
  const error = applyToTournament(id, message.command);
  if (error) ws.send(encode({ type: "error", message: error }));
}

/** Applies a command, saves, and tells every screen. Returns an error message if it was refused.
 *  `auto` is false for the automatic graphics' own commands, so they do not trigger themselves. */
function applyToTournament(id: string, command: TCommand, auto = true): string | undefined {
  const doc = tournament(id);
  if (!doc) return "Tournament not found.";
  const outcome = applyTournamentCommand(doc, command);
  if (outcome.error) return outcome.error;
  if (outcome.doc === doc) return;

  open.set(id, outcome.doc);
  saveTournament(outcome.doc);
  setActive(id);
  const changed = outcome.matchId && outcome.doc.matches.find((m) => m.id === outcome.matchId);
  server.publish(
    `doc:${id}`,
    encode(changed ? { type: "match", match: changed } : { type: "tournament", doc: outcome.doc }),
  );
  refreshCourts();
  if (auto) autoGraphics(id, command);
}

/** Imports draws that the browser button read from a BWF tournament page. */
function importFromBwf(id: string, body: BwfPayload & { format?: string }): Response {
  if (!tournament(id)) return Response.json({ error: "Tournament not found." }, { status: 404 });
  const imported: string[] = [];
  const skipped: string[] = [];
  for (const draw of Array.isArray(body.draws) ? body.draws : []) {
    if (!draw?.info) continue;
    const converted = convertBwfDraw(String(body.id ?? ""), draw.info, draw.data ?? {}, body.format ?? "3x21");
    if ("skipped" in converted) {
      skipped.push(converted.skipped);
      continue;
    }
    const error = applyToTournament(id, converted.command);
    if (error) skipped.push(error);
    else imported.push(converted.command.name);
  }
  return Response.json({ imported, skipped });
}

function lanAddresses(): string[] {
  return Object.values(networkInterfaces())
    .flat()
    .filter((n) => n && n.family === "IPv4" && !n.internal)
    .map((n) => n!.address);
}

// A second launch (double-clicking the icon again) should bring the app
// window back up rather than start a competing server.
async function alreadyRunning(): Promise<boolean> {
  try {
    const response = await fetch(`http://127.0.0.1:${PORT}/api/info`, { signal: AbortSignal.timeout(500) });
    return ((await response.json()) as { app?: string }).app === APP;
  } catch {
    return false;
  }
}

if (await alreadyRunning()) {
  console.log(`Already running at ${localUrl}`);
  if (shouldOpen) openAppWindow(localUrl);
  process.exit(0);
}

function start() {
  return Bun.serve<Subscription>({
    port: PORT,
    hostname: "0.0.0.0",
    development: !production,
    routes: {
      "/": app,
      // The same app; it shows only the scoring screen when opened at this address.
      "/umpire": app,
      "/display": display,
      "/graphics": graphics,
      "/api/photos": {
        // The app shrinks a portrait before sending it, so this stays small.
        POST: async (req: Request) => {
          const type = req.headers.get("content-type") ?? "";
          if (!/^image\/(jpeg|png|webp)$/.test(type)) return Response.json({ error: "Not an image." }, { status: 415 });
          const data = new Uint8Array(await req.arrayBuffer());
          if (data.length === 0 || data.length > 2_000_000) {
            return Response.json({ error: "The image is too large." }, { status: 413 });
          }
          return Response.json({ id: savePhoto(type, data) });
        },
      },
      "/photos/:id": (req: BunRequest<"/photos/:id">) => {
        const photo = loadPhoto(req.params.id);
        if (!photo) return new Response("Not found", { status: 404 });
        return new Response(photo.data as unknown as BodyInit, {
          headers: { "Content-Type": photo.type, "Cache-Control": "public, max-age=31536000, immutable" },
        });
      },
      // Stops the app. Only from this PC: the Quit button on the home screen.
      "/api/quit": {
        POST: (req: Request) => {
          const from = server.requestIP(req)?.address ?? "";
          if (!LOOPBACK.includes(from)) {
            return Response.json({ error: "The app can only be stopped from the PC it runs on." }, { status: 403 });
          }
          setTimeout(() => process.exit(0), 200);
          return Response.json({ ok: true });
        },
      },
      "/api/info": () =>
        Response.json({
          app: APP,
          port: PORT,
          addresses: lanAddresses(),
          flags: Object.keys(FLAGS),
          active,
        } satisfies Info),
      "/api/tournaments": {
        GET: () => Response.json(listTournaments()),
        POST: async (req: Request) => {
          const body = (await req.json().catch(() => ({}))) as { name?: string };
          const doc = newTournament(body.name ?? "");
          open.set(doc.id, doc);
          saveTournament(doc);
          return Response.json({ id: doc.id });
        },
      },
      "/api/tournaments/:id": {
        DELETE: (req: BunRequest<"/api/tournaments/:id">) => {
          const id = req.params.id;
          deleteTournament(id);
          open.delete(id);
          server.publish(`doc:${id}`, encode({ type: "gone" }));
          if (active === id) setActive(QUICK);
          return new Response(null, { status: 204 });
        },
      },
      "/api/tournaments/:id/import-bwf": {
        POST: async (req: BunRequest<"/api/tournaments/:id/import-bwf">) =>
          importFromBwf(req.params.id, (await req.json().catch(() => ({}))) as BwfPayload),
      },
      "/api/settings": {
        GET: () => Response.json(appSettings),
        PUT: async (req: Request) => {
          appSettings = cleanSettings((await req.json().catch(() => null)) as Partial<AppSettings> | null);
          setSetting("app", appSettings);
          refreshCourts();
          // The quick match follows the broadcast courts if its own court is no longer one.
          if (!appSettings.broadcastCourts.includes(quickCourt)) {
            quickCourt = appSettings.broadcastCourts[0]!;
            setSetting("quickCourt", quickCourt);
            server.publish(`doc:${QUICK}`, encode({ type: "quick", match: quick, court: quickCourt }));
            refreshCourts();
          }
          return Response.json(appSettings);
        },
      },
      "/api/recent-players": () => Response.json(recentPlayers),
      "/api/quick": () => Response.json({ ...quickExtra, match: quick, court: quickCourt } satisfies QuickSheet),
      "/api/media-devices": async () => Response.json(await audioDevices()),
      // Read several times a second by the level meter while a feed's settings are open.
      "/api/media-level/:court": (req: BunRequest<"/api/media-level/:court">) => {
        const court = courtParam(req.params.court);
        return Response.json(court ? (streams.get(court)?.level ?? null) : null);
      },
      "/api/media/:court": {
        GET: (req: BunRequest<"/api/media/:court">) => {
          const court = courtParam(req.params.court);
          if (!court) return new Response("No such court", { status: 404 });
          const stream = videoStream(court);
          return Response.json({ config: stream.config, status: stream.status, ffmpeg: !!ffmpegPath() });
        },
        PUT: async (req: BunRequest<"/api/media/:court">) => {
          const court = courtParam(req.params.court);
          if (!court) return new Response("No such court", { status: 404 });
          const stream = videoStream(court);
          stream.apply(cleanMedia((await req.json().catch(() => ({}))) as Partial<MediaConfig>));
          return Response.json({ config: stream.config, status: stream.status, ffmpeg: !!ffmpegPath() });
        },
      },
      "/flags/:code": (req: BunRequest<"/flags/:code">) => {
        const svg = FLAGS[req.params.code.replace(/\.svg$/, "")];
        if (!svg) return new Response("Not found", { status: 404 });
        return new Response(svg, {
          headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" },
        });
      },
    },
    fetch(req, srv) {
      const url = new URL(req.url);
      if (url.pathname !== "/ws") return new Response("Not found", { status: 404 });
      if (url.searchParams.has("window")) {
        if (!LOOPBACK.includes(srv.requestIP(req)?.address ?? "")) return new Response("Not this PC", { status: 403 });
        return srv.upgrade(req, { data: { kind: "window" } }) ? undefined : new Response("Expected a WebSocket", { status: 400 });
      }
      const doc = url.searchParams.get("doc");
      const court = courtParam(url.searchParams.get("court") ?? "");
      const video = courtParam(url.searchParams.get("video") ?? "");
      const data: Subscription | null = doc
        ? { kind: "doc", id: doc }
        : court
          ? { kind: "court", court }
          : video
            ? { kind: "video", court: video }
            : null;
      if (!data) return new Response("Bad subscription", { status: 400 });
      return srv.upgrade(req, { data }) ? undefined : new Response("Expected a WebSocket", { status: 400 });
    },
    websocket: {
      // The app sends a command and gets the result back on the same topic.
      publishToSelf: true,
      open(ws) {
        const sub = ws.data;
        if (sub.kind === "window") {
          windows++;
          clearTimeout(windowGone);
          return;
        }
        if (sub.kind === "video") {
          const stream = videoStream(sub.court);
          ws.subscribe(`video:${sub.court}`);
          ws.send(videoHello(stream));
          // The header now; the next fragment to arrive starts on a keyframe.
          if (stream.init) ws.send(stream.init);
          return;
        }
        if (sub.kind === "court") {
          if (!sentToCourt.has(sub.court)) sentToCourt.set(sub.court, courtPayload(sub.court));
          ws.subscribe(`court:${sub.court}`);
          ws.send(JSON.stringify({ type: "time", now: Date.now() } satisfies CourtTime));
          ws.send(sentToCourt.get(sub.court)!);
          return;
        }
        ws.subscribe(`doc:${sub.id}`);
        if (sub.id === QUICK) {
          ws.send(encode({ type: "quick", match: quick, court: quickCourt }));
        } else {
          const doc = tournament(sub.id);
          ws.send(encode(doc ? { type: "tournament", doc } : { type: "gone" }));
          if (!doc) return;
        }
        setActive(sub.id);
      },
      close(ws) {
        if (ws.data.kind !== "window") return;
        windows--;
        if (windows > 0 || !quitWithWindow) return;
        // The last window has closed. Unless one comes back shortly, stop.
        clearTimeout(windowGone);
        windowGone = setTimeout(() => windows === 0 && process.exit(0), WINDOW_GRACE_MS);
      },
      message(ws, raw) {
        if (ws.data.kind === "video" || ws.data.kind === "window") return;
        let message: unknown;
        try {
          message = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (!message || typeof message !== "object") return;
        if (ws.data.kind === "doc") {
          onAppMessage(ws, ws.data.id, message as AppMessage);
        } else {
          const error = onCourtCommand(ws.data.court, message as CourtCommand);
          if (error) ws.send(JSON.stringify({ type: "error", message: error } satisfies CourtError));
        }
      },
    },
  });
}

/** App windows open on this PC, and the timer that stops the app once there are none. */
let windows = 0;
let windowGone: ReturnType<typeof setTimeout> | undefined;

let server: ReturnType<typeof start>;
try {
  server = start();
} catch (error) {
  if ((error as { code?: string }).code === "EADDRINUSE") {
    console.error(`Port ${PORT} is in use by another program. Close it, or set the PORT environment variable.`);
    if (process.platform === "win32") await Bun.sleep(15000); // keep the window open long enough to read
    process.exit(1);
  }
  throw error;
}

// Bring back any video feeds that were on, and keep their status lines fresh.
for (let court = 1; court <= MAX_COURTS; court++) {
  if (getSetting<Partial<MediaConfig>>(`media:${court}`)?.enabled) videoStream(court);
}
setInterval(() => streams.forEach((stream) => stream.measure()), 5000);
for (const signal of ["exit", "SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    streams.forEach((stream) => stream.stop());
    if (signal !== "exit") process.exit(0);
  });
}

console.log(
  quitWithWindow
    ? "Badminton Scoreboard is running. Closing its window stops it.\n"
    : "Badminton Scoreboard is running. Use Quit on its home screen to stop it.\n",
);
console.log(`  App             ${localUrl}`);
console.log(`  Court display   ${localUrl}/display?court=1`);
for (const address of lanAddresses()) {
  console.log(`\n  From other devices on this network: http://${address}:${PORT}`);
}
console.log(`\n  Data is saved in ${dataDir}`);

if (shouldOpen) openAppWindow(localUrl);
