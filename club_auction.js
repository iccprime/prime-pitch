// club_auction.js — Part 1: Schema, Titanium Zero Pool & Auto-Pin Announcer
const ASSET_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/assets/shop";
const AUCTION_IMG = {
  card:  `${ASSET_BASE}/card_titanium.jpg`,
  stage: `${ASSET_BASE}/auction_stage.jpg`,
  sold:  `${ASSET_BASE}/auction_sold.jpg`, // change to auction_stage.jpg if you didn't upload auction_sold.jpg
};

export const AUCTION_RULES = {
  maxWinsPerUser: 2,
  idleWaitMs: 210_000,   // 3.5 minutes waiting for first bid
  shotClockMs: 60_000,   // 60 seconds after any bid lands
};

// 30-player Titanium Zero 1/1 pool (6 weeks · zero repeats · auctionOnly: true)
export const TITANIUM_POOL = [
  // ── DROP #1 (Mon, Dec 28 · 9:00 PM IST) ──
  { week: 1, id: "auc_tz_starc99",    name: "Mitchell Starc",   ovr: 99, role: "BWL", nat: "AUS", bat: 38, bwl: 99, clutch: 99, base: 4500, steps: [250, 500], ps: ["150kmph Left-Arm+", "Death Yorker"], auctionOnly: true },
  { week: 1, id: "auc_tz_rabada97",   name: "Kagiso Rabada",    ovr: 97, role: "BWL", nat: "SA",  bat: 32, bwl: 97, clutch: 97, base: 3500, steps: [250, 500], ps: ["Express Seam+", "New Ball Strike"], auctionOnly: true },
  { week: 1, id: "auc_tz_jansen96",   name: "Marco Jansen",     ovr: 96, role: "AR",  nat: "SA",  bat: 84, bwl: 96, clutch: 95, base: 2500, steps: [250, 500], ps: ["Steep Bounce+", "Lower-Order Blitz"], auctionOnly: true },
  { week: 1, id: "auc_tz_abhishek95", name: "Abhishek Sharma",  ovr: 95, role: "BAT", nat: "IND", bat: 96, bwl: 58, clutch: 95, base: 2000, steps: [100, 200], ps: ["Powerplay Destroyer+", "Spin Crusher"], auctionOnly: true },
  { week: 1, id: "auc_tz_brevis94",   name: "Dewald Brevis",    ovr: 94, role: "BAT", nat: "SA",  bat: 95, bwl: 45, clutch: 94, base: 1500, steps: [100, 200], ps: ["No-Look 360+", "Clutch Finisher"], auctionOnly: true },

  // ── DROP #2 (Sun, Jan 3 · 9:00 PM IST) ──
  { week: 2, id: "auc_tz_wasim99",    name: "Wasim Akram",      ovr: 99, role: "BWL", nat: "PAK", bat: 68, bwl: 99, clutch: 99, base: 4500, steps: [250, 500], ps: ["Reverse Swing+", "Death Yorker"], auctionOnly: true },
  { week: 2, id: "auc_tz_cummins97",  name: "Pat Cummins",      ovr: 97, role: "BWL", nat: "AUS", bat: 56, bwl: 97, clutch: 98, base: 3500, steps: [250, 500], ps: ["Captain Clutch+", "Hard Length"], auctionOnly: true },
  { week: 2, id: "auc_tz_hardik96",   name: "Hardik Pandya",    ovr: 96, role: "AR",  nat: "IND", bat: 93, bwl: 91, clutch: 97, base: 2500, steps: [250, 500], ps: ["Ice Finisher+", "Golden Arm"], auctionOnly: true },
  { week: 2, id: "auc_tz_brook95",    name: "Harry Brook",      ovr: 95, role: "BAT", nat: "ENG", bat: 96, bwl: 28, clutch: 94, base: 2000, steps: [100, 200], ps: ["Bazball Counter+", "Pace Punisher"], auctionOnly: true },
  { week: 2, id: "auc_tz_sky94",      name: "Suryakumar Yadav", ovr: 94, role: "BAT", nat: "IND", bat: 95, bwl: 20, clutch: 94, base: 1500, steps: [100, 200], ps: ["Mr. 360+", "Middle-Over Tempo"], auctionOnly: true },

  // ── DROP #3 (Sun, Jan 10 · 9:00 PM IST) ──
  { week: 3, id: "auc_tz_steyn99",    name: "Dale Steyn",       ovr: 99, role: "BWL", nat: "SA",  bat: 35, bwl: 99, clutch: 99, base: 4500, steps: [250, 500], ps: ["155kmph Express+", "Outswing King"], auctionOnly: true },
  { week: 3, id: "auc_tz_warne97",    name: "Shane Warne",      ovr: 97, role: "BWL", nat: "AUS", bat: 54, bwl: 98, clutch: 98, base: 3500, steps: [250, 500], ps: ["Drift & Dip+", "Big-Match Gene"], auctionOnly: true },
  { week: 3, id: "auc_tz_stokes96",   name: "Ben Stokes",       ovr: 96, role: "AR",  nat: "ENG", bat: 94, bwl: 89, clutch: 99, base: 2500, steps: [250, 500], ps: ["Miracle Maker+", "Bouncer Barrage"], auctionOnly: true },
  { week: 3, id: "auc_tz_jaiswal95",  name: "Yashasvi Jaiswal", ovr: 95, role: "BAT", nat: "IND", bat: 96, bwl: 22, clutch: 94, base: 2000, steps: [100, 200], ps: ["Fearless Opener+", "Spin Sweeper"], auctionOnly: true },
  { week: 3, id: "auc_tz_pooran94",   name: "Nicholas Pooran",  ovr: 94, role: "WK",  nat: "WI",  bat: 95, bwl: 15, clutch: 94, base: 1500, steps: [100, 200], ps: ["Six Machine+", "Safe Gloves"], auctionOnly: true },

  // ── DROP #4 (Sun, Jan 17 · 9:00 PM IST) ──
  { week: 4, id: "auc_tz_murali99",   name: "M. Muralitharan",  ovr: 99, role: "BWL", nat: "SL",  bat: 22, bwl: 99, clutch: 99, base: 4500, steps: [250, 500], ps: ["Doosra Master+", "Endless Stamina"], auctionOnly: true },
  { week: 4, id: "auc_tz_boult97",    name: "Trent Boult",      ovr: 97, role: "BWL", nat: "NZ",  bat: 30, bwl: 97, clutch: 97, base: 3500, steps: [250, 500], ps: ["Powerplay Swing+", "Inswing Yorker"], auctionOnly: true },
  { week: 4, id: "auc_tz_kallis96",   name: "Jacques Kallis",   ovr: 96, role: "AR",  nat: "SA",  bat: 96, bwl: 90, clutch: 96, base: 2500, steps: [250, 500], ps: ["The Wall+", "Heavy Ball"], auctionOnly: true },
  { week: 4, id: "auc_tz_buttler95",  name: "Jos Buttler",      ovr: 95, role: "WK",  nat: "ENG", bat: 96, bwl: 15, clutch: 95, base: 2000, steps: [100, 200], ps: ["Ramp & Scoop+", "Captain Calm"], auctionOnly: true },
  { week: 4, id: "auc_tz_rinku94",    name: "Rinku Singh",      ovr: 94, role: "BAT", nat: "IND", bat: 94, bwl: 20, clutch: 98, base: 1500, steps: [100, 200], ps: ["Final-Over Ice+", "Death Hitter"], auctionOnly: true },

  // ── DROP #5 (Sun, Jan 24 · 9:00 PM IST) ──
  { week: 5, id: "auc_tz_abd99",      name: "AB de Villiers",   ovr: 99, role: "BAT", nat: "SA",  bat: 99, bwl: 25, clutch: 99, base: 4500, steps: [250, 500], ps: ["Mr. 360+", "Superman Finish"], auctionOnly: true },
  { week: 5, id: "auc_tz_hazel97",    name: "Josh Hazlewood",   ovr: 97, role: "BWL", nat: "AUS", bat: 24, bwl: 97, clutch: 96, base: 3500, steps: [250, 500], ps: ["Laser Corridor+", "Dot-Ball Choke"], auctionOnly: true },
  { week: 5, id: "auc_tz_jadeja96",   name: "Ravindra Jadeja",  ovr: 96, role: "AR",  nat: "IND", bat: 90, bwl: 95, clutch: 96, base: 2500, steps: [250, 500], ps: ["Darting Arm-Ball+", "Bullet Fielder"], auctionOnly: true },
  { week: 5, id: "auc_tz_klaasen95",  name: "Heinrich Klaasen", ovr: 95, role: "WK",  nat: "SA",  bat: 96, bwl: 15, clutch: 95, base: 2000, steps: [100, 200], ps: ["Spin Demolisher+", "Middle-Order Brute"], auctionOnly: true },
  { week: 5, id: "auc_tz_tilak94",    name: "Tilak Varma",      ovr: 94, role: "BAT", nat: "IND", bat: 95, bwl: 48, clutch: 95, base: 1500, steps: [100, 200], ps: ["Anchor & Ignite+", "Clutch Chase"], auctionOnly: true },

  // ── DROP #6 (Sun, Jan 31 · 9:00 PM IST) ──
  { week: 6, id: "auc_tz_dhoni99",    name: "MS Dhoni",         ovr: 99, role: "WK",  nat: "IND", bat: 97, bwl: 20, clutch: 99, base: 4500, steps: [250, 500], ps: ["Helicopter Finish+", "Lightning Stumping"], auctionOnly: true },
  { week: 6, id: "auc_tz_shaheen97",  name: "Shaheen Afridi",   ovr: 97, role: "BWL", nat: "PAK", bat: 42, bwl: 97, clutch: 96, base: 3500, steps: [250, 500], ps: ["First-Over Inswing+", "Toe Crusher"], auctionOnly: true },
  { week: 6, id: "auc_tz_maxwell96",  name: "Glenn Maxwell",    ovr: 96, role: "AR",  nat: "AUS", bat: 95, bwl: 84, clutch: 97, base: 2500, steps: [250, 500], ps: ["Reverse Sweep+", "Partnership Breaker"], auctionOnly: true },
  { week: 6, id: "auc_tz_gill95",     name: "Shubman Gill",     ovr: 95, role: "BAT", nat: "IND", bat: 96, bwl: 18, clutch: 94, base: 2000, steps: [100, 200], ps: ["Silky Cover Drive+", "Chase Master"], auctionOnly: true },
  { week: 6, id: "auc_tz_pathi94",    name: "Matheesha Pathirana", ovr: 94, role: "BWL", nat: "SL", bat: 15, bwl: 95, clutch: 95, base: 1500, steps: [100, 200], ps: ["Slinga Yorker+", "Death Specialist"], auctionOnly: true },
];

