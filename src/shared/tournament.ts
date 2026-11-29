// Tournament model: players, events, entries, draws, the match schedule and
// results. Like scoring.ts this is pure: every change is a command applied to
// a tournament, returning the new tournament or an error to show the operator.
import {
  applyCommand,
  deriveView,
  EVENT_NAMES,
  FORMATS,
  formatKey,
  isDoubles,
  type Action,
  type EventType,
  type Format,
  type Match,
  type Side,
} from "./scoring";

export interface TPlayer {
  id: string;
  name: string;
  country: string;
}

export interface Entry {
  id: string;
  /** Player ids: one for singles, two for doubles. */
  players: string[];
  seed: number | null;
  /** Set on a place held for a qualifier, e.g. "Qualification - Q2". It stays
   *  after the qualifier is known, so the place can be handed back if needed. */
  placeholder?: string;
}

export type DrawType = "knockout" | "roundrobin";

export interface TEvent {
  id: string;
  name: string;
  type: EventType;
  format: Format;
  /** Null until the draw is made. Entries can only be edited before that. */
  draw: DrawType | null;
  entries: Entry[];
  /** Where an imported draw came from, so importing it again replaces it. */
  source?: string;
}

export type MatchStatus = "scheduled" | "live" | "done";

export interface TMatch {
  id: string;
  eventId: string;
  /** 1-based round number within the event. */
  round: number;
  /** Position within the round; in a knockout, match i feeds match floor(i/2) of the next round. */
  index: number;
  /** Round name supplied by an imported draw; otherwise worked out from the bracket. */
  label?: string;
  /** Entry ids. Null means not yet known (or the empty side of a bye). */
  sides: [string | null, string | null];
  bye: boolean;
  court: number | null;
  /** Free text, e.g. "10:30". */
  time: string;
  status: MatchStatus;
  actions: Action[];
  winner: Side | null;
  walkover: boolean;
  /** Game scores, filled in when the match is finished. */
  scores: [number, number][];
  finishedAt: number | null;
}

export interface Tournament {
  id: string;
  name: string;
  courts: number;
  players: TPlayer[];
  events: TEvent[];
  matches: TMatch[];
}

export type TCommand =
  | { t: "tournament"; name: string; courts: number }
  | { t: "addPlayers"; players: { name: string; country: string }[] }
  | { t: "updatePlayer"; id: string; name: string; country: string }
  | { t: "removePlayer"; id: string }
  | { t: "addEvent"; name: string; type: EventType; format: string }
  | { t: "updateEvent"; id: string; name: string; format: string }
  | { t: "removeEvent"; id: string }
  | { t: "addEntry"; eventId: string; players: string[]; seed: number | null }
  | { t: "updateEntry"; eventId: string; id: string; seed: number | null }
  | { t: "removeEntry"; eventId: string; id: string }
  | { t: "draw"; eventId: string; type: DrawType }
  | { t: "clearDraw"; eventId: string }
  | ImportDraw
  | { t: "schedule"; matchId: string; court: number | null; time: string }
  | { t: "start"; matchId: string }
  | { t: "score"; matchId: string; command: Action | { t: "undo" } }
  | { t: "finish"; matchId: string }
  | { t: "result"; matchId: string; scores: [number, number][] }
  | { t: "walkover"; matchId: string; winner: Side }
  | { t: "reopen"; matchId: string };

/** One position in the first round of an imported bracket; null is a bye. */
export type ImportSlot = {
  players: { name: string; country: string }[];
  seed: number | null;
  /** The label of a place held for a qualifier; `players` is then one stand-in with that name. */
  placeholder?: string;
} | null;

/** Creates an event with a ready-made knockout bracket, e.g. one published elsewhere. */
export interface ImportDraw {
  t: "importDraw";
  source: string;
  name: string;
  type: EventType;
  format: string;
  /** Rounds in order. A qualifying draw simply stops before a final. */
  rounds: { label: string; matches: number }[];
  /** Two per first-round match, in bracket order. */
  slots: ImportSlot[];
}

export interface Outcome {
  doc: Tournament;
  /** Set when the command was refused; `doc` is then the unchanged input. */
  error?: string;
  /** Set when only this one match changed, so it can be sent on its own. */
  matchId?: string;
}

export interface Env {
  random: () => number;
  now: () => number;
}

const defaultEnv: Env = { random: Math.random, now: Date.now };

