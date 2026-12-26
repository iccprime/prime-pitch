import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { RARITY_META, getCardById } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { getCardTheme, getCardPlayStyles } from "./club_styles.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { fetchGitHubAsset } from "./club_hq.js";
import {
  getAllCards,
  findOwnedByName,
  grantVaultCard,
  initialsOf
} from "./club_vault.js";

// =========================================================================
// 1. SCHEMA (PRESERVES EXISTING MARKET, TRADES & DAILY BUYS TABLES)
// =========================================================================
export const CLUB_MARKET_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_market (
    id TEXT PRIMARY KEY,
    seller_id TEXT, seller_name TEXT, seller_club TEXT,
    card_uid INTEGER, card_id TEXT, upgrade INTEGER DEFAULT 0,
    price INTEGER, created_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS club_trades (
    id TEXT PRIMARY KEY, chat_id TEXT,
    from_id TEXT, from_name TEXT, from_club TEXT,
    to_id TEXT, to_name TEXT, to_club TEXT,
    from_uid INTEGER DEFAULT 0, to_uid INTEGER DEFAULT 0,
    coins INTEGER DEFAULT 0, step TEXT, msg_id INTEGER, created_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS club_daily_buys (
    day_key TEXT, user_id TEXT, slot INTEGER,
    PRIMARY KEY (day_key, user_id, slot)
  )`
];

let _mktMigrated = false;
export async function ensureMarketSchema(env) {
  if (_mktMigrated) return;
  for (const q of CLUB_MARKET_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _mktMigrated = true;
}

// =========================================================================
// 2. OVR-BASED PRICE BANDS (ALIGNED TO /clubtarget 5,800) & DAILY FLASH
// =========================================================================
export function getOvrPriceBand(ovr) {
  if (ovr >= 98) return [11000, 12800, 14500, 16500];
  if (ovr >= 96) return [7000, 8200, 9400, 10500];
  if (ovr >= 93) return [3800, 4600, 5500, 6500];
  if (ovr >= 89) return [1600, 2100, 2700, 3400];
  if (ovr >= 84) return [550, 800, 1100, 1400];
  return [150, 250, 350, 450];
}

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

function dailyTimeLeft() {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const s = Math.max(0, Math.floor((next - now.getTime()) / 1000));
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}h ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}m`;
}

function seededPick(list, seedStr) {
  if (!list.length) return getAllCards()[0];
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return list[Math.abs(h) % list.length];
}

export function getDailyLineup(dk = dayKey()) {
  const pool = getAllCards();
  const t0 = pool.filter((c) => c.ovr >= 84 && c.ovr <= 88);
  const t1 = pool.filter((c) => c.ovr >= 89 && c.ovr <= 92);
  const t2 = pool.filter((c) => c.ovr >= 93 && c.ovr <= 95); // Hard cap 95 (never 99)
  return [
    { slot: 0, card: seededPick(t0, `${dk}:0`), price: 850, label: "FLASH STAR (84–88)" },
    { slot: 1, card: seededPick(t1, `${dk}:1`), price: 2200, label: "ELITE SIGNING (89–92)" },
    { slot: 2, card: seededPick(t2, `${dk}:2`), price: 4500, label: "HEADLINE ICON (93–95)" }
  ];
}

export async function getTradeableBench(env, userId) {
  const res = await env.DB.prepare(
    "SELECT * FROM club_cards WHERE user_id = ? AND xi_slot = 0 AND untradeable = 0 ORDER BY uid DESC"
  ).bind(String(userId)).all();
  return (res.results || [])
    .map((r) => ({ ...r, uid: Number(r.uid), upgrade: Number(r.upgrade || 0), card: getCardById(r.card_id, r.upgrade || 0) }))
    .filter((x) => x.card)
    .sort((a, b) => b.card.ovr - a.card.ovr);
}

// =========================================================================
// 3. VIEW BUILDERS (DAILY FLASH · TRANSFER MARKET 2.0 WITH FILTERS)
// =========================================================================
export async function buildDailyView(env, uid) {
  const u = await env.DB.prepare("SELECT coins, club_name FROM club_users WHERE user_id = ?").bind(uid).first();
  const dk = dayKey();
  const boughtRes = await env.DB.prepare(
    "SELECT slot FROM club_daily_buys WHERE day_key = ? AND user_id = ?"
  ).bind(dk, uid).all();
  const bought = new Set((boughtRes.results || []).map((r) => Number(r.slot)));
  const lineup = getDailyLineup(dk);

  const btn = (x) => ({
    text: bought.has(x.slot)
      ? `✅ ${x.card.name.split(" ").pop()} (Signed)`
      : `⭐ ${x.card.name.split(" ").pop()} (${x.card.ovr}) · ${x.price.toLocaleString()} 🪙`,
    callback_data: `cs:dbuy:${uid}:${x.slot}`
  });

  const kb = {
    inline_keyboard: [
      [btn(lineup[0]), btn(lineup[1])],
      [btn(lineup[2])],
      [
        { text: "🛒 Vault Store", callback_data: `cv:store:${uid}` },
        { text: "📈 Transfer Market", callback_data: `cs:mkt:${uid}:0:all` }
      ]
    ]
  };

  const cap =
    `🌟 <b>DAILY FLASH SIGNINGS</b>  ·  <i>Resets in ${dailyTimeLeft()}</i>\n` +
    `💼 Wallet: <code>${Number(u?.coins || 0).toLocaleString()} 🪙</code>\n\n` +
    `<i>Direct tradeable signings · Hard-capped at 95 OVR · Duplicates auto-upgrade (+1 OVR).</i>`;
  return { cap, kb };
}

export async function buildMarketView(env, uid, page = 0, filter = "all") {
  const res = await env.DB.prepare("SELECT * FROM club_market ORDER BY created_at DESC").all();
  let list = (res.results || [])
    .map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade || 0) }))
    .filter((x) => x.card);

  if (filter === "90") list = list.filter((x) => x.card.ovr >= 90);
  else if (filter === "bat") list = list.filter((x) => x.card.role === "BAT" || x.card.role === "WK");
  else if (filter === "bwl") list = list.filter((x) => x.card.role === "BWL" || x.card.role === "AR");
  else if (filter === "cheap") list.sort((a, b) => a.price - b.price);

  const per = 4;
  const totalPages = Math.max(1, Math.ceil(list.length / per));
  const p = Math.max(0, Math.min(page, totalPages - 1));
  const slice = list.slice(p * per, p * per + per);

  const fBtn = (k, lbl) => ({
    text: `${filter === k ? "• " : ""}${lbl}`,
    callback_data: `cs:mkt:${uid}:0:${k}`
  });

  const rows = [
    [fBtn("all", "All"), fBtn("90", "90+"), fBtn("bat", "BAT"), fBtn("bwl", "BWL"), fBtn("cheap", "Low 🪙")]
  ];

  for (let i = 0; i < slice.length; i += 2) {
    const a = slice[i];
    const r = [{
      text: `🛒 ${a.card.name.split(" ").pop()} (${a.card.ovr}) · ${a.price.toLocaleString()} 🪙`,
      callback_data: `cs:mbuy:${a.id}:${p}:${filter}`
    }];
    if (slice[i + 1]) {
      const b = slice[i + 1];
      r.push({
        text: `🛒 ${b.card.name.split(" ").pop()} (${b.card.ovr}) · ${b.price.toLocaleString()} 🪙`,
        callback_data: `cs:mbuy:${b.id}:${p}:${filter}`
      });
    }
    rows.push(r);
  }

  const nav = [];
  if (p > 0) nav.push({ text: "⬅️ Prev", callback_data: `cs:mkt:${uid}:${p - 1}:${filter}` });
  if (p < totalPages - 1) nav.push({ text: "Next ➡️", callback_data: `cs:mkt:${uid}:${p + 1}:${filter}` });
  if (nav.length) rows.push(nav);

  rows.push([
    { text: "➕ List Player", callback_data: `cs:mlist:${uid}:0` },
    { text: "📋 My Listings", callback_data: `cs:mmy:${uid}` }
  ]);
  rows.push([
    { text: "🔄 Refresh", callback_data: `cs:mkt:${uid}:${p}:${filter}` },
    { text: "🛒 Vault Store", callback_data: `cv:store:${uid}` }
  ]);

  const cap =
    `📈 <b>TRANSFER MARKET 2.0</b>  ·  <i>Page ${p + 1}/${totalPages} (${list.length} live)</i>\n` +
    `<i>OVR-based price bands · 5% transfer fee on completed sales · Tap any star to sign instantly.</i>`;

  return { cap, kb: { inline_keyboard: rows }, page: p, filter };
}

