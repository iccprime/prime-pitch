import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { CLUB_POOL, RARITY_META, getCardById, unpackCard } from "./club_pool.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { ensureClubUser } from "./club.js";

export const CLUB_SHOP_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_market (
    id TEXT PRIMARY KEY, seller_id TEXT, seller_name TEXT, seller_club TEXT,
    card_uid INTEGER, card_id TEXT, upgrade INTEGER DEFAULT 0, price INTEGER, created_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS club_trades (
    id TEXT PRIMARY KEY, chat_id TEXT,
    from_id TEXT, from_name TEXT, from_club TEXT,
    to_id TEXT, to_name TEXT, to_club TEXT,
    from_uid INTEGER DEFAULT 0, to_uid INTEGER DEFAULT 0,
    coins INTEGER DEFAULT 0, step TEXT, msg_id INTEGER, created_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS club_daily_buys (
    day_key TEXT, user_id TEXT, slot INTEGER, PRIMARY KEY (day_key, user_id, slot)
  )`,
  `CREATE TABLE IF NOT EXISTS club_pack_pending (
    id TEXT PRIMARY KEY, user_id TEXT, pack_key TEXT, cards_json TEXT, created_at INTEGER
  )`
];

let _shopMigrated = false;
async function ensureShopSchema(env) {
  if (_shopMigrated) return;
  for (const q of CLUB_SHOP_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  try { await env.DB.prepare("ALTER TABLE club_users ADD COLUMN pity INTEGER DEFAULT 0").run(); } catch {}
  _shopMigrated = true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const RARITY_KEYS = Object.keys(RARITY_META).sort((a, b) => (RARITY_META[a].sell || 0) - (RARITY_META[b].sell || 0));
const R_C = RARITY_KEYS[0];
const R_R = RARITY_KEYS[1] || R_C;
const R_E = RARITY_KEYS[2] || R_R;
const R_I = RARITY_KEYS[RARITY_KEYS.length - 1] || R_E;

let _allCache = null;
function allCards() {
      if (!_allCache) _allCache = CLUB_POOL.map((row) => unpackCard(row, 0));
  return _allCache;
}

const PACKS = {
  spark:   { key: "spark",   tab: 1, name: "Starter Spark",   ico: "⚡", price: 200,  count: 1, minOvr: 75, roles: null,          tag: "75+ OVR · QUICK PULL",   col: "#38BDF8", weights: [[R_C, 45], [R_R, 43], [R_E, 10], [R_I, 2]] },
  premier: { key: "premier", tab: 1, name: "Premier Vault",   ico: "💎", price: 650,  count: 1, minOvr: 0,  roles: null,          tag: "RARE+ GUARANTEED",       col: "#A855F7", weights: [[R_R, 64], [R_E, 29], [R_I, 7]] },
  icon:    { key: "icon",    tab: 1, name: "Icon Vault",      ico: "👑", price: 1600, count: 1, minOvr: 0,  roles: null,          tag: "EPIC+ · TOP ICON ODDS",  col: "#D4AF37", weights: [[R_E, 68], [R_I, 32]] },
  bat:     { key: "bat",     tab: 2, name: "Batting Vault",   ico: "🏏", price: 450,  count: 1, minOvr: 75, roles: ["BAT", "WK"], tag: "BAT / WK ONLY",          col: "#38BDF8", weights: [[R_C, 22], [R_R, 54], [R_E, 19], [R_I, 5]] },
  bwl:     { key: "bwl",     tab: 2, name: "Bowling Vault",   ico: "🎯", price: 450,  count: 1, minOvr: 75, roles: ["BWL", "AR"], tag: "BWL / AR ONLY",          col: "#34D399", weights: [[R_C, 22], [R_R, 54], [R_E, 19], [R_I, 5]] },
  bundle:  { key: "bundle",  tab: 2, name: "Squad 3x Bundle", ico: "📦", price: 1100, count: 3, minOvr: 0,  roles: null,          tag: "3 CARDS · 1 RARE+ LOCK", col: "#F5B841", weights: [[R_C, 40], [R_R, 42], [R_E, 15], [R_I, 3]] }
};

const PRICE_BANDS = {
  [R_C]: [80, 120, 160, 200],
  [R_R]: [240, 340, 440, 560],
  [R_E]: [600, 800, 1050, 1300],
  [R_I]: [1200, 1500, 1900, 2500]
};

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

function dailyTimeLeft() {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const s = Math.max(0, Math.floor((next - now.getTime()) / 1000));
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}H ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}M`;
}

function seededPick(list, seedStr) {
  if (!list.length) return allCards()[0];
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) {
    h ^= seedStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return list[Math.abs(h) % list.length];
}

function getDailyLineup(dk = dayKey()) {
  const pool = allCards();
  const rares = pool.filter((c) => c.rarity === R_R);
  const epics = pool.filter((c) => c.rarity === R_E);
  const icons = pool.filter((c) => c.rarity === R_I);
  const c0 = seededPick(rares.length ? rares : pool, `${dk}:0`);
  const c1 = seededPick(epics.length ? epics : pool, `${dk}:1`);
  const c2 = seededPick(icons.length ? icons : (epics.length ? epics : pool), `${dk}:2`);
  return [
    { slot: 0, card: c0, price: 380, label: "DAILY RARE" },
    { slot: 1, card: c1, price: 850, label: "FEATURED EPIC" },
    { slot: 2, card: c2, price: 1550, label: "HEADLINE ICON" }
  ];
}

function pickWeightedRarity(weights) {
  const total = weights.reduce((s, [, w]) => s + w, 0);
  let r = Math.random() * total;
  for (const [k, w] of weights) {
    r -= w;
    if (r <= 0) return k;
  }
  return weights[weights.length - 1][0];
}

const normName = (n) => String(n || "").trim().toLowerCase();

async function findOwnedByName(env, userId, playerName) {
  const target = normName(playerName);
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(String(userId)).all();
  let best = null;
  for (const r of res.results || []) {
    const card = getCardById(r.card_id, r.upgrade || 0);
    if (card && normName(card.name) === target) {
      if (!best || card.ovr > best.card.ovr) best = { ...r, card };
    }
  }
  return best;
}

async function getUserMaxedNames(env, userId) {
  const res = await env.DB.prepare(
    "SELECT card_id, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(String(userId)).all();
  const blocked = new Set();
  for (const r of res.results || []) {
    const c = getCardById(r.card_id, r.upgrade || 0);
    if (c && (c.ovr >= 99 || (r.upgrade || 0) >= 5)) blocked.add(normName(c.name));
  }
  return blocked;
}

function rollCard(pack, forceRarity = null, excludeIds = new Set(), blockedNames = new Set()) {
  const pool = allCards();
  const rar = forceRarity || pickWeightedRarity(pack.weights);
  const ok = (c) => !excludeIds.has(c.id) && !blockedNames.has(normName(c.name));
  let cand = pool.filter((c) =>
    c.rarity === rar &&
    c.ovr >= (pack.minOvr || 0) &&
    (!pack.roles || pack.roles.includes(c.role)) &&
    ok(c)
  );
  if (!cand.length) cand = pool.filter((c) => c.rarity === rar && ok(c));
  if (!cand.length) cand = pool.filter((c) => ok(c));
  if (!cand.length) cand = pool.filter((c) => !excludeIds.has(c.id));
  return cand[Math.floor(Math.random() * cand.length)] || pool[0];
}

function quickSellValue(pack, card) {
  const share = Math.round((pack.price * 0.6) / pack.count);
  return Math.max(RARITY_META[card.rarity]?.sell || 30, share);
}

async function getTradeableBench(env, userId) {
  const res = await env.DB.prepare(
    "SELECT * FROM club_cards WHERE user_id = ? AND xi_slot = 0 AND untradeable = 0 ORDER BY uid DESC"
  ).bind(userId).all();
  return (res.results || [])
    .map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade) }))
    .filter((x) => x.card)
    .sort((a, b) => b.card.ovr - a.card.ovr);
}

