// p_auction.js — Prime Pitch IPL Mega Auction (10 Teams · ₹120Cr · Zero OVR)
import { esc, randId, tg as _tg, cardPngUrl, sendCardPhoto as _sendCardPhoto } from "./data.js";
const sendCardPhoto = (env, chatId, url, cap, kb, fb, rep) => _sendCardPhoto(env, chatId, url, cap, kb, fb, rep, false);
async function tg(env, method, body) {
  const res = await _tg(env, method, body);
  if (!res?.ok && method === "editMessageCaption") {
    return _tg(env, "editMessageText", { ...body, text: body.caption, caption: undefined });
  }
  return res;
}
import { fetchPlayerPhoto } from "./hilo.js";
import { FRANCHISES, SET_NAMES, PAUC_POOL, unpackAucPlayer, buildShuffledAuctionOrder } from "./p_auction_pool.js";

export const PAUC_SQLS = [
  `CREATE TABLE IF NOT EXISTS p_auc_games (
    chat_id TEXT PRIMARY KEY,
    auc_id TEXT,
    host_id TEXT,
    status TEXT DEFAULT 'lobby',
    msg_id INTEGER DEFAULT 0,
    lot_idx INTEGER DEFAULT 0,
    lot_id TEXT DEFAULT '',
    order_json TEXT DEFAULT '[]',
    unsold_json TEXT DEFAULT '[]',
    cur_pid INTEGER DEFAULT -1,
    cur_bid REAL DEFAULT 0,
    cur_bidder TEXT DEFAULT '',
    cur_team TEXT DEFAULT '',
    bid_count INTEGER DEFAULT 0,
    lot_expires INTEGER DEFAULT 0,
    consec_unsold INTEGER DEFAULT 0,
    sold_live INTEGER DEFAULT 0,
    teams_json TEXT DEFAULT '{}',
    veto_json TEXT DEFAULT '{}',
    sim_json TEXT DEFAULT '{}',
    updated_at INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS p_auc_stats (
    user_id TEXT PRIMARY KEY,
    name TEXT DEFAULT '',
    titles INTEGER DEFAULT 0,
    finals INTEGER DEFAULT 0,
    playoffs INTEGER DEFAULT 0,
    played INTEGER DEFAULT 0,
    wins INTEGER DEFAULT 0,
    losses INTEGER DEFAULT 0,
    orange_caps INTEGER DEFAULT 0,
    purple_caps INTEGER DEFAULT 0,
    top_buy_price REAL DEFAULT 0,
    top_buy_name TEXT DEFAULT '',
    paid_day TEXT DEFAULT '',
    paid_today INTEGER DEFAULT 0
  )`
];

const PURSE_START = 120.0;
const MIN_SQUAD = 15;
const MAX_SQUAD = 18;
const MAX_OS = 8;
const HAMMER_MS = 12000;
const GITHUB_ASSET_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/assets/auction/";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const round2 = (n) => Math.round(n * 100) / 100;
const fmtCr = (n) => `₹${Number(n || 0).toFixed(2).replace(/\.00$/, "")} Cr`;

function fInfo(code) {
  return FRANCHISES.find((f) => f.code === code) || { code, name: code, emoji: "🏏", color: "#FACC15" };
}

function ownerLabel(t) {
  return t.username ? `@${esc(t.username)}` : esc(t.name || "Manager");
}

function nextIncrement(curBid) {
  if (curBid < 2) return 0.25;
  if (curBid < 5) return 0.5;
  if (curBid < 10) return 0.5;
  return 1.0;
}

function maxBidAllowed(team) {
  const count = (team.squad || []).length;
  const slotsLeftAfterThis = Math.max(0, MIN_SQUAD - count - 1);
  return round2(Math.max(0, team.purse - slotsLeftAfterThis * 0.5));
}

function countRoles(squad) {
  const c = { WK: 0, BAT: 0, AR: 0, BWL: 0, OS: 0 };
  for (const s of squad || []) {
    const p = unpackAucPlayer(s.pid);
    if (!p) continue;
    c[p.role] = (c[p.role] || 0) + 1;
    if (p.os) c.OS++;
  }
  return c;
}

function parseJson(str, fallback) {
  try { return str ? JSON.parse(str) : fallback; } catch { return fallback; }
}

async function getGame(env, chatId) {
  return env.DB.prepare("SELECT * FROM p_auc_games WHERE chat_id = ?").bind(String(chatId)).first();
}

async function saveGame(env, g) {
  await env.DB.prepare(
    `INSERT OR REPLACE INTO p_auc_games (
      chat_id, auc_id, host_id, status, msg_id, lot_idx, lot_id,
      order_json, unsold_json, cur_pid, cur_bid, cur_bidder, cur_team,
      bid_count, lot_expires, consec_unsold, sold_live, teams_json,
      veto_json, sim_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).bind(
    String(g.chat_id), g.auc_id, String(g.host_id), g.status, g.msg_id || 0,
    g.lot_idx || 0, g.lot_id || "", g.order_json || "[]", g.unsold_json || "[]",
    g.cur_pid ?? -1, g.cur_bid || 0, g.cur_bidder || "", g.cur_team || "",
    g.bid_count || 0, g.lot_expires || 0, g.consec_unsold || 0, g.sold_live || 0,
    g.teams_json || "{}", g.veto_json || "{}", g.sim_json || "{}", Date.now()
  ).run();
}

function buildLobbyCaption(g, teams) {
  const claimed = Object.values(teams);
  const openCodes = FRANCHISES.filter((f) => !teams[f.code]).map((f) => f.code);
  const lines = claimed.length
    ? claimed.map((t) => `${fInfo(t.code).emoji} <b>${t.code}</b> — ${ownerLabel(t)}`).join("\n")
    : "<i>No franchises claimed yet.</i>";

  return (
    `🏆 <b>PRIME PITCH MEGA AUCTION</b>\n` +
    `IPL Edition · ₹120 Cr Purse · 15–18 Squad\n\n` +
    `📋 <b>FRANCHISE OWNERS (${claimed.length}/10)</b>\n` +
    `${lines}\n\n` +
    `🟢 <b>OPEN SLOTS:</b> ${openCodes.length ? openCodes.join(" · ") : "FULL"}\n\n` +
    `⏳ Tap a franchise below to join. Host taps Start when ready.`
  );
}

function buildLobbyKeyboard(aucId, teams) {
  const rows = [];
  const open = FRANCHISES.filter((f) => !teams[f.code]);
  for (let i = 0; i < open.length; i += 2) {
    const row = [{ text: `${open[i].emoji} Join ${open[i].code}`, callback_data: `pa:j:${aucId}:${open[i].code}` }];
    if (open[i + 1]) {
      row.push({ text: `${open[i + 1].emoji} Join ${open[i + 1].code}`, callback_data: `pa:j:${aucId}:${open[i + 1].code}` });
    }
    rows.push(row);
  }
  rows.push([
    { text: "🚪 Leave", callback_data: `pa:lv:${aucId}` },
    { text: "🚀 Start Auction (Host)", callback_data: `pa:st:${aucId}` },
  ]);
  return { inline_keyboard: rows };
}

export async function startPAuction(env, origin, chatId, userId, name, username, replyToId) {
  const existing = await getGame(env, chatId);
  if (existing && (existing.status === "lobby" || existing.status === "live" || existing.status === "paused")) {
    return tg(env, "sendMessage", {
      chat_id: chatId,
      reply_to_message_id: replyToId,
      text: "⚠️ A Mega Auction is already active in this chat! Use /endpauc (Host/Admin) to cancel it.",
    });
  }
  const aucId = randId().slice(0, 8);
  const g = {
    chat_id: String(chatId),
    auc_id: aucId,
    host_id: String(userId),
    status: "lobby",
    msg_id: 0,
    teams_json: "{}",
    order_json: "[]",
    unsold_json: "[]",
    veto_json: "{}",
    sim_json: "{}",
  };
  await saveGame(env, g);

  const imgUrl = cardPngUrl(origin, `/img/pauc?mode=lobby&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
  const caption = buildLobbyCaption(g, {});
  const kb = buildLobbyKeyboard(aucId, {});
  const res = await sendCardPhoto(env, chatId, imgUrl, caption, kb, caption, replyToId, true);
  if (res?.result?.message_id) {
    g.msg_id = res.result.message_id;
    await saveGame(env, g);
  }
}

export async function handlePAucJoinCmd(env, chatId, userId, name, username, text, replyToId) {
  const g = await getGame(env, chatId);
  if (!g || g.status !== "live") {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ No live Mega Auction to late-join right now." });
  }
  if (g.lot_idx >= 10) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "🔒 Late-join is closed after Lot #10. Ask the Host to use /paucsub on an AFK team." });
  }
  const teams = parseJson(g.teams_json, {});
  if (Object.values(teams).some((t) => String(t.uid) === String(userId))) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "✅ You already own a franchise in this auction!" });
  }
  const reqCode = (text.split(/\s+/)[1] || "").toUpperCase();
  const pick = (reqCode && FRANCHISES.find((f) => f.code === reqCode && !teams[f.code]))
    || FRANCHISES.find((f) => !teams[f.code]);
  if (!pick) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ All 10 franchises are already taken!" });
  }
  teams[pick.code] = {
    code: pick.code, uid: String(userId), name: name || "Manager", username: username || "",
    purse: PURSE_START, squad: [], lastActive: Date.now()
  };
  g.teams_json = JSON.stringify(teams);
  await saveGame(env, g);
  return tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text: `🎉 ${pick.emoji} <b>${pick.code}</b> claimed by ${ownerLabel(teams[pick.code])} with <b>₹120 Cr</b>! You can bid immediately.`
  });
}

