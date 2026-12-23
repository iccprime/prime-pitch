import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { CLUB_POOL, RARITY_META, getCardById, pickRandomCard, unpackCard } from "./club_pool.js";
import { trackScoutOrArenaQuest } from "./club_quests.js";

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
export const CLUB_MIGRATIONS = [
  "ALTER TABLE club_cards ADD COLUMN balls_faced INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN fours INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN sixes INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN outs INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN high_score INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN balls_bowled INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN runs_conceded INTEGER DEFAULT 0"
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

    const scoutPool = CLUB_POOL.map((row) => unpackCard(row, 0)).filter((c) => c.ovr <= 89);
  const rRoll = Math.random();
  const band = rRoll < 0.08 ? [82, 89] : rRoll < 0.38 ? [75, 81] : [0, 74];
  const bucket = scoutPool.filter((c) => c.ovr >= band[0] && c.ovr <= band[1]);
  const card = (bucket.length ? bucket : scoutPool)[Math.floor(Math.random() * (bucket.length ? bucket.length : scoutPool.length))];
  try { await trackScoutOrArenaQuest(env, userId, 1); } catch {}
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
    inline_keyboard: [
      [
        { text: "📋 Bench & Swap", callback_data: `cb:bench:${userId}:0` },
        { text: "🔀 Reorder XI", callback_data: `cb:ord:${userId}` }
      ],
      [
        { text: "⚡ Auto-Best XI", callback_data: `cb:auto:${userId}` }
      ]
    ]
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

    const rows = slice.map((x) => {
    const sell = RARITY_META[x.card.rarity].sell;
    return [
      { text: `🔄 ${x.card.name} (${x.card.ovr})`, callback_data: `cb:pick:${userId}:${x.uid}` },
      { text: `💸 +${sell}🪙`, callback_data: `cb:brel:${userId}:${x.uid}:${p}` }
    ];
  });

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
  const pickedNames = new Set();
  const take = (fn, n) => {
    for (const c of sorted) {
      if (picked.length >= 11 || n <= 0) break;
      const nm = c.card.name.trim().toLowerCase();
      if (!picked.includes(c) && !pickedNames.has(nm) && fn(c)) {
        picked.push(c);
        pickedNames.add(nm);
        n--;
      }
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
    if (action === "ord") {
    await toast("Select 1st player");
    const cards = await getUserCards(env, uid);
    const xi = cards.filter((c) => c.xi_slot > 0).sort((a, b) => a.xi_slot - b.xi_slot);
    const rows = [];
    for (let i = 0; i < xi.length; i += 2) {
      const r = [{ text: `#${xi[i].xi_slot} ${xi[i].card.name}`, callback_data: `cb:ord1:${uid}:${xi[i].xi_slot}` }];
      if (xi[i + 1]) r.push({ text: `#${xi[i + 1].xi_slot} ${xi[i + 1].card.name}`, callback_data: `cb:ord1:${uid}:${xi[i + 1].xi_slot}` });
      rows.push(r);
    }
    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `🔀  <b>REORDER PLAYING XI</b>\n\nTap the <b>1st player</b> you want to move up or down:`,
      reply_markup: { inline_keyboard: rows }
    });
  }

  if (action === "ord1") {
    await toast("Select 2nd player");
    const s1 = parseInt(parts[3], 10);
    const cards = await getUserCards(env, uid);
    const xi = cards.filter((c) => c.xi_slot > 0).sort((a, b) => a.xi_slot - b.xi_slot);
    const first = xi.find((c) => c.xi_slot === s1);
    if (!first) return;
    const others = xi.filter((c) => c.xi_slot !== s1);
    const rows = [];
    for (let i = 0; i < others.length; i += 2) {
      const r = [{ text: `#${others[i].xi_slot} ${others[i].card.name}`, callback_data: `cb:ord2:${uid}:${s1}:${others[i].xi_slot}` }];
      if (others[i + 1]) r.push({ text: `#${others[i + 1].xi_slot} ${others[i + 1].card.name}`, callback_data: `cb:ord2:${uid}:${s1}:${others[i + 1].xi_slot}` });
      rows.push(r);
    }
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      text: `🔀  <b>MOVING: #${s1} ${esc(first.card.name)}</b>\n\nNow tap the player to swap positions with:`,
      reply_markup: { inline_keyboard: rows }
    });
  }

  if (action === "ord2") {
    const s1 = parseInt(parts[3], 10);
    const s2 = parseInt(parts[4], 10);
    const cards = await getUserCards(env, uid);
    const p1 = cards.find((c) => c.xi_slot === s1);
    const p2 = cards.find((c) => c.xi_slot === s2);
    if (!p1 || !p2) return toast("Players not found!", true);
    await env.DB.batch([
      env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE uid = ? AND user_id = ?").bind(s2, p1.uid, uid),
      env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE uid = ? AND user_id = ?").bind(s1, p2.uid, uid)
    ]);
    await toast(`✅ Swapped #${s1} & #${s2}!`);
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      text: `✅  <b>Batting Order Updated!</b>\n\n• <b>#${s2}</b>  ${esc(p1.card.name)}\n• <b>#${s1}</b>  ${esc(p2.card.name)}`,
      reply_markup: {
        inline_keyboard: [[
          { text: "🔀 Swap Another", callback_data: `cb:ord:${uid}` },
          { text: "🖼️ View Updated XI", callback_data: `cb:xi:${uid}` }
        ]]
      }
    });
                                                                                                                                       }
      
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

    if (action === "brel") {
    const benchUid = parseInt(parts[3], 10);
    const page = parseInt(parts[4] || "0", 10);
    const row = await env.DB.prepare("SELECT * FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0").bind(benchUid, uid).first();
    if (!row) return toast("Player not on bench!", true);
    const card = getCardById(row.card_id, row.upgrade);
    const sell = RARITY_META[card.rarity].sell;
    await env.DB.batch([
      env.DB.prepare("DELETE FROM club_cards WHERE uid = ? AND user_id = ?").bind(benchUid, uid),
      env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(sell, uid)
    ]);
    await toast(`💸 Released ${card.name} for +${sell} Coins!`);
    const v = await renderBenchView(env, uid, page);
    return tg(env, "editMessageText", { chat_id: chatId, message_id: msgId, parse_mode: "HTML", text: v.text, reply_markup: v.kb });
      }

  if (action === "sign" || action === "rel") {
    const sc = await env.DB.prepare("SELECT * FROM club_scouts WHERE user_id = ?").bind(uid).first();
    if (!sc) return toast("Already claimed!", true);
    const del = await env.DB.prepare("DELETE FROM club_scouts WHERE user_id = ?").bind(uid).run();
    if (!del.meta || del.meta.changes !== 1) return toast("Already processed!");

    const card = getCardById(sc.card_id);
    const rm = RARITY_META[card.rarity];

      if (action === "ord") {
    const cards = await getUserCards(env, uid);
    const xi = cards.filter((c) => c.xi_slot > 0).sort((a, b) => a.xi_slot - b.xi_slot);
    const rows = [];
    for (let i = 0; i < xi.length; i += 2) {
      const r = [{ text: `#${xi[i].xi_slot} ${xi[i].card.name}`, callback_data: `cb:ord1:${uid}:${xi[i].xi_slot}` }];
      if (xi[i + 1]) r.push({ text: `#${xi[i + 1].xi_slot} ${xi[i + 1].card.name}`, callback_data: `cb:ord1:${uid}:${xi[i + 1].xi_slot}` });
      rows.push(r);
    }
    await toast("Pick 1st player to move");
    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `🔀  <b>REORDER PLAYING XI</b>\n\nTap the <b>1st player</b> you want to move up or down:`,
      reply_markup: { inline_keyboard: rows }
    });
  }

  if (action === "ord1") {
    const s1 = parseInt(parts[3], 10);
    const cards = await getUserCards(env, uid);
    const xi = cards.filter((c) => c.xi_slot > 0).sort((a, b) => a.xi_slot - b.xi_slot);
    const first = xi.find((c) => c.xi_slot === s1);
    if (!first) return toast("Slot not found!", true);

    const others = xi.filter((c) => c.xi_slot !== s1);
    const rows = [];
    for (let i = 0; i < others.length; i += 2) {
      const r = [{ text: `#${others[i].xi_slot} ${others[i].card.name}`, callback_data: `cb:ord2:${uid}:${s1}:${others[i].xi_slot}` }];
      if (others[i + 1]) r.push({ text: `#${others[i + 1].xi_slot} ${others[i + 1].card.name}`, callback_data: `cb:ord2:${uid}:${s1}:${others[i + 1].xi_slot}` });
      rows.push(r);
    }
    await toast("Pick slot to swap with");
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      text: `🔀  <b>MOVING: #${s1} ${esc(first.card.name)}</b>\n\nNow tap the player to swap positions with:`,
      reply_markup: { inline_keyboard: rows }
    });
  }

  if (action === "ord2") {
    const s1 = parseInt(parts[3], 10);
    const s2 = parseInt(parts[4], 10);
    const cards = await getUserCards(env, uid);
    const p1 = cards.find((c) => c.xi_slot === s1);
    const p2 = cards.find((c) => c.xi_slot === s2);
    if (!p1 || !p2) return toast("Players not found!", true);

    await env.DB.batch([
      env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE uid = ? AND user_id = ?").bind(s2, p1.uid, uid),
      env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE uid = ? AND user_id = ?").bind(s1, p2.uid, uid)
    ]);
    await toast(`✅ Swapped #${s1} & #${s2}!`);
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      text: `✅  <b>Batting Order Updated!</b>\n\n• <b>#${s2}</b>  ${esc(p1.card.name)}\n• <b>#${s1}</b>  ${esc(p2.card.name)}`,
      reply_markup: {
        inline_keyboard: [[
          { text: "🔀 Swap Another", callback_data: `cb:ord:${uid}` },
          { text: "🖼️ View Updated XI", callback_data: `cb:xi:${uid}` }
        ]]
      }
    });
  }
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
const IPL_KITS = [
  { key: /\bCSK\b/i, code: "CSK", main: "#F9CD05", sec: "#005BA9", acc: "#1D4ED8" },
  { key: /\bMI\b/i, code: "MI", main: "#004BA0", sec: "#D1AB3E", acc: "#00357A" },
  { key: /\bRCB\b/i, code: "RCB", main: "#C8102E", sec: "#111827", acc: "#D4AF37" },
  { key: /\bKKR\b/i, code: "KKR", main: "#3A225D", sec: "#D4AF37", acc: "#251440" },
  { key: /\bRR\b/i, code: "RR", main: "#EA1A85", sec: "#004BA0", acc: "#B80D63" },
  { key: /\bSRH\b/i, code: "SRH", main: "#F26522", sec: "#111111", acc: "#C2410C" },
  { key: /\bDC\b/i, code: "DC", main: "#17479E", sec: "#EF1B23", acc: "#0F2F6B" },
  { key: /\bPBKS|KXIP\b/i, code: "PBKS", main: "#DD1F2D", sec: "#D4AF37", acc: "#991B1B" },
  { key: /\bGT\b/i, code: "GT", main: "#1B2133", sec: "#D4AF37", acc: "#0F172A" },
  { key: /\bLSG\b/i, code: "LSG", main: "#0057E2", sec: "#F97316", acc: "#003C9E" }
];