async function grantCardToUser(env, userId, cardId, baseUpgrade = 0) {
  const incoming = getCardById(cardId, baseUpgrade);
  const dup = await findOwnedByName(env, userId, incoming.name);

  if (dup) {
    if (incoming.ovr > dup.card.ovr) {
      const nextUpg = incoming.ovr >= 99 ? 0 : Math.min(5, Math.max(baseUpgrade, dup.upgrade));
      await env.DB.prepare("UPDATE club_cards SET card_id = ?, upgrade = ? WHERE uid = ?")
        .bind(cardId, nextUpg, dup.uid).run();
      return { status: "upgraded", card: getCardById(cardId, nextUpg), newUpg: nextUpg };
    }
    if (dup.card.ovr < 99 && dup.upgrade < 5) {
      const nextUpg = dup.upgrade + 1;
      await env.DB.prepare("UPDATE club_cards SET upgrade = ? WHERE uid = ?").bind(nextUpg, dup.uid).run();
      return { status: "upgraded", card: getCardById(dup.card_id, nextUpg), newUpg: nextUpg };
    }
    const sell = RARITY_META[incoming.rarity]?.sell || 50;
    await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(sell, userId).run();
    return { status: "maxed", card: incoming, refund: sell };
  }

  await env.DB.prepare("INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, ?, 0)")
    .bind(userId, cardId, baseUpgrade).run();
  return { status: "signed", card: incoming };
}

function shopCaption(user, tab) {
  const title = tab === 2 ? "ROLE &amp; SQUAD BUNDLES" : "CORE VAULT PACKS";
  const pity = user.pity || 0;
  return (
    `🏛️  <b>CRICKET CLUB VAULT  ·  ${title}</b>\n\n` +
    `🪙  <b>Wallet:</b>  <code>${(user.coins || 0).toLocaleString()}</code> Pitch Coins   ·   ✨  <b>Epic+ Pity:</b>  <code>${pity}/10</code>\n` +
    `<i>Select a pack below — Epic &amp; Icon pulls trigger a live Gold Walkout!</i>`
  );
}

function shopKb(uid, tab = 1) {
  if (tab === 2) {
    return {
      inline_keyboard: [
        [{ text: "🏏 Batting · 450 🪙", callback_data: `cs:buy:${uid}:bat` }, { text: "🎯 Bowling · 450 🪙", callback_data: `cs:buy:${uid}:bwl` }],
        [{ text: "📦 3x Bundle · 1,100 🪙", callback_data: `cs:buy:${uid}:bundle` }, { text: "📦 Core Vaults", callback_data: `cs:tab:${uid}:1` }],
        { text: "📜 Daily & Weekly Quests", callback_data: `cq:tab:${uid}:d` }
        [{ text: "ℹ️ Pack Odds & Pity", callback_data: `cs:odds:${uid}` }]
      ]
    };
  }
  return {
    inline_keyboard: [
      [{ text: "⚡ Starter · 200 🪙", callback_data: `cs:buy:${uid}:spark` }, { text: "💎 Premier · 650 🪙", callback_data: `cs:buy:${uid}:premier` }],
      [{ text: "👑 Icon · 1,600 🪙", callback_data: `cs:buy:${uid}:icon` }, { text: "🎯 Role & 3x Packs", callback_data: `cs:tab:${uid}:2` }],
      { text: "📜 Daily & Weekly Quests", callback_data: `cq:tab:${uid}:d` }
      [{ text: "ℹ️ Pack Odds & Pity", callback_data: `cs:odds:${uid}` }]
    ]
  };
}

async function buildDailyView(env, uid) {
  const u = await env.DB.prepare("SELECT * FROM club_users WHERE user_id = ?").bind(uid).first();
  const dk = dayKey();
  const boughtRes = await env.DB.prepare("SELECT slot FROM club_daily_buys WHERE day_key = ? AND user_id = ?").bind(dk, uid).all();
  const bought = new Set((boughtRes.results || []).map((r) => r.slot));
  const lineup = getDailyLineup(dk);

  const row1 = lineup.slice(0, 2).map((x) => ({
    text: bought.has(x.slot) ? `✅ ${x.card.name.split(" ").pop()} (Signed)` : `🌟 ${x.card.name.split(" ").pop()} · ${x.price} 🪙`,
    callback_data: `cs:dbuy:${uid}:${x.slot}`
  }));
  const c2 = lineup[2];
  const row2 = [
    { text: bought.has(c2.slot) ? `✅ ${c2.card.name.split(" ").pop()} (Signed)` : `👑 ${c2.card.name.split(" ").pop()} · ${c2.price} 🪙`, callback_data: `cs:dbuy:${uid}:${c2.slot}` },
    { text: "📦 Back to Vaults", callback_data: `cs:tab:${uid}:1` }
  ];
  const cap =
    `🌟  <b>DAILY SCOUTING DESK</b>  ·  <i>Resets in ${dailyTimeLeft()}</i>\n\n` +
    `🪙  <b>Wallet:</b>  <code>${(u?.coins || 0).toLocaleString()}</code> Pitch Coins\n` +
    `<i>Sign any featured star directly to your Bench (or +1 OVR if duplicate).</i>`;
  return { cap, kb: { inline_keyboard: [row1, row2] } };
}

async function buildMarketView(env, uid, page = 0) {
  const res = await env.DB.prepare("SELECT * FROM club_market ORDER BY created_at DESC").all();
  const all = res.results || [];
  const per = 4;
  const totalPages = Math.max(1, Math.ceil(all.length / per));
  const p = Math.max(0, Math.min(page, totalPages - 1));
  const slice = all.slice(p * per, p * per + per);

  const rows = [];
  for (let i = 0; i < slice.length; i += 2) {
    const a = slice[i], ca = getCardById(a.card_id, a.upgrade);
    const r = [{ text: `🛒 ${ca.name.split(" ").pop()} (${ca.ovr}) · ${a.price} 🪙`, callback_data: `cs:mbuy:${a.id}:${p}` }];
    if (slice[i + 1]) {
      const b = slice[i + 1], cb = getCardById(b.card_id, b.upgrade);
      r.push({ text: `🛒 ${cb.name.split(" ").pop()} (${cb.ovr}) · ${b.price} 🪙`, callback_data: `cs:mbuy:${b.id}:${p}` });
    }
    rows.push(r);
  }

  const nav = [];
  if (p > 0) nav.push({ text: "◀️ Prev", callback_data: `cs:mkt:${uid}:${p - 1}` });
  if (p < totalPages - 1) nav.push({ text: "Next ▶️", callback_data: `cs:mkt:${uid}:${p + 1}` });
  if (nav.length) rows.push(nav);

  rows.push([
    { text: "📤 List Player", callback_data: `cs:mlist:${uid}:0` },
    { text: "📋 My Listings", callback_data: `cs:mmy:${uid}` }
  ]);
  rows.push([
    { text: "🔄 Refresh", callback_data: `cs:mkt:${uid}:${p}` },
    { text: "📦 Club Vault", callback_data: `cs:tab:${uid}:1` }
  ]);

  const cap =
    `🏛️  <b>TRANSFER MARKET</b>  ·  <i>Page ${p + 1}/${totalPages}  (${all.length} Live)</i>\n\n` +
    `<i>Tap any listed player to sign instantly · 5% transfer fee on completed sales.</i>`;
  return { cap, kb: { inline_keyboard: rows }, page: p };
}

export async function showClubShop(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureShopSchema(env);
  const { user } = await ensureClubUser(env, userId, firstName);
  const png = cardPngUrl(origin, `/img/clubshop?v=shop&user=${encodeURIComponent(userId)}&tab=1&t=${Date.now()}`);
  const cap = shopCaption(user, 1);
  return sendCardPhoto(env, chatId, png, cap, shopKb(userId, 1), cap, replyToId);
}

