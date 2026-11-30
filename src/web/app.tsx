// The app shell: a home screen listing tournaments, and routing (by URL hash)
// to a tournament or the quick match.
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { DEFAULT_SETTINGS, type AppSettings, type Info, type TournamentSummary } from "../shared/protocol";
import { BWF_IMPORT_ROUTE, parseBwfPayload } from "../shared/bwf";
import { BwfReceive } from "./BwfImport";
import { go, InfoContext, SettingsContext } from "./common";
import { Control } from "./Control";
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

  const remove = async (t: TournamentSummary) => {
    if (!confirm(`Delete "${t.name}" and everything in it? This cannot be undone.`)) return;
    await fetch(`/api/tournaments/${t.id}`, { method: "DELETE" });
    load();
  };

  return (
    <div className="page">
      <div className="bar">
        <span className="bar-title">Badminton Scoreboard</span>
        <button onClick={() => go("/quick")}>Quick match</button>
        <button onClick={() => go("/settings")}>Settings</button>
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
  } else if (parts[0] === "quick") screen = <Quick next={parts[1] === "next"} />;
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