export async function handlePAucSubCmd(env, chatId, callerId, msg, isAdmin) {
  const g = await getGame(env, chatId);
  if (!g || (g.status !== "live" && g.status !== "paused")) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: "⚠️ No active Mega Auction right now." });
  }
  if (String(callerId) !== String(g.host_id) && !isAdmin) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: "❌ Only the Auction Host or a Group Admin can use /paucsub." });
  }
  const target = msg.reply_to_message?.from;
  if (!target || target.is_bot) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: "ℹ️ Reply to the new player's message with <code>/paucsub</code> to assign them a ghost team.", parse_mode: "HTML" });
  }
  const teams = parseJson(g.teams_json, {});
  if (Object.values(teams).some((t) => String(t.uid) === String(target.id))) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: "⚠️ That user already owns a franchise in this auction." });
  }
  const rows = [];
  for (const t of Object.values(teams)) {
    rows.push([{
      text: `🔄 ${fInfo(t.code).emoji} ${t.code} (${t.squad.length}/${MAX_SQUAD} · ${fmtCr(t.purse)})`,
      callback_data: `pa:sub:${g.auc_id}:${t.code}:${target.id}`
    }]);
  }
  return tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: msg.message_id, parse_mode: "HTML",
    text: `🔄 <b>GHOST TAKEOVER</b>\n\nSelect the franchise to transfer to <b>${esc(target.first_name || "Manager")}</b>:\n<i>(Blocked if current owner was active in the last 3 mins; 15s veto applies.)</i>`,
    reply_markup: { inline_keyboard: rows }
  });
}

export async function endPAuction(env, chatId, userId, name, isAdmin) {
  const g = await getGame(env, chatId);
  if (!g) return tg(env, "sendMessage", { chat_id: chatId, text: "ℹ️ No active Mega Auction in this chat." });
  if (String(userId) !== String(g.host_id) && !isAdmin) {
    return tg(env, "sendMessage", { chat_id: chatId, text: "❌ Only the Host or a Group Admin can cancel the auction." });
  }
  await env.DB.prepare("DELETE FROM p_auc_games WHERE chat_id = ?").bind(String(chatId)).run();
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🛑 <b>Mega Auction cancelled</b> by ${esc(name)}.` });
}

export async function showPAucStats(env, chatId, userId, name, replyToId) {
  const r = await env.DB.prepare("SELECT * FROM p_auc_stats WHERE user_id = ?").bind(String(userId)).first();
  if (!r || !r.played) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "📊 You haven't completed a Mega Auction yet! Start one with /pauc." });
  }
  const winPct = (r.wins + r.losses) ? ((r.wins / (r.wins + r.losses)) * 100).toFixed(1) : "0.0";
  return tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text:
      `🏆 <b>MEGA AUCTION CAREER · ${esc(r.name || name)}</b>\n\n` +
      `🥇 Titles Won: <b>${r.titles}</b>\n` +
      `🥈 Finals Reached: <b>${r.finals}</b>\n` +
      `🎯 Playoffs Made: <b>${r.playoffs}</b>\n` +
      `🏏 Auctions Played: <b>${r.played}</b>\n\n` +
      `📈 League Record: <b>${r.wins}W – ${r.losses}L</b> (${winPct}%)\n` +
      `🧡 Orange Caps: <b>${r.orange_caps}</b>  ·  💜 Purple Caps: <b>${r.purple_caps}</b>\n` +
      `💰 Record Buy: <b>${esc(r.top_buy_name || "—")}</b> (${fmtCr(r.top_buy_price || 0)})`
  });
}

export async function showPAucLb(env, chatId, replyToId) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM p_auc_stats WHERE played > 0 ORDER BY titles DESC, finals DESC, wins DESC LIMIT 10`
  ).all();
  if (!results?.length) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "🏆 No Mega Auction champions yet! Start one with /pauc." });
  }
  const medals = ["🥇", "🥈", "🥉"];
  const lines = results.map((r, i) => {
    const pct = (r.wins + r.losses) ? Math.round((r.wins / (r.wins + r.losses)) * 100) : 0;
    return `${medals[i] || `${i + 1}.`} <b>${esc(r.name)}</b> — 🏆 ${r.titles} · ${r.wins}W-${r.losses}L (${pct}%)`;
  });
  return tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text: `🏆 <b>PRIME PITCH MEGA AUCTION LEADERBOARD</b>\n\n${lines.join("\n")}`
  });
}
// ================= PART 2: LIVE ENGINE, AUTO-HAMMER & CALLBACKS =================

function buildPurseStrip(teams) {
  const list = Object.values(teams);
  const rows = [];
  for (let i = 0; i < list.length; i += 2) {
    const a = list[i];
    const b = list[i + 1];
    const sA = `${fInfo(a.code).emoji} <b>${a.code}</b> ₹${a.purse.toFixed(1)} (${a.squad.length})`;
    const sB = b ? `  │  ${fInfo(b.code).emoji} <b>${b.code}</b> ₹${b.purse.toFixed(1)} (${b.squad.length})` : "";
    rows.push(sA + sB);
  }
  return rows.join("\n");
}

function buildLiveCaption(g, p, teams) {
  const setLabel = SET_NAMES[p.set] || `SET ${p.set}`;
  const nat = p.os ? "✈️ OS" : "🇮🇳 IND";
  const leadTeam = g.cur_team ? teams[g.cur_team] : null;

  const bidBox = leadTeam
    ? `💰 <b>CURRENT BID:</b> <code>${fmtCr(g.cur_bid)}</code>\n` +
      `👑 <b>LEADING:</b> ${fInfo(leadTeam.code).emoji} <b>${leadTeam.code}</b> · ${ownerLabel(leadTeam)}\n` +
      `⏱️ <b>5s</b> Hammer Active`
    : `🏷️ <b>BASE PRICE:</b> <code>${fmtCr(p.bp)}</code>\n` +
      `📢 <b>STATUS:</b> <i>Open for bids!</i>\n` +
      `⏱️ <b>7s</b> Unsold Timer`;

  const statusLine = g.status === "paused" ? `\n⏸️ <b>PAUSED BY HOST</b>` : "";

  return (
    `🔨 <b>LOT #${String(g.lot_idx + 1).padStart(2, "0")} · ${esc(p.name.toUpperCase())}</b>\n` +
    `<i>${setLabel} · ${nat} · ${p.role}</i>\n\n` +
    `<blockquote>${bidBox}${statusLine}</blockquote>\n\n` +
    `💼 <b>PURSES (₹ Cr · Squad)</b>\n` +
    `<blockquote>${buildPurseStrip(teams)}</blockquote>`
  );
}


function buildLiveKeyboard(g, p, teams, confirmFill = false) {
  const nextBid = g.cur_team ? round2(g.cur_bid + nextIncrement(g.cur_bid)) : p.bp;
  const jumpBid = round2(nextBid + 2.0);
  const rows = [];

  if (g.status !== "paused") {
    rows.push([
      { text: `🏏 Bid ${fmtCr(nextBid)}`, callback_data: `pa:b:${g.auc_id}:${g.lot_id}:${g.bid_count}` },
      { text: `🔥 +2 Cr (${fmtCr(jumpBid)})`, callback_data: `pa:b2:${g.auc_id}:${g.lot_id}:${g.bid_count}` },
    ]);
  }

  rows.push([
    { text: "💼 My Purse", callback_data: `pa:mp:${g.auc_id}` },
    { text: g.status === "paused" ? "▶️ Resume (Host)" : "⏸️ Pause (Host)", callback_data: `pa:ps:${g.auc_id}` },
  ]);

  const anyEleven = Object.values(teams).some((t) => t.squad.length >= 11);
  if (anyEleven || g.lot_idx >= 30) {
    if (confirmFill) {
      rows.push([
        { text: "✅ Confirm Fill & Sim IPL", callback_data: `pa:fbc:${g.auc_id}` },
        { text: "❌ Cancel", callback_data: `pa:fbx:${g.auc_id}` },
      ]);
    } else {
      rows.push([{ text: "⚡ Fill Bench & Sim IPL (Host)", callback_data: `pa:fb:${g.auc_id}` }]);
    }
  }
  return { inline_keyboard: rows };
}

function triggerSelfChainTick(env, origin, chatId, aucId, lotId, bidCount, delayMs, ctx) {
  const run = async () => {
    const steps = bidCount === 0
      ? [
          { wait: 4000, label: "🔴 <b>NO BIDS YET · CLOSING IN 3s!</b>" },
          { wait: 3000, label: null },
        ]
      : [
          { wait: 2500, label: "🟡 <b>GOING ONCE... GOING TWICE... (2.5s)</b>" },
          { wait: 2500, label: null },
        ];

    for (const s of steps) {
      await sleep(s.wait);
      const g = await getGame(env, chatId);
      if (!g || g.status !== "live" || g.auc_id !== aucId || g.lot_id !== lotId || g.bid_count !== bidCount) return;
      if (s.label) {
        const p = unpackAucPlayer(g.cur_pid);
        const teams = parseJson(g.teams_json, {});
        if (p) {
          const cap = buildLiveCaption(g, p, teams).replace(/⏱️.*$/m, `⏱️ ${s.label}`);
          await tg(env, "editMessageCaption", {
            chat_id: chatId, message_id: g.msg_id, parse_mode: "HTML",
            caption: cap, reply_markup: buildLiveKeyboard(g, p, teams)
          });
        }
      } else {
        await resolveCurrentLot(env, origin, g, ctx);
      }
    }
  };
  if (ctx?.waitUntil) ctx.waitUntil(run());
}


export async function handlePAucTick(env, origin, url, ctx) {
  const chatId = url.searchParams.get("chat") || "";
  const aucId = url.searchParams.get("auc") || "";
  const lotId = url.searchParams.get("lot") || "";
  const bc = parseInt(url.searchParams.get("bc") || "0", 10);
  const delay = Math.min(15000, Math.max(1000, parseInt(url.searchParams.get("d") || String(HAMMER_MS), 10)));

  await sleep(delay);

  const g = await getGame(env, chatId);
  if (!g || g.status !== "live" || g.auc_id !== aucId || g.lot_id !== lotId || g.bid_count !== bc) {
    return new Response("STALE");
  }
  if (Date.now() < g.lot_expires - 400) {
    return new Response("EXTENDED");
  }
  await resolveCurrentLot(env, origin, g, ctx);
  return new Response("HAMMERED");
}

