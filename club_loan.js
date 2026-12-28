// club_loan.js — Prime Bank Card-Backed Loan System (/clubloan)
import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { getCardById } from "./club_pool.js";

const DAY_MS = 24 * 60 * 60 * 1000;
const LOAN_DAYS = 7;
const BAN_DAYS = 14;
const MAX_ACTIVE_LOANS = 2;
const MIN_SQUAD_CARDS = 15;
const MIN_MATCHES = 10;

export function getLoanTerms(ovr) {
  if (ovr >= 99) return { payout: 6000, repay: 6900, tier: "99 MYTHIC+" };
  if (ovr === 98) return { payout: 4500, repay: 5200, tier: "98 MYTHIC" };
  if (ovr >= 95) return { payout: 3000, repay: 3450, tier: "95-97 MYTHIC" };
  if (ovr >= 90) return { payout: 1500, repay: 1750, tier: "90-94 ICON" };
  if (ovr >= 85) return { payout: 600,  repay: 700,  tier: "85-89 EPIC" };
  return null;
}

export async function ensureLoanSchema(db) {
  await db.batch([
    db.prepare(`CREATE TABLE IF NOT EXISTS club_loans (
      loan_id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id TEXT NOT NULL,
      card_id TEXT NOT NULL,
      upgrade INTEGER NOT NULL DEFAULT 0,
      card_name TEXT NOT NULL,
      card_ovr INTEGER NOT NULL,
      payout INTEGER NOT NULL,
      repay_amt INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'ACTIVE', -- 'ACTIVE' | 'REPAID' | 'DEFAULTED'
      created_at INTEGER NOT NULL,
      due_at INTEGER NOT NULL
    )`),
    db.prepare(`CREATE TABLE IF NOT EXISTS club_loan_bans (
      user_id TEXT PRIMARY KEY,
      banned_until INTEGER NOT NULL
    )`),
  ]);
}

// Auto-defaults expired 7-day loans (burns card + applies 14-day ban)
export async function tickLoans(db) {
  await ensureLoanSchema(db);
  const now = Date.now();
  const { results: overdue } = await db.prepare(
    `SELECT loan_id, user_id FROM club_loans WHERE status = 'ACTIVE' AND due_at <= ?`
  ).bind(now).all();

  if (!overdue?.length) return;
  const banUntil = now + BAN_DAYS * DAY_MS;
  const stmts = [];
  for (const l of overdue) {
    stmts.push(db.prepare(`UPDATE club_loans SET status = 'DEFAULTED' WHERE loan_id = ? AND status = 'ACTIVE'`).bind(l.loan_id));
    stmts.push(db.prepare(
      `INSERT INTO club_loan_bans (user_id, banned_until) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET banned_until = excluded.banned_until`
    ).bind(l.user_id, banUntil));
  }
  await db.batch(stmts);
}

function fmtLeft(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  return d > 0 ? `${d}d ${h}h` : `${h}h ${Math.floor((s % 3600) / 60)}m`;
}

