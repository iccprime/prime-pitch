import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { CLUB_POOL, RARITY_META, getCardById, pickRandomCard, unpackCard } from "./club_pool.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const SCOUT_MS = 60 * 60 * 1000;

export const CLUB_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_users (
    user_id TEXT PRIMARY KEY, name TEXT, club_name TEXT,
    coins INTEGER DEFAULT 200, daily_streak INTEGER DEFAULT 0,
    last_daily INTEGER DEFAULT 0, last_scout INTEGER DEFAULT 0,
    wins INTEGER DEFAULT 0, losses INTEGER DEFAULT 0, created_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS club_cards (
    uid INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT, card_id TEXT,
    xi_slot INTEGER DEFAULT 0, upgrade INTEGER DEFAULT 0, untradeable INTEGER DEFAULT 0,
    runs INTEGER DEFAULT 0, wickets INTEGER DEFAULT 0, matches INTEGER DEFAULT 0, potm INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS club_scouts (
    user_id TEXT PRIMARY KEY, card_id TEXT, msg_id INTEGER, created_at INTEGER
  )`
];

function fmtTime(ms) {
  const s = Math.max(1, Math.ceil(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h > 0 ? `${h}h ${m}m` : `${m}m ${s % 60}s`;
}

async function delMsg(env, chatId, msgId) {
  if (!msgId) return;
  try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: msgId }); } catch {}
}

function pickUnique(pool, count, used) {
  const avail = pool.filter((x) => !used.has(x[0]));
  const out = [];
  for (let i = 0; i < count && avail.length; i++) {
    const idx = Math.floor(Math.random() * avail.length);
    const [picked] = avail.splice(idx, 1);
    used.add(picked[0]);
    out.push(picked[0]);
  }
  return out;
}

export async function ensureClubUser(env, userId, firstName) {
  let u = await env.DB.prepare("SELECT * FROM club_users WHERE user_id = ?").bind(userId).first();
  if (u) return { user: u, isNew: false };

  const clubName = `${String(firstName || "Player").slice(0, 14)} XI`;
  await env.DB.prepare(
    `INSERT OR IGNORE INTO club_users (user_id, name, club_name, coins, created_at) VALUES (?, ?, ?, 200, ?)`
  ).bind(userId, firstName || "Player", clubName, Date.now()).run();

  // Deal Instant Starter XI: 1 Rare Captain + 10 Commons (4 BAT, 1 WK, 2 AR, 4 BWL)
  const used = new Set();
  const capPool = CLUB_POOL.filter((x) => x[8] === "R" && (x[3] === "BAT" || x[3] === "AR"));
  const cap = pickUnique(capPool, 1, used);
  const cPool = CLUB_POOL.filter((x) => x[8] === "C");
  const starterIds = [
    ...cap,
    ...pickUnique(cPool.filter((x) => x[3] === "BAT"), 3, used),
    ...pickUnique(cPool.filter((x) => x[3] === "WK"), 1, used),
    ...pickUnique(cPool.filter((x) => x[3] === "AR"), 2, used),
    ...pickUnique(cPool.filter((x) => x[3] === "BWL"), 4, used)
  ];

  const stmts = starterIds.slice(0, 11).map((cid, i) =>
    env.DB.prepare(`INSERT INTO club_cards (user_id, card_id, xi_slot, untradeable) VALUES (?, ?, ?, 1)`)
      .bind(userId, cid, i + 1)
  );
  if (stmts.length) await env.DB.batch(stmts);

  u = await env.DB.prepare("SELECT * FROM club_users WHERE user_id = ?").bind(userId).first();
  return { user: u, isNew: true };
}

async function getUserCards(env, userId) {
  const res = await env.DB.prepare("SELECT * FROM club_cards WHERE user_id = ? ORDER BY xi_slot ASC, uid DESC")
    .bind(userId).all();
  return (res.results || []).map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade) })).filter((x) => x.card);
}

export async function showClubHub(env, origin, chatId, userId, firstName, replyToId = null) {
  const { user, isNew } = await ensureClubUser(env, userId, firstName);
  const cards = await getUserCards(env, userId);
  const xi = cards.filter((c) => c.xi_slot > 0);
  const avgOvr = xi.length ? Math.round(xi.reduce((s, c) => s + c.card.ovr, 0) / xi.length) : 0;

  const welcome = isNew
    ? `🎉 <b>WELCOME TO CRICKET CLUB!</b>\n<i>Starter XI (11 Players) &amp; 200 Pitch Coins unlocked!</i>\n\n`
    : "";

  const caption =
    `${welcome}👑  <b>${esc(user.club_name.toUpperCase())}</b>\n\n` +
    `<blockquote>🪙  <b>Pitch Coins:</b>  <code>${user.coins.toLocaleString()}</code>\n` +
    `⭐  <b>Playing XI OVR:</b>  <code>${avgOvr}</code>   ·   <b>Squad:</b>  <code>${cards.length}</code>\n` +
    `🏆  <b>Record:</b>  <code>${user.wins}W – ${user.losses}L</code></blockquote>\n\n` +
    `<i>Select an action below or tap Commands:</i>`;

  const kb = {
    inline_keyboard: [
      [
        { text: "🔭 Scout Player (1h)", callback_data: `cb:scout:${userId}` },
        { text: "🎁 Daily Coins", callback_data: `cb:daily:${userId}` }
      ],
      [
        { text: "🖼️ My Playing XI", callback_data: `cb:xi:${userId}` },
        { text: "📋 Bench & Swap", callback_data: `cb:bench:${userId}:0` }
      ],
      [
        { text: "⚡ Auto-Best XI", callback_data: `cb:auto:${userId}` },
        { text: "📖 Commands", callback_data: `cb:help:${userId}` }
      ]
    ]
  };

  const png = cardPngUrl(origin, `/img/clubhub?user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, caption, kb, caption, replyToId);
}