export async function showClubMarket(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureMarketSchema(env);
  await ensureClubUser(env, userId, firstName);
  const m = await buildMarketView(env, userId, 0, "all");
  const png = cardPngUrl(origin, `/img/clubshop?v=market&p=0&f=all&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, m.cap, m.kb, m.cap, replyToId);
}
// =========================================================================
// 4. BOARDROOM /clubtrade SETUP & CUSTOM COIN REPLY
// =========================================================================
export async function startClubTrade(env, chatId, userId, firstName, msg) {
  await ensureMarketSchema(env);
  const rep = msg.reply_to_message?.from;
  if (!rep || rep.is_bot || String(rep.id) === String(userId)) {
    return tg(env, "sendMessage", {
      chat_id: chatId, reply_to_message_id: msg.message_id, parse_mode: "HTML",
      text: "🤝 <b>CLUB BOARDROOM TRADE</b>\nReply to another manager's message with <code>/clubtrade</code> to propose a player swap!"
    });
  }

  const targetId = String(rep.id);
  const targetName = rep.first_name || "Manager";
  const { user: uFrom } = await ensureClubUser(env, userId, firstName);
  const { user: uTo } = await ensureClubUser(env, targetId, targetName);
  const [myBench, theirBench] = await Promise.all([
    getTradeableBench(env, userId),
    getTradeableBench(env, targetId)
  ]);

  if (!myBench.length) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: "⚠️ You have no tradeable Bench players! (Starters & untradeables are locked.)" });
  }
  if (!theirBench.length) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: `⚠️ ${targetName} has no tradeable Bench players right now.` });
  }

  const tid = randId();
  const rows = [];
  for (let i = 0; i < Math.min(8, myBench.length); i += 2) {
    const a = myBench[i];
    const r = [{ text: `${a.card.name.split(" ").pop()} (${a.card.ovr} ${a.card.role})`, callback_data: `cs:tf:${tid}:${a.uid}` }];
    if (myBench[i + 1]) {
      const b = myBench[i + 1];
      r.push({ text: `${b.card.name.split(" ").pop()} (${b.card.ovr} ${b.card.role})`, callback_data: `cs:tf:${tid}:${b.uid}` });
    }
    rows.push(r);
  }
  rows.push([{ text: "❌ Cancel Trade", callback_data: `cs:tdec:${tid}` }]);

  const sent = await tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: msg.message_id, parse_mode: "HTML",
    text: `🤝 <b>BOARDROOM TRADE · STEP 1/3</b>\n<b>${esc(uFrom.club_name)}</b> ↔️ <b>${esc(uTo.club_name)}</b>\n\n${esc(firstName)}, tap the <b>Bench player you want to offer</b>:`,
    reply_markup: { inline_keyboard: rows }
  });

  await env.DB.prepare(
    `INSERT INTO club_trades (id, chat_id, from_id, from_name, from_club, to_id, to_name, to_club, step, msg_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pick_from', ?, ?)`
  ).bind(tid, String(chatId), String(userId), firstName, uFrom.club_name, targetId, targetName, uTo.club_name, sent?.result?.message_id || 0, Date.now()).run();
}

async function sendTradeProposal(env, origin, chatId, tr, addCoins, oldMsgId = null) {
  await env.DB.prepare("UPDATE club_trades SET coins = ?, step = 'open' WHERE id = ?").bind(addCoins, tr.id).run();
  if (oldMsgId) try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: oldMsgId }); } catch {}
  const net = Math.round(addCoins * 0.95);
  const coinTxt = addCoins > 0 ? `\n🪙 <b>+${addCoins.toLocaleString()} Coins</b> <i>(${net.toLocaleString()} net after 5% fee)</i>` : "";
  const cap =
    `🤝 <b>OFFICIAL TRADE PROPOSAL</b>\n` +
    `<b>${esc(tr.from_club)}</b> ↔️ <b>${esc(tr.to_club)}</b>${coinTxt}\n\n` +
    `<i>${esc(tr.to_name)}, tap below to seal the transfer or walk away:</i>`;
  const kb = {
    inline_keyboard: [[
      { text: "✅ Seal Transfer", callback_data: `cs:tacc:${tr.id}` },
      { text: "❌ Walk Away", callback_data: `cs:tdec:${tr.id}` }
    ]]
  };
  return sendCardPhoto(env, chatId, cardPngUrl(origin, `/img/clubshop?v=trade&tid=${encodeURIComponent(tr.id)}&t=${Date.now()}`), cap, kb, cap);
}

