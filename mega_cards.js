import { esc, tg } from "./data.js";

export const SET_NAMES = {
  1: "SET 1 • MARQUEE LEGENDS",
  2: "SET 2 • EXPLOSIVE BATTERS",
  3: "SET 3 • ELITE ALL-ROUNDERS",
  4: "SET 4 • WICKETKEEPERS",
  5: "SET 5 • PACE SPEARHEADS",
  6: "SET 6 • SPIN WIZARDS",
  7: "SET 7 • UNCAPPED & GEMS"
};

const ROLE_FULL = { BAT: "BATTER", AR: "ALL-ROUNDER", WK: "WICKETKEEPER", FAST: "FAST BOWLER", SPIN: "SPIN BOWLER" };
const TEAM_COL = {
  MI: "#005EB8", CSK: "#F5C518", RCB: "#E51937", KKR: "#6D28D9", SRH: "#FF6B00",
  RR: "#EC4899", DC: "#2563EB", PBKS: "#DC2626", GT: "#38BDF8", LSG: "#00E5FF"
};

const fmtCr = (n) => {
  const v = Number(n);
  return v < 1 ? `₹${Math.round(v * 100)} LAKH` : `₹${v.toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")} CRORE`;
};

async function toDataUri(url, headers = {}) {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(2500) });
    if (!res.ok) return null;
    const type = res.headers.get("content-type") || "image/png";
    const bytes = new Uint8Array(await res.arrayBuffer());
    let bin = "";
    for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
    return `data:${type};base64,${btoa(bin)}`;
  } catch { return null; }
}

const IPL_IDS = {
  "Virat Kohli": 2, "MS Dhoni": 57, "Rohit Sharma": 6, "Jasprit Bumrah": 9,
  "Hardik Pandya": 54, "Suryakumar Yadav": 174, "Ravindra Jadeja": 46, "Rishabh Pant": 18,
  "KL Rahul": 19, "Shubman Gill": 62, "Shreyas Iyer": 12, "Sanju Samson": 190,
  "Sunil Narine": 156, "Andre Russell": 141, "Rashid Khan": 218, "Jos Buttler": 182,
  "Yuzvendra Chahal": 10, "Mohammed Siraj": 63, "Ruturaj Gaikwad": 102, "Yashasvi Jaiswal": 533,
  "Rinku Singh": 152, "Pat Cummins": 33, "Travis Head": 37, "Heinrich Klaasen": 202,
  "Mitchell Starc": 31, "Trent Boult": 66, "Glenn Maxwell": 28, "Faf du Plessis": 94
};

const WIKI_SLUGS = {
  "Steve Smith": "Steve_Smith_(cricketer)"
};

async function fetchWikiPortrait(name) {
  const iplId = IPL_IDS[name];
  if (iplId) {
    for (const yr of ["2025", "2024"]) {
      const img = await toDataUri(`https://documents.iplt20.com/ipl/IPLHeadshot${yr}/${iplId}.png`);
      if (img) return img;
    }
  }

  try {
    const q = encodeURIComponent(name.trim());
    const res = await fetch(`https://www.thesportsdb.com/api/v1/json/123/searchplayers.php?p=${q}`, {
      signal: AbortSignal.timeout(2200)
    });
    if (res.ok) {
      const data = await res.json();
      const p = (data?.player || []).find((x) => x.strSport === "Cricket") || data?.player?.[0];
      const src = p?.strCutout || p?.strThumb;
      if (src) {
        const img = await toDataUri(src);
        if (img) return img;
      }
    }
  } catch {}

  try {
    const slug = encodeURIComponent(WIKI_SLUGS[name] || name.trim().replace(/\s+/g, "_"));
    const res = await fetch(`https://en.wikipedia.org/api/rest_v1/page/summary/${slug}`, {
      headers: { "User-Agent": "PrimePitchBot/1.0" },
      signal: AbortSignal.timeout(2000)
    });
    if (!res.ok) return null;
    const data = await res.json();
    const src = data?.thumbnail?.source || data?.originalimage?.source;
    return src ? await toDataUri(src, { "User-Agent": "PrimePitchBot/1.0" }) : null;
  } catch { return null; }
}