export async function claimDaily(env, chatId, userId, firstName, replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const now = Date.now();
  const diff = now - (user.last_daily || 0);
  if (diff < DAY_MS) {
    return tg(env, "sendMessage", {
      chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
      text: `⏳ <b>Daily already claimed!</b>\nCome back in <b>${fmtTime(DAY_MS - diff)}</b>.`
    });
  }

  const streak = diff < DAY_MS * 2 ? Math.min(7, (user.daily_streak || 0) + 1) : 1;
  const reward = 100 + streak * 25;
  await env.DB.prepare("UPDATE club_users SET coins = coins + ?, daily_streak = ?, last_daily = ? WHERE user_id = ?")
    .bind(reward, streak, now, userId).run();

  return tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text:
      `🎁 <b>DAILY REWARD CLAIMED!</b>\n\n` +
      `<blockquote>🪙 Earned: <b>+${reward} Pitch Coins</b>\n` +
      `🔥 Streak: <b>Day ${streak}/7</b>\n` +
      `💰 New Balance: <b>${(user.coins + reward).toLocaleString()} 🪙</b></blockquote>`
  });
}

export async function runScout(env, origin, chatId, userId, firstName, replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const now = Date.now();
  const diff = now - (user.last_scout || 0);
  if (diff < SCOUT_MS) {
    return tg(env, "sendMessage", {
      chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
      text: `🔭 <b>Scouts are resting!</b>\nNext free player in <b>${fmtTime(SCOUT_MS - diff)}</b>.`
    });
  }

  const prev = await env.DB.prepare("SELECT msg_id FROM club_scouts WHERE user_id = ?").bind(userId).first();
  if (prev?.msg_id) await delMsg(env, chatId, prev.msg_id);

  const card = pickRandomCard();
  const rm = RARITY_META[card.rarity];
  await env.DB.prepare("UPDATE club_users SET last_scout = ? WHERE user_id = ?").bind(now, userId).run();

  const png = cardPngUrl(origin, `/img/clubcard?cid=${encodeURIComponent(card.id)}&t=${now}`);
  const caption =
    `🔭 <b>TALENT SCOUT REPORT</b>  •  <i>${esc(user.club_name)}</i>\n\n` +
    `<b>${esc(card.name)}</b>  (${card.nat} · ${card.role})\n` +
    `<blockquote>⭐ OVR: <b>${card.ovr}</b>  ·  <b>${rm.name}</b>\n` +
    `🏏 BAT ${card.bat}  |  ⚾ BWL ${card.bwl}  |  🔥 CLUTCH ${card.clutch}</blockquote>\n\n` +
    `<i>Sign to your club or release for instant Pitch Coins:</i>`;

  const kb = {
    inline_keyboard: [[
      { text: "✍️ Sign to Club", callback_data: `cb:sign:${userId}` },
      { text: `💸 Release (+${rm.sell} 🪙)`, callback_data: `cb:rel:${userId}` }
    ]]
  };

  const sent = await sendCardPhoto(env, chatId, png, caption, kb, caption, replyToId);
  await env.DB.prepare("INSERT OR REPLACE INTO club_scouts (user_id, card_id, msg_id, created_at) VALUES (?, ?, ?, ?)")
    .bind(userId, card.id, sent?.result?.message_id || 0, now).run();
}

