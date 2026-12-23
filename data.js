import { P1 } from "./p1.js";
import { P2 } from "./p2.js";
import { P3 } from "./p3.js";
import { P4 } from "./p4.js";
import { P5 } from "./p5.js";
import { P6 } from "./p6.js";

export const PLAYERS = [...P1, ...P2, ...P3, ...P4, ...P5, ...P6];
export const MODE_STATS_SQL = `CREATE TABLE IF NOT EXISTS mode_stats (
  chat_id TEXT, user_id TEXT, mode TEXT, name TEXT,
  points INTEGER DEFAULT 0, wins INTEGER DEFAULT 0,
  PRIMARY KEY (chat_id, user_id, mode)
)`;

export const TEAM_COLORS = {
  MI:   { bg: "#004BA0", fg: "#FFFFFF", ring: "#29B6F6" },
  CSK:  { bg: "#F9CD05", fg: "#111111", ring: "#FFE047" },
  RCB:  { bg: "#C8102E", fg: "#FFFFFF", ring: "#FF5252" },
  KKR:  { bg: "#3A225D", fg: "#F7D54E", ring: "#B388FF" },
  SRH:  { bg: "#F26522", fg: "#FFFFFF", ring: "#FF9E80" },
  RR:   { bg: "#EA1A85", fg: "#FFFFFF", ring: "#FF80AB" },
  DC:   { bg: "#0078BC", fg: "#FFFFFF", ring: "#40C4FF" },
  DD:   { bg: "#1C2951", fg: "#FF3D57", ring: "#FF5252" },
  PBKS: { bg: "#DD1F2D", fg: "#FFFFFF", ring: "#FF6E40" },
  KXIP: { bg: "#B71C1C", fg: "#E0E0E0", ring: "#CFD8DC" },
  GT:   { bg: "#1B2133", fg: "#D4AF37", ring: "#FFD54F" },
  LSG:  { bg: "#00AEEF", fg: "#0A192F", ring: "#00E5FF" },
  RPS:  { bg: "#6F2DA8", fg: "#FFFFFF", ring: "#CE93D8" },
  GL:   { bg: "#E04F16", fg: "#FFFFFF", ring: "#FFAB40" },
  PWI:  { bg: "#00796B", fg: "#FFFFFF", ring: "#4DB6AC" },
  DCG:  { bg: "#2C4C7E", fg: "#E0E0E0", ring: "#90CAF9" },
  KTK:  { bg: "#F57C00", fg: "#FFFFFF", ring: "#FFCC80" }
};

export const esc = (s = "") =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const randId = () => Math.random().toString(36).slice(2, 9);

export const norm = (s = "") =>
  s.toLowerCase().replace(/[^a-z0-9 ]/g, "").replace(/\s+/g, " ").trim();

export function getTier(pts) {
  if (pts >= 2500) return "PRIME LEGEND";
  if (pts >= 1000) return "MATCH WINNER";
  if (pts >= 400) return "IMPACT PLAYER";
  return "ROOKIE";
}

export async function tg(env, method, body) {
  const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body)
  });
  return res.json().catch(() => ({}));
}

export function cardPngUrl(origin, path) {
  return `https://wsrv.nl/?url=${encodeURIComponent(origin + path)}&output=png&n=-1`;
}

export async function sendCardPhoto(env, chatId, pngUrl, caption, replyMarkup, fallbackText, replyToId = null, protect = false) {
  const payload = { chat_id: chatId, photo: pngUrl, caption, parse_mode: "HTML", protect_content: protect };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  if (replyToId) payload.reply_to_message_id = replyToId;
  const res = await tg(env, "sendPhoto", payload);
  if (res && res.ok) return res;

  const fb = { chat_id: chatId, text: fallbackText, parse_mode: "HTML", protect_content: protect };
  if (replyMarkup) fb.reply_markup = replyMarkup;
  if (replyToId) fb.reply_to_message_id = replyToId;
  return tg(env, "sendMessage", fb);
}

export async function recordWin(env, chatId, userId, name, pts, ms, streak, mode = "journey") {
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(`
      INSERT INTO group_stats (chat_id, user_id, name, points, solved, fastest_ms, total_ms, best_streak, updated_at)
      VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT(chat_id, user_id) DO UPDATE SET
        name = excluded.name,
        points = points + excluded.points,
        solved = solved + 1,
        fastest_ms = CASE WHEN fastest_ms = 0 OR excluded.fastest_ms < fastest_ms THEN excluded.fastest_ms ELSE fastest_ms END,
        total_ms = total_ms + excluded.total_ms,
        best_streak = CASE WHEN excluded.best_streak > best_streak THEN excluded.best_streak ELSE best_streak END,
        updated_at = excluded.updated_at
    `).bind(chatId, userId, name, pts, ms, ms, streak, now),
    env.DB.prepare(`
      INSERT INTO global_stats (user_id, name, points, solved, fastest_ms, total_ms, best_streak, updated_at)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        name = excluded.name,
        points = points + excluded.points,
        solved = solved + 1,
        fastest_ms = CASE WHEN fastest_ms = 0 OR excluded.fastest_ms < fastest_ms THEN excluded.fastest_ms ELSE fastest_ms END,
        total_ms = total_ms + excluded.total_ms,
        best_streak = CASE WHEN excluded.best_streak > best_streak THEN excluded.best_streak ELSE best_streak END,
        updated_at = excluded.updated_at
    `).bind(userId, name, pts, ms, ms, streak, now)
      ]);
      if (pts > 0) {
    try {
      const dKey = `D:${new Date().toISOString().slice(0, 10)}`;
      await env.DB.prepare("INSERT INTO club_quests_prog (period_key, user_id, qid, prog, claimed) VALUES (?, ?, 'd_act', 2, 0) ON CONFLICT(period_key, user_id, qid) DO UPDATE SET prog = prog + 2").bind(dKey, String(userId)).run();
    } catch {}
  }
  
    await env.DB.prepare(`
    INSERT INTO mode_stats (chat_id, user_id, mode, name, points, wins)
    VALUES (?, ?, ?, ?, ?, 1)
    ON CONFLICT(chat_id, user_id, mode) DO UPDATE SET
      name = excluded.name,
      points = points + excluded.points,
      wins = wins + 1
  `).bind(chatId, userId, mode, name, pts).run();
            }
export async function delMsg(env, chatId, msgId) {
  if (!chatId || !msgId) return;
  try {
    await tg(env, "deleteMessage", { chat_id: chatId, message_id: msgId });
  } catch {}
}

