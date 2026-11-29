// The whole backend: serves the app and display pages and the flags, owns
// all tournament data, and keeps every connected screen up to date.
import type { BunRequest, ServerWebSocket } from "bun";
import { networkInterfaces } from "node:os";
import app from "../web/app.html";
import display from "../web/display.html";
import {
  QUICK,
  type AppMessage,
  type CourtMessage,
  type DocMessage,
  type Info,
} from "../shared/protocol";
import { applyCommand, newMatch, type Match } from "../shared/scoring";
import { convertBwfDraw, type BwfPayload } from "../shared/bwf";
import {
  applyTournamentCommand,
  courtMatch,
  fillQualifiers,
  newTournament,
  toScoringMatch,
  type TCommand,
  type Tournament,
} from "../shared/tournament";
import {
  dataDir,
  deleteTournament,
  getSetting,
  listTournaments,
  loadTournament,
  saveTournament,
  setSetting,
} from "./db";
import { FLAGS } from "./flags.generated";
import { openAppWindow } from "./window";

const PORT = Number(process.env.PORT ?? 3001);
const APP = "badminton-scoreboard";
const production = process.env.NODE_ENV === "production";
const localUrl = `http://localhost:${PORT}`;
const shouldOpen = !process.argv.includes("--no-open");

type Subscription = { kind: "doc"; id: string } | { kind: "court"; court: number };
type Socket = ServerWebSocket<Subscription>;

// ------------------------------------------------------------------ state

/** Tournaments that have been opened since start-up. */
const open = new Map<string, Tournament>();
let quick: Match = getSetting<Match>("quick") ?? newMatch();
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

function courtPayload(court: number): string {
  let match: Match | null = null;
  if (active === QUICK) {
    if (court === 1) match = quick;
  } else {
    const doc = tournament(active);
    const onCourt = doc ? courtMatch(doc, court) : null;
    if (doc && onCourt) match = toScoringMatch(doc, onCourt);
  }
  return JSON.stringify({ type: "court", match } satisfies CourtMessage);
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

// --------------------------------------------------------------- handlers

function onAppMessage(ws: Socket, id: string, message: AppMessage): void {
  if (id === QUICK) {
    if (message.type !== "quick") return;
    const next = applyCommand(quick, message.command);
    if (next !== quick) {
      quick = next;
      setSetting("quick", quick);
    }
    setActive(QUICK);
    server.publish(`doc:${QUICK}`, encode({ type: "quick", match: quick }));
    refreshCourts();
    return;
  }

  if (message.type !== "tournament") return;
  if (!tournament(id)) return void ws.send(encode({ type: "gone" }));
  const error = applyToTournament(id, message.command);
  if (error) ws.send(encode({ type: "error", message: error }));
}

/** Applies a command, saves, and tells every screen. Returns an error message if it was refused. */
function applyToTournament(id: string, command: TCommand): string | undefined {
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
      "/display": display,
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
      const doc = url.searchParams.get("doc");
      const court = Math.trunc(Number(url.searchParams.get("court")));
      const data: Subscription | null = doc
        ? { kind: "doc", id: doc }
        : court >= 1 && court <= 32
          ? { kind: "court", court }
          : null;
      if (!data) return new Response("Bad subscription", { status: 400 });
      return srv.upgrade(req, { data }) ? undefined : new Response("Expected a WebSocket", { status: 400 });
    },
    websocket: {
      // The app sends a command and gets the result back on the same topic.
      publishToSelf: true,
      open(ws) {
        const sub = ws.data;
        if (sub.kind === "court") {
          if (!sentToCourt.has(sub.court)) sentToCourt.set(sub.court, courtPayload(sub.court));
          ws.subscribe(`court:${sub.court}`);
          ws.send(sentToCourt.get(sub.court)!);
          return;
        }
        ws.subscribe(`doc:${sub.id}`);
        if (sub.id === QUICK) {
          ws.send(encode({ type: "quick", match: quick }));
        } else {
          const doc = tournament(sub.id);
          ws.send(encode(doc ? { type: "tournament", doc } : { type: "gone" }));
          if (!doc) return;
        }
        setActive(sub.id);
      },
      message(ws, raw) {
        if (ws.data.kind !== "doc") return;
        let message: AppMessage;
        try {
          message = JSON.parse(String(raw));
        } catch {
          return;
        }
        if (message && typeof message === "object") onAppMessage(ws, ws.data.id, message);
      },
    },
  });
}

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

console.log("Badminton Scoreboard is running. Close this window to stop it.\n");
console.log(`  App             ${localUrl}`);
console.log(`  Court display   ${localUrl}/display?court=1`);
for (const address of lanAddresses()) {
  console.log(`\n  From other devices on this network: http://${address}:${PORT}`);
}
console.log(`\n  Data is saved in ${dataDir}`);

if (shouldOpen) openAppWindow(localUrl);
