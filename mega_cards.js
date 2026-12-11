import { esc, tg } from "./data.js";

const LOGO_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos";

export const SET_NAMES = {
  1: "SET 1 • MARQUEE LEGENDS",
  2: "SET 2 • SPECIALIST BATTERS",
  3: "SET 3 • ALL-ROUNDERS",
  4: "SET 4 • WICKETKEEPERS",
  5: "SET 5 • FAST BOWLERS",
  6: "SET 6 • SPINNERS",
  7: "SET 7 • BUDGET GEMS"
};

function crimsonWrap(w, h, inner, gold = false) {
  const accent = gold ? "#F5C518" : "#FF2A54";
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="cbg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#18181F"/>
      <stop offset="100%" stop-color="#0B0B0F"/>
    </linearGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#FF2A54"/>
      <stop offset="100%" stop-color="#FF6B4A"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="redglow" cx="50%" cy="35%" r="55%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.22"/>
      <stop offset="100%" stop-color="${accent}" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" rx="28" fill="url(#cbg)"/>
  <rect width="${w}" height="${h}" rx="28" fill="url(#redglow)"/>
  <rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="24" fill="none" stroke="${accent}" stroke-width="3" stroke-opacity="0.75"/>
  <rect x="0" y="0" width="${w}" height="10" fill="${accent}"/>
  ${inner}
</svg>`;
}

async function fetchLogo(team) {
  try {
    const res = await fetch(`${LOGO_BASE}/${team}.png`, { cf: { cacheTtl: 86400 } });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return `data:image/png;base64,${btoa(bin)}`;
  } catch { return null; }
}

async function fetchPfp(env, userId) {
  try {
    const photos = await tg(env, "getUserProfilePhotos", { user_id: userId, limit: 1 });
    const sizes = photos?.result?.photos?.[0];
    if (!sizes || !sizes.length) return null;
    const fileInfo = await tg(env, "getFile", { file_id: sizes[0].file_id });
    if (!fileInfo?.result?.file_path) return null;
    const imgRes = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${fileInfo.result.file_path}`);
    if (!imgRes.ok) return null;
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return `data:image/jpeg;base64,${btoa(bin)}`;
  } catch { return null; }
}

function logoBlock(logo, team, x, y, size) {
  const cx = x + size / 2, cy = y + size / 2;
  if (logo) {
    return `<circle cx="${cx}" cy="${cy}" r="${size * 0.56}" fill="url(#glow)"/>
            <image href="${logo}" x="${x}" y="${y}" width="${size}" height="${size}" preserveAspectRatio="xMidYMid meet"/>`;
  }
  return `<rect x="${x + 12}" y="${y + 12}" width="${size - 24}" height="${size - 24}" rx="24" fill="#23232E" stroke="#FF2A54" stroke-width="2"/>
          <text x="${cx}" y="${cy + 16}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${esc(team)}</text>`;
}

function nameLines(name, yCenter, baseSize = 62) {
  const parts = name.trim().split(/\s+/);
  if (parts.length >= 2 && name.length > 13) {
    const first = parts.slice(0, -1).join(" ");
    const last = parts[parts.length - 1];
    const fs = Math.max(44, baseSize - (Math.max(first.length, last.length) > 12 ? 12 : 4));
    return `<text x="400" y="${yCenter - 16}" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="${fs - 10}" font-weight="800" text-anchor="middle">${esc(first.toUpperCase())}</text>
            <text x="400" y="${yCenter + 48}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="${fs + 6}" font-weight="900" text-anchor="middle">${esc(last.toUpperCase())}</text>`;
  }
  return `<text x="400" y="${yCenter + 18}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="${baseSize}" font-weight="900" text-anchor="middle">${esc(name.toUpperCase())}</text>`;
}

