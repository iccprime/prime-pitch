import { esc } from "./data.js";

const MODES = [
  { id: "all", label: "OVERALL", btn: "🏆 All", color: "#34D399" },
  { id: "journey", label: "IPL JOURNEY", btn: "🗺️ Journey", color: "#38BDF8" },
  { id: "hilo", label: "HIGHER OR LOWER", btn: "📊 Hilo", color: "#F5B841" },
  { id: "clash", label: "TEAM CLASH", btn: "🏏 Clash", color: "#FF4D6D" }
];

export function rankingsKeyboard(scope = "group", mode = "all") {
  const mRow = MODES.map((m) => ({
    text: m.id === mode ? `• ${m.btn} •` : m.btn,
    callback_data: `rk:${scope}:${m.id}`
  }));
  const sRow = [
    { text: scope === "group" ? "• 👥 Group •" : "👥 Group", callback_data: `rk:group:${mode}` },
    { text: scope === "global" ? "• 🌍 Global •" : "🌍 Global", callback_data: `rk:global:${mode}` }
  ];
  return { inline_keyboard: [mRow.slice(0, 2), mRow.slice(2, 4), sRow] };
}

async function fetchLeaderboard(env, scope, mode, chatId, limit = 10) {
  if (mode === "all") {
    if (scope === "global") {
      const r = await env.DB.prepare(
        `SELECT user_id, name, points, solved AS wins FROM global_stats ORDER BY points DESC LIMIT ?`
      ).bind(limit).all();
      return r.results || [];
    }
    const r = await env.DB.prepare(
      `SELECT user_id, name, points, solved AS wins FROM group_stats WHERE chat_id = ? ORDER BY points DESC LIMIT ?`
    ).bind(chatId, limit).all();
    return r.results || [];
  }

  if (scope === "global") {
    const r = await env.DB.prepare(
      `SELECT user_id, MAX(name) AS name, SUM(points) AS points, SUM(wins) AS wins
       FROM mode_stats WHERE mode = ? GROUP BY user_id ORDER BY points DESC LIMIT ?`
    ).bind(mode, limit).all();
    return r.results || [];
  }
  const r = await env.DB.prepare(
    `SELECT user_id, name, points, wins FROM mode_stats
     WHERE chat_id = ? AND mode = ? ORDER BY points DESC LIMIT ?`
  ).bind(chatId, mode, limit).all();
  return r.results || [];
}

export async function buildRankingsCaption(env, scope, mode, chatId) {
  const m = MODES.find((x) => x.id === mode) || MODES[0];
  const rows = await fetchLeaderboard(env, scope, mode, chatId, 10);
  const scopeLabel = scope === "global" ? "WORLDWIDE" : "GROUP";

  if (!rows.length) {
    return `🏆 <b>${m.label}  •  ${scopeLabel}</b>\n\n<i>No points recorded in this mode yet. Play a round to claim #1!</i>`;
  }

  const medals = ["🥇", "🥈", "🥉"];
  const lines = rows.map((r, i) => {
    const tag = medals[i] || `${i + 1}.`;
    return `${tag} <b>${esc(r.name)}</b>  —  <b>${Number(r.points).toLocaleString()} pts</b>  <i>(${r.wins}W)</i>`;
  }).join("\n");

  return `🏆 <b>${m.label}  •  ${scopeLabel}</b>\n\n<blockquote>${lines}</blockquote>`;
}

