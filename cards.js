import { PLAYERS, TEAM_COLORS, esc, getTier, tg } from "./data.js";

const LOGO_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos";

function stadiumWrap(w, h, inner) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#0E1726"/>
      <stop offset="55%" stop-color="#0B111C"/>
      <stop offset="100%" stop-color="#070B12"/>
    </linearGradient>
    <radialGradient id="flood" cx="50%" cy="0%" r="70%">
      <stop offset="0%" stop-color="#00E5FF" stop-opacity="0.22"/>
      <stop offset="60%" stop-color="#00C853" stop-opacity="0.06"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="track" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#00C853"/>
      <stop offset="50%" stop-color="#00E5FF"/>
      <stop offset="100%" stop-color="#00C853"/>
    </linearGradient>
    <pattern id="grid" width="36" height="36" patternUnits="userSpaceOnUse">
      <path d="M 36 0 L 0 0 0 36" fill="none" stroke="#FFFFFF" stroke-opacity="0.035" stroke-width="1"/>
    </pattern>
  </defs>
  <rect width="${w}" height="${h}" rx="24" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" rx="24" fill="url(#grid)"/>
  <rect width="${w}" height="${h}" rx="24" fill="url(#flood)"/>
  <rect x="4" y="4" width="${w - 8}" height="${h - 8}" rx="20" fill="none" stroke="#00E5FF" stroke-width="2.5" stroke-opacity="0.65"/>
  ${inner}
</svg>`;
}

async function fetchLogoDataUri(team) {
  try {
    const res = await fetch(`${LOGO_BASE}/${team}.png`, { cf: { cacheTtl: 86400 } });
    if (!res.ok) return null;
    const buf = new Uint8Array(await res.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return `data:image/png;base64,${btoa(bin)}`;
  } catch {
    return null;
  }
}

export async function renderJourneySvg(idx) {
  const p = PLAYERS[idx] || PLAYERS[0];
  const diffColor = p.diff === "HARD" ? "#FF3D57" : p.diff === "MEDIUM" ? "#FFB300" : "#00E676";
  const steps = p.path;
  const maxPerRow = 5;
  const rows = Math.ceil(steps.length / maxPerRow);
  const w = 960, h = rows > 1 ? 520 : 370;

  const uniqueTeams = [...new Set(steps.map(([t]) => t))];
  const logoMap = {};
  await Promise.all(uniqueTeams.map(async (t) => { logoMap[t] = await fetchLogoDataUri(t); }));

  let tracks = "";
  let nodes = "";

  for (let r = 0; r < rows; r++) {
    const rowSteps = steps.slice(r * maxPerRow, (r + 1) * maxPerRow);
    const n = rowSteps.length;
    const spacing = 175;
    const startX = (w - (n - 1) * spacing) / 2;
    const cy = 175 + r * 155;

    if (n > 1) {
      tracks += `<line x1="${startX}" y1="${cy}" x2="${startX + (n - 1) * spacing}" y2="${cy}" stroke="url(#track)" stroke-width="5" stroke-linecap="round" stroke-opacity="0.85"/>`;
    }

    rowSteps.forEach(([team, yrs], c) => {
      const cx = startX + c * spacing;
      const tc = TEAM_COLORS[team] || { bg: "#1E293B", fg: "#FFFFFF", ring: "#00E5FF" };
      const logo = logoMap[team];

      if (c < n - 1) {
        const mx = cx + spacing / 2;
        tracks += `<circle cx="${mx}" cy="${cy}" r="11" fill="#0B111C" stroke="#00E5FF" stroke-width="2"/>
                   <text x="${mx}" y="${cy + 5}" fill="#00E5FF" font-family="Arial,sans-serif" font-size="14" font-weight="900" text-anchor="middle">›</text>`;
      }

      const clipId = `c_${r}_${c}`;
      const badgeInner = logo
        ? `<clipPath id="${clipId}"><circle cx="${cx}" cy="${cy}" r="42"/></clipPath>
           <circle cx="${cx}" cy="${cy}" r="44" fill="#0F172A"/>
           <image href="${logo}" x="${cx - 38}" y="${cy - 38}" width="76" height="76" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMid meet"/>`
        : `<circle cx="${cx}" cy="${cy}" r="44" fill="${tc.bg}"/>
           <text x="${cx}" y="${cy + 9}" fill="${tc.fg}" font-family="Arial,sans-serif" font-size="23" font-weight="900" text-anchor="middle">${esc(team)}</text>`;

      nodes += `
        <circle cx="${cx}" cy="${cy}" r="48" fill="none" stroke="${tc.ring}" stroke-width="3.5" stroke-opacity="0.9"/>
        ${badgeInner}
        <rect x="${cx - 56}" y="${cy + 56}" width="112" height="28" rx="14" fill="#131D2E" stroke="#FFFFFF" stroke-opacity="0.14" stroke-width="1.5"/>
        <text x="${cx}" y="${cy + 75}" fill="#E2E8F0" font-family="Arial,sans-serif" font-size="14" font-weight="800" text-anchor="middle">${esc(yrs)}</text>`;
    });
  }

  const body = `
    <rect x="36" y="28" width="8" height="32" rx="4" fill="#00E5FF"/>
    <text x="56" y="51" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="2">PRIME PITCH</text>
    <text x="236" y="51" fill="#00E5FF" font-family="Arial,sans-serif" font-size="18" font-weight="800" letter-spacing="1.5">•  IPL JOURNEY</text>
    <rect x="${w - 156}" y="27" width="120" height="34" rx="17" fill="${diffColor}" fill-opacity="0.18" stroke="${diffColor}" stroke-width="2"/>
    <text x="${w - 96}" y="49" fill="${diffColor}" font-family="Arial,sans-serif" font-size="15" font-weight="900" text-anchor="middle">${p.diff}</text>
    <line x1="36" y1="80" x2="${w - 36}" y2="80" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    ${tracks}
    ${nodes}
    <rect x="36" y="${h - 60}" width="${w - 72}" height="38" rx="12" fill="#0F172A" stroke="#00E5FF" stroke-opacity="0.25" stroke-width="1.5"/>
    <text x="${w / 2}" y="${h - 36}" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="15" font-weight="700" text-anchor="middle">⚡ &lt;10s: +50 PTS   •   &lt;20s: +30 PTS   •   &lt;30s: +20 PTS   •   30s+: +10 PTS</text>`;

  return stadiumWrap(w, h, body);
}

