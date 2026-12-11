import { P1 } from "./p1.js";

export const PLAYERS = [...P1];

export const TEAM_COLORS = {
  MI:   { bg: "#004BA0", fg: "#FFFFFF" },
  CSK:  { bg: "#F9CD05", fg: "#111111" },
  RCB:  { bg: "#D5152C", fg: "#FFFFFF" },
  KKR:  { bg: "#3A225D", fg: "#F7D54E" },
  SRH:  { bg: "#F26522", fg: "#FFFFFF" },
  RR:   { bg: "#EA1A85", fg: "#FFFFFF" },
  DC:   { bg: "#0078BC", fg: "#FFFFFF" },
  DD:   { bg: "#004C93", fg: "#FFFFFF" },
  PBKS: { bg: "#DD1F2D", fg: "#FFFFFF" },
  GT:   { bg: "#1B2133", fg: "#D4AF37" },
  LSG:  { bg: "#00AEEF", fg: "#0A192F" },
  RPS:  { bg: "#6F2DA8", fg: "#FFFFFF" },
  GL:   { bg: "#E04F16", fg: "#FFFFFF" },
  PWI:  { bg: "#008080", fg: "#FFFFFF" },
  DCG:  { bg: "#366293", fg: "#FFFFFF" },
  KTK:  { bg: "#F28500", fg: "#FFFFFF" }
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
  const svgUrl = `${origin}${path}`;
  return `https://wsrv.nl/?url=${encodeURIComponent(svgUrl)}&output=png&n=-1`;
}

export async function sendCardPhoto(env, chatId, pngUrl, caption, replyMarkup, fallbackText, replyToId = null) {
  const payload = { chat_id: chatId, photo: pngUrl, caption, parse_mode: "HTML" };
  if (replyMarkup) payload.reply_markup = replyMarkup;
  if (replyToId) payload.reply_to_message_id = replyToId;

  const res = await tg(env, "sendPhoto", payload);
  if (res && res.ok) return res;

  // Automatic clean text fallback if image proxy ever hiccups
  const fb = { chat_id: chatId, text: fallbackText, parse_mode: "HTML" };
  if (replyMarkup) fb.reply_markup = replyMarkup;
  if (replyToId) fb.reply_to_message_id = replyToId;
  return tg(env, "sendMessage", fb);
}

export async function recordWin(env, chatId, userId, name, pts, ms, streak) {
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
  }
  