// 1. Main /clubloan Dashboard (Photo + Buttons)
export async function showClubLoan(env, origin, chatId, userId, firstName, replyToId = null) {
  await tickLoans(env.DB);
  const u = await env.DB.prepare(`SELECT * FROM club_users WHERE user_id = ?`).bind(userId).first();
  if (!u) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "Create a club first with /club!" });
  }

  const { results: active } = await env.DB.prepare(
    `SELECT * FROM club_loans WHERE user_id = ? AND status = 'ACTIVE' ORDER BY due_at ASC`
  ).bind(userId).all();

  const ban = await env.DB.prepare(`SELECT banned_until FROM club_loan_bans WHERE user_id = ?`).bind(userId).first();
  const isBanned = ban && ban.banned_until > Date.now();

  const loanLines = active?.length
    ? active.map((l) =>
        `🔒 <b>${esc(l.card_name)} (${l.card_ovr} OVR)</b>\n` +
        `    Repay: <code>${l.repay_amt.toLocaleString()} 🪙</code> · Due: <code>${fmtLeft(l.due_at - Date.now())}</code>`
      ).join("\n")
    : `<i>No active loans. Pledge an 85+ OVR bench card for instant coins!</i>`;

  const banLine = isBanned ? `\n🚫 <b>LOAN BAN ACTIVE:</b> <code>${fmtLeft(ban.banned_until - Date.now())}</code> left\n` : "";

  const caption =
    `🏦 <b>PRIME BANK · CARD VAULT</b>\n` +
    `👑 <i>${esc(u.club_name || firstName)}</i> · Purse: <code>${u.coins.toLocaleString()} 🪙</code>\n` +
    `${banLine}\n` +
    `<blockquote>${loanLines}</blockquote>\n\n` +
    `📋 <b>RULES:</b> 15+ Cards · 10+ Matches · Max 2 Loans · 7d Repay (+15%) · Default = Card Burned + 14d Ban`;

  const rows = [];
  if (!isBanned && (active?.length || 0) < MAX_ACTIVE_LOANS) {
    rows.push([{ text: "💳 Pledge a Bench Card (85+ OVR)", callback_data: `ln:list:${userId}:0` }]);
  }
  for (const l of active || []) {
    rows.push([{ text: `✅ Repay ${l.card_name} (${l.repay_amt.toLocaleString()} 🪙)`, callback_data: `ln:repay:${userId}:${l.loan_id}` }]);
  }

  const png = cardPngUrl(origin, `/img/clubloan?user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, caption, { inline_keyboard: rows }, caption, replyToId);
}

// 2. Callback Handler (List Eligible Cards, Pledge, Repay)
export async function handleClubLoanCallback(env, origin, cb) {
  await tickLoans(env.DB);
  const parts = (cb.data || "").split(":");
  const action = parts[1];
  const ownerId = parts[2];
  const arg = Number(parts[3] || 0);
  const uid = String(cb.from.id);
  const chatId = String(cb.message.chat.id);

  const toast = (text, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (uid !== ownerId) return toast("🚫 Open your own vault with /clubloan!", true);

  const u = await env.DB.prepare(`SELECT * FROM club_users WHERE user_id = ?`).bind(uid).first();
  if (!u) return toast("Create a club first with /club!", true);

  // LIST ELIGIBLE BENCH CARDS
  if (action === "list") {
    const matches = (u.wins || 0) + (u.losses || 0);
    if (matches < MIN_MATCHES) {
      return toast(`🚫 Play at least ${MIN_MATCHES} club matches first (You have ${matches}).`, true);
    }

    const { results: allCards } = await env.DB.prepare(
      `SELECT uid, card_id, xi_slot, upgrade, untradeable FROM club_cards WHERE user_id = ?`
    ).bind(uid).all();

    if ((allCards?.length || 0) < MIN_SQUAD_CARDS) {
      return toast(`🚫 Need at least ${MIN_SQUAD_CARDS} cards in your club (You have ${allCards?.length || 0}).`, true);
    }

    const eligible = (allCards || [])
      .filter((r) => r.xi_slot === 0 && r.untradeable === 0)
      .map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade) }))
      .filter((r) => r.card && r.card.ovr >= 85 && !r.card.auctionOnly)
      .sort((a, b) => b.card.ovr - a.card.ovr);

    if (!eligible.length) {
      return toast("❌ No eligible 85+ OVR tradeable bench cards found!", true);
    }

    const perPage = 6;
    const page = Math.max(0, arg);
    const slice = eligible.slice(page * perPage, page * perPage + perPage);
    const rows = slice.map((r) => {
      const t = getLoanTerms(r.card.ovr);
      return [{
        text: `💳 ${r.card.name} (${r.card.ovr}) → +${t.payout.toLocaleString()} 🪙`,
        callback_data: `ln:pledge:${uid}:${r.uid}`,
      }];
    });

    const nav = [];
    if (page > 0) nav.push({ text: "⬅️ Prev", callback_data: `ln:list:${uid}:${page - 1}` });
    if ((page + 1) * perPage < eligible.length) nav.push({ text: "Next ➡️", callback_data: `ln:list:${uid}:${page + 1}` });
    if (nav.length) rows.push(nav);

    await toast("Select a card to pledge");
    return tg(env, "sendMessage", {
      chat_id: chatId,
      parse_mode: "HTML",
      text: `🏦 <b>SELECT BENCH CARD TO PLEDGE</b>\n<i>Card locks in Prime Bank for 7 days. Repay +15% to unlock.</i>`,
      reply_markup: { inline_keyboard: rows },
    });
  }

  // PLEDGE CARD (Atomic: delete from club_cards, insert club_loans, add coins)
  if (action === "pledge") {
    const ban = await env.DB.prepare(`SELECT banned_until FROM club_loan_bans WHERE user_id = ?`).bind(uid).first();
    if (ban && ban.banned_until > Date.now()) return toast("🚫 You are currently loan-banned!", true);

    const activeCount = await env.DB.prepare(
      `SELECT COUNT(*) AS c FROM club_loans WHERE user_id = ? AND status = 'ACTIVE'`
    ).bind(uid).first();
    if ((activeCount?.c || 0) >= MAX_ACTIVE_LOANS) {
      return toast(`🚫 Max ${MAX_ACTIVE_LOANS} active loans allowed!`, true);
    }

    const row = await env.DB.prepare(
      `SELECT uid, card_id, upgrade FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0`
    ).bind(arg, uid).first();
    if (!row) return toast("❌ Card not on bench or already pledged!", true);

    const card = getCardById(row.card_id, row.upgrade);
    const terms = card ? getLoanTerms(card.ovr) : null;
    if (!terms || card.auctionOnly) return toast("❌ Card not eligible for loan.", true);

    // Atomic delete first to prevent double-tap exploits
    const del = await env.DB.prepare(
      `DELETE FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0 AND untradeable = 0`
    ).bind(arg, uid).run();
    if (!del.meta?.changes) return toast("❌ Already processed!", true);

    const now = Date.now();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO club_loans (user_id, card_id, upgrade, card_name, card_ovr, payout, repay_amt, status, created_at, due_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, 'ACTIVE', ?, ?)`
      ).bind(uid, row.card_id, row.upgrade || 0, card.name, card.ovr, terms.payout, terms.repay, now, now + LOAN_DAYS * DAY_MS),
      env.DB.prepare(`UPDATE club_users SET coins = coins + ? WHERE user_id = ?`).bind(terms.payout, uid),
    ]);

    await toast(`✅ +${terms.payout.toLocaleString()} 🪙 credited!`);
    return tg(env, "editMessageText", {
      chat_id: chatId,
      message_id: cb.message.message_id,
      parse_mode: "HTML",
      text:
        `🏦 <b>LOAN APPROVED!</b>\n\n` +
        `🔒 <b>Pledged:</b> ${esc(card.name)} (<code>${card.ovr} OVR</code>)\n` +
        `💰 <b>Credited:</b> <code>+${terms.payout.toLocaleString()} 🪙</code>\n` +
        `📅 <b>Repay:</b> <code>${terms.repay.toLocaleString()} 🪙</code> within <b>7 days</b> via <code>/clubloan</code>`,
    });
  }

  // REPAY LOAN (Atomic: deduct coins, mark REPAID, restore card to bench)
  if (action === "repay") {
    const loan = await env.DB.prepare(
      `SELECT * FROM club_loans WHERE loan_id = ? AND user_id = ? AND status = 'ACTIVE'`
    ).bind(arg, uid).first();
    if (!loan) return toast("❌ Loan already closed or defaulted.", true);

    const deduct = await env.DB.prepare(
      `UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?`
    ).bind(loan.repay_amt, uid, loan.repay_amt).run();
    if (!deduct.meta?.changes) {
      return toast(`❌ Need ${loan.repay_amt.toLocaleString()} 🪙 to repay!`, true);
    }

    const mark = await env.DB.prepare(
      `UPDATE club_loans SET status = 'REPAID' WHERE loan_id = ? AND status = 'ACTIVE'`
    ).bind(loan.loan_id).run();
    if (!mark.meta?.changes) {
      await env.DB.prepare(`UPDATE club_users SET coins = coins + ? WHERE user_id = ?`).bind(loan.repay_amt, uid).run();
      return toast("❌ Already repaid!", true);
    }

    await env.DB.prepare(
      `INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, ?, 0)`
    ).bind(uid, loan.card_id, loan.upgrade || 0).run();

    await toast(`✅ ${loan.card_name} returned to your Bench!`, true);
    return showClubLoan(env, origin, chatId, uid, cb.from.first_name);
  }
}

