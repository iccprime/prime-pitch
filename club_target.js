import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { CLUB_POOL, RARITY_META, getCardById, unpackCard } from "./club_pool.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { ensureClubUser } from "./club.js";

export const CLUB_TARGET_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_targets (
    user_id TEXT PRIMARY KEY, card_id TEXT, fee INTEGER,
    wins_req INTEGER, wins_done INTEGER DEFAULT 0,
    is_icon INTEGER DEFAULT 0, created_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS club_target_weekly (
    week_key TEXT, user_id TEXT,
    total_done INTEGER DEFAULT 0, icons_done INTEGER DEFAULT 0,
    PRIMARY KEY (week_key, user_id)
  )`,
  `CREATE TABLE IF NOT EXISTS club_target_opp_daily (
    day_key TEXT, user_id TEXT, opp_id TEXT, wins INTEGER DEFAULT 0,
    PRIMARY KEY (day_key, user_id, opp_id)
  )`
];

let _tMig = false;
async function ensureTargetSchema(env) {
  if (_tMig) return;
  for (const q of CLUB_TARGET_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _tMig = true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let _allCache = null;
function allCards() {
  if (!_allCache) _allCache = CLUB_POOL.map((row) => unpackCard(row, 0));
  return _allCache;
}

function getMondayUtcMs(now = Date.now()) {
  const d = new Date(now);
  const diffToMon = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
}

function weekKey() {
  return new Date(getMondayUtcMs()).toISOString().slice(0, 10);
}

function weekTimeLeft() {
  const nextMon = getMondayUtcMs() + 7 * 86400000;
  const s = Math.max(0, Math.floor((nextMon - Date.now()) / 1000));
  return `${Math.floor(s / 86400)}d ${Math.floor((s % 86400) / 3600)}h`;
}

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

export function getTargetSpec(ovr) {
  if (ovr >= 98) return { fee: 5800, wins: 25, tier: "GOAT PEAK",  isIcon: true,  col: "#FF4D6D" };
  if (ovr >= 96) return { fee: 4000, wins: 18, tier: "LEGEND",     isIcon: true,  col: "#FB923C" };
  if (ovr >= 93) return { fee: 2500, wins: 14, tier: "SUPER ICON", isIcon: true,  col: "#F5B841" };
  if (ovr >= 91) return { fee: 1500, wins: 10, tier: "ICON",       isIcon: true,  col: "#D4AF37" };
  if (ovr >= 88) return { fee: 1250, wins: 8,  tier: "ELITE",      isIcon: false, col: "#34D399" };
  if (ovr >= 82) return { fee: 900,  wins: 6,  tier: "EPIC",       isIcon: false, col: "#A855F7" };
  if (ovr >= 75) return { fee: 450,  wins: 3,  tier: "RARE",       isIcon: false, col: "#38BDF8" };
  return           { fee: 200,  wins: 1,  tier: "COMMON",     isIcon: false, col: "#94A3B8" };
}

async function getWeeklyUsage(env, userId) {
  const r = await env.DB.prepare("SELECT total_done, icons_done FROM club_target_weekly WHERE week_key = ? AND user_id = ?")
    .bind(weekKey(), userId).first();
  return { total: r?.total_done || 0, icons: r?.icons_done || 0 };
}

async function isPlayerOwned(env, userId, cardId) {
  const c = await env.DB.prepare("SELECT 1 FROM club_cards WHERE user_id = ? AND card_id = ?").bind(userId, cardId).first();
  if (c) return true;
  try {
    const m = await env.DB.prepare("SELECT 1 FROM club_market WHERE seller_id = ? AND card_id = ?").bind(userId, cardId).first();
    if (m) return true;
  } catch {}
  return false;
}

function buildActiveView(userId, active, card, wk) {
  const ready = active.wins_done >= active.wins_req;
  const pct = Math.min(100, Math.round((active.wins_done / Math.max(1, active.wins_req)) * 100));
  const ref = Math.floor(active.fee * 0.5);
  const cap = ready
    ? `🎉  <b>TARGET COMPLETE  ·  ${esc(card.name.toUpperCase())} (${card.ovr})</b>\n\n` +
      `✅  <b>${active.wins_done}/${active.wins_req} Wins Completed!</b>\n` +
      `<i>Tap below to launch the Gold Stadium Walkout &amp; sign to your Bench!</i>`
    : `🎯  <b>ACTIVE TARGET  ·  ${esc(card.name.toUpperCase())} (${card.ovr})</b>\n\n` +
      `🏆  <b>Progress:</b>  <code>${active.wins_done}/${active.wins_req} Wins</code>  (${pct}%)\n` +
      `📅  <b>Weekly Cap:</b>  ${wk.total}/2 Used  ·  Resets in ${weekTimeLeft()}\n` +
            `<i>Win 10 or 20 Over /play matches to progress (up to 4 wins/day vs same opponent).</i>`;

  const kb = ready
    ? { inline_keyboard: [[{ text: `✨ Claim ${card.name}`, callback_data: `ct:claim:${userId}` }]] }
    : {
        inline_keyboard: [[
          { text: "🔄 Refresh", callback_data: `ct:ref:${userId}` },
          { text: `🏳️ Cancel (+${ref} 🪙)`, callback_data: `ct:can1:${userId}` }
        ]]
      };
  return { cap, kb };
}

async function buildOfferView(env, userId, card) {
  const spec = getTargetSpec(card.ovr);
  const owned = await isPlayerOwned(env, userId, card.id);
  const wk = await getWeeklyUsage(env, userId);
  const active = await env.DB.prepare("SELECT card_id FROM club_targets WHERE user_id = ?").bind(userId).first();

    let note = `<i>10 &amp; 20 Over wins only · 100% Tradeable · 4 wins/day limit vs same opponent.</i>`;
  const rows = [];
  if (owned) {
    note = `⚠️  <i>You already own ${esc(card.name)} — no catalog duplicates allowed.</i>`;
  } else if (active) {
    note = `⚠️  <i>Finish or cancel your active contract first (/clubtarget).</i>`;
    rows.push([{ text: "🎯 View Active Target", callback_data: `ct:ref:${userId}` }]);
  } else if (wk.total >= 2) {
    note = `⏳  <i>Weekly cap reached (2/2) — resets in ${weekTimeLeft()}.</i>`;
  } else if (spec.isIcon && wk.icons >= 1) {
    note = `⏳  <i>Weekly 91+ Icon slot already used (1/1) — resets in ${weekTimeLeft()}.</i>`;
  } else {
    rows.push([{ text: `✍️ Lock Target · ${spec.fee.toLocaleString()} 🪙`, callback_data: `ct:lock:${userId}:${card.id}` }]);
  }
  rows.push([{ text: "❌ Close", callback_data: `ct:close:${userId}` }]);

  const cap =
    `🎯  <b>TARGET CONTRACT OFFER  ·  ${spec.tier}</b>\n\n` +
    `⭐  <b>${esc(card.name)}</b>  (${card.ovr} OVR · ${card.role} · ${card.nat})\n` +
    `🪙  <b>Signing Fee:</b>  <code>${spec.fee.toLocaleString()}</code> Pitch Coins   ·   🏆  <b>Objective:</b>  <code>Win ${spec.wins} Match${spec.wins > 1 ? "es" : ""}</code>\n` +
    `${note}`;
  return { cap, kb: { inline_keyboard: rows } };
}

export async function showClubTarget(env, origin, chatId, userId, firstName, query = "", replyToId = null) {
  await ensureTargetSchema(env);
  const { user } = await ensureClubUser(env, userId, firstName);
  const q = String(query || "").trim();

  // No query -> Show Active Target Tracker OR Overview Guide
  if (!q) {
    const active = await env.DB.prepare("SELECT * FROM club_targets WHERE user_id = ?").bind(userId).first();
    const wk = await getWeeklyUsage(env, userId);
    if (active) {
      const card = getCardById(active.card_id);
      const v = buildActiveView(userId, active, card, wk);
      const png = cardPngUrl(origin, `/img/clubtarget?v=active&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
      return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
    }
    const png = cardPngUrl(origin, `/img/clubtarget?v=guide&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
    const cap =
      `🎯  <b>MARQUEE TARGET CONTRACTS</b>\n\n` +
      `🪙  <b>Wallet:</b>  <code>${(user.coins || 0).toLocaleString()}</code> Pitch Coins   ·   📅  <b>Weekly Cap:</b>  <code>${wk.total}/2</code>\n` +
      `<i>Search any player to lock a contract:</i>  <code>/clubtarget bumrah</code>`;
    return sendCardPhoto(env, chatId, png, cap, null, cap, replyToId);
  }

  // Search Pool
  const matches = allCards()
    .filter((c) => c.name.toLowerCase().includes(q.toLowerCase()))
    .sort((a, b) => b.ovr - a.ovr);

  if (!matches.length) {
    return tg(env, "sendMessage", {
      chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
      text: `❌ No player matching <b>${esc(q)}</b> found in the Cricket Club pool.`
    });
  }

  const exact = matches.find((c) => c.name.toLowerCase() === q.toLowerCase());
  if (matches.length === 1 || exact) {
    const card = exact || matches[0];
    const v = await buildOfferView(env, userId, card);
    const png = cardPngUrl(origin, `/img/clubtarget?v=offer&user=${encodeURIComponent(userId)}&cid=${encodeURIComponent(card.id)}&t=${Date.now()}`);
    return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
  }

  // Multiple matches -> Clean 2-per-row Picker (flags owned cards)
  const ownedRes = await env.DB.prepare("SELECT card_id FROM club_cards WHERE user_id = ?").bind(userId).all();
  const ownedSet = new Set((ownedRes.results || []).map((r) => r.card_id));
  const top = matches.slice(0, 8);
  const rows = [];
    const btnLbl = (c) => `${c.name} (${c.ovr}${c.edition ? ` · ${c.edition.slice(0, 7)}` : ""}${ownedSet.has(c.id) ? " ✅" : ""})`;
  for (let i = 0; i < top.length; i += 2) {
    const a = top[i];
    const r = [{ text: btnLbl(a), callback_data: `ct:pick:${userId}:${a.id}` }];
    if (top[i + 1]) {
      const b = top[i + 1];
      r.push({ text: btnLbl(b), callback_data: `ct:pick:${userId}:${b.id}` });
    }
    rows.push(r);
  }

  rows.push([{ text: "❌ Close", callback_data: `ct:close:${userId}` }]);

  return tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text: `🎯  <b>SELECT TARGET PLAYER</b>  <i>(${matches.length} found)</i>\n\nTap a player below to inspect their Signing Fee &amp; Match Objective:`,
    reply_markup: { inline_keyboard: rows }
  });
}

// Called ONLY from finalizeMatch (real completed matches — never forfeits)
export async function recordTargetWin(env, winnerUid, loserUid, overs = 10) {
  await ensureTargetSchema(env);
  const active = await env.DB.prepare("SELECT * FROM club_targets WHERE user_id = ?").bind(winnerUid).first();
  if (!active) return null;
  const card = getCardById(active.card_id);
  if (!card) return null;

  if (Number(overs) < 10) {
    return {
      line: `🎯  <b>Target Progress:</b>  <b>${esc(card.name)}</b> (${active.wins_done}/${active.wins_req})  <i>· Only 10 &amp; 20 Over wins count</i>`,
      ready: false,
      cardName: card.name
    };
  }
  if (!card) return null;

  if (active.wins_done >= active.wins_req) {
    return {
      line: `🎉  <b>Target Ready to Claim:</b>  <b>${esc(card.name)}</b> (${active.wins_done}/${active.wins_req} Wins)`,
      ready: true,
      cardName: card.name
    };
  }

  // Enforce 4 wins/day vs same opponent
  const dk = dayKey();
  const opp = await env.DB.prepare("SELECT wins FROM club_target_opp_daily WHERE day_key = ? AND user_id = ? AND opp_id = ?")
    .bind(dk, winnerUid, loserUid).first();
  if ((opp?.wins || 0) >= 4) {
    return {
      line: `🎯  <b>Target Progress:</b>  <b>${esc(card.name)}</b> (${active.wins_done}/${active.wins_req})  <i>· Daily limit vs same opponent reached (4/4)</i>`,
      ready: false,
      cardName: card.name
    };
  }

  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO club_target_opp_daily (day_key, user_id, opp_id, wins) VALUES (?, ?, ?, 1)
       ON CONFLICT(day_key, user_id, opp_id) DO UPDATE SET wins = wins + 1`
    ).bind(dk, winnerUid, loserUid),
    env.DB.prepare("UPDATE club_targets SET wins_done = wins_done + 1 WHERE user_id = ?").bind(winnerUid)
  ]);

  const done = active.wins_done + 1;
  if (done >= active.wins_req) {
    return {
      line: `🎉  <b>TARGET COMPLETE!</b>  <b>${esc(card.name)}</b> (${done}/${active.wins_req} Wins) — Ready to Claim!`,
      ready: true,
      cardName: card.name
    };
  }
  return {
    line: `🎯  <b>Target Progress:</b>  <b>${esc(card.name)}</b> — <b>${done}/${active.wins_req} Wins</b> (+1)`,
    ready: false,
    cardName: card.name
  };
}