export async function handleTradeCustomReply(env, origin, msg) {
  const repId = msg.reply_to_message?.message_id;
  if (!repId || !msg.text) return false;
  const uid = String(msg.from.id);
  const raw = msg.text.trim().replace(/,/g, "");
  if (!/^\d+$/.test(raw)) return false;

  await ensureMarketSchema(env);
  const tr = await env.DB.prepare(
    "SELECT * FROM club_trades WHERE msg_id = ? AND from_id = ? AND step = 'custom_coin'"
  ).bind(repId, uid).first();
  if (!tr) return false;

  const addCoins = parseInt(raw, 10);
  if (!Number.isFinite(addCoins) || addCoins < 0) return false;
  const uFrom = await env.DB.prepare("SELECT coins FROM club_users WHERE user_id = ?").bind(uid).first();
  if ((uFrom?.coins || 0) < addCoins) {
    await tg(env, "sendMessage", {
      chat_id: msg.chat.id, reply_to_message_id: msg.message_id,
      text: `⚠️ You only have ${Number(uFrom?.coins || 0).toLocaleString()} Pitch Coins! Reply again with a lower amount.`
    });
    return true;
  }
  await sendTradeProposal(env, origin, msg.chat.id, tr, addCoins, repId);
  return true;
}

// =========================================================================
// 5. MARKET, DAILY FLASH & TRADE CALLBACK HANDLER
// =========================================================================
export async function handleClubMarketCallback(env, origin, cb) {
  await ensureMarketSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";

  const toast = (t, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: alert });
  const swapMedia = (imgPath, caption, reply_markup) =>
    tg(env, "editMessageMedia", {
      chat_id: chatId, message_id: msgId,
      media: { type: "photo", media: cardPngUrl(origin, imgPath), caption, parse_mode: "HTML" },
      reply_markup
    });

  // --- DAILY FLASH SIGNINGS ---
  if (act === "daily") {
    if (uid !== parts[2]) return toast("Open /clubshop to access your own Daily Flash!", true);
    await ensureClubUser(env, uid, name);
    await toast("🌟 Daily Flash Signings");
    const d = await buildDailyView(env, uid);
    return swapMedia(`/img/clubshop?v=daily&user=${encodeURIComponent(uid)}&t=${Date.now()}`, d.cap, d.kb);
  }

  if (act === "dbuy") {
    if (uid !== parts[2]) return toast("Open /clubshop for your own Daily Flash!", true);
    const slot = parseInt(parts[3] || "0", 10);
    const dk = dayKey();
    const item = getDailyLineup(dk)[slot];
    if (!item) return toast("Invalid slot!", true);

    const { user } = await ensureClubUser(env, uid, name);
    const dup = await findOwnedByName(env, uid, item.card.name);
    if (dup && (dup.card.ovr >= 99 || dup.upgrade >= 5)) {
      return toast(`You already own a maxed ${item.card.name}!`, true);
    }

    const ins = await env.DB.prepare(
      "INSERT OR IGNORE INTO club_daily_buys (day_key, user_id, slot) VALUES (?, ?, ?)"
    ).bind(dk, uid, slot).run();
    if (!ins.meta?.changes) return toast("Already signed today!", true);

    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?")
      .bind(item.price, uid, item.price).run();
    if (!pay.meta?.changes) {
      await env.DB.prepare("DELETE FROM club_daily_buys WHERE day_key = ? AND user_id = ? AND slot = ?").bind(dk, uid, slot).run();
      return toast(`Need ${item.price.toLocaleString()} 🪙! You have ${Number(user.coins || 0).toLocaleString()} 🪙.`, true);
    }

    const g = await grantVaultCard(env, uid, item.card.id);
    await toast(g.status === "upgraded" ? `⚡ Upgraded ${item.card.name} (+${g.upg})!` : `✅ Signed ${item.card.name} (${item.card.ovr})!`);
    const d = await buildDailyView(env, uid);
    return swapMedia(`/img/clubshop?v=daily&user=${encodeURIComponent(uid)}&t=${Date.now()}`, d.cap, d.kb);
  }

  // --- MARKET BROWSE, LIST, PRICE & CANCEL ---
  if (act === "mkt") {
    const page = parseInt(parts[3] || "0", 10);
    const filter = parts[4] || "all";
    await toast("📈 Transfer Market");
    const m = await buildMarketView(env, uid, page, filter);
    return swapMedia(`/img/clubshop?v=market&p=${m.page}&f=${encodeURIComponent(m.filter)}&t=${Date.now()}`, m.cap, m.kb);
  }

  if (act === "mlist") {
    if (uid !== parts[2]) return toast("Type /clubmarket to list your own players!", true);
    const page = parseInt(parts[3] || "0", 10);
    const bench = await getTradeableBench(env, uid);
    if (!bench.length) return toast("No tradeable Bench players! (Starters are untradeable.)", true);

    const per = 6, totalP = Math.max(1, Math.ceil(bench.length / per));
    const p = Math.max(0, Math.min(page, totalP - 1));
    const slice = bench.slice(p * per, p * per + per);
    const rows = [];
    for (let i = 0; i < slice.length; i += 2) {
      const a = slice[i];
      const r = [{ text: `${a.card.name.split(" ").pop()} (${a.card.ovr})`, callback_data: `cs:mpr:${uid}:${a.uid}` }];
      if (slice[i + 1]) {
        const b = slice[i + 1];
        r.push({ text: `${b.card.name.split(" ").pop()} (${b.card.ovr})`, callback_data: `cs:mpr:${uid}:${b.uid}` });
      }
      rows.push(r);
    }
    const nav = [];
    if (p > 0) nav.push({ text: "⬅️ Prev", callback_data: `cs:mlist:${uid}:${p - 1}` });
    if (p < totalP - 1) nav.push({ text: "Next ➡️", callback_data: `cs:mlist:${uid}:${p + 1}` });
    if (nav.length) rows.push(nav);
    rows.push([{ text: "⬅️ Back to Market", callback_data: `cs:mkt:${uid}:0:all` }]);

    await toast("Select player to list");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML", reply_markup: { inline_keyboard: rows },
      caption: `➕ <b>LIST A PLAYER · STEP 1/2</b>\nTap any tradeable Bench player below to set their OVR price:`
    });
  }

  if (act === "mpr") {
    if (uid !== parts[2]) return toast("Not your menu!", true);
    const cardUid = parseInt(parts[3], 10);
    const row = await env.DB.prepare("SELECT * FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0").bind(cardUid, uid).first();
    if (!row) return toast("Player no longer on tradeable bench!", true);
    const c = getCardById(row.card_id, row.upgrade || 0);
    const band = getOvrPriceBand(c.ovr);

    await toast("Select asking price");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: `💰 <b>SET ASKING PRICE · STEP 2/2</b>\nPlayer: <b>${esc(c.name)}</b> (${c.ovr} OVR · ${c.role})\n<i>Choose a price below (you receive 95% upon sale):</i>`,
      reply_markup: {
        inline_keyboard: [
          [
            { text: `🪙 ${band[0].toLocaleString()}`, callback_data: `cs:mpost:${uid}:${cardUid}:${band[0]}` },
            { text: `🪙 ${band[1].toLocaleString()}`, callback_data: `cs:mpost:${uid}:${cardUid}:${band[1]}` }
          ],
          [
            { text: `🪙 ${band[2].toLocaleString()}`, callback_data: `cs:mpost:${uid}:${cardUid}:${band[2]}` },
            { text: `🪙 ${band[3].toLocaleString()}`, callback_data: `cs:mpost:${uid}:${cardUid}:${band[3]}` }
          ],
          [{ text: "⬅️ Back", callback_data: `cs:mlist:${uid}:0` }]
        ]
      }
    });
  }

  if (act === "mpost") {
    if (uid !== parts[2]) return toast("Not your menu!", true);
    const cardUid = parseInt(parts[3], 10), price = parseInt(parts[4], 10);
    const { user } = await ensureClubUser(env, uid, name);
    const row = await env.DB.prepare("SELECT * FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0").bind(cardUid, uid).first();
    if (!row) return toast("Player unavailable!", true);
    const lock = await env.DB.prepare("UPDATE club_cards SET xi_slot = -1 WHERE uid = ? AND user_id = ? AND xi_slot = 0").bind(cardUid, uid).run();
    if (!lock.meta?.changes) return toast("Already listed!", true);

    await env.DB.prepare(
      `INSERT INTO club_market (id, seller_id, seller_name, seller_club, card_uid, card_id, upgrade, price, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(randId(), uid, name, user.club_name, cardUid, row.card_id, row.upgrade || 0, price, Date.now()).run();

    const c = getCardById(row.card_id, row.upgrade || 0);
    await toast(`✅ Listed ${c.name} for ${price.toLocaleString()} Coins!`);
    const m = await buildMarketView(env, uid, 0, "all");
    return swapMedia(`/img/clubshop?v=market&p=0&f=all&t=${Date.now()}`, m.cap, m.kb);
  }

  if (act === "mmy") {
    if (uid !== parts[2]) return toast("Type /clubmarket to manage your listings!", true);
    const mine = (await env.DB.prepare("SELECT * FROM club_market WHERE seller_id = ? ORDER BY created_at DESC").bind(uid).all()).results || [];
    const rows = mine.slice(0, 6).map((x) => {
      const c = getCardById(x.card_id, x.upgrade || 0);
      return [{ text: `❌ Cancel ${c?.name || "Card"} (${x.price.toLocaleString()} 🪙)`, callback_data: `cs:mcan:${uid}:${x.id}` }];
    });
    rows.push([{ text: "⬅️ Back to Market", callback_data: `cs:mkt:${uid}:0:all` }]);
    await toast("Your active listings");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML", reply_markup: { inline_keyboard: rows },
      caption: `📋 <b>YOUR ACTIVE LISTINGS (${mine.length})</b>\n<i>Tap any listing to cancel and return the player to Bench:</i>`
    });
  }

  if (act === "mcan") {
    if (uid !== parts[2]) return toast("Not your listing!", true);
    const lid = parts[3];
    const row = await env.DB.prepare("SELECT * FROM club_market WHERE id = ? AND seller_id = ?").bind(lid, uid).first();
    if (!row) return toast("Listing already sold or removed!", true);
    const del = await env.DB.prepare("DELETE FROM club_market WHERE id = ? AND seller_id = ?").bind(lid, uid).run();
    if (!del.meta?.changes) return toast("Already processed!");
    await env.DB.prepare("UPDATE club_cards SET xi_slot = 0 WHERE uid = ? AND user_id = ? AND xi_slot = -1").bind(row.card_uid, uid).run();
    await toast("Listing cancelled — player returned to Bench!");
    const m = await buildMarketView(env, uid, 0, "all");
    return swapMedia(`/img/clubshop?v=market&p=0&f=all&t=${Date.now()}`, m.cap, m.kb);
  }
    // --- INSTANT MARKET PURCHASE + DONE DEAL CARD ---
  if (act === "mbuy") {
    const lid = parts[2], page = parseInt(parts[3] || "0", 10), filter = parts[4] || "all";
    const { user: buyer } = await ensureClubUser(env, uid, name);
    const listing = await env.DB.prepare("SELECT * FROM club_market WHERE id = ?").bind(lid).first();
    if (!listing) return toast("Listing already sold!", true);
    if (listing.seller_id === uid) return toast("You can't buy your own listing! Use My Listings to cancel.", true);
    if ((buyer.coins || 0) < listing.price) return toast(`Need ${listing.price.toLocaleString()} 🪙! You have ${Number(buyer.coins || 0).toLocaleString()} 🪙.`, true);

    const buyCard = getCardById(listing.card_id, listing.upgrade || 0);
    const dup = await findOwnedByName(env, uid, buyCard.name);
    if (dup && (dup.card.ovr >= 99 || dup.upgrade >= 5)) {
      return toast(`You already own a maxed ${buyCard.name}!`, true);
    }

    const del = await env.DB.prepare("DELETE FROM club_market WHERE id = ?").bind(lid).run();
    if (!del.meta?.changes) return toast("Someone else just bought this player!", true);

    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?")
      .bind(listing.price, uid, listing.price).run();
    if (!pay.meta?.changes) {
      await env.DB.prepare(
        `INSERT INTO club_market (id, seller_id, seller_name, seller_club, card_uid, card_id, upgrade, price, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).bind(listing.id, listing.seller_id, listing.seller_name, listing.seller_club, listing.card_uid, listing.card_id, listing.upgrade, listing.price, listing.created_at).run();
      return toast("Not enough Pitch Coins!", true);
    }

    const payout = Math.round(listing.price * 0.95);
    const stmts = [env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(payout, listing.seller_id)];
    if (dup) {
      if (buyCard.ovr > dup.card.ovr) {
        const nextUpg = buyCard.ovr >= 99 ? 0 : Math.min(5, dup.upgrade);
        stmts.push(env.DB.prepare("UPDATE club_cards SET card_id = ?, upgrade = ?, untradeable = 0 WHERE uid = ?").bind(listing.card_id, nextUpg, dup.uid));
      } else {
        stmts.push(env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(dup.uid));
      }
      stmts.push(env.DB.prepare("DELETE FROM club_cards WHERE uid = ?").bind(listing.card_uid));
    } else {
      stmts.push(env.DB.prepare("UPDATE club_cards SET user_id = ?, xi_slot = 0, untradeable = 0 WHERE uid = ?").bind(uid, listing.card_uid));
    }
    await env.DB.batch(stmts);

    await toast(`✅ Signed ${buyCard.name}!`);
    const m = await buildMarketView(env, uid, page, filter);
    await swapMedia(`/img/clubshop?v=market&p=${m.page}&f=${encodeURIComponent(m.filter)}&t=${Date.now()}`, m.cap, m.kb);

    const q = `v=deal&cid=${encodeURIComponent(listing.card_id)}&u=${listing.upgrade || 0}&from=${encodeURIComponent(listing.seller_club)}&to=${encodeURIComponent(buyer.club_name)}&fee=${listing.price}&t=${Date.now()}`;
    const dealCap =
      `🤝 <b>DONE DEAL · TRANSFER CONFIRMED</b>\n` +
      `⭐ <b>${esc(buyCard.name)}</b> (${buyCard.ovr} OVR · ${buyCard.role})\n` +
      `🏟️ <b>${esc(listing.seller_club)}</b> ➡️ <b>${esc(buyer.club_name)}</b>\n` +
      `🪙 Fee: <b>${listing.price.toLocaleString()} Coins</b> <i>(${esc(listing.seller_name)} received ${payout.toLocaleString()} net)</i>`;
    return sendCardPhoto(env, chatId, cardPngUrl(origin, `/img/clubshop?${q}`), dealCap, null, dealCap);
  }

  // --- DIRECT MANAGER BOARDROOM TRADES ---
  if (["tf", "tt", "tc", "tcus", "tacc", "tdec"].includes(act)) {
    const tid = parts[2];
    const tr = await env.DB.prepare("SELECT * FROM club_trades WHERE id = ?").bind(tid).first();
    if (!tr) return toast("Trade expired or closed!", true);

    if (act === "tdec") {
      if (uid !== tr.from_id && uid !== tr.to_id) return toast("Only the two managers can cancel!", true);
      await env.DB.prepare("DELETE FROM club_trades WHERE id = ?").bind(tid).run();
      await toast("Trade cancelled");
      if (cb.message.photo) {
        return tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, parse_mode: "HTML", caption: `❌ <b>TRADE WALKED AWAY</b>\n<i>${esc(name)} ended negotiations.</i>` });
      }
      return tg(env, "editMessageText", { chat_id: chatId, message_id: msgId, parse_mode: "HTML", text: `❌ <b>TRADE CANCELLED</b>` });
    }

    if (act === "tf") {
      if (uid !== tr.from_id || tr.step !== "pick_from") return toast("Not your turn!", true);
      const fUid = parseInt(parts[3], 10);
      await env.DB.prepare("UPDATE club_trades SET from_uid = ?, step = 'pick_to' WHERE id = ?").bind(fUid, tid).run();
      const theirBench = await getTradeableBench(env, tr.to_id);
      const rows = [];
      for (let i = 0; i < Math.min(8, theirBench.length); i += 2) {
        const a = theirBench[i];
        const r = [{ text: `${a.card.name.split(" ").pop()} (${a.card.ovr} ${a.card.role})`, callback_data: `cs:tt:${tid}:${a.uid}` }];
        if (theirBench[i + 1]) {
          const b = theirBench[i + 1];
          r.push({ text: `${b.card.name.split(" ").pop()} (${b.card.ovr} ${b.card.role})`, callback_data: `cs:tt:${tid}:${b.uid}` });
        }
        rows.push(r);
      }
      rows.push([{ text: "❌ Cancel Trade", callback_data: `cs:tdec:${tid}` }]);
      await toast("Offer locked!");
      return tg(env, "editMessageText", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML", reply_markup: { inline_keyboard: rows },
        text: `🤝 <b>BOARDROOM TRADE · STEP 2/3</b>\nTap the player from <b>${esc(tr.to_club)}</b> you want in return:`
      });
    }

    if (act === "tt") {
      if (uid !== tr.from_id || tr.step !== "pick_to") return toast("Not your turn!", true);
      const tUid = parseInt(parts[3], 10);
      await env.DB.prepare("UPDATE club_trades SET to_uid = ?, step = 'pick_coin' WHERE id = ?").bind(tUid, tid).run();
      await toast("Target locked!");
      return tg(env, "editMessageText", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML",
        text: `🤝 <b>BOARDROOM TRADE · STEP 3/3</b>\nAdd optional Pitch Coins to sweeten the deal?`,
        reply_markup: {
          inline_keyboard: [
            [{ text: "🪙 0 (Straight Swap)", callback_data: `cs:tc:${tid}:0` }, { text: "🪙 +250", callback_data: `cs:tc:${tid}:250` }],
            [{ text: "🪙 +500", callback_data: `cs:tc:${tid}:500` }, { text: "🪙 +1,000", callback_data: `cs:tc:${tid}:1000` }],
            [{ text: "✏️ Custom Coins (5% Fee)", callback_data: `cs:tcus:${tid}` }],
            [{ text: "❌ Cancel", callback_data: `cs:tdec:${tid}` }]
          ]
        }
      });
    }

    if (act === "tcus") {
      if (uid !== tr.from_id || tr.step !== "pick_coin") return toast("Not your turn!", true);
      await env.DB.prepare("UPDATE club_trades SET step = 'custom_coin' WHERE id = ?").bind(tid).run();
      await toast("Reply with your custom coin amount!");
      return tg(env, "editMessageText", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML",
        text: `✏️ <b>CUSTOM COIN OFFER · STEP 3/3</b>\nReply directly to this message with the exact Pitch Coins to add (e.g. <code>1500</code>).\n<i>5% transfer fee applies on coin transfers.</i>`,
        reply_markup: { inline_keyboard: [[{ text: "❌ Cancel Trade", callback_data: `cs:tdec:${tid}` }]] }
      });
    }

    if (act === "tc") {
      if (uid !== tr.from_id || tr.step !== "pick_coin") return toast("Not your turn!", true);
      const addCoins = parseInt(parts[3] || "0", 10);
      const uFrom = await env.DB.prepare("SELECT coins FROM club_users WHERE user_id = ?").bind(tr.from_id).first();
      if ((uFrom?.coins || 0) < addCoins) return toast(`You only have ${Number(uFrom?.coins || 0).toLocaleString()} 🪙!`, true);
      await toast("Proposal sent!");
      return sendTradeProposal(env, origin, chatId, tr, addCoins, msgId);
    }

    if (act === "tacc") {
      if (uid !== tr.to_id) return toast(`Only ${tr.to_name} can accept this trade!`, true);
      if (tr.step !== "open") return toast("Trade already finalized!", true);
      const lock = await env.DB.prepare("UPDATE club_trades SET step = 'done' WHERE id = ? AND step = 'open'").bind(tid).run();
      if (!lock.meta?.changes) return toast("Already processed!");

      const cFrom = await env.DB.prepare("SELECT * FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0").bind(tr.from_uid, tr.from_id).first();
      const cTo = await env.DB.prepare("SELECT * FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0").bind(tr.to_uid, tr.to_id).first();
      if (!cFrom || !cTo) {
        await env.DB.prepare("DELETE FROM club_trades WHERE id = ?").bind(tid).run();
        return toast("One of the players is no longer on the tradeable bench!", true);
      }

      const cardFromObj = getCardById(cFrom.card_id, cFrom.upgrade || 0);
      const cardToObj = getCardById(cTo.card_id, cTo.upgrade || 0);
      const blkTo = await findOwnedByName(env, tr.to_id, cardFromObj.name);
      const blkFrom = await findOwnedByName(env, tr.from_id, cardToObj.name);
      if (blkTo && (blkTo.card.ovr >= 99 || blkTo.upgrade >= 5)) return toast(`${tr.to_name} already owns a maxed ${cardFromObj.name}!`, true);
      if (blkFrom && (blkFrom.card.ovr >= 99 || blkFrom.upgrade >= 5)) return toast(`${tr.from_name} already owns a maxed ${cardToObj.name}!`, true);

      if (tr.coins > 0) {
        const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?").bind(tr.coins, tr.from_id, tr.coins).run();
        if (!pay.meta?.changes) {
          await env.DB.prepare("DELETE FROM club_trades WHERE id = ?").bind(tid).run();
          return toast(`${tr.from_name} no longer has ${tr.coins.toLocaleString()} 🪙!`, true);
        }
        await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(Math.round(tr.coins * 0.95), tr.to_id).run();
      }

      const stmts = [];
      if (blkTo) {
        stmts.push(env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(blkTo.uid));
        stmts.push(env.DB.prepare("DELETE FROM club_cards WHERE uid = ?").bind(cFrom.uid));
      } else {
        stmts.push(env.DB.prepare("UPDATE club_cards SET user_id = ?, xi_slot = 0 WHERE uid = ?").bind(tr.to_id, cFrom.uid));
      }
      if (blkFrom) {
        stmts.push(env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(blkFrom.uid));
        stmts.push(env.DB.prepare("DELETE FROM club_cards WHERE uid = ?").bind(cTo.uid));
      } else {
        stmts.push(env.DB.prepare("UPDATE club_cards SET user_id = ?, xi_slot = 0 WHERE uid = ?").bind(tr.from_id, cTo.uid));
      }
      await env.DB.batch(stmts);

      await toast("🤝 Transfer Sealed!");
      const doneCap = `✅ <b>TRANSFER SEALED!</b>\n<b>${esc(tr.from_club)}</b> ↔️ <b>${esc(tr.to_club)}</b>\n⭐ <b>${esc(cardFromObj.name)}</b> (${cardFromObj.ovr}) ↔️ <b>${esc(cardToObj.name)}</b> (${cardToObj.ovr})${tr.coins > 0 ? `\n🪙 +${tr.coins.toLocaleString()} Coins transferred` : ""}`;
      return swapMedia(`/img/clubshop?v=trade&tid=${encodeURIComponent(tid)}&done=1&t=${Date.now()}`, doneCap, { inline_keyboard: [] });
    }
  }

  return toast("Done");
}
// =========================================================================
// 6. MOBILE-FIRST 1:1 SVG RENDERER (960 x 960)
// =========================================================================
export async function renderClubMarketSvg(env, sp) {
  await ensureMarketSchema(env);
  const v = sp.get("v") || "market";
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  // --- 1. DAILY FLASH SIGNINGS (960 x 960) ---
  if (v === "daily") {
    const uid = String(sp.get("user") || "");
    const dk = dayKey();
    const boughtRes = await env.DB.prepare("SELECT slot FROM club_daily_buys WHERE day_key = ? AND user_id = ?").bind(dk, uid).all();
    const bought = new Set((boughtRes.results || []).map((r) => Number(r.slot)));
    const lineup = getDailyLineup(dk);
    const [bgUri, ...photos] = await Promise.all([
      fetchGitHubAsset("assets/shop/market_desk.jpg"),
      ...lineup.map((x) => fetchPlayerPhoto(x.card.name).catch(() => null))
    ]);

    let defs = "", rowsSvg = "";
    lineup.forEach((x, i) => {
      const t = getCardTheme(x.card.ovr, false);
      const y = 188 + i * 236;
      const done = bought.has(x.slot);
      defs += `<clipPath id="df${i}"><rect x="68" y="${y + 20}" width="152" height="172" rx="18"/></clipPath>`;
      rowsSvg += `
        <rect x="44" y="${y}" width="872" height="212" rx="22" fill="#070B14" fill-opacity="0.93" stroke="${done ? "#34D399" : t.border1}" stroke-width="2.2"/>
        <g clip-path="url(#df${i})">
          ${photos[i] ? `<image href="${photos[i]}" x="68" y="${y + 20}" width="152" height="172" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="68" y="${y + 20}" width="152" height="172" fill="${t.bg2}"/><text x="144" y="${y + 120}" text-anchor="middle" font-family="${FONT}" font-size="44" font-weight="900" fill="${t.accent}">${esc(initialsOf(x.card.name))}</text>`}
        </g>
        <text x="246" y="${y + 52}" font-family="${FONT}" font-size="15" font-weight="900" letter-spacing="2" fill="#FDE047">${esc(x.label)}</text>
        <text x="246" y="${y + 102}" font-family="${FONT}" font-size="33" font-weight="900" fill="#FFFFFF">${esc(x.card.name.toUpperCase().slice(0, 18))}</text>
        <text x="246" y="${y + 148}" font-family="${FONT}" font-size="21" font-weight="800" fill="#CBD5E1">${esc(x.card.role)} · ${esc(String(x.card.nat || "INT").toUpperCase())} · BAT ${x.card.bat} · BWL ${x.card.bwl}</text>
        <rect x="676" y="${y + 56}" width="214" height="96" rx="16" fill="${done ? "#064E3B" : "#0F172A"}" stroke="${done ? "#34D399" : "#FDE047"}" stroke-width="2"/>
        <text x="783" y="${y + 114}" text-anchor="middle" font-family="${FONT}" font-size="${done ? 24 : 28}" font-weight="900" fill="${done ? "#34D399" : "#FDE047"}">${done ? "SIGNED" : `${x.price.toLocaleString()} 🪙`}</text>`;
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
      <defs>${defs}</defs>
      <rect width="960" height="960" fill="#050811"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="960" height="960" fill="#04070F" fill-opacity="0.68"/>
      <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="#38BDF8" stroke-opacity="0.55" stroke-width="2"/>
      <text x="48" y="76" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="3.2" fill="#38BDF8">GLOBAL SCOUTING DESK</text>
      <text x="48" y="132" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">DAILY FLASH SIGNINGS</text>
      <text x="48" y="170" font-family="${FONT}" font-size="17" font-weight="800" fill="#94A3B8">RESETS IN ${esc(dailyTimeLeft())}  ·  HARD-CAPPED AT 95 OVR</text>
      ${rowsSvg}
    </svg>`;
  }

  // --- 2. DONE DEAL TRANSFER CARD (960 x 960) ---
  if (v === "deal") {
    const cid = sp.get("cid") || "", u = parseInt(sp.get("u") || "0", 10);
    const fromC = String(sp.get("from") || "CLUB A").toUpperCase().slice(0, 18);
    const toC = String(sp.get("to") || "CLUB B").toUpperCase().slice(0, 18);
    const fee = parseInt(sp.get("fee") || "0", 10);
    const c = getCardById(cid, u) || getAllCards()[0];
    const [bgUri, photo] = await Promise.all([
      fetchGitHubAsset("assets/shop/trade_boardroom.jpg"),
      fetchPlayerPhoto(c.name).catch(() => null)
    ]);
    const t = getCardTheme(c.ovr, false);

    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
      <defs><clipPath id="dlClip"><rect x="330" y="210" width="300" height="340" rx="28"/></clipPath></defs>
      <rect width="960" height="960" fill="#050811"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="960" height="960" fill="#04070F" fill-opacity="0.68"/>
      <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.7" stroke-width="2.4"/>
      <text x="480" y="88" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="4" fill="#34D399">OFFICIAL TRANSFER CONFIRMED</text>
      <text x="480" y="152" text-anchor="middle" font-family="${FONT}" font-size="52" font-weight="900" fill="#FFFFFF">DONE DEAL</text>

      <rect x="330" y="210" width="300" height="340" rx="28" fill="${t.bg1}" stroke="${t.accent}" stroke-width="3.5"/>
      <g clip-path="url(#dlClip)">
        ${photo ? `<image href="${photo}" x="330" y="210" width="300" height="340" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="330" y="210" width="300" height="340" fill="${t.bg2}"/><text x="480" y="400" text-anchor="middle" font-family="${FONT}" font-size="82" font-weight="900" fill="${t.accent}">${esc(initialsOf(c.name))}</text>`}
      </g>
      <rect x="348" y="226" width="96" height="62" rx="14" fill="#070B14" fill-opacity="0.94" stroke="${t.accent}" stroke-width="2"/>
      <text x="396" y="269" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="${t.accent}">${c.ovr}</text>

      <text x="480" y="612" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="#FFFFFF">${esc(c.name.toUpperCase().slice(0, 20))}</text>
      <text x="480" y="654" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="800" fill="#94A3B8">${esc(c.role)}  ·  ${esc(String(c.nat || "INT").toUpperCase())}  ·  BAT ${c.bat} · BWL ${c.bwl} · CLT ${c.clutch}</text>

      <rect x="54" y="704" width="852" height="176" rx="22" fill="#070B14" fill-opacity="0.94" stroke="#FDE047" stroke-opacity="0.6" stroke-width="2"/>
      <text x="234" y="766" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="900" fill="#FB923C">${esc(fromC)}</text>
      <text x="480" y="772" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="#FDE047">➡️</text>
      <text x="726" y="766" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="900" fill="#38BDF8">${esc(toC)}</text>
      <text x="480" y="838" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="#FDE047">FEE: ${fee.toLocaleString()} COINS  (5% TAX)</text>
    </svg>`;
  }

  // --- 3. BOARDROOM TRADE CARD (960 x 960) ---
  if (v === "trade") {
    const tid = sp.get("tid") || "", done = sp.get("done") === "1";
    const tr = await env.DB.prepare("SELECT * FROM club_trades WHERE id = ?").bind(tid).first();
    const bgUri = await fetchGitHubAsset("assets/shop/trade_boardroom.jpg");
    if (!tr) return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960"><rect width="960" height="960" fill="#050811"/></svg>`;

    const rA = await env.DB.prepare("SELECT card_id, upgrade FROM club_cards WHERE uid = ?").bind(tr.from_uid).first();
    const rB = await env.DB.prepare("SELECT card_id, upgrade FROM club_cards WHERE uid = ?").bind(tr.to_uid).first();
    const cA = getCardById(rA?.card_id, rA?.upgrade || 0) || getAllCards()[0];
    const cB = getCardById(rB?.card_id, rB?.upgrade || 0) || getAllCards()[1];
    const [pA, pB] = await Promise.all([fetchPlayerPhoto(cA.name).catch(() => null), fetchPlayerPhoto(cB.name).catch(() => null)]);

    const slot = (x, club, c, ph, col) => `
      <rect x="${x}" y="220" width="396" height="516" rx="24" fill="#070B14" fill-opacity="0.93" stroke="${col}" stroke-width="2.4"/>
      <text x="${x + 198}" y="268" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="${col}">${esc(club.toUpperCase().slice(0, 16))}</text>
      ${ph ? `<image href="${ph}" x="${x + 68}" y="294" width="260" height="260" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="${x + 68}" y="294" width="260" height="260" rx="18" fill="#0F172A"/><text x="${x + 198}" y="446" text-anchor="middle" font-family="${FONT}" font-size="68" font-weight="900" fill="${col}">${esc(initialsOf(c.name))}</text>`}
      <text x="${x + 198}" y="616" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="#FFFFFF">${esc(c.name.toUpperCase().slice(0, 16))}</text>
      <text x="${x + 198}" y="668" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="#FDE047">${c.ovr} OVR · ${c.role}</text>
      <text x="${x + 198}" y="708" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="800" fill="#94A3B8">BAT ${c.bat} · BWL ${c.bwl} · CLT ${c.clutch}</text>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
      <rect width="960" height="960" fill="#050811"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="960" height="960" fill="#04070F" fill-opacity="0.68"/>
      <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="${done ? "#34D399" : "#FDE047"}" stroke-width="2.4"/>
      <text x="480" y="92" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="3.5" fill="${done ? "#34D399" : "#FDE047"}">${done ? "TRANSFER SEALED" : "BOARDROOM TRADE PROPOSAL"}</text>
      <text x="480" y="154" text-anchor="middle" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">SWAP NEGOTIATION</text>
      ${slot(46, tr.from_club, cA, pA, "#38BDF8")}
      <circle cx="480" cy="478" r="34" fill="#070B14" stroke="#FDE047" stroke-width="2.5"/>
      <text x="480" y="489" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="900" fill="#FDE047">⇄</text>
      ${slot(518, tr.to_club, cB, pB, "#FB923C")}
      <rect x="46" y="772" width="868" height="114" rx="20" fill="#070B14" fill-opacity="0.94" stroke="#334155" stroke-width="2"/>
      <text x="480" y="840" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FDE047">${Number(tr.coins || 0) > 0 ? `COIN SWEETENER: +${Number(tr.coins).toLocaleString()} COINS (5% FEE)` : "STRAIGHT PLAYER-FOR-PLAYER SWAP"}</text>
    </svg>`;
  }

  // --- 4. TRANSFER MARKET 2.0 LISTINGS (960 x 960) ---
  const p = Math.max(0, parseInt(sp.get("p") || "0", 10));
  const filter = sp.get("f") || "all";
  const res = await env.DB.prepare("SELECT * FROM club_market ORDER BY created_at DESC").all();
  let list = (res.results || []).map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade || 0) })).filter((x) => x.card);
  if (filter === "90") list = list.filter((x) => x.card.ovr >= 90);
  else if (filter === "bat") list = list.filter((x) => x.card.role === "BAT" || x.card.role === "WK");
  else if (filter === "bwl") list = list.filter((x) => x.card.role === "BWL" || x.card.role === "AR");
  else if (filter === "cheap") list.sort((a, b) => a.price - b.price);

  const slice = list.slice(p * 4, p * 4 + 4);
  const [bgUri, ...photos] = await Promise.all([
    fetchGitHubAsset("assets/shop/market_desk.jpg"),
    ...slice.map((x) => fetchPlayerPhoto(x.card.name).catch(() => null))
  ]);

  let defs = "", rowsSvg = "";
  slice.forEach((x, i) => {
    const c = x.card, rm = RARITY_META[c.rarity] || { color: "#FDE047" };
    const y = 192 + i * 176;
    defs += `<clipPath id="mk${i}"><rect x="66" y="${y + 18}" width="118" height="126" rx="14"/></clipPath>`;
    rowsSvg += `
      <rect x="44" y="${y}" width="872" height="160" rx="20" fill="#070B14" fill-opacity="0.93" stroke="${rm.color}" stroke-opacity="0.7" stroke-width="2"/>
      <g clip-path="url(#mk${i})">
        ${photos[i] ? `<image href="${photos[i]}" x="66" y="${y + 18}" width="118" height="126" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="66" y="${y + 18}" width="118" height="126" fill="#0F172A"/><text x="125" y="${y + 92}" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="${rm.color}">${esc(initialsOf(c.name))}</text>`}
      </g>
      <text x="206" y="${y + 62}" font-family="${FONT}" font-size="30" font-weight="900" fill="#FFFFFF">${esc(c.name.toUpperCase().slice(0, 18))}</text>
      <text x="206" y="${y + 104}" font-family="${FONT}" font-size="18" font-weight="800" fill="#94A3B8">${esc(c.role)} · ${esc(String(c.nat || "INT").toUpperCase())} · Seller: ${esc(String(x.seller_club || "Club").slice(0, 14))}</text>
      <rect x="642" y="${y + 32}" width="84" height="96" rx="14" fill="#0F172A" stroke="${rm.color}" stroke-width="1.8"/>
      <text x="684" y="${y + 92}" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="${rm.color}">${c.ovr}</text>
      <text x="894" y="${y + 94}" text-anchor="end" font-family="${FONT}" font-size="28" font-weight="900" fill="#FDE047">${Number(x.price).toLocaleString()} 🪙</text>`;
  });

  if (!slice.length) {
    rowsSvg = `<rect x="44" y="340" width="872" height="220" rx="22" fill="#070B14" fill-opacity="0.93" stroke="#334155" stroke-width="2"/>
      <text x="480" y="440" text-anchor="middle" font-family="${FONT}" font-size="32" font-weight="900" fill="#FFFFFF">NO LISTINGS IN THIS FILTER</text>
      <text x="480" y="490" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="800" fill="#94A3B8">TAP + LIST PLAYER TO PUT A BENCH STAR ON THE MARKET</text>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
    <defs>${defs}</defs>
    <rect width="960" height="960" fill="#050811"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="960" height="960" fill="#04070F" fill-opacity="0.68"/>
    <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.55" stroke-width="2"/>
    <text x="48" y="76" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="3.2" fill="#FDE047">GLOBAL TRANSFER DESK</text>
    <text x="48" y="132" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">TRANSFER MARKET 2.0</text>
    <text x="912" y="124" text-anchor="end" font-family="${FONT}" font-size="22" font-weight="900" fill="#38BDF8">FILTER: ${esc(filter.toUpperCase())} · P${p + 1}</text>
    ${rowsSvg}
  </svg>`;
}