// 3. Prime Bank Visual SVG Card (800x440 — matches /clubhub & /clubstats)
export async function renderClubLoanSvg(env, userId) {
  await ensureLoanSchema(env.DB);
  const u = await env.DB.prepare(`SELECT club_name, coins FROM club_users WHERE user_id = ?`).bind(userId).first();
  const { results: active } = await env.DB.prepare(
    `SELECT * FROM club_loans WHERE user_id = ? AND status = 'ACTIVE' ORDER BY due_at ASC`
  ).bind(userId).all();

  const club = esc((u?.club_name || "MY CLUB").toUpperCase());
  const coins = (u?.coins || 0).toLocaleString();
  const slots = [active?.[0] || null, active?.[1] || null];

  const slotBox = (loan, x) => loan
    ? `<rect x="${x}" y="170" width="350" height="120" rx="14" fill="#101726" stroke="#38BDF8" stroke-opacity="0.6"/>` +
      `<text x="${x + 20}" y="205" fill="#38BDF8" font-family="Arial,sans-serif" font-size="13" font-weight="900">LOCKED COLLATERAL</text>` +
      `<text x="${x + 20}" y="238" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="22" font-weight="900">${esc(loan.card_name)} (${loan.card_ovr})</text>` +
      `<text x="${x + 20}" y="268" fill="#FACC15" font-family="Arial,sans-serif" font-size="15" font-weight="800">REPAY: ${loan.repay_amt.toLocaleString()} COINS · ${fmtLeft(loan.due_at - Date.now())}</text>`
    : `<rect x="${x}" y="170" width="350" height="120" rx="14" fill="#0B111E" stroke="#334155" stroke-dasharray="6 4"/>` +
      `<text x="${x + 175}" y="236" fill="#64748B" font-family="Arial,sans-serif" font-size="16" font-weight="800" text-anchor="middle">OPEN VAULT SLOT</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#070B14"/><stop offset="100%" stop-color="#0F172A"/>
    </linearGradient>
  </defs>
  <rect width="800" height="440" fill="url(#bg)"/>
  <rect x="18" y="18" width="764" height="404" rx="18" fill="none" stroke="#38BDF8" stroke-opacity="0.45" stroke-width="1.5"/>
  <text x="44" y="64" fill="#38BDF8" font-family="Arial,sans-serif" font-size="15" font-weight="900" letter-spacing="2">PRIME BANK · CARD COLLATERAL VAULT</text>
  <text x="44" y="106" fill="#FFFFFF" font-family="Arial,sans-serif" font-size="34" font-weight="900">${club}</text>
  <text x="756" y="102" fill="#FACC15" font-family="Arial,sans-serif" font-size="22" font-weight="900" text-anchor="end">${coins} COINS</text>
  <line x1="44" y1="132" x2="756" y2="132" stroke="#38BDF8" stroke-opacity="0.25"/>
  ${slotBox(slots[0], 44)}
  ${slotBox(slots[1], 406)}
  <rect x="44" y="314" width="712" height="84" rx="12" fill="#101726" stroke="#FACC15" stroke-opacity="0.35"/>
  <text x="400" y="346" fill="#FACC15" font-family="Arial,sans-serif" font-size="13" font-weight="900" text-anchor="middle" letter-spacing="1.5">INSTANT PAYOUT TIERS (7-DAY REPAY +15%)</text>
  <text x="400" y="378" fill="#E2E8F0" font-family="Arial,sans-serif" font-size="16" font-weight="800" text-anchor="middle">85-89: 600  ·  90-94: 1,500  ·  95-97: 3,000  ·  98: 4,500  ·  99: 6,000</text>
</svg>`;
}