const newId = (): string => crypto.randomUUID().slice(0, 8);
const text = (value: unknown, max: number): string => String(value ?? "").trim().slice(0, max);
const country = (value: unknown): string =>
  String(value ?? "").toLowerCase().replace(/[^a-z-]/g, "").slice(0, 8);

export function newTournament(name: string): Tournament {
  return { id: newId(), name: text(name, 80) || "Tournament", courts: 1, players: [], events: [], matches: [] };
}

// ---------------------------------------------------------------- lookups

export function playerName(doc: Tournament, playerId: string): string {
  return doc.players.find((p) => p.id === playerId)?.name ?? "?";
}

export function findEntry(doc: Tournament, entryId: string | null): Entry | undefined {
  if (!entryId) return undefined;
  for (const event of doc.events) {
    const entry = event.entries.find((e) => e.id === entryId);
    if (entry) return entry;
  }
  return undefined;
}

export function entryName(doc: Tournament, entryId: string | null): string {
  const entry = findEntry(doc, entryId);
  return entry ? entry.players.map((id) => playerName(doc, id)).join(" / ") : "";
}

export function eventMatches(doc: Tournament, eventId: string): TMatch[] {
  return doc.matches
    .filter((m) => m.eventId === eventId)
    .sort((a, b) => a.round - b.round || a.index - b.index);
}

export function roundName(doc: Tournament, match: TMatch): string {
  if (match.label) return match.label;
  const event = doc.events.find((e) => e.id === match.eventId);
  if (event?.draw !== "knockout") return `Round ${match.round}`;
  const inRound = doc.matches.filter((m) => m.eventId === match.eventId && m.round === match.round).length;
  if (inRound === 1) return "Final";
  if (inRound === 2) return "Semi-final";
  if (inRound === 4) return "Quarter-final";
  return `Round of ${inRound * 2}`;
}

/** The match in the form the scoring engine and the display understand. */
export function toScoringMatch(doc: Tournament, match: TMatch): Match {
  const event = doc.events.find((e) => e.id === match.eventId)!;
  const size = isDoubles(event.type) ? 2 : 1;
  const team = (entryId: string | null) => {
    const ids = findEntry(doc, entryId)?.players ?? [];
    return Array.from({ length: size }, (_, i) => {
      const player = doc.players.find((p) => p.id === ids[i]);
      return { name: player?.name ?? "", country: player?.country ?? "" };
    });
  };
  return {
    id: match.id,
    config: {
      title: doc.name,
      round: `${event.name === EVENT_NAMES[event.type] ? "" : event.name + " "}${roundName(doc, match)}`.trim(),
      event: event.type,
      format: event.format,
      teams: [team(match.sides[0]), team(match.sides[1])],
    },
    actions: match.actions,
  };
}

/** What a court's display should show: the live match, otherwise the match
 *  that finished there most recently (so the final score stays up). */
export function courtMatch(doc: Tournament, court: number): TMatch | null {
  const onCourt = doc.matches.filter((m) => m.court === court && !m.bye);
  const live = onCourt.find((m) => m.status === "live");
  if (live) return live;
  const finished = onCourt
    .filter((m) => m.status === "done" && m.actions.length > 0)
    .sort((a, b) => (b.finishedAt ?? 0) - (a.finishedAt ?? 0));
  return finished[0] ?? null;
}

export interface Standing {
  entryId: string;
  played: number;
  won: number;
  lost: number;
  gamesFor: number;
  gamesAgainst: number;
  pointsFor: number;
  pointsAgainst: number;
}

/** Round-robin table, ordered by wins, then game difference, then point difference. */
export function standings(doc: Tournament, eventId: string): Standing[] {
  const event = doc.events.find((e) => e.id === eventId);
  if (!event) return [];
  const table = new Map<string, Standing>(
    event.entries.map((e) => [
      e.id,
      { entryId: e.id, played: 0, won: 0, lost: 0, gamesFor: 0, gamesAgainst: 0, pointsFor: 0, pointsAgainst: 0 },
    ]),
  );
  for (const match of doc.matches) {
    if (match.eventId !== eventId || match.status !== "done" || match.winner === null) continue;
    for (const side of [0, 1] as Side[]) {
      const row = table.get(match.sides[side] ?? "");
      if (!row) continue;
      const opp = side === 0 ? 1 : 0;
      row.played++;
      if (match.winner === side) row.won++;
      else row.lost++;
      for (const game of match.scores) {
        row.pointsFor += game[side];
        row.pointsAgainst += game[opp];
        if (game[side] > game[opp]) row.gamesFor++;
        else if (game[opp] > game[side]) row.gamesAgainst++;
      }
    }
  }
  return [...table.values()].sort(
    (a, b) =>
      b.won - a.won ||
      b.gamesFor - b.gamesAgainst - (a.gamesFor - a.gamesAgainst) ||
      b.pointsFor - b.pointsAgainst - (a.pointsFor - a.pointsAgainst),
  );
}

