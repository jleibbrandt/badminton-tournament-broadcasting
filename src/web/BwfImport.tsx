// Importing draws from bwfbadminton.com. Two parts:
//  - BwfSetup, shown inside a tournament: the bookmark button and how to use it.
//  - BwfReceive, the screen the bookmark button lands on with the draws it read.
import { useContext, useEffect, useState } from "react";
import { bwfBookmarklet, convertBwfDraw, parseBwfLink, type BwfPayload } from "../shared/bwf";
import type { TournamentSummary } from "../shared/protocol";
import { FORMATS } from "../shared/scoring";
import { CopyField, go, InfoContext } from "./common";

const BUTTON_NAME = "Send draws to Scoreboard";

export function BwfSetup() {
  const info = useContext(InfoContext);
  const [link, setLink] = useState("");
  // The button always targets this PC, where the scoreboard and the browser both run.
  const origin = `http://localhost:${info?.port ?? location.port}`;
  const code = bwfBookmarklet(origin);
  const parsed = parseBwfLink(link);

  return (
    <details className="section">
      <summary>Import draws from BWF</summary>
      <div className="stack">
        <p className="hint">
          BWF only shows its draws to a person using an ordinary browser, so the import is done with a button you
          keep in that browser.
        </p>
        <ol className="steps">
          <li>
            <strong>Once per PC:</strong> open <CopyField value={origin} /> in your usual browser, come back to this
            section, and drag this button onto the bookmarks bar:{" "}
            <a
              className="bookmarklet"
              // React refuses javascript: addresses in href, so set it directly.
              ref={(el) => el?.setAttribute("href", code)}
              onClick={(e) => e.preventDefault()}
            >
              {BUTTON_NAME}
            </a>
            <span className="muted"> (Show the bar with Ctrl+Shift+B if it is hidden.)</span>
          </li>
          <li>
            Open the tournament's Draws page on bwfbadminton.com in that browser.
            <div className="row step-row">
              <input
                placeholder="Paste the BWF tournament link to open it"
                value={link}
                onChange={(e) => setLink(e.target.value)}
              />
              <button disabled={!parsed} onClick={() => window.open(`${parsed!.base}/draws/`, "_blank", "noopener")}>
                Open BWF page
              </button>
            </div>
          </li>
          <li>
            On that page, click <strong>{BUTTON_NAME}</strong> in the bookmarks bar. The scoreboard opens with the
            draws listed, ready to import.
          </li>
        </ol>
      </div>
    </details>
  );
}

const NEW = "new";

export function BwfReceive({ payload }: { payload: BwfPayload | null }) {
  const info = useContext(InfoContext);
  const [list, setList] = useState<TournamentSummary[] | null>(null);
  const [target, setTarget] = useState("");
  const [format, setFormat] = useState("3x21");
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{ id: string; imported: string[]; skipped: string[] } | null>(null);
  const [error, setError] = useState("");

  // Work out up front what each draw would import, so problems show before importing.
  const draws = (payload?.draws ?? []).map((draw) => {
    const converted = convertBwfDraw(String(payload!.id), draw.info, draw.data ?? {}, format);
    return {
      id: String(draw.info.value),
      name: draw.info.text,
      qualifying: !!draw.info.qualification,
      entries: "command" in converted ? converted.command.slots.filter(Boolean).length : 0,
      problem: "skipped" in converted ? converted.skipped.replace(/^.*?: /, "") : "",
    };
  });

  useEffect(() => {
    fetch("/api/tournaments")
      .then((r) => r.json())
      .then(setList)
      .catch(() => setList([]));
  }, []);
  // Default to the tournament being worked on, and to the main draws.
  useEffect(() => {
    if (!list || !info || target) return;
    setTarget(list.find((t) => t.id === info.active)?.id ?? list[0]?.id ?? NEW);
  }, [list, info]);
  useEffect(() => {
    setChosen(new Set(draws.filter((d) => !d.problem && !d.qualifying).map((d) => d.id)));
  }, [payload]);

  if (!payload) {
    return (
      <div className="page">
        <div className="bar">
          <span className="bar-title">Import from BWF</span>
          <button onClick={() => go("/")}>Home</button>
        </div>
        <div className="content narrow-content">
          <p className="empty">No draws were received. Go back to the BWF Draws page and click the button again.</p>
        </div>
      </div>
    );
  }

  const toggle = (id: string) => {
    const next = new Set(chosen);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setChosen(next);
  };

  const run = async () => {
    setBusy(true);
    setError("");
    try {
      let id = target;
      if (id === NEW) {
        const created = await fetch("/api/tournaments", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ name: payload.name ?? "BWF tournament" }),
        });
        id = ((await created.json()) as { id: string }).id;
      }
      const response = await fetch(`/api/tournaments/${id}/import-bwf`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: payload.id,
          format,
          draws: payload.draws.filter((d) => chosen.has(String(d.info.value))),
        }),
      });
      const result = (await response.json()) as { imported?: string[]; skipped?: string[]; error?: string };
      if (result.error) setError(result.error);
      else setReport({ id, imported: result.imported ?? [], skipped: result.skipped ?? [] });
    } catch {
      setError("The import failed. Check the scoreboard is still running.");
    }
    setBusy(false);
  };

  return (
    <div className="page">
      <div className="bar">
        <span className="bar-title">Import from BWF</span>
        <button onClick={() => go("/")}>Home</button>
      </div>
      <div className="content narrow-content">
        <h1>{payload.name ?? "BWF tournament"}</h1>

        {report ? (
          <div className="stack">
            <p>{report.imported.length ? `Imported: ${report.imported.join(", ")}.` : "Nothing was imported."}</p>
            {report.skipped.map((reason) => (
              <p key={reason} className="muted">
                {reason}
              </p>
            ))}
            <div>
              <button className="go" onClick={() => go(`/t/${report.id}/events`)}>
                Open the tournament
              </button>
            </div>
          </div>
        ) : (
          <div className="stack">
            <table className="list">
              <thead>
                <tr>
                  <th />
                  <th>Draw</th>
                  <th>Entries</th>
                </tr>
              </thead>
              <tbody>
                {draws.map((d) => (
                  <tr key={d.id}>
                    <td className="flag-col">
                      <input
                        type="checkbox"
                        aria-label={`Import ${d.name}`}
                        disabled={!!d.problem}
                        checked={chosen.has(d.id)}
                        onChange={() => toggle(d.id)}
                      />
                    </td>
                    <td>{d.name}</td>
                    <td className={d.problem ? "muted" : undefined}>{d.problem || d.entries}</td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="row section">
              <label className="grow">
                Import into
                <select value={target} onChange={(e) => setTarget(e.target.value)}>
                  {(list ?? []).map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                  <option value={NEW}>A new tournament</option>
                </select>
              </label>
              <label className="grow">
                Scoring
                <select value={format} onChange={(e) => setFormat(e.target.value)}>
                  {Object.entries(FORMATS).map(([key, f]) => (
                    <option key={key} value={key}>
                      {f.label}
                    </option>
                  ))}
                </select>
              </label>
              <button className="go" disabled={busy || chosen.size === 0 || !target} onClick={run}>
                {busy ? "Importing…" : `Import ${chosen.size} ${chosen.size === 1 ? "draw" : "draws"}`}
              </button>
            </div>
            {error && <p className="import-error">{error}</p>}
            <p className="hint">
              Each draw becomes an event with the same bracket, seeds and byes. Places still waiting for a
              qualifier are kept as named placeholders; import again once BWF has filled them in, and the event is
              replaced as long as none of its matches has been played.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
