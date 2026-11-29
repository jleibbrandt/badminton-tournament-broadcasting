// Importing draws published on bwfbadminton.com.
//
// The site only serves people using an ordinary browser, so the app cannot
// fetch a draw itself. Instead a bookmark button (see bwfBookmarklet) runs on
// the BWF draws page in the user's own browser, reads the draws the way the
// page's draw menu does, and hands them to the app, which converts them here.
import type { EventType } from "./scoring";
import type { ImportDraw, ImportSlot } from "./tournament";

export interface BwfLink {
  tournamentId: string;
  /** e.g. https://bwfbadminton.com/tournament/5276/yonex-sunrise-guwahati-masters-2026 */
  base: string;
}

export function parseBwfLink(link: string): BwfLink | null {
  let url: URL;
  try {
    url = new URL(link.trim());
  } catch {
    return null;
  }
  if (!/^(www\.)?bwfbadminton\.com$/.test(url.hostname)) return null;
  const found = url.pathname.match(/^\/tournament\/(\d+)\/([a-z0-9-]+)/i);
  if (!found) return null;
  return { tournamentId: found[1]!, base: `https://bwfbadminton.com/tournament/${found[1]}/${found[2]}` };
}

/** One entry in the tournament's list of draws. */
export interface BwfDrawInfo {
  /** The draw id. */
  value: string;
  /** e.g. "MS" or "MS - Qualification". */
  text: string;
  qualification: number;
  /** 1 is a group (round-robin) draw; the others are knockouts. */
  type: number;
  slug: string;
  doubles: boolean;
}

interface BwfTeam {
  teamName: string | null;
  players: { nameDisplay: string; countryCode: string | null }[];
}

interface BwfMatch {
  roundName: string;
  // Only first-round matches need their teams; later rounds just give the bracket its shape.
  team1?: BwfTeam | null;
  team2?: BwfTeam | null;
  team1seed?: string | null;
  team2seed?: string | null;
}

/** Draw data: matches keyed "<round>-<position>", both counted from zero. */
export type BwfDrawData = Record<string, { match: BwfMatch }>;

/** What the bookmark button sends to the app. */
export interface BwfPayload {
  /** BWF's tournament id. */
  id: string | number;
  name?: string;
  draws: { info: BwfDrawInfo; data: BwfDrawData | null }[];
}

/** Where the app receives a payload: <app>/#/bwf-import/<encoded payload>. */
export const BWF_IMPORT_ROUTE = "bwf-import";

/** The bookmark button: a javascript: address to keep on the bookmarks bar.
 *  Clicked on a BWF tournament Draws page, it finds the page's draw component,
 *  loads each draw through the page's own data calls, keeps only what an
 *  import needs, and opens the app with the result. */
export function bwfBookmarklet(appOrigin: string): string {
  const code = `(async()=>{try{
let vm;for(const el of document.querySelectorAll('*')){const v=el.__vue__;if(v&&typeof v.drawChange==='function'&&Array.isArray(v.drawOptions)){vm=v;break}}
if(!vm||typeof axios==='undefined'){alert('Open the Draws page of a tournament on bwfbadminton.com first, then click this button again.');return}
document.title='Reading draws…';
const team=x=>x?{teamName:x.teamName,players:(x.players||[]).map(p=>({nameDisplay:p.nameDisplay,countryCode:p.countryCode}))}:null;
const draws=[];
for(const o of vm.drawOptions){
const info={value:o.value,text:o.text,qualification:o.qualification,type:o.type,slug:o.slug,doubles:o.doubles};
if(o.type===1){draws.push({info,data:null});continue}
const r=await axios.get(vm.extranetLvUrl+'/api/vue-tournament-draw-data',{params:{tmtTab:'draw',tmtId:vm.tournamentId,drawId:o.value}});
const data={};
for(const[k,v]of Object.entries(r.data.results||{})){const m=v.match||{};data[k]={match:k.startsWith('0-')?{roundName:m.roundName,team1:team(m.team1),team2:team(m.team2),team1seed:m.team1seed,team2seed:m.team2seed}:{roundName:m.roundName}}}
draws.push({info,data})}
location.href=${JSON.stringify(appOrigin)}+'/#/${BWF_IMPORT_ROUTE}/'+encodeURIComponent(JSON.stringify({id:vm.tournamentId,name:vm.tournamentInfo&&vm.tournamentInfo.name,draws}))
}catch(e){alert('Could not read the draws: '+e)}})()`;
  return "javascript:" + encodeURIComponent(code.replace(/\n/g, ""));
}

