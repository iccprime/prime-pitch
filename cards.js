import { PLAYERS, TEAM_COLORS, esc, getTier, tg } from "./data.js";

function svgWrap(w, h, inner) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#18202C"/>
      <stop offset="100%" stop-color="#101318"/>
    </linearGradient>
    <linearGradient id="bar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#00C853"/>
      <stop offset="100%" stop-color="#00E5FF"/>
    </linearGradient>
  </defs>
  <rect width="${w}" height="${h}" rx="22" fill="url(#bg)"/>
  <rect x="6" y="6" width="${w - 12}" height="${h - 12}" rx="18" fill="none" stroke="#00E5FF" stroke-width="3" stroke-opacity="0.75"/>
  ${inner}
</svg>`;
}

export function renderJourneySvg(idx) {
  const p = PLAYERS[idx] || PLAYERS[0];
  const diffColor = p.diff === "HARD" ? "#FF3D57" : p.diff === "MEDIUM" ? "#FFB300" : "#00C853";
  const steps = p.path;
  const cols = steps.length > 5 ? 5 : steps.length;
  const rows = Math.ceil(steps.length / 5);
  const w = 900, h = rows > 1 ? 470 : 360;

  let nodes = "";
  steps.forEach(([team, yrs], i) => {
    const r = Math.floor(i / 5);
    const c = i % 5;
    const rowCount = r === rows - 1 ? steps.length - r * 5 : 5;
    const boxW = 140, gap = 28;
    const totalW = rowCount * boxW + (rowCount - 1) * gap;
    const startX = (w - totalW) / 2;
    const x = startX + c * (boxW + gap);
    const y = 135 + r * 125;
    const tc = TEAM_COLORS[team] || { bg: "#2B3442", fg: "#FFFFFF" };

    nodes += `
      <rect x="${x}" y="${y}" width="${boxW}" height="82" rx="14" fill="${tc.bg}" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="2"/>
      <text x="${x + boxW / 2}" y="${y + 38}" fill="${tc.fg}" font-family="Arial,sans-serif" font-size="26" font-weight="900" text-anchor="middle">${esc(team)}</text>
      <text x="${x + boxW / 2}" y="${y + 66}" fill="${tc.fg}" fill-opacity="0.9" font-family="Arial,sans-serif" font-size="16" font-weight="700" text-anchor="middle">${esc(yrs)}</text>`;

    if (c < rowCount - 1) {
      const ax = x + boxW + 6, ay = y + 41;
      nodes += `<text x="${ax + 8}" y="${ay + 8}" fill="#00E5FF" font-family="Arial,sans-serif" font-size="26" font-weight="900" text-anchor="middle">➔</text>`;
    }
  });

  const body = `
    <text x="40" y="56" fill="#00E5FF" font-family="Arial,sans-serif" font-size="20" font-weight="900" letter-spacing="2">PRIME PITCH  •  IPL JOURNEY</text>
    <rect x="${w - 155}" y="30" width="115" height="34" rx="17" fill="${diffColor}"/>
    <text x="${w - 97}" y="53" fill="#111111" font-family="Arial,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${p.diff}</text>
    <line x1="40" y1="84" x2="${w - 40}" y2="84" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="2"/>
    ${nodes}
    <rect x="40" y="${h - 68}" width="${w - 80}" height="40" rx="10" fill="#12161F"/>
    <text x="${w / 2}" y="${h - 42}" fill="#B0BEC5" font-family="Arial,sans-serif" font-size="17" font-weight="700" text-anchor="middle">⚡ &lt;10s: +50 PTS   •   &lt;20s: +30 PTS   •   &lt;30s: +20 PTS   •   30s+: +10 PTS</text>`;

  return svgWrap(w, h, body);
}

async function fetchPfpDataUri(env, userId) {
  try {
    const photos = await tg(env, "getUserProfilePhotos", { user_id: userId, limit: 1 });
    const sizes = photos?.result?.photos?.[0];
    if (!sizes || !sizes.length) return null;
    const fileId = sizes[0].file_id;
    const fileInfo = await tg(env, "getFile", { file_id: fileId });
    const filePath = fileInfo?.result?.file_path;
    if (!filePath) return null;
    const imgRes = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${filePath}`);
    if (!imgRes.ok) return null;
    const buf = new Uint8Array(await imgRes.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return `data:image/jpeg;base64,${btoa(bin)}`;
  } catch {
    return null;
  }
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
    ? `<clipPath id="av"><circle cx="110" cy="115" r="56"/></clipPath>
       <circle cx="110" cy="115" r="61" fill="none" stroke="#00E5FF" stroke-width="4"/>
       <image href="${pfp}" x="54" y="59" width="112" height="112" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>`
    : `<circle cx="110" cy="115" r="58" fill="#1F2937" stroke="#00E5FF" stroke-width="4"/>
       <text x="110" y="130" fill="#00E5FF" font-family="Arial,sans-serif" font-size="40" font-weight="900" text-anchor="middle">${esc(initials)}</text>`;

  const box = (x, label, val, color) => `
    <rect x="${x}" y="210" width="185" height="110" rx="14" fill="#12161F" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="2"/>
    <text x="${x + 92}" y="246" fill="#90A4AE" font-family="Arial,sans-serif" font-size="16" font-weight="700" text-anchor="middle">${label}</text>
    <text x="${x + 92}" y="294" fill="${color}" font-family="Arial,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${val}</text>`;

  const body = `
    <text x="40" y="44" fill="#00E5FF" font-family="Arial,sans-serif" font-size="18" font-weight="900" letter-spacing="2">PRIME PITCH  •  PLAYER CARD</text>
    ${avatar}
    <text x="195" y="102" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="36" font-weight="900">${esc(row.name.slice(0, 18))}</text>
    <rect x="195" y="118" width="165" height="30" rx="15" fill="#00C853"/>
    <text x="277" y="139" fill="#111111" font-family="Arial,sans-serif" font-size="15" font-weight="900" text-anchor="middle">${tier}</text>
    <text x="380" y="139" fill="#B0BEC5" font-family="Arial,sans-serif" font-size="20" font-weight="800">GC ${gcRank}   •   GLOBAL ${glRank}</text>
    ${box(40, "POINTS", row.points, "#00E5FF")}
    ${box(245, "SOLVED", row.solved, "#FFFFFF")}
    ${box(450, "FASTEST", fastest, "#00C853")}
    ${box(655, "BEST STREAK", row.best_streak, "#FFB300")}
    <text x="40" y="366" fill="#90A4AE" font-family="Arial,sans-serif" font-size="17" font-weight="700">AVG SPEED: ${avg}</text>
    <text x="840" y="366" fill="#00E5FF" font-family="Arial,sans-serif" font-size="17" font-weight="700" text-anchor="end">${row.points} / ${nextCap} PTS</text>
    <rect x="40" y="382" width="800" height="18" rx="9" fill="#12161F"/>
    <rect x="40" y="382" width="${Math.max(18, Math.round(800 * pct))}" height="18" rx="9" fill="url(#bar)"/>`;

  return svgWrap(880, 435, body);
}