export async function showXiCard(env, origin, chatId, userId, firstName, replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const png = cardPngUrl(origin, `/img/clubxi?user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  const caption = `🖼️ <b>${esc(user.club_name)}  •  PLAYING XI</b>\n<i>Tap Bench &amp; Swap below to make changes.</i>`;
  const kb = {
    inline_keyboard: [[
      { text: "📋 Bench & Swap", callback_data: `cb:bench:${userId}:0` },
      { text: "⚡ Auto-Best XI", callback_data: `cb:auto:${userId}` }
    ]]
  };
  return sendCardPhoto(env, chatId, png, caption, kb, caption, replyToId);
}

async function renderBenchView(env, userId, page = 0) {
  const cards = await getUserCards(env, userId);
  const bench = cards.filter((c) => c.xi_slot === 0).sort((a, b) => b.card.ovr - a.card.ovr);
  const perPage = 6;
  const totalPages = Math.max(1, Math.ceil(bench.length / perPage));
  const p = Math.max(0, Math.min(page, totalPages - 1));
  const slice = bench.slice(p * perPage, p * perPage + perPage);

  if (!bench.length) {
    return {
      text: `📋 <b>CLUB BENCH (0 Players)</b>\n\n<i>Your bench is empty! Use /scout every hour to sign new players.</i>`,
      kb: { inline_keyboard: [[{ text: "🔭 Scout Player", callback_data: `cb:scout:${userId}` }]] }
    };
  }

  const lines = slice.map((x) =>
    `• <b>${esc(x.card.name)}</b> (${x.card.role}) — <b>${x.card.ovr} OVR</b>${x.upgrade ? ` <i>+${x.upgrade}</i>` : ""}`
  ).join("\n");

  const rows = slice.map((x) => [{
    text: `🔄 Sub In: ${x.card.name} (${x.card.ovr} ${x.card.role})`,
    callback_data: `cb:pick:${userId}:${x.uid}`
  }]);

  const nav = [];
  if (p > 0) nav.push({ text: "◀️ Prev", callback_data: `cb:bench:${userId}:${p - 1}` });
  if (p < totalPages - 1) nav.push({ text: "Next ▶️", callback_data: `cb:bench:${userId}:${p + 1}` });
  if (nav.length) rows.push(nav);
  rows.push([{ text: "🖼️ View Playing XI", callback_data: `cb:xi:${userId}` }]);

  return {
    text: `📋 <b>CLUB BENCH</b>  <i>(Page ${p + 1}/${totalPages} · ${bench.length} Reserves)</i>\n\n<blockquote>${lines}</blockquote>\n\n<i>Tap any player below to sub them into your Playing XI:</i>`,
    kb: { inline_keyboard: rows }
  };
}

export async function showBench(env, chatId, userId, firstName, replyToId = null) {
  await ensureClubUser(env, userId, firstName);
  const v = await renderBenchView(env, userId, 0);
  return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML", text: v.text, reply_markup: v.kb });
}

export async function autoSetXi(env, chatId, userId, firstName) {
  await ensureClubUser(env, userId, firstName);
  const cards = await getUserCards(env, userId);
  const sorted = [...cards].sort((a, b) => b.card.ovr - a.card.ovr);
  const picked = [];
  const take = (fn, n) => {
    for (const c of sorted) {
      if (picked.length >= 11 || n <= 0) break;
      if (!picked.includes(c) && fn(c)) { picked.push(c); n--; }
    }
  };
  take((c) => c.card.role === "WK", 1);
  take((c) => c.card.role === "BWL", 4);
  take((c) => c.card.role === "AR", 2);
  take(() => true, 11 - picked.length);

  const orderRank = { BAT: 1, WK: 2, AR: 3, BWL: 4 };
  picked.sort((a, b) => (orderRank[a.card.role] - orderRank[b.card.role]) || (b.card.ovr - a.card.ovr));

  const stmts = [env.DB.prepare("UPDATE club_cards SET xi_slot = 0 WHERE user_id = ?").bind(userId)];
  picked.forEach((c, i) => {
    stmts.push(env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE uid = ? AND user_id = ?").bind(i + 1, c.uid, userId));
  });
  await env.DB.batch(stmts);
}

export async function renameClub(env, chatId, userId, firstName, rawName, replyToId = null) {
  await ensureClubUser(env, userId, firstName);
  const clean = String(rawName || "").trim().slice(0, 24);
  if (clean.length < 3) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "Usage: /rename Your Club Name (3–24 chars)" });
  }
  await env.DB.prepare("UPDATE club_users SET club_name = ? WHERE user_id = ?").bind(clean, userId).run();
  return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML", text: `✅ Club renamed to <b>${esc(clean)}</b>!` });
}

export function clubHelpText() {
  return (
    `📖 <b>CRICKET CLUB  •  COMMANDS</b>\n\n` +
    `<blockquote>• /club — Main Club Hub &amp; Wallet\n` +
    `• /daily — Claim 24h Streak Pitch Coins\n` +
    `• /scout — Free Random Player every 1 hour\n` +
    `• /xi — View Luxury Playing XI Graphic\n` +
    `• /bench — View Reserves &amp; 2-Tap Swap\n` +
    `• /autoset — Auto-pick your strongest XI\n` +
    `• /rename &lt;name&gt; — Rename your Club</blockquote>`
  );
}

export async function handleClubCallback(env, origin, cb) {
  const parts = (cb.data || "").split(":");
  const action = parts[1];
  const ownerId = parts[2];
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Player";
  const toast = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (uid !== ownerId) return toast("⛔ That's another player's club menu! Type /club for yours.", true);

  if (action === "daily") { await toast("Checking daily..."); return claimDaily(env, chatId, uid, name); }
  if (action === "scout") { await toast("Scouting..."); return runScout(env, origin, chatId, uid, name); }
  if (action === "xi") { await toast("Loading Playing XI..."); return showXiCard(env, origin, chatId, uid, name); }
  if (action === "help") {
    await toast("Commands");
    return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: clubHelpText() });
  }
  if (action === "auto") {
    await autoSetXi(env, chatId, uid, name);
    await toast("⚡ Strongest XI auto-selected!");
    return showXiCard(env, origin, chatId, uid, name);
  }

  if (action === "bench") {
    const page = parseInt(parts[3] || "0", 10);
    await toast("Loading bench...");
    const v = await renderBenchView(env, uid, page);
    return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: v.text, reply_markup: v.kb });
  }

  if (action === "pick") {
    const benchUid = parseInt(parts[3], 10);
    const cards = await getUserCards(env, uid);
    const target = cards.find((c) => c.uid === benchUid && c.xi_slot === 0);
    if (!target) return toast("Player already in XI!", true);

    const xi = cards.filter((c) => c.xi_slot > 0).sort((a, b) => a.xi_slot - b.xi_slot);
    const rows = [];
    for (let i = 0; i < xi.length; i += 2) {
      const r = [{ text: `${xi[i].xi_slot}. ${xi[i].card.name} (${xi[i].card.ovr})`, callback_data: `cb:swp:${uid}:${benchUid}:${xi[i].xi_slot}` }];
      if (xi[i + 1]) r.push({ text: `${xi[i + 1].xi_slot}. ${xi[i + 1].card.name} (${xi[i + 1].card.ovr})`, callback_data: `cb:swp:${uid}:${benchUid}:${xi[i + 1].xi_slot}` });
      rows.push(r);
    }
    await toast("Pick who leaves the XI");
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      text: `🔄 <b>SUBBING IN: ${esc(target.card.name)} (${target.card.ovr} ${target.card.role})</b>\n\nTap the Playing XI player to replace:`,
      reply_markup: { inline_keyboard: rows }
    });
  }

  if (action === "swp") {
    const benchUid = parseInt(parts[3], 10);
    const slot = parseInt(parts[4], 10);
    await env.DB.batch([
      env.DB.prepare("UPDATE club_cards SET xi_slot = 0 WHERE user_id = ? AND xi_slot = ?").bind(uid, slot),
      env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE user_id = ? AND uid = ?").bind(slot, uid, benchUid)
    ]);
    await toast("✅ Swapped into Playing XI!");
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      text: `✅ <b>Playing XI Updated!</b> (Slot #${slot})`,
      reply_markup: { inline_keyboard: [[{ text: "🖼️ View Updated XI", callback_data: `cb:xi:${uid}` }, { text: "📋 Back to Bench", callback_data: `cb:bench:${uid}:0` }]] }
    });
  }

  if (action === "sign" || action === "rel") {
    const sc = await env.DB.prepare("SELECT * FROM club_scouts WHERE user_id = ?").bind(uid).first();
    if (!sc) return toast("Already claimed!", true);
    const del = await env.DB.prepare("DELETE FROM club_scouts WHERE user_id = ?").bind(uid).run();
    if (!del.meta || del.meta.changes !== 1) return toast("Already processed!");

    const card = getCardById(sc.card_id);
    const rm = RARITY_META[card.rarity];

    if (action === "rel") {
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(rm.sell, uid).run();
      await toast(`💸 Released for +${rm.sell} Coins!`);
      return tg(env, "editMessageCaption", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML",
        caption: `💸 <b>RELEASED: ${esc(card.name)}</b>\nEarned <b>+${rm.sell} Pitch Coins 🪙</b>`,
        reply_markup: { inline_keyboard: [] }
      });
    }

    const dup = await env.DB.prepare("SELECT uid, upgrade FROM club_cards WHERE user_id = ? AND card_id = ?").bind(uid, card.id).first();
    let msg = `✍️ <b>SIGNED TO CLUB: ${esc(card.name)} (${card.ovr} OVR)</b>\nAdded to your Bench!`;
    if (dup && dup.upgrade < 3) {
      await env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(dup.uid).run();
      msg = `⬆️ <b>DUPLICATE UPGRADE: ${esc(card.name)}</b>\nCard boosted to <b>+${dup.upgrade + 1} OVR</b>!`;
    } else if (dup) {
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(rm.sell, uid).run();
      msg = `💰 <b>MAXED DUPLICATE: ${esc(card.name)}</b>\nAuto-converted to <b>+${rm.sell} Pitch Coins 🪙</b>!`;
    } else {
      await env.DB.prepare("INSERT INTO club_cards (user_id, card_id, xi_slot) VALUES (?, ?, 0)").bind(uid, card.id).run();
    }

    await toast("✍️ Signed!");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML", caption: msg,
      reply_markup: { inline_keyboard: [[{ text: "📋 Sub into XI", callback_data: `cb:bench:${uid}:0` }]] }
    });
  }
}