export function parseBwfPayload(encoded: string): BwfPayload | null {
  try {
    const payload = JSON.parse(decodeURIComponent(encoded)) as BwfPayload;
    return payload && Array.isArray(payload.draws) ? payload : null;
  } catch {
    return null;
  }
}

const ROUND_LABELS: Record<string, string> = {
  R128: "Round of 128",
  R64: "Round of 64",
  R32: "Round of 32",
  R16: "Round of 16",
  QF: "Quarter-final",
  SF: "Semi-final",
  Final: "Final",
};

export type Converted = { command: ImportDraw } | { skipped: string };

export function convertBwfDraw(
  tournamentId: string,
  info: BwfDrawInfo,
  data: BwfDrawData,
  format: string,
): Converted {
  if (info.type === 1) return { skipped: `${info.text}: group draws cannot be imported` };
  const type = info.text.trim().slice(0, 2).toUpperCase();
  if (!["MS", "WS", "MD", "WD", "XD"].includes(type)) return { skipped: `${info.text}: not a singles or doubles event` };

  const rounds: { label: string; matches: BwfMatch[] }[] = [];
  for (const [key, value] of Object.entries(data ?? {})) {
    const [round, position] = key.split("-").map(Number);
    if (!Number.isInteger(round) || !Number.isInteger(position) || !value?.match) continue;
    rounds[round!] ??= { label: "", matches: [] };
    rounds[round!]!.matches[position!] = value.match;
    rounds[round!]!.label = ROUND_LABELS[value.match.roundName] ?? value.match.roundName ?? "";
  }
  const complete = rounds.length > 0 && [...rounds].every((r) => r && [...r.matches].every(Boolean));
  // A knockout halves each round. Anything else (e.g. a group stage) is not supported.
  const halves = rounds.every((r, i) => i === 0 || r.matches.length * 2 === rounds[i - 1]!.matches.length);
  if (!complete || !halves) return { skipped: `${info.text}: not a knockout draw` };

  const slot = (team?: BwfTeam | null, seed?: string | null): ImportSlot => {
    const players = (team?.players ?? [])
      .filter((p) => p?.nameDisplay)
      .map((p) => ({ name: p.nameDisplay, country: flagCode(p.countryCode) }));
    if (players.length) return { players, seed: parseInt(seed ?? "", 10) || null };
    const name = team?.teamName?.trim();
    // "Bye" is an empty position; anything else is a place held for someone
    // not yet known, such as "Qualification - Q2".
    if (!name || /^bye$/i.test(name)) return null;
    return { players: [{ name, country: "" }], seed: null, placeholder: name };
  };
  const slots = rounds[0]!.matches.flatMap((m) => [slot(m.team1, m.team1seed), slot(m.team2, m.team2seed)]);
  if (slots.every((s) => s === null)) return { skipped: `${info.text}: the draw has not been published yet` };

  return {
    command: {
      t: "importDraw",
      source: `bwf:${tournamentId}:${info.value}`,
      name: info.text.trim(),
      type: type as EventType,
      format,
      rounds: rounds.map((r) => ({ label: info.qualification ? `Qualifying ${r.label}`.trim() : r.label, matches: r.matches.length })),
      slots,
    },
  };
}