// ------------------------------------------------------------- qualifiers

/** Qualifying events are recognised by name, e.g. "MS - Qualification". */
export function isQualifying(event: TEvent): boolean {
  return /qualif/i.test(event.name);
}

/** The label of the qualifier place an entry holds, if it is one. */
function placeholderOf(doc: Tournament, entry: Entry): string | undefined {
  if (entry.placeholder) return entry.placeholder;
  if (entry.players.length !== 1) return undefined;
  const name = playerName(doc, entry.players[0]!);
  return /qualif/i.test(name) && /Q\s*\d+\s*$/i.test(name) ? name : undefined;
}

/** True while the place is still waiting for its qualifier. */
function isWaiting(doc: Tournament, entry: Entry): boolean {
  const label = placeholderOf(doc, entry);
  return !!label && entry.players.length === 1 && playerName(doc, entry.players[0]!) === label;
}

const qualifierNumber = (label: string): number => Number(label.match(/Q\s*(\d+)\s*$/i)?.[1] ?? 0);

/** The main draw a qualifying event feeds: same discipline, preferring one imported from the same tournament. */
function mainEventFor(doc: Tournament, qualifying: TEvent): TEvent | undefined {
  const candidates = doc.events.filter(
    (e) => e.type === qualifying.type && !isQualifying(e) && e.entries.some((en) => placeholderOf(doc, en)),
  );
  const origin = qualifying.source?.split(":").slice(0, 2).join(":");
  return candidates.find((e) => origin && e.source?.startsWith(origin + ":")) ?? candidates[0];
}

/** The matches whose winners qualify: the last round of a qualifying knockout. */
function qualifyingFinals(doc: Tournament, event: TEvent): TMatch[] {
  const matches = doc.matches.filter((m) => m.eventId === event.id);
  const last = Math.max(0, ...matches.map((m) => m.round));
  return matches.filter((m) => m.round === last);
}

function dropUnusedPlayer(doc: Tournament, playerId: string): void {
  if (!doc.events.some((e) => e.entries.some((en) => en.players.includes(playerId)))) {
    doc.players = doc.players.filter((p) => p.id !== playerId);
  }
}

/** Puts the winners of finished qualifying matches into the main-draw places
 *  held for them: the winner of the nth last-round qualifying match takes
 *  "Q<n>". Changes `doc` in place and reports whether anything changed. */
export function fillQualifiers(doc: Tournament): boolean {
  let changed = false;
  for (const event of doc.events) {
    if (!isQualifying(event) || event.draw !== "knockout") continue;
    const main = mainEventFor(doc, event);
    if (!main) continue;
    for (const match of qualifyingFinals(doc, event)) {
      if (match.status !== "done" || match.winner === null) continue;
      const winner = findEntry(doc, match.sides[match.winner]);
      const place = main.entries.find(
        (e) => isWaiting(doc, e) && qualifierNumber(placeholderOf(doc, e)!) === match.index + 1,
      );
      if (!winner || !place) continue;
      const standIn = place.players[0]!;
      place.placeholder = placeholderOf(doc, place);
      place.players = [...winner.players];
      dropUnusedPlayer(doc, standIn);
      changed = true;
    }
  }
  return changed;
}

// ------------------------------------------------------------------ draws

/** Seed positions for a bracket of the given size, e.g. 8 -> 1,8,4,5,2,7,3,6,
 *  so that the top seeds can only meet in the latest possible round. */
export function bracketOrder(size: number): number[] {
  let order = [1];
  while (order.length < size) {
    const n = order.length * 2;
    order = order.flatMap((seed) => [seed, n + 1 - seed]);
  }
  return order;
}

