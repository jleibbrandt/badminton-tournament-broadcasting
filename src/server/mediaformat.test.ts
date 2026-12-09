import { describe, expect, test } from "bun:test";
import { cleanMedia, codecsOf, defaultMedia, ffmpegArgs, Fragmenter } from "./mediaformat";

/** Builds an MP4 box: 4-byte size, 4-byte type, then the payload. */
function box(type: string, payload: number[] | Uint8Array = []): Uint8Array {
  const body = Uint8Array.from(payload);
  const out = new Uint8Array(8 + body.length);
  new DataView(out.buffer).setUint32(0, out.length);
  out.set([...type].map((c) => c.charCodeAt(0)), 4);
  out.set(body, 8);
  return out;
}
const join = (...parts: Uint8Array[]) => Uint8Array.from(parts.flatMap((p) => [...p]));

describe("cutting FFmpeg's output into pieces", () => {
  const stream = join(
    box("ftyp", [1, 2, 3, 4]),
    box("moov", [9, 9]),
    box("moof", [1]),
    box("mdat", [10, 11, 12]),
    box("moof", [2]),
    box("mdat", [20]),
  );

  function collect(chunks: Uint8Array[]) {
    const inits: Uint8Array[] = [];
    const fragments: Uint8Array[] = [];
    const fragmenter = new Fragmenter(
      (init) => inits.push(init),
      (fragment) => fragments.push(fragment),
    );
    for (const chunk of chunks) fragmenter.push(chunk);
    return { inits, fragments };
  }

  test("the header and each fragment come out whole", () => {
    const { inits, fragments } = collect([stream]);
    expect(inits).toEqual([join(box("ftyp", [1, 2, 3, 4]), box("moov", [9, 9]))]);
    expect(fragments).toEqual([
      join(box("moof", [1]), box("mdat", [10, 11, 12])),
      join(box("moof", [2]), box("mdat", [20])),
    ]);
  });

  test("it makes no difference how the bytes arrive", () => {
    const whole = collect([stream]);
    for (const size of [1, 3, 7, 13]) {
      const chunks: Uint8Array[] = [];
      for (let i = 0; i < stream.length; i += size) chunks.push(stream.slice(i, i + size));
      expect(collect(chunks)).toEqual(whole);
    }
  });

  test("output that is not MP4 is reported", () => {
    expect(() => collect([Uint8Array.from([0, 0, 0, 2, 1, 2, 3, 4])])).toThrow();
  });
});

describe("reading the codec", () => {
  const avcC = (profile: number, compat: number, level: number) => box("avcC", [1, profile, compat, level]);

  test("H.264 with and without sound", () => {
    expect(codecsOf(box("moov", avcC(0x64, 0x00, 0x28)))).toEqual({ codecs: "avc1.640028" });
    expect(codecsOf(box("moov", join(avcC(0x42, 0xc0, 0x1f), box("mp4a"))))).toEqual({
      codecs: "avc1.42c01f, mp4a.40.2",
    });
  });

  test("H.265 is explained rather than sent to a browser that cannot play it", () => {
    const result = codecsOf(box("moov", box("hvcC", [1, 2, 3])));
    expect(result.codecs).toBeNull();
    expect(result.problem).toContain("H.265");
  });
});

describe("FFmpeg arguments", () => {
  const camera = "rtsp://192.168.1.30:554/stream1";
  const tail = ["-f", "mp4", "-movflags", "frag_keyframe+empty_moov+default_base_moof", "pipe:1"];

  test("a camera is read over TCP and passed through untouched by default", () => {
    const args = ffmpegArgs({ ...defaultMedia, enabled: true, camera });
    expect(args.join(" ")).toContain(`-rtsp_transport tcp -i ${camera}`);
    expect(args.join(" ")).toContain("-map 0:v:0 -map 0:a:0? -c:v copy -af ");
    expect(args.join(" ")).toContain(" -c:a aac");
    expect(args.slice(-5)).toEqual(tail);
  });

  test("a separate microphone is delayed by the chosen amount", () => {
    const config = { ...defaultMedia, camera, audio: "device" as const, audioDevice: "Microphone (USB Audio)", audioDelayMs: 350 };
    const windows = ffmpegArgs(config, "win32").join(" ");
    expect(windows).toContain("-itsoffset 0.350 -f dshow -i audio=Microphone (USB Audio)");
    expect(windows).toContain("-map 0:v:0 -map 1:a:0");
    expect(ffmpegArgs(config, "darwin").join(" ")).toContain("-f avfoundation -i :Microphone (USB Audio)");
    // The device name stays one argument, so nothing in it can be read as an option.
    expect(ffmpegArgs(config, "win32")).toContain("audio=Microphone (USB Audio)");
  });

  test("re-encoding sets the bitrate and a keyframe every second", () => {
    const args = ffmpegArgs({ ...defaultMedia, camera, video: "encode", bitrateKbps: 4000, audio: "none" }).join(" ");
    expect(args).toContain("-c:v libx264");
    expect(args).toContain("-b:v 4000k");
    expect(args).toContain("-an");
    expect(args).not.toContain("-c:a");
  });

  test("the test card follows the sound setting too", () => {
    const silent = ffmpegArgs({ ...defaultMedia, camera: "test", audio: "none" }).join(" ");
    expect(silent).not.toContain("sine=");
    expect(silent).toContain("-an");
    const mic = ffmpegArgs({ ...defaultMedia, camera: "test", audio: "device", audioDevice: "USB Mic" }, "win32").join(" ");
    expect(mic).not.toContain("sine=");
    expect(mic).not.toContain("use_wallclock_as_timestamps");
    expect(mic).toContain("-f dshow -i audio=USB Mic -map 0:v:0 -map 1:a:0");
  });

  test("sound is measured after the gain, and silence has neither", () => {
    const loud = ffmpegArgs({ ...defaultMedia, camera, audioGainDb: 12 });
    expect(loud[loud.indexOf("-af") + 1]).toMatch(/^volume=12dB,astats=.*,ametadata=mode=print$/);
    const plain = ffmpegArgs({ ...defaultMedia, camera });
    expect(plain[plain.indexOf("-af") + 1]).toMatch(/^astats=/);
    expect(ffmpegArgs({ ...defaultMedia, camera, audio: "none", audioGainDb: 12 })).not.toContain("-af");
    expect(cleanMedia({ audioGainDb: 500 }).audioGainDb).toBe(40);
  });

  test("the test card needs no camera", () => {
    const args = ffmpegArgs({ ...defaultMedia, camera: "test" }).join(" ");
    expect(args).toContain("testsrc2");
    expect(args).toContain("-map 0:v:0 -map 1:a:0 -c:v libx264");
  });
});

test("settings are tidied before use", () => {
  expect(cleanMedia({ enabled: true, camera: "  rtsp://x  ", bitrateKbps: 9e9, audioDelayMs: -99999, video: "weird" as never })).toEqual({
    ...defaultMedia,
    enabled: true,
    camera: "rtsp://x",
    bitrateKbps: 30000,
    audioDelayMs: -5000,
  });
});
