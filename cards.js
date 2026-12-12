import { PLAYERS, TEAM_COLORS, esc, getTier, tg } from "./data.js";

const LOGO_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos";

function cleanSvgName(s = "Player", max = 18) {
  const normalized = String(s).normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
  const cleaned = normalized.replace(/[^\x20-\x7E]/g, "").replace(/\s+/g, " ").trim();
  return (cleaned || "Player").slice(0, max);
}

function broadcastWrap(w, h, title, tag, tagColor, inner) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#0B1426"/>
      <stop offset="100%" stop-color="#060B14"/>
    </linearGradient>
    <linearGradient id="hdr" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#11203D"/>
      <stop offset="100%" stop-color="#0A1326"/>
    </linearGradient>
    <radialGradient id="spot" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.14"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <polygon points="${w - 220},0 ${w},0 ${w},220" fill="#FFFFFF" fill-opacity="0.02"/>
  <rect x="0" y="0" width="${w}" height="64" fill="url(#hdr)"/>
  <rect x="0" y="0" width="8" height="64" fill="#E11D48"/>
  <text x="26" y="40" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" letter-spacing="2">PRIME PITCH</text>
  <polygon points="212,18 222,18 214,46 204,46" fill="#F5C451"/>
  <text x="234" y="40" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="800" letter-spacing="1.5">${esc(title)}</text>
  <polygon points="${w - 150},16 ${w - 20},16 ${w - 28},48 ${w - 158},48" fill="${tagColor}"/>
  <text x="${w - 89}" y="38" fill="#060B14" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="1" text-anchor="middle">${esc(tag)}</text>
  <line x1="0" y1="64" x2="${w}" y2="64" stroke="#F5C451" stroke-width="2" stroke-opacity="0.85"/>
  ${inner}
  <rect x="1" y="1" width="${w - 2}" height="${h - 2}" fill="none" stroke="#1E293B" stroke-width="2"/>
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
  const diffColor = p.diff === "HARD" ? "#FB7185" : p.diff === "MEDIUM" ? "#F5C451" : "#34D399";
  const steps = p.path;

  const maxPerRow = steps.length <= 3 ? steps.length : steps.length <= 6 ? 3 : 4;
  const rows = Math.ceil(steps.length / maxPerRow);
  const logoSize = maxPerRow === 4 ? 128 : 148;
  const gapX = maxPerRow === 4 ? 54 : 74;
  const rowH = logoSize + 72;

  const w = 800;
  const h = 92 + rows * rowH + 24;

  const uniqueTeams = [...new Set(steps.map(([t]) => t))];
  const logoMap = {};
  await Promise.all(uniqueTeams.map(async (t) => { logoMap[t] = await fetchLogoDataUri(t); }));

  let content = "";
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

      content += `<circle cx="${cx}" cy="${cy}" r="${logoSize * 0.52}" fill="url(#spot)"/>`;
      if (logo) {
        content += `<image href="${logo}" x="${x}" y="${topY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>`;
      } else {
        content += `
          <rect x="${x + 12}" y="${topY + 12}" width="${logoSize - 24}" height="${logoSize - 24}" rx="4" fill="${tc.bg}"/>
          <text x="${cx}" y="${cy + 12}" fill="${tc.fg}" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${esc(team)}</text>`;
      }

      content += `
        <rect x="${cx - 64}" y="${topY + logoSize + 10}" width="128" height="32" rx="3" fill="#111D33" stroke="#1E3A5F" stroke-width="1.5"/>
        <rect x="${cx - 64}" y="${topY + logoSize + 10}" width="128" height="3" fill="#F5C451"/>
        <text x="${cx}" y="${topY + logoSize + 33}" fill="#F8FAFC" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="800" text-anchor="middle">${esc(yrs)}</text>`;

      if (c < n - 1) {
        const ax = x + logoSize + gapX / 2;
        content += `<text x="${ax}" y="${cy + 14}" fill="#F5C451" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900" text-anchor="middle">›</text>`;
      }
    });
  }

  return broadcastWrap(w, h, "IPL JOURNEY", p.diff, diffColor, content);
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
  const tierColor = tier === "PRIME LEGEND" ? "#F5C451" : tier === "MATCH WINNER" ? "#E11D48" : tier === "IMPACT PLAYER" ? "#34D399" : "#38BDF8";
  const nextCap = row.points >= 2500 ? 5000 : row.points >= 1000 ? 2500 : row.points >= 400 ? 1000 : 400;
  const pct = Math.min(1, row.points / nextCap);

  const pfp = await fetchPfpDataUri(env, userId);
  const safeName = cleanSvgName(row.name, 16).toUpperCase();
  const initials = safeName.slice(0, 2);
  const fastest = row.fastest_ms ? `${(row.fastest_ms / 1000).toFixed(1)}s` : "--";
  const avg = row.solved ? `${(row.total_ms / row.solved / 1000).toFixed(1)}s` : "--";

  const w = 760, h = 475;

  const avatar = pfp
    ? `<clipPath id="av"><rect x="30" y="92" width="196" height="214" rx="4"/></clipPath>
       <rect x="28" y="90" width="200" height="218" rx="4" fill="#111D33" stroke="#1E3A5F" stroke-width="2"/>
       <image href="${pfp}" x="30" y="92" width="196" height="214" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>
       <rect x="28" y="304" width="200" height="4" fill="${tierColor}"/>`
    : `<rect x="28" y="90" width="200" height="218" rx="4" fill="#111D33" stroke="#1E3A5F" stroke-width="2"/>
       <text x="128" y="220" fill="${tierColor}" font-family="Arial,Helvetica,sans-serif" font-size="68" font-weight="900" text-anchor="middle">${esc(initials)}</text>
       <rect x="28" y="304" width="200" height="4" fill="${tierColor}"/>`;

  const statBox = (x, y, label, val, barColor) => `
    <rect x="${x}" y="${y}" width="232" height="96" rx="3" fill="#0F1B30" stroke="#1E293B" stroke-width="1.5"/>
    <rect x="${x}" y="${y}" width="5" height="96" fill="${barColor}"/>
    <text x="${x + 22}" y="${y + 30}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" letter-spacing="1.5">${label}</text>
    <text x="${x + 22}" y="${y + 76}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900">${val}</text>`;

  const content = `
    ${avatar}
    <rect x="28" y="320" width="96" height="66" rx="3" fill="#0F1B30" stroke="#1E293B" stroke-width="1.5"/>
    <text x="76" y="344" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="middle">GROUP</text>
    <text x="76" y="374" fill="#F5C451" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">${gcRank}</text>

    <rect x="132" y="320" width="96" height="66" rx="3" fill="#0F1B30" stroke="#1E293B" stroke-width="1.5"/>
    <text x="180" y="344" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="middle">GLOBAL</text>
    <text x="180" y="374" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">${glRank}</text>

    <text x="256" y="132" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="36" font-weight="900" letter-spacing="1">${esc(safeName)}</text>
    <text x="256" y="158" fill="${tierColor}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2">CAREER PROFILE  •  AVG SPEED ${avg}</text>

    ${statBox(256, 178, "TOTAL POINTS", row.points, "#F5C451")}
    ${statBox(500, 178, "JOURNEYS SOLVED", row.solved, "#38BDF8")}
    ${statBox(256, 290, "FASTEST SOLVE", fastest, "#34D399")}
    ${statBox(500, 290, "BEST STREAK", row.best_streak, "#E11D48")}

    <rect x="0" y="410" width="${w}" height="65" fill="#091222"/>
    <line x1="0" y1="410" x2="${w}" y2="410" stroke="#1E293B" stroke-width="1.5"/>
    <text x="28" y="436" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="1.5">NEXT TIER PROGRESS</text>
    <text x="${w - 28}" y="436" fill="#F5C451" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${row.points} / ${nextCap} PTS</text>
    <rect x="28" y="448" width="${w - 56}" height="10" rx="2" fill="#162238"/>
    <rect x="28" y="448" width="${Math.max(12, Math.round((w - 56) * pct))}" height="10" rx="2" fill="${tierColor}"/>`;

  return broadcastWrap(w, h, "PLAYER PROFILE", tier, tierColor, content);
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
  const colRight = metric === "fast" ? "BEST" : metric === "streak" ? "STREAK" : "PTS";
  const title = scope === "global" ? "WORLDWIDE TABLE" : "GROUP STANDINGS";

  const w = 760;
  const h = list.length === 0 ? 220 : 124 + list.length * 54 + 22;

  let content = `
    <rect x="24" y="80" width="${w - 48}" height="34" fill="#101D36"/>
    <text x="58" y="102" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="1.5" text-anchor="middle">POS</text>
    <text x="112" y="102" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="1.5">PLAYER</text>
    <text x="560" y="102" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="1.5" text-anchor="end">SOLVED</text>
    <text x="710" y="102" fill="#F5C451" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="1.5" text-anchor="end">${colRight}</text>`;

  if (!list.length) {
    content += `<text x="${w / 2}" y="170" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="700" text-anchor="middle">No players on the board yet. Type /journey to play.</text>`;
  } else {
    list.forEach((r, i) => {
      const y = 122 + i * 54;
      const isTop = i < 3;
      const barColor = i === 0 ? "#F5C451" : i === 1 ? "#CBD5E1" : i === 2 ? "#F97316" : "#1E3A5F";
      const rowBg = i === 0 ? "#162645" : isTop ? "#101E38" : i % 2 === 0 ? "#0B1528" : "#091120";
      const val = metric === "fast"
        ? `${(r.fastest_ms / 1000).toFixed(1)}s`
        : metric === "streak" ? `${r.best_streak}x` : `${r.points}`;

      content += `
        <rect x="24" y="${y}" width="${w - 48}" height="48" fill="${rowBg}"/>
        <rect x="24" y="${y}" width="6" height="48" fill="${barColor}"/>
        <text x="58" y="${y + 31}" fill="${isTop ? barColor : "#64748B"}" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">${i + 1}</text>
        <text x="112" y="${y + 31}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="${isTop ? "900" : "700"}">${esc(cleanSvgName(r.name, 20))}</text>
        <text x="560" y="${y + 31}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="700" text-anchor="end">${r.solved}</text>
        <text x="710" y="${y + 31}" fill="${i === 0 ? "#F5C451" : "#FFFFFF"}" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" text-anchor="end">${val}</text>`;
    });
  }

  return broadcastWrap(w, h, title, metricLabel, "#F5C451", content);
}