// 1. PRE-AUCTION RULES CARD (4:5 — 800x1000)
export function renderMegaRulesSvg() {
  const card = (x, y, label, val, sub) => `
    <rect x="${x}" y="${y}" width="340" height="175" rx="22" fill="#1C1C24" stroke="#FF2A54" stroke-opacity="0.4" stroke-width="2"/>
    <text x="${x + 170}" y="${y + 46}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800" letter-spacing="1.5" text-anchor="middle">${label}</text>
    <text x="${x + 170}" y="${y + 110}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${val}</text>
    <text x="${x + 170}" y="${y + 148}" fill="#FF2A54" font-family="Arial,sans-serif" font-size="17" font-weight="800" text-anchor="middle">${sub}</text>`;

  const step = (y, num, title, desc) => `
    <rect x="46" y="${y}" width="708" height="84" rx="18" fill="#16161D" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1.5"/>
    <rect x="64" y="${y + 18}" width="48" height="48" rx="14" fill="#FF2A54"/>
    <text x="88" y="${y + 50}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="900" text-anchor="middle">${num}</text>
    <text x="132" y="${y + 38}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="900">${title}</text>
    <text x="132" y="${y + 66}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="17" font-weight="700">${desc}</text>`;

  const body = `
    <rect x="46" y="42" width="10" height="36" rx="5" fill="#FF2A54"/>
    <text x="70" y="70" fill="#FF2A54" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="2.5">PRIME PITCH BROADCAST</text>
    <text x="400" y="148" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="52" font-weight="900" text-anchor="middle">ALL-TIME MEGA AUCTION</text>
    <text x="400" y="186" fill="#94A3B8" font-family="Arial,sans-serif" font-size="21" font-weight="700" text-anchor="middle">260 IPL LEGENDS (2008–2026)  •  HIDDEN RATINGS</text>
    ${card(46, 224, "TOTAL PURSE", "₹120 Cr", "AUTO RESERVE LOCK")}
    ${card(414, 224, "SQUAD SIZE", "18 – 24", "MIN 18 PLAYERS")}
    ${card(46, 424, "OVERSEAS CAP", "MAX 6", "MAX 4 IN PLAYING XI")}
    ${card(414, 424, "AUTO HAMMER", "8 SEC", "ONCE • TWICE • SOLD")}
    <text x="46" y="648" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="20" font-weight="900" letter-spacing="2">HOW TO PLAY</text>
    ${step(668, "1", "LIVE BUTTON BIDDING", "Tap +50L / +1Cr / +2Cr / +5Cr — zero chat spam.")}
    ${step(768, "2", "PRIVATE PURSE & COACH TIPS", "Tap My Purse anytime for slots left & squad gaps.")}
    ${step(868, "3", "DYNAMIC XI PLAYOFFS", "AI picks best XI per Pitch & Live Form to crown Champion.")}`;
  return crimsonWrap(800, 1000, body);
}

