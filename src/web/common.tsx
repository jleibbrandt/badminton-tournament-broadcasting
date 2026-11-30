import { createContext, useContext, useMemo, useState } from "react";
import { DEFAULT_SETTINGS, type AppSettings, type Info } from "../shared/protocol";

export const InfoContext = createContext<Info | null>(null);

/** This PC's settings, and a way to change them. */
export const SettingsContext = createContext<{ settings: AppSettings; save: (next: AppSettings) => void }>({
  settings: DEFAULT_SETTINGS,
  save: () => {},
});

export interface Country {
  code: string;
  name: string;
}

const HOME_NATIONS: Record<string, string> = {
  "gb-eng": "England",
  "gb-sct": "Scotland",
  "gb-wls": "Wales",
  "gb-nir": "Northern Ireland",
};

function countryList(codes: string[]): Country[] {
  const names = new Intl.DisplayNames(["en"], { type: "region" });
  const list: Country[] = [];
  for (const code of codes) {
    let name = HOME_NATIONS[code];
    if (!name && /^[a-z]{2}$/.test(code)) {
      try {
        const found = names.of(code.toUpperCase());
        if (found && found.toLowerCase() !== code) name = found;
      } catch {
        // Not a region code the browser knows; leave it out.
      }
    }
    if (name) list.push({ code, name });
  }
  return list.sort((a, b) => a.name.localeCompare(b.name));
}

export function useCountries(): Country[] {
  const info = useContext(InfoContext);
  return useMemo(() => countryList(info?.flags ?? []), [info]);
}

/** Finds a country from a pasted code ("za") or name ("South Africa"). */
export function matchCountry(countries: Country[], text: string): string {
  const wanted = text.trim().toLowerCase();
  if (!wanted) return "";
  return countries.find((c) => c.code === wanted || c.name.toLowerCase() === wanted)?.code ?? "";
}

export function CountrySelect(props: {
  value: string;
  onChange: (code: string) => void;
  onBlur?: () => void;
  autoFocus?: boolean;
}) {
  const countries = useCountries();
  return (
    <select
      aria-label="Country"
      autoFocus={props.autoFocus}
      value={props.value}
      onBlur={props.onBlur}
      onChange={(e) => props.onChange(e.target.value)}
    >
      <option value="">No flag</option>
      {countries.map((c) => (
        <option key={c.code} value={c.code}>
          {c.name}
        </option>
      ))}
    </select>
  );
}

export function Flag({ code }: { code: string }) {
  return code ? <img className="flag" src={`/flags/${code}.svg`} alt="" /> : <span className="flag" />;
}

/** A read-only address with a Copy button. */
export function CopyField({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      // Clipboard access needs a secure context; fall back to the old command.
      const input = document.createElement("input");
      input.value = value;
      document.body.append(input);
      input.select();
      document.execCommand("copy");
      input.remove();
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };
  return (
    <span className="copy-field">
      <code>{value}</code>
      <button className="small" onClick={copy}>
        {copied ? "Copied" : "Copy"}
      </button>
    </span>
  );
}

export function go(path: string): void {
  location.hash = path;
}