export async function showClubMarket(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureShopSchema(env);
  await ensureClubUser(env, userId, firstName);
  const m = await buildMarketView(env, userId, 0);
  const png = cardPngUrl(origin, `/img/clubshop?v=market&p=0&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, m.cap, m.kb, m.cap, replyToId);
}

export async function startClubTrade(env, chatId, userId, firstName, msg) {
  await ensureShopSchema(env);
  const rep = msg.reply_to_message?.from;
  if (!rep || rep.is_bot || String(rep.id) === String(userId)) {
    return tg(env, "sendMessage", {
      chat_id: chatId, reply_to_message_id: msg.message_id, parse_mode: "HTML",
      text: `🤝  <b>CLUB BOARDROOM TRADE</b>\n\nReply to another manager's message with <code>/clubtrade</code> to propose a player swap.`
    });
  }

  const targetId = String(rep.id);
  const targetName = rep.first_name || "Manager";
  const { user: uFrom } = await ensureClubUser(env, userId, firstName);
  const { user: uTo } = await ensureClubUser(env, targetId, targetName);

  const myBench = await getTradeableBench(env, userId);
  const theirBench = await getTradeableBench(env, targetId);
  if (!myBench.length) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: "⚠️ You have no tradeable Bench players! (Starter XI cards are untradeable; pull players via /scout or /clubshop.)" });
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
    text:
      `🤝  <b>BOARDROOM TRADE  ·  STEP 1/3</b>\n\n` +
      `<b>${esc(uFrom.club_name)}</b>  ⇄  <b>${esc(uTo.club_name)}</b>\n\n` +
      `${esc(firstName)}, tap the <b>Bench player you want to offer</b>:`,
    reply_markup: { inline_keyboard: rows }
  });

  await env.DB.prepare(
    `INSERT INTO club_trades (id, chat_id, from_id, from_name, from_club, to_id, to_name, to_club, step, msg_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pick_from', ?, ?)`
  ).bind(tid, chatId, userId, firstName, uFrom.club_name, targetId, targetName, uTo.club_name, sent?.result?.message_id || 0, Date.now()).run();
}
async function sendTradeProposal(env, origin, chatId, tr, addCoins, oldMsgId = null) {
  await env.DB.prepare("UPDATE club_trades SET coins = ?, step = 'open' WHERE id = ?").bind(addCoins, tr.id).run();
  if (oldMsgId) {
    try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: oldMsgId }); } catch {}
  }
  const net = Math.round(addCoins * 0.95);
  const coinTxt = addCoins > 0 ? `  <i>(+${addCoins.toLocaleString()} 🪙 · ${net.toLocaleString()} net after 5% fee)</i>` : "";
  const cap =
    `🤝 <b>OFFICIAL TRADE PROPOSAL</b>\n\n` +
    `<b>${esc(tr.from_club)}</b>  ⇄  <b>${esc(tr.to_club)}</b>${coinTxt}\n` +
    `<i>${esc(tr.to_name)}, tap below to seal the transfer or walk away:</i>`;
  const kb = {
    inline_keyboard: [[
      { text: "✅ Seal Transfer", callback_data: `cs:tacc:${tr.id}` },
      { text: "❌ Walk Away", callback_data: `cs:tdec:${tr.id}` }
    ]]
  };
  const sent = await sendCardPhoto(env, chatId, cardPngUrl(origin, `/img/clubshop?v=trade&tid=${encodeURIComponent(tr.id)}&t=${Date.now()}`), cap, kb, cap);
  if (sent?.result?.message_id) {
    await env.DB.prepare("UPDATE club_trades SET msg_id = ? WHERE id = ?").bind(sent.result.message_id, tr.id).run();
  }
  return sent;
}

export async function handleTradeCustomReply(env, origin, msg) {
  const repId = msg.reply_to_message?.message_id;
  const raw = String(msg.text || "").trim();
  if (!repId || !/^\d+$/.test(raw)) return false;

  await ensureShopSchema(env);
  const uid = String(msg.from?.id || "");
  const chatId = String(msg.chat?.id || "");
  const tr = await env.DB.prepare(
    "SELECT * FROM club_trades WHERE msg_id = ? AND from_id = ? AND step = 'custom_coin'"
  ).bind(repId, uid).first();
  if (!tr) return false;

  const addCoins = parseInt(raw, 10);
  if (!Number.isFinite(addCoins) || addCoins < 0) return false;

  const uFrom = await env.DB.prepare("SELECT coins FROM club_users WHERE user_id = ?").bind(uid).first();
  if ((uFrom?.coins || 0) < addCoins) {
    await tg(env, "sendMessage", {
      chat_id: chatId,
      reply_to_message_id: msg.message_id,
      text: `⚠️ You only have ${(uFrom?.coins || 0).toLocaleString()} Pitch Coins! Reply again with a lower amount.`
    });
    return true;
  }

  await sendTradeProposal(env, origin, chatId, tr, addCoins, repId);
  return true;
}

