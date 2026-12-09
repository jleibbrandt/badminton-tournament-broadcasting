// The parts of the media server that involve no running process: building
// FFmpeg's arguments, cutting its output into pieces, and reading the codec.
import type { MediaConfig } from "../shared/protocol";

const TEST_SOURCE = "test";

export const defaultMedia: MediaConfig = {
  enabled: false,
  camera: "",
  video: "copy",
  bitrateKbps: 6000,
  audio: "camera",
  audioDevice: "",
  audioDelayMs: 0,
  audioGainDb: 0,
};

export function cleanMedia(input: Partial<MediaConfig>): MediaConfig {
  const number = (value: unknown, min: number, max: number, fallback: number) => {
    const n = Math.trunc(Number(value));
    return Number.isFinite(n) ? Math.max(min, Math.min(max, n)) : fallback;
  };
  return {
    enabled: input.enabled === true,
    camera: String(input.camera ?? "").trim().slice(0, 500),
    video: input.video === "encode" ? "encode" : "copy",
    bitrateKbps: number(input.bitrateKbps, 500, 30000, defaultMedia.bitrateKbps),
    audio: input.audio === "device" || input.audio === "none" ? input.audio : "camera",
    audioDevice: String(input.audioDevice ?? "").trim().slice(0, 200),
    audioDelayMs: number(input.audioDelayMs, -5000, 5000, 0),
    audioGainDb: number(input.audioGainDb, -30, 40, 0),
  };
}

/** Arguments for one FFmpeg run. Passed as a list, never through a shell. */
export function ffmpegArgs(config: MediaConfig, platform: NodeJS.Platform = process.platform): string[] {
  const test = config.camera === TEST_SOURCE;
  // "info" rather than "warning" because the sound level readings are logged at that level.
  const args = ["-hide_banner", "-loglevel", "info", "-nostats", "-nostdin"];

  // Input 0: the picture.
  if (test) {
    // A moving test card with a running clock, to prove the path without a camera.
    args.push("-re", "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30");
  } else {
    // Stamp both inputs with this PC's clock so their timing can be compared.
    args.push("-use_wallclock_as_timestamps", "1");
    if (/^rtsps?:/i.test(config.camera)) args.push("-rtsp_transport", "tcp");
    args.push("-i", config.camera);
  }

  // Input 1: separate sound, shifted to line up with the picture.
  let audioMap: string[] = ["-map", "0:a:0?"];
  if (config.audio === "none") {
    audioMap = ["-an"];
  } else if (config.audio === "device" && config.audioDevice) {
    // The test card keeps its own clock, so the microphone must not be put on this PC's.
    if (!test) args.push("-use_wallclock_as_timestamps", "1");
    args.push("-itsoffset", (config.audioDelayMs / 1000).toFixed(3));
    if (platform === "win32") args.push("-f", "dshow", "-i", `audio=${config.audioDevice}`);
    else if (platform === "darwin") args.push("-f", "avfoundation", "-i", `:${config.audioDevice}`);
    else args.push("-f", "pulse", "-i", config.audioDevice);
    audioMap = ["-map", "1:a:0"];
  } else if (test) {
    // The test card's own sound: a tone that beeps once a second.
    args.push("-re", "-f", "lavfi", "-i", "sine=frequency=880:beep_factor=2:sample_rate=48000");
    audioMap = ["-map", "1:a:0"];
  }

  args.push("-map", "0:v:0", ...audioMap);
  if (test || config.video === "encode") {
    const rate = `${config.bitrateKbps}k`;
    args.push(
      "-c:v", "libx264", "-preset", "veryfast", "-tune", "zerolatency", "-pix_fmt", "yuv420p",
      "-b:v", rate, "-maxrate", rate, "-bufsize", `${config.bitrateKbps * 2}k`,
      // A keyframe every second keeps the delay low and lets a display join quickly.
      "-force_key_frames", "expr:gte(t,n_forced*1)",
    );
  } else {
    args.push("-c:v", "copy");
  }
  if (!audioMap.includes("-an")) {
    // A reading of the level: FFmpeg logs each frame's peak and average, which
    // the level meter is drawn from. The gain is not applied here but where
    // the feed is played, so that it can be changed without restarting.
    const filters = [
      "astats=metadata=1:reset=1:measure_overall=Peak_level+RMS_level:measure_perchannel=none",
      "ametadata=mode=print",
    ];
    args.push("-af", filters.join(","), "-c:a", "aac", "-b:a", "160k", "-ar", "48000", "-ac", "2");
  }

  // Fragmented MP4: a header, then self-contained pieces each starting on a keyframe.
  args.push("-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "pipe:1");
  return args;
}

/** Splits FFmpeg's fragmented MP4 output into the header and its fragments. */
export class Fragmenter {
  private pending: Uint8Array = new Uint8Array(0);
  private header: Uint8Array[] = [];
  private fragment: Uint8Array[] = [];

  constructor(
    private onInit: (init: Uint8Array) => void,
    private onFragment: (fragment: Uint8Array) => void,
  ) {}

  push(chunk: Uint8Array): void {
    this.pending = concat([this.pending, chunk]);
    for (;;) {
      if (this.pending.length < 8) return;
      const view = new DataView(this.pending.buffer, this.pending.byteOffset, this.pending.byteLength);
      let size = view.getUint32(0);
      if (size === 1) {
        if (this.pending.length < 16) return;
        size = Number(view.getBigUint64(8));
      }
      if (size < 8) throw new Error("FFmpeg produced output that is not MP4.");
      if (this.pending.length < size) return;
      const box = this.pending.slice(0, size);
      this.pending = this.pending.subarray(size);
      const type = String.fromCharCode(box[4]!, box[5]!, box[6]!, box[7]!);
      if (type === "ftyp") this.header = [box];
      else if (type === "moov") {
        this.header.push(box);
        this.onInit(concat(this.header));
      } else if (type === "moof") this.fragment = [box];
      else if (type === "mdat" && this.fragment.length) {
        this.fragment.push(box);
        this.onFragment(concat(this.fragment));
        this.fragment = [];
      }
    }
  }
}

function concat(parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function indexOf(data: Uint8Array, text: string): number {
  const bytes = [...text].map((c) => c.charCodeAt(0));
  outer: for (let i = 0; i <= data.length - bytes.length; i++) {
    for (let j = 0; j < bytes.length; j++) if (data[i + j] !== bytes[j]) continue outer;
    return i;
  }
  return -1;
}

/** The codec description a browser needs before it will accept the stream,
 *  read from the stream header. Null when the browser could not play it. */
export function codecsOf(init: Uint8Array): { codecs: string | null; problem?: string } {
  const avc = indexOf(init, "avcC");
  if (avc < 0) {
    const hevc = indexOf(init, "hvcC") >= 0;
    return {
      codecs: null,
      problem: hevc
        ? "The camera sends H.265, which browsers cannot play. Set the camera to H.264, or choose Re-encode."
        : "The camera's video format is not one a browser can play. Choose Re-encode.",
    };
  }
  const hex = (n: number) => n.toString(16).padStart(2, "0");
  const video = `avc1.${hex(init[avc + 5]!)}${hex(init[avc + 6]!)}${hex(init[avc + 7]!)}`;
  return { codecs: indexOf(init, "mp4a") >= 0 ? `${video}, mp4a.40.2` : video };
}