// 2. LIVE AUCTION PLAYER CARD (4:5 — 800x1000, NO RATINGS SHOWN)
export function renderMegaPlayerSvg(p, lotNum, totalLots) {
  const roleMap = { BAT: "SPECIALIST BATTER", AR: "ALL-ROUNDER", WK: "WICKETKEEPER", FAST: "FAST BOWLER", SPIN: "SPINNER" };
  const originTag = p.os ? "OVERSEAS" : "INDIAN";
  const originColor = p.os ? "#F5C518" : "#00E676";
  const baseStr = p.base < 1 ? "₹50 LAKH" : `₹${p.base.toFixed(1).replace(".0", "")} CRORE`;

  const body = `
    <rect x="44" y="42" width="10" height="32" rx="5" fill="#FF2A54"/>
    <text x="68" y="67" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="2">PRIME PITCH • LIVE</text>
    <text x="756" y="67" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="800" text-anchor="end">LOT #${lotNum}</text>
    <rect x="130" y="114" width="540" height="52" rx="26" fill="#FF2A54" fill-opacity="0.18" stroke="#FF2A54" stroke-width="2"/>
    <text x="400" y="148" fill="#FF2A54" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="1.5" text-anchor="middle">${esc(SET_NAMES[p.set] || "MEGA POOL")}</text>

    <rect x="52" y="216" width="696" height="400" rx="28" fill="#181822" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="2"/>
    <rect x="210" y="256" width="380" height="44" rx="22" fill="${originColor}" fill-opacity="0.16" stroke="${originColor}" stroke-width="2"/>
    <text x="400" y="285" fill="${originColor}" font-family="Arial,sans-serif" font-size="20" font-weight="900" letter-spacing="2" text-anchor="middle">${originTag}  •  ${p.role}</text>

    ${nameLines(p.name, 420, 62)}

    <text x="400" y="544" fill="#94A3B8" font-family="Arial,sans-serif" font-size="24" font-weight="800" letter-spacing="2" text-anchor="middle">${roleMap[p.role] || p.role}</text>

    <rect x="120" y="664" width="560" height="168" rx="24" fill="#1F161B" stroke="#FF2A54" stroke-width="2.5"/>
    <text x="400" y="716" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="800" letter-spacing="2" text-anchor="middle">BASE PRICE</text>
    <text x="400" y="794" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="64" font-weight="900" text-anchor="middle">${baseStr}</text>

    <line x1="52" y1="886" x2="748" y2="886" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    <text x="400" y="936" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="800" letter-spacing="1.5" text-anchor="middle">RATINGS HIDDEN  •  BID ON PURE IPL KNOWLEDGE</text>`;
  return crimsonWrap(800, 1000, body);
}

// 3. SOLD! STAMP CARD (1:1 — 800x800)
export async function renderMegaSoldSvg(team, playerName, price, managerName) {
  const logo = await fetchLogo(team);
  const priceStr = Number(price) < 1 ? `₹${Math.round(Number(price) * 100)} LAKH` : `₹${Number(price).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")} CR`;

  const body = `
    <rect x="260" y="38" width="280" height="58" rx="29" fill="#FF2A54"/>
    <text x="400" y="77" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="32" font-weight="900" letter-spacing="4" text-anchor="middle">🔨 SOLD!</text>
    ${logoBlock(logo, team, 270, 126, 260)}
    ${nameLines(playerName, 456, 52)}
    <rect x="110" y="544" width="580" height="128" rx="22" fill="#1C1C24" stroke="#F5C518" stroke-width="2.5"/>
    <text x="400" y="592" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="800" letter-spacing="2" text-anchor="middle">SOLD TO ${esc(team)}</text>
    <text x="400" y="652" fill="#F5C518" font-family="Arial,sans-serif" font-size="56" font-weight="900" text-anchor="middle">${priceStr}</text>
    <text x="400" y="736" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="24" font-weight="800" text-anchor="middle">MANAGER: ${esc((managerName || "AI").slice(0, 22).toUpperCase())}</text>`;
  return crimsonWrap(800, 800, body, true);
}

