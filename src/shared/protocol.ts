// Messages exchanged over the WebSocket. A socket subscribes to one thing,
// chosen by its URL: /ws?doc=<tournament id>, /ws?doc=quick, or /ws?court=<n>.
import type { Command, Match } from "./scoring";
import type { TCommand, TMatch, Tournament } from "./tournament";

/** Sent to the app when it has a tournament or the quick match open. */
export type DocMessage =
  | { type: "tournament"; doc: Tournament }
  /** A change confined to one match, e.g. a point: far smaller than the whole tournament. */
  | { type: "match"; match: TMatch }
  | { type: "quick"; match: Match }
  | { type: "error"; message: string }
  | { type: "gone" };

/** Sent to a display: what is on its court right now, or null for nothing. */
export type CourtMessage = { type: "court"; match: Match | null };

export type AppMessage = { type: "tournament"; command: TCommand } | { type: "quick"; command: Command };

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

export const QUICK = "quick";