export async function renderClubCardSvg(cid) {
  const card = getCardById(cid) || unpackCard(CLUB_POOL[0]);
  const rm = RARITY_META[card.rarity];
  const img = await fetchPlayerPhoto(card.name);
  const init = card.name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  const w = 600, h = 800;

  const portrait = img
    ? `<clipPath id="pc"><circle cx="300" cy="335" r="155"/></clipPath>
       <image href="${img}" x="145" y="180" width="310" height="310" clip-path="url(#pc)" preserveAspectRatio="xMidYMin slice"/>
       <circle cx="300" cy="335" r="157" fill="none" stroke="${rm.color}" stroke-opacity="0.65" stroke-width="3"/>`
    : `<circle cx="300" cy="335" r="155" fill="#14161F" stroke="${rm.color}" stroke-opacity="0.5" stroke-width="3"/>
       <text x="300" y="365" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="96" font-weight="900" text-anchor="middle">${esc(init)}</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#13151E"/><stop offset="100%" stop-color="#08090D"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="20%" r="75%"><stop offset="0%" stop-color="${rm.color}" stop-opacity="0.22"/><stop offset="100%" stop-color="#08090D" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#gl)"/>
  <rect x="20" y="20" width="560" height="760" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.32" stroke-width="1.5"/>

    <text x="52" y="95" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="68" font-weight="900">${card.ovr}</text>
  <text x="54" y="128" fill="#E2E8F0" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="800" letter-spacing="2">${card.role}  ·  ${card.nat}</text>
  <text x="548" y="72" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" letter-spacing="3" text-anchor="end">${rm.name}</text>
  <text x="548" y="98" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700" letter-spacing="2" text-anchor="end">${esc(card.edition)}</text>

  ${portrait}

  <text x="300" y="560" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${esc(card.name.toUpperCase())}</text>
  <line x1="60" y1="590" x2="540" y2="590" stroke="#D4AF37" stroke-opacity="0.3" stroke-width="1"/>

  <text x="125" y="645" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2" text-anchor="middle">BAT</text>
  <text x="125" y="695" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${card.bat}</text>

  <text x="300" y="645" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2" text-anchor="middle">BWL</text>
  <text x="300" y="695" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${card.bwl}</text>

  <text x="475" y="645" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2" text-anchor="middle">CLUTCH</text>
  <text x="475" y="695" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${card.clutch}</text>
</svg>`;
}