export async function handleClubShopCallback(env, origin, cb) {
  await ensureShopSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const toast = (t, a = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: a });

  const swapMedia = (imgPath, caption, kb) => tg(env, "editMessageMedia", {
    chat_id: chatId, message_id: msgId,
    media: { type: "photo", media: cardPngUrl(origin, imgPath), caption, parse_mode: "HTML" },
    reply_markup: kb
  });

  // --- SHOP TABS & ODDS ---
  if (act === "tab") {
    const owner = parts[2], tab = parseInt(parts[3] || "1", 10);
    if (uid !== owner) return toast("That's another manager's vault! Type /clubshop for yours.", true);
    const { user } = await ensureClubUser(env, uid, name);
    await toast(tab === 2 ? "Role & Bundle Packs" : "Core Vaults");
    return swapMedia(`/img/clubshop?v=shop&user=${encodeURIComponent(uid)}&tab=${tab}&t=${Date.now()}`, shopCaption(user, tab), shopKb(uid, tab));
  }

  if (act === "odds") {
    return toast(
      "PACK ODDS (Pity: Epic+ on 10th):\n• Starter: 43% R · 12% E+\n• Bat/Bwl: 54% R · 24% E+\n• Premier: 64% R · 29% E · 7% I\n• 3x Bundle: 1 Rare+ Lock\n• Icon: 68% E · 32% I",
      true
    );
  }

  // --- PACK PURCHASE & LIVE WALKOUT ANIMATION ---
  if (act === "buy") {
    const owner = parts[2], pKey = parts[3];
    if (uid !== owner) return toast("Type /clubshop to open your own packs!", true);
    const pack = PACKS[pKey];
    if (!pack) return toast("Unknown pack!", true);

    const { user } = await ensureClubUser(env, uid, name);
    if ((user.coins || 0) < pack.price) {
      return toast(`Need ${pack.price} Pitch Coins! You have ${user.coins || 0} 🪙`, true);
    }

    const nextPity = (user.pity || 0) + 1;
    const forceEpicPlus = nextPity >= 10;
    const pulled = [];
    const used = new Set();
  const blockedNames = await getUserMaxedNames(env, uid);
  
    for (let i = 0; i < pack.count; i++) {
      let forced = null;
      if (i === 0 && forceEpicPlus) forced = Math.random() < 0.28 ? R_I : R_E;
      else if (pack.key === "bundle" && i === 0) forced = pickWeightedRarity([[R_R, 68], [R_E, 26], [R_I, 6]]);
          const c = rollCard(pack, forced, used, blockedNames);
    blockedNames.add(normName(c.name));
      used.add(c.id);
      pulled.push(c);
    }

    const gotTop = pulled.some((c) => c.rarity === R_E || c.rarity === R_I);
    const finalPity = gotTop ? 0 : nextPity;

    // Atomic coin deduction (blocks double-tap exploits)
    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ?, pity = ? WHERE user_id = ? AND coins >= ?")
      .bind(pack.price, finalPity, uid, pack.price).run();
    if (!pay.meta?.changes) return toast("Not enough Pitch Coins!", true);

    const pid = randId();
    await env.DB.prepare("INSERT INTO club_pack_pending (id, user_id, pack_key, cards_json, created_at) VALUES (?, ?, ?, ?, ?)")
      .bind(pid, uid, pKey, JSON.stringify(pulled.map((c) => c.id)), Date.now()).run();

    await toast(`Opening ${pack.name}...`);

    // 3-CARD BUNDLE REVEAL
    if (pack.count > 1) {
      const best = [...pulled].sort((a, b) => b.ovr - a.ovr)[0];
      await swapMedia(`/img/clubshop?v=walkout&step=1&cid=${encodeURIComponent(best.id)}&t=${Date.now()}`, `📦  <b>OPENING ${pack.name.toUpperCase()}...</b>\n<i>Scanning 3 player contracts...</i>`, { inline_keyboard: [] });
      await sleep(1250);

      const sellAll = pulled.reduce((s, c) => s + quickSellValue(pack, c), 0);
      const listTxt = pulled.map((c) => `• <b>${esc(c.name)}</b>  (${c.ovr} ${c.role} · ${RARITY_META[c.rarity]?.name})`).join("\n");
      const cap =
        `📦  <b>${pack.name.toUpperCase()} UNLOCKED!</b>${forceEpicPlus ? "  ✨ <i>PITY HIT!</i>" : ""}\n\n` +
        `${listTxt}\n\n` +
        `<i>Sign all 3 to your club (duplicates auto-upgrade +1 OVR) or Quick-Sell for 60% value.</i>`;
      const kb = {
        inline_keyboard: [
          [{ text: "✅ Sign / Upgrade All 3", callback_data: `cs:pkeep:${uid}:${pid}` }],
          [{ text: `💸 Quick-Sell All (+${sellAll} 🪙)`, callback_data: `cs:psell:${uid}:${pid}` }]
        ]
      };
      return swapMedia(`/img/clubshop?v=bundle&pid=${encodeURIComponent(pid)}&t=${Date.now()}`, cap, kb);
    }

    // SINGLE-CARD WALKOUT (3-Beat Gold Stadium Walkout for Epic/Icon, Snappy 2-Beat for Common/Rare)
    const c = pulled[0];
    const isBig = c.rarity === R_E || c.rarity === R_I;
    const rm = RARITY_META[c.rarity] || { name: "CARD", color: "#D4AF37" };

    if (isBig) {
      await swapMedia(`/img/clubshop?v=walkout&step=1&cid=${encodeURIComponent(c.id)}&t=${Date.now()}`, `✨  <b>WALKOUT DETECTED!</b>\n<i>${rm.name} aura lighting up the tunnel...</i>`, { inline_keyboard: [] });
      await sleep(1300);
    }
        await swapMedia(`/img/clubshop?v=walkout&step=2&cid=${encodeURIComponent(c.id)}&t=${Date.now()}`, `🏟️  <b>${esc(c.nat)}  ·  ${esc(c.role)}</b>\n<i>Stepping out onto the turf...</i>`, { inline_keyboard: [] });
    await sleep(1200);

        const dup = await findOwnedByName(env, uid, c.name);
    const qs = quickSellValue(pack, c);
    const keepLbl = dup
      ? (c.ovr > dup.card.ovr ? `⬆️ Promote to ${c.ovr} OVR` : `⚡ Upgrade (+1 OVR)`)
      : "✅ Sign to Bench";
    const cap =
      `${pack.ico}  <b>${esc(c.name.toUpperCase())}</b>  (${c.ovr} OVR · ${rm.name})${forceEpicPlus ? "\n✨  <i>10-Pack Pity Guaranteed Pull!</i>" : ""}\n\n` +
      `🏏 BAT <b>${c.bat}</b>   ·   ⚾ BWL <b>${c.bwl}</b>   ·   🔥 CLT <b>${c.clutch}</b>\n` +
      `<i>${esc(c.nat)} · ${esc(c.role)} · ${esc(c.edition)}</i>`;
    const kb = {
      inline_keyboard: [[
        { text: keepLbl, callback_data: `cs:pkeep:${uid}:${pid}` },
        { text: `💸 Quick-Sell (+${qs} 🪙)`, callback_data: `cs:psell:${uid}:${pid}` }
      ]]
    };
        const res = await swapMedia(`/img/clubcard?cid=${encodeURIComponent(c.id)}&t=${Date.now()}`, cap, kb);
    if (!res?.ok) {
      await new Promise((r) => setTimeout(r, 1500));
      const retry = await swapMedia(`/img/clubcard?cid=${encodeURIComponent(c.id)}&t=${Date.now()}`, cap, kb);
      if (!retry?.ok) {
        return tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption: cap, parse_mode: "HTML", reply_markup: kb });
      }
      return retry;
    }
    return res;
  }

  // --- KEEP OR QUICK-SELL PULLED PACK ---
  if (act === "pkeep" || act === "psell") {
    const owner = parts[2], pid = parts[3];
    if (uid !== owner) return toast("Not your pack!", true);
    const row = await env.DB.prepare("SELECT * FROM club_pack_pending WHERE id = ? AND user_id = ?").bind(pid, uid).first();
    if (!row) return toast("Already claimed!", true);
    const del = await env.DB.prepare("DELETE FROM club_pack_pending WHERE id = ? AND user_id = ?").bind(pid, uid).run();
    if (!del.meta?.changes) return toast("Already processed!");

    const pack = PACKS[row.pack_key] || PACKS.spark;
    const cids = JSON.parse(row.cards_json);
    const cards = cids.map((id) => getCardById(id)).filter(Boolean);
    const backKb = {
      inline_keyboard: [[
        { text: "📦 Open Another Pack", callback_data: `cs:tab:${uid}:${pack.tab}` },
        { text: "📋 View Bench", callback_data: `cb:bench:${uid}:0` }
      ]]
    };

    if (act === "psell") {
      const total = cards.reduce((s, c) => s + quickSellValue(pack, c), 0);
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(total, uid).run();
      await toast(`💸 Sold for +${total} Pitch Coins!`);
      return tg(env, "editMessageCaption", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML",
        caption: `💸  <b>QUICK-SOLD  ·  +${total} PITCH COINS</b>\n\n<i>Funds credited straight to your Club wallet.</i>`,
        reply_markup: backKb
      });
    }

    const lines = [];
    for (const c of cards) {
      const res = await grantCardToUser(env, uid, c.id, 0);
      if (res.status === "upgraded") lines.push(`⚡ <b>${esc(c.name)}</b> boosted to <b>+${res.newUpg} OVR</b>!`);
      else if (res.status === "maxed") lines.push(`🪙 <b>${esc(c.name)}</b> maxed — auto-sold for <b>+${res.refund} 🪙</b>`);
      else lines.push(`✅ <b>${esc(c.name)}</b> (${c.ovr} OVR) signed to Bench!`);
    }
    await toast("Signed to club!");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: `🏟️  <b>CONTRACT SIGNED</b>\n\n${lines.join("\n")}`,
      reply_markup: backKb
    });
  }

  // --- DAILY SCOUTING DESK ---
  if (act === "daily" || act === "dbuy") {
    return toast("Daily Desk has been replaced by Daily & Weekly Quests! Use /clubquests.", true);
  }


  // --- TRANSFER MARKET ---
  if (act === "mkt") {
    const page = parseInt(parts[3] || "0", 10);
    await ensureClubUser(env, uid, name);
    const m = await buildMarketView(env, uid, page);
    await toast("Transfer Market");
    return swapMedia(`/img/clubshop?v=market&p=${m.page}&t=${Date.now()}`, m.cap, m.kb);
  }

  if (act === "mlist") {
    const owner = parts[2], page = parseInt(parts[3] || "0", 10);
    if (uid !== owner) return toast("Type /clubmarket to list your own players!", true);
    const bench = await getTradeableBench(env, uid);
    if (!bench.length) return toast("No tradeable Bench players! (Starters are untradeable.)", true);

    const per = 6;
    const totalP = Math.max(1, Math.ceil(bench.length / per));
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
    if (p > 0) nav.push({ text: "◀️ Prev", callback_data: `cs:mlist:${uid}:${p - 1}` });
    if (p < totalP - 1) nav.push({ text: "Next ▶️", callback_data: `cs:mlist:${uid}:${p + 1}` });
    if (nav.length) rows.push(nav);
    rows.push([{ text: "🏛️ Back to Market", callback_data: `cs:mkt:${uid}:0` }]);

    await toast("Select player to list");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: `📤  <b>LIST A PLAYER  ·  STEP 1/2</b>\n\nTap any tradeable Bench player below to set their asking price:`,
      reply_markup: { inline_keyboard: rows }
    });
  }

  if (act === "mpr") {
    const owner = parts[2], cardUid = parseInt(parts[3], 10);
    if (uid !== owner) return toast("Not your menu!", true);
    const row = await env.DB.prepare("SELECT * FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0").bind(cardUid, uid).first();
    if (!row) return toast("Player no longer on tradeable bench!", true);
    const c = getCardById(row.card_id, row.upgrade);
    const band = PRICE_BANDS[c.rarity] || [150, 250, 350, 500];

    await toast("Select asking price");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption:
        `💰  <b>SET ASKING PRICE  ·  STEP 2/2</b>\n\n` +
        `Player: <b>${esc(c.name)}</b>  (${c.ovr} OVR · ${RARITY_META[c.rarity]?.name})\n` +
        `<i>Choose a price below (you receive 95% upon sale):</i>`,
      reply_markup: {
        inline_keyboard: [
          [{ text: `🪙 ${band[0]} Coins`, callback_data: `cs:mpost:${uid}:${cardUid}:${band[0]}` }, { text: `🪙 ${band[1]} Coins`, callback_data: `cs:mpost:${uid}:${cardUid}:${band[1]}` }],
          [{ text: `🪙 ${band[2]} Coins`, callback_data: `cs:mpost:${uid}:${cardUid}:${band[2]}` }, { text: `🪙 ${band[3]} Coins`, callback_data: `cs:mpost:${uid}:${cardUid}:${band[3]}` }],
          [{ text: "◀️ Back", callback_data: `cs:mlist:${uid}:0` }]
        ]
      }
    });
  }

  if (act === "mpost") {
    const owner = parts[2], cardUid = parseInt(parts[3], 10), price = parseInt(parts[4], 10);
    if (uid !== owner) return toast("Not your menu!", true);
    const { user } = await ensureClubUser(env, uid, name);
    const row = await env.DB.prepare("SELECT * FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0").bind(cardUid, uid).first();
    if (!row) return toast("Player unavailable!", true);

    const lock = await env.DB.prepare("UPDATE club_cards SET xi_slot = -1 WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0").bind(cardUid, uid).run();
    if (!lock.meta?.changes) return toast("Already listed!", true);

    const lid = randId();
    await env.DB.prepare(
      `INSERT INTO club_market (id, seller_id, seller_name, seller_club, card_uid, card_id, upgrade, price, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(lid, uid, name, user.club_name, cardUid, row.card_id, row.upgrade || 0, price, Date.now()).run();

    const c = getCardById(row.card_id, row.upgrade);
    await toast(`✅ Listed ${c.name} for ${price} Coins!`);
    const m = await buildMarketView(env, uid, 0);
    return swapMedia(`/img/clubshop?v=market&p=0&t=${Date.now()}`, m.cap, m.kb);
  }

  if (act === "mmy") {
    const owner = parts[2];
    if (uid !== owner) return toast("Type /clubmarket to manage your listings!", true);
    const res = await env.DB.prepare("SELECT * FROM club_market WHERE seller_id = ? ORDER BY created_at DESC").bind(uid).all();
    const mine = res.results || [];
    if (!mine.length) return toast("You have no active listings!", true);

    const rows = mine.slice(0, 6).map((x) => {
      const c = getCardById(x.card_id, x.upgrade);
      return [{ text: `❌ Cancel ${c.name} (${x.price} 🪙)`, callback_data: `cs:mcan:${uid}:${x.id}` }];
    });
    rows.push([{ text: "🏛️ Back to Market", callback_data: `cs:mkt:${uid}:0` }]);
    await toast("Your active listings");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: `📋  <b>YOUR ACTIVE LISTINGS (${mine.length})</b>\n\nTap any listing to cancel and return the player to your Bench:`,
      reply_markup: { inline_keyboard: rows }
    });
  }

  if (act === "mcan") {
    const owner = parts[2], lid = parts[3];
    if (uid !== owner) return toast("Not your listing!", true);
    const row = await env.DB.prepare("SELECT * FROM club_market WHERE id = ? AND seller_id = ?").bind(lid, uid).first();
    if (!row) return toast("Listing already sold or removed!", true);
    const del = await env.DB.prepare("DELETE FROM club_market WHERE id = ? AND seller_id = ?").bind(lid, uid).run();
    if (!del.meta?.changes) return toast("Already processed!");
    await env.DB.prepare("UPDATE club_cards SET xi_slot = 0 WHERE uid = ? AND user_id = ? AND xi_slot = -1").bind(row.card_uid, uid).run();
    await toast("Listing cancelled — player returned to Bench!");
    const m = await buildMarketView(env, uid, 0);
    return swapMedia(`/img/clubshop?v=market&p=0&t=${Date.now()}`, m.cap, m.kb);
  }

  if (act === "mbuy") {
    const lid = parts[2], page = parseInt(parts[3] || "0", 10);
    const { user: buyer } = await ensureClubUser(env, uid, name);
    const listing = await env.DB.prepare("SELECT * FROM club_market WHERE id = ?").bind(lid).first();
    if (!listing) return toast("Listing already sold!", true);
    if (listing.seller_id === uid) return toast("You can't buy your own listing! Use My Listings to cancel.", true);
    if ((buyer.coins || 0) < listing.price) return toast(`Need ${listing.price} Pitch Coins! You have ${buyer.coins || 0} 🪙`, true);

        const buyCard = getCardById(listing.card_id, listing.upgrade || 0);
    const dup = await findOwnedByName(env, uid, buyCard.name);
    if (dup && (dup.card.ovr >= 99 || dup.upgrade >= 5)) {
      return toast(`You already own a 99 OVR / maxed ${buyCard.name}!`, true);
    }

    const del = await env.DB.prepare("DELETE FROM club_market WHERE id = ?").bind(lid).run();
    if (!del.meta?.changes) return toast("Someone else just bought this player!", true);

    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?").bind(listing.price, uid, listing.price).run();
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
      stmts.push(env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(dup.uid));
      stmts.push(env.DB.prepare("DELETE FROM club_cards WHERE uid = ?").bind(listing.card_uid));
    } else {
      stmts.push(env.DB.prepare("UPDATE club_cards SET user_id = ?, xi_slot = 0, untradeable = 0 WHERE uid = ?").bind(uid, listing.card_uid));
    }
    await env.DB.batch(stmts);

    const card = getCardById(listing.card_id, listing.upgrade);
    await toast(`🤝 Signed ${card.name}!`);

    const m = await buildMarketView(env, uid, page);
    await swapMedia(`/img/clubshop?v=market&p=${m.page}&t=${Date.now()}`, m.cap, m.kb);

    const q = `v=deal&cid=${encodeURIComponent(card.id)}&u=${listing.upgrade || 0}&from=${encodeURIComponent(listing.seller_club)}&to=${encodeURIComponent(buyer.club_name)}&fee=${listing.price}&t=${Date.now()}`;
    const dealCap =
      `🤝  <b>DONE DEAL  ·  TRANSFER CONFIRMED</b>\n\n` +
      `⭐  <b>${esc(card.name)}</b>  (${card.ovr} OVR · ${card.role})\n` +
      `🏟️  <b>${esc(listing.seller_club)}</b>  ──▶  <b>${esc(buyer.club_name)}</b>\n` +
      `🪙  Fee: <b>${listing.price.toLocaleString()} Pitch Coins</b>  <i>(${esc(listing.seller_name)} received ${payout} 🪙)</i>`;
    return sendCardPhoto(env, chatId, cardPngUrl(origin, `/img/clubshop?${q}`), dealCap, null, dealCap);
  }

  // --- DIRECT MANAGER BOARDROOM TRADES ---
    if (act === "tf" || act === "tt" || act === "tc" || act === "tcus" || act === "tacc" || act === "tdec") {
    const tid = parts[2];
    const tr = await env.DB.prepare("SELECT * FROM club_trades WHERE id = ?").bind(tid).first();
    if (!tr) return toast("Trade expired or closed!", true);

    if (act === "tdec") {
      if (uid !== tr.from_id && uid !== tr.to_id) return toast("Only the two managers can cancel!", true);
      await env.DB.prepare("DELETE FROM club_trades WHERE id = ?").bind(tid).run();
      await toast("Trade cancelled");
      if (tr.step === "open") {
        return tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, parse_mode: "HTML", caption: `❌  <b>TRADE DECLINED</b>\n\n<i>Negotiations ended by ${esc(name)}.</i>`, reply_markup: { inline_keyboard: [] } });
      }
      return tg(env, "editMessageText", { chat_id: chatId, message_id: msgId, parse_mode: "HTML", text: `❌  Trade proposal cancelled by <b>${esc(name)}</b>.` });
    }

    if (act === "tf") {
      if (uid !== tr.from_id || tr.step !== "pick_from") return toast("Not your turn!", true);
      const fUid = parseInt(parts[3], 10);
      const theirBench = await getTradeableBench(env, tr.to_id);
      if (!theirBench.length) return toast("Opponent has no tradeable Bench players!", true);

      await env.DB.prepare("UPDATE club_trades SET from_uid = ?, step = 'pick_to' WHERE id = ?").bind(fUid, tid).run();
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
      await toast("Offered player locked!");
      return tg(env, "editMessageText", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML",
        text: `🤝  <b>BOARDROOM TRADE  ·  STEP 2/3</b>\n\nNow select the player you want from <b>${esc(tr.to_club)}</b>:`,
        reply_markup: { inline_keyboard: rows }
      });
    }

    if (act === "tt") {
      if (uid !== tr.from_id || tr.step !== "pick_to") return toast("Not your turn!", true);
      const tUid = parseInt(parts[3], 10);
      await env.DB.prepare("UPDATE club_trades SET to_uid = ?, step = 'pick_coin' WHERE id = ?").bind(tUid, tid).run();
      await toast("Target player locked!");
      return tg(env, "editMessageText", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML",
        text: `🤝  <b>BOARDROOM TRADE  ·  STEP 3/3</b>\n\nAdd optional Pitch Coins to sweeten the deal?`,
        reply_markup: {
                  inline_keyboard: [
          [{ text: "0 🪙 (Straight Swap)", callback_data: `cs:tc:${tid}:0` }, { text: "+100 🪙", callback_data: `cs:tc:${tid}:100` }],
          [{ text: "+250 🪙", callback_data: `cs:tc:${tid}:250` }, { text: "+500 🪙", callback_data: `cs:tc:${tid}:500` }],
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
        chat_id: chatId,
        message_id: msgId,
        parse_mode: "HTML",
        text:
          `✏️ <b>CUSTOM COIN OFFER · STEP 3/3</b>\n\n` +
          `Reply directly to this message with the exact number of Pitch Coins to add (e.g. <code>1500</code> or <code>0</code>).\n` +
          `<i>5% transfer fee applies on coin transfers.</i>`,
        reply_markup: {
          inline_keyboard: [[{ text: "❌ Cancel Trade", callback_data: `cs:tdec:${tid}` }]]
        }
      });
    }

    if (act === "tc") {
      if (uid !== tr.from_id || tr.step !== "pick_coin") return toast("Not your turn!", true);
      const addCoins = parseInt(parts[3] || "0", 10);
      const uFrom = await env.DB.prepare("SELECT coins FROM club_users WHERE user_id = ?").bind(tr.from_id).first();
      if ((uFrom?.coins || 0) < addCoins) return toast(`You only have ${uFrom?.coins || 0} Pitch Coins!`, true);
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
      if (blkTo && (blkTo.card.ovr >= 99 || blkTo.upgrade >= 5)) return toast(`${tr.to_name} already owns a maxed 99 ${cardFromObj.name}!`, true);
      if (blkFrom && (blkFrom.card.ovr >= 99 || blkFrom.upgrade >= 5)) return toast(`${tr.from_name} already owns a maxed 99 ${cardToObj.name}!`, true);

      if (tr.coins > 0) {
        const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?").bind(tr.coins, tr.from_id, tr.coins).run();
        if (!pay.meta?.changes) {
          await env.DB.prepare("DELETE FROM club_trades WHERE id = ?").bind(tid).run();
          return toast(`${tr.from_name} no longer has ${tr.coins} Pitch Coins!`, true);
        }
                const netCoins = Math.round(tr.coins * 0.95);
        await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(netCoins, tr.to_id).run();
      }

      const dupForTo = await env.DB.prepare("SELECT uid, upgrade FROM club_cards WHERE user_id = ? AND card_id = ? AND xi_slot >= 0").bind(tr.to_id, cFrom.card_id).first();
      const dupForFrom = await env.DB.prepare("SELECT uid, upgrade FROM club_cards WHERE user_id = ? AND card_id = ? AND xi_slot >= 0").bind(tr.from_id, cTo.card_id).first();

      const stmts = [];
      if (dupForTo && dupForTo.upgrade < 5) {
        stmts.push(env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(dupForTo.uid));
        stmts.push(env.DB.prepare("DELETE FROM club_cards WHERE uid = ?").bind(cFrom.uid));
      } else {
        stmts.push(env.DB.prepare("UPDATE club_cards SET user_id = ?, xi_slot = 0 WHERE uid = ?").bind(tr.to_id, cFrom.uid));
      }

      if (dupForFrom && dupForFrom.upgrade < 5) {
        stmts.push(env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(dupForFrom.uid));
        stmts.push(env.DB.prepare("DELETE FROM club_cards WHERE uid = ?").bind(cTo.uid));
      } else {
        stmts.push(env.DB.prepare("UPDATE club_cards SET user_id = ?, xi_slot = 0 WHERE uid = ?").bind(tr.from_id, cTo.uid));
      }
      await env.DB.batch(stmts);

      await toast("🤝 Official Swap Completed!");
      const doneCap =
        `✅  <b>OFFICIAL SWAP COMPLETED!</b>\n\n` +
                `<b>${esc(tr.from_club)}</b>  ⇄  <b>${esc(tr.to_club)}</b>${tr.coins ? `  <i>(+${tr.coins.toLocaleString()} 🪙 · ${Math.round(tr.coins * 0.95).toLocaleString()} net after 5% fee)</i>` : ""}\n` +
        `<i>Both players have joined their new clubs' benches.</i>`;
      return swapMedia(`/img/clubshop?v=trade&tid=${encodeURIComponent(tid)}&done=1&t=${Date.now()}`, doneCap, { inline_keyboard: [] });
    }
  }
}

