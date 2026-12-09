// Experimental media server: brings a camera (and optionally a separate
// microphone) into the graphics page, so OBS only needs the one browser source.
//
// FFmpeg does the work. It reads the camera, optionally a microphone with a
// delay to line it up with the picture, and writes one fragmented MP4 stream.
// That stream is cut into its fragments here and pushed to the graphics page
// over a WebSocket, where the browser plays it with Media Source Extensions.
// Picture and sound travel in the same stream, so they stay in step.
import { getSetting, setSetting } from "./db";
import type { AudioLevel, MediaConfig, MediaStatus } from "../shared/protocol";
import { codecsOf, defaultMedia, ffmpegArgs, Fragmenter } from "./mediaformat";

const RESTART_MS = 3000;
/** A peak this close to full scale counts as clipping. */
const CLIP_DB = -0.5;
/** How far back the meter looks before calling a feed silent. */
const HEARD_MS = 20000;

export function ffmpegPath(): string | null {
  return process.env.FFMPEG_PATH || Bun.which("ffmpeg");
}

export function loadMedia(court: number): MediaConfig {
  return { ...defaultMedia, ...(getSetting<Partial<MediaConfig>>(`media:${court}`) ?? {}) };
}

async function eachChunk(stream: unknown, handle: (chunk: Uint8Array) => void): Promise<void> {
  const reader = (stream as ReadableStream<Uint8Array>).getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return;
    handle(value);
  }
}

/** One court's running stream. */
export class Stream {
  config: MediaConfig;
  status: MediaStatus = { state: "off", message: "" };
  init: Uint8Array | null = null;
  codecs: string | null = null;

  private proc: ReturnType<typeof Bun.spawn> | null = null;
  private restart: ReturnType<typeof setTimeout> | undefined;
  private generation = 0;
  private bytes = 0;
  private fragments = 0;
  private since = 0;
  /** Recent peak readings of the sound, newest last. */
  private peaks: { at: number; db: number }[] = [];

  /** How loud the sound going out is: what FFmpeg measured plus the gain. */
  get level(): AudioLevel {
    const now = Date.now();
    if (this.status.state !== "live" || this.config.audio === "none") return null;
    if (!this.peaks.some((p) => now - p.at < 2000)) return null;
    const gain = this.config.audioGainDb;
    const loudest = (ms: number) => {
      const db = Math.max(-Infinity, ...this.peaks.filter((p) => now - p.at < ms).map((p) => p.db)) + gain;
      return Number.isFinite(db) ? Math.max(-90, Math.round(db * 10) / 10) : -90;
    };
    return { peak: loudest(350), heard: loudest(HEARD_MS), clipped: loudest(5000) >= CLIP_DB };
  }

  private readLevel(line: string): boolean {
    const reading = line.match(/lavfi\.astats\.Overall\.(Peak|RMS)_level=(\S+)/);
    if (!reading) return /Parsed_ametadata/.test(line);
    const db = reading[2] === "-inf" ? -Infinity : Number(reading[2]);
    if (reading[1] === "Peak") {
      const now = Date.now();
      this.peaks.push({ at: now, db });
      while (this.peaks.length && now - this.peaks[0]!.at > HEARD_MS) this.peaks.shift();
    }
    return true;
  }

  constructor(
    readonly court: number,
    private events: { init: () => void; fragment: (data: Uint8Array) => void; status: () => void; gain: () => void },
  ) {
    this.config = loadMedia(court);
    if (this.config.enabled) this.start();
  }

  apply(config: MediaConfig): void {
    const withoutGain = (c: MediaConfig) => JSON.stringify({ ...c, audioGainDb: 0 });
    const onlyGain = withoutGain(config) === withoutGain(this.config);
    this.config = config;
    setSetting(`media:${this.court}`, config);
    // The gain is applied by whatever plays the feed: tell it, and leave FFmpeg running.
    if (onlyGain) return this.events.gain();
    this.stop();
    if (config.enabled) this.start();
    else this.setStatus("off", "");
  }

  stop(): void {
    this.generation++;
    clearTimeout(this.restart);
    this.proc?.kill();
    this.proc = null;
    this.init = null;
    this.codecs = null;
    this.peaks = [];
  }

  private setStatus(state: MediaStatus["state"], message: string): void {
    this.status = { state, message };
    this.events.status();
  }