export function getTitaniumCard(cardId) {
  return TITANIUM_POOL.find((c) => c.id === cardId) || null;
}

export async function ensureAuctionSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS bot_groups (
      chat_id TEXT PRIMARY KEY,
      title TEXT,
      last_active INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS club_auction_runs (
      run_id INTEGER PRIMARY KEY AUTOINCREMENT,
      week_num INTEGER NOT NULL,
      status TEXT NOT NULL, -- 'ANNOUNCED' | 'LIVE' | 'DONE'
      current_lot INTEGER NOT NULL DEFAULT 0,
      started_at INTEGER,
      ended_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS club_auction_lots (
      lot_id INTEGER PRIMARY KEY AUTOINCREMENT,
      run_id INTEGER NOT NULL,
      lot_num INTEGER NOT NULL,
      card_id TEXT NOT NULL UNIQUE,
      status TEXT NOT NULL DEFAULT 'PENDING', -- 'PENDING' | 'LIVE' | 'SOLD' | 'UNSOLD'
      base_price INTEGER NOT NULL,
      current_bid INTEGER NOT NULL DEFAULT 0,
      leader_id TEXT,
      leader_club TEXT,
      ends_at INTEGER
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS club_auction_wins (
      run_id INTEGER NOT NULL,
      user_id TEXT NOT NULL,
      wins INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (run_id, user_id)
    )`),
  ]);
}

// Call this silently on any group message in worker.js
export async function trackBotGroup(db, chat) {
  if (!chat || (chat.type !== "group" && chat.type !== "supergroup")) return;
  await db.prepare(
    `INSERT INTO bot_groups (chat_id, title, last_active) VALUES (?, ?, ?)
     ON CONFLICT(chat_id) DO UPDATE SET title = excluded.title, last_active = excluded.last_active`
  ).bind(String(chat.id), chat.title || "Cricket GC", Date.now()).run().catch(() => {});
}

// Broadcast helper: sends to all tracked GCs, auto-pins if admin, cleans up kicked GCs
export async function broadcastToAllGCs(env, tgFn, payloadBuilder, { tryPin = false } = {}) {
  const { results: groups } = await env.DB.prepare(
    `SELECT chat_id FROM bot_groups ORDER BY last_active DESC`
  ).all();

  let sent = 0, pinned = 0, removed = 0;
  for (const g of groups || []) {
    const chatId = g.chat_id;
    const res = await tgFn(env, payloadBuilder.method || "sendMessage", {
      chat_id: chatId,
      ...payloadBuilder.params,
    }).catch(() => null);

    if (res?.ok && res?.result?.message_id) {
      sent++;
      if (tryPin) {
        const pinRes = await tgFn(env, "pinChatMessage", {
          chat_id: chatId,
          message_id: res.result.message_id,
          disable_notification: false,
        }).catch(() => null);
        if (pinRes?.ok) pinned++;
      }
    } else if (res && (res.error_code === 403 || res.error_code === 400)) {
      // Bot was kicked or group was deleted — clean up
      await env.DB.prepare(`DELETE FROM bot_groups WHERE chat_id = ?`).bind(chatId).run().catch(() => {});
      removed++;
    }
  }
  return { total: (groups || []).length, sent, pinned, removed };
}

// Builds & broadcasts the Pre-Auction Announcement (Tonight 9 PM / 24h Sunday Alert)
export async function broadcastAuctionAnnounce(env, tgFn, weekNum = 1, timeLabel = "TONIGHT · 9:00 PM IST") {
  await ensureAuctionSchema(env.DB);
  const lots = TITANIUM_POOL.filter((c) => c.week === weekNum);
  if (!lots.length) return { error: `No Titanium Zero cards found for Week ${weekNum}` };

  const lotLines = lots.map((c, i) =>
    `<b>#${i + 1} · ${c.name}</b> (<code>${c.ovr} ${c.role} · ${c.nat}</code>)\n` +
    `    💰 Base: <code>${c.base.toLocaleString()} 🪙</code>  ·  Step: <code>+${c.steps[0]} / +${c.steps[1]}</code>`
  ).join("\n\n");

  const text =
    `💠 <b>PRIME PITCH · GLOBAL AUCTION #${weekNum}</b>\n` +
    `<i>TITANIUM ZERO EDITION (1 OF 1 · NON-PACKABLE)</i>\n` +
    `⏰ <b>LIVE: ${timeLabel}</b>\n\n` +
    `<blockquote>${lotLines}</blockquote>\n\n` +
    `📜 <b>AUCTION RULES</b>\n` +
    `• <b>Player-by-Player:</b> 3.5m to open, then <b>60s shot clock</b> on every bid\n` +
    `• <b>Anti-Whale Cap:</b> Max <b>2 wins</b> per manager tonight\n` +
    `• <b>Strict Purse Lock:</b> Coins lock on bid &amp; auto-refund if outbid\n` +
    `• <b>1-of-1 Forever:</b> Never returns, never in packs or <code>/clubtarget</code>\n\n` +
    `<i>Stack your coins and be ready in this chat at 9:00 PM IST!</i>`;

    return broadcastToAllGCs(env, tgFn, {
    method: "sendPhoto",
    params: { photo: AUCTION_IMG.stage, parse_mode: "HTML", caption: text },
  }, { tryPin: true });
}
// club_auction.js — Part 2: Live 60s Bidding Engine, Atomic Escrow & Sold Board

function fmtTimeLeft(endsAt) {
  const sec = Math.max(0, Math.ceil((endsAt - Date.now()) / 1000));
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return m > 0 ? `${m}m ${String(s).padStart(2, "0")}s` : `${s}s`;
}

function getNextSundayLabel() {
  const istNow = new Date(Date.now() + 5.5 * 3600 * 1000);
  const daysUntilSun = (7 - istNow.getUTCDay()) % 7 || 7;
  const nextSun = new Date(istNow.getTime() + daysUntilSun * 86400 * 1000);
  const months = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
  return `Sunday, ${months[nextSun.getUTCMonth()]} ${nextSun.getUTCDate()} · 9:00 PM IST`;
}

function buildLotMessage(lot, card) {
  const isOpened = lot.current_bid > 0;

  const statusBlock = isOpened
    ? `🔥 <b>LIVE BID</b>\n` +
      `💰 <code>${lot.current_bid.toLocaleString()} 🪙</code>\n\n` +
      `🏆 <b>LEADING MANAGER</b>\n` +
      `👑 <b>${lot.leader_club}</b>\n\n` +
      `⏱ <b>SHOT CLOCK</b>\n` +
      `⏳ <code>${fmtTimeLeft(lot.ends_at)} remaining</code>`
    : `💰 <b>BASE PRICE</b>\n` +
      `🪙 <code>${lot.base_price.toLocaleString()} Pitch Coins</code>\n` +
      `<i>No bids yet — tap below to open!</i>\n\n` +
      `⏱ <b>OPENING WINDOW</b>\n` +
      `⏳ <code>${fmtTimeLeft(lot.ends_at)} remaining</code>`;

  const caption =
    `💠 <b>TITANIUM ZERO  ·  1 OF 1 AUCTION</b>\n` +
    `━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `🏏 <b>LOT #${lot.lot_num} OF 5 — ${card.name.toUpperCase()}</b>\n` +
    `⭐ <code>${card.ovr} OVR</code>  ·  <b>${card.role}</b>  ·  <b>${card.nat}</b>\n\n` +
    `📊 BAT <code>${card.bat}</code>  |  BWL <code>${card.bwl}</code>  |  CLUTCH <code>${card.clutch}</code>\n` +
    `⚡ <i>${card.ps.join(" · ")}</i>\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━\n\n` +
    `${statusBlock}\n\n` +
    `━━━━━━━━━━━━━━━━━━━━━`;

  const [s1, s2] = card.steps;
  const row1 = isOpened
    ? [
        { text: `🔨 Bid +${s1} (${(lot.current_bid + s1).toLocaleString()} 🪙)`, callback_data: `auc_bid:${lot.lot_id}:${s1}` },
        { text: `⚡ +${s2} (${(lot.current_bid + s2).toLocaleString()} 🪙)`, callback_data: `auc_bid:${lot.lot_id}:${s2}` },
      ]
    : [
        { text: `🔨 Open (${lot.base_price.toLocaleString()} 🪙)`, callback_data: `auc_bid:${lot.lot_id}:0` },
        { text: `⚡ Jump (${(lot.base_price + s2).toLocaleString()} 🪙)`, callback_data: `auc_bid:${lot.lot_id}:${s2}` },
      ];

  return {
    caption,
    reply_markup: {
      inline_keyboard: [
        row1,
        [{ text: "🔄 Refresh Live Price & Timer", callback_data: `auc_ref:${lot.lot_id}` }],
      ],
    },
  };
}

// 1. Start a weekly auction run (called by /auc_start or Sunday 9:00 PM Cron)
export async function startAuctionRun(env, tgFn, weekNum = 1) {
  await ensureAuctionSchema(env.DB);

  const active = await env.DB.prepare(
    `SELECT run_id FROM club_auction_runs WHERE status = 'LIVE' LIMIT 1`
  ).first();
  if (active) return { error: `Auction Run #${active.run_id} is already LIVE.` };

  const cards = TITANIUM_POOL.filter((c) => c.week === weekNum);
  if (!cards.length) return { error: `No cards configured for Week ${weekNum}.` };

  const runRes = await env.DB.prepare(
    `INSERT INTO club_auction_runs (week_num, status, current_lot, started_at) VALUES (?, 'LIVE', 0, ?)`
  ).bind(weekNum, Date.now()).run();
  const runId = runRes.meta.last_row_id;

  const stmts = cards.map((c, idx) =>
    env.DB.prepare(
      `INSERT OR IGNORE INTO club_auction_lots (run_id, lot_num, card_id, status, base_price)
       VALUES (?, ?, ?, 'PENDING', ?)`
    ).bind(runId, idx + 1, c.id, c.base)
  );
  await env.DB.batch(stmts);

  await openNextLot(env, tgFn, runId);
  return { ok: true, runId };
}

// 2. Open the next PENDING lot (or finish the auction & post Sold Board)
export async function openNextLot(env, tgFn, runId) {
  const nextLot = await env.DB.prepare(
    `SELECT * FROM club_auction_lots WHERE run_id = ? AND status = 'PENDING' ORDER BY lot_num ASC LIMIT 1`
  ).bind(runId).first();

  if (!nextLot) {
    // All 5 lots finished — mark DONE and broadcast Final Sold Board
    await env.DB.prepare(
      `UPDATE club_auction_runs SET status = 'DONE', ended_at = ? WHERE run_id = ?`
    ).bind(Date.now(), runId).run();
    return broadcastSoldBoard(env, tgFn, runId);
  }

  const endsAt = Date.now() + AUCTION_RULES.idleWaitMs; // 3.5 mins waiting for opening bid
  await env.DB.batch([
    env.DB.prepare(`UPDATE club_auction_lots SET status = 'LIVE', ends_at = ? WHERE lot_id = ?`).bind(endsAt, nextLot.lot_id),
    env.DB.prepare(`UPDATE club_auction_runs SET current_lot = ? WHERE run_id = ?`).bind(nextLot.lot_num, runId),
  ]);

  const card = getTitaniumCard(nextLot.card_id);
  const msg = buildLotMessage({ ...nextLot, ends_at: endsAt }, card);

    return broadcastToAllGCs(env, tgFn, {
    method: "sendPhoto",
    params: { photo: AUCTION_IMG.card, parse_mode: "HTML", caption: msg.caption, reply_markup: msg.reply_markup },
  });
}

// 3. Atomic Bid Handler (zero negative coins, instant refund, 2-win cap, 60s shot clock)
export async function handleAuctionCallback(env, tgFn, cb, deliverCardFn) {
  const data = cb.data || "";
  const userId = String(cb.from.id);
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;

  const [action, lotIdStr, stepStr] = data.split(":");
  const lotId = Number(lotIdStr);
  const step = Number(stepStr || 0);

  const lot = await env.DB.prepare(`SELECT * FROM club_auction_lots WHERE lot_id = ?`).bind(lotId).first();
  if (!lot) return tgFn(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "Lot not found.", show_alert: true });

  // Auto-settle if timer already expired
  if (lot.status === "LIVE" && Date.now() >= lot.ends_at) {
    await settleLot(env, tgFn, lot.lot_id, deliverCardFn);
    return tgFn(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "⏱ Lot just closed!", show_alert: true });
  }

  if (lot.status !== "LIVE") {
    return tgFn(env, "answerCallbackQuery", { callback_query_id: cb.id, text: `Lot #${lot.lot_num} is already ${lot.status}.`, show_alert: true });
  }

  const card = getTitaniumCard(lot.card_id);

  // Refresh button
  if (action === "auc_ref") {
    const msg = buildLotMessage(lot, card);
        await tgFn(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: msg.caption, reply_markup: msg.reply_markup,
    }).catch(() => {});
    return tgFn(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "🔄 Updated!" });
  }

  // Bid button
  if (action === "auc_bid") {
    if (lot.leader_id === userId) {
      return tgFn(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "You already hold the highest bid!", show_alert: true });
    }

    // Check 2-win cap
    const winRow = await env.DB.prepare(
      `SELECT wins FROM club_auction_wins WHERE run_id = ? AND user_id = ?`
    ).bind(lot.run_id, userId).first();
    if ((winRow?.wins || 0) >= AUCTION_RULES.maxWinsPerUser) {
      return tgFn(env, "answerCallbackQuery", {
        callback_query_id: cb.id,
        text: `🚫 Limit reached! Max ${AUCTION_RULES.maxWinsPerUser} wins per manager tonight.`,
        show_alert: true,
      });
    }

    // Fetch club name (adjust table/column if your club table differs)
    const club = await env.DB.prepare(
      `SELECT club_name, coins FROM club_users WHERE user_id = ?`
    ).bind(userId).first();
    if (!club) {
      return tgFn(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "Create a club first with /clubhq!", show_alert: true });
    }

    const newBid = lot.current_bid === 0 ? lot.base_price + step : lot.current_bid + step;

    // 1) Atomic purse deduction (prevents bidding past purse even on spam-taps)
    const deduct = await env.DB.prepare(
      `UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?`
    ).bind(newBid, userId, newBid).run();

    if (!deduct.meta?.changes) {
      return tgFn(env, "answerCallbackQuery", {
        callback_query_id: cb.id,
        text: `❌ Insufficient coins! Need ${newBid.toLocaleString()} 🪙 (You have ${club.coins.toLocaleString()} 🪙).`,
        show_alert: true,
      });
    }

    // 2) Atomic lot update (prevents race-condition double bids across GCs)
    const leaderLabel = `${club.club_name || "Club"} — ${cb.from.first_name || "Manager"}`;
    const newEndsAt = Date.now() + AUCTION_RULES.shotClockMs; // 60s shot clock
    const upd = await env.DB.prepare(
      `UPDATE club_auction_lots
       SET current_bid = ?, leader_id = ?, leader_club = ?, ends_at = ?
       WHERE lot_id = ? AND status = 'LIVE' AND current_bid = ?`
        ).bind(newBid, userId, leaderLabel, newEndsAt, lot.lot_id, lot.current_bid).run();

    if (!upd.meta?.changes) {
      // Someone else outbid at the exact same millisecond — instant refund
      await env.DB.prepare(`UPDATE club_users SET coins = coins + ? WHERE user_id = ?`).bind(newBid, userId).run();
      return tgFn(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "⚡ Someone just outbid! Tap Refresh.", show_alert: true });
    }

    // 3) Instant escrow refund to previous highest bidder
    if (lot.leader_id && lot.current_bid > 0) {
      await env.DB.prepare(`UPDATE club_users SET coins = coins + ? WHERE user_id = ?`)
        .bind(lot.current_bid, lot.leader_id).run();
    }

        const updatedLot = { ...lot, current_bid: newBid, leader_id: userId, leader_club: leaderLabel, ends_at: newEndsAt };
    const msg = buildLotMessage(updatedLot, card);
    await tgFn(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: msg.caption, reply_markup: msg.reply_markup,
    }).catch(() => {});

    return tgFn(env, "answerCallbackQuery", {
      callback_query_id: cb.id,
      text: `✅ Bid placed: ${newBid.toLocaleString()} 🪙! 60s clock reset.`,
    });
  }
}