// 4. FRANCHISE SQUAD CARD (4:5 — 800x1000)
export async function renderMegaSquadSvg(team, managerName, purse, counts, total, osCount, tip) {
  const logo = await fetchLogo(team);
  const pill = (x, label, val, color) => `
    <rect x="${x}" y="264" width="222" height="114" rx="20" fill="#1C1C24" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    <text x="${x + 111}" y="302" fill="#94A3B8" font-family="Arial,sans-serif" font-size="17" font-weight="800" text-anchor="middle">${label}</text>
    <text x="${x + 111}" y="356" fill="${color}" font-family="Arial,sans-serif" font-size="36" font-weight="900" text-anchor="middle">${val}</text>`;

  const roles = [
    ["BATTERS", counts.BAT || 0, 5, "#FF2A54"],
    ["ALL-ROUNDERS", counts.AR || 0, 4, "#F5C518"],
    ["WICKETKEEPERS", counts.WK || 0, 2, "#00E676"],
    ["FAST BOWLERS", counts.FAST || 0, 4, "#38BDF8"],
    ["SPINNERS", counts.SPIN || 0, 3, "#C084FC"]
  ];

  let bars = "";
  roles.forEach(([lbl, cur, tgt, col], i) => {
    const y = 434 + i * 74;
    const pct = Math.min(1, cur / tgt);
    bars += `
      <text x="50" y="${y + 22}" fill="#E2E8F0" font-family="Arial,sans-serif" font-size="19" font-weight="800">${lbl}</text>
      <text x="750" y="${y + 22}" fill="${cur >= tgt ? "#00E676" : "#FFFFFF"}" font-family="Arial,sans-serif" font-size="20" font-weight="900" text-anchor="end">${cur} / ${tgt} ideal</text>
      <rect x="50" y="${y + 34}" width="700" height="18" rx="9" fill="#1F1F29"/>
      <rect x="50" y="${y + 34}" width="${Math.max(14, Math.round(700 * pct))}" height="18" rx="9" fill="${col}"/>`;
  });

  const body = `
    ${logoBlock(logo, team, 46, 52, 165)}
    <text x="236" y="106" fill="#FF2A54" font-family="Arial,sans-serif" font-size="20" font-weight="900" letter-spacing="2">FRANCHISE SQUAD HUB</text>
    <text x="236" y="160" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="46" font-weight="900">${esc(team)}</text>
    <text x="236" y="202" fill="#94A3B8" font-family="Arial,sans-serif" font-size="23" font-weight="700">Owner: ${esc((managerName || "AI").slice(0, 20))}</text>
    ${pill(46, "PURSE LEFT", `₹${Number(purse).toFixed(1)}Cr`, "#F5C518")}
    ${pill(289, "SQUAD", `${total}/24`, total >= 18 ? "#00E676" : "#FFFFFF")}
    ${pill(532, "OVERSEAS", `${osCount}/6`, osCount >= 6 ? "#FF2A54" : "#38BDF8")}
    ${bars}
    <rect x="46" y="828" width="708" height="122" rx="20" fill="#1D1519" stroke="#FF2A54" stroke-width="2"/>
    <text x="72" y="868" fill="#FF2A54" font-family="Arial,sans-serif" font-size="18" font-weight="900" letter-spacing="1.5">📌 ASSISTANT COACH TIP</text>
    <text x="72" y="914" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="21" font-weight="700">${esc(tip.slice(0, 56))}</text>`;
  return crimsonWrap(800, 1000, body);
}