  /** Bitrate and fragment rate since the last call, for the status line. */
  measure(): void {
    if (this.status.state !== "live") return;
    const seconds = (Date.now() - this.since) / 1000;
    if (seconds < 1) return;
    const kbps = Math.round((this.bytes * 8) / 1000 / seconds);
    const every = this.fragments ? (seconds / this.fragments).toFixed(1) : "?";
    this.status = { state: "live", message: `${kbps} kbps, a keyframe every ${every} s` };
    this.bytes = 0;
    this.fragments = 0;
    this.since = Date.now();
    this.events.status();
  }

  private start(): void {
    const ffmpeg = ffmpegPath();
    if (!ffmpeg) return this.setStatus("error", "FFmpeg was not found on this PC. Install it and restart the scoreboard.");
    if (!this.config.camera) return this.setStatus("error", "Enter the camera address.");

    const generation = ++this.generation;
    this.setStatus("starting", "Connecting to the camera…");
    const proc = Bun.spawn([ffmpeg, ...ffmpegArgs(this.config)], { stdin: "ignore", stdout: "pipe", stderr: "pipe", windowsHide: true });
    this.proc = proc;

    const fragmenter = new Fragmenter(
      (init) => {
        const { codecs, problem } = codecsOf(init);
        if (!codecs) {
          this.setStatus("error", problem!);
          proc.kill();
          return;
        }
        this.init = init;
        this.codecs = codecs;
        this.since = Date.now();
        this.bytes = 0;
        this.fragments = 0;
        this.setStatus("live", "Receiving");
        this.events.init();
      },
      (fragment) => {
        this.bytes += fragment.length;
        this.fragments++;
        this.events.fragment(fragment);
      },
    );

    // Keep the last thing FFmpeg complained about, to show if it stops.
    let lastError = "";
    (async () => {
      const decoder = new TextDecoder();
      await eachChunk(proc.stderr, (chunk) => {
        // Level readings are taken out; what is left is FFmpeg talking.
        const lines = decoder.decode(chunk).split(/[\r\n]+/).filter((line) => line.trim() && !this.readLevel(line));
        if (lines.length) lastError = lines.at(-1)!.replace(/^\[[^\]]+\]\s*/, "").slice(0, 200);
      });
    })().catch(() => {});

    (async () => {
      try {
        await eachChunk(proc.stdout, (chunk) => {
          if (generation === this.generation) fragmenter.push(chunk);
        });
      } catch (error) {
        lastError = error instanceof Error ? error.message : lastError;
      }
      await proc.exited;
      if (generation !== this.generation) return; // stopped on purpose
      this.init = null;
      this.codecs = null;
      if (this.status.state !== "error") {
        this.setStatus("error", `The feed stopped${lastError ? `: ${lastError}` : "."} Trying again…`);
      }
      this.events.init(); // tells displays the stream has gone
      this.restart = setTimeout(() => generation === this.generation && this.start(), RESTART_MS);
    })();
  }
}

/** Sound inputs FFmpeg can see on this PC, for the microphone list. */
export function audioDevices(): Promise<string[]> {
  // Asking FFmpeg takes a moment, and every court's settings want the same
  // answer, so one answer is shared for a short while.
  if (!deviceList || Date.now() - deviceListAt > 15000) {
    deviceListAt = Date.now();
    deviceList = listAudioDevices().catch(() => []);
  }
  return deviceList;
}

let deviceList: Promise<string[]> | null = null;
let deviceListAt = 0;

async function listAudioDevices(): Promise<string[]> {
  const ffmpeg = ffmpegPath();
  if (!ffmpeg) return [];
  const format = process.platform === "win32" ? "dshow" : process.platform === "darwin" ? "avfoundation" : null;
  if (!format) return ["default"];
  const proc = Bun.spawn([ffmpeg, "-hide_banner", "-f", format, "-list_devices", "true", "-i", format === "dshow" ? "dummy" : ""], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });
  const output = await new Response(proc.stderr as ReadableStream<Uint8Array>).text();
  const names: string[] = [];
  if (format === "dshow") {
    for (const line of output.split("\n")) {
      const found = line.match(/"([^"]+)"\s+\(audio\)/);
      if (found) names.push(found[1]!);
    }
  } else {
    const audio = output.split("AVFoundation audio devices:")[1] ?? "";
    for (const line of audio.split("\n")) {
      const found = line.match(/\]\s+\[\d+\]\s+(.+)$/);
      // Newer FFmpeg adds an internal id after the name; the name alone selects the device.
      if (found) names.push(found[1]!.replace(/\s+\[uid:[^\]]*\]\s*$/, "").trim());
    }
  }
  return names;
}