// 4. Settle an expired lot atomically & advance to next lot
export async function settleLot(env, tgFn, lotId, deliverCardFn) {
  const lot = await env.DB.prepare(`SELECT * FROM club_auction_lots WHERE lot_id = ?`).bind(lotId).first();
  if (!lot || lot.status !== "LIVE") return;

  const isSold = Boolean(lot.leader_id && lot.current_bid > 0);
  const finalStatus = isSold ? "SOLD" : "UNSOLD";

  // Atomic lock so two concurrent ticks never settle the same lot twice
  const lock = await env.DB.prepare(
    `UPDATE club_auction_lots SET status = ? WHERE lot_id = ? AND status = 'LIVE'`
  ).bind(finalStatus, lotId).run();
  if (!lock.meta?.changes) return;

  const card = getTitaniumCard(lot.card_id);

  if (isSold) {
    await env.DB.prepare(
      `INSERT INTO club_auction_wins (run_id, user_id, wins) VALUES (?, ?, 1)
       ON CONFLICT(run_id, user_id) DO UPDATE SET wins = wins + 1`
    ).bind(lot.run_id, lot.leader_id).run();

    // Deliver the 1/1 Titanium Zero card to winner's bench (never overwrites normal card)
    if (deliverCardFn) await deliverCardFn(env.DB, lot.leader_id, card);

        await broadcastToAllGCs(env, tgFn, {
      method: "sendPhoto",
      params: {
        photo: AUCTION_IMG.sold,
        parse_mode: "HTML",
        caption:
          `🔨 <b>SOLD!  ·  LOT #${lot.lot_num} OF 5</b>\n` +
          `━━━━━━━━━━━━━━━━━━━━━\n\n` +
          `💠 <b>${card.name.toUpperCase()}</b> (<code>${card.ovr} ${card.role} · ${card.nat}</code>)\n` +
          `<i>Edition: TITANIUM ZERO 1/1</i>\n\n` +
          `🏆 <b>WON BY</b>\n` +
          `👑 <b>${lot.leader_club}</b>\n\n` +
          `💰 <b>FINAL HAMMER PRICE</b>\n` +
          `🪙 <code>${lot.current_bid.toLocaleString()} Pitch Coins</code>\n\n` +
          `━━━━━━━━━━━━━━━━━━━━━`,
      },
    });
  } else {
    await broadcastToAllGCs(env, tgFn, {
      method: "sendMessage",
      params: {
        parse_mode: "HTML",
        text: `❌ <b>UNSOLD · LOT #${lot.lot_num}</b>\n💠 <b>${card.name} (${card.ovr} ${card.role})</b> received no bids and returns to the Vault.`,
      },
    });
  }

  await openNextLot(env, tgFn, lot.run_id);
}