async function fetchTeamLogo(code) {
  const upper = code.toUpperCase();
  return (
    (await toDataUri(`https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos/${upper}.png`)) ||
    (await toDataUri(`https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos/${code.toLowerCase()}.png`))
  );
                 }

async function fetchPfp(env, userId) {
  try {
    const p = await tg(env, "getUserProfilePhotos", { user_id: userId, limit: 1 });
    const fid = p?.result?.photos?.[0]?.[0]?.file_id;
    if (!fid) return null;
    const f = await tg(env, "getFile", { file_id: fid });
    if (!f?.result?.file_path) return null;
    return toDataUri(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${f.result.file_path}`);
  } catch { return null; }
}

function stadiumWrap(w, h, body, glow = "#00E5FF") {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#09101D"/><stop offset="55%" stop-color="#0E1726"/><stop offset="100%" stop-color="#070D17"/>
    </linearGradient>
    <radialGradient id="fl1" cx="15%" cy="0%" r="65%">
      <stop offset="0%" stop-color="${glow}" stop-opacity="0.26"/><stop offset="100%" stop-color="${glow}" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="fl2" cx="88%" cy="100%" r="60%">
      <stop offset="0%" stop-color="#00E676" stop-opacity="0.18"/><stop offset="100%" stop-color="#00E676" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="neon" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#00E5FF"/><stop offset="100%" stop-color="#00E676"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#fl1)"/>
  <rect width="${w}" height="${h}" fill="url(#fl2)"/>
  <g stroke="#00E5FF" stroke-opacity="0.06" stroke-width="1.5">
    <line x1="0" y1="180" x2="${w}" y2="0"/><line x1="0" y1="360" x2="${w}" y2="180"/>
    <line x1="0" y1="${h}" x2="${w}" y2="${h - 180}"/>
  </g>
  <rect x="18" y="18" width="${w - 36}" height="${h - 36}" rx="28" fill="none" stroke="url(#neon)" stroke-opacity="0.45" stroke-width="2.5"/>
  <rect x="18" y="18" width="${w - 36}" height="8" rx="4" fill="url(#neon)"/>
  ${body}
</svg>`;
}

const SILHOUETTE = `<g fill="#16263F" stroke="#00E5FF" stroke-opacity="0.5" stroke-width="3">
  <circle cx="400" cy="300" r="64"/>
  <path d="M275 520 C275 415 330 378 400 378 C470 378 525 415 525 520 Z"/>
</g>`;

const GAVEL_ICON = `<g transform="translate(302,68)" fill="#0E1726">
  <rect x="0" y="6" width="18" height="10" rx="2" transform="rotate(-35 9 11)"/>
  <rect x="10" y="12" width="18" height="5" rx="2" transform="rotate(55 19 14)"/>
</g>`;

// 1. LOBBY RULES CARD (4:5 800x1000)
export function renderMegaRulesSvg() {
  const row = (y, num, title, desc) => `
    <rect x="52" y="${y}" width="696" height="122" rx="20" fill="#122036" stroke="#00E5FF" stroke-opacity="0.28" stroke-width="1.5"/>
    <rect x="74" y="${y + 28}" width="66" height="66" rx="16" fill="#0E1726" stroke="#00E676" stroke-width="2"/>
    <text x="107" y="${y + 72}" fill="#00E676" font-family="Arial,sans-serif" font-size="30" font-weight="900" text-anchor="middle">${num}</text>
    <text x="164" y="${y + 54}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="25" font-weight="900">${title}</text>
    <text x="164" y="${y + 88}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="19" font-weight="700">${desc}</text>`;
  const body = `
    <text x="400" y="92" fill="#00E5FF" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="4" text-anchor="middle">PRIME PITCH ESPORTS</text>
    <text x="400" y="160" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="54" font-weight="900" text-anchor="middle">MEGA AUCTION</text>
    <rect x="210" y="182" width="380" height="4" rx="2" fill="url(#neon)"/>
    ${row(230, "01", "₹120 CRORE PURSE", "Build 18–24 players • Max 6 Overseas allowed")}
    ${row(374, "02", "260 ALL-TIME IPL STARS", "7 Sets • Ratings hidden — bid on pure cricket IQ")}
    ${row(518, "03", "LIVE 10s AUTO-HAMMER", "Instant +50L / +1 Cr / +2 Cr / +5 Cr war room")}
    ${row(662, "04", "DYNAMIC XI PLAYOFFS", "Pitch + Hot/Cold Form engine crowns the Champion")}
    <rect x="110" y="838" width="580" height="78" rx="20" fill="url(#neon)"/>
    <text x="400" y="886" fill="#09101D" font-family="Arial,sans-serif" font-size="26" font-weight="900" letter-spacing="2" text-anchor="middle">CLAIM YOUR FRANCHISE BELOW</text>`;
  return stadiumWrap(800, 1000, body);
}

// 2. LIVE PLAYER LOT CARD (4:5 FIFA / ESPORTS CARD + LIVE WIKI PORTRAIT)
export async function renderMegaPlayerSvg(p, lot, tot) {
  const portrait = await fetchWikiPortrait(p.name);
  const nameSize = p.name.length > 17 ? 38 : p.name.length > 13 ? 45 : 54;
  const originTag = p.os ? "OVERSEAS" : "INDIAN";
  const roleTag = ROLE_FULL[p.role] || p.role;

  const photoLayer = portrait
    ? `<clipPath id="pclip"><polygon points="200,185 600,185 630,220 630,520 570,585 230,585 170,520 170,220"/></clipPath>
       <image href="${portrait}" x="170" y="185" width="460" height="400" clip-path="url(#pclip)" preserveAspectRatio="xMidYMin slice"/>`
    : SILHOUETTE;

  const body = `
    <rect x="48" y="48" width="10" height="32" rx="5" fill="#00E5FF"/>
    <text x="72" y="73" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="2">PRIME PITCH • LIVE</text>
    <rect x="598" y="46" width="154" height="38" rx="19" fill="#122036" stroke="#00E5FF" stroke-opacity="0.5" stroke-width="1.5"/>
    <text x="675" y="71" fill="#00E5FF" font-family="Arial,sans-serif" font-size="18" font-weight="900" text-anchor="middle">LOT #${lot} / ${tot}</text>

    <rect x="190" y="108" width="420" height="42" rx="21" fill="#122036" stroke="#00E676" stroke-opacity="0.65" stroke-width="1.5"/>
    <text x="400" y="135" fill="#00E676" font-family="Arial,sans-serif" font-size="18" font-weight="900" letter-spacing="2" text-anchor="middle">${SET_NAMES[p.set] || "MEGA POOL"}</text>

    <polygon points="200,185 600,185 630,220 630,520 570,585 230,585 170,520 170,220" fill="#101D33" stroke="url(#neon)" stroke-width="4"/>
    ${photoLayer}
    <polygon points="200,185 600,185 630,220 630,520 570,585 230,585 170,520 170,220" fill="none" stroke="url(#neon)" stroke-width="4"/>

    <rect x="215" y="610" width="370" height="40" rx="20" fill="#122036" stroke="#00E5FF" stroke-opacity="0.5" stroke-width="1.5"/>
    <text x="400" y="636" fill="#00E5FF" font-family="Arial,sans-serif" font-size="18" font-weight="900" letter-spacing="2" text-anchor="middle">${originTag}  •  ${roleTag}</text>

    <text x="400" y="720" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="${nameSize}" font-weight="900" text-anchor="middle">${esc(p.name.toUpperCase())}</text>

    <rect x="108" y="768" width="584" height="136" rx="24" fill="#122036" stroke="url(#neon)" stroke-width="2.5"/>
    <text x="400" y="810" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800" letter-spacing="3" text-anchor="middle">BASE PRICE</text>
    <text x="400" y="874" fill="#00E676" font-family="Arial,sans-serif" font-size="52" font-weight="900" text-anchor="middle">${fmtCr(p.base)}</text>

    <text x="400" y="948" fill="#64748B" font-family="Arial,sans-serif" font-size="17" font-weight="800" letter-spacing="2" text-anchor="middle">RATINGS HIDDEN  •  BID ON PURE IPL KNOWLEDGE</text>`;
  return stadiumWrap(800, 1000, body);
}

// 3. SOLD STAMP CARD (4:5 800x1000 + PLAYER PORTRAIT + FRANCHISE LOGO)
export async function renderMegaSoldSvg(team, name, price, mgr) {
  const [logo, portrait] = await Promise.all([fetchTeamLogo(team), fetchWikiPortrait(name)]);
  const col = TEAM_COL[team] || "#00E5FF";
  const nameSize = name.length > 17 ? 38 : name.length > 13 ? 44 : 52;

  const pImg = portrait
    ? `<clipPath id="sclip"><circle cx="265" cy="340" r="118"/></clipPath>
       <circle cx="265" cy="340" r="124" fill="#101D33" stroke="#00E5FF" stroke-width="4"/>
       <image href="${portrait}" x="147" y="222" width="236" height="236" clip-path="url(#sclip)" preserveAspectRatio="xMidYMin slice"/>`
    : `<circle cx="265" cy="340" r="120" fill="#101D33" stroke="#00E5FF" stroke-width="4"/>
       <text x="265" y="362" fill="#00E5FF" font-family="Arial,sans-serif" font-size="64" font-weight="900" text-anchor="middle">${esc(name.slice(0, 2).toUpperCase())}</text>`;

  const lImg = logo
    ? `<circle cx="535" cy="340" r="120" fill="#101D33" stroke="${col}" stroke-width="4"/>
       <image href="${logo}" x="440" y="245" width="190" height="190" preserveAspectRatio="xMidYMid meet"/>`
    : `<circle cx="535" cy="340" r="120" fill="#101D33" stroke="${col}" stroke-width="4"/>
       <text x="535" y="362" fill="${col}" font-family="Arial,sans-serif" font-size="60" font-weight="900" text-anchor="middle">${esc(team)}</text>`;

  const body = `
    <rect x="260" y="54" width="280" height="60" rx="30" fill="#00E676"/>
    ${GAVEL_ICON}
    <text x="418" y="95" fill="#09101D" font-family="Arial,sans-serif" font-size="32" font-weight="900" letter-spacing="4" text-anchor="middle">SOLD!</text>
    ${pImg}
    ${lImg}
    <text x="400" y="352" fill="#00E676" font-family="Arial,sans-serif" font-size="34" font-weight="900" text-anchor="middle">➔</text>
    <text x="400" y="556" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="${nameSize}" font-weight="900" text-anchor="middle">${esc(name.toUpperCase())}</text>
    <rect x="108" y="612" width="584" height="172" rx="26" fill="#122036" stroke="${col}" stroke-width="3"/>
    <text x="400" y="662" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="800" letter-spacing="3" text-anchor="middle">SOLD TO ${esc(team)}</text>
    <text x="400" y="744" fill="#00E676" font-family="Arial,sans-serif" font-size="62" font-weight="900" text-anchor="middle">${fmtCr(price)}</text>
    <text x="400" y="876" fill="#00E5FF" font-family="Arial,sans-serif" font-size="24" font-weight="800" letter-spacing="2" text-anchor="middle">MANAGER: ${esc(mgr.toUpperCase().slice(0, 20))}</text>`;
  return stadiumWrap(800, 1000, body, col);
}

// 4. SQUAD TRACKER CARD (/mysquad — 4:5 800x1000)
export async function renderMegaSquadSvg(team, mgr, purse, c, count, os, tip) {
  const logo = await fetchTeamLogo(team);
  const col = TEAM_COL[team] || "#00E5FF";
  const box = (x, y, lbl, val) => `
    <rect x="${x}" y="${y}" width="212" height="126" rx="18" fill="#122036" stroke="#00E5FF" stroke-opacity="0.28" stroke-width="1.5"/>
    <text x="${x + 106}" y="${y + 44}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800" text-anchor="middle">${lbl}</text>
    <text x="${x + 106}" y="${y + 98}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${val}</text>`;

  const body = `
    ${logo ? `<image href="${logo}" x="54" y="54" width="110" height="110" preserveAspectRatio="xMidYMid meet"/>` : ""}
    <text x="188" y="102" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="44" font-weight="900">${esc(team)} SQUAD</text>
    <text x="188" y="144" fill="#00E5FF" font-family="Arial,sans-serif" font-size="22" font-weight="800">MANAGER: ${esc(mgr.toUpperCase().slice(0, 18))}</text>
    <rect x="52" y="196" width="696" height="130" rx="22" fill="#122036" stroke="url(#neon)" stroke-width="2"/>
    <text x="186" y="242" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800" text-anchor="middle">PURSE LEFT</text>
    <text x="186" y="298" fill="#00E676" font-family="Arial,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${fmtCr(purse)}</text>
    <text x="424" y="242" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800" text-anchor="middle">PLAYERS</text>
    <text x="424" y="298" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${count}/24</text>
    <text x="634" y="242" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800" text-anchor="middle">OVERSEAS</text>
    <text x="634" y="298" fill="#00E5FF" font-family="Arial,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${os}/6</text>
    ${box(52, 366, "BATTERS", c.BAT || 0)}${box(294, 366, "ALL-ROUNDERS", c.AR || 0)}${box(536, 366, "KEEPERS", c.WK || 0)}
    ${box(170, 522, "FAST BOWLERS", c.FAST || 0)}${box(418, 522, "SPINNERS", c.SPIN || 0)}
    <rect x="52" y="700" width="696" height="190" rx="22" fill="#101D33" stroke="#00E676" stroke-opacity="0.55" stroke-width="2"/>
    <text x="400" y="754" fill="#00E676" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="3" text-anchor="middle">ASSISTANT COACH TIP</text>
    <text x="400" y="822" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="700" text-anchor="middle">${esc(tip.slice(0, 52))}</text>`;
  return stadiumWrap(800, 1000, body, col);
}

// 5. PLAYOFF MATCH RESULT CARD (4:5 800x1000)
export async function renderMegaMatchSvg(m) {
  const [l1, l2] = await Promise.all([fetchTeamLogo(m.t1), fetchTeamLogo(m.t2)]);
  const pitchClean = (m.pitch || "STADIUM PITCH").replace(/[^\w\s&]/g, "").trim();
  const body = `
    <text x="400" y="84" fill="#00E5FF" font-family="Arial,sans-serif" font-size="24" font-weight="900" letter-spacing="3" text-anchor="middle">${esc(m.stage)}</text>
    <rect x="210" y="106" width="380" height="40" rx="20" fill="#122036" stroke="#00E676" stroke-width="1.5"/>
    <text x="400" y="132" fill="#00E676" font-family="Arial,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${esc(pitchClean)}</text>
    ${l1 ? `<image href="${l1}" x="120" y="196" width="160" height="160" preserveAspectRatio="xMidYMid meet"/>` : ""}
    ${l2 ? `<image href="${l2}" x="520" y="196" width="160" height="160" preserveAspectRatio="xMidYMid meet"/>` : ""}
    <text x="400" y="294" fill="#00E5FF" font-family="Arial,sans-serif" font-size="38" font-weight="900" text-anchor="middle">VS</text>
    <text x="200" y="420" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="40" font-weight="900" text-anchor="middle">${esc(m.t1)}</text>
    <text x="200" y="478" fill="#00E5FF" font-family="Arial,sans-serif" font-size="46" font-weight="900" text-anchor="middle">${esc(m.s1)}</text>
    <text x="600" y="420" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="40" font-weight="900" text-anchor="middle">${esc(m.t2)}</text>
    <text x="600" y="478" fill="#00E5FF" font-family="Arial,sans-serif" font-size="46" font-weight="900" text-anchor="middle">${esc(m.s2)}</text>
    <rect x="80" y="534" width="640" height="76" rx="20" fill="url(#neon)"/>
    <text x="400" y="584" fill="#09101D" font-family="Arial,sans-serif" font-size="28" font-weight="900" text-anchor="middle">${esc(m.winner)} WON BY ${esc(m.margin)}</text>
    <rect x="80" y="652" width="640" height="252" rx="22" fill="#122036" stroke="#00E5FF" stroke-opacity="0.35" stroke-width="1.5"/>
    <text x="400" y="704" fill="#00E676" font-family="Arial,sans-serif" font-size="20" font-weight="900" letter-spacing="2" text-anchor="middle">MAN OF THE MATCH</text>
    <text x="400" y="752" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="32" font-weight="900" text-anchor="middle">${esc(m.motm)} — ${esc(m.motmStat)}</text>
    <line x1="120" y1="784" x2="680" y2="784" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="1.5"/>
    <text x="400" y="832" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="22" font-weight="700" text-anchor="middle">TOP BAT: ${esc(m.topBat)}</text>
    <text x="400" y="874" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="22" font-weight="700" text-anchor="middle">TOP BOWL: ${esc(m.topBowl)}</text>`;
  return stadiumWrap(800, 1000, body);
}

// 6. GRAND CHAMPION CARD (4:5 800x1000)
export async function renderMegaChampSvg(team, mgr, pott, stat) {
  const logo = await fetchTeamLogo(team);
  const col = TEAM_COL[team] || "#00E676";
  const body = `
    <text x="400" y="92" fill="#00E676" font-family="Arial,sans-serif" font-size="24" font-weight="900" letter-spacing="4" text-anchor="middle">ALL-TIME MEGA AUCTION</text>
    <text x="400" y="162" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="60" font-weight="900" text-anchor="middle">CHAMPIONS</text>
    ${logo ? `<image href="${logo}" x="260" y="210" width="280" height="280" preserveAspectRatio="xMidYMid meet"/>` : ""}
    <text x="400" y="568" fill="#00E5FF" font-family="Arial,sans-serif" font-size="56" font-weight="900" text-anchor="middle">${esc(team)}</text>
    <text x="400" y="622" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="28" font-weight="800" text-anchor="middle">MANAGER: ${esc(mgr.toUpperCase().slice(0, 20))}</text>
    <rect x="96" y="704" width="608" height="168" rx="24" fill="#122036" stroke="url(#neon)" stroke-width="2.5"/>
    <text x="400" y="758" fill="#00E676" font-family="Arial,sans-serif" font-size="20" font-weight="900" letter-spacing="3" text-anchor="middle">PLAYER OF THE TOURNAMENT</text>
    <text x="400" y="828" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${esc(pott.toUpperCase())}</text>`;
  return stadiumWrap(800, 1000, body, col);
}

// 7. AUCTION MANAGER CARD (/manager — 4:5 800x1000)
export async function renderMegaManagerSvg(env, chatId, userId) {
  const gRow = await env.DB.prepare("SELECT * FROM mega_group_stats WHERE chat_id = ? AND user_id = ?").bind(chatId, userId).first();
  const wRow = await env.DB.prepare("SELECT * FROM mega_global_stats WHERE user_id = ?").bind(userId).first();
  const row = gRow || wRow || { name: "Manager", trophies: 0, wins: 0, matches: 0, finals: 0 };
  const pfp = await fetchPfp(env, userId);
  const winPct = row.matches ? `${Math.round((row.wins / row.matches) * 100)}%` : "0%";

  const av = pfp
    ? `<clipPath id="mav"><circle cx="400" cy="230" r="88"/></clipPath>
       <circle cx="400" cy="230" r="95" fill="none" stroke="url(#neon)" stroke-width="5"/>
       <image href="${pfp}" x="312" y="142" width="176" height="176" clip-path="url(#mav)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="400" cy="230" r="90" fill="#122036" stroke="url(#neon)" stroke-width="5"/>
       <text x="400" y="252" fill="#00E5FF" font-family="Arial,sans-serif" font-size="60" font-weight="900" text-anchor="middle">${esc((row.name || "M").slice(0, 2).toUpperCase())}</text>`;

  const box = (x, y, lbl, val, col) => `
    <rect x="${x}" y="${y}" width="336" height="170" rx="22" fill="#122036" stroke="#00E5FF" stroke-opacity="0.28" stroke-width="1.5"/>
    <text x="${x + 168}" y="${y + 52}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="800" text-anchor="middle">${lbl}</text>
    <text x="${x + 168}" y="${y + 128}" fill="${col}" font-family="Arial,sans-serif" font-size="56" font-weight="900" text-anchor="middle">${val}</text>`;

  const body = `
    <text x="400" y="74" fill="#00E5FF" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="3" text-anchor="middle">PRIME PITCH • AUCTION MANAGER</text>
    ${av}
    <text x="400" y="388" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${esc(row.name.slice(0, 18))}</text>
    <text x="400" y="432" fill="#00E676" font-family="Arial,sans-serif" font-size="22" font-weight="800" text-anchor="middle">${row.trophies >= 3 ? "DYNASTY OWNER" : row.trophies >= 1 ? "CHAMPION MANAGER" : "FRANCHISE OWNER"}</text>
    ${box(48, 488, "TROPHIES", row.trophies, "#00E676")}${box(416, 488, "MATCH WINS", row.wins, "#00E5FF")}
    ${box(48, 692, "WIN RATE", winPct, "#FFFFFF")}${box(416, 692, "FINALS", row.finals, "#38BDF8")}`;
  return stadiumWrap(800, 1000, body);
}

// 8. MEGA AUCTION LEADERBOARD (/megatable)
export async function renderMegaTableSvg(env, scope, metric, chatId) {
  const orderCol = metric === "wins" ? "wins DESC, trophies DESC" : metric === "pct" ? "(CAST(wins AS REAL)/MAX(1,matches)) DESC, wins DESC" : "trophies DESC, wins DESC";
  const sql = scope === "global"
    ? `SELECT name, trophies, wins, matches FROM mega_global_stats ORDER BY ${orderCol} LIMIT 10`
    : `SELECT name, trophies, wins, matches FROM mega_group_stats WHERE chat_id = ? ORDER BY ${orderCol} LIMIT 10`;
  const { results } = await (scope === "global" ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(chatId)).all();

  const title = `${scope === "global" ? "WORLDWIDE" : "GROUP"} • ${metric === "wins" ? "WINS" : metric === "pct" ? "WIN %" : "TROPHIES"}`;
  const h = 160 + Math.max(1, (results || []).length) * 66 + 34;
  let rows = "";

  if (!results || !results.length) {
    rows = `<text x="400" y="190" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="700" text-anchor="middle">No auction champions yet! Run /mega to start.</text>`;
  } else {
    results.forEach((r, i) => {
      const y = 132 + i * 66;
      const col = i === 0 ? "#00E676" : i === 1 ? "#00E5FF" : i === 2 ? "#38BDF8" : "#64748B";
      const pct = r.matches ? Math.round((r.wins / r.matches) * 100) : 0;
      const val = metric === "wins" ? `${r.wins} W` : metric === "pct" ? `${pct}%` : `${r.trophies} TITLES`;
      rows += `
        <rect x="38" y="${y}" width="724" height="54" rx="14" fill="${i < 3 ? "#12243D" : "#101B2E"}" stroke="${i === 0 ? "#00E676" : "#00E5FF"}" stroke-opacity="${i === 0 ? "0.7" : "0.18"}" stroke-width="1.5"/>
        <text x="68" y="${y + 35}" fill="${col}" font-family="Arial,sans-serif" font-size="22" font-weight="900">#${i + 1}</text>
        <text x="130" y="${y + 35}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="800">${esc(r.name.slice(0, 18))}</text>
        <text x="580" y="${y + 35}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="700" text-anchor="end">${r.wins}/${r.matches} W</text>
        <text x="742" y="${y + 35}" fill="${col}" font-family="Arial,sans-serif" font-size="20" font-weight="900" text-anchor="end">${val}</text>`;
    });
  }

  const body = `
    <rect x="38" y="36" width="10" height="34" rx="5" fill="#00E5FF"/>
    <text x="62" y="62" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="900" letter-spacing="2">MEGA AUCTION • ${title}</text>
    <line x1="38" y1="98" x2="762" y2="98" stroke="#00E5FF" stroke-opacity="0.2" stroke-width="1.5"/>
    ${rows}`;
  return stadiumWrap(800, h, body);
                     }
                                                                      