function miniPortrait(img, card, x, y, size, clipId) {
  const init = card.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  const rm = RARITY_META[card.rarity] || { color: "#D4AF37" };
  if (img) {
    return `<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="12"/></clipPath>` +
           `<image href="${img}" x="${x}" y="${y}" width="${size}" height="${size}" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMin slice"/>` +
           `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="12" fill="none" stroke="${rm.color}" stroke-opacity="0.6" stroke-width="1.5"/>`;
  }
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="12" fill="#131724" stroke="${rm.color}" stroke-opacity="0.6" stroke-width="1.5"/>` +
         `<text x="${x + size / 2}" y="${y + size / 2 + 12}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${esc(init)}</text>`;
}

export async function renderClubShopSvg(env, params) {
  await ensureShopSchema(env);
  const v = params.get("v") || "shop";

  if (v === "shop") {
    const uid = params.get("user") || "";
    const tab = parseInt(params.get("tab") || "1", 10);
    const u = await env.DB.prepare("SELECT club_name, coins, pity FROM club_users WHERE user_id = ?").bind(uid).first();
    const list = tab === 2 ? [PACKS.bat, PACKS.bwl, PACKS.bundle] : [PACKS.spark, PACKS.premier, PACKS.icon];
    const pity = Math.min(10, u?.pity || 0);
    const pityW = Math.round((pity / 10) * 260);
    const cards = list.map((p, i) => {
      const bx = 40 + i * 246;
      return `<rect x="${bx}" y="114" width="228" height="256" rx="16" fill="#10131E" stroke="${p.col}" stroke-opacity="0.65" stroke-width="1.8"/>` +
        `<rect x="${bx + 18}" y="132" width="192" height="26" rx="13" fill="${p.col}" fill-opacity="0.16"/>` +
        `<text x="${bx + 114}" y="149" fill="${p.col}" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="1" text-anchor="middle">${esc(p.tag)}</text>` +
        `<text x="${bx + 114}" y="216" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" text-anchor="middle">${esc(p.name.toUpperCase())}</text>` +
        `<text x="${bx + 114}" y="246" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="middle">${p.count === 3 ? "3 PLAYER CONTRACTS" : "1 PLAYER CONTRACT"}</text>` +
        `<line x1="${bx + 26}" y1="274" x2="${bx + 202}" y2="274" stroke="${p.col}" stroke-opacity="0.28"/>` +
        `<rect x="${bx + 34}" y="294" width="160" height="48" rx="12" fill="${p.col}"/>` +
        `<text x="${bx + 114}" y="325" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="21" font-weight="900" text-anchor="middle">${p.price.toLocaleString()} COINS</text>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient><radialGradient id="gl" cx="50%" cy="10%" r="72%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.22"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient></defs><rect width="800" height="460" fill="url(#bg)"/><rect width="800" height="460" fill="url(#gl)"/><rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.5" stroke-width="1.6"/><text x="40" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">CRICKET CLUB  ·  ${tab === 2 ? "ROLE &amp; BUNDLE VAULTS" : "CORE VAULT PACKS"}</text><text x="40" y="88" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="28" font-weight="900">${esc((u?.club_name || "MY CLUB").toUpperCase())}</text><rect x="530" y="38" width="230" height="48" rx="12" fill="#131724" stroke="#D4AF37" stroke-opacity="0.6"/><text x="645" y="69" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">${(u?.coins || 0).toLocaleString()} COINS</text>${cards}<text x="40" y="416" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2">EPIC+ PITY COUNTER:  ${pity} / 10</text><rect x="300" y="404" width="260" height="12" rx="6" fill="#1E2230"/><rect x="300" y="404" width="${pityW}" height="12" rx="6" fill="#D4AF37"/><text x="760" y="416" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="end">60% QUICK-SELL GUARANTEE</text></svg>`;
  }

  if (v === "walkout") {
    const cid = params.get("cid") || "", step = parseInt(params.get("step") || "1", 10);
    const c = getCardById(cid) || allCards()[0], rm = RARITY_META[c.rarity] || { name: "CARD", color: "#D4AF37" };
    const mid = step === 1
      ? `<text x="300" y="370" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" letter-spacing="8" text-anchor="middle">${esc(rm.name.toUpperCase())} WALKOUT</text><text x="300" y="455" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="76" font-weight="900" letter-spacing="6" text-anchor="middle">${esc(c.nat.toUpperCase())}</text>`
      : `<text x="300" y="300" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" letter-spacing="6" text-anchor="middle">${esc(rm.name.toUpperCase())}  ·  ${esc(c.nat.toUpperCase())}</text><text x="300" y="420" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="96" font-weight="900" text-anchor="middle">${c.ovr}</text><text x="300" y="485" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="28" font-weight="900" letter-spacing="5" text-anchor="middle">${esc(c.role)}  ·  ${esc(c.edition.toUpperCase())}</text>`;
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="600" height="800" viewBox="0 0 600 800"><defs><radialGradient id="gl" cx="50%" cy="46%" r="60%"><stop offset="0%" stop-color="${rm.color}" stop-opacity="0.45"/><stop offset="100%" stop-color="#05060A" stop-opacity="1"/></radialGradient></defs><rect width="600" height="800" fill="url(#gl)"/><rect x="22" y="22" width="556" height="756" rx="20" fill="none" stroke="${rm.color}" stroke-opacity="0.7" stroke-width="2.5"/><polygon points="300,150 470,250 470,550 300,650 130,550 130,250" fill="none" stroke="${rm.color}" stroke-opacity="0.28" stroke-width="2"/>${mid}<text x="300" y="720" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="6" text-anchor="middle">PRIME PITCH VAULT</text></svg>`;
  }

  if (v === "bundle") {
    const pid = params.get("pid") || "";
    const row = await env.DB.prepare("SELECT cards_json FROM club_pack_pending WHERE id = ?").bind(pid).first();
    const cards = (row ? JSON.parse(row.cards_json) : allCards().slice(0, 3).map((x) => x.id)).map((id) => getCardById(id)).filter(Boolean);
    const photos = await Promise.all(cards.map((c) => fetchPlayerPhoto(c.name)));
    const items = cards.map((c, i) => {
      const bx = 40 + i * 246, rm = RARITY_META[c.rarity] || { name: "CARD", color: "#D4AF37" };
      return `<rect x="${bx}" y="96" width="228" height="320" rx="16" fill="#10131E" stroke="${rm.color}" stroke-opacity="0.7" stroke-width="1.8"/>${miniPortrait(photos[i], c, bx + 44, 118, 140, `bp${i}`)}<text x="${bx + 114}" y="294" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${c.ovr}</text><text x="${bx + 114}" y="326" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900" text-anchor="middle">${esc(c.name.slice(0, 17).toUpperCase())}</text><text x="${bx + 114}" y="352" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="middle">${esc(c.role)} · ${esc(c.nat)} · ${esc(rm.name)}</text><text x="${bx + 114}" y="388" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="middle">BAT ${c.bat} · BWL ${c.bwl} · CLT ${c.clutch}</text>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="460" fill="url(#bg)"/><rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.8"/><text x="400" y="64" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" letter-spacing="4" text-anchor="middle">SQUAD 3x BUNDLE  ·  CONTRACTS PULLED</text>${items}</svg>`;
  }

  if (v === "daily") {
    const uid = params.get("user") || "", dk = dayKey();
    const bought = new Set(((await env.DB.prepare("SELECT slot FROM club_daily_buys WHERE day_key = ? AND user_id = ?").bind(dk, uid).all()).results || []).map((r) => r.slot));
    const lineup = getDailyLineup(dk);
    const photos = await Promise.all(lineup.map((x) => fetchPlayerPhoto(x.card.name)));
    const items = lineup.map((x, i) => {
      const bx = 40 + i * 246, c = x.card, rm = RARITY_META[c.rarity] || { name: "CARD", color: "#D4AF37" };
      const stamp = bought.has(x.slot)
        ? `<rect x="${bx + 34}" y="356" width="160" height="38" rx="10" fill="#34D399" fill-opacity="0.2" stroke="#34D399"/><text x="${bx + 114}" y="381" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" letter-spacing="2" text-anchor="middle">SIGNED</text>`
        : `<rect x="${bx + 34}" y="356" width="160" height="38" rx="10" fill="#D4AF37"/><text x="${bx + 114}" y="381" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900" text-anchor="middle">${x.price.toLocaleString()} COINS</text>`;
      return `<rect x="${bx}" y="102" width="228" height="314" rx="16" fill="#10131E" stroke="${rm.color}" stroke-opacity="0.65" stroke-width="1.6"/><text x="${bx + 114}" y="128" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2" text-anchor="middle">${esc(x.label)}</text>${miniPortrait(photos[i], c, bx + 54, 140, 120, `dp${i}`)}<text x="${bx + 114}" y="290" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900" text-anchor="middle">${esc(c.name.slice(0, 17).toUpperCase())}</text><text x="${bx + 114}" y="314" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" text-anchor="middle">OVR ${c.ovr} · ${esc(c.role)} (${esc(c.nat)})</text><text x="${bx + 114}" y="338" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="middle">BAT ${c.bat} · BWL ${c.bwl} · CLT ${c.clutch}</text>${stamp}`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="460" fill="url(#bg)"/><rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/><text x="40" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">DAILY SCOUTING DESK  ·  24H WINDOW</text><text x="760" y="56" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="2" text-anchor="end">CLOSES IN ${esc(dailyTimeLeft())}</text><line x1="40" y1="76" x2="760" y2="76" stroke="#D4AF37" stroke-opacity="0.25"/>${items}</svg>`;
  }

  if (v === "market") {
    const p = parseInt(params.get("p") || "0", 10);
    const all = (await env.DB.prepare("SELECT * FROM club_market ORDER BY created_at DESC").all()).results || [];
    const slice = all.slice(p * 4, p * 4 + 4);
    const rowsSvg = slice.length ? slice.map((x, i) => {
      const c = getCardById(x.card_id, x.upgrade), rm = RARITY_META[c.rarity] || { name: "CARD", color: "#D4AF37" }, ry = 104 + i * 84;
      return `<rect x="40" y="${ry}" width="720" height="72" rx="12" fill="#10131E" stroke="${rm.color}" stroke-opacity="0.45" stroke-width="1.4"/><rect x="56" y="${ry + 14}" width="64" height="44" rx="10" fill="${rm.color}" fill-opacity="0.18" stroke="${rm.color}" stroke-opacity="0.7"/><text x="88" y="${ry + 43}" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">${c.ovr}</text><text x="140" y="${ry + 33}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900">${esc(c.name.toUpperCase())}${x.upgrade ? ` (+${x.upgrade})` : ""}</text><text x="140" y="${ry + 55}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800">${esc(c.role)} · ${esc(c.nat)} · BAT ${c.bat}/BWL ${c.bwl} · FROM ${esc(x.seller_club.toUpperCase())}</text><rect x="610" y="${ry + 16}" width="134" height="40" rx="10" fill="#D4AF37"/><text x="677" y="${ry + 42}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${x.price.toLocaleString()} 🪙</text>`;
    }).join("") : `<rect x="40" y="160" width="720" height="160" rx="16" fill="#10131E" stroke="#D4AF37" stroke-opacity="0.25"/><text x="400" y="232" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">TRANSFER MARKET IS OPEN</text><text x="400" y="268" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="700" text-anchor="middle">No players listed yet — tap List Player below to set the market!</text>`;
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="480" fill="url(#bg)"/><rect x="16" y="16" width="768" height="448" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/><text x="40" y="58" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="3">CRICKET CLUB  ·  LIVE TRANSFER MARKET</text><text x="760" y="58" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="2" text-anchor="end">${all.length} ACTIVE LISTINGS</text><line x1="40" y1="78" x2="760" y2="78" stroke="#D4AF37" stroke-opacity="0.28"/>${rowsSvg}</svg>`;
  }

  if (v === "deal") {
    const c = getCardById(params.get("cid") || "", parseInt(params.get("u") || "0", 10)) || allCards()[0];
    const fromClub = params.get("from") || "CLUB A", toClub = params.get("to") || "CLUB B", fee = parseInt(params.get("fee") || "0", 10);
    const img = await fetchPlayerPhoto(c.name);
        return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="360" viewBox="0 0 800 360"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient><radialGradient id="gl" cx="25%" cy="50%" r="65%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.26"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient></defs><rect width="800" height="360" fill="url(#bg)"/><rect width="800" height="360" fill="url(#gl)"/><rect x="18" y="18" width="764" height="324" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.65" stroke-width="2"/>${miniPortrait(img, c, 48, 86, 188, "dealp")}<text x="272" y="84" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" letter-spacing="4">DONE DEAL  ·  TRANSFER CONFIRMED</text><text x="272" y="144" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900">${esc(c.name.toUpperCase())}</text><text x="272" y="182" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900">OVR ${c.ovr}  ·  ${esc(c.role)}  ·  ${esc(c.nat)}</text><rect x="272" y="206" width="474" height="54" rx="12" fill="#10131E" stroke="#D4AF37" stroke-opacity="0.4"/><text x="509" y="240" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${esc(fromClub.slice(0, 16).toUpperCase())}   --&gt;   ${esc(toClub.slice(0, 16).toUpperCase())}</text><text x="272" y="300" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800">TRANSFER FEE:  </text><text x="415" y="300" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900">${fee.toLocaleString()} PITCH COINS</text></svg>`;
  }

  if (v === "trade") {
    const tid = params.get("tid") || "", done = params.get("done") === "1";
    const tr = await env.DB.prepare("SELECT * FROM club_trades WHERE id = ?").bind(tid).first();
    if (!tr) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="420"><rect width="800" height="420" fill="#07080C"/></svg>`;
    const rA = await env.DB.prepare("SELECT card_id, upgrade FROM club_cards WHERE uid = ?").bind(tr.from_uid).first();
    const rB = await env.DB.prepare("SELECT card_id, upgrade FROM club_cards WHERE uid = ?").bind(tr.to_uid).first();
    const cA = rA ? getCardById(rA.card_id, rA.upgrade) : allCards()[0], cB = rB ? getCardById(rB.card_id, rB.upgrade) : allCards()[1];
    const [imgA, imgB] = await Promise.all([fetchPlayerPhoto(cA.name), fetchPlayerPhoto(cB.name)]);
    const banner = done
      ? `<rect x="230" y="348" width="340" height="44" rx="12" fill="#34D399"/><text x="400" y="376" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900" letter-spacing="2" text-anchor="middle">OFFICIAL SWAP COMPLETED</text>`
      : `<text x="400" y="378" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" letter-spacing="2" text-anchor="middle">AWAITING ${esc(tr.to_club.toUpperCase())} CONFIRMATION</text>`;
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="420" viewBox="0 0 800 420"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="420" fill="url(#bg)"/><rect x="16" y="16" width="768" height="388" rx="18" fill="none" stroke="${done ? "#34D399" : "#D4AF37"}" stroke-opacity="0.6" stroke-width="2"/><text x="400" y="58" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" letter-spacing="4" text-anchor="middle">BOARDROOM TRANSFER SWAP</text><rect x="42" y="84" width="308" height="244" rx="16" fill="#10131E" stroke="#38BDF8" stroke-opacity="0.45"/><text x="196" y="110" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">${esc(tr.from_club.slice(0, 18).toUpperCase())} OFFERS</text>${miniPortrait(imgA, cA, 136, 122, 120, "ta")}<text x="196" y="272" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${esc(cA.name.slice(0, 18).toUpperCase())}</text><text x="196" y="296" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="middle">OVR ${cA.ovr} · ${esc(cA.role)}${tr.coins ? ` + ${tr.coins} COINS` : ""}</text><circle cx="400" cy="206" r="28" fill="#131724" stroke="#D4AF37" stroke-width="2"/><text x="400" y="214" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" text-anchor="middle">&lt;-&gt;</text><rect x="450" y="84" width="308" height="244" rx="16" fill="#10131E" stroke="#34D399" stroke-opacity="0.45"/><text x="604" y="110" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">${esc(tr.to_club.slice(0, 18).toUpperCase())} SENDS</text>${miniPortrait(imgB, cB, 544, 122, 120, "tb")}<text x="604" y="272" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${esc(cB.name.slice(0, 18).toUpperCase())}</text><text x="604" y="296" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="middle">OVR ${cB.ovr} · ${esc(cB.role)}</text>${banner}</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460"><rect width="800" height="460" fill="#07080C"/></svg>`;
        }
                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     
// =========================================================================
// WORLDWIDE OPTION B SANITIZER (Strictly 1 Edition Per Player Name in XI)
// =========================================================================
const _normPlayerName = (n) => String(n || "").trim().toLowerCase();

export async function sanitizeUserXi(env, userId) {
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(String(userId)).all();
  const rows = (res.results || [])
    .map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade || 0) }))
    .filter((x) => x.card);

  const xi = rows.filter((r) => r.xi_slot >= 1 && r.xi_slot <= 11).sort((a, b) => a.xi_slot - b.xi_slot);
  const bench = rows.filter((r) => r.xi_slot === 0);

  const byName = new Map();
  for (const r of xi) {
    const k = _normPlayerName(r.card.name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(r);
  }

  const statSum = (c) => (c.bat || 0) + (c.bwl || 0) + (c.clutch || 0);
  const demote = [];
  const keptNames = new Set();

  for (const [k, group] of byName.entries()) {
    keptNames.add(k);
    if (group.length > 1) {
      group.sort((a, b) =>
        b.card.ovr - a.card.ovr ||
        statSum(b.card) - statSum(a.card) ||
        a.xi_slot - b.xi_slot
      );
      for (let i = 1; i < group.length; i++) demote.push(group[i]);
    }
  }

  if (!demote.length) return 0;

  const stmts = [];
  const freedSlots = [];
  for (const d of demote) {
    freedSlots.push(d.xi_slot);
    stmts.push(env.DB.prepare("UPDATE club_cards SET xi_slot = 0 WHERE uid = ?").bind(d.uid));
  }

  bench.sort((a, b) => b.card.ovr - a.card.ovr || statSum(b.card) - statSum(a.card));
  const usedBench = new Set();
  for (const slot of freedSlots) {
    const rep = bench.find((b) => !usedBench.has(b.uid) && !keptNames.has(_normPlayerName(b.card.name)));
    if (rep) {
      usedBench.add(rep.uid);
      keptNames.add(_normPlayerName(rep.card.name));
      stmts.push(env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE uid = ?").bind(slot, rep.uid));
    }
  }

  if (stmts.length) await env.DB.batch(stmts);
  return demote.length;
}

export async function sanitizeAllClubsXi(env) {
  const res = await env.DB.prepare("SELECT DISTINCT user_id FROM club_cards WHERE xi_slot > 0").all();
  let fixedClubs = 0, movedCards = 0;
  for (const r of res.results || []) {
    const moved = await sanitizeUserXi(env, r.user_id);
    if (moved > 0) { fixedClubs++; movedCards += moved; }
  }
  return { fixedClubs, movedCards };
}