function blankMatch(eventId: string, round: number, index: number, sides: [string | null, string | null]): TMatch {
  return {
    id: newId(),
    eventId,
    round,
    index,
    sides,
    bye: false,
    court: null,
    time: "",
    status: "scheduled",
    actions: [],
    winner: null,
    walkover: false,
    scores: [],
    finishedAt: null,
  };
}

function shuffled<T>(items: T[], random: () => number): T[] {
  const result = [...items];
  for (let i = result.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [result[i], result[j]] = [result[j]!, result[i]!];
  }
  return result;
}

function knockoutMatches(event: TEvent, random: () => number): TMatch[] {
  const seeded = event.entries.filter((e) => e.seed !== null).sort((a, b) => a.seed! - b.seed!);
  const ranked = [...seeded, ...shuffled(event.entries.filter((e) => e.seed === null), random)];
  let size = 2;
  while (size < ranked.length) size *= 2;
  // Ranks beyond the number of entries are byes, so byes fall to the top seeds.
  const slots = bracketOrder(size).map((rank) => ranked[rank - 1]?.id ?? null);

  const matches: TMatch[] = [];
  for (let round = 1, count = size / 2; count >= 1; round++, count /= 2) {
    for (let i = 0; i < count; i++) {
      const sides: [string | null, string | null] = round === 1 ? [slots[2 * i]!, slots[2 * i + 1]!] : [null, null];
      matches.push(blankMatch(event.id, round, i, sides));
    }
  }
  settleByes(matches);
  return matches;
}

/** First-round matches with only one side are byes: that side goes straight through. */
function settleByes(matches: TMatch[]): void {
  for (const match of matches.filter((m) => m.round === 1)) {
    const present = match.sides.filter(Boolean).length;
    if (present === 1) {
      match.bye = true;
      match.status = "done";
      match.winner = match.sides[0] ? 0 : 1;
      advance(matches, match);
    }
  }
}

function roundRobinMatches(event: TEvent): TMatch[] {
  // Circle method: fix the first entry and rotate the rest each round.
  const ids: (string | null)[] = event.entries.map((e) => e.id);
  if (ids.length % 2 === 1) ids.push(null);
  const n = ids.length;
  const matches: TMatch[] = [];
  for (let round = 1; round < n; round++) {
    let index = 0;
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i]!;
      const b = ids[n - 1 - i]!;
      if (a && b) matches.push(blankMatch(event.id, round, index++, [a, b]));
    }
    ids.splice(1, 0, ids.pop()!);
  }
  return matches;
}

/** In a knockout, moves a finished match's winner into the next round. */
function advance(matches: TMatch[], match: TMatch): void {
  if (match.winner === null) return;
  const next = nextMatch(matches, match);
  if (next) next.sides[match.index % 2] = match.sides[match.winner];
}

function nextMatch(matches: TMatch[], match: TMatch): TMatch | undefined {
  return matches.find(
    (m) => m.eventId === match.eventId && m.round === match.round + 1 && m.index === Math.floor(match.index / 2),
  );
}

// --------------------------------------------------------------- commands

function scoresToActions(scores: [number, number][]): Action[] {
  return scores.flatMap((score, i): Action[] =>
    i === 0 ? [{ t: "score", score }] : [{ t: "nextGame" }, { t: "score", score }],
  );
}

