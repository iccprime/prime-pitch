import { PLAYERS, TEAM_COLORS, esc, getTier, tg } from "./data.js";

const LOGO_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos";

function cleanSvgName(s = "Player", max = 18) {
  const normalized = String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const cleaned = normalized.replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim();
  return (cleaned || "Player").slice(0, max);
}

function cleanCanvas(w, h, inner, glow = "#FFFFFF") {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#12131A"/>
      <stop offset="100%" stop-color="#090A0F"/>
    </linearGradient>
    <radialGradient id="ambient" cx="50%" cy="0%" r="80%">
      <stop offset="0%" stop-color="${glow}" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#090A0F" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="spot" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.12"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#ambient)"/>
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
  const diffColor = p.diff === "HARD" ? "#FF4D6D" : p.diff === "MEDIUM" ? "#F5B841" : "#34D399";
  const steps = p.path;

  const maxPerRow = steps.length <= 3 ? steps.length : steps.length <= 6 ? 3 : 4;
  const rows = Math.ceil(steps.length / maxPerRow);
  const logoSize = maxPerRow === 4 ? 132 : 156;
  const gapX = maxPerRow === 4 ? 56 : 80;
  const rowH = logoSize + 64;

  const w = 800;
  const h = 88 + rows * rowH + 20;

  const uniqueTeams = [...new Set(steps.map(([t]) => t))];
  const logoMap = {};
  await Promise.all(uniqueTeams.map(async (t) => { logoMap[t] = await fetchLogoDataUri(t); }));

  let content = `
    <text x="40" y="46" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="3" fill-opacity="0.85">PRIME PITCH</text>
    <text x="${w - 40}" y="46" fill="${diffColor}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="2" text-anchor="end">${p.diff}</text>
    <line x1="40" y1="64" x2="${w - 40}" y2="64" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>`;

  for (let r = 0; r < rows; r++) {
    const rowSteps = steps.slice(r * maxPerRow, (r + 1) * maxPerRow);
    const n = rowSteps.length;
    const totalW = n * logoSize + (n - 1) * gapX;
    const startX = (w - totalW) / 2;
    const topY = 92 + r * rowH;
    const cy = topY + logoSize / 2;

    rowSteps.forEach(([team, yrs], c) => {
      const x = startX + c * (logoSize + gapX);
      const cx = x + logoSize / 2;
      const tc = TEAM_COLORS[team] || { bg: "#1E293B", fg: "#FFFFFF" };
      const logo = logoMap[team];

      content += `<circle cx="${cx}" cy="${cy}" r="${logoSize * 0.5}" fill="url(#spot)"/>`;
      if (logo) {
        content += `<image href="${logo}" x="${x}" y="${topY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>`;
      } else {
        content += `<text x="${cx}" y="${cy + 14}" fill="${tc.fg}" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${esc(team)}</text>`;
      }

      content += `<text x="${cx}" y="${topY + logoSize + 30}" fill="#E2E8F0" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="700" letter-spacing="1" text-anchor="middle">${esc(yrs)}</text>`;

      if (c < n - 1) {
        const ax = x + logoSize + gapX / 2;
        content += `<text x="${ax}" y="${cy + 12}" fill="#FFFFFF" fill-opacity="0.3" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="300" text-anchor="middle">→</text>`;
      }
    });
  }

  return cleanCanvas(w, h, content, diffColor);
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
  const accent = tier === "PRIME LEGEND" ? "#F5B841" : tier === "MATCH WINNER" ? "#FF4D6D" : tier === "IMPACT PLAYER" ? "#34D399" : "#38BDF8";
  const nextCap = row.points >= 2500 ? 5000 : row.points >= 1000 ? 2500 : row.points >= 400 ? 1000 : 400;
  const pct = Math.min(1, row.points / nextCap);

  const pfp = await fetchPfpDataUri(env, userId);
  const safeName = cleanSvgName(row.name, 16);
  const initials = safeName.slice(0, 2).toUpperCase();
  const fastest = row.fastest_ms ? `${(row.fastest_ms / 1000).toFixed(1)}s` : "--";
  const avg = row.solved ? `${(row.total_ms / row.solved / 1000).toFixed(1)}s` : "--";

  const w = 720, h = 420;

  const avatar = pfp
    ? `<clipPath id="av"><circle cx="104" cy="118" r="58"/></clipPath>
       <image href="${pfp}" x="46" y="60" width="116" height="116" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="104" cy="118" r="58" fill="#1E202B"/>
       <text x="104" y="135" fill="${accent}" font-family="Arial,Helvetica,sans-serif" font-size="42" font-weight="900" text-anchor="middle">${esc(initials)}</text>`;

  const statCol = (cx, label, val, color = "#FFFFFF") => `
    <text x="${cx}" y="294" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${val}</text>
    <text x="${cx}" y="322" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700" letter-spacing="1.5" text-anchor="middle">${label}</text>`;

  const content = `
    ${avatar}
    <text x="190" y="96" fill="${accent}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" letter-spacing="2.5">${tier}</text>
    <text x="190" y="138" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900">${esc(safeName)}</text>
    <text x="190" y="166" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700">Group <tspan fill="#FFFFFF">${gcRank}</tspan>   ·   Global <tspan fill="#FFFFFF">${glRank}</tspan>   ·   Avg <tspan fill="#FFFFFF">${avg}</tspan></text>

    <line x1="46" y1="220" x2="${w - 46}" y2="220" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>

    ${statCol(115, "POINTS", row.points, accent)}
    <line x1="205" y1="254" x2="205" y2="324" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
    ${statCol(285, "SOLVED", row.solved)}
    <line x1="365" y1="254" x2="365" y2="324" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
    ${statCol(445, "FASTEST", fastest, "#34D399")}
    <line x1="525" y1="254" x2="525" y2="324" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
    ${statCol(605, "STREAK", row.best_streak)}

    <text x="46" y="376" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700" letter-spacing="1.5">NEXT TIER</text>
    <text x="${w - 46}" y="376" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="end">${row.points} / ${nextCap} PTS</text>
    <rect x="46" y="388" width="${w - 92}" height="4" rx="2" fill="#FFFFFF" fill-opacity="0.1"/>
    <rect x="46" y="388" width="${Math.max(12, Math.round((w - 92) * pct))}" height="4" rx="2" fill="${accent}"/>`;

  return cleanCanvas(w, h, content, accent);
}