async function launchNextLot(env, origin, g, ctx) {
  const teams = parseJson(g.teams_json, {});
  const order = parseJson(g.order_json, []);
  let unsold = parseJson(g.unsold_json, []);

  // Check if all teams are full (MAX_SQUAD)
  const allFull = Object.values(teams).every((t) => t.squad.length >= MAX_SQUAD);
  if (allFull) return finishAndSimulate(env, origin, g);

  // Pull next player from main order, or recycle unsold pool
  let pid = order[g.lot_idx];
  if (pid === undefined) {
    if (unsold.length > 0 && Object.values(teams).some((t) => t.squad.length < MIN_SQUAD)) {
      const nextOrder = [...order, ...unsold];
      g.order_json = JSON.stringify(nextOrder);
      g.unsold_json = "[]";
      pid = nextOrder[g.lot_idx];
      await tg(env, "sendMessage", {
        chat_id: g.chat_id, parse_mode: "HTML",
        text: `🔄 <b>ACCELERATED UNSOLD ROUND</b>\n\nUnsold players are re-entering the auction!`
      });
    } else {
      return finishAndSimulate(env, origin, g);
    }
  }

  const p = unpackAucPlayer(pid);
  g.cur_pid = pid;
  g.cur_bid = p.bp;
  g.cur_bidder = "";
  g.cur_team = "";
  g.bid_count = 0;
  g.lot_id = randId().slice(0, 6);
  g.lot_expires = Date.now() + HAMMER_MS;
  await saveGame(env, g);

  const imgUrl = cardPngUrl(origin, `/img/pauc?mode=stage&pid=${pid}&lot=${g.lot_idx + 1}&t=${Date.now()}`);
  const caption = buildLiveCaption(g, p, teams);
  const kb = buildLiveKeyboard(g, p, teams);
  const res = await sendCardPhoto(env, g.chat_id, imgUrl, caption, kb, caption, null, true);
  if (res?.result?.message_id) {
    g.msg_id = res.result.message_id;
    await saveGame(env, g);
  }
    triggerSelfChainTick(env, origin, g.chat_id, g.auc_id, g.lot_id, 0, HAMMER_MS, ctx);
}

async function resolveCurrentLot(env, origin, g, ctx) {
  const teams = parseJson(g.teams_json, {});
  const p = unpackAucPlayer(g.cur_pid);
  if (!p) return;

  if (g.cur_team && teams[g.cur_team]) {
    const t = teams[g.cur_team];
    t.purse = round2(t.purse - g.cur_bid);
    t.squad.push({ pid: p.id, price: g.cur_bid });
    g.teams_json = JSON.stringify(teams);
    g.consec_unsold = 0;
    g.sold_live = (g.sold_live || 0) + 1;

    await tg(env, "editMessageCaption", {
      chat_id: g.chat_id,
      message_id: g.msg_id,
      parse_mode: "HTML",
      caption:
        `🔨 <b>SOLD! · ${esc(p.name.toUpperCase())}</b>\n\n` +
        `🏆 <b>WINNER:</b> ${fInfo(t.code).emoji} <b>${t.code}</b> (${ownerLabel(t)})\n` +
        `💰 <b>FINAL PRICE:</b> <b>${fmtCr(g.cur_bid)}</b>\n` +
        `💼 ${t.code} Remaining: <b>${fmtCr(t.purse)}</b> (${t.squad.length}/${MAX_SQUAD})`,
      reply_markup: { inline_keyboard: [] }
    });
  } else {
    const unsold = parseJson(g.unsold_json, []);
    unsold.push(p.id);
    g.unsold_json = JSON.stringify(unsold);
    g.consec_unsold = (g.consec_unsold || 0) + 1;

    await tg(env, "editMessageCaption", {
      chat_id: g.chat_id,
      message_id: g.msg_id,
      parse_mode: "HTML",
      caption: `❌ <b>UNSOLD · ${esc(p.name.toUpperCase())}</b>\n\nBase Price: ${fmtCr(p.bp)} · Moves to Unsold Pool.`,
      reply_markup: { inline_keyboard: [] }
    });

    // Auto-pause if room goes completely silent for 5 consecutive lots
    if (g.consec_unsold >= 5) {
      g.status = "paused";
      g.lot_idx += 1;
      await saveGame(env, g);
      return tg(env, "sendMessage", {
        chat_id: g.chat_id, parse_mode: "HTML",
        text: `⏸️ <b>AUTO-PAUSED (5 Consecutive Unsold)</b>\n\nHost can tap <b>Resume</b> or <b>Fill Bench & Sim IPL</b> when ready.`,
        reply_markup: {
          inline_keyboard: [[
            { text: "▶️ Resume Auction", callback_data: `pa:ps:${g.auc_id}` },
            { text: "⚡ Fill Bench & Sim", callback_data: `pa:fbc:${g.auc_id}` },
          ]]
        }
      });
    }
  }

  g.lot_idx += 1;
  await saveGame(env, g);
  await sleep(1400);
  await launchNextLot(env, origin, g, ctx);
}

export async function showPAucPurse(env, origin, chatId, replyToId) {
  const g = await getGame(env, chatId);
  if (!g || g.status === "lobby") {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "ℹ️ No live Mega Auction right now." });
  }
  const teams = parseJson(g.teams_json, {});
  const rows = [];
  const list = Object.values(teams);
  for (let i = 0; i < list.length; i += 2) {
    const r = [{ text: `${fInfo(list[i].code).emoji} ${list[i].code} Squad`, callback_data: `pa:sq:${g.auc_id}:${list[i].code}` }];
    if (list[i + 1]) r.push({ text: `${fInfo(list[i + 1].code).emoji} ${list[i + 1].code} Squad`, callback_data: `pa:sq:${g.auc_id}:${list[i + 1].code}` });
    rows.push(r);
  }
  const imgUrl = cardPngUrl(origin, `/img/pauc?mode=purse&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, imgUrl, `💼 <b>FRANCHISE PURSE & ROLE MATRIX</b>\n\nTap any franchise below to inspect their full squad.`, { inline_keyboard: rows }, "Purse Matrix", replyToId, true);
}

export async function showPAucSquad(env, origin, chatId, userId, text, replyToId) {
  const g = await getGame(env, chatId);
  if (!g || g.status === "lobby") {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "ℹ️ No live Mega Auction right now." });
  }
  const teams = parseJson(g.teams_json, {});
  const reqCode = (text.split(/\s+/)[1] || "").toUpperCase();
  const team = (reqCode && teams[reqCode]) || Object.values(teams).find((t) => String(t.uid) === String(userId)) || Object.values(teams)[0];
  if (!team) return;
  const imgUrl = cardPngUrl(origin, `/img/pauc?mode=squad&chat=${encodeURIComponent(chatId)}&team=${team.code}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, imgUrl, `${fInfo(team.code).emoji} <b>${fInfo(team.code).name.toUpperCase()}</b>\nOwner: ${ownerLabel(team)} · Purse: <b>${fmtCr(team.purse)}</b>`, null, "Squad Sheet", replyToId, true);
}