const NAT_KITS = {
  IND: { main: "#1D4ED8", sec: "#F97316", acc: "#1E3A8A" },
  AUS: { main: "#FACC15", sec: "#15803D", acc: "#CA8A04" },
  ENG: { main: "#0EA5E9", sec: "#EF4444", acc: "#0369A1" },
  SA:  { main: "#15803D", sec: "#FACC15", acc: "#14532D" },
  NZ:  { main: "#18181B", sec: "#E2E8F0", acc: "#09090B" },
  PAK: { main: "#16A34A", sec: "#86EFAC", acc: "#14532D" },
  WI:  { main: "#7F1D1D", sec: "#FACC15", acc: "#450A0A" },
  SL:  { main: "#1E3A8A", sec: "#FACC15", acc: "#172554" },
  AFG: { main: "#2563EB", sec: "#EF4444", acc: "#1E40AF" },
  BAN: { main: "#047857", sec: "#EF4444", acc: "#064E3B" },
  IRE: { main: "#22C55E", sec: "#1E3A8A", acc: "#15803D" },
  ZIM: { main: "#DC2626", sec: "#FACC15", acc: "#991B1B" },
  NED: { main: "#F97316", sec: "#1E3A8A", acc: "#C2410C" },
  SCO: { main: "#4C1D95", sec: "#EC4899", acc: "#2E1065" },
  USA: { main: "#1E3A8A", sec: "#EF4444", acc: "#172554" },
  NEP: { main: "#1D4ED8", sec: "#DC2626", acc: "#1E3A8A" }
};

