// A court's experimental video feed: the camera and sound that the app brings
// into the graphics page itself, instead of OBS sources. The settings are kept
// per court on this PC, not per tournament, so they are entered once.
// VideoFeed is the settings form; VideoStatus is the on/off line beside the
// on-air controls.
import { useEffect, useRef, useState } from "react";
import type { AudioLevel, MediaConfig, MediaStatus } from "../shared/protocol";
import { playFeed } from "./feedplayer";

interface MediaState {
  config: MediaConfig;
  status: MediaStatus;
  ffmpeg: boolean;
}

const STATE_LABEL: Record<MediaStatus["state"], string> = {
  off: "Off",
  starting: "Starting",
  live: "Live",
  error: "Problem",
};

function saveMedia(court: number, config: MediaConfig): Promise<MediaState> {
  return fetch(`/api/media/${court}`, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(config),
  }).then((r) => r.json());
}

// What was last heard from the server, so coming back to a tab shows the feed
// controls at once instead of waiting for the next answer.
const lastState = new Map<number, MediaState>();
let lastDevices: string[] = [];

/** Fetches the feed state ahead of time, so the tabs that show it open without a wait. */
export function preloadMedia(courts: number[]): void {
  for (const court of courts) {
    fetch(`/api/media/${court}`)
      .then((r) => r.json())
      .then((state: MediaState) => lastState.set(court, state))
      .catch(() => {});
  }
  fetch("/api/media-devices")
    .then((r) => r.json())
    .then((names: string[]) => (lastDevices = names))
    .catch(() => {});
}