export async function handlePAucCallback(env, origin, cb, ctx) {
  const data = cb.data || "";
  const parts = data.split(":");
  const action = parts[1];
  const aucId = parts[2];
  const chatId = String(cb.message?.chat?.id || "");
  const userId = String(cb.from?.id || "");
  const name = cb.from?.first_name || "Manager";
  const username = cb.from?.username || "";
  const toast = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  const g = await getGame(env, chatId);
  if (!g || g.auc_id !== aucId) return toast("⚠️ This auction session has ended.", true);
    if (cb.message?.message_id) g.msg_id = cb.message.message_id;
  const teams = parseJson(g.teams_json, {});

  // 1. LOBBY JOIN
  if (action === "j" && g.status === "lobby") {
    const code = parts[3];
    if (teams[code]) return toast(`❌ ${code} is already taken!`, true);
    const old = Object.values(teams).find((t) => String(t.uid) === userId);
    if (old) delete teams[old.code];
    teams[code] = { code, uid: userId, name, username, purse: PURSE_START, squad: [], lastActive: Date.now() };
    g.teams_json = JSON.stringify(teams);
    await saveGame(env, g);
    await toast(`✅ Claimed ${code}!`);
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: g.msg_id, parse_mode: "HTML",
      caption: buildLobbyCaption(g, teams), reply_markup: buildLobbyKeyboard(aucId, teams)
    });
  }

  // 2. LOBBY LEAVE
  if (action === "lv" && g.status === "lobby") {
    const old = Object.values(teams).find((t) => String(t.uid) === userId);
    if (!old) return toast("You haven't joined yet.");
    delete teams[old.code];
    g.teams_json = JSON.stringify(teams);
    await saveGame(env, g);
    await toast(`🚪 Left ${old.code}.`);
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: g.msg_id, parse_mode: "HTML",
      caption: buildLobbyCaption(g, teams), reply_markup: buildLobbyKeyboard(aucId, teams)
    });
  }

  // 3. START AUCTION (HOST ONLY)
  if (action === "st" && g.status === "lobby") {
    if (userId !== String(g.host_id)) return toast("❌ Only the Host can start the auction.", true);
    if (Object.keys(teams).length < 2) return toast("⚠️ Need at least 2 franchises to start!", true);
    g.status = "live";
    g.order_json = JSON.stringify(buildShuffledAuctionOrder());
    g.lot_idx = 0;
    await saveGame(env, g);
    await toast("🚀 Mega Auction is LIVE!");
    await tg(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: g.msg_id, reply_markup: { inline_keyboard: [] } });
    return launchNextLot(env, origin, g, ctx);
  }

  // 4. MY PURSE PRIVATE POPUP
  if (action === "mp") {
    const myTeam = Object.values(teams).find((t) => String(t.uid) === userId);
    if (!myTeam) return toast("👀 You are spectating this auction.", true);
    const rc = countRoles(myTeam.squad);
    return toast(
      `${fInfo(myTeam.code).emoji} ${myTeam.code} | Purse: ${fmtCr(myTeam.purse)}\n` +
      `Max Bid: ${fmtCr(maxBidAllowed(myTeam))}\n` +
      `Squad: ${myTeam.squad.length}/${MAX_SQUAD} (Min ${MIN_SQUAD}) · OS: ${rc.OS}/${MAX_OS}\n` +
      `WK:${rc.WK} · BAT:${rc.BAT} · AR:${rc.AR} · BWL:${rc.BWL}`,
      true
    );
  }

  // 5. LIVE BIDDING (NORMAL & +2 CR)
  if ((action === "b" || action === "b2") && g.status === "live") {
    const lotId = parts[3];
    const expectedBc = parseInt(parts[4] || "-1", 10);
    if (lotId !== g.lot_id || expectedBc !== g.bid_count) {
      return toast("⚡ Someone beat you to that bid! Tap again.", false);
    }
    const myTeam = Object.values(teams).find((t) => String(t.uid) === userId);
    if (!myTeam) return toast("❌ You don't own a franchise. Use /paucjoin (before Lot #10).", true);
    if (g.cur_team === myTeam.code) return toast("👑 You are already the highest bidder!", false);

    const p = unpackAucPlayer(g.cur_pid);
    if (!p) return toast("⚠️ Lot closed.");
    if (myTeam.squad.length >= MAX_SQUAD) return toast(`❌ Squad full (${MAX_SQUAD}/${MAX_SQUAD})!`, true);
    const rc = countRoles(myTeam.squad);
    if (p.os && rc.OS >= MAX_OS) return toast(`❌ Overseas cap reached (${MAX_OS}/${MAX_OS})!`, true);

    const baseNext = g.cur_team ? round2(g.cur_bid + nextIncrement(g.cur_bid)) : p.bp;
    const bidAmt = action === "b2" ? round2(baseNext + 2.0) : baseNext;
    const maxAllowed = maxBidAllowed(myTeam);
    if (bidAmt > maxAllowed) {
      return toast(`❌ Insufficient purse! Max bid allowed: ${fmtCr(maxAllowed)} (must reserve ₹0.5Cr/slot for Min 15).`, true);
    }

    myTeam.lastActive = Date.now();
    g.cur_bid = bidAmt;
    g.cur_bidder = userId;
    g.cur_team = myTeam.code;
    g.bid_count += 1;
    g.lot_expires = Date.now() + HAMMER_MS;
    g.teams_json = JSON.stringify(teams);
    await saveGame(env, g);

    await toast(`🏏 Bid ${fmtCr(bidAmt)} placed for ${myTeam.code}!`);
    await tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: g.msg_id, parse_mode: "HTML",
      caption: buildLiveCaption(g, p, teams), reply_markup: buildLiveKeyboard(g, p, teams)
    });
        return triggerSelfChainTick(env, origin, chatId, g.auc_id, g.lot_id, g.bid_count, HAMMER_MS, ctx);
  }

  // 6. PAUSE / RESUME (HOST)
  if (action === "ps") {
    if (userId !== String(g.host_id)) return toast("❌ Host only.", true);
    const p = unpackAucPlayer(g.cur_pid);
    if (g.status === "live") {
      g.status = "paused";
      await saveGame(env, g);
      await toast("⏸️ Auction paused.");
      if (p) {
        await tg(env, "editMessageCaption", {
          chat_id: chatId, message_id: g.msg_id, parse_mode: "HTML",
          caption: buildLiveCaption(g, p, teams), reply_markup: buildLiveKeyboard(g, p, teams)
        });
      }
    } else if (g.status === "paused") {
      g.status = "live";
      g.consec_unsold = 0;
      g.lot_expires = Date.now() + HAMMER_MS;
      await saveGame(env, g);
      await toast("▶️ Auction resumed!");
      return launchNextLot(env, origin, g, ctx);
    }
    return;
  }

  // 7. FILL BENCH & SIM (2-TAP CONFIRM)
  if (action === "fb" || action === "fbx" || action === "fbc") {
    if (userId !== String(g.host_id)) return toast("❌ Host only.", true);
    const p = unpackAucPlayer(g.cur_pid);
    if (action === "fb" && p) {
      await toast("⚠️ Tap Confirm to auto-fill benches & sim IPL.");
      return tg(env, "editMessageReplyMarkup", {
        chat_id: chatId, message_id: g.msg_id, reply_markup: buildLiveKeyboard(g, p, teams, true)
      });
    }
    if (action === "fbx" && p) {
      await toast("Cancelled.");
      return tg(env, "editMessageReplyMarkup", {
        chat_id: chatId, message_id: g.msg_id, reply_markup: buildLiveKeyboard(g, p, teams, false)
      });
    }
    if (action === "fbc") {
      await toast("⚡ Filling benches & launching IPL Season!");
      return finishAndSimulate(env, origin, g);
    }
  }

  // 8. GHOST TAKEOVER WITH 3-MIN ACTIVITY LOCK & 15s VETO
  if (action === "sub") {
    if (userId !== String(g.host_id)) return toast("❌ Host only.", true);
    const code = parts[3];
    const newUid = parts[4];
    const t = teams[code];
    if (!t) return toast("❌ Team not found.", true);
    const idleSec = Math.floor((Date.now() - (t.lastActive || 0)) / 1000);
    if (idleSec < 180) {
      return toast(`❌ Blocked! ${code} owner was active ${idleSec}s ago (3-min lock).`, true);
    }
    const vetoId = randId().slice(0, 6);
    g.veto_json = JSON.stringify({ vetoId, code, oldUid: t.uid, newUid, cancelled: false });
    await saveGame(env, g);
    await toast("⏳ 15s veto ping sent!");
    await tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `⚠️ <b>TAKEOVER PING · ${fInfo(code).emoji} ${code}</b>\n\n${ownerLabel(t)}, tap below within <b>15s</b> to keep your franchise!`,
      reply_markup: { inline_keyboard: [[{ text: "✋ I'm Here! Cancel Takeover", callback_data: `pa:vt:${g.auc_id}:${vetoId}` }]] }
    });
    const finishSwap = async () => {
      await sleep(15000);
      const fresh = await getGame(env, chatId);
      if (!fresh || fresh.auc_id !== aucId) return;
      const v = parseJson(fresh.veto_json, {});
      if (v.vetoId !== vetoId || v.cancelled) return;
      const ft = parseJson(fresh.teams_json, {});
      if (!ft[code]) return;
      ft[code].uid = String(newUid);
      ft[code].name = "New Manager";
      ft[code].username = "";
      ft[code].lastActive = Date.now();
      fresh.teams_json = JSON.stringify(ft);
      fresh.veto_json = "{}";
      await saveGame(env, fresh);
      await tg(env, "sendMessage", {
        chat_id: chatId, parse_mode: "HTML",
        text: `✅ <b>TAKEOVER COMPLETE!</b> ${fInfo(code).emoji} <b>${code}</b> has been transferred. New manager can bid immediately!`
      });
    };
    if (ctx?.waitUntil) ctx.waitUntil(finishSwap());
    return;
  }

  if (action === "vt") {
    const vetoId = parts[3];
    const v = parseJson(g.veto_json, {});
    if (v.vetoId !== vetoId || String(v.oldUid) !== userId) return toast("❌ Only the current owner can veto.", true);
    v.cancelled = true;
    if (teams[v.code]) teams[v.code].lastActive = Date.now();
    g.veto_json = JSON.stringify(v);
    g.teams_json = JSON.stringify(teams);
    await saveGame(env, g);
    await toast("✋ Takeover cancelled! You kept your team.", true);
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: cb.message.message_id, parse_mode: "HTML",
      text: `✅ <b>Takeover cancelled</b> — ${fInfo(v.code).emoji} <b>${v.code}</b> owner is active!`
    });
  }

  // 9. SQUAD VIEWER BUTTON FROM /ppurse
  if (action === "sq") {
    const code = parts[3];
    if (!teams[code]) return toast("Team not found.");
    await toast(`Loading ${code} squad...`);
    const imgUrl = cardPngUrl(origin, `/img/pauc?mode=squad&chat=${encodeURIComponent(chatId)}&team=${code}&t=${Date.now()}`);
    return sendCardPhoto(env, chatId, imgUrl, `${fInfo(code).emoji} <b>${fInfo(code).name.toUpperCase()}</b>\nOwner: ${ownerLabel(teams[code])} · Purse: <b>${fmtCr(teams[code].purse)}</b>`, null, "Squad Sheet", null, true);
  }
}
// ================= PART 3: BENCH FILL, IPL SEASON SIM & PITCH COINS =================

function smartFillBenches(teams) {
  const taken = new Set();
  for (const t of Object.values(teams)) {
    for (const s of t.squad) taken.add(s.pid);
  }
  const avail = [];
  for (let i = 0; i < PAUC_POOL.length; i++) {
    if (!taken.has(i)) avail.push(unpackAucPlayer(i));
  }
  // Sort cheapest first so teams stay within purse
  avail.sort((a, b) => a.bp - b.bp);

  for (const t of Object.values(teams)) {
    while (t.squad.length < MIN_SQUAD && avail.length > 0) {
      const rc = countRoles(t.squad);
      const slotsLeft = MIN_SQUAD - t.squad.length - 1;
      const maxSpend = round2(Math.max(0.5, t.purse - slotsLeft * 0.5));

      let needRole = null;
      if (rc.WK < 1) needRole = "WK";
      else if (rc.BWL < 4) needRole = "BWL";
      else if (rc.BAT < 4) needRole = "BAT";

      let idx = avail.findIndex((p) =>
        (!needRole || p.role === needRole) &&
        (!p.os || rc.OS < MAX_OS) &&
        Math.min(p.bp, 0.5) <= maxSpend
      );
      if (idx === -1) {
        idx = avail.findIndex((p) => (!p.os || rc.OS < MAX_OS));
      }
      if (idx === -1) break;

      const pick = avail.splice(idx, 1)[0];
      const price = round2(Math.min(pick.bp, maxSpend, t.purse));
      t.purse = round2(Math.max(0, t.purse - price));
      t.squad.push({ pid: pick.id, price });
    }
  }
}