export async function handleClubTargetCallback(env, origin, cb) {
  await ensureTargetSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1], owner = parts[2];
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const toast = (t, a = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: a });

  if (uid !== owner) return toast("Type /clubtarget to manage your own Target Contract!", true);

  const swapMedia = (imgPath, caption, kb) => tg(env, "editMessageMedia", {
    chat_id: chatId, message_id: msgId,
    media: { type: "photo", media: cardPngUrl(origin, imgPath), caption, parse_mode: "HTML" },
    reply_markup: kb
  });

  if (act === "close") {
    await toast("Closed");
    try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: msgId }); } catch {}
    return;
  }

  if (act === "pick") {
    const cid = parts[3];
    const card = getCardById(cid);
    if (!card) return toast("Player not found!", true);
    await toast(`Inspecting ${card.name}...`);
    try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: msgId }); } catch {}
    const v = await buildOfferView(env, uid, card);
    const png = cardPngUrl(origin, `/img/clubtarget?v=offer&user=${encodeURIComponent(uid)}&cid=${encodeURIComponent(cid)}&t=${Date.now()}`);
    return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap);
  }

  if (act === "lock") {
    const cid = parts[3];
    const card = getCardById(cid);
    if (!card) return toast("Player not found!", true);
    const spec = getTargetSpec(card.ovr);

    const ex = await env.DB.prepare("SELECT 1 FROM club_targets WHERE user_id = ?").bind(uid).first();
    if (ex) return toast("You already have an active target! Type /clubtarget.", true);
    if (await isPlayerOwned(env, uid, cid)) return toast("You already own this player! No catalog duplicates.", true);

    const wk = await getWeeklyUsage(env, uid);
    if (wk.total >= 2) return toast(`Weekly cap reached (2/2)! Resets in ${weekTimeLeft()}.`, true);
    if (spec.isIcon && wk.icons >= 1) return toast(`Weekly 91+ Icon slot used (1/1)! Resets in ${weekTimeLeft()}.`, true);

    await ensureClubUser(env, uid, name);
    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?")
      .bind(spec.fee, uid, spec.fee).run();
    if (!pay.meta?.changes) return toast(`Need ${spec.fee.toLocaleString()} Pitch Coins!`, true);

    const ins = await env.DB.prepare(
      "INSERT OR IGNORE INTO club_targets (user_id, card_id, fee, wins_req, wins_done, is_icon, created_at) VALUES (?, ?, ?, ?, 0, ?, ?)"
    ).bind(uid, cid, spec.fee, spec.wins, spec.isIcon ? 1 : 0, Date.now()).run();
    if (!ins.meta?.changes) {
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(spec.fee, uid).run();
      return toast("Contract already active!");
    }

    await toast(`🎯 Locked ${card.name}! Win ${spec.wins} matches to sign.`);
    const active = { user_id: uid, card_id: cid, fee: spec.fee, wins_req: spec.wins, wins_done: 0, is_icon: spec.isIcon ? 1 : 0 };
    const v = buildActiveView(uid, active, card, wk);
    return swapMedia(`/img/clubtarget?v=active&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "ref") {
    const active = await env.DB.prepare("SELECT * FROM club_targets WHERE user_id = ?").bind(uid).first();
    if (!active) return toast("No active Target Contract!", true);
    const card = getCardById(active.card_id);
    const wk = await getWeeklyUsage(env, uid);
    const v = buildActiveView(uid, active, card, wk);
    await toast("Refreshed!");
    return swapMedia(`/img/clubtarget?v=active&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "can1") {
    const active = await env.DB.prepare("SELECT * FROM club_targets WHERE user_id = ?").bind(uid).first();
    if (!active) return toast("No active target!", true);
    const card = getCardById(active.card_id);
    const ref = Math.floor(active.fee * 0.5);
    await toast("Confirm cancellation");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption:
        `⚠️  <b>CANCEL TARGET CONTRACT?</b>\n\n` +
        `Cancelling <b>${esc(card.name)}</b> (${active.wins_done}/${active.wins_req} wins) will:\n` +
        `• Refund <b>+${ref.toLocaleString()} 🪙</b> (50% of fee)\n` +
        `• Permanently reset your win progress`,
      reply_markup: {
        inline_keyboard: [[
          { text: `🏳️ Confirm Cancel (+${ref} 🪙)`, callback_data: `ct:can2:${uid}` },
          { text: "◀️ Keep Grinding", callback_data: `ct:ref:${uid}` }
        ]]
      }
    });
  }

  if (act === "can2") {
    const active = await env.DB.prepare("SELECT * FROM club_targets WHERE user_id = ?").bind(uid).first();
    if (!active) return toast("Already cancelled!");
    const del = await env.DB.prepare("DELETE FROM club_targets WHERE user_id = ?").bind(uid).run();
    if (!del.meta?.changes) return toast("Already processed!");

    const ref = Math.floor(active.fee * 0.5);
    await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(ref, uid).run();
    const card = getCardById(active.card_id);
    await toast(`Refunded +${ref} Pitch Coins!`);
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: `🏳️  <b>CONTRACT TERMINATED</b>\n\nCancelled target <b>${esc(card?.name || "Player")}</b>.\n🪙 Refunded <b>+${ref.toLocaleString()} Pitch Coins</b> (50%).`,
      reply_markup: { inline_keyboard: [] }
    });
  }

  if (act === "claim") {
    const active = await env.DB.prepare("SELECT * FROM club_targets WHERE user_id = ?").bind(uid).first();
    if (!active || active.wins_done < active.wins_req) return toast("Contract not complete yet!", true);

    const del = await env.DB.prepare("DELETE FROM club_targets WHERE user_id = ? AND wins_done >= wins_req").bind(uid).run();
    if (!del.meta?.changes) return toast("Already claimed!");

    const card = getCardById(active.card_id);
    const wk = weekKey();
    await env.DB.prepare(
      `INSERT INTO club_target_weekly (week_key, user_id, total_done, icons_done) VALUES (?, ?, 1, ?)
       ON CONFLICT(week_key, user_id) DO UPDATE SET total_done = total_done + 1, icons_done = icons_done + excluded.icons_done`
    ).bind(wk, uid, active.is_icon ? 1 : 0).run();

    // 100% Tradeable signing (if pulled from a pack mid-grind, safely auto-upgrades +1 OVR or refunds 100% fee)
    const dup = await env.DB.prepare("SELECT uid, upgrade FROM club_cards WHERE user_id = ? AND card_id = ? AND xi_slot >= 0").bind(uid, card.id).first();
    let signLine = `✅  <b>Signed to your Bench (100% Tradeable)!</b>`;
    if (dup && dup.upgrade < 5) {
      await env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(dup.uid).run();
      signLine = `⚡  <b>Already owned — Upgraded to +${dup.upgrade + 1} OVR!</b>`;
    } else if (dup) {
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(active.fee, uid).run();
      signLine = `🪙  <b>Card already maxed (+5) — Full ${active.fee} 🪙 fee refunded!</b>`;
    } else {
      await env.DB.prepare("INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, 0, 0)")
        .bind(uid, card.id).run();
    }

    // Clear Claim button on trigger message (keeps Full-Time card intact!)
    try { await tg(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: msgId, reply_markup: { inline_keyboard: [] } }); } catch {}
    await toast(`✨ Launching Walkout for ${card.name}!`);

    // Send brand-new 3-Beat Gold Stadium Walkout message
    const rm = RARITY_META[card.rarity] || { name: "MARQUEE", color: "#D4AF37" };
    const sent = await sendCardPhoto(
      env, chatId,
      cardPngUrl(origin, `/img/clubshop?v=walkout&step=1&cid=${encodeURIComponent(card.id)}&t=${Date.now()}`),
      `✨  <b>MARQUEE TARGET UNLOCKED!</b>\n<i>${esc(rm.name)} aura lighting up the tunnel...</i>`,
      null, ""
    );
    const wMsgId = sent?.result?.message_id;
    if (wMsgId) {
      await sleep(1250);
      await tg(env, "editMessageMedia", {
        chat_id: chatId, message_id: wMsgId,
        media: {
          type: "photo",
          media: cardPngUrl(origin, `/img/clubshop?v=walkout&step=2&cid=${encodeURIComponent(card.id)}&t=${Date.now()}`),
            caption: `🏟️  <b>${esc(card.nat)}  ·  ${esc(card.role)}  ·  ${card.ovr} OVR</b>\n<i>Stepping onto the turf...</i>`,
          parse_mode: "HTML"
        }
      });
      await sleep(1150);
      const finalCap =
        `👑  <b>OFFICIAL MARQUEE SIGNING  ·  ${esc(card.name.toUpperCase())}</b>\n\n` +
        `🏏 BAT <b>${card.bat}</b>   ·   ⚾ BWL <b>${card.bwl}</b>   ·   🔥 CLT <b>${card.clutch}</b>\n` +
        `${signLine}`;
      return tg(env, "editMessageMedia", {
        chat_id: chatId, message_id: wMsgId,
        media: {
          type: "photo",
          media: cardPngUrl(origin, `/img/clubcard?cid=${encodeURIComponent(card.id)}&t=${Date.now()}`),
          caption: finalCap,
          parse_mode: "HTML"
        },
        reply_markup: { inline_keyboard: [[{ text: "📋 View Bench", callback_data: `cb:bench:${uid}:0` }]] }
      });
    }
  }
}

