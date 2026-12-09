// The app shell: a home screen listing tournaments, and routing (by URL hash)
// to a tournament or the quick match.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_SETTINGS, type AppSettings, type Info, type TournamentSummary } from "../shared/protocol";
import { BWF_IMPORT_ROUTE, parseBwfPayload } from "../shared/bwf";
import { BwfReceive } from "./BwfImport";
import { go, InfoContext, SettingsContext } from "./common";
import { Control } from "./Control";
import { QuickSheetPage } from "./Print";
import { Quick } from "./Quick";
import { GlobalSettings } from "./Settings";
import { TournamentPage } from "./Tournament";

function Home() {
  const [list, setList] = useState<TournamentSummary[] | null>(null);
  const [name, setName] = useState("");

  const load = () =>
    fetch("/api/tournaments")
      .then((r) => r.json())
      .then(setList)
      .catch(() => setList([]));
  useEffect(() => void load(), []);

  const create = async () => {
    if (!name.trim()) return;
    const response = await fetch("/api/tournaments", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name }),
    });
    const { id } = (await response.json()) as { id: string };
    go(`/t/${id}/players`);
  };

  const [stopped, setStopped] = useState(false);
  const quit = async () => {
    if (!confirm("Stop Badminton Scoreboard? The displays and OBS graphics stop until it is started again.")) return;
    const response = await fetch("/api/quit", { method: "POST" }).catch(() => null);
    if (!response?.ok) return alert("The app can only be stopped from the PC it runs on.");
    setStopped(true);
    // An app window closes itself; a browser tab may refuse, so the message below stays.
    window.close();
  };

  const remove = async (t: TournamentSummary) => {
    if (!confirm(`Delete "${t.name}" and everything in it? This cannot be undone.`)) return;
    await fetch(`/api/tournaments/${t.id}`, { method: "DELETE" });
    load();
  };

  if (stopped) {
    return <p className="waiting">Badminton Scoreboard has stopped. You can close this window. Open it again from its icon.</p>;
  }

  return (
    <div className="page">
      <div className="bar">
        <span className="bar-title">Badminton Scoreboard</span>
        <button onClick={() => go("/quick")}>Quick match</button>
        <button onClick={() => go("/settings")}>Settings</button>
        <button onClick={quit} title="Stops the app, the same as closing this window.">
          Quit
        </button>
      </div>
      <div className="content narrow-content">
        <h1>Tournaments</h1>
        <form
          className="row"
          onSubmit={(e) => {
            e.preventDefault();
            create();
          }}
        >
          <input placeholder="New tournament name" value={name} onChange={(e) => setName(e.target.value)} />
          <button type="submit" className="go" disabled={!name.trim()}>
            Create
          </button>
        </form>

        {list && list.length > 0 && (
          <table className="list section">
            <tbody>
              {list.map((t) => (
                <tr key={t.id}>
                  <td>
                    <a href={`#/t/${t.id}/matches`}>{t.name}</a>
                  </td>
                  <td className="muted">Last changed {new Date(t.updatedAt).toLocaleDateString()}</td>
                  <td className="actions">
                    <button className="small" onClick={() => remove(t)}>
                      Delete
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {list && list.length === 0 && (
          <p className="empty">
            No tournaments yet. Create one above, or use Quick match to score a single match without any setup.
          </p>
        )}

        <details className="section how" open={list?.length === 0}>
          <summary>How it works</summary>
          <ol>
            <li>
              <b>Create a tournament</b> and add its players and events, or import the draws from the BWF website.
              For one match with no setup, use <b>Quick match</b>.
            </li>
            <li>
              <b>Make the draw</b> for each event. Its matches appear on the Matches tab in order of play.
            </li>
            <li>
              <b>Give a match a court and press Start.</b> The scoring screen opens; the button at the bottom right
              always offers the next thing to do.
            </li>
            <li>
              <b>For the stream</b>, copy the court's link from the Broadcast tab into OBS as a Browser source. Do
              this once; the app then controls what is shown.
            </li>
          </ol>
          <p className="muted">
            Inside a tournament, a "Next step" line shows what to do until the first match is on court.
          </p>
        </details>
      </div>
    </div>
  );
}

function App() {
  const [hash, setHash] = useState(location.hash);
  const [info, setInfo] = useState<Info | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const saveSettings = (next: AppSettings) => {
    setSettings(next);
    fetch("/api/settings", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(next) })
      .then((r) => r.json())
      .then(setSettings)
      .catch(() => {});
  };

  // Tells the app this window is open, so that closing it stops the app. Only
  // on the PC it runs on; an umpire's tablet or another computer does not count.
  const onThisPc = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname) && location.pathname !== "/umpire";
  useEffect(() => {
    if (!onThisPc) return;
    let closed = false;
    let ws: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      ws = new WebSocket(`ws://${location.host}/ws?window=1`);
      ws.onclose = () => {
        if (!closed) retry = setTimeout(connect, 500);
      };
    };
    connect();
    return () => {
      closed = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, [onThisPc]);

  useEffect(() => {
    const onChange = () => setHash(location.hash);
    window.addEventListener("hashchange", onChange);
    return () => window.removeEventListener("hashchange", onChange);
  }, []);
  useEffect(() => {
    fetch("/api/info")
      .then((r) => r.json())
      .then(setInfo)
      .catch(() => {});
    fetch("/api/settings")
      .then((r) => r.json())
      .then(setSettings)
      .catch(() => {});
  }, []);

  const parts = hash.replace(/^#\/?/, "").split("/").filter(Boolean);
  const courtOf = (value: string | null | undefined) => Math.max(1, Math.trunc(Number(value)) || 1);
  let screen = <Home />;
  // /umpire?court=3 is the scoring screen alone, for a tablet at the court.
  if (location.pathname === "/umpire") {
    const court = courtOf(new URLSearchParams(location.search).get("court"));
    screen = <Control key={court} court={court} umpire />;
  } else if (parts[0] === "control") {
    const court = courtOf(parts[1]);
    screen = <Control key={court} court={court} umpire={false} />;
  } else if (parts[0] === "quick" && parts[1] === "sheet") screen = <QuickSheetPage />;
  else if (parts[0] === "quick") screen = <Quick next={parts[1] === "next"} />;
  else if (parts[0] === "settings") screen = <GlobalSettings />;
  else if (parts[0] === BWF_IMPORT_ROUTE) {
    // Everything after the route name is the payload from the bookmark button.
    const encoded = hash.slice(hash.indexOf(BWF_IMPORT_ROUTE) + BWF_IMPORT_ROUTE.length + 1);
    screen = <BwfReceive payload={parseBwfPayload(encoded)} />;
  }
  // The key makes switching tournaments start from a clean connection.
  else if (parts[0] === "t" && parts[1]) screen = <TournamentPage key={parts[1]} id={parts[1]} rest={parts.slice(2)} />;

  return (
    <InfoContext.Provider value={info}>
      <SettingsContext.Provider value={{ settings, save: saveSettings }}>{screen}</SettingsContext.Provider>
    </InfoContext.Provider>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
