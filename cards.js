import { PLAYERS, TEAM_COLORS, esc, getTier, tg } from "./data.js";

const LOGO_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos";

function cleanSvgName(s = "Player", max = 16) {
  const cleaned = String(s).replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim();
  return (cleaned || "Player").slice(0, max);
}

function stadiumWrap(w, h, inner, accent = "#00E5FF") {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#111B2E"/>
      <stop offset="55%" stop-color="#0A101C"/>
      <stop offset="100%" stop-color="#060910"/>
    </linearGradient>
    <radialGradient id="spot" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="topGlow" cx="50%" cy="0%" r="75%">
      <stop offset="0%" stop-color="${accent}" stop-opacity="0.28"/>
      <stop offset="60%" stop-color="${accent}" stop-opacity="0.05"/>
      <stop offset="100%" stop-color="#000000" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="track" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#00E676"/>
      <stop offset="100%" stop-color="${accent}"/>
    </linearGradient>
    <pattern id="diag" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
      <line x1="0" y1="0" x2="0" y2="24" stroke="#FFFFFF" stroke-opacity="0.025" stroke-width="2"/>
    </pattern>
  </defs>
  <rect width="${w}" height="${h}" rx="28" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" rx="28" fill="url(#diag)"/>
  <rect width="${w}" height="${h}" rx="28" fill="url(#topGlow)"/>
  <rect x="4" y="4" width="${w - 8}" height="${h - 8}" rx="24" fill="none" stroke="${accent}" stroke-width="2.5" stroke-opacity="0.55"/>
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
  } catch { return null; }
}