function batPower(p) {
  const sr = p.sr || 115;
  const av = p.av || 18;
  return (av * 0.9) + (sr * 0.35) + (p.role === "BAT" || p.role === "WK" ? 8 : 0);
}

function bowlPower(p) {
  if (!p.w && p.role !== "BWL" && p.role !== "AR") return 10;
  const ec = p.ec || 9.2;
  const wpm = p.m ? (p.w / p.m) : 0.6;
  return Math.max(15, (11.5 - ec) * 14 + wpm * 24);
}

function pickBestXI(team) {
  const roster = team.squad.map((s) => ({ ...unpackAucPlayer(s.pid), buyPrice: s.price })).filter(Boolean);
  const scored = roster.map((p) => ({
    ...p,
    val: p.role === "BWL" ? bowlPower(p) : p.role === "AR" ? (batPower(p) * 0.6 + bowlPower(p) * 0.65) : batPower(p)
  })).sort((a, b) => b.val - a.val);

  const xi = [];
  let osCount = 0;
  const add = (p) => {
    if (!p || xi.some((x) => x.id === p.id)) return false;
    if (p.os && osCount >= 4) return false;
    xi.push(p);
    if (p.os) osCount++;
    return true;
  };

  // Ensure 1 WK, 4 bowlers/ARs, then best remaining up to 11
  add(scored.find((p) => p.role === "WK"));
  for (const p of scored.filter((x) => x.role === "BWL" || x.role === "AR")) {
    if (xi.filter((x) => x.role === "BWL" || x.role === "AR").length >= 5) break;
    add(p);
  }
  for (const p of scored) {
    if (xi.length >= 11) break;
    add(p);
  }
  return xi;
}

function simInnings(batXI, bowlXI, target = null) {
  const batRating = batXI.slice(0, 7).reduce((s, p) => s + batPower(p), 0) / 7;
  const bowlRating = bowlXI.filter((p) => p.role === "BWL" || p.role === "AR").slice(0, 5);
  const bAvg = bowlRating.length ? bowlRating.reduce((s, p) => s + bowlPower(p), 0) / bowlRating.length : 55;

  const baseRuns = 158 + (batRating - bAvg) * 0.72 + (Math.random() * 44 - 22);
  let runs = Math.max(112, Math.min(248, Math.round(baseRuns)));
  let wkts = Math.max(1, Math.min(10, Math.round(5.5 + (bAvg - batRating) * 0.08 + (Math.random() * 4 - 2))));
  let overs = 20.0;

  if (target !== null) {
    if (runs > target) {
      runs = target + Math.floor(Math.random() * 4) + 1;
      wkts = Math.min(8, Math.max(1, wkts - 1));
      overs = round2(17.2 + Math.random() * 2.6);
    } else if (runs === target) {
      runs = Math.random() > 0.5 ? target + 1 : target - 1;
    }
  }
  if (wkts === 10) overs = round2(16.4 + Math.random() * 3.1);

  // Distribute individual runs & wickets proportionally to real stats
  const batStats = [];
  let remRuns = runs;
  const batters = batXI.slice(0, Math.min(batXI.length, wkts + 2));
  const totalBatW = batters.reduce((s, p) => s + batPower(p), 0) || 1;
  for (let i = 0; i < batters.length; i++) {
    const p = batters[i];
    const share = i === batters.length - 1 ? remRuns : Math.max(0, Math.round((runs * (batPower(p) / totalBatW)) * (0.65 + Math.random() * 0.7)));
    const r = Math.min(remRuns, share);
    remRuns = Math.max(0, remRuns - r);
    batStats.push({ pid: p.id, name: p.name, runs: r });
  }

  const bowlStats = [];
  let remWkts = wkts;
  const bowlers = bowlRating.length ? bowlRating : bowlXI.slice(-5);
  const totalBwlW = bowlers.reduce((s, p) => s + bowlPower(p), 0) || 1;
  for (let i = 0; i < bowlers.length; i++) {
    const p = bowlers[i];
    const w = i === bowlers.length - 1 ? remWkts : Math.min(remWkts, Math.round(wkts * (bowlPower(p) / totalBwlW) * (0.5 + Math.random())));
    remWkts = Math.max(0, remWkts - w);
    bowlStats.push({ pid: p.id, name: p.name, wkts: w });
  }

  return { runs, wkts, overs, batStats, bowlStats };
}

function simMatch(teamA, teamB, xiMap, pStats) {
  const inn1 = simInnings(xiMap[teamA.code], xiMap[teamB.code], null);
  const inn2 = simInnings(xiMap[teamB.code], xiMap[teamA.code], inn1.runs);

  const record = (stats, teamCode, isBat) => {
    for (const s of stats) {
      if (!pStats[s.pid]) {
        const p = unpackAucPlayer(s.pid);
        pStats[s.pid] = { pid: s.pid, name: p.name, team: teamCode, runs: 0, wkts: 0, price: 0 };
      }
      if (isBat) pStats[s.pid].runs += s.runs;
      else pStats[s.pid].wkts += s.wkts;
    }
  };
  record(inn1.batStats, teamA.code, true);
  record(inn1.bowlStats, teamB.code, false);
  record(inn2.batStats, teamB.code, true);
  record(inn2.bowlStats, teamA.code, false);

  const winner = inn2.runs > inn1.runs ? teamB.code : teamA.code;
  const margin = winner === teamB.code
    ? `${10 - inn2.wkts} wkts`
    : `${inn1.runs - inn2.runs} runs`;

  return {
    a: teamA.code, b: teamB.code,
    sA: `${inn1.runs}/${inn1.wkts}`, sB: `${inn2.runs}/${inn2.wkts}`,
    rA: inn1.runs, oA: inn1.wkts === 10 ? 20 : inn1.overs,
    rB: inn2.runs, oB: inn2.wkts === 10 ? 20 : inn2.overs,
    winner, margin
  };
}

