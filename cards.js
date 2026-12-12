import { PLAYERS, TEAM_COLORS, esc, getTier, tg } from "./data.js";

const LOGO_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/logos";

function cleanSvgName(s = "Player", max = 18) {
  const normalized = String(s)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\x20-\x7E]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (normalized || "Player").slice(0, max);
}

function editorialWrap(w, h, inner) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <rect width="${w}" height="${h}" rx="16" fill="#09090B"/>
  <rect x="1" y="1" width="${w - 2}" height="${h - 2}" rx="15" fill="none" stroke="#27272A" stroke-width="2"/>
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
  const diffColor = p.diff === "HARD" ? "#EF4444" : p.diff === "MEDIUM" ? "#D4AF37" : "#22C55E";
  const steps = p.path;

  const maxPerRow = steps.length <= 3 ? steps.length : steps.length <= 6 ? 3 : 4;
  const rows = Math.ceil(steps.length / maxPerRow);
  const logoSize = maxPerRow === 4 ? 128 : 148;
  const gapX = maxPerRow === 4 ? 54 : 74;
  const rowH = logoSize + 68;

  const w = 800;
  const h = 104 + rows * rowH + 24;

  const uniqueTeams = [...new Set(steps.map(([t]) => t))];
  const logoMap = {};
  await Promise.all(uniqueTeams.map(async (t) => { logoMap[t] = await fetchLogoDataUri(t); }));

  let content = "";
  for (let r = 0; r < rows; r++) {
    const rowSteps = steps.slice(r * maxPerRow, (r + 1) * maxPerRow);
    const n = rowSteps.length;
    const totalW = n * logoSize + (n - 1) * gapX;
    const startX = (w - totalW) / 2;
    const topY = 106 + r * rowH;
    const cy = topY + logoSize / 2;

    rowSteps.forEach(([team, yrs], c) => {
      const x = startX + c * (logoSize + gapX);
      const cx = x + logoSize / 2;
      const tc = TEAM_COLORS[team] || { bg: "#18181B", fg: "#FAFAFA" };
      const logo = logoMap[team];

      if (logo) {
        content += `<image href="${logo}" x="${x}" y="${topY}" width="${logoSize}" height="${logoSize}" preserveAspectRatio="xMidYMid meet"/>`;
      } else {
        content += `
          <rect x="${x + 12}" y="${topY + 12}" width="${logoSize - 24}" height="${logoSize - 24}" rx="12" fill="${tc.bg}"/>
          <text x="${cx}" y="${cy + 12}" fill="${tc.fg}" font-family="Helvetica,Arial,sans-serif" font-size="32" font-weight="800" text-anchor="middle">${esc(team)}</text>`;
      }

      content += `
        <text x="${cx}" y="${topY + logoSize + 30}" fill="#A1A1AA" font-family="Helvetica,Arial,sans-serif" font-size="18" font-weight="700" letter-spacing="1" text-anchor="middle">${esc(yrs)}</text>`;

      if (c < n - 1) {
        const ax = x + logoSize + gapX / 2;
        content += `<text x="${ax}" y="${cy + 10}" fill="#52525B" font-family="Helvetica,Arial,sans-serif" font-size="30" font-weight="700" text-anchor="middle">→</text>`;
      }
    });
  }

  const body = `
    <text x="36" y="48" fill="#FAFAFA" font-family="Helvetica,Arial,sans-serif" font-size="20" font-weight="800" letter-spacing="3">PRIME PITCH</text>
    <text x="210" y="48" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="16" font-weight="600" letter-spacing="2">IPL JOURNEY</text>
    <text x="${w - 36}" y="48" fill="${diffColor}" font-family="Helvetica,Arial,sans-serif" font-size="15" font-weight="800" letter-spacing="2" text-anchor="end">${p.diff}</text>
    <line x1="36" y1="74" x2="${w - 36}" y2="74" stroke="#27272A" stroke-width="1.5"/>
    ${content}`;

  return editorialWrap(w, h, body);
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
  const gcRank = gRow ? `#${gcRankRes.r}` : "—";
  const glRank = wRow ? `#${glRankRes.r}` : "—";

  const tier = getTier(row.points);
  const nextCap = row.points >= 2500 ? 5000 : row.points >= 1000 ? 2500 : row.points >= 400 ? 1000 : 400;
  const pct = Math.min(1, row.points / nextCap);

  const pfp = await fetchPfpDataUri(env, userId);
  const safeName = cleanSvgName(row.name, 18);
  const initials = safeName.slice(0, 2).toUpperCase();
  const fastest = row.fastest_ms ? `${(row.fastest_ms / 1000).toFixed(1)}s` : "—";
  const avg = row.solved ? `${(row.total_ms / row.solved / 1000).toFixed(1)}s` : "—";

  const w = 640, h = 760, cx = 320;

  const avatar = pfp
    ? `<clipPath id="av"><circle cx="${cx}" cy="176" r="68"/></clipPath>
       <image href="${pfp}" x="${cx - 68}" y="108" width="136" height="136" clip-path="url(#av)" preserveAspectRatio="xMidYMid slice"/>
       <circle cx="${cx}" cy="176" r="70" fill="none" stroke="#27272A" stroke-width="2"/>`
    : `<circle cx="${cx}" cy="176" r="68" fill="#18181B" stroke="#27272A" stroke-width="2"/>
       <text x="${cx}" y="194" fill="#D4AF37" font-family="Helvetica,Arial,sans-serif" font-size="46" font-weight="800" text-anchor="middle">${esc(initials)}</text>`;

  const body = `
    <text x="40" y="48" fill="#FAFAFA" font-family="Helvetica,Arial,sans-serif" font-size="16" font-weight="800" letter-spacing="3">PRIME PITCH</text>
    <text x="${w - 40}" y="48" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="2" text-anchor="end">PLAYER PROFILE</text>
    <line x1="40" y1="72" x2="${w - 40}" y2="72" stroke="#27272A" stroke-width="1.5"/>

    ${avatar}

    <text x="${cx}" y="294" fill="#FAFAFA" font-family="Helvetica,Arial,sans-serif" font-size="38" font-weight="800" text-anchor="middle">${esc(safeName)}</text>
    <text x="${cx}" y="324" fill="#D4AF37" font-family="Helvetica,Arial,sans-serif" font-size="14" font-weight="800" letter-spacing="3.5" text-anchor="middle">${tier}</text>

    <line x1="40" y1="358" x2="${w - 40}" y2="358" stroke="#27272A" stroke-width="1.5"/>
    <text x="180" y="394" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="2" text-anchor="middle">GROUP  <tspan fill="#FAFAFA" font-size="18">${gcRank}</tspan></text>
    <line x1="${cx}" y1="374" x2="${cx}" y2="404" stroke="#27272A" stroke-width="1.5"/>
    <text x="460" y="394" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="2" text-anchor="middle">GLOBAL  <tspan fill="#FAFAFA" font-size="18">${glRank}</tspan></text>
    <line x1="40" y1="420" x2="${w - 40}" y2="420" stroke="#27272A" stroke-width="1.5"/>

    <!-- Clean 2x2 Editorial Stat Grid -->
    <text x="180" y="466" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="13" font-weight="700" letter-spacing="2" text-anchor="middle">POINTS</text>
    <text x="180" y="518" fill="#D4AF37" font-family="Helvetica,Arial,sans-serif" font-size="46" font-weight="800" text-anchor="middle">${row.points}</text>

    <text x="460" y="466" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="13" font-weight="700" letter-spacing="2" text-anchor="middle">SOLVED</text>
    <text x="460" y="518" fill="#FAFAFA" font-family="Helvetica,Arial,sans-serif" font-size="46" font-weight="800" text-anchor="middle">${row.solved}</text>

    <line x1="40" y1="548" x2="${w - 40}" y2="548" stroke="#18181B" stroke-width="1.5"/>
    <line x1="${cx}" y1="436" x2="${cx}" y2="660" stroke="#18181B" stroke-width="1.5"/>

    <text x="180" y="592" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="13" font-weight="700" letter-spacing="2" text-anchor="middle">FASTEST</text>
    <text x="180" y="644" fill="#FAFAFA" font-family="Helvetica,Arial,sans-serif" font-size="42" font-weight="800" text-anchor="middle">${fastest}</text>

    <text x="460" y="592" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="13" font-weight="700" letter-spacing="2" text-anchor="middle">BEST STREAK</text>
    <text x="460" y="644" fill="#FAFAFA" font-family="Helvetica,Arial,sans-serif" font-size="42" font-weight="800" text-anchor="middle">${row.best_streak}</text>

    <line x1="40" y1="678" x2="${w - 40}" y2="678" stroke="#27272A" stroke-width="1.5"/>
    <text x="40" y="712" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="14" font-weight="700" letter-spacing="1.5">AVG SPEED  <tspan fill="#FAFAFA">${avg}</tspan></text>
    <text x="${w - 40}" y="712" fill="#A1A1AA" font-family="Helvetica,Arial,sans-serif" font-size="14" font-weight="700" text-anchor="end">${row.points} / ${nextCap} PTS</text>
    <rect x="40" y="728" width="560" height="6" rx="3" fill="#18181B"/>
    <rect x="40" y="728" width="${Math.max(8, Math.round(560 * pct))}" height="6" rx="3" fill="#D4AF37"/>`;

  return editorialWrap(w, h, body);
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
  const title = scope === "global" ? "WORLDWIDE STANDINGS" : "GROUP STANDINGS";

  const fmtVal = (r) => metric === "fast"
    ? `${(r.fastest_ms / 1000).toFixed(1)}s`
    : metric === "streak" ? `${r.best_streak}x` : `${r.points}`;

  const w = 700;
  const rowH = 56;
  const h = list.length === 0 ? 220 : 126 + list.length * rowH + 24;

  let rowsSvg = "";
  if (!list.length) {
    rowsSvg = `<text x="350" y="160" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="18" font-weight="600" text-anchor="middle">No players yet. Type /journey to play.</text>`;
  } else {
    rowsSvg += `
      <text x="52" y="106" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="1.5">POS</text>
      <text x="112" y="106" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="1.5">PLAYER</text>
      <text x="510" y="106" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="1.5" text-anchor="end">SOLVED</text>
      <text x="660" y="106" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="12" font-weight="700" letter-spacing="1.5" text-anchor="end">${metricLabel}</text>
      <line x1="36" y1="120" x2="${w - 36}" y2="120" stroke="#27272A" stroke-width="1.5"/>`;

    list.forEach((r, i) => {
      const y = 122 + i * rowH;
      const isTop3 = i < 3;
      const rankColor = i === 0 ? "#D4AF37" : i === 1 ? "#E4E4E7" : i === 2 ? "#B45309" : "#71717A";
      const valColor = i === 0 ? "#D4AF37" : "#FAFAFA";

      if (i === 0) {
        rowsSvg += `<rect x="36" y="${y + 4}" width="${w - 72}" height="${rowH - 8}" rx="8" fill="#141418"/>`;
      }

      rowsSvg += `
        <text x="54" y="${y + 35}" fill="${rankColor}" font-family="Helvetica,Arial,sans-serif" font-size="${isTop3 ? "20" : "17"}" font-weight="800">${String(i + 1).padStart(2, "0")}</text>
        <text x="112" y="${y + 35}" fill="${isTop3 ? "#FAFAFA" : "#D4D4D8"}" font-family="Helvetica,Arial,sans-serif" font-size="19" font-weight="${isTop3 ? "800" : "600"}">${esc(cleanSvgName(r.name, 20))}</text>
        <text x="510" y="${y + 35}" fill="#71717A" font-family="Helvetica,Arial,sans-serif" font-size="16" font-weight="600" text-anchor="end">${r.solved}</text>
        <text x="660" y="${y + 35}" fill="${valColor}" font-family="Helvetica,Arial,sans-serif" font-size="20" font-weight="800" text-anchor="end">${fmtVal(r)}</text>
        ${i < list.length - 1 ? `<line x1="36" y1="${y + rowH}" x2="${w - 36}" y2="${y + rowH}" stroke="#18181B" stroke-width="1"/>` : ""}`;
    });
  }

  const body = `
    <text x="36" y="50" fill="#FAFAFA" font-family="Helvetica,Arial,sans-serif" font-size="20" font-weight="800" letter-spacing="2.5">${title}</text>
    <text x="${w - 36}" y="50" fill="#D4AF37" font-family="Helvetica,Arial,sans-serif" font-size="14" font-weight="800" letter-spacing="2" text-anchor="end">${metricLabel}</text>
    <line x1="36" y1="74" x2="${w - 36}" y2="74" stroke="#27272A" stroke-width="1.5"/>
    ${rowsSvg}`;

  return editorialWrap(w, h, body);
}