/** Keeps a court's feed state fresh while the component is on screen. */
function useMedia(court: number): [MediaState | null, (next: MediaState) => void] {
  const [state, setLocal] = useState<MediaState | null>(lastState.get(court) ?? null);
  const setState = (next: MediaState) => {
    lastState.set(court, next);
    setLocal(next);
  };
  useEffect(() => {
    let stopped = false;
    const load = () =>
      fetch(`/api/media/${court}`)
        .then((r) => r.json())
        .then((next: MediaState) => !stopped && setState(next))
        .catch(() => {});
    load();
    const timer = setInterval(load, 3000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [court]);
  return [state, setState];
}

function StatusText({ status }: { status: MediaStatus }) {
  return (
    <span className={status.state === "error" ? "import-error" : "muted"}>
      {STATE_LABEL[status.state]}
      {status.message && ` – ${status.message}`}
    </span>
  );
}

/** The feed's state with an on/off button, for the Broadcast tab. */
export function VideoStatus({ court, settingsHref }: { court: number; settingsHref: string }) {
  const [state, setState] = useMedia(court);
  if (!state) return null;
  const configured = !!state.config.camera;
  const toggle = () =>
    saveMedia(court, { ...state.config, enabled: !state.config.enabled })
      .then(setState)
      .catch(() => {});
  return (
    <div className="row">
      {configured ? (
        <>
          <button className={state.config.enabled ? "small go" : "small"} onClick={toggle}>
            {state.config.enabled ? "On" : "Off"}
          </button>
          <StatusText status={state.status} />
        </>
      ) : (
        <span className="muted">Not set up.</span>
      )}
      <a className="quiet-link" href={settingsHref}>
        {configured ? "Change in Settings" : "Set up in Settings"}
      </a>
    </div>
  );
}

/** The meter's scale runs from this many decibels below full scale up to full scale. */
const METER_FLOOR = -60;

/** A live level meter for a running feed's sound, measured after the gain. */
function LevelMeter({ court }: { court: number }) {
  const [level, setLevel] = useState<AudioLevel>(null);
  useEffect(() => {
    let stopped = false;
    const read = () =>
      fetch(`/api/media-level/${court}`)
        .then((r) => r.json())
        .then((next: AudioLevel) => !stopped && setLevel(next))
        .catch(() => {});
    read();
    const timer = setInterval(read, 150);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [court]);

  const width = (db: number) => `${Math.max(0, Math.min(100, ((db - METER_FLOOR) / -METER_FLOOR) * 100))}%`;
  const silent = !level || level.peak <= METER_FLOOR;
  const verdict = !level
    ? "No sound is arriving"
    : level.clipped
      ? "Clipping: too loud, lower the gain"
      : silent
        ? "Silent"
        : level.peak < -30
          ? "Very quiet: raise the gain"
          : level.peak > -6
            ? "Loud: close to clipping"
            : "Good";
  return (
    <div className="meter-row">
      <div className={level?.clipped ? "meter clipped" : "meter"} role="img" aria-label={`Sound level: ${verdict}`}>
        <div className="meter-rms" style={{ width: width(level?.rms ?? METER_FLOOR) }} />
        <div className="meter-peak" style={{ left: width(level?.peak ?? METER_FLOOR) }} />
        {/* The band to aim for with speech: peaks between -18 and -6. */}
        <div className="meter-target" style={{ left: width(-18), width: `${(12 / -METER_FLOOR) * 100}%` }} />
      </div>
      <span className={level?.clipped || !level ? "import-error" : "muted"}>
        {verdict}
        {level && !silent && ` (peak ${level.peak.toFixed(0)} dB)`}
      </span>
    </div>
  );
}

/** The feed as it goes out, picture and sound, to look at and listen to. */
function FeedPreview({ court }: { court: number }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  // Started by the click that opened it, which is what lets a browser play sound.
  useEffect(() => (open && ref.current ? playFeed(ref.current, court) : undefined), [open, court]);
  return (
    <div className="stack">
      <div>
        <button type="button" onClick={() => setOpen(!open)}>
          {open ? "Stop preview" : "Preview picture and sound"}
        </button>
      </div>
      {open && (
        <>
          <video ref={ref} className="feed-preview" controls playsInline />
          <span className="muted">
            This is what the feed sends out, about a second behind. Use headphones if the microphone is nearby, or it
            will pick itself up.
          </span>
        </>
      )}
    </div>
  );
}

/** The sound of a court's feed on its control panel: the level, and the input to swap. */
export function CourtSound({ court }: { court: number }) {
  const [state, setState] = useMedia(court);
  const [devices, setDevices] = useState<string[]>(lastDevices);
  useEffect(() => {
    fetch("/api/media-devices")
      .then((r) => r.json())
      .then((names: string[]) => {
        lastDevices = names;
        setDevices(names);
      })
      .catch(() => {});
  }, []);
  // Nothing to show for a court whose feed is not on.
  if (!state?.config.enabled) return null;
  const config = state.config;
  const change = (value: string) => {
    const next: MediaConfig = value.startsWith("device:")
      ? { ...config, audio: "device", audioDevice: value.slice(7) }
      : { ...config, audio: value as "camera" | "none" };
    saveMedia(court, next)
      .then(setState)
      .catch(() => {});
  };
  return (
    <div className="air-strip sound-strip">
      <span className="control-label">Sound</span>
      {config.audio === "none" ? (
        <span className="muted">No sound on this feed</span>
      ) : state.status.state === "live" ? (
        <LevelMeter court={court} />
      ) : (
        <StatusText status={state.status} />
      )}
      <select
        aria-label="Sound input"
        title="Changing the input restarts the feed for a moment"
        value={config.audio === "device" ? `device:${config.audioDevice}` : config.audio}
        onChange={(e) => change(e.target.value)}
      >
        <option value="camera">{config.camera === "test" ? "Test tone" : "The camera's own sound"}</option>
        {[...new Set([...devices, config.audio === "device" ? config.audioDevice : ""].filter(Boolean))].map((name) => (
          <option key={name} value={`device:${name}`}>
            Microphone: {name}
          </option>
        ))}
        <option value="none">No sound</option>
      </select>
    </div>
  );
}

/** The settings form for one court's feed, for the Settings tab. */
export function VideoFeed({ court }: { court: number }) {
  const [state, setState] = useMedia(court);
  const [draft, setDraft] = useState<MediaConfig | null>(state?.config ?? null);
  const [devices, setDevices] = useState<string[]>(lastDevices);
  const [saving, setSaving] = useState(false);

  // The form starts from the saved settings and is then the user's to edit.
  useEffect(() => {
    if (state && !draft) setDraft(state.config);
  }, [state]);
  useEffect(() => {
    fetch("/api/media-devices")
      .then((r) => r.json())
      .then((names: string[]) => {
        lastDevices = names;
        setDevices(names);
      })
      .catch(() => {});
  }, []);

  const save = async (config: MediaConfig) => {
    setSaving(true);
    try {
      const next = await saveMedia(court, config);
      setState(next);
      setDraft(next.config);
    } catch {
      // The status line keeps showing the last known state.
    }
    setSaving(false);
  };

  const set = (patch: Partial<MediaConfig>) => draft && setDraft({ ...draft, ...patch });
  // Whether the feed is on is changed by the buttons, not by editing the form.
  const changed =
    !!draft && !!state && JSON.stringify({ ...draft, enabled: false }) !== JSON.stringify({ ...state.config, enabled: false });

  return (
    <section className="video-feed">
      <h3>Court {court}</h3>
      {draft && state && (
        <div className="stack">
          {!state.ffmpeg && (
            <p className="import-error">FFmpeg was not found on this PC. Install it, then restart the scoreboard.</p>
          )}

          <div className="row">
            <label className="grow">
              Camera address
              <input
                placeholder="rtsp://user:password@192.168.1.30:554/stream1"
                value={draft.camera}
                onChange={(e) => set({ camera: e.target.value })}
              />
            </label>
            <button type="button" onClick={() => set({ camera: "test" })}>
              Use test card
            </button>
          </div>

          <div className="row">
            <label className="grow">
              Picture
              <select value={draft.video} onChange={(e) => set({ video: e.target.value as MediaConfig["video"] })}>
                <option value="copy">Pass through (camera must send H.264)</option>
                <option value="encode">Re-encode (more work for this PC)</option>
              </select>
            </label>
            {draft.video === "encode" && (
              <label className="narrow">
                Bitrate (kbps)
                <input
                  type="number"
                  min={500}
                  max={30000}
                  step={500}
                  value={draft.bitrateKbps}
                  onChange={(e) => set({ bitrateKbps: Number(e.target.value) })}
                />
              </label>
            )}
          </div>

          <div className="row">
            <label className="grow">
              Sound for this court
              {/* One list: the camera's own sound, or any microphone this PC can see. */}
              <select
                value={draft.audio === "device" ? `device:${draft.audioDevice}` : draft.audio}
                onChange={(e) => {
                  const value = e.target.value;
                  if (value.startsWith("device:")) set({ audio: "device", audioDevice: value.slice(7) });
                  else set({ audio: value as "camera" | "none" });
                }}
              >
                <option value="camera">
                  {draft.camera === "test" ? "The test card's tone (beeps once a second)" : "The camera's own sound"}
                </option>
                {[...new Set([...devices, draft.audio === "device" ? draft.audioDevice : ""].filter(Boolean))].map(
                  (name) => (
                    <option key={name} value={`device:${name}`}>
                      Microphone: {name}
                    </option>
                  ),
                )}
                <option value="none">No sound</option>
              </select>
            </label>
            {draft.audio !== "none" && (
              <label className="narrow">
                Gain (dB)
                <input
                  type="number"
                  min={-30}
                  max={40}
                  step={1}
                  value={draft.audioGainDb}
                  onChange={(e) => set({ audioGainDb: Number(e.target.value) })}
                />
              </label>
            )}
            {draft.audio === "device" && (
              <label className="narrow">
                Delay (ms)
                <input
                  type="number"
                  min={-5000}
                  max={5000}
                  step={10}
                  value={draft.audioDelayMs}
                  onChange={(e) => set({ audioDelayMs: Number(e.target.value) })}
                />
              </label>
            )}
          </div>
          {draft.audio === "device" && (
            <p className="hint">
              A camera's picture arrives later than a microphone's sound. Raise the delay until a clap is heard as
              it is seen.
            </p>
          )}

          {changed && state.config.enabled && (
            <p className="import-error">
              The feed is still running with the saved settings. Press Save to use the ones above.
            </p>
          )}
          {state.status.state === "live" && state.config.audio !== "none" && (
            <>
              <LevelMeter court={court} />
              <p className="hint">
                The bar is the sound going out, after the gain. Speak or clap: the line should reach the marked band.
                If it says clipping, lower the gain; 6 dB is twice as loud. With the test card and "the camera's own
                sound", it is a test tone that beeps once a second.
              </p>
            </>
          )}
          {state.status.state === "live" && <FeedPreview court={court} />}

          <div className="row">
            <button className="go" disabled={saving || !changed} onClick={() => save({ ...draft, enabled: state.config.enabled })}>
              Save
            </button>
            {state.config.enabled ? (
              <button disabled={saving} onClick={() => save({ ...draft, enabled: false })}>
                Stop feed
              </button>
            ) : (
              <button disabled={saving || !draft.camera} onClick={() => save({ ...draft, enabled: true })}>
                {changed ? "Save and start feed" : "Start feed"}
              </button>
            )}
            <StatusText status={state.status} />
          </div>
        </div>
      )}
    </section>
  );
}