export function applyTournamentCommand(input: Tournament, command: TCommand, env: Env = defaultEnv): Outcome {
  const refuse = (error: string): Outcome => ({ doc: input, error });
  // Work on a copy so a refused command can never leave a half-applied change.
  const doc: Tournament = structuredClone(input);
  const done = (matchId?: string): Outcome => ({ doc, matchId });

  const event = (id: string) => doc.events.find((e) => e.id === id);
  const match = (id: string) => doc.matches.find((m) => m.id === id);
  const started = (eventId: string) =>
    doc.matches.some((m) => m.eventId === eventId && !m.bye && (m.status !== "scheduled" || m.actions.length > 0));
  const isKnockout = (m: TMatch) => event(m.eventId)?.draw === "knockout";

  const complete = (m: TMatch, winner: Side, scores: [number, number][], walkover: boolean) => {
    m.status = "done";
    m.winner = winner;
    m.scores = scores;
    m.walkover = walkover;
    m.finishedAt = env.now();
    if (isKnockout(m)) advance(doc.matches, m);
    fillQualifiers(doc);
  };

  switch (command.t) {
    case "tournament": {
      const courts = Math.max(1, Math.min(32, Math.trunc(Number(command.courts)) || 1));
      if (doc.matches.some((m) => m.status === "live" && (m.court ?? 0) > courts)) {
        return refuse("A match is live on a court you are removing.");
      }
      doc.name = text(command.name, 80) || doc.name;
      doc.courts = courts;
      for (const m of doc.matches) if ((m.court ?? 0) > courts) m.court = null;
      return done();
    }

    case "addPlayers": {
      for (const p of Array.isArray(command.players) ? command.players : []) {
        const name = text(p?.name, 60);
        if (name) doc.players.push({ id: newId(), name, country: country(p?.country) });
      }
      return done();
    }
    case "updatePlayer": {
      const player = doc.players.find((p) => p.id === command.id);
      if (!player) return refuse("Player not found.");
      player.name = text(command.name, 60) || player.name;
      player.country = country(command.country);
      return done();
    }
    case "removePlayer": {
      if (doc.events.some((e) => e.entries.some((en) => en.players.includes(command.id)))) {
        return refuse("This player is entered in an event. Remove the entry first.");
      }
      doc.players = doc.players.filter((p) => p.id !== command.id);
      return done();
    }

    case "addEvent": {
      if (!(command.type in EVENT_NAMES)) return refuse("Unknown event type.");
      const format = FORMATS[command.format]?.format ?? FORMATS["3x21"]!.format;
      doc.events.push({
        id: newId(),
        name: text(command.name, 60) || EVENT_NAMES[command.type],
        type: command.type,
        format: { ...format },
        draw: null,
        entries: [],
      });
      return done();
    }
    case "updateEvent": {
      const ev = event(command.id);
      if (!ev) return refuse("Event not found.");
      const format = FORMATS[command.format]?.format;
      if (format && formatKey(format) !== formatKey(ev.format)) {
        if (started(ev.id)) return refuse("The scoring format cannot change once matches have been played.");
        ev.format = { ...format };
      }
      ev.name = text(command.name, 60) || ev.name;
      return done();
    }
    case "removeEvent": {
      if (doc.matches.some((m) => m.eventId === command.id && m.status === "live")) {
        return refuse("This event has a live match.");
      }
      doc.events = doc.events.filter((e) => e.id !== command.id);
      doc.matches = doc.matches.filter((m) => m.eventId !== command.id);
      return done();
    }

    case "addEntry": {
      const ev = event(command.eventId);
      if (!ev) return refuse("Event not found.");
      if (ev.draw) return refuse("The draw has been made. Clear the draw to change entries.");
      const need = isDoubles(ev.type) ? 2 : 1;
      const players = Array.isArray(command.players) ? command.players : [];
      if (players.length !== need || new Set(players).size !== need) {
        return refuse(need === 2 ? "Choose two different players." : "Choose a player.");
      }
      if (players.some((id) => !doc.players.some((p) => p.id === id))) return refuse("Player not found.");
      if (players.some((id) => ev.entries.some((en) => en.players.includes(id)))) {
        return refuse("That player is already entered in this event.");
      }
      ev.entries.push({ id: newId(), players, seed: cleanSeed(command.seed) });
      return done();
    }
    case "updateEntry": {
      const ev = event(command.eventId);
      const entry = ev?.entries.find((e) => e.id === command.id);
      if (!ev || !entry) return refuse("Entry not found.");
      if (ev.draw) return refuse("The draw has been made. Clear the draw to change seeds.");
      entry.seed = cleanSeed(command.seed);
      return done();
    }
    case "removeEntry": {
      const ev = event(command.eventId);
      if (!ev) return refuse("Event not found.");
      if (ev.draw) return refuse("The draw has been made. Clear the draw to change entries.");
      ev.entries = ev.entries.filter((e) => e.id !== command.id);
      return done();
    }

    case "draw": {
      const ev = event(command.eventId);
      if (!ev) return refuse("Event not found.");
      if (command.type !== "knockout" && command.type !== "roundrobin") return refuse("Unknown draw type.");
      if (ev.entries.length < 2) return refuse("At least two entries are needed to make a draw.");
      if (started(ev.id)) return refuse("Matches have already been played in this event.");
      doc.matches = doc.matches.filter((m) => m.eventId !== ev.id);
      ev.draw = command.type;
      doc.matches.push(...(command.type === "knockout" ? knockoutMatches(ev, env.random) : roundRobinMatches(ev)));
      return done();
    }
    case "clearDraw": {
      const ev = event(command.eventId);
      if (!ev) return refuse("Event not found.");
      if (started(ev.id)) return refuse("Matches have already been played in this event.");
      doc.matches = doc.matches.filter((m) => m.eventId !== ev.id);
      ev.draw = null;
      return done();
    }

    case "importDraw": {
      if (!(command.type in EVENT_NAMES)) return refuse("Unknown event type.");
      const rounds = (Array.isArray(command.rounds) ? command.rounds : []).filter((r) => r?.matches >= 1);
      const slots = Array.isArray(command.slots) ? command.slots : [];
      if (!rounds.length || slots.length !== rounds[0]!.matches * 2) return refuse("The draw is incomplete.");
      const need = isDoubles(command.type) ? 2 : 1;
      for (let i = 0; i < slots.length; i += 2) {
        if (!slots[i] && !slots[i + 1]) return refuse("The draw has a match with no players on either side.");
      }

      const previous = doc.events.find((e) => e.source && e.source === command.source);
      if (previous) {
        if (started(previous.id)) {
          return refuse(`${previous.name} was imported before and matches have been played, so it was left alone.`);
        }
        // Replace the earlier import, dropping players that only it used.
        const used = new Set(previous.entries.flatMap((e) => e.players));
        doc.events = doc.events.filter((e) => e.id !== previous.id);
        doc.matches = doc.matches.filter((m) => m.eventId !== previous.id);
        const stillUsed = new Set(doc.events.flatMap((e) => e.entries.flatMap((en) => en.players)));
        doc.players = doc.players.filter((p) => !used.has(p.id) || stillUsed.has(p.id));
      }

      const format = FORMATS[command.format]?.format ?? FORMATS["3x21"]!.format;
      const ev: TEvent = {
        id: newId(),
        name: text(command.name, 60) || EVENT_NAMES[command.type],
        type: command.type,
        format: { ...format },
        draw: "knockout",
        entries: [],
        source: text(command.source, 120),
      };
      const playerId = (input: { name: string; country: string }): string | null => {
        const name = text(input?.name, 60);
        if (!name) return null;
        const code = country(input?.country);
        let player = doc.players.find((p) => p.name === name && p.country === code);
        if (!player) {
          player = { id: newId(), name, country: code };
          doc.players.push(player);
        }
        return player.id;
      };
      const entryIds = slots.map((slot) => {
        const players = (slot?.players ?? []).slice(0, need).map(playerId).filter((id): id is string => !!id);
        if (!slot || players.length === 0) return null;
        const entry: Entry = { id: newId(), players, seed: cleanSeed(slot.seed) };
        if (slot.placeholder) entry.placeholder = text(slot.placeholder, 60);
        ev.entries.push(entry);
        return entry.id;
      });
      const matches: TMatch[] = [];
      rounds.forEach((round, r) => {
        for (let i = 0; i < round.matches; i++) {
          const sides: [string | null, string | null] = r === 0 ? [entryIds[2 * i]!, entryIds[2 * i + 1]!] : [null, null];
          matches.push({ ...blankMatch(ev.id, r + 1, i, sides), label: text(round.label, 40) || undefined });
        }
      });
      settleByes(matches);
      doc.events.push(ev);
      doc.matches.push(...matches);
      // Qualifying may already have been played when the main draw arrives.
      fillQualifiers(doc);
      return done();
    }

    case "schedule": {
      const m = match(command.matchId);
      if (!m) return refuse("Match not found.");
      const court = command.court === null ? null : Math.trunc(Number(command.court));
      if (court !== null && !(court >= 1 && court <= doc.courts)) return refuse("No such court.");
      if (m.status === "live" && court !== m.court) return refuse("Finish the match before moving it to another court.");
      m.court = court;
      m.time = text(command.time, 20);
      return done(m.id);
    }
    case "start": {
      const m = match(command.matchId);
      if (!m) return refuse("Match not found.");
      if (m.status !== "scheduled") return refuse("This match has already started.");
      if (!m.sides[0] || !m.sides[1]) return refuse("Both sides are not known yet.");
      if (m.court === null) return refuse("Choose a court first.");
      if (doc.matches.some((o) => o.status === "live" && o.court === m.court)) {
        return refuse(`Court ${m.court} already has a live match.`);
      }
      m.status = "live";
      return done(m.id);
    }
    case "score": {
      const m = match(command.matchId);
      if (!m) return refuse("Match not found.");
      if (m.status !== "live") return refuse("This match is not live.");
      const before = toScoringMatch(doc, m);
      const after = applyCommand(before, command.command);
      if (after === before) return { doc: input };
      m.actions = after.actions;
      return done(m.id);
    }
    case "finish": {
      const m = match(command.matchId);
      if (!m) return refuse("Match not found.");
      if (m.status !== "live") return refuse("This match is not live.");
      const view = deriveView(toScoringMatch(doc, m));
      if (view.phase !== "matchOver") return refuse("The match is not over yet.");
      complete(m, view.winner!, view.games.map((g) => g.score), false);
      return done();
    }
    case "result": {
      const m = match(command.matchId);
      if (!m) return refuse("Match not found.");
      if (m.status === "done") return refuse("This match already has a result. Reopen it to change it.");
      if (!m.sides[0] || !m.sides[1]) return refuse("Both sides are not known yet.");
      const scores = (Array.isArray(command.scores) ? command.scores : []).map(
        (s): [number, number] => [Math.trunc(Number(s?.[0])) || 0, Math.trunc(Number(s?.[1])) || 0],
      );
      const actions = scoresToActions(scores);
      const view = deriveView({ ...toScoringMatch(doc, m), actions });
      // Replaying must reproduce exactly the games typed in, and end the match.
      const replayed = view.games.map((g) => g.score);
      if (view.phase !== "matchOver" || JSON.stringify(replayed) !== JSON.stringify(scores)) {
        const { bestOf, points, cap } = toScoringMatch(doc, m).config.format;
        return refuse(
          `Those scores do not make a finished match. Enter both sides' score for each game played, e.g. 21–15 and 21–18. ` +
            `This event is best of ${bestOf} to ${points}, won by two clear points or at ${cap}.`,
        );
      }
      m.actions = actions;
      complete(m, view.winner!, replayed, false);
      return done();
    }
    case "walkover": {
      const m = match(command.matchId);
      if (!m) return refuse("Match not found.");
      if (m.status === "done") return refuse("This match already has a result.");
      if (!m.sides[0] || !m.sides[1]) return refuse("Both sides are not known yet.");
      if (command.winner !== 0 && command.winner !== 1) return refuse("Choose the winner.");
      m.actions = [];
      complete(m, command.winner, [], true);
      return done();
    }
    case "reopen": {
      const m = match(command.matchId);
      if (!m) return refuse("Match not found.");
      if (m.status !== "done" || m.bye) return refuse("Only a finished match can be reopened.");
      // A qualifier already placed in the main draw has to be taken back out.
      const ev = event(m.eventId);
      if (ev && isQualifying(ev) && m.winner !== null && qualifyingFinals(doc, ev).includes(m)) {
        const main = mainEventFor(doc, ev);
        const qualified = findEntry(doc, m.sides[m.winner]);
        const place = main?.entries.find(
          (e) =>
            e.placeholder &&
            !isWaiting(doc, e) &&
            qualifierNumber(e.placeholder) === m.index + 1 &&
            e.players.join() === qualified?.players.join(),
        );
        if (main && place) {
          const played = doc.matches.some(
            (o) => o.eventId === main.id && !o.bye && o.sides.includes(place.id) && (o.status !== "scheduled" || o.actions.length > 0),
          );
          if (played) return refuse("This qualifier has already played in the main draw.");
          const standIn: TPlayer = { id: newId(), name: place.placeholder!, country: "" };
          doc.players.push(standIn);
          place.players = [standIn.id];
        }
      }
      if (isKnockout(m)) {
        const next = nextMatch(doc.matches, m);
        if (next) {
          if (next.status !== "scheduled" || next.actions.length > 0) {
            return refuse("The winner's next match has already started.");
          }
          next.sides[m.index % 2] = null;
        }
      }
      m.status = "scheduled";
      m.winner = null;
      m.walkover = false;
      m.scores = [];
      m.finishedAt = null;
      return done();
    }
    default:
      return refuse("Unknown command.");
  }
}

function cleanSeed(seed: unknown): number | null {
  const n = Math.trunc(Number(seed));
  return seed === null || seed === "" || !Number.isFinite(n) || n < 1 ? null : Math.min(n, 999);
}