function getKitTheme(card) {
  const ed = String(card.edition || "");
  for (const k of IPL_KITS) {
    if (k.key.test(ed)) return k;
  }
  const n = NAT_KITS[card.nat] || { main: "#334155", sec: "#D4AF37", acc: "#1E293B" };
  return { code: card.nat, ...n };
}

function luxuryFallbackSvg(card, kit, rm, cx, cy, scale = 1) {
  const init = card.name.split(/\s+/).map((x) => x[0]).slice(0, 2).join("").toUpperCase();
  const s = scale;
  return `
    <g transform="translate(${cx}, ${cy}) scale(${s})">
      <polygon points="0,-92 78,-46 78,46 0,92 -78,46 -78,-46" fill="#0F121B" stroke="${rm.color}" stroke-opacity="0.55" stroke-width="2.5"/>
      <polygon points="0,-78 66,-39 66,39 0,78 -66,39 -66,-39" fill="${kit.main}" fill-opacity="0.16" stroke="#D4AF37" stroke-opacity="0.35" stroke-width="1.2"/>
      <text x="0" y="16" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="54" font-weight="900" letter-spacing="2" text-anchor="middle">${esc(init)}</text>
      <text x="0" y="46" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" letter-spacing="4" text-anchor="middle">${esc(kit.code)} · ${esc(card.role)}</text>
    </g>`;
}

