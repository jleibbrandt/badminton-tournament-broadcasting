// Messages exchanged over the WebSocket. A socket subscribes to one thing,
// chosen by its URL: /ws?doc=<tournament id>, /ws?doc=quick, or /ws?court=<n>.
import type { Command, Match, Side } from "./scoring";
import type { BugMode, Officials, PanelView, TCommand, TMatch, Tournament } from "./tournament";

/** Sent to the app when it has a tournament or the quick match open. */
export type DocMessage =
  | { type: "tournament"; doc: Tournament }
  /** A change confined to one match, e.g. a point: far smaller than the whole tournament. */
  | { type: "match"; match: TMatch }
  /** The quick match, and the court whose displays show it. */
  | { type: "quick"; match: Match; court: number }
  | { type: "error"; message: string }
  | { type: "gone" };

/** Sent to a display: what is on its court right now, or null for nothing. */
export type CourtMessage = {
  type: "court";
  match: Match | null;
  /** True while `match` is being scored, as opposed to a finished one still on show. */
  live: boolean;
  /** Where the match comes from: "quick", a tournament's id, or null when there is none. */
  source: string | null;
  /** Where the court is in a match: nothing live, called to court and warming up, or in play. */
  stage: CourtStage;
  /** The match to put on next, when the court is idle: from its queue, or a suggestion. */
  upNext: { id: string; label: string; suggested: boolean } | null;
  /** When the match on show had its result confirmed (server time), while that can be taken back. */
  finishedAt: number | null;
  /** When the score last changed (server time), for timing intervals. */
  lastActionAt: number | null;
  /** False once a finished match has had its moment: the broadcast output then
   *  shows nothing of it (but a result card, while one is on air) until the next match. */
  onShow: boolean;
  /** Scoresheet details of a match: officials and shuttles used. */
  officials: Officials | null;
  /** How the match on show ended, when it was not played to a finish. */
  ended: "retired" | "walkover" | null;
  /** Whether an umpire's tablet may call the next match to court. */
  umpireCanStart: boolean;
  /** Whether the interval countdown is shown on air. */
  airInterval: boolean;
  /** How much the score bug shows (the graphics page honours this). */
  bug: BugMode;
  /** The full-screen graphic on air, if any. */
  panel: PanelView | null;
};

/** A graphic chosen from a court's control panel. It always concerns the
 *  match on that court: its intro, its result, or the bracket around it. */
export type CourtPanel = "versus" | "result" | "bracket" | "next";
export type CourtStage = "idle" | "warmup" | "playing";

/** Sent once when a court socket opens, so a screen whose clock is wrong can
 *  still count an interval down correctly. */
export type CourtTime = { type: "time"; now: number };

/** Sent on a /ws?court=<n> socket by a control panel or an umpire's tablet. */
export type CourtCommand =
  | { type: "score"; command: Command }
  /** Calls the next match (see `upNext`) to this court; it goes live in warm-up. */
  | { type: "call" }
  /** Ends the warm-up and starts play. */
  | { type: "play" }
  /** Confirms the result of a finished tournament match. */
  | { type: "finish" }
  /** Takes back the result just confirmed. */
  | { type: "undoFinish" }
  /** Ends the match because the other side retired; `winner` is who goes through. */
  | { type: "retire"; winner: Side }
  /** Changes the scoresheet details of the match on court. */
  | ({ type: "officials" } & Partial<Officials>)
  | { type: "graphics"; bug?: BugMode; panel?: CourtPanel | null };

/** A court command that could not be carried out. */
export type CourtError = { type: "error"; message: string };

export type AppMessage =
  | { type: "tournament"; command: TCommand }
  | { type: "quick"; command: Command }
  | { type: "quickCourt"; court: number };

/** Settings for this PC as a whole, not for any one tournament. */
export interface AppSettings {
  /** The courts that are broadcast, e.g. [3, 4]: the ones with graphics and video feeds. */
  broadcastCourts: number[];
  /** Put graphics on air by themselves as a match moves along: the intro while
   *  players warm up, and the result shortly after it is confirmed. */
  autoGraphics: boolean;
  /** How long an automatic result stays up. */
  resultSeconds: number;
  /** Whether an umpire's tablet may call the next match to court. */
  umpireCanStart: boolean;
  /** Whether the interval countdown is shown on air. */
  airInterval: boolean;
}

export const DEFAULT_SETTINGS: AppSettings = {
  broadcastCourts: [1],
  autoGraphics: true,
  resultSeconds: 20,
  umpireCanStart: true,
  airInterval: true,
};

export interface TournamentSummary {
  id: string;
  name: string;
  updatedAt: number;
}

export interface Info {
  app: string;
  port: number;
  addresses: string[];
  flags: string[];
  /** The tournament last worked on, or "quick". */
  active: string;
}

/** Settings for a court's experimental video feed. */
export interface MediaConfig {
  enabled: boolean;
  /** Anything FFmpeg can open, usually rtsp://…; "test" gives a test card. */
  camera: string;
  /** "copy" passes the camera's H.264 through untouched; "encode" re-encodes it. */
  video: "copy" | "encode";
  /** Used when re-encoding. */
  bitrateKbps: number;
  /** Where the sound comes from. */
  audio: "camera" | "device" | "none";
  /** The microphone's name, when audio is "device". */
  audioDevice: string;
  /** How long to hold the microphone back so it lines up with the picture. */
  audioDelayMs: number;
  /** How much louder (or, below zero, quieter) to make the sound, in decibels. */
  audioGainDb: number;
}

/** How loud a feed's sound is right now, after the gain, in decibels below
 *  full scale (0 is the loudest there is). Null when there is no sound to measure. */
export type AudioLevel = {
  /** The loudest moment of the last third of a second. */
  peak: number;
  /** The loudest moment of the last twenty seconds: quiet spells between rallies do not count as silence. */
  heard: number;
  /** Whether it hit the top in the last five seconds. */
  clipped: boolean;
} | null;

export interface MediaStatus {
  state: "off" | "starting" | "live" | "error";
  message: string;
}

/** Sent on a /ws?video=<court> socket before the stream's binary pieces:
 *  the header follows as one binary message, then each fragment as another.
 *  `codecs` is null when there is no stream to show. */
export type VideoMessage =
  | { type: "video"; codecs: string | null; gainDb: number }
  /** The gain changed; it is applied where the feed is played, so nothing restarts. */
  | { type: "gain"; gainDb: number };

/** What a quick match keeps besides its score, for the scoresheet. */
export interface QuickExtra {
  officials: Officials;
  /** The side that won because the other retired, or null. */
  retired: Side | null;
  startedAt: number | null;
  finishedAt: number | null;
}

/** GET /api/quick: everything the quick match's scoresheet needs. */
export interface QuickSheet extends QuickExtra {
  match: Match;
  court: number;
}

export const QUICK = "quick";