async function finishAndSimulate(env, origin, g) {
  const teams = parseJson(g.teams_json, {});
  smartFillBenches(teams);

  const teamList = Object.values(teams);
  const xiMap = {};
  const table = {};
  const pStats = {};

  for (const t of teamList) {
    xiMap[t.code] = pickBestXI(t);
    table[t.code] = { code: t.code, uid: t.uid, name: t.name, p: 0, w: 0, l: 0, pts: 0, rf: 0, of: 0, ra: 0, oa: 0, nrr: 0 };
    for (const s of t.squad) {
      const p = unpackAucPlayer(s.pid);
      if (p) pStats[s.pid] = { pid: s.pid, name: p.name, team: t.code, runs: 0, wkts: 0, price: s.price };
    }
  }

  // League Stage: Double RR if <= 6 teams, Single RR if 7-10 teams
  const rounds = teamList.length <= 6 ? 2 : 1;
  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < teamList.length; i++) {
      for (let j = i + 1; j < teamList.length; j++) {
        const m = simMatch(teamList[i], teamList[j], xiMap, pStats);
        const ta = table[m.a], tb = table[m.b];
        ta.p++; tb.p++;
        ta.rf += m.rA; ta.of += m.oA; ta.ra += m.rB; ta.oa += m.oB;
        tb.rf += m.rB; tb.of += m.oB; tb.ra += m.rA; tb.oa += m.oA;
        if (m.winner === m.a) { ta.w++; ta.pts += 2; tb.l++; }
        else { tb.w++; tb.pts += 2; ta.l++; }
      }
    }
  }

  const standings = Object.values(table).map((t) => {
    t.nrr = round2((t.of ? t.rf / t.of : 0) - (t.oa ? t.ra / t.oa : 0));
    return t;
  }).sort((a, b) => b.pts - a.pts || b.nrr - a.nrr);

  // Playoffs
  let playoffs = [];
  let champion = standings[0].code;
  let runnerUp = standings[1]?.code || standings[0].code;
  let finalMatch = null;

  if (standings.length >= 4) {
    const q1 = simMatch(teams[standings[0].code], teams[standings[1].code], xiMap, pStats);
    const elim = simMatch(teams[standings[2].code], teams[standings[3].code], xiMap, pStats);
    const q1Loser = q1.winner === q1.a ? q1.b : q1.a;
    const q2 = simMatch(teams[q1Loser], teams[elim.winner], xiMap, pStats);
    finalMatch = simMatch(teams[q1.winner], teams[q2.winner], xiMap, pStats);
    champion = finalMatch.winner;
    runnerUp = finalMatch.winner === finalMatch.a ? finalMatch.b : finalMatch.a;
    playoffs = [
      { label: "Q1", ...q1 },
      { label: "ELIM", ...elim },
      { label: "Q2", ...q2 },
      { label: "FINAL", ...finalMatch },
    ];
  } else if (standings.length >= 2) {
    finalMatch = simMatch(teams[standings[0].code], teams[standings[1].code], xiMap, pStats);
    champion = finalMatch.winner;
    runnerUp = finalMatch.winner === finalMatch.a ? finalMatch.b : finalMatch.a;
    playoffs = [{ label: "FINAL", ...finalMatch }];
  }

  // Awards
  const allP = Object.values(pStats);
  const orange = [...allP].sort((a, b) => b.runs - a.runs)[0] || { pid: 0, name: "—", team: "—", runs: 0 };
  const purple = [...allP].sort((a, b) => b.wkts - a.wkts)[0] || { pid: 0, name: "—", team: "—", wkts: 0 };
  const mvp = [...allP].sort((a, b) => (b.runs + b.wkts * 25) - (a.runs + a.wkts * 25))[0] || orange;
  const steal = [...allP].filter((p) => p.price > 0).sort((a, b) => ((b.runs + b.wkts * 25) / b.price) - ((a.runs + a.wkts * 25) / a.price))[0] || mvp;

  const simData = { standings, playoffs, finalMatch, champion, runnerUp, orange, purple, mvp, steal };
  g.teams_json = JSON.stringify(teams);
  g.sim_json = JSON.stringify(simData);
  g.status = "finished";
  await saveGame(env, g);

  // Career Stats & Anti-Farm Pitch Coins Payout
  const eligibleCoins = teamList.length >= 4 && (g.sold_live || 0) >= 25;
  const today = new Date().toISOString().slice(0, 10);
  const top4Codes = standings.slice(0, 4).map((s) => s.code);
  const coinLines = [];

  for (const s of standings) {
    const t = teams[s.code];
    const isChamp = s.code === champion;
    const isRunner = s.code === runnerUp;
    const isPlayoff = top4Codes.includes(s.code);
    const topBuy = [...t.squad].sort((a, b) => b.price - a.price)[0];
    const topBuyName = topBuy ? (unpackAucPlayer(topBuy.pid)?.name || "") : "";
    const topBuyPrice = topBuy ? topBuy.price : 0;

    const prev = await env.DB.prepare("SELECT * FROM p_auc_stats WHERE user_id = ?").bind(String(t.uid)).first();
    const paidToday = prev?.paid_day === today ? (prev.paid_today || 0) : 0;
    const reward = !eligibleCoins || paidToday >= 3 ? 0
      : isChamp ? 1500 : isRunner ? 750 : isPlayoff ? 350 : 150;

    await env.DB.prepare(
      `INSERT INTO p_auc_stats (user_id, name, titles, finals, playoffs, played, wins, losses, orange_caps, purple_caps, top_buy_price, top_buy_name, paid_day, paid_today)
       VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET
         name = excluded.name,
         titles = titles + excluded.titles,
         finals = finals + excluded.finals,
         playoffs = playoffs + excluded.playoffs,
         played = played + 1,
         wins = wins + excluded.wins,
         losses = losses + excluded.losses,
         orange_caps = orange_caps + excluded.orange_caps,
         purple_caps = purple_caps + excluded.purple_caps,
         top_buy_price = CASE WHEN excluded.top_buy_price > top_buy_price THEN excluded.top_buy_price ELSE top_buy_price END,
         top_buy_name = CASE WHEN excluded.top_buy_price > top_buy_price THEN excluded.top_buy_name ELSE top_buy_name END,
         paid_day = excluded.paid_day,
         paid_today = CASE WHEN paid_day = excluded.paid_day THEN paid_today + excluded.paid_today ELSE excluded.paid_today END`
    ).bind(
      String(t.uid), t.name, isChamp ? 1 : 0, (isChamp || isRunner) ? 1 : 0, isPlayoff ? 1 : 0,
      s.w, s.l, orange.team === s.code ? 1 : 0, purple.team === s.code ? 1 : 0,
      topBuyPrice, topBuyName, today, reward > 0 ? 1 : 0
    ).run();

    if (reward > 0) {
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(reward, String(t.uid)).run().catch(() => {});
      coinLines.push(`${fInfo(s.code).emoji} <b>${s.code}</b> (${ownerLabel(t)}): <b>+${reward} 🪙</b>`);
    }
  }

  // Send 1:1 League Points Table
  const leagueImg = cardPngUrl(origin, `/img/pauc?mode=league&chat=${encodeURIComponent(g.chat_id)}&t=${Date.now()}`);
  const leagueCap =
    `🏟️ <b>IPL LEAGUE STAGE COMPLETE</b>\n\n` +
    `Top 4 Qualifiers:\n` +
    standings.slice(0, 4).map((s, i) => `${i + 1}. ${fInfo(s.code).emoji} <b>${s.code}</b> — ${s.pts} Pts (NRR ${s.nrr >= 0 ? "+" : ""}${s.nrr})`).join("\n");
  await sendCardPhoto(env, g.chat_id, leagueImg, leagueCap, null, leagueCap, null, true);

  await sleep(1500);

  // Send 1:1 Grand Final & Awards Poster
  const finalImg = cardPngUrl(origin, `/img/pauc?mode=final&chat=${encodeURIComponent(g.chat_id)}&t=${Date.now()}`);
  const champTeam = teams[champion];
  const finalCap =
    `🏆 <b>IPL MEGA AUCTION CHAMPIONS: ${fInfo(champion).emoji} ${fInfo(champion).name.toUpperCase()}</b>\n` +
    `👑 Winning Owner: ${ownerLabel(champTeam)}\n\n` +
    `🔥 <b>GRAND FINAL</b>\n` +
    `${finalMatch ? `${finalMatch.a} ${finalMatch.sA} vs ${finalMatch.b} ${finalMatch.sB} — <b>${finalMatch.winner} won by ${finalMatch.margin}</b>` : "League Champions"}\n\n` +
    `🧡 <b>Orange Cap:</b> ${esc(orange.name)} (${orange.team}) — ${orange.runs} runs\n` +
    `💜 <b>Purple Cap:</b> ${esc(purple.name)} (${purple.team}) — ${purple.wkts} wkts\n` +
    `⭐ <b>MVP:</b> ${esc(mvp.name)} (${mvp.team})\n` +
    `💎 <b>Best Steal:</b> ${esc(steal.name)} (${steal.team} · ${fmtCr(steal.price)})\n` +
    (coinLines.length ? `\n🪙 <b>PITCH COINS CREDITED</b>\n${coinLines.join("\n")}` : `\n<i>(Pitch Coins require 4+ managers & 25+ live buys; max 3/day)</i>`);
  await sendCardPhoto(env, g.chat_id, finalImg, finalCap, null, finalCap, null, true);
}
// ================= PART 4: AAA BROADCAST SVG RENDER ENGINE =================

function svgEsc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function initials(name) {
  const parts = String(name || "PP").trim().split(/\s+/);
  return ((parts[0]?.[0] || "") + (parts[1]?.[0] || parts[0]?.[1] || "")).toUpperCase();
}

function roleAccent(role) {
  if (role === "BWL") return { hex: "#38BDF8", label: "BOWLER" };
  if (role === "AR")  return { hex: "#34D399", label: "ALL-ROUNDER" };
  if (role === "WK")  return { hex: "#C084FC", label: "WICKETKEEPER" };
  return { hex: "#FDE047", label: "BATTER" };
}

function bgLayer(w, h, file) {
  const href = `${GITHUB_ASSET_BASE}${file}`;
  return `
    <defs>
      <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="#070B19"/>
        <stop offset="50%" stop-color="#0F172A"/>
        <stop offset="100%" stop-color="#050814"/>
      </linearGradient>
      <linearGradient id="darkScrim" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="#020617" stop-opacity="0.72"/>
        <stop offset="50%" stop-color="#020617" stop-opacity="0.58"/>
        <stop offset="100%" stop-color="#020617" stop-opacity="0.88"/>
      </linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="url(#bgGrad)"/>
    <image href="${href}" x="0" y="0" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" opacity="0.55"/>
    <rect width="${w}" height="${h}" fill="url(#darkScrim)"/>
  `;
}

async function safePhoto(name) {
  try {
    const uri = await fetchPlayerPhoto(name);
    return uri || "";
  } catch {
    return "";
  }
}

function circlePortrait(cx, cy, r, photoUri, name, accent, clipId) {
  if (photoUri) {
    return `
      <defs><clipPath id="${clipId}"><circle cx="${cx}" cy="${cy}" r="${r}"/></clipPath></defs>
      <circle cx="${cx}" cy="${cy}" r="${r + 4}" fill="none" stroke="${accent}" stroke-width="4"/>
      <circle cx="${cx}" cy="${cy}" r="${r}" fill="#0F172A"/>
      <image href="${photoUri}" x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}" preserveAspectRatio="xMidYMin slice" clip-path="url(#${clipId})"/>
    `;
  }
  return `
    <circle cx="${cx}" cy="${cy}" r="${r + 4}" fill="none" stroke="${accent}" stroke-width="4"/>
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="#1E293B"/>
    <text x="${cx}" y="${cy + 14}" text-anchor="middle" fill="${accent}" font-family="Arial,sans-serif" font-size="${Math.round(r * 0.72)}" font-weight="900">${svgEsc(initials(name))}</text>
  `;
}