// =========================================================================
// OBSIDIAN & GOLD TARGET GRAPHICS (800x460 — Offer / Active / Guide)
// =========================================================================
function targetPortrait(img, card, x, y, size, clipId, col) {
  const init = card.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  if (img) {
    return `<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="16"/></clipPath>` +
           `<image href="${img}" x="${x}" y="${y}" width="${size}" height="${size}" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMin slice"/>` +
           `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="16" fill="none" stroke="${col}" stroke-opacity="0.7" stroke-width="2"/>`;
  }
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="16" fill="#131724" stroke="${col}" stroke-opacity="0.7" stroke-width="2"/>` +
         `<text x="${x + size / 2}" y="${y + size / 2 + 16}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${esc(init)}</text>`;
}

export async function renderClubTargetSvg(env, params) {
  await ensureTargetSchema(env);
  const v = params.get("v") || "guide";
  const uid = params.get("user") || "";
  const u = await env.DB.prepare("SELECT club_name, coins FROM club_users WHERE user_id = ?").bind(uid).first();
  const wk = await getWeeklyUsage(env, uid);

  // 1) GUIDE & TIER SHEET (800x460)
  if (v === "guide") {
        const tiers = [
      ["74 &amp; BELOW", "200 COINS", "1 WIN", "#94A3B8"],
      ["75 – 81 OVR", "450 COINS", "3 WINS", "#38BDF8"],
      ["82 – 87 OVR", "900 COINS", "6 WINS", "#A855F7"],
      ["88 – 90 OVR", "1,250 COINS", "8 WINS", "#34D399"],
      ["91 – 92 ICON", "1,500 COINS", "10 WINS", "#D4AF37"],
      ["93 – 95 ICON", "2,500 COINS", "14 WINS", "#F5B841"],
      ["96 – 97 LEGEND", "4,000 COINS", "18 WINS", "#FB923C"],
      ["98 – 99 GOAT", "5,800 COINS", "25 WINS", "#FF4D6D"]
    ];
    const grid = tiers.map((t, i) => {
      const colIdx = i < 4 ? 0 : 1;
      const rowIdx = i % 4;
      const bx = 42 + colIdx * 366;
      const by = 136 + rowIdx * 64;
      return `
        <rect x="${bx}" y="${by}" width="350" height="52" rx="10" fill="#10131E" stroke="${t[3]}" stroke-opacity="0.45"/>
        <text x="${bx + 16}" y="${by + 32}" fill="${t[3]}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900">${t[0]}</text>
        <text x="${bx + 245}" y="${by + 32}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${t[1]}</text>
        <text x="${bx + 334}" y="${by + 32}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="end">${t[2]}</text>`;
    }).join("");

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="10%" r="70%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.22"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="460" fill="url(#bg)"/><rect width="800" height="460" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/>
  <text x="42" y="58" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="3">MARQUEE TARGET CONTRACTS</text>
  <text x="42" y="94" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900">${esc((u?.club_name || "MY CLUB").toUpperCase())}</text>
  <rect x="532" y="40" width="226" height="48" rx="12" fill="#131724" stroke="#D4AF37" stroke-opacity="0.6"/>
  <text x="645" y="71" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="19" font-weight="900" text-anchor="middle">${(u?.coins || 0).toLocaleString()} COINS</text>
  <line x1="42" y1="114" x2="758" y2="114" stroke="#D4AF37" stroke-opacity="0.25"/>
  ${grid}
  <text x="42" y="420" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800">WEEKLY CAP: ${wk.total}/2 USED  ·  91+ ICON SLOT: ${wk.icons}/1  ·  RESETS IN ${esc(weekTimeLeft().toUpperCase())}</text>
  <text x="758" y="420" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">TYPE /CLUBTARGET &lt;NAME&gt;</text>
</svg>`;
  }

  // 2) OFFER OR ACTIVE TRACKER GRAPHIC (800x460)
  let cid = params.get("cid") || "";
  let active = null;
  if (v === "active") {
    active = await env.DB.prepare("SELECT * FROM club_targets WHERE user_id = ?").bind(uid).first();
    if (active) cid = active.card_id;
  }
  const card = getCardById(cid) || allCards()[0];
  const spec = getTargetSpec(card.ovr);
  const img = await fetchPlayerPhoto(card.name);

  const statBar = (x, y, lbl, val, col) => {
    const w = Math.round((Math.min(100, val) / 100) * 130);
    return `<text x="${x}" y="${y}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900">${lbl} ${val}</text>` +
           `<rect x="${x}" y="${y + 8}" width="130" height="7" rx="3.5" fill="#1E2230"/>` +
           `<rect x="${x}" y="${y + 8}" width="${w}" height="7" rx="3.5" fill="${col}"/>`;
  };

  let bottomBox = "";
  if (active) {
    const ratio = Math.min(1, active.wins_done / Math.max(1, active.wins_req));
    const barW = Math.round(ratio * 432);
    const done = active.wins_done >= active.wins_req;
    bottomBox = `
      <rect x="278" y="254" width="478" height="106" rx="14" fill="#10131E" stroke="${done ? "#34D399" : spec.col}" stroke-opacity="0.65" stroke-width="1.6"/>
      <text x="300" y="286" fill="${done ? "#34D399" : "#D4AF37"}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="2">${done ? "OBJECTIVE COMPLETED  ·  READY TO CLAIM!" : "MATCH GRIND PROGRESS"}</text>
      <text x="734" y="286" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${active.wins_done} / ${active.wins_req} WINS</text>
      <rect x="300" y="308" width="432" height="16" rx="8" fill="#1E2230"/>
      <rect x="300" y="308" width="${barW}" height="16" rx="8" fill="${done ? "#34D399" : spec.col}"/>
            <text x="300" y="346" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800">10 &amp; 20 OVER WINS ONLY  ·  MAX 4/DAY VS SAME OPPONENT</text>`;
  } else {
    bottomBox = `
      <rect x="278" y="254" width="230" height="106" rx="14" fill="#10131E" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.5"/>
      <text x="393" y="284" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">SIGNING FEE</text>
            <text x="393" y="328" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="25" font-weight="900" text-anchor="middle">${spec.fee.toLocaleString()} COINS</text>
      <text x="393" y="350" fill="#64748B" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="800" text-anchor="middle">WALLET: ${(u?.coins || 0).toLocaleString()} COINS</text>

      <rect x="526" y="254" width="230" height="106" rx="14" fill="#10131E" stroke="#38BDF8" stroke-opacity="0.55" stroke-width="1.5"/>
      <text x="641" y="284" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">MATCH OBJECTIVE</text>
      <text x="641" y="328" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900" text-anchor="middle">${spec.wins} WIN${spec.wins > 1 ? "S" : ""}</text>
            <text x="641" y="350" fill="#64748B" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="800" text-anchor="middle">10 &amp; 20 OV WINS ONLY</text>`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="22%" cy="35%" r="65%"><stop offset="0%" stop-color="${spec.col}" stop-opacity="0.26"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="460" fill="url(#bg)"/><rect width="800" height="460" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="${spec.col}" stroke-opacity="0.6" stroke-width="1.8"/>

  <text x="44" y="56" fill="${spec.col}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">${active ? "ACTIVE MARQUEE CONTRACT" : "TARGET CONTRACT OFFER"}  ·  ${spec.tier}</text>
  <text x="756" y="56" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="end">${esc((u?.club_name || "MY CLUB").toUpperCase())}</text>
  <line x1="44" y1="74" x2="756" y2="74" stroke="${spec.col}" stroke-opacity="0.28"/>

  ${targetPortrait(img, card, 48, 102, 196, "tp", spec.col)}
  <rect x="48" y="312" width="196" height="48" rx="12" fill="#10131E" stroke="${spec.col}" stroke-opacity="0.7"/>
  <text x="146" y="344" fill="${spec.col}" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">OVR  ${card.ovr}</text>

  <text x="278" y="138" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900">${esc(card.name.slice(0, 20).toUpperCase())}</text>
  <text x="278" y="168" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800">${esc(card.role)}  ·  ${esc(card.nat)}  ·  ${esc(card.edition.toUpperCase())}</text>

  ${statBar(278, 206, "BAT", card.bat, "#38BDF8")}
  ${statBar(442, 206, "BWL", card.bwl, "#34D399")}
  ${statBar(606, 206, "CLT", card.clutch, "#D4AF37")}

  ${bottomBox}

  <text x="44" y="416" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800">WEEKLY CAP: ${wk.total}/2 USED  ·  91+ ICON SLOT: ${wk.icons}/1  ·  RESETS IN ${esc(weekTimeLeft().toUpperCase())}</text>
</svg>`;
}