export async function renderClubCardSvg(cid) {
  const card = getCardById(cid) || unpackCard(CLUB_POOL[0]);
  const rm = RARITY_META[card.rarity];
  const kit = getKitTheme(card);
  const img = await fetchPlayerPhoto(card.name);
  const w = 600, h = 800;

  const visual = img
    ? `<image href="${img}" x="20" y="20" width="560" height="560" preserveAspectRatio="xMidYMin slice"/>`
    : luxuryFallbackSvg(card, kit, rm, 300, 320, 1.45);

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="28%" r="65%"><stop offset="0%" stop-color="${kit.main}" stop-opacity="0.28"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
    <linearGradient id="fade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#08090D" stop-opacity="0"/>
      <stop offset="48%" stop-color="#08090D" stop-opacity="0.92"/>
      <stop offset="100%" stop-color="#08090D" stop-opacity="1"/>
    </linearGradient>
    <linearGradient id="topfade" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#08090D" stop-opacity="0.72"/>
      <stop offset="100%" stop-color="#08090D" stop-opacity="0"/>
    </linearGradient>
    <clipPath id="cardClip"><rect x="20" y="20" width="560" height="760" rx="18"/></clipPath>
  </defs>

  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <g clip-path="url(#cardClip)">
    <rect width="${w}" height="${h}" fill="url(#gl)"/>
    ${visual}
    <rect x="20" y="20" width="560" height="150" fill="url(#topfade)"/>
    <rect x="20" y="420" width="560" height="360" fill="url(#fade)"/>
  </g>

  <rect x="20" y="20" width="560" height="760" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.4" stroke-width="1.5"/>

  <text x="52" y="95" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="68" font-weight="900">${card.ovr}</text>
  <text x="54" y="128" fill="#E2E8F0" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="800" letter-spacing="2">${card.role}  ·  ${card.nat}</text>
  <text x="548" y="72" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" letter-spacing="3" text-anchor="end">${rm.name}</text>
  <text x="548" y="98" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700" letter-spacing="2" text-anchor="end">${esc(card.edition)}</text>

  <text x="300" y="566" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900" text-anchor="middle">${esc(card.name.toUpperCase())}</text>
  <line x1="60" y1="594" x2="540" y2="594" stroke="#D4AF37" stroke-opacity="0.35" stroke-width="1"/>

  <text x="125" y="646" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2" text-anchor="middle">BAT</text>
  <text x="125" y="698" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${card.bat}</text>

  <text x="300" y="646" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2" text-anchor="middle">BWL</text>
  <text x="300" y="698" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${card.bwl}</text>

  <text x="475" y="646" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2" text-anchor="middle">CLUTCH</text>
  <text x="475" y="698" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${card.clutch}</text>
</svg>`;
}

export async function renderClubXiSvg(env, userId) {
  const u = await env.DB.prepare("SELECT club_name FROM club_users WHERE user_id = ?").bind(userId).first();
  const cards = await getUserCards(env, userId);
  const xi = cards.filter((c) => c.xi_slot > 0).sort((a, b) => a.xi_slot - b.xi_slot);
  const avg = xi.length ? Math.round(xi.reduce((s, c) => s + c.card.ovr, 0) / xi.length) : 0;
  const photos = await Promise.all(xi.map((x) => fetchPlayerPhoto(x.card.name)));
  const w = 1000, h = 1000;

  const cw = 214, ch = 250, gap = 20;
  const cardsSvg = xi.map((x, i) => {
    const row = i < 4 ? 0 : i < 8 ? 1 : 2;
    const col = row === 0 ? i : row === 1 ? i - 4 : i - 8;
    const rowCols = row === 2 ? 3 : 4;
    const rowW = rowCols * cw + (rowCols - 1) * gap;
    const bx = Math.round((w - rowW) / 2) + col * (cw + gap);
    const by = 152 + row * (ch + 20);
    const rm = RARITY_META[x.card.rarity];
    const kit = getKitTheme(x.card);
    const pid = `x${i}`;
    const img = photos[i];

    const visual = img
      ? `<image href="${img}" x="${bx}" y="${by}" width="${cw}" height="${ch - 45}" preserveAspectRatio="xMidYMin slice"/>`
      : luxuryFallbackSvg(x.card, kit, rm, bx + cw / 2, by + 106, 0.56);

    return `
      <defs>
        <clipPath id="cl_${pid}"><rect x="${bx}" y="${by}" width="${cw}" height="${ch}" rx="14"/></clipPath>
        <linearGradient id="fd_${pid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0B0D14" stop-opacity="0"/>
          <stop offset="48%" stop-color="#0B0D14" stop-opacity="0.92"/>
          <stop offset="100%" stop-color="#0B0D14" stop-opacity="1"/>
        </linearGradient>
        <linearGradient id="tf_${pid}" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#0B0D14" stop-opacity="0.7"/>
          <stop offset="100%" stop-color="#0B0D14" stop-opacity="0"/>
        </linearGradient>
      </defs>
      <g clip-path="url(#cl_${pid})">
        <rect x="${bx}" y="${by}" width="${cw}" height="${ch}" fill="#12141E"/>
        ${visual}
        <rect x="${bx}" y="${by}" width="${cw}" height="62" fill="url(#tf_${pid})"/>
        <rect x="${bx}" y="${by + 130}" width="${cw}" height="122" fill="url(#fd_${pid})"/>
      </g>
      <rect x="${bx}" y="${by}" width="${cw}" height="${ch}" rx="14" fill="none" stroke="${rm.color}" stroke-opacity="0.5" stroke-width="1.5"/>
      <text x="${bx + 14}" y="${by + 34}" fill="${rm.color}" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900">${x.card.ovr}</text>
      <text x="${bx + 15}" y="${by + 51}" fill="#E2E8F0" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="800">${x.card.role}</text>
      <text x="${bx + cw - 14}" y="${by + 28}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="end">#${x.xi_slot}</text>
      <text x="${bx + cw / 2}" y="${by + 208}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(x.card.name.slice(0, 17))}</text>
      <text x="${bx + cw / 2}" y="${by + 231}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="700" text-anchor="middle">BAT ${x.card.bat} · BWL ${x.card.bwl} · CLT ${x.card.clutch}</text>
    `;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#12141C"/><stop offset="100%" stop-color="#08090D"/></linearGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect x="20" y="20" width="960" height="960" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.32" stroke-width="1.5"/>
  <text x="48" y="68" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="3">CRICKET CLUB  ·  PLAYING XI</text>
  <text x="48" y="114" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900">${esc((u?.club_name || "MY CLUB").toUpperCase())}</text>
  <text x="952" y="108" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="40" font-weight="900" text-anchor="end">OVR ${avg}</text>
  <line x1="48" y1="134" x2="952" y2="134" stroke="#D4AF37" stroke-opacity="0.25" stroke-width="1"/>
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

export async function showClubCareer(env, origin, chatId, userId, firstName, query = "", replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const cards = await getUserCards(env, userId);
  const q = String(query || "").trim();

  if (q) {
    const m = cards.find((c) => c.card.name.toLowerCase().includes(q.toLowerCase()));
    if (!m) {
      return tg(env, "sendMessage", {
        chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
        text: `❌ No player matching <b>${esc(q)}</b> found in <b>${esc(user.club_name)}</b>.`
      });
    }
    const png = cardPngUrl(origin, `/img/clubstats?user=${encodeURIComponent(userId)}&q=${encodeURIComponent(q)}&t=${Date.now()}`);
    const cap = `📊  <b>${esc(m.card.name.toUpperCase())}</b>  ·  <i>${esc(user.club_name)}</i>\n<i>Career Batting &amp; Bowling Dossier</i>`;
    return sendCardPhoto(env, chatId, png, cap, null, cap, replyToId);
  }

  const png = cardPngUrl(origin, `/img/clubstats?user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  const cap = `📈  <b>${esc(user.club_name.toUpperCase())}  ·  CLUB CAREER</b>\n<i>Tip: Type <code>/clubstats playername</code> for an individual player's visual stat card.</i>`;
  return sendCardPhoto(env, chatId, png, cap, null, cap, replyToId);
}