export async function renderPAucSvg(env, params) {
  const mode = params.get("mode") || "lobby";
  const chatId = params.get("chat") || "";

  // 1. LIVE AUCTION STAGE (4:3 · 1200x900 · ZERO OVR)
  if (mode === "stage") {
    const pid = parseInt(params.get("pid") || "0", 10);
    const lot = params.get("lot") || "1";
    const p = unpackAucPlayer(pid) || unpackAucPlayer(0);
    const acc = roleAccent(p.role);
    const photo = await safePhoto(p.name);
    const setLabel = SET_NAMES[p.set] || `SET ${p.set}`;

    let stats = [];
    if (p.role === "BWL") {
      stats = [
        { k: "MATCHES", v: p.m },
        { k: "WICKETS", v: p.w },
        { k: "ECONOMY", v: p.ec ? p.ec.toFixed(2) : "—" },
        { k: "BWL AVG", v: p.w ? ((p.m * 24) / Math.max(1, p.w)).toFixed(1) : "—" },
      ];
    } else if (p.role === "AR") {
      stats = [
        { k: "RUNS", v: p.r },
        { k: "STRIKE RATE", v: p.sr ? p.sr.toFixed(1) : "—" },
        { k: "WICKETS", v: p.w },
        { k: "ECONOMY", v: p.ec ? p.ec.toFixed(2) : "—" },
      ];
    } else {
      stats = [
        { k: "MATCHES", v: p.m },
        { k: "RUNS", v: p.r },
        { k: "AVERAGE", v: p.av ? p.av.toFixed(1) : "—" },
        { k: "STRIKE RATE", v: p.sr ? p.sr.toFixed(1) : "—" },
      ];
    }

    const statBoxes = stats.map((st, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const bx = 490 + col * 320;
      const by = 435 + row * 145;
      return `
        <rect x="${bx}" y="${by}" width="295" height="122" rx="18" fill="#0F172A" fill-opacity="0.88" stroke="${acc.hex}" stroke-opacity="0.45" stroke-width="2"/>
        <text x="${bx + 24}" y="${by + 40}" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="700" letter-spacing="1.5">${st.k}</text>
        <text x="${bx + 24}" y="${by + 96}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="44" font-weight="900">${svgEsc(st.v)}</text>
      `;
    }).join("");

    const portrait = photo
      ? `<defs><clipPath id="pClip"><rect x="65" y="160" width="370" height="545" rx="26"/></clipPath></defs>
         <rect x="65" y="160" width="370" height="545" rx="26" fill="#0F172A" stroke="${acc.hex}" stroke-width="4"/>
         <image href="${photo}" x="65" y="160" width="370" height="545" preserveAspectRatio="xMidYMin slice" clip-path="url(#pClip)"/>`
      : `<rect x="65" y="160" width="370" height="545" rx="26" fill="#1E293B" stroke="${acc.hex}" stroke-width="4"/>
         <text x="250" y="465" text-anchor="middle" fill="${acc.hex}" font-family="Arial,sans-serif" font-size="120" font-weight="900">${svgEsc(initials(p.name))}</text>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
      ${bgLayer(1200, 900, "auc_stage.jpg")}
      <rect x="28" y="28" width="1144" height="844" rx="30" fill="none" stroke="${acc.hex}" stroke-opacity="0.55" stroke-width="3"/>
      <!-- Header -->
      <rect x="65" y="64" width="460" height="54" rx="14" fill="${acc.hex}" fill-opacity="0.18" stroke="${acc.hex}" stroke-width="2"/>
      <text x="90" y="99" fill="${acc.hex}" font-family="Arial,sans-serif" font-size="23" font-weight="900" letter-spacing="1.5">${svgEsc(setLabel)}</text>
      <text x="1135" y="100" text-anchor="end" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="26" font-weight="900">● LIVE   LOT #${String(lot).padStart(2, "0")}</text>

      <!-- Portrait -->
      ${portrait}
      <rect x="85" y="180" width="165" height="42" rx="12" fill="#020617" fill-opacity="0.88" stroke="${p.os ? "#38BDF8" : "#FACC15"}" stroke-width="2"/>
      <text x="167" y="208" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="20" font-weight="900">${p.os ? "OVERSEAS" : "INDIAN"}</text>
      <rect x="85" y="645" width="330" height="44" rx="12" fill="${acc.hex}"/>
      <text x="250" y="675" text-anchor="middle" fill="#020617" font-family="Arial,sans-serif" font-size="22" font-weight="900" letter-spacing="1.5">${acc.label}</text>

      <!-- Identity & Base Price -->
      <text x="490" y="220" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="54" font-weight="900">${svgEsc(p.name.toUpperCase())}</text>
      <text x="490" y="268" fill="${acc.hex}" font-family="Arial,sans-serif" font-size="24" font-weight="700" letter-spacing="1">${svgEsc(p.tag)}</text>

      <rect x="490" y="305" width="615" height="92" rx="20" fill="${acc.hex}" fill-opacity="0.16" stroke="${acc.hex}" stroke-width="3"/>
      <text x="520" y="362" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="26" font-weight="800">BASE PRICE</text>
      <text x="1075" y="366" text-anchor="end" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="44" font-weight="900">${svgEsc(fmtCr(p.bp))}</text>

      <!-- 2x2 Career Stats -->
      ${statBoxes}

      <!-- Footer -->
      <text x="600" y="832" text-anchor="middle" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="700" letter-spacing="2">PRIME PITCH MEGA AUCTION · ₹120 CR PURSE · 15–18 SQUAD</text>
    </svg>`;
  }

  const g = await getGame(env, chatId);
  const teams = parseJson(g?.teams_json, {});

  // 2. LOBBY (4:3 · 1200x900)
  if (mode === "lobby") {
    const cards = FRANCHISES.map((f, i) => {
      const col = i % 2;
      const row = Math.floor(i / 2);
      const x = 70 + col * 545;
      const y = 215 + row * 122;
      const claimed = teams[f.code];
      const ownerTxt = claimed ? (claimed.username ? `@${claimed.username}` : claimed.name) : "OPEN SLOT";
      return `
        <rect x="${x}" y="${y}" width="515" height="100" rx="18" fill="#0F172A" fill-opacity="${claimed ? "0.92" : "0.55"}" stroke="${claimed ? f.color : "#334155"}" stroke-width="${claimed ? "3" : "2"}"/>
        <rect x="${x + 16}" y="${y + 20}" width="110" height="60" rx="12" fill="${f.color}"/>
        <text x="${x + 71}" y="${y + 60}" text-anchor="middle" fill="#020617" font-family="Arial,sans-serif" font-size="28" font-weight="900">${f.code}</text>
        <text x="${x + 148}" y="${y + 48}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="800">${svgEsc(f.name)}</text>
        <text x="${x + 148}" y="${y + 78}" fill="${claimed ? f.color : "#64748B"}" font-family="Arial,sans-serif" font-size="20" font-weight="700">${svgEsc(ownerTxt)}</text>
      `;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
      ${bgLayer(1200, 900, "auc_lobby.jpg")}
      <text x="600" y="96" text-anchor="middle" fill="#FDE047" font-family="Arial,sans-serif" font-size="48" font-weight="900" letter-spacing="2">PRIME PITCH MEGA AUCTION</text>
      <text x="600" y="144" text-anchor="middle" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="24" font-weight="700">10 IPL FRANCHISES · ₹120 CR PURSE · 210 PLAYERS</text>
      ${cards}
      <text x="600" y="862" text-anchor="middle" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="700">TAP A FRANCHISE BUTTON BELOW TO CLAIM YOUR TEAM</text>
    </svg>`;
  }

  // 3. PURSE MATRIX (1:1 · 1080x1080)
  if (mode === "purse") {
    const list = Object.values(teams);
    const rows = list.map((t, i) => {
      const y = 215 + i * 78;
      const f = fInfo(t.code);
      const rc = countRoles(t.squad);
      return `
        <rect x="55" y="${y}" width="970" height="66" rx="14" fill="#0F172A" fill-opacity="0.9" stroke="${f.color}" stroke-opacity="0.55" stroke-width="2"/>
        <text x="85" y="${y + 42}" fill="${f.color}" font-family="Arial,sans-serif" font-size="26" font-weight="900">${f.code}</text>
        <text x="200" y="${y + 42}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="800">${svgEsc(fmtCr(t.purse))}</text>
        <text x="385" y="${y + 42}" fill="#38BDF8" font-family="Arial,sans-serif" font-size="22" font-weight="800">${svgEsc(fmtCr(maxBidAllowed(t)))}</text>
        <text x="575" y="${y + 42}" fill="#E2E8F0" font-family="Arial,sans-serif" font-size="22" font-weight="800">${t.squad.length}/${MAX_SQUAD}</text>
        <text x="690" y="${y + 42}" fill="#FACC15" font-family="Arial,sans-serif" font-size="22" font-weight="800">${rc.OS}/${MAX_OS}</text>
        <text x="800" y="${y + 42}" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="20" font-weight="700">${rc.WK}/${rc.BAT}/${rc.AR}/${rc.BWL}</text>
      `;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
      ${bgLayer(1080, 1080, "auc_league.jpg")}
      <text x="540" y="92" text-anchor="middle" fill="#FDE047" font-family="Arial,sans-serif" font-size="42" font-weight="900">FRANCHISE PURSE &amp; ROLE MATRIX</text>
      <text x="85" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">TEAM</text>
      <text x="200" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">PURSE</text>
      <text x="385" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">MAX BID</text>
      <text x="575" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">SQUAD</text>
      <text x="690" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">OS</text>
      <text x="800" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">WK/BAT/AR/BWL</text>
      ${rows}
    </svg>`;
  }

  // 4. SQUAD SHEET WITH TOP 3 SIGNING PHOTOS (1:1 · 1080x1080)
  if (mode === "squad") {
    const code = params.get("team") || Object.keys(teams)[0] || "CSK";
    const t = teams[code] || { code, name: "Manager", purse: PURSE_START, squad: [] };
    const f = fInfo(t.code);
    const rc = countRoles(t.squad);
    const full = t.squad.map((s) => ({ ...unpackAucPlayer(s.pid), price: s.price })).filter(Boolean);
    const top3 = [...full].sort((a, b) => b.price - a.price).slice(0, 3);
    const photos = await Promise.all(top3.map((p) => safePhoto(p.name)));

    const topStrip = top3.map((p, i) => {
      const cx = 240 + i * 300;
      return `
        ${circlePortrait(cx, 250, 58, photos[i], p.name, f.color, `sq${i}`)}
        <text x="${cx}" y="335" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="20" font-weight="800">${svgEsc(p.name.slice(0, 18))}</text>
        <text x="${cx}" y="362" text-anchor="middle" fill="${f.color}" font-family="Arial,sans-serif" font-size="20" font-weight="900">${svgEsc(fmtCr(p.price))}</text>
      `;
    }).join("");

    const byRole = { WK: [], BAT: [], AR: [], BWL: [] };
    for (const p of full) (byRole[p.role] || byRole.BAT).push(p);
    const cols = [
      { title: `WICKETKEEPERS (${byRole.WK.length})`, items: byRole.WK, x: 65, y: 410 },
      { title: `BATTERS (${byRole.BAT.length})`, items: byRole.BAT, x: 560, y: 410 },
      { title: `ALL-ROUNDERS (${byRole.AR.length})`, items: byRole.AR, x: 65, y: 710 },
      { title: `BOWLERS (${byRole.BWL.length})`, items: byRole.BWL, x: 560, y: 710 },
    ];
    const grid = cols.map((c) => {
      const lines = c.items.slice(0, 7).map((p, idx) =>
        `<text x="${c.x + 18}" y="${c.y + 66 + idx * 32}" fill="#F8FAFC" font-family="Arial,sans-serif" font-size="20" font-weight="700">• ${svgEsc(p.name.slice(0, 19))}${p.os ? " ✈" : ""}</text>
         <text x="${c.x + 435}" y="${c.y + 66 + idx * 32}" text-anchor="end" fill="${f.color}" font-family="Arial,sans-serif" font-size="20" font-weight="800">${svgEsc(fmtCr(p.price))}</text>`
      ).join("");
      return `
        <rect x="${c.x}" y="${c.y}" width="455" height="275" rx="18" fill="#0F172A" fill-opacity="0.88" stroke="${f.color}" stroke-opacity="0.45" stroke-width="2"/>
        <text x="${c.x + 18}" y="${c.y + 34}" fill="${f.color}" font-family="Arial,sans-serif" font-size="20" font-weight="900">${c.title}</text>
        ${lines}
      `;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
      ${bgLayer(1080, 1080, "auc_league.jpg")}
      <text x="65" y="92" fill="${f.color}" font-family="Arial,sans-serif" font-size="40" font-weight="900">${svgEsc(f.name.toUpperCase())}</text>
      <text x="65" y="132" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="22" font-weight="700">SQUAD: ${t.squad.length}/${MAX_SQUAD}  ·  OVERSEAS: ${rc.OS}/${MAX_OS}  ·  PURSE LEFT: ${svgEsc(fmtCr(t.purse))}</text>
      ${topStrip}
      ${grid}
      <text x="540" y="1038" text-anchor="middle" fill="#94A3B8" font-family="Arial,sans-serif" font-size="20" font-weight="800">MAX BID ALLOWED: ${svgEsc(fmtCr(maxBidAllowed(t)))}  ·  MIN SQUAD: ${MIN_SQUAD}</text>
    </svg>`;
  }

  // 5. LEAGUE POINTS TABLE (1:1 · 1080x1080)
  const sim = parseJson(g?.sim_json, {});
  if (mode === "league") {
    const standings = sim.standings || [];
    const rows = standings.map((s, i) => {
      const y = 215 + i * 78;
      const f = fInfo(s.code);
      const q = i < 4;
      return `
        <rect x="55" y="${y}" width="970" height="66" rx="14" fill="#0F172A" fill-opacity="0.92" stroke="${q ? "#FDE047" : "#334155"}" stroke-width="${q ? "2.5" : "1.5"}"/>
        <text x="88" y="${y + 42}" fill="${q ? "#FDE047" : "#94A3B8"}" font-family="Arial,sans-serif" font-size="24" font-weight="900">${i + 1}</text>
        <text x="145" y="${y + 42}" fill="${f.color}" font-family="Arial,sans-serif" font-size="26" font-weight="900">${s.code}</text>
        <text x="275" y="${y + 42}" fill="#CBD5E1" font-family="Arial,sans-serif" font-size="22" font-weight="700">${svgEsc((s.name || "").slice(0, 14))}</text>
        <text x="540" y="${y + 42}" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="800">${s.p}</text>
        <text x="630" y="${y + 42}" fill="#34D399" font-family="Arial,sans-serif" font-size="24" font-weight="800">${s.w}</text>
        <text x="720" y="${y + 42}" fill="#F87171" font-family="Arial,sans-serif" font-size="24" font-weight="800">${s.l}</text>
        <text x="815" y="${y + 42}" fill="#FDE047" font-family="Arial,sans-serif" font-size="26" font-weight="900">${s.pts}</text>
        <text x="995" y="${y + 42}" text-anchor="end" fill="#E2E8F0" font-family="Arial,sans-serif" font-size="22" font-weight="800">${s.nrr >= 0 ? "+" : ""}${s.nrr.toFixed(2)}</text>
      `;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
      ${bgLayer(1080, 1080, "auc_league.jpg")}
      <text x="540" y="92" text-anchor="middle" fill="#FDE047" font-family="Arial,sans-serif" font-size="44" font-weight="900">IPL LEAGUE POINTS TABLE</text>
      <text x="88" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">#</text>
      <text x="145" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">TEAM</text>
      <text x="540" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">P</text>
      <text x="630" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">W</text>
      <text x="720" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">L</text>
      <text x="815" y="185" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">PTS</text>
      <text x="995" y="185" text-anchor="end" fill="#94A3B8" font-family="Arial,sans-serif" font-size="18" font-weight="800">NRR</text>
      ${rows}
      <text x="540" y="1038" text-anchor="middle" fill="#FDE047" font-family="Arial,sans-serif" font-size="22" font-weight="800">GOLD BORDER = TOP 4 PLAYOFF QUALIFIERS</text>
    </svg>`;
  }

  // 6. GRAND FINAL & POST-SEASON AWARDS WITH REAL PHOTOS (1:1 · 1080x1080)
  const champ = fInfo(sim.champion || "CSK");
  const orange = sim.orange || { name: "—", team: "—", runs: 0 };
  const purple = sim.purple || { name: "—", team: "—", wkts: 0 };
  const mvp = sim.mvp || { name: "—", team: "—", runs: 0, wkts: 0 };
  const steal = sim.steal || { name: "—", team: "—", price: 0 };
  const [pO, pP, pM] = await Promise.all([safePhoto(orange.name), safePhoto(purple.name), safePhoto(mvp.name)]);
  const fm = sim.finalMatch;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1080" height="1080" viewBox="0 0 1080 1080">
    ${bgLayer(1080, 1080, "auc_final.jpg")}
    <text x="540" y="96" text-anchor="middle" fill="#FDE047" font-family="Arial,sans-serif" font-size="34" font-weight="900" letter-spacing="3">IPL MEGA AUCTION CHAMPIONS</text>
    <text x="540" y="174" text-anchor="middle" fill="${champ.color}" font-family="Arial,sans-serif" font-size="60" font-weight="900">${svgEsc(champ.name.toUpperCase())}</text>

    <rect x="85" y="218" width="910" height="122" rx="22" fill="#0F172A" fill-opacity="0.9" stroke="#FDE047" stroke-width="3"/>
    <text x="540" y="266" text-anchor="middle" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="800">GRAND FINAL SCORECARD</text>
    <text x="540" y="314" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="32" font-weight="900">${svgEsc(fm ? `${fm.a} ${fm.sA}  vs  ${fm.b} ${fm.sB}  (${fm.winner} by ${fm.margin})` : `${champ.code} CROWNED CHAMPIONS`)}</text>

    <!-- 3 Award Portraits -->
        <rect x="65" y="390" width="300" height="420" rx="24" fill="#0F172A" fill-opacity="0.9" stroke="#F97316" stroke-width="3"/>
    <text x="215" y="435" text-anchor="middle" fill="#F97316" font-family="Arial,sans-serif" font-size="24" font-weight="900">ORANGE CAP</text>
    ${circlePortrait(215, 550, 82, pO, orange.name, "#F97316", "awO")}
    <text x="215" y="680" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="900">${svgEsc(orange.name.slice(0, 17))}</text>
    <text x="215" y="718" text-anchor="middle" fill="#F97316" font-family="Arial,sans-serif" font-size="30" font-weight="900">${orange.runs} RUNS</text>
    <text x="215" y="756" text-anchor="middle" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="800">${svgEsc(orange.team)}</text>

    <rect x="390" y="390" width="300" height="420" rx="24" fill="#0F172A" fill-opacity="0.9" stroke="#A855F7" stroke-width="3"/>
    <text x="540" y="435" text-anchor="middle" fill="#A855F7" font-family="Arial,sans-serif" font-size="24" font-weight="900">PURPLE CAP</text>
    ${circlePortrait(540, 550, 82, pP, purple.name, "#A855F7", "awP")}
    <text x="540" y="680" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="900">${svgEsc(purple.name.slice(0, 17))}</text>
    <text x="540" y="718" text-anchor="middle" fill="#A855F7" font-family="Arial,sans-serif" font-size="30" font-weight="900">${purple.wkts} WKTS</text>
    <text x="540" y="756" text-anchor="middle" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="800">${svgEsc(purple.team)}</text>

    <rect x="715" y="390" width="300" height="420" rx="24" fill="#0F172A" fill-opacity="0.9" stroke="#FDE047" stroke-width="3"/>
    <text x="865" y="435" text-anchor="middle" fill="#FDE047" font-family="Arial,sans-serif" font-size="24" font-weight="900">TOURNAMENT MVP</text>
    ${circlePortrait(865, 550, 82, pM, mvp.name, "#FDE047", "awM")}
    <text x="865" y="680" text-anchor="middle" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="24" font-weight="900">${svgEsc(mvp.name.slice(0, 17))}</text>
    <text x="865" y="718" text-anchor="middle" fill="#FDE047" font-family="Arial,sans-serif" font-size="24" font-weight="900">${mvp.runs}R · ${mvp.wkts}W</text>
    <text x="865" y="756" text-anchor="middle" fill="#94A3B8" font-family="Arial,sans-serif" font-size="22" font-weight="800">${svgEsc(mvp.team)}</text>

    <!-- Best Steal Strip -->
    <rect x="65" y="855" width="950" height="100" rx="20" fill="#0F172A" fill-opacity="0.9" stroke="#34D399" stroke-width="2.5"/>
    <text x="540" y="915" text-anchor="middle" fill="#34D399" font-family="Arial,sans-serif" font-size="28" font-weight="900">BEST VALUE STEAL: ${svgEsc(steal.name.toUpperCase())} (${svgEsc(steal.team)} · ${svgEsc(fmtCr(steal.price))})</text>
  </svg>`;
}