export async function renderRankingsSvg(env, scope, metric, chatId) {
  const orderCol = metric === "fast" ? "fastest_ms ASC" : metric === "streak" ? "best_streak DESC, points DESC" : "points DESC, solved DESC";
  const whereFast = metric === "fast" ? "AND fastest_ms > 0" : "";
  const sql = scope === "global"
    ? `SELECT name, points, solved, fastest_ms, best_streak FROM global_stats WHERE 1=1 ${whereFast} ORDER BY ${orderCol} LIMIT 10`
    : `SELECT name, points, solved, fastest_ms, best_streak FROM group_stats WHERE chat_id = ? ${whereFast} ORDER BY ${orderCol} LIMIT 10`;

  const stmt = scope === "global" ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(chatId);
  const { results } = await stmt.all();

  const title = `${scope === "global" ? "WORLDWIDE" : "GROUP"} RANKINGS  •  ${metric === "fast" ? "FASTEST" : metric === "streak" ? "STREAKS" : "POINTS"}`;
  const h = 140 + Math.max(1, (results || []).length) * 52 + 30;
  let rowsSvg = "";

  if (!results || !results.length) {
    rowsSvg = `<text x="440" y="165" fill="#90A4AE" font-family="Arial,sans-serif" font-size="22" font-weight="700" text-anchor="middle">No players on the board yet! Type /journey to play.</text>`;
  } else {
    results.forEach((r, i) => {
      const y = 115 + i * 52;
      const medalColor = i === 0 ? "#FFD700" : i === 1 ? "#C0C0C0" : i === 2 ? "#CD7F32" : "#90A4AE";
      const val = metric === "fast"
        ? `${(r.fastest_ms / 1000).toFixed(1)}s`
        : metric === "streak" ? `🔥 ${r.best_streak}` : `${r.points} PTS`;

      rowsSvg += `
        <rect x="36" y="${y}" width="808" height="44" rx="10" fill="${i < 3 ? "#1E293B" : "#12161F"}"/>
        <text x="64" y="${y + 29}" fill="${medalColor}" font-family="Arial,sans-serif" font-size="21" font-weight="900">#${i + 1}</text>
        <text x="128" y="${y + 29}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="21" font-weight="700">${esc(r.name.slice(0, 22))}</text>
        <text x="620" y="${y + 29}" fill="#90A4AE" font-family="Arial,sans-serif" font-size="18" font-weight="700" text-anchor="end">${r.solved} solved</text>
        <text x="820" y="${y + 29}" fill="${i === 0 ? "#00E5FF" : "#00C853"}" font-family="Arial,sans-serif" font-size="21" font-weight="900" text-anchor="end">${val}</text>`;
    });
  }

  const body = `
    <text x="40" y="54" fill="#00E5FF" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="2">PRIME PITCH  •  ${title}</text>
    <line x1="40" y1="82" x2="840" y2="82" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="2"/>
    ${rowsSvg}`;

  return svgWrap(880, h, body);
      }