export async function renderClubXiSvg(env, userId) {
  const u = await env.DB.prepare("SELECT club_name FROM club_users WHERE user_id = ?").bind(userId).first();
  const cards = await getUserCards(env, userId);
  const xi = cards.filter((c) => c.xi_slot > 0).sort((a, b) => a.xi_slot - b.xi_slot);
  const avg = xi.length ? Math.round(xi.reduce((s, c) => s + c.card.ovr, 0) / xi.length) : 0;

  // Fetch all 11 portraits in parallel
  const photos = await Promise.all(xi.map((x) => fetchPlayerPhoto(x.card.name).catch(() => null)));

  const w = 1000, h = 980;
  const cw = 212, ch = 250, gapX = 20, gapY = 22;

  const cardsSvg = xi.map((x, i) => {
    const row = i < 4 ? 0 : i < 8 ? 1 : 2;
    const col = i < 4 ? i : i < 8 ? i - 4 : i - 8;
    const rowCount = row === 2 ? 3 : 4;
    const rowWidth = rowCount * cw + (rowCount - 1) * gapX;
    const startX = (w - rowWidth) / 2;
    const bx = startX + col * (cw + gapX);
    const by = 148 + row * (ch + gapY);
    const cx = bx + cw / 2;
    const rm = RARITY_META[x.card.rarity];
    const img = photos[i];
    const init = x.card.name.split(" ").map((n) => n[0]).slice(0, 2).join("").toUpperCase();
    const shortName = x.card.name.length > 15 ? x.card.name.slice(0, 14) + "…" : x.card.name;

    const portrait = img
      ? `<clipPath id="p${i}"><circle cx="${cx}" cy="${by + 114}" r="54"/></clipPath>
         <image href="${img}" x="${cx - 54}" y="${by + 60}" width="108" height="108" clip-path="url(#p${i})" preserveAspectRatio="xMidYMin slice"/>
         <circle cx="${cx}" cy="${by + 114}" r="55" fill="none" stroke="${rm.color}" stroke-opacity="0.7" stroke-width="2"/>`
      : `<circle cx="${cx}" cy="${by + 114}" r="54" fill="#181B26" stroke="${rm.color}" stroke-opacity="0.55" stroke-width="2"/>
         <text x="${cx}" y="${by + 128}" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${esc(init)}</text>`;

    return `
      <rect x="${bx}" y="${by}" width="${cw}" height="${ch}" rx="14" fill="#13151E" stroke="${rm.color}" stroke-opacity="0.55" stroke-width="1.6"/>
      <text x="${bx + 14}" y="${by + 34}" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900">${x.card.ovr}</text>
      <text x="${bx + 14}" y="${by + 51}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="800" letter-spacing="1">${x.card.role}</text>
      <text x="${bx + cw - 14}" y="${by + 28}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="end">#${x.xi_slot}</text>
      ${portrait}
      <text x="${cx}" y="${by + 198}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(shortName)}</text>
      <line x1="${bx + 18}" y1="${by + 210}" x2="${bx + cw - 18}" y2="${by + 210}" stroke="#D4AF37" stroke-opacity="0.22" stroke-width="1"/>
      <text x="${cx}" y="${by + 233}" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="middle">BAT ${x.card.bat}  ·  BWL ${x.card.bwl}  ·  CLT ${x.card.clutch}</text>`;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#12141C"/><stop offset="100%" stop-color="#08090D"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="0%" r="75%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.14"/><stop offset="100%" stop-color="#08090D" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#gl)"/>
  <rect x="20" y="20" width="${w - 40}" height="${h - 40}" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.32" stroke-width="1.5"/>

  <text x="52" y="66" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">CRICKET CLUB  ·  PLAYING XI</text>
  <text x="52" y="110" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900">${esc(u?.club_name || "MY CLUB")}</text>
  <text x="${w - 52}" y="106" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="40" font-weight="900" text-anchor="end">OVR ${avg}</text>
  <line x1="52" y1="128" x2="${w - 52}" y2="128" stroke="#D4AF37" stroke-opacity="0.25" stroke-width="1"/>

  ${cardsSvg}
</svg>`;
    }
async function fetchTgPfpDataUri(env, userId) {
  try {
    const p = await tg(env, "getUserProfilePhotos", { user_id: Number(userId), limit: 1 });
    const sizes = p?.result?.photos?.[0];
    if (!sizes || !sizes.length) return "";
    const fileId = sizes[sizes.length - 1].file_id;
    const f = await tg(env, "getFile", { file_id: fileId });
    const fp = f?.result?.file_path;
    if (!fp) return "";
    const r = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${fp}`);
    if (!r.ok) return "";
    const buf = new Uint8Array(await r.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i += 0x8000) {
      bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    }
    return `data:image/jpeg;base64,${btoa(bin)}`;
  } catch {
    return "";
  }
}