export async function renderJourneySvg(idx) {
  const p = PLAYERS[idx] || PLAYERS[0];
  const diffColor = p.diff === "HARD" ? "#FF3D57" : p.diff === "MEDIUM" ? "#FFB300" : "#00E676";
  const steps = p.path;

  const maxPerRow = steps.length <= 3 ? steps.length : steps.length <= 6 ? 3 : 4;
  const rows = Math.ceil(steps.length / maxPerRow);
  const logoSize = maxPerRow === 4 ? 128 : 148;
  const gapX = maxPerRow === 4 ? 54 : 74;
  const rowH = logoSize + 72;

  const w = 800;
  const h = 105 + rows * rowH + 22;

  const uniqueTeams = [...new Set(steps.map(([t]) => t))];
  const logoMap = {};
  await Promise.all(uniqueTeams.map(async (t) => { logoMap[t] = await fetchLogoDataUri(t); }));

  let content = "";
  for (let r = 0; r < rows; r++) {
    const rowSteps = steps.slice(r * maxPerRow, (r + 1) * maxPerRow);
    const n = rowSteps.length;
    const totalW = n * logoSize + (n - 1) * gapX;
    const startX = (w - totalW) / 2;
    const topY = 108 + r * rowH;
    const cy = topY + logoSize / 2;

    rowSteps.forEach(([team, yrs], c) => {
      const x = startX + c * (logoSize + gapX);
      const cx = x + logoSize / 2;
      const tc = TEAM_COLORS[team] || { bg: "#1E293B", fg: "#FFFFFF" };
      const logo = logoMap[team];

      content += `<circle cx="${cx}" cy="${cy}" r="${logoSize * 0.52}" fill="url(#spot)"/>`;
      if (logo) {
        content += `<image href="${logo}" x="${x}" y="${topY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>`;
      } else {
        content += `
          <rect x="${x + 10}" y="${topY + 10}" width="${logoSize - 20}" height="${logoSize - 20}" rx="22" fill="${tc.bg}"/>
          <text x="${cx}" y="${cy + 12}" fill="${tc.fg}" font-family="Arial,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${esc(team)}</text>`;
      }

      content += `
        <rect x="${cx - 64}" y="${topY + logoSize + 10}" width="128" height="34" rx="17" fill="#162236" stroke="#00E5FF" stroke-opacity="0.3" stroke-width="1.5"/>
        <text x="${cx}" y="${topY + logoSize + 33}" fill="#F8FAFC" font-family="Arial,sans-serif" font-size="18" font-weight="800" text-anchor="middle">${esc(yrs)}</text>`;

      if (c < n - 1) {
        const ax = x + logoSize + gapX / 2;
        content += `<text x="${ax}" y="${cy + 14}" fill="#00E5FF" font-family="Arial,sans-serif" font-size="40" font-weight="900" text-anchor="middle">➔</text>`;
      }
    });
  }

  const body = `
    <rect x="32" y="26" width="8" height="32" rx="4" fill="#00E5FF"/>
    <text x="52" y="50" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="900" letter-spacing="2">PRIME PITCH</text>
    <rect x="${w - 150}" y="25" width="118" height="34" rx="17" fill="${diffColor}" fill-opacity="0.18" stroke="${diffColor}" stroke-width="2"/>
    <text x="${w - 91}" y="48" fill="${diffColor}" font-family="Arial,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${p.diff}</text>
    <line x1="32" y1="78" x2="${w - 32}" y2="78" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    ${content}`;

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

  const tier = getTier(row.points);
  const tierTheme = tier === "PRIME LEGEND" ? "#FFD700" : tier === "MATCH WINNER" ? "#C084FC" : tier === "IMPACT PLAYER" ? "#00E676" : "#00E5FF";
  const nextCap = row.points >= 2500 ? 5000 : row.points >= 1000 ? 2500 : row.points >= 400 ? 1000 : 400;
  const pct = Math.min(1, row.points / nextCap);

  const pfp = await fetchPfpDataUri(env, userId);
  const safeName = cleanSvgName(row.name, 16);
  const initials = safeName.slice(0, 2).toUpperCase();
  const fastest = row.fastest_ms ? `${(row.fastest_ms / 1000).toFixed(1)}s` : "--";
  const avg = row.solved ? `${(row.total_ms / row.solved / 1000).toFixed(1)}s` : "--";

  const w = 620, h = 820, cx = 310;

  const avatar = pfp
    ? `<clipPath id="av"><circle cx="${cx}" cy="195" r="82"/></clipPath>
       <circle cx="${cx}" cy="195" r="96" fill="none" stroke="${tierTheme}" stroke-width="2" stroke-opacity="0.35"/>
       <circle cx="${cx}" cy="195" r="88" fill="none" stroke="${tierTheme}" stroke-width="5"/>
       <image href="${pfp}" x="${cx - 82}" y="113" width="164" height="164" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="${cx}" cy="195" r="96" fill="none" stroke="${tierTheme}" stroke-width="2" stroke-opacity="0.35"/>
       <circle cx="${cx}" cy="195" r="86" fill="#131F35" stroke="${tierTheme}" stroke-width="5"/>
       <text x="${cx}" y="216" fill="${tierTheme}" font-family="Arial,sans-serif" font-size="60" font-weight="900" text-anchor="middle">${esc(initials)}</text>`;

  const tile = (x, y, label, val, color) => `
    <rect x="${x}" y="${y}" width="260" height="126" rx="20" fill="#0F1829" stroke="#FFFFFF" stroke-opacity="0.09" stroke-width="1.5"/>
    <rect x="${x + 90}" y="${y}" width="80" height="4" rx="2" fill="${color}"/>
    <text x="${x + 130}" y="${y + 42}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="16" font-weight="800" letter-spacing="1.5" text-anchor="middle">${label}</text>
    <text x="${x + 130}" y="${y + 96}" fill="${color}" font-family="Arial,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${val}</text>`;

  const body = `
    <polygon points="0,0 240,0 120,260 0,260" fill="${tierTheme}" fill-opacity="0.04"/>
    <polygon points="620,0 380,0 500,260 620,260" fill="${tierTheme}" fill-opacity="0.04"/>
    <text x="${cx}" y="54" fill="${tierTheme}" font-family="Arial,sans-serif" font-size="18" font-weight="900" letter-spacing="4" text-anchor="middle">PRIME PITCH  •  PLAYER CARD</text>
    <circle cx="${cx}" cy="195" r="120" fill="url(#spot)"/>
    ${avatar}
    <text x="${cx}" y="338" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="40" font-weight="900" text-anchor="middle">${esc(safeName)}</text>
    <rect x="${cx - 105}" y="356" width="210" height="36" rx="18" fill="${tierTheme}" fill-opacity="0.18" stroke="${tierTheme}" stroke-width="2"/>
    <text x="${cx}" y="380" fill="${tierTheme}" font-family="Arial,sans-serif" font-size="16" font-weight="900" letter-spacing="2" text-anchor="middle">${tier}</text>

    <rect x="40" y="416" width="540" height="48" rx="14" fill="#131E33" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1.5"/>
    <text x="175" y="446" fill="#E2E8F0" font-family="Arial,sans-serif" font-size="19" font-weight="800" text-anchor="middle">GROUP  <tspan fill="${tierTheme}">${gcRank}</tspan></text>
    <line x1="${cx}" y1="428" x2="${cx}" y2="452" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="2"/>
    <text x="445" y="446" fill="#E2E8F0" font-family="Arial,sans-serif" font-size="19" font-weight="800" text-anchor="middle">GLOBAL  <tspan fill="${tierTheme}">${glRank}</tspan></text>

    ${tile(40, 488, "POINTS", row.points, tierTheme)}
    ${tile(320, 488, "SOLVED", row.solved, "#FFFFFF")}
    ${tile(40, 632, "FASTEST", fastest, "#00E676")}
    ${tile(320, 632, "BEST STREAK", row.best_streak, "#FFB300")}

    <text x="44" y="794" fill="#94A3B8" font-family="Arial,sans-serif" font-size="16" font-weight="800">AVG SPEED: <tspan fill="#FFFFFF">${avg}</tspan></text>
    <text x="576" y="794" fill="${tierTheme}" font-family="Arial,sans-serif" font-size="16" font-weight="800" text-anchor="end">${row.points} / ${nextCap} PTS</text>
    <rect x="40" y="768" width="540" height="10" rx="5" fill="#131E33"/>
    <rect x="40" y="768" width="${Math.max(16, Math.round(540 * pct))}" height="10" rx="5" fill="url(#track)"/>`;

  return stadiumWrap(w, h, body, tierTheme);
}