// BWF uses Olympic-style three-letter codes; the flags are filed under
// two-letter ISO codes. Codes missing here simply get no flag.
const FLAG_CODES: Record<string, string> = {
  AFG: "af", ALB: "al", ALG: "dz", AND: "ad", ANG: "ao", ARG: "ar", ARM: "am", ARU: "aw", AUS: "au", AUT: "at",
  AZE: "az", BAH: "bs", BAN: "bd", BAR: "bb", BEL: "be", BEN: "bj", BER: "bm", BHU: "bt", BIH: "ba", BLR: "by",
  BOL: "bo", BOT: "bw", BRA: "br", BRN: "bh", BRU: "bn", BUL: "bg", BUR: "bf", CAM: "kh", CAN: "ca", CAY: "ky",
  CHI: "cl", CHN: "cn", CIV: "ci", CMR: "cm", COD: "cd", COK: "ck", COL: "co", CRC: "cr", CRO: "hr", CUB: "cu",
  CUR: "cw", CYP: "cy", CZE: "cz", DEN: "dk", DOM: "do", ECU: "ec", EGY: "eg", ENG: "gb-eng", ERI: "er",
  ESA: "sv", ESP: "es", EST: "ee", ETH: "et", FIJ: "fj", FIN: "fi", FRA: "fr", FRO: "fo", GBR: "gb", GEO: "ge",
  GER: "de", GHA: "gh", GIB: "gi", GRE: "gr", GRL: "gl", GUA: "gt", GUM: "gu", GUY: "gy", HAI: "ht", HKG: "hk",
  HON: "hn", HUN: "hu", INA: "id", IND: "in", IRI: "ir", IRL: "ie", IRQ: "iq", ISL: "is", ISR: "il", ITA: "it",
  JAM: "jm", JOR: "jo", JPN: "jp", KAZ: "kz", KEN: "ke", KGZ: "kg", KIR: "ki", KOR: "kr", KOS: "xk", KSA: "sa",
  KUW: "kw", LAO: "la", LAT: "lv", LBA: "ly", LBN: "lb", LES: "ls", LIE: "li", LTU: "lt", LUX: "lu", MAC: "mo",
  MAD: "mg", MAR: "ma", MAS: "my", MAW: "mw", MDA: "md", MDV: "mv", MEX: "mx", MGL: "mn", MKD: "mk", MLI: "ml",
  MLT: "mt", MNE: "me", MON: "mc", MOZ: "mz", MRI: "mu", MYA: "mm", NAM: "na", NCA: "ni", NCL: "nc", NED: "nl",
  NEP: "np", NGR: "ng", NIR: "gb-nir", NOR: "no", NZL: "nz", OMA: "om", PAK: "pk", PAN: "pa", PAR: "py",
  PER: "pe", PHI: "ph", PLE: "ps", PNG: "pg", POL: "pl", POR: "pt", PRK: "kp", PUR: "pr", QAT: "qa", REU: "re",
  ROU: "ro", RSA: "za", RUS: "ru", RWA: "rw", SAM: "ws", SCO: "gb-sct", SEN: "sn", SEY: "sc", SGP: "sg",
  SLE: "sl", SLO: "si", SOL: "sb", SRB: "rs", SRI: "lk", SUD: "sd", SUI: "ch", SUR: "sr", SVK: "sk", SWE: "se",
  SWZ: "sz", SYR: "sy", TAH: "pf", TAN: "tz", TGA: "to", THA: "th", TJK: "tj", TKM: "tm", TLS: "tl", TOG: "tg",
  TPE: "tw", TTO: "tt", TUN: "tn", TUR: "tr", UAE: "ae", UGA: "ug", UKR: "ua", URU: "uy", USA: "us", UZB: "uz",
  VEN: "ve", VIE: "vn", WAL: "gb-wls", YEM: "ye", ZAM: "zm", ZIM: "zw",
};

export function flagCode(bwfCode: string | null | undefined): string {
  return FLAG_CODES[(bwfCode ?? "").toUpperCase()] ?? "";
}