export async function renderClubHubSvg(env, userId) {
  const u = await env.DB.prepare("SELECT * FROM club_users WHERE user_id = ?").bind(userId).first();
  const cards = await getUserCards(env, userId);
  const xi = cards.filter((c) => c.xi_slot > 0).sort((a, b) => b.card.ovr - a.card.ovr);
  const avg = xi.length ? Math.round(xi.reduce((s, c) => s + c.card.ovr, 0) / xi.length) : 0;
  const star = xi[0]?.card;
  const clubName = (u?.club_name || "MY CLUB").toUpperCase();
  const init = clubName.split(/\s+/).map((x) => x[0]).slice(0, 2).join("");
  const pfp = await fetchTgPfpDataUri(env, userId);
  const w = 800, h = 440;

  const crest = pfp
    ? `<clipPath id="pfp"><circle cx="130" cy="175" r="78"/></clipPath>
       <image href="${pfp}" x="52" y="97" width="156" height="156" clip-path="url(#pfp)" preserveAspectRatio="xMidYMid slice"/>
       <circle cx="130" cy="175" r="81" fill="none" stroke="#D4AF37" stroke-width="3.5"/>`
    : `<circle cx="130" cy="175" r="78" fill="#14161F" stroke="#D4AF37" stroke-width="3.5"/>
       <text x="130" y="198" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="56" font-weight="900" text-anchor="middle">${esc(init)}</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="18%" cy="38%" r="55%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.22"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#gl)"/>
  <rect x="20" y="20" width="760" height="400" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.38" stroke-width="1.5"/>

  <text x="52" y="64" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="4">PRIME PITCH  ·  CRICKET CLUB</text>
  <text x="748" y="64" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="2" text-anchor="end">EST. FRANCHISE</text>

  ${crest}

  <text x="242" y="152" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="40" font-weight="900">${esc(clubName.slice(0, 18))}</text>
  <text x="244" y="186" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="2">STAR PLAYER: ${esc((star?.name || "NONE").toUpperCase())} (${star?.ovr || 0})</text>
  <text x="244" y="218" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="700">PITCH COINS: ${(u?.coins || 0).toLocaleString()}   ·   SQUAD: ${cards.length} PLAYERS</text>

  <line x1="52" y1="286" x2="748" y2="286" stroke="#D4AF37" stroke-opacity="0.25" stroke-width="1"/>

  <rect x="52" y="308" width="215" height="86" rx="12" fill="#12141E" stroke="#D4AF37" stroke-opacity="0.25"/>
  <text x="159" y="336" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" letter-spacing="2" text-anchor="middle">PLAYING XI OVR</text>
  <text x="159" y="376" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${avg}</text>

  <rect x="292" y="308" width="215" height="86" rx="12" fill="#12141E" stroke="#D4AF37" stroke-opacity="0.25"/>
  <text x="399" y="336" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" letter-spacing="2" text-anchor="middle">CLUB RECORD</text>
  <text x="399" y="376" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="32" font-weight="900" text-anchor="middle">${u?.wins || 0}W - ${u?.losses || 0}L</text>

  <rect x="532" y="308" width="216" height="86" rx="12" fill="#12141E" stroke="#D4AF37" stroke-opacity="0.25"/>
  <text x="640" y="336" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" letter-spacing="2" text-anchor="middle">DAILY STREAK</text>
  <text x="640" y="376" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="32" font-weight="900" text-anchor="middle">DAY ${u?.daily_streak || 0}/7</text>
</svg>`;
}

