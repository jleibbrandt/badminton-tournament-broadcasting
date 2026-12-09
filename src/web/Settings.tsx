// Settings for this PC as a whole, reached from the home screen: which
// courts are broadcast, and the video feed for each. None of it belongs to a
// tournament, so it is set up once and used for every event and quick match.
import { useContext, useState } from "react";
import { go, SettingsContext } from "./common";
import { VideoFeed } from "./VideoFeed";

export function GlobalSettings() {
  const { settings, save } = useContext(SettingsContext);
  const [adding, setAdding] = useState("");
  const courts = settings.broadcastCourts;

  const add = () => {
    const court = Math.trunc(Number(adding));
    if (court >= 1 && court <= 32) save({ ...settings, broadcastCourts: [...courts, court] });
    setAdding("");
  };

  return (
    <div className="page">
      <div className="bar">
        <span className="bar-title">Settings</span>
        <button onClick={() => go("/")}>Home</button>
      </div>
      <div className="content">
        <h1>Broadcast courts</h1>
        <p className="hint">
          The courts you put on air. Each has its own graphics page and can have its own camera and sound. They are
          the courts shown on a tournament's Broadcast tab, and the ones a quick match can be shown on. These
          settings stay on this PC for every tournament.
        </p>

        <div className="row section">
          {courts.map((court) => (
            <span key={court} className="court-chip">
              Court {court}
              <button
                className="small plain"
                disabled={courts.length === 1}
                aria-label={`Remove court ${court}`}
                onClick={() => save({ ...settings, broadcastCourts: courts.filter((c) => c !== court) })}
              >
                Remove
              </button>
            </span>
          ))}
          <form
            className="row add-court"
            onSubmit={(e) => {
              e.preventDefault();
              add();
            }}
          >
            <input
              type="number"
              min={1}
              max={32}
              placeholder="Court number"
              aria-label="Court number to add"
              value={adding}
              onChange={(e) => setAdding(e.target.value)}
            />
            <button type="submit" disabled={!adding}>
              Add court
            </button>
          </form>
        </div>

        <div className="video-settings">
          <h2>Between matches</h2>
          <div className="stack options">
            <label className="check">
              <input
                type="checkbox"
                checked={settings.autoGraphics}
                onChange={(e) => save({ ...settings, autoGraphics: e.target.checked })}
              />
              Put graphics on air automatically
            </label>
            <p className="hint">
              The match intro goes up when a match is called to court and stays through the warm-up; when a match
              ends the final score stays for five seconds, the result card follows, and then the output is clear
              (apart from the video feed) until the next match. Any graphic chosen by hand takes over.
            </p>
            <label className="narrow-field">
              Seconds the result stays up
              <input
                type="number"
                min={3}
                max={300}
                key={settings.resultSeconds}
                defaultValue={settings.resultSeconds}
                onBlur={(e) => save({ ...settings, resultSeconds: Number(e.target.value) })}
              />
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.airInterval}
                onChange={(e) => save({ ...settings, airInterval: e.target.checked })}
              />
              Show the interval countdown on air, under the score bug
            </label>
            <label className="check">
              <input
                type="checkbox"
                checked={settings.umpireCanStart}
                onChange={(e) => save({ ...settings, umpireCanStart: e.target.checked })}
              />
              Let the umpire's tablet call the next match to court
            </label>
          </div>
        </div>

        <div className="video-settings">
          <h2>Video feeds (experimental)</h2>
          <p className="hint">
            Brings a court's camera and sound into its graphics page, so OBS needs only that one browser source. The
            app runs FFmpeg in the background to do it, and a feed that is on starts again with the app. In the OBS
            source, tick "Control audio via OBS" to hear the sound.
          </p>
          {courts.map((court) => (
            <VideoFeed key={court} court={court} />
          ))}
        </div>
      </div>
    </div>
  );
}