// 5. BROADCAST MATCH SCORECARD (1:1 — 800x800)
export async function renderMegaMatchSvg(m) {
  const [l1, l2] = await Promise.all([fetchLogo(m.t1), fetchLogo(m.t2)]);
  const pitchCol = m.pitch.includes("BATTING") ? "#F5C518" : m.pitch.includes("PACE") ? "#38BDF8" : "#00E676";

  const body = `
    <rect x="42" y="34" width="260" height="44" rx="22" fill="#FF2A54"/>
    <text x="172" y="63" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="18" font-weight="900" letter-spacing="1.5" text-anchor="middle">${esc(m.stage)}</text>
    <rect x="458" y="34" width="300" height="44" rx="22" fill="${pitchCol}" fill-opacity="0.16" stroke="${pitchCol}" stroke-width="2"/>
    <text x="608" y="63" fill="${pitchCol}" font-family="Arial,sans-serif" font-size="17" font-weight="900" text-anchor="middle">${esc(m.pitch)}</text>

    ${logoBlock(l1, m.t1, 86, 126, 200)}
    ${logoBlock(l2, m.t2, 514, 126, 200)}
    <text x="400" y="242" fill="#FF2A54" font-family="Arial,sans-serif" font-size="38" font-weight="900" text-anchor="middle">VS</text>

    <text x="186" y="374" fill="#94A3B8" font-family="Arial,sans-serif" font-size="24" font-weight="900" text-anchor="middle">${esc(m.t1)}</text>
    <text x="186" y="434" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="54" font-weight="900" text-anchor="middle">${esc(m.s1)}</text>

    <text x="614" y="374" fill="#94A3B8" font-family="Arial,sans-serif" font-size="24" font-weight="900" text-anchor="middle">${esc(m.t2)}</text>
    <text x="614" y="434" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="54" font-weight="900" text-anchor="middle">${esc(m.s2)}</text>

    <rect x="42" y="476" width="716" height="68" rx="18" fill="url(#bar)"/>
    <text x="400" y="520" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="28" font-weight="900" letter-spacing="1" text-anchor="middle">${esc(m.winner)} WON BY ${esc(m.margin)}</text>

    <rect x="42" y="572" width="716" height="92" rx="18" fill="#1C1C24" stroke="#F5C518" stroke-width="2"/>
    <text x="70" y="608" fill="#F5C518" font-family="Arial,sans-serif" font-size="16" font-weight="900" letter-spacing="2">⭐ PLAYER OF THE MATCH</text>
    <text x="70" y="646" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="26" font-weight="900">${esc(m.motm)} — ${esc(m.motmStat)}</text>

    <rect x="42" y="684" width="348" height="74" rx="16" fill="#16161D" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    <text x="64" y="714" fill="#94A3B8" font-family="Arial,sans-serif" font-size="14" font-weight="800">🏏 TOP BATTER</text>
    <text x="64" y="744" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="19" font-weight="800">${esc(m.topBat.slice(0, 26))}</text>

    <rect x="410" y="684" width="348" height="74" rx="16" fill="#16161D" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    <text x="432" y="714" fill="#94A3B8" font-family="Arial,sans-serif" font-size="14" font-weight="800">🎯 BEST BOWLER</text>
    <text x="432" y="744" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="19" font-weight="800">${esc(m.topBowl.slice(0, 26))}</text>`;
  return crimsonWrap(800, 800, body);
}

// 6. CHAMPION BANNER (1:1 — 800x800)
export async function renderMegaChampSvg(team, managerName, pott, pottStat) {
  const logo = await fetchLogo(team);
  const body = `
    <text x="400" y="76" fill="#F5C518" font-family="Arial,sans-serif" font-size="24" font-weight="900" letter-spacing="4" text-anchor="middle">🏆 PRIME PITCH HALL OF FAME 🏆</text>
    <text x="400" y="132" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="46" font-weight="900" text-anchor="middle">ALL-TIME MEGA CHAMPION</text>
    ${logoBlock(logo, team, 260, 166, 280)}
    <text x="400" y="510" fill="#F5C518" font-family="Arial,sans-serif" font-size="52" font-weight="900" text-anchor="middle">${esc(team)}</text>
    <text x="400" y="560" fill="#E2E8F0" font-family="Arial,sans-serif" font-size="28" font-weight="800" text-anchor="middle">MANAGER: ${esc((managerName || "AI").slice(0, 22).toUpperCase())}</text>
    <rect x="80" y="616" width="640" height="122" rx="22" fill="#1C1C24" stroke="#F5C518" stroke-width="2.5"/>
    <text x="400" y="658" fill="#F5C518" font-family="Arial,sans-serif" font-size="18" font-weight="900" letter-spacing="2" text-anchor="middle">PLAYER OF THE TOURNAMENT</text>
    <text x="400" y="710" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="30" font-weight="900" text-anchor="middle">${esc(pott)} • ${esc(pottStat)}</text>`;
  return crimsonWrap(800, 800, body, true);
}