export async function renderRankingsCardSvg(env, scope, mode, chatId) {
  const m = MODES.find((x) => x.id === mode) || MODES[0];
  const rows = await fetchLeaderboard(env, scope, mode, chatId, 5);
  const scopeLabel = scope === "global" ? "WORLDWIDE" : "GROUP";
  const w = 800, h = 440;

  const listSvg = rows.length
    ? rows.map((r, i) => {
        const y = 148 + i * 56;
        const rankColor = i === 0 ? "#F5B841" : i === 1 ? "#CBD5E1" : i === 2 ? "#D97706" : "#64748B";
        return `
          <text x="52" y="${y}" fill="${rankColor}" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900">#${i + 1}</text>
          <text x="115" y="${y}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="800">${esc(String(r.name || "Player").slice(0, 22))}</text>
          <text x="${w - 155}" y="${y}" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700" text-anchor="end">${r.wins} WINS</text>
          <text x="${w - 52}" y="${y}" fill="${m.color}" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" text-anchor="end">${Number(r.points).toLocaleString()}</text>
          ${i < rows.length - 1 ? `<line x1="52" y1="${y + 18}" x2="${w - 52}" y2="${y + 18}" stroke="#FFFFFF" stroke-opacity="0.06" stroke-width="1"/>` : ""}`;
      }).join("")
    : `<text x="400" y="250" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="700" text-anchor="middle">NO STATS RECORDED YET</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#12131A"/><stop offset="100%" stop-color="#090A0F"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="0%" r="80%">
      <stop offset="0%" stop-color="${m.color}" stop-opacity="0.16"/><stop offset="100%" stop-color="#090A0F" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#glow)"/>
  <text x="52" y="54" fill="${m.color}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">PRIME PITCH LEADERBOARD  ·  ${scopeLabel}</text>
  <text x="52" y="92" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="32" font-weight="900">${m.label}</text>
  <line x1="52" y1="112" x2="${w - 52}" y2="112" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1"/>
  ${listSvg}
  <line x1="52" y1="${h - 24}" x2="${w - 52}" y2="${h - 24}" stroke="${m.color}" stroke-opacity="0.35" stroke-width="2"/>
</svg>`;
}

export async function renderProfileCardSvg(env, chatId, userId) {
  const overall = await env.DB.prepare(
    `SELECT name, points, solved AS wins FROM group_stats WHERE chat_id = ? AND user_id = ?`
  ).bind(chatId, userId).first();

  const rankRow = await env.DB.prepare(
    `SELECT COUNT(*) + 1 AS rk FROM group_stats WHERE chat_id = ? AND points > ?`
  ).bind(chatId, overall?.points || 0).first();

  const mRows = await env.DB.prepare(
    `SELECT mode, points, wins FROM mode_stats WHERE chat_id = ? AND user_id = ?`
  ).bind(chatId, userId).all();

  const byMode = { journey: { points: 0, wins: 0 }, hilo: { points: 0, wins: 0 }, clash: { points: 0, wins: 0 } };
  for (const r of mRows.results || []) {
    if (byMode[r.mode]) byMode[r.mode] = { points: r.points, wins: r.wins };
  }

  const name = String(overall?.name || "Player").slice(0, 20);
  const totalPts = Number(overall?.points || 0).toLocaleString();
  const rank = overall ? `#${rankRow?.rk || 1}` : "UNRANKED";
  const w = 800, h = 420;

  const cols = [
    { title: "IPL JOURNEY", color: "#38BDF8", data: byMode.journey, cx: 150 },
    { title: "HIGHER / LOWER", color: "#F5B841", data: byMode.hilo, cx: 400 },
    { title: "TEAM CLASH", color: "#FF4D6D", data: byMode.clash, cx: 650 }
  ];

  const colSvg = cols.map((c) => `
    <text x="${c.cx}" y="256" fill="${c.color}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="middle">${c.title}</text>
    <text x="${c.cx}" y="308" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${Number(c.data.points).toLocaleString()}</text>
    <text x="${c.cx}" y="336" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="700" text-anchor="middle">${c.data.wins} WINS  ·  PTS</text>
  `).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#12131A"/><stop offset="100%" stop-color="#090A0F"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="0%" r="85%">
      <stop offset="0%" stop-color="#34D399" stop-opacity="0.16"/><stop offset="100%" stop-color="#090A0F" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#glow)"/>

  <text x="52" y="54" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">PRIME PITCH  ·  PLAYER CARD</text>
  <text x="${w - 52}" y="54" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" text-anchor="end">GROUP RANK ${rank}</text>

  <text x="52" y="114" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="40" font-weight="900">${esc(name)}</text>
  <text x="52" y="152" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="700" letter-spacing="1.5">TOTAL COMBINED POINTS</text>
  <text x="${w - 52}" y="148" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="46" font-weight="900" text-anchor="end">${totalPts}</text>

  <line x1="52" y1="196" x2="${w - 52}" y2="196" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1"/>
  <line x1="275" y1="226" x2="275" y2="355" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
  <line x1="525" y1="226" x2="525" y2="355" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>
  ${colSvg}
  <line x1="52" y1="${h - 24}" x2="${w - 52}" y2="${h - 24}" stroke="#34D399" stroke-opacity="0.35" stroke-width="2"/>
</svg>`;
}