export async function renderRankingsSvg(env, scope, metric, chatId) {
  const orderCol = metric === "fast" ? "fastest_ms ASC" : metric === "streak" ? "best_streak DESC, points DESC" : "points DESC, solved DESC";
  const whereFast = metric === "fast" ? "AND fastest_ms > 0" : "";
  const sql = scope === "global"
    ? `SELECT name, points, solved, fastest_ms, best_streak FROM global_stats WHERE 1=1 ${whereFast} ORDER BY ${orderCol} LIMIT 10`
    : `SELECT name, points, solved, fastest_ms, best_streak FROM group_stats WHERE chat_id = ? ${whereFast} ORDER BY ${orderCol} LIMIT 10`;

  const { results } = await (scope === "global" ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(chatId)).all();
  const list = results || [];
  const metricLabel = metric === "fast" ? "FASTEST" : metric === "streak" ? "STREAKS" : "POINTS";
  const title = scope === "global" ? "WORLDWIDE" : "GROUP";

  const w = 680;
  const h = list.length === 0 ? 200 : 108 + list.length * 52 + 20;

  let content = `
    <text x="40" y="50" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" letter-spacing="2">${title} LEADERBOARD</text>
    <text x="${w - 40}" y="50" fill="#F5B841" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2" text-anchor="end">${metricLabel}</text>
    <line x1="40" y1="74" x2="${w - 40}" y2="74" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1"/>`;

  if (!list.length) {
    content += `<text x="${w / 2}" y="140" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="700" text-anchor="middle">No players yet. Type /journey to play.</text>`;
  } else {
    list.forEach((r, i) => {
      const y = 114 + i * 52;
      const rankColor = i === 0 ? "#F5B841" : i === 1 ? "#E2E8F0" : i === 2 ? "#FB923C" : "#64748B";
      const val = metric === "fast"
        ? `${(r.fastest_ms / 1000).toFixed(1)}s`
        : metric === "streak" ? `${r.best_streak}x` : `${r.points}`;

      content += `
        <text x="56" y="${y}" fill="${rankColor}" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">${i + 1}</text>
        <text x="102" y="${y}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="${i < 3 ? "900" : "600"}">${esc(cleanSvgName(r.name, 19))}</text>
        <text x="520" y="${y}" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="600" text-anchor="end">${r.solved} solved</text>
        <text x="${w - 40}" y="${y}" fill="${i === 0 ? "#F5B841" : "#FFFFFF"}" font-family="Arial,Helvetica,sans-serif" font-size="21" font-weight="900" text-anchor="end">${val}</text>
        ${i < list.length - 1 ? `<line x1="40" y1="${y + 18}" x2="${w - 40}" y2="${y + 18}" stroke="#FFFFFF" stroke-opacity="0.06" stroke-width="1"/>` : ""}`;
    });
  }

  return cleanCanvas(w, h, content, "#F5B841");
                             }
                             