// 7. AUCTION MANAGER CARD (/manager — 4:5 800x1000)
export async function renderMegaManagerSvg(env, chatId, userId) {
  const gRow = await env.DB.prepare("SELECT * FROM mega_group_stats WHERE chat_id = ? AND user_id = ?").bind(chatId, userId).first();
  const wRow = await env.DB.prepare("SELECT * FROM mega_global_stats WHERE user_id = ?").bind(userId).first();
  const row = gRow || wRow || { name: "Manager", trophies: 0, wins: 0, matches: 0, finals: 0 };
  const pfp = await fetchPfp(env, userId);
  const winPct = row.matches ? `${Math.round((row.wins / row.matches) * 100)}%` : "0%";
  const initials = (row.name || "M").trim().slice(0, 2).toUpperCase();

  const av = pfp
    ? `<clipPath id="mav"><circle cx="400" cy="230" r="88"/></clipPath>
       <circle cx="400" cy="230" r="95" fill="none" stroke="#FF2A54" stroke-width="5"/>
       <image href="${pfp}" x="312" y="142" width="176" height="176" clip-path="url(#mav)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="400" cy="230" r="90" fill="#1C1C24" stroke="#FF2A54" stroke-width="5"/>
       <text x="400" y="252" fill="#FF2A54" font-family="Arial,sans-serif" font-size="60" font-weight="900" text-anchor="middle">${esc(initials)}</text>`;

  const box = (x, y, lbl, val, col) => `
    <rect x="${x}" y="${y}" width="336" height="170" rx="22" fill="#1C1C24" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    <text x="${x + 168}" y="${y + 52}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="800" text-anchor="middle">${lbl}</text>
    <text x="${x + 168}" y="${y + 128}" fill="${col}" font-family="Arial,sans-serif" font-size="56" font-weight="900" text-anchor="middle">${val}</text>`;

  const body = `
    <text x="400" y="74" fill="#FF2A54" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="3" text-anchor="middle">PRIME PITCH • AUCTION MANAGER</text>
    ${av}
    <text x="400" y="388" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${esc(row.name.slice(0, 18))}</text>
    <text x="400" y="432" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="700" text-anchor="middle">${row.trophies >= 3 ? "DYNASTY OWNER" : row.trophies >= 1 ? "CHAMPION MANAGER" : "FRANCHISE OWNER"}</text>
    ${box(48, 488, "🏆 TROPHIES", row.trophies, "#F5C518")}
    ${box(416, 488, "⚔️ MATCH WINS", row.wins, "#00E676")}
    ${box(48, 692, "📈 WIN RATE", winPct, "#FF2A54")}
    ${box(416, 692, "🏟️ FINALS", row.finals, "#38BDF8")}`;
  return crimsonWrap(800, 1000, body);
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
      const col = i === 0 ? "#F5C518" : i === 1 ? "#E2E8F0" : i === 2 ? "#FB923C" : "#64748B";
      const pct = r.matches ? Math.round((r.wins / r.matches) * 100) : 0;
      const val = metric === "wins" ? `${r.wins} W` : metric === "pct" ? `${pct}%` : `🏆 ${r.trophies}`;
      rows += `
        <rect x="38" y="${y}" width="724" height="54" rx="14" fill="${i < 3 ? "#1F191E" : "#15151C"}" stroke="${i === 0 ? "#F5C518" : "#FFFFFF"}" stroke-opacity="${i === 0 ? "0.55" : "0.08"}" stroke-width="1.5"/>
        <text x="68" y="${y + 35}" fill="${col}" font-family="Arial,sans-serif" font-size="22" font-weight="900">#${i + 1}</text>
        <text x="130" y="${y + 35}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="800">${esc(r.name.slice(0, 18))}</text>
        <text x="590" y="${y + 35}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="700" text-anchor="end">${r.wins}/${r.matches} W</text>
        <text x="742" y="${y + 35}" fill="${i === 0 ? "#F5C518" : "#FF2A54"}" font-family="Arial,sans-serif" font-size="22" font-weight="900" text-anchor="end">${val}</text>`;
    });
  }

  const body = `
    <rect x="38" y="34" width="10" height="34" rx="5" fill="#FF2A54"/>
    <text x="62" y="60" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="900" letter-spacing="2">MEGA AUCTION • ${title}</text>
    <line x1="38" y1="98" x2="762" y2="98" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    ${rows}`;
  return crimsonWrap(800, h, body);
                                                                                                                                             }
                                                                                                                                             
