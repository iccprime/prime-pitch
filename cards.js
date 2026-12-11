import { PLAYERS, TEAM_COLORS, esc, getTier, tg } from "./data.js";

const LOGO_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos";

function stadiumWrap(w, h, inner) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#111A2B"/>
      <stop offset="100%" stop-color="#080D16"/>
    </linearGradient>
    <radialGradient id="spot" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.13"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="track" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#00C853"/>
      <stop offset="50%" stop-color="#00E5FF"/>
      <stop offset="100%" stop-color="#00C853"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" rx="24" fill="url(#bg)"/>
  <rect x="4" y="4" width="${w - 8}" height="${h - 8}" rx="20" fill="none" stroke="#00E5FF" stroke-width="2.5" stroke-opacity="0.6"/>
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

  // Smart balanced grid: max 3 per row for up to 6 teams, 4 per row for 7+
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

      // Subtle glow behind logo so dark crests stay crisp
      content += `<circle cx="${cx}" cy="${cy}" r="${logoSize * 0.52}" fill="url(#spot)"/>`;

      if (logo) {
        content += `<image href="${logo}" x="${x}" y="${topY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>`;
      } else {
        content += `
          <rect x="${x + 10}" y="${topY + 10}" width="${logoSize - 20}" height="${logoSize - 20}" rx="22" fill="${tc.bg}"/>
          <text x="${cx}" y="${cy + 12}" fill="${tc.fg}" font-family="Arial,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${esc(team)}</text>`;
      }

      // Bold year pill underneath
      content += `
        <rect x="${cx - 64}" y="${topY + logoSize + 10}" width="128" height="34" rx="17" fill="#162236" stroke="#00E5FF" stroke-opacity="0.3" stroke-width="1.5"/>
        <text x="${cx}" y="${topY + logoSize + 33}" fill="#F8FAFC" font-family="Arial,sans-serif" font-size="18" font-weight="800" text-anchor="middle">${esc(yrs)}</text>`;

      // Clean glowing arrow to next team in row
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
                                   