export async function renderClubStatsSvg(env, userId, query = "") {
  const u = await env.DB.prepare("SELECT * FROM club_users WHERE user_id = ?").bind(userId).first();
  if (!u) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440"><rect width="800" height="440" fill="#08090D"/></svg>`;
  const cards = await getUserCards(env, userId);
  const q = String(query || "").trim().toLowerCase();

  // INDIVIDUAL PLAYER VISUAL STAT CARD (800x480)
  if (q) {
    const m = cards.find((c) => c.card.name.toLowerCase().includes(q)) || cards[0];
    if (!m) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480"><rect width="800" height="480" fill="#08090D"/></svg>`;
    const p = m.card;
    const status = m.xi_slot > 0 ? `PLAYING XI #${m.xi_slot}` : "BENCH RESERVE";
    const runs = m.runs || 0, bf = m.balls_faced || 0, outs = m.outs || 0;
    const f4 = m.fours || 0, f6 = m.sixes || 0, hs = m.high_score || 0;
    const wkts = m.wickets || 0, bb = m.balls_bowled || 0, rc = m.runs_conceded || 0;
    const batAvg = outs > 0 ? (runs / outs).toFixed(1) : runs > 0 ? `${runs}.0*` : "—";
    const sr = bf > 0 ? ((runs / bf) * 100).toFixed(1) : "—";
    const ovStr = `${Math.floor(bb / 6)}.${bb % 6}`;
    const econ = bb > 0 ? ((rc / bb) * 6).toFixed(2) : "—";
    const bwlAvg = wkts > 0 ? (rc / wkts).toFixed(1) : "—";

    const bar = (x, y, lbl, val, col) => {
      const w = Math.round((Math.min(100, val) / 100) * 180);
      return `<text x="${x}" y="${y}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900">${lbl} ${val}</text>` +
             `<rect x="${x}" y="${y + 8}" width="180" height="8" rx="4" fill="#1E2230"/>` +
             `<rect x="${x}" y="${y + 8}" width="${w}" height="8" rx="4" fill="${col}"/>`;
    };

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="18%" cy="20%" r="65%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.22"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="480" fill="url(#bg)"/><rect width="800" height="480" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="448" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.8"/>

  <circle cx="96" cy="96" r="46" fill="#131724" stroke="#D4AF37" stroke-width="2.5"/>
  <text x="96" y="92" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2" text-anchor="middle">OVR</text>
  <text x="96" y="122" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900" text-anchor="middle">${p.ovr}</text>

  <text x="166" y="76" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900">${esc(p.name.toUpperCase())}</text>
  <text x="166" y="102" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2">${esc(u.club_name.toUpperCase())}  ·  ${status}  ·  ${esc(p.role)} (${esc(p.nat)})</text>
  <text x="166" y="130" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">MATCHES: ${m.matches || 0}    ·    POTM AWARDS: ${m.potm || 0}</text>

  ${bar(46, 174, "BATTING", p.bat, "#38BDF8")}
  ${bar(310, 174, "BOWLING", p.bwl, "#34D399")}
  ${bar(574, 174, "CLUTCH", p.clutch, "#D4AF37")}

  <rect x="42" y="216" width="346" height="218" rx="14" fill="#10131D" stroke="#38BDF8" stroke-opacity="0.4"/>
  <text x="62" y="246" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="3">BATTING CAREER</text>
  <line x1="62" y1="258" x2="368" y2="258" stroke="#FFFFFF" stroke-opacity="0.08"/>
  <text x="62" y="294" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">RUNS (BALLS)</text>
  <text x="368" y="294" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${runs} (${bf})</text>
  <text x="62" y="330" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">HIGH SCORE</text>
  <text x="368" y="330" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${hs}</text>
  <text x="62" y="366" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">AVG  /  STRIKE RATE</text>
  <text x="368" y="366" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${esc(batAvg)}  /  ${esc(sr)}</text>
  <text x="62" y="402" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">FOURS  /  SIXES</text>
  <text x="368" y="402" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${f4}  /  ${f6}</text>

  <rect x="412" y="216" width="346" height="218" rx="14" fill="#10131D" stroke="#34D399" stroke-opacity="0.4"/>
  <text x="432" y="246" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="3">BOWLING CAREER</text>
  <line x1="432" y1="258" x2="738" y2="258" stroke="#FFFFFF" stroke-opacity="0.08"/>
  <text x="432" y="294" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">WICKETS</text>
  <text x="738" y="294" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${wkts}</text>
  <text x="432" y="330" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">OVERS BOWLED</text>
  <text x="738" y="330" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${ovStr}</text>
  <text x="432" y="366" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">ECONOMY</text>
  <text x="738" y="366" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${esc(econ)}</text>
  <text x="432" y="402" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">BOWLING AVG</text>
  <text x="738" y="402" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${esc(bwlAvg)}</text>
</svg>`;
  }

  // CLUB OVERVIEW VISUAL CARD (800x440)
  const played = (u.wins || 0) + (u.losses || 0);
  const winPct = played ? Math.round((u.wins / played) * 100) : 0;
  const totRuns = cards.reduce((s, c) => s + (c.runs || 0), 0);
  const totWkts = cards.reduce((s, c) => s + (c.wickets || 0), 0);
  const tot4 = cards.reduce((s, c) => s + (c.fours || 0), 0);
  const tot6 = cards.reduce((s, c) => s + (c.sixes || 0), 0);
  const topBat = [...cards].sort((a, b) => (b.runs || 0) - (a.runs || 0))[0];
  const topBwl = [...cards].sort((a, b) => (b.wickets || 0) - (a.wickets || 0))[0];
  const topPotm = [...cards].sort((a, b) => (b.potm || 0) - (a.potm || 0))[0];

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="15%" r="70%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.22"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="440" fill="url(#bg)"/><rect width="800" height="440" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="408" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.8"/>

  <text x="44" y="58" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">CRICKET CLUB  ·  CAREER DOSSIER</text>
  <text x="44" y="102" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="36" font-weight="900">${esc(u.club_name.toUpperCase())}</text>
  <text x="756" y="96" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="end">${u.wins}W – ${u.losses}L  (${winPct}%)</text>
  <line x1="44" y1="122" x2="756" y2="122" stroke="#D4AF37" stroke-opacity="0.28"/>

  <rect x="44" y="144" width="222" height="92" rx="12" fill="#10131D" stroke="#38BDF8" stroke-opacity="0.35"/>
  <text x="155" y="174" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">TOTAL RUNS</text>
  <text x="155" y="216" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${totRuns}</text>

  <rect x="289" y="144" width="222" height="92" rx="12" fill="#10131D" stroke="#34D399" stroke-opacity="0.35"/>
  <text x="400" y="174" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">TOTAL WICKETS</text>
  <text x="400" y="216" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900" text-anchor="middle">${totWkts}</text>

  <rect x="534" y="144" width="222" height="92" rx="12" fill="#10131D" stroke="#D4AF37" stroke-opacity="0.45"/>
  <text x="645" y="174" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">BOUNDARIES</text>
  <text x="645" y="216" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="28" font-weight="900" text-anchor="middle">${tot4}x4  /  ${tot6}x6</text>

  <rect x="44" y="256" width="712" height="136" rx="14" fill="#10131D" stroke="#D4AF37" stroke-opacity="0.25"/>
  <text x="66" y="294" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900">TOP SCORER</text>
  <text x="734" y="294" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${topBat?.runs ? `${esc(topBat.card.name)}  (${topBat.runs} runs)` : "None yet"}</text>
  <text x="66" y="332" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900">TOP WICKET-TAKER</text>
  <text x="734" y="332" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${topBwl?.wickets ? `${esc(topBwl.card.name)}  (${topBwl.wickets} wkts)` : "None yet"}</text>
  <text x="66" y="370" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900">MOST POTM AWARDS</text>
  <text x="734" y="370" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${topPotm?.potm ? `${esc(topPotm.card.name)}  (${topPotm.potm}x)` : "None yet"}</text>
</svg>`;
    }
    
