// Plays a court's video feed in a <video> element: the pieces FFmpeg makes
// arrive over a WebSocket and are fed to the browser as they come. Used by
// the graphics page, and by the settings page to look and listen in.
import type { VideoMessage } from "../shared/protocol";

/** Starts playing `court`'s feed in `video`; returns the function that stops it. */
export function playFeed(video: HTMLVideoElement, court: number): () => void {
  let closed = false;
  let socket: WebSocket | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let source: MediaSource | null = null;
  let buffer: SourceBuffer | null = null;
  let queue: ArrayBuffer[] = [];
  let objectUrl = "";

  // The gain is applied here, in the browser, so it can change without the
  // feed restarting. A browser only lets sound be routed this way once it is
  // allowed to play sound at all (always in OBS; after a click elsewhere), so
  // this is tried again until it takes.
  let gainDb = 0;
  let audio: AudioContext | null = null;
  let gain: GainNode | null = null;
  const applyGain = () => {
    try {
      if (!gain) {
        if (gainDb === 0) return;
        audio ??= new AudioContext();
        if (audio.state !== "running") return void audio.resume().catch(() => {});
        gain = audio.createGain();
        audio.createMediaElementSource(video).connect(gain).connect(audio.destination);
      }
      gain.gain.value = 10 ** (gainDb / 20);
    } catch (error) {
      console.warn("Gain could not be applied:", error);
    }
  };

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
        if (message.type !== "video" && message.type !== "gain") return;
        gainDb = Number(message.gainDb) || 0;
        applyGain();
        if (message.type === "gain") return;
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
    applyGain();
  }, 500);

  return () => {
    closed = true;
    clearTimeout(retry);
    clearInterval(watch);
    socket?.close();
    reset();
    audio?.close().catch(() => {});
  };
}