export async function renderRankingsSvg(env, scope, metric, chatId) {
  const orderCol = metric === "fast" ? "fastest_ms ASC" : metric === "streak" ? "best_streak DESC, points DESC" : "points DESC, solved DESC";
  const whereFast = metric === "fast" ? "AND fastest_ms > 0" : "";
  const sql = scope === "global"
    ? `SELECT name, points, solved, fastest_ms, best_streak FROM global_stats WHERE 1=1 ${whereFast} ORDER BY ${orderCol} LIMIT 10`
    : `SELECT name, points, solved, fastest_ms, best_streak FROM group_stats WHERE chat_id = ? ${whereFast} ORDER BY ${orderCol} LIMIT 10`;

  const { results } = await (scope === "global" ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(chatId)).all();
  const list = results || [];
  const label = metric === "fast" ? "FASTEST" : metric === "streak" ? "STREAKS" : "POINTS";
  const title = `${scope === "global" ? "WORLDWIDE" : "GROUP"} LEADERBOARD`;

  const fmtVal = (r) => metric === "fast"
    ? `${(r.fastest_ms / 1000).toFixed(1)}s`
    : metric === "streak" ? `${r.best_streak}x` : `${r.points}`;

  const w = 720;
  const rest = list.slice(3);
  const h = list.length === 0 ? 280 : 355 + rest.length * 64 + 34;

  let content = "";

  if (!list.length) {
    content = `<text x="360" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="700" text-anchor="middle">No players yet! Type /journey to claim #1.</text>`;
  } else {
    // Top 3 Podium Cards: #2 Left, #1 Center Elevated, #3 Right
    const podium = [
      { idx: 1, x: 32,  y: 135, bw: 204, bh: 185, color: "#CBD5E1", rank: "#2" },
      { idx: 0, x: 252, y: 105, bw: 216, bh: 215, color: "#FFD700", rank: "#1" },
      { idx: 2, x: 484, y: 145, bw: 204, bh: 175, color: "#FB923C", rank: "#3" }
    ];

    podium.forEach((slot) => {
      const r = list[slot.idx];
      if (!r) return;
      const cx = slot.x + slot.bw / 2;
      const isFirst = slot.idx === 0;
      content += `
        <rect x="${slot.x}" y="${slot.y}" width="${slot.bw}" height="${slot.bh}" rx="20" fill="${isFirst ? "#17253D" : "#10192B"}" stroke="${slot.color}" stroke-opacity="${isFirst ? "0.85" : "0.4"}" stroke-width="${isFirst ? "2.5" : "1.8"}"/>
        <rect x="${cx - 32}" y="${slot.y - 16}" width="64" height="32" rx="16" fill="${slot.color}"/>
        <text x="${cx}" y="${slot.y + 6}" fill="#0A0F1A" font-family="Arial,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${slot.rank}</text>
        <text x="${cx}" y="${slot.y + (isFirst ? 68 : 60)}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="${isFirst ? "23" : "20"}" font-weight="900" text-anchor="middle">${esc(cleanSvgName(r.name, 13))}</text>
        <text x="${cx}" y="${slot.y + (isFirst ? 124 : 112)}" fill="${slot.color}" font-family="Arial,sans-serif" font-size="${isFirst ? "40" : "34"}" font-weight="900" text-anchor="middle">${fmtVal(r)}</text>
        <text x="${cx}" y="${slot.y + (isFirst ? 150 : 138)}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="14" font-weight="800" text-anchor="middle">${metric === "pts" ? "POINTS" : label}</text>
        <rect x="${cx - 56}" y="${slot.y + slot.bh - 38}" width="112" height="26" rx="13" fill="#0A101C"/>
        <text x="${cx}" y="${slot.y + slot.bh - 20}" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="13" font-weight="700" text-anchor="middle">${r.solved} solved</text>`;
    });

    // Ranks #4 - #10
    rest.forEach((r, i) => {
      const rank = i + 4;
      const y = 345 + i * 64;
      content += `
        <rect x="32" y="${y}" width="656" height="54" rx="14" fill="#0F1829" stroke="#FFFFFF" stroke-opacity="0.07" stroke-width="1.5"/>
        <rect x="32" y="${y + 12}" width="5" height="30" rx="2.5" fill="#00E5FF" fill-opacity="0.6"/>
        <text x="68" y="${y + 34}" fill="#64748B" font-family="Arial,sans-serif" font-size="20" font-weight="900" text-anchor="middle">#${rank}</text>
        <text x="110" y="${y + 34}" fill="#F8FAFC" font-family="Arial,sans-serif" font-size="21" font-weight="800">${esc(cleanSvgName(r.name, 18))}</text>
        <text x="530" y="${y + 34}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="16" font-weight="700" text-anchor="end">${r.solved} solved</text>
        <text x="664" y="${y + 34}" fill="#00E676" font-family="Arial,sans-serif" font-size="22" font-weight="900" text-anchor="end">${fmtVal(r)}${metric === "pts" ? " PTS" : ""}</text>`;
    });
  }

  const body = `
    <text x="36" y="52" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="900" letter-spacing="2">${title}</text>
    <rect x="${w - 154}" y="26" width="122" height="34" rx="17" fill="#00E5FF" fill-opacity="0.16" stroke="#00E5FF" stroke-width="1.5"/>
    <text x="${w - 93}" y="49" fill="#00E5FF" font-family="Arial,sans-serif" font-size="15" font-weight="900" text-anchor="middle">${label}</text>
    <line x1="32" y1="78" x2="${w - 32}" y2="78" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1.5"/>
    ${content}`;

  return stadiumWrap(w, h, body, "#00E5FF");
        }
      