async function fetchPfpDataUri(env, userId) {
  try {
    const photos = await tg(env, "getUserProfilePhotos", { user_id: userId, limit: 1 });
    const sizes = photos?.result?.photos?.[0];
    if (!sizes || !sizes.length) return null;
    const fileInfo = await tg(env, "getFile", { file_id: sizes[0].file_id });
    const filePath = fileInfo?.result?.file_path;
    if (!filePath) return null;
    const imgRes = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${filePath}`);
    if (!imgRes.ok) return null;
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return `data:image/jpeg;base64,${btoa(bin)}`;
  } catch { return null; }
}

export async function renderProfileSvg(env, chatId, userId) {
  const gRow = await env.DB.prepare("SELECT * FROM group_stats WHERE chat_id = ? AND user_id = ?").bind(chatId, userId).first();
  const wRow = await env.DB.prepare("SELECT * FROM global_stats WHERE user_id = ?").bind(userId).first();
  const row = gRow || wRow || { name: "Player", points: 0, solved: 0, fastest_ms: 0, total_ms: 0, best_streak: 0 };

  const gcRankRes = await env.DB.prepare("SELECT COUNT(*) + 1 AS r FROM group_stats WHERE chat_id = ? AND points > ?").bind(chatId, row.points).first();
  const glRankRes = await env.DB.prepare("SELECT COUNT(*) + 1 AS r FROM global_stats WHERE points > ?").bind(wRow ? wRow.points : 0).first();
  const gcRank = gRow ? `#${gcRankRes.r}` : "-";
  const glRank = wRow ? `#${glRankRes.r}` : "-";

  const pfp = await fetchPfpDataUri(env, userId);
  const initials = (row.name || "P").trim().slice(0, 2).toUpperCase();
  const fastest = row.fastest_ms ? `${(row.fastest_ms / 1000).toFixed(1)}s` : "--";
  const avg = row.solved ? `${(row.total_ms / row.solved / 1000).toFixed(1)}s` : "--";
  const tier = getTier(row.points);
  const nextCap = row.points >= 2500 ? 5000 : row.points >= 1000 ? 2500 : row.points >= 400 ? 1000 : 400;
  const pct = Math.min(1, row.points / nextCap);

  const avatar = pfp
    ? `<clipPath id="av"><circle cx="106" cy="122" r="54"/></clipPath>
       <circle cx="106" cy="122" r="59" fill="none" stroke="#00E5FF" stroke-width="4"/>
       <image href="${pfp}" x="52" y="68" width="108" height="108" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="106" cy="122" r="56" fill="#131D2E" stroke="#00E5FF" stroke-width="4"/>
       <text x="106" y="137" fill="#00E5FF" font-family="Arial,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${esc(initials)}</text>`;

  const box = (x, label, val, color) => `
    <rect x="${x}" y="212" width="188" height="106" rx="16" fill="#0F172A" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    <text x="${x + 94}" y="246" fill="#94A3B8" font-family="Arial,sans-serif" font-size="14" font-weight="800" text-anchor="middle">${label}</text>
    <text x="${x + 94}" y="294" fill="${color}" font-family="Arial,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${val}</text>`;

  const body = `
    <rect x="36" y="24" width="7" height="24" rx="3.5" fill="#00E5FF"/>
    <text x="52" y="42" fill="#00E5FF" font-family="Arial,sans-serif" font-size="16" font-weight="900" letter-spacing="2">PRIME PITCH  •  PLAYER CARD</text>
    ${avatar}
    <text x="190" y="106" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="34" font-weight="900">${esc(row.name.slice(0, 18))}</text>
    <rect x="190" y="122" width="160" height="30" rx="15" fill="#00E676" fill-opacity="0.18" stroke="#00E676" stroke-width="1.5"/>
    <text x="270" y="142" fill="#00E676" font-family="Arial,sans-serif" font-size="14" font-weight="900" text-anchor="middle">${tier}</text>
    <text x="370" y="143" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="19" font-weight="800">GC ${gcRank}   •   GLOBAL ${glRank}</text>
    ${box(36, "POINTS", row.points, "#00E5FF")}
    ${box(242, "SOLVED", row.solved, "#FFFFFF")}
    ${box(448, "FASTEST", fastest, "#00E676")}
    ${box(654, "BEST STREAK", row.best_streak, "#FFB300")}
    <text x="36" y="362" fill="#94A3B8" font-family="Arial,sans-serif" font-size="15" font-weight="700">AVG SPEED: ${avg}</text>
    <text x="842" y="362" fill="#00E5FF" font-family="Arial,sans-serif" font-size="15" font-weight="700" text-anchor="end">${row.points} / ${nextCap} PTS</text>
    <rect x="36" y="376" width="806" height="16" rx="8" fill="#131D2E"/>
    <rect x="36" y="376" width="${Math.max(16, Math.round(806 * pct))}" height="16" rx="8" fill="url(#track)"/>`;

  return stadiumWrap(880, 425, body);
}

export async function renderRankingsSvg(env, scope, metric, chatId) {
  const orderCol = metric === "fast" ? "fastest_ms ASC" : metric === "streak" ? "best_streak DESC, points DESC" : "points DESC, solved DESC";
  const whereFast = metric === "fast" ? "AND fastest_ms > 0" : "";
  const sql = scope === "global"
    ? `SELECT name, points, solved, fastest_ms, best_streak FROM global_stats WHERE 1=1 ${whereFast} ORDER BY ${orderCol} LIMIT 10`
    : `SELECT name, points, solved, fastest_ms, best_streak FROM group_stats WHERE chat_id = ? ${whereFast} ORDER BY ${orderCol} LIMIT 10`;

  const { results } = await (scope === "global" ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(chatId)).all();
  const title = `${scope === "global" ? "WORLDWIDE" : "GROUP"} TABLE  •  ${metric === "fast" ? "FASTEST" : metric === "streak" ? "STREAKS" : "POINTS"}`;
  const h = 135 + Math.max(1, (results || []).length) * 52 + 28;
  let rowsSvg = "";

  if (!results || !results.length) {
    rowsSvg = `<text x="440" y="160" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="700" text-anchor="middle">No players on the board yet! Type /journey to play.</text>`;
  } else {
    results.forEach((r, i) => {
      const y = 108 + i * 52;
      const medalColor = i === 0 ? "#FFD700" : i === 1 ? "#E2E8F0" : i === 2 ? "#FB923C" : "#64748B";
      const val = metric === "fast"
        ? `${(r.fastest_ms / 1000).toFixed(1)}s`
        : metric === "streak" ? `${r.best_streak} STREAK` : `${r.points} PTS`;

      rowsSvg += `
        <rect x="36" y="${y}" width="808" height="44" rx="12" fill="${i < 3 ? "#132035" : "#0F172A"}" stroke="${i === 0 ? "#00E5FF" : "#FFFFFF"}" stroke-opacity="${i === 0 ? "0.4" : "0.06"}" stroke-width="1.5"/>
        <text x="64" y="${y + 29}" fill="${medalColor}" font-family="Arial,sans-serif" font-size="20" font-weight="900">#${i + 1}</text>
        <text x="128" y="${y + 29}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="20" font-weight="700">${esc(r.name.slice(0, 22))}</text>
        <text x="625" y="${y + 29}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="16" font-weight="700" text-anchor="end">${r.solved} solved</text>
        <text x="820" y="${y + 29}" fill="${i === 0 ? "#00E5FF" : "#00E676"}" font-family="Arial,sans-serif" font-size="20" font-weight="900" text-anchor="end">${val}</text>`;
    });
  }

  const body = `
    <rect x="36" y="28" width="8" height="30" rx="4" fill="#00E5FF"/>
    <text x="56" y="50" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="21" font-weight="900" letter-spacing="1.5">PRIME PITCH  •  ${title}</text>
    <line x1="36" y1="80" x2="844" y2="80" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    ${rowsSvg}`;

  return stadiumWrap(880, h, body);
                         }
          