// 5. Cron tick (runs every 1 minute to close expired lots automatically)
export async function tickAuction(env, tgFn, deliverCardFn) {
  await ensureAuctionSchema(env.DB);
  const expired = await env.DB.prepare(
    `SELECT lot_id FROM club_auction_lots WHERE status = 'LIVE' AND ends_at <= ?`
  ).bind(Date.now()).first();

  if (expired) {
    await settleLot(env, tgFn, expired.lot_id, deliverCardFn);
  }
// Auto-schedule in IST (UTC + 5:30)
const ist = new Date(Date.now() + 5.5 * 3600 * 1000);
const day = ist.getUTCDay();     // 6 = Saturday, 0 = Sunday
const hour = ist.getUTCHours();  // 21 = 9:00 PM IST
const min = ist.getUTCMinutes(); // 0 = :00

if (hour === 21 && min === 0) {
  const lastRun = await env.DB.prepare(
    `SELECT COALESCE(MAX(week_num), 0) AS w FROM club_auction_runs`
  ).first();
  const nextWeek = (lastRun?.w || 0) + 1;

  if (day === 6) {
    // Saturday 9:00 PM IST → 24-Hour Alert
    await broadcastAuctionAnnounce(env, tgFn, nextWeek, "TOMORROW · 9:00 PM IST");
  } else if (day === 0) {
    // Sunday 9:00 PM IST → Auto-Start Auction
    await startAuctionRun(env, tgFn, nextWeek);
  }
}
}
// 6. Final Sold Board Summary + Next Sunday Date
async function broadcastSoldBoard(env, tgFn, runId) {
  const { results: lots } = await env.DB.prepare(
    `SELECT * FROM club_auction_lots WHERE run_id = ? ORDER BY lot_num ASC`
  ).bind(runId).all();

  const rows = (lots || []).map((l) => {
    const c = getTitaniumCard(l.card_id);
    if (l.status === "SOLD") {
      return `<b>#${l.lot_num} ${c.name} (${c.ovr})</b>\n    🏆 <b>${l.leader_club}</b> — <code>${l.current_bid.toLocaleString()} 🪙</code>`;
    }
    return `<b>#${l.lot_num} ${c.name} (${c.ovr})</b> — <i>UNSOLD</i>`;
  }).join("\n\n");

  const text =
    `💠 <b>PRIME PITCH · AUCTION COMPLETE!</b>\n` +
    `<i>TITANIUM ZERO FINAL SOLD BOARD</i>\n\n` +
    `<blockquote>${rows}</blockquote>\n\n` +
    `📅 <b>NEXT AUCTION:</b> <code>${getNextSundayLabel()}</code>\n` +
    `<i>24-hour alert drops Saturday at 9:00 PM IST!</i>`;

    return broadcastToAllGCs(env, tgFn, {
    method: "sendPhoto",
    params: { photo: AUCTION_IMG.stage, parse_mode: "HTML", caption: text },
  }, { tryPin: true });
}

