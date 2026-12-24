import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { CLUB_POOL, RARITY_META, getCardById, unpackCard } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { renderCard2Svg, getCardTheme, getCardPlayStyles, formatPlayStylesHtml } from "./club_styles.js";
import { fetchPlayerPhoto } from "./hilo.js";

export const CLUB_FORGE_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_forge_state (
    user_id TEXT PRIMARY KEY,
    sel_json TEXT DEFAULT '[]',
    pick_json TEXT DEFAULT '',
    day_key TEXT DEFAULT '',
    daily_used INTEGER DEFAULT 0,
    total_forged INTEGER DEFAULT 0,
    updated_at INTEGER DEFAULT 0
  )`
];

const DAILY_LIMIT = 3;
const MIN_CARDS = 3;
const MAX_CARDS = 6;
const HARD_CAP_OVR = 98;

let _forgeMigrated = false;
async function ensureForgeSchema(env) {
  if (_forgeMigrated) return;
  for (const q of CLUB_FORGE_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _forgeMigrated = true;
}

const utcDay = () => new Date().toISOString().slice(0, 10);
const normName = (n) => String(n || "").trim().toLowerCase();
const shortName = (n) => {
  const p = String(n || "Player").trim().split(/\s+/);
  return p.length > 1 ? `${p[0][0]}. ${p[p.length - 1]}` : p[0];
};
const initialsOf = (n) =>
  String(n || "PP").trim().split(/\s+/).map((x) => x[0] || "").join("").slice(0, 2).toUpperCase();

// =========================================================================
// 1. DYNAMIC OVR + COIN FEE CALCULATOR (3-6 CARDS, MAX 98 CAP)
// =========================================================================
export function calcForgePreview(selectedRows) {
  const count = (selectedRows || []).length;
  if (!count) {
    return { count: 0, avg: 0, avgDisp: "0.0", minOvr: 0, maxOvr: 0, fee: 0, isPick3: false, ready: false };
  }

  const rawAvg = selectedRows.reduce((s, r) => s + (r.card?.ovr || 0), 0) / count;
  const avg = Math.round(rawAvg);

  if (count < MIN_CARDS) {
    return { count, avg, avgDisp: rawAvg.toFixed(1), minOvr: 0, maxOvr: 0, fee: 0, isPick3: false, ready: false };
  }

  const idx = Math.max(0, Math.min(3, count - 3)); // 0=3c, 1=4c, 2=5c, 3=6c
  let lo, hi;
  if (avg <= 84) {
    [lo, hi] = [[1, 3], [2, 4], [3, 5], [4, 7]][idx];
  } else if (avg <= 89) {
    [lo, hi] = [[1, 2], [1, 3], [2, 4], [3, 5]][idx];
  } else {
    [lo, hi] = [[0, 2], [1, 2], [1, 3], [2, 4]][idx];
  }

  const maxOvr = Math.min(HARD_CAP_OVR, Math.max(70, avg + hi));
  const minOvr = Math.min(maxOvr, Math.min(HARD_CAP_OVR - 1, Math.max(68, avg + lo)));

  let fee = 0;
  if (maxOvr >= 95) fee = 500;
  else if (maxOvr >= 90) fee = 250;
  else if (maxOvr >= 85) fee = 100;

  return {
    count,
    avg,
    avgDisp: rawAvg.toFixed(1),
    minOvr,
    maxOvr,
    fee,
    isPick3: count === MAX_CARDS,
    ready: true
  };
}

// =========================================================================
// 2. DB STATE & ELIGIBLE BENCH HELPERS
// =========================================================================
async function getForgeState(env, userId) {
  await ensureForgeSchema(env);
  const uid = String(userId);
  const dk = utcDay();
  let row = await env.DB.prepare("SELECT * FROM club_forge_state WHERE user_id = ?").bind(uid).first();
  if (!row) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO club_forge_state (user_id, sel_json, pick_json, day_key, daily_used, total_forged, updated_at) VALUES (?, '[]', '', ?, 0, 0, ?)"
    ).bind(uid, dk, Date.now()).run();
    return { user_id: uid, sel: [], picks: [], day_key: dk, daily_used: 0, total_forged: 0 };
  }
  let dailyUsed = Number(row.daily_used || 0);
  if (row.day_key !== dk) {
    dailyUsed = 0;
    await env.DB.prepare("UPDATE club_forge_state SET day_key = ?, daily_used = 0, updated_at = ? WHERE user_id = ?")
      .bind(dk, Date.now(), uid).run();
  }
  let sel = [];
  let picks = [];
  try { sel = JSON.parse(row.sel_json || "[]"); } catch {}
  try { picks = row.pick_json ? JSON.parse(row.pick_json) : []; } catch {}
  if (!Array.isArray(sel)) sel = [];
  if (!Array.isArray(picks)) picks = [];
  return {
    user_id: uid,
    sel: sel.map((x) => Number(x)).filter((x) => Number.isFinite(x)),
    picks,
    day_key: dk,
    daily_used: dailyUsed,
    total_forged: Number(row.total_forged || 0)
  };
}

async function getActiveEvoCardUid(env, userId) {
  try {
    const row = await env.DB.prepare(
      "SELECT card_uid FROM club_evo_lab WHERE user_id = ? AND stage IN (1, 2)"
    ).bind(String(userId)).first();
    return Number(row?.card_uid || 0);
  } catch {
    return 0;
  }
}

async function getForgeableBench(env, userId) {
  const evoUid = await getActiveEvoCardUid(env, userId);
  const res = await env.DB.prepare(
    "SELECT uid, card_id, upgrade, untradeable FROM club_cards WHERE user_id = ? AND xi_slot = 0 ORDER BY uid DESC"
  ).bind(String(userId)).all();
  return (res.results || [])
    .filter((r) => Number(r.uid) !== evoUid)
    .map((r) => ({ ...r, uid: Number(r.uid), upgrade: Number(r.upgrade || 0), card: getCardById(r.card_id, r.upgrade || 0) }))
    .filter((x) => x.card)
    .sort((a, b) => (a.card.ovr - b.card.ovr) || (a.uid - b.uid)); // Lowest OVR first for fast fodder clearing
}

async function getUserOwnershipMaps(env, userId) {
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(String(userId)).all();
  const ownedByName = new Map();
  const maxedNames = new Set();
  for (const r of res.results || []) {
    const c = getCardById(r.card_id, r.upgrade || 0);
    if (!c) continue;
    const k = normName(c.name);
    if (c.ovr >= 99 || Number(r.upgrade || 0) >= 5) maxedNames.add(k);
    const prev = ownedByName.get(k);
    if (!prev || c.ovr > prev.card.ovr) ownedByName.set(k, { ...r, uid: Number(r.uid), upgrade: Number(r.upgrade || 0), card: c });
  }
  return { ownedByName, maxedNames };
}

// =========================================================================
// 3. SMART CARD ROLLER (NO BURN-BACK · NO 99 REPEATS · HARD 98 CAP)
// =========================================================================
function rollForgeCards(minOvr, maxOvr, countNeeded, burnedNames, maxedNames) {
  const all = CLUB_POOL.map((row) => unpackCard(row, 0)).filter((c) => c && c.ovr <= HARD_CAP_OVR);
  const picked = [];
  const usedNames = new Set([...burnedNames]);

  for (let i = 0; i < countNeeded; i++) {
    const isCrit = Math.random() < 0.22; // 22% Molten Crit toward top of band
    const ok = (c) => !usedNames.has(normName(c.name)) && !maxedNames.has(normName(c.name));

    let pool = [];
    if (isCrit) {
      pool = all.filter((c) => c.ovr >= Math.max(minOvr, maxOvr - 1) && c.ovr <= maxOvr && ok(c));
    }
    if (!pool.length) {
      pool = all.filter((c) => c.ovr >= minOvr && c.ovr <= maxOvr && ok(c));
    }
    if (!pool.length) {
      pool = all.filter((c) => c.ovr >= Math.max(65, minOvr - 2) && c.ovr <= maxOvr && ok(c));
    }
    if (!pool.length) {
      pool = all.filter((c) => c.ovr <= maxOvr && !usedNames.has(normName(c.name)));
    }
    if (!pool.length) {
      pool = all.filter((c) => c.ovr <= HARD_CAP_OVR);
    }

    const chosen = pool[Math.floor(Math.random() * pool.length)] || all[0];
    picked.push({ id: chosen.id, crit: isCrit && chosen.ovr >= maxOvr });
    usedNames.add(normName(chosen.name));
  }

  return picked;
}

// Grants forged card as TRADEABLE (untradeable = 0) with smart duplicate promotion/upgrade
async function grantForgedCard(env, userId, cardId) {
  const uid = String(userId);
  const incoming = getCardById(cardId, 0);
  const { ownedByName } = await getUserOwnershipMaps(env, uid);
  const dup = ownedByName.get(normName(incoming.name));

  if (dup) {
    if (incoming.ovr > dup.card.ovr) {
      const nextUpg = incoming.ovr >= 99 ? 0 : Math.min(5, dup.upgrade);
      await env.DB.prepare("UPDATE club_cards SET card_id = ?, upgrade = ?, untradeable = 0 WHERE uid = ?")
        .bind(cardId, nextUpg, dup.uid).run();
      return { status: "promoted", card: getCardById(cardId, nextUpg), upg: nextUpg };
    }
    if (dup.card.ovr < 99 && dup.upgrade < 5) {
      const nextUpg = dup.upgrade + 1;
      await env.DB.prepare("UPDATE club_cards SET upgrade = ? WHERE uid = ?").bind(nextUpg, dup.uid).run();
      return { status: "upgraded", card: getCardById(dup.card_id, nextUpg), upg: nextUpg };
    }
    const refund = RARITY_META[incoming.rarity]?.sell || 100;
    await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(refund, uid).run();
    return { status: "maxed", card: incoming, upg: 0, refund };
  }

  await env.DB.prepare(
    "INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, 0, 0)"
  ).bind(uid, cardId).run();
  return { status: "signed", card: incoming, upg: 0 };
}

// =========================================================================
// 4. VIEW BUILDERS (HUB PICKER · CONFIRM REVIEW · 1-OF-3 PICK)
// =========================================================================
function buildHubView(user, state, bench, page = 0) {
  const uid = user.user_id;
  const selSet = new Set(state.sel);
  const selectedRows = bench.filter((b) => selSet.has(b.uid));
  const prev = calcForgePreview(selectedRows);
  const left = Math.max(0, DAILY_LIMIT - state.daily_used);

  const perPage = 6;
  const totalPages = Math.max(1, Math.ceil(bench.length / perPage));
  const p = Math.max(0, Math.min(page, totalPages - 1));
  const slice = bench.slice(p * perPage, p * perPage + perPage);

  const rows = [];
  for (let i = 0; i < slice.length; i += 2) {
    const r = [];
    for (const item of slice.slice(i, i + 2)) {
      const on = selSet.has(item.uid);
      const upgTag = item.upgrade > 0 ? `+${item.upgrade}` : "";
      r.push({
        text: `${on ? "🔥" : "☐"} ${shortName(item.card.name)} (${item.card.ovr}${upgTag})`,
        callback_data: `fg:tog:${uid}:${item.uid}:${p}`
      });
    }
    rows.push(r);
  }

  // Pagination row
  if (totalPages > 1) {
    const nav = [];
    if (p > 0) nav.push({ text: "⬅️ Prev", callback_data: `fg:pg:${uid}:${p - 1}` });
    nav.push({ text: `📄 ${p + 1}/${totalPages}`, callback_data: `fg:pg:${uid}:${p}` });
    if (p < totalPages - 1) nav.push({ text: "Next ➡️", callback_data: `fg:pg:${uid}:${p + 1}` });
    rows.push(nav);
  }

  // Helper row
  rows.push([
    { text: "⚡ Auto-Fill 6 Lowest", callback_data: `fg:auto:${uid}` },
    { text: "🧹 Clear", callback_data: `fg:clr:${uid}` }
  ]);

  // Primary Action CTA
  if (prev.ready && left > 0) {
    const feeTxt = prev.fee > 0 ? ` · ${prev.fee} 🪙` : " · FREE";
    const pickTxt = prev.isPick3 ? " [1-of-3]" : "";
    rows.push([{
      text: `🔥 FORGE ${prev.count} CARDS → ${prev.minOvr}–${prev.maxOvr} OVR${pickTxt}${feeTxt}`,
      callback_data: `fg:rev:${uid}`
    }]);
  } else if (left <= 0) {
    rows.push([{ text: "⏳ Daily Limit Reached (3/3 — Resets 00:00 UTC)", callback_data: `fg:hub:${uid}` }]);
  }

  const selList = selectedRows.length
    ? selectedRows.map((x) => `<code>${esc(shortName(x.card.name))} (${x.card.ovr})</code>`).join(", ")
    : "<i>None selected — tap 3 to 6 Bench players below</i>";

  const outLine = prev.ready
    ? `🎯 <b>Projected Output:</b> <code>${prev.minOvr}–${prev.maxOvr} OVR</code>${prev.isPick3 ? "  ·  <b>🎁 1-OF-3 PICK ACTIVE!</b>" : ""}\n` +
      `💰 <b>Forge Fee:</b> ${prev.fee > 0 ? `<code>${prev.fee} 🪙</code>` : "<b>FREE</b>"}  ·  🔓 <b>Tradeable</b>`
    : `📊 Select <b>${Math.max(0, MIN_CARDS - prev.count)} more</b> bench card(s) to unlock the Forge. <i>(Select 6 for a 1-of-3 Player Pick!)</i>`;

  const cap =
    `🔥 <b>SQUAD FORGE · DYNAMIC ANVIL</b>\n` +
    `🏟️ <b>${esc(user.club_name)}</b>  ·  🪙 <code>${(user.coins || 0).toLocaleString()}</code>  ·  Daily: <b>${left}/${DAILY_LIMIT} left</b>\n\n` +
    `⚒️ <b>Anvil Slots (${prev.count}/6 · Avg ${prev.avgDisp}):</b>\n${selList}\n\n` +
    `${outLine}`;

  return { cap, kb: { inline_keyboard: rows } };
}

function buildReviewView(user, selectedRows, prev) {
  const uid = user.user_id;
  const burnLines = selectedRows
    .map((x, i) => `${i + 1}. <b>${esc(x.card.name)}</b> (${x.card.ovr} OVR · ${x.card.role}${x.upgrade ? ` +${x.upgrade}` : ""})`)
    .join("\n");

  const cap =
    `⚠️ <b>CONFIRM SQUAD FORGE</b>\n` +
    `🔥 <b>Permanently Burning ${prev.count} Bench Cards (Avg ${prev.avgDisp}):</b>\n` +
    `<blockquote>${burnLines}</blockquote>\n` +
    `🎯 <b>Guaranteed Range:</b> <b>${prev.minOvr}–${prev.maxOvr} OVR</b> (Hard Cap 98 · Tradeable)\n` +
    `🎁 <b>Format:</b> ${prev.isPick3 ? "<b>1-of-3 Player Pick Board</b>" : "Single Card 2.0 Reveal"}\n` +
    `💰 <b>Fee:</b> ${prev.fee > 0 ? `<b>${prev.fee} Pitch Coins</b> (Wallet: ${(user.coins || 0).toLocaleString()})` : "<b>FREE</b>"}`;

  const kb = {
    inline_keyboard: [
      [{ text: `🔥 IGNITE FORGE${prev.fee > 0 ? ` (-${prev.fee} 🪙)` : ""}`, callback_data: `fg:go:${uid}` }],
      [{ text: "⬅️ Back & Edit Selection", callback_data: `fg:hub:${uid}` }]
    ]
  };
  return { cap, kb };
}

function buildPick3View(user, picks) {
  const uid = user.user_id;
  const cards = picks.map((p) => ({ ...p, card: getCardById(p.id, 0) })).filter((x) => x.card);
  const lines = cards.map((x, i) => {
    const ps = getCardPlayStyles(x.card);
    const psTxt = ps.length ? ` · ${ps[0].emoji} ${ps[0].short}${ps[0].suffix}` : "";
    return `<b>${i + 1}. ${esc(x.card.name)}</b> — <b>${x.card.ovr} OVR</b> (${x.card.role} · ${x.card.nat})${psTxt}${x.crit ? " 🔥" : ""}`;
  }).join("\n");

  const kbRows = cards.map((x, i) => [{
    text: `✅ Pick #${i + 1}: ${x.card.name} (${x.card.ovr} ${x.card.role})`,
    callback_data: `fg:pick:${uid}:${i}`
  }]);

  const cap =
    `🔥 <b>6-CARD FORGE COMPLETE · 1-OF-3 PLAYER PICK!</b>\n` +
    `🏟️ <b>${esc(user.club_name)}</b> — Choose <b>1 Tradeable Star</b> to sign to your Club:\n\n` +
    `${lines}\n\n` +
    `<i>Tap your favorite player below to claim them on a Card 2.0 Shield!</i>`;

  return { cap, kb: { inline_keyboard: kbRows } };
}

// =========================================================================
// 5. PUBLIC COMMAND & CALLBACK HANDLERS
// =========================================================================
export async function showClubForge(env, origin, chatId, userId, firstName, replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const state = await getForgeState(env, userId);

  // Resume pending 1-of-3 pick if manager closed chat before choosing
  if (state.picks.length) {
    const v = buildPick3View(user, state.picks);
    const png = cardPngUrl(origin, `/img/clubforge?v=pick&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
    return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
  }

  const bench = await getForgeableBench(env, userId);
  // Clean stale selection IDs that are no longer on bench
  const validSet = new Set(bench.map((b) => b.uid));
  const cleanedSel = state.sel.filter((id) => validSet.has(id));
  if (cleanedSel.length !== state.sel.length) {
    state.sel = cleanedSel;
    await env.DB.prepare("UPDATE club_forge_state SET sel_json = ?, updated_at = ? WHERE user_id = ?")
      .bind(JSON.stringify(cleanedSel), Date.now(), String(userId)).run();
  }

  const v = buildHubView(user, state, bench, 0);
  const png = cardPngUrl(origin, `/img/clubforge?v=hub&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function handleClubForgeCallback(env, origin, cb) {
  await ensureForgeSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const ownerId = parts[2];
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;

  const toast = (text, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (uid !== ownerId) return toast("Type /clubforge to open your own Squad Forge!", true);

  const swapMedia = (path, caption, reply_markup) =>
    tg(env, "editMessageMedia", {
      chat_id: chatId,
      message_id: msgId,
      media: { type: "photo", media: cardPngUrl(origin, path), caption, parse_mode: "HTML" },
      reply_markup
    });

  const editCap = (caption, reply_markup) =>
    tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption, parse_mode: "HTML", reply_markup
    });

  const { user } = await ensureClubUser(env, uid, name);
  const state = await getForgeState(env, uid);

  // --- CLAIM 1-OF-3 PICK ---
  if (act === "pick") {
    const idx = parseInt(parts[3] || "0", 10);
    if (!state.picks.length || !state.picks[idx]) {
      return toast("This pick has already been claimed!", true);
    }
    const chosen = state.picks[idx];
    const lock = await env.DB.prepare(
      "UPDATE club_forge_state SET pick_json = '', updated_at = ? WHERE user_id = ? AND pick_json != ''"
    ).bind(Date.now(), uid).run();
    if (!lock.meta?.changes) return toast("Already claimed!", true);

    const res = await grantForgedCard(env, uid, chosen.id);
    const c = res.card;
    const psHtml = formatPlayStylesHtml(c);
    const statusLine = res.status === "promoted"
      ? `⬆️ <b>PROMOTED</b> your existing copy to <b>${c.ovr} OVR</b> (Tradeable)!`
      : res.status === "upgraded"
        ? `⚡ <b>DUPLICATE UPGRADED</b> to <b>+${res.upg} (${c.ovr} OVR)</b>!`
        : res.status === "maxed"
          ? `🪙 Already maxed — converted to <b>+${res.refund} Pitch Coins</b>!`
          : `✅ <b>SIGNED TO BENCH</b> (Tradeable on /clubmarket)!`;

    await toast(`🔥 Signed ${c.name} (${c.ovr} OVR)!`);
    const cap =
      `🔥 <b>FORGE PICK CLAIMED!${chosen.crit ? " · MOLTEN CRIT!" : ""}</b>\n` +
      `⭐ <b>${esc(c.name)}</b> (${c.ovr} OVR · ${c.role} · ${c.nat})\n` +
      `${psHtml ? `${psHtml}\n` : ""}` +
      `${statusLine}`;
    const kb = {
      inline_keyboard: [[
        { text: "🔥 Forge Again", callback_data: `fg:hub:${uid}` },
        { text: "📋 Playing XI", callback_data: `cb:xi:${uid}` }
      ]]
    };
    return swapMedia(`/img/clubforge?v=reveal&cid=${encodeURIComponent(c.id)}&upg=${res.upg || 0}&t=${Date.now()}`, cap, kb);
  }

  // If user has an unclaimed 1-of-3 pick, always route them back to it
  if (state.picks.length) {
    await toast("Pick 1 of your 3 forged stars first!", true);
    const v = buildPick3View(user, state.picks);
    return swapMedia(`/img/clubforge?v=pick&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  const bench = await getForgeableBench(env, uid);
  const validSet = new Set(bench.map((b) => b.uid));
  state.sel = state.sel.filter((id) => validSet.has(id));

  // --- FAST CARD TOGGLE (INSTANT CAPTION EDIT) ---
  if (act === "tog") {
    const cuid = parseInt(parts[3] || "0", 10);
    const page = parseInt(parts[4] || "0", 10);
    if (!validSet.has(cuid)) return toast("Card is no longer on Bench!", true);

    const pos = state.sel.indexOf(cuid);
    if (pos >= 0) {
      state.sel.splice(pos, 1);
      await toast("Removed from Anvil");
    } else {
      if (state.sel.length >= MAX_CARDS) return toast("Max 6 cards! Tap Forge or remove 1.", true);
      state.sel.push(cuid);
      await toast(`Added (${state.sel.length}/6)`);
    }
    await env.DB.prepare("UPDATE club_forge_state SET sel_json = ?, updated_at = ? WHERE user_id = ?")
      .bind(JSON.stringify(state.sel), Date.now(), uid).run();
    const v = buildHubView(user, state, bench, page);
    return editCap(v.cap, v.kb);
  }

  // --- PAGINATION ---
  if (act === "pg") {
    const page = parseInt(parts[3] || "0", 10);
    await toast(`Page ${page + 1}`);
    const v = buildHubView(user, state, bench, page);
    return editCap(v.cap, v.kb);
  }

  // --- AUTO-FILL 6 LOWEST UN-UPGRADED BENCH CARDS ---
    if (act === "auto") {
    const unUpgraded = bench.filter((b) => b.upgrade === 0);
    const source = unUpgraded.length >= MIN_CARDS ? unUpgraded : bench;
    if (source.length < MIN_CARDS) return toast(`Need at least ${MIN_CARDS} Bench players to Forge!`, true);
    state.sel = source.slice(0, MAX_CARDS).map((b) => b.uid);
    await env.DB.prepare("UPDATE club_forge_state SET sel_json = ?, updated_at = ? WHERE user_id = ?")
      .bind(JSON.stringify(state.sel), Date.now(), uid).run();
    await toast(`⚡ Auto-filled ${state.sel.length} lowest Bench cards!`);
    const v = buildHubView(user, state, bench, 0);
    return editCap(v.cap, v.kb);
  }

  if (act === "clr") {
    state.sel = [];
    await env.DB.prepare("UPDATE club_forge_state SET sel_json = '[]', updated_at = ? WHERE user_id = ?")
      .bind(Date.now(), uid).run();
    await toast("Cleared Anvil slots");
    const v = buildHubView(user, state, bench, 0);
    return editCap(v.cap, v.kb);
  }

  if (act === "hub") {
    await toast("Squad Forge ready");
    const v = buildHubView(user, state, bench, 0);
    return swapMedia(`/img/clubforge?v=hub&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "rev") {
    if (state.daily_used >= DAILY_LIMIT) return toast("Daily Forge limit reached (3/3)!", true);
    const selSet = new Set(state.sel);
    const selectedRows = bench.filter((b) => selSet.has(b.uid));
    if (selectedRows.length < MIN_CARDS || selectedRows.length > MAX_CARDS) {
      return toast(`Select ${MIN_CARDS} to ${MAX_CARDS} Bench cards first!`, true);
    }
    const prev = calcForgePreview(selectedRows);
    await toast("Review cards before burning!");
    const v = buildReviewView(user, selectedRows, prev);
    return swapMedia(`/img/clubforge?v=review&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "go") {
    if (state.daily_used >= DAILY_LIMIT) return toast("Daily Forge limit reached (3/3)!", true);
    const selSet = new Set(state.sel);
    const selectedRows = bench.filter((b) => selSet.has(b.uid));
    if (selectedRows.length < MIN_CARDS || selectedRows.length > MAX_CARDS) {
      return toast("Selection expired — re-select cards!", true);
    }

    const prev = calcForgePreview(selectedRows);
    if (prev.fee > 0 && (user.coins || 0) < prev.fee) {
      return toast(`Need ${prev.fee} Pitch Coins! You have ${user.coins || 0}.`, true);
    }

    const lock = await env.DB.prepare(
      "UPDATE club_forge_state SET daily_used = daily_used + 1, total_forged = total_forged + 1, sel_json = '[]', updated_at = ? WHERE user_id = ? AND day_key = ? AND daily_used < ? AND pick_json = ''"
    ).bind(Date.now(), uid, state.day_key, DAILY_LIMIT).run();
    if (!lock.meta?.changes) return toast("Already processing or daily limit hit!", true);

    if (prev.fee > 0) {
      const pay = await env.DB.prepare(
        "UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?"
      ).bind(prev.fee, uid, prev.fee).run();
      if (!pay.meta?.changes) {
        await env.DB.prepare("UPDATE club_forge_state SET daily_used = MAX(0, daily_used - 1), total_forged = MAX(0, total_forged - 1) WHERE user_id = ?").bind(uid).run();
        return toast(`Need ${prev.fee} Pitch Coins!`, true);
      }
    }

    const burnStmts = selectedRows.map((r) =>
      env.DB.prepare("DELETE FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot = 0").bind(r.uid, uid)
    );
    await env.DB.batch(burnStmts);

    const burnedNames = new Set(selectedRows.map((r) => normName(r.card.name)));
    const { maxedNames } = await getUserOwnershipMaps(env, uid);
    const rolled = rollForgeCards(prev.minOvr, prev.maxOvr, prev.isPick3 ? 3 : 1, burnedNames, maxedNames);

    if (prev.isPick3 && rolled.length >= 3) {
      await env.DB.prepare("UPDATE club_forge_state SET pick_json = ?, updated_at = ? WHERE user_id = ?")
        .bind(JSON.stringify(rolled), Date.now(), uid).run();
      await toast("🔥 6-Card Forge Complete! Pick 1 of 3!");
      const v = buildPick3View(user, rolled);
      return swapMedia(`/img/clubforge?v=pick&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
    }

    const hit = rolled[0];
    const res = await grantForgedCard(env, uid, hit.id);
    const c = res.card;
    const psHtml = formatPlayStylesHtml(c);
    const statusLine = res.status === "promoted"
      ? `⬆️ <b>PROMOTED</b> your existing copy to <b>${c.ovr} OVR</b> (Tradeable)!`
      : res.status === "upgraded"
        ? `⚡ <b>DUPLICATE UPGRADED</b> to <b>+${res.upg} (${c.ovr} OVR)</b>!`
        : res.status === "maxed"
          ? `🪙 Already maxed — converted to <b>+${res.refund} Pitch Coins</b>!`
          : `✅ <b>SIGNED TO BENCH</b> (Tradeable on /clubmarket)!`;

    await toast(`🔥 Forged ${c.name} (${c.ovr} OVR)!`);
    const cap =
      `🔥 <b>SQUAD FORGE COMPLETE!${hit.crit ? " · MOLTEN CRIT!" : ""}</b>\n` +
      `⭐ <b>${esc(c.name)}</b> (${c.ovr} OVR · ${c.role} · ${c.nat})\n` +
      `${psHtml ? `${psHtml}\n` : ""}` +
      `${statusLine}\n` +
      `<i>Burned ${prev.count} cards (Avg ${prev.avgDisp}) → Band ${prev.minOvr}–${prev.maxOvr} OVR.</i>`;

    const kb = {
      inline_keyboard: [[
        { text: "🔥 Forge Again", callback_data: `fg:hub:${uid}` },
        { text: "📋 Playing XI", callback_data: `cb:xi:${uid}` }
      ]]
    };
    return swapMedia(`/img/clubforge?v=reveal&cid=${encodeURIComponent(c.id)}&upg=${res.upg || 0}&t=${Date.now()}`, cap, kb);
  }

  return toast("Done");
}

export async function renderClubForgeSvg(env, sp) {
  await ensureForgeSchema(env);
  const v = sp.get("v") || "hub";
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  if (v === "reveal") {
    const cid = sp.get("cid") || "";
    const upg = parseInt(sp.get("upg") || "0", 10);
    const card = getCardById(cid, upg);
    if (card) {
      let photo = null;
      try { photo = await fetchPlayerPhoto(card.name); } catch {}
      return renderCard2Svg(card, photo, { upgrade: upg });
    }
  }

  const userId = String(sp.get("user") || "");
  const user = await env.DB.prepare("SELECT club_name, coins FROM club_users WHERE user_id = ?").bind(userId).first()
    || { club_name: "MY CLUB", coins: 0 };
  const state = await getForgeState(env, userId);

  if (v === "pick" && state.picks.length) {
    const items = state.picks.slice(0, 3).map((p) => ({ ...p, card: getCardById(p.id, 0) })).filter((x) => x.card);
    const photos = await Promise.all(items.map(async (x) => {
      try { return await fetchPlayerPhoto(x.card.name); } catch { return null; }
    }));

    let defs = "", cardsSvg = "";
    const cw = 278, ch = 390;

    items.forEach((item, i) => {
      const c = item.card;
      const t = getCardTheme(c.ovr, false);
      const pss = getCardPlayStyles(c);
      const x = 36 + i * (cw + 27), y = 132, cid = `fp${i}`, uri = photos[i];

      defs += `<clipPath id="${cid}"><rect x="0" y="0" width="${cw}" height="${ch}" rx="18"/></clipPath>`;

      const imgEl = uri
        ? `<image href="${uri}" x="0" y="0" width="${cw}" height="268" preserveAspectRatio="xMidYMin slice"/>`
        : `<polygon points="${cw / 2},72 ${cw / 2 + 56},132 ${cw / 2},192 ${cw / 2 - 56},132" fill="${t.bg2}" stroke="${t.border1}" stroke-width="2"/>
           <text x="${cw / 2}" y="146" text-anchor="middle" font-family="${FONT}" font-size="42" font-weight="900" fill="${t.accent}">${esc(initialsOf(c.name))}</text>`;

      const psTag = pss.length
        ? `<rect x="20" y="348" width="${cw - 40}" height="26" rx="13" fill="${pss[0].bg}" stroke="${pss[0].border}" stroke-width="1.2"/>
           <text x="${cw / 2}" y="365" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="900" letter-spacing="1" fill="${pss[0].color}">${esc(pss[0].short)}${pss[0].suffix}</text>`
        : `<text x="${cw / 2}" y="365" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="1.5" fill="${t.accent}">${esc(t.label)} · TRADEABLE</text>`;

      cardsSvg += `
        <g transform="translate(${x},${y})">
          <rect width="${cw}" height="${ch}" rx="18" fill="${t.bg1}" stroke="${item.crit ? "#FDE047" : t.border1}" stroke-width="${item.crit ? 3.2 : 2.2}"/>
          <g clip-path="url(#${cid})">${imgEl}<rect x="0" y="156" width="${cw}" height="${ch - 156}" fill="url(#pickFade)"/></g>
          <rect x="14" y="14" width="64" height="90" rx="12" fill="${t.pillBg}" fill-opacity="0.92" stroke="${t.border1}" stroke-width="1.3"/>
          <text x="46" y="52" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="${t.accent}">${c.ovr}</text>
          <text x="46" y="76" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="#FFFFFF">${esc(c.role)}</text>
          <text x="46" y="94" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">${esc(String(c.nat || "INT").toUpperCase())}</text>
          <rect x="${cw - 86}" y="14" width="72" height="26" rx="13" fill="#1C0B06" stroke="${item.crit ? "#FDE047" : "#F97316"}" stroke-width="1.2"/>
          <text x="${cw - 50}" y="31" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="900" fill="${item.crit ? "#FDE047" : "#FB923C"}">${item.crit ? "CRIT #" + (i + 1) : "PICK #" + (i + 1)}</text>
          <text x="${cw / 2}" y="274" text-anchor="middle" font-family="${FONT}" font-size="${c.name.length > 15 ? 18 : 21}" font-weight="900" fill="#FFFFFF">${esc(c.name.toUpperCase().slice(0, 18))}</text>
          <rect x="18" y="290" width="${cw - 36}" height="46" rx="10" fill="#070505" fill-opacity="0.90" stroke="${t.border2}" stroke-opacity="0.5"/>
          <text x="58" y="307" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#94A3B8">BAT</text>
          <text x="58" y="327" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="#FFFFFF">${c.bat}</text>
          <text x="${cw / 2}" y="307" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#94A3B8">BWL</text>
          <text x="${cw / 2}" y="327" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="#FFFFFF">${c.bwl}</text>
          <text x="${cw - 58}" y="307" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#94A3B8">CLT</text>
          <text x="${cw - 58}" y="327" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="${t.accent}">${c.clutch}</text>
          ${psTag}
        </g>`;
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="560" viewBox="0 0 960 560">
      <defs>
        <linearGradient id="pickBg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#190A06"/><stop offset="55%" stop-color="#0C0707"/><stop offset="100%" stop-color="#050406"/></linearGradient>
        <linearGradient id="pickFade" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#080607" stop-opacity="0"/><stop offset="48%" stop-color="#080607" stop-opacity="0.88"/><stop offset="100%" stop-color="#080607" stop-opacity="0.99"/></linearGradient>
        ${defs}
      </defs>
      <rect width="960" height="560" fill="url(#pickBg)"/>
      <rect x="18" y="18" width="924" height="524" rx="22" fill="none" stroke="#F97316" stroke-opacity="0.55" stroke-width="1.8"/>
      <text x="480" y="58" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="900" letter-spacing="3.5" fill="#FB923C">SQUAD FORGE · 6-CARD BONUS UNLOCKED</text>
      <text x="480" y="102" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="#FFFFFF">CHOOSE 1 OF 3 TRADEABLE STARS</text>
      ${cardsSvg}
    </svg>`;
  }

  if (v === "review") {
    const bench = await getForgeableBench(env, userId);
    const selSet = new Set(state.sel);
    const selected = bench.filter((b) => selSet.has(b.uid));
    const prev = calcForgePreview(selected);
    let slotsSvg = "";
    for (let i = 0; i < 6; i++) {
      const sx = 44 + (i % 3) * 276, sy = 148 + Math.floor(i / 3) * 86, item = selected[i];
      if (item) {
        const t = getCardTheme(item.card.ovr, false);
        slotsSvg += `
          <rect x="${sx}" y="${sy}" width="260" height="72" rx="14" fill="#170C08" stroke="#F97316" stroke-width="1.6"/>
          <rect x="${sx + 12}" y="${sy + 14}" width="48" height="44" rx="10" fill="#0B0605" stroke="${t.border1}" stroke-width="1.2"/>
          <text x="${sx + 36}" y="${sy + 43}" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="900" fill="${t.accent}">${item.card.ovr}</text>
          <text x="${sx + 72}" y="${sy + 34}" font-family="${FONT}" font-size="15" font-weight="900" fill="#FFFFFF">${esc(shortName(item.card.name).toUpperCase().slice(0, 14))}</text>
          <text x="${sx + 72}" y="${sy + 54}" font-family="${FONT}" font-size="11.5" font-weight="800" fill="#FB923C">${item.card.role} · ${item.card.nat} · BURNING</text>`;
      } else {
        slotsSvg += `
          <rect x="${sx}" y="${sy}" width="260" height="72" rx="14" fill="#0D0807" stroke="#33221D" stroke-dasharray="5,5" stroke-width="1.4"/>
          <text x="${sx + 130}" y="${sy + 41}" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="800" fill="#6B4F47">EMPTY SLOT #${i + 1}</text>`;
      }
    }
    return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="490" viewBox="0 0 900 490">
      <rect width="900" height="490" fill="#0A0606"/>
      <rect x="20" y="20" width="860" height="450" rx="22" fill="#130A07" stroke="#F97316" stroke-width="2"/>
      <text x="48" y="60" font-family="${FONT}" font-size="12.5" font-weight="900" letter-spacing="3" fill="#FB923C">MOLTEN CRUCIBLE · CONFIRM BURN</text>
      <text x="48" y="106" font-family="${FONT}" font-size="34" font-weight="900" fill="#FFFFFF">${prev.count} CARDS LOCKED (AVG ${prev.avgDisp})</text>
      <rect x="654" y="42" width="198" height="72" rx="14" fill="#1C0D07" stroke="#FDE047" stroke-width="1.5"/>
      <text x="753" y="68" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">OUTPUT RANGE</text>
      <text x="753" y="102" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="900" fill="#FDE047">${prev.minOvr}–${prev.maxOvr} OVR</text>
      ${slotsSvg}
      <rect x="44" y="340" width="812" height="104" rx="16" fill="#1B0D07" stroke="#EA580C" stroke-width="1.5"/>
      <text x="450" y="378" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="900" fill="#FDE047">${prev.isPick3 ? "6-CARD BONUS: 1-OF-3 PLAYER PICK BOARD" : "SINGLE CARD 2.0 SHIELD REVEAL"}</text>
      <text x="450" y="414" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#FED7AA">FEE: ${prev.fee > 0 ? prev.fee + " COINS" : "FREE"}  ·  HARD CAP: 98 OVR  ·  TRADEABLE OUTPUT  ·  NO BURN-BACK</text>
    </svg>`;
  }

  const left = Math.max(0, DAILY_LIMIT - state.daily_used);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="470" viewBox="0 0 900 470">
    <defs><linearGradient id="fgBg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#1A0B07"/><stop offset="55%" stop-color="#0D0707"/><stop offset="100%" stop-color="#060507"/></linearGradient></defs>
    <rect width="900" height="470" fill="url(#fgBg)"/>
    <rect x="20" y="20" width="860" height="430" rx="22" fill="none" stroke="#F97316" stroke-opacity="0.65" stroke-width="1.8"/>
    <text x="48" y="64" font-family="${FONT}" font-size="12.5" font-weight="900" letter-spacing="3.2" fill="#FB923C">PRIME PITCH 2.0 · MOLTEN ANVIL</text>
    <text x="48" y="112" font-family="${FONT}" font-size="40" font-weight="900" fill="#FFFFFF">SQUAD FORGE</text>
    <text x="48" y="144" font-family="${FONT}" font-size="14" font-weight="700" fill="#CBD5E1">MELT 3 TO 6 BENCH CARDS INTO HIGHER-OVR TRADEABLE STARS (CAP 98)</text>
    <rect x="598" y="40" width="122" height="72" rx="14" fill="#170C08" stroke="#F97316" stroke-width="1.4"/>
    <text x="659" y="64" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">DAILY LEFT</text>
    <text x="659" y="98" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FB923C">${left}/${DAILY_LIMIT}</text>
    <rect x="734" y="40" width="122" height="72" rx="14" fill="#170C08" stroke="#FDE047" stroke-width="1.4"/>
    <text x="795" y="64" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">FORGED</text>
    <text x="795" y="98" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FDE047">${state.total_forged}</text>
    <rect x="48" y="178" width="256" height="148" rx="16" fill="#130A08" stroke="#F97316" stroke-opacity="0.55"/>
    <text x="70" y="212" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1.5" fill="#FB923C">DYNAMIC SCALING</text>
    <text x="70" y="246" font-family="${FONT}" font-size="15" font-weight="800" fill="#FFFFFF">3 Cards: +1 to +3 OVR</text>
    <text x="70" y="274" font-family="${FONT}" font-size="15" font-weight="800" fill="#FFFFFF">5 Cards: +2 to +5 OVR</text>
    <text x="70" y="302" font-family="${FONT}" font-size="15" font-weight="900" fill="#FDE047">6 Cards: +4 to +7 OVR</text>
    <rect x="322" y="178" width="256" height="148" rx="16" fill="#180D07" stroke="#FDE047" stroke-opacity="0.7"/>
    <text x="344" y="212" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1.5" fill="#FDE047">6-CARD JACKPOT</text>
    <text x="344" y="250" font-family="${FONT}" font-size="20" font-weight="900" fill="#FFFFFF">1-OF-3 PICK</text>
    <text x="344" y="280" font-family="${FONT}" font-size="13" font-weight="700" fill="#FED7AA">Burn 6 cards to reveal</text>
    <text x="344" y="302" font-family="${FONT}" font-size="13" font-weight="700" fill="#FED7AA">3 stars &amp; pick your favorite!</text>
    <rect x="596" y="178" width="256" height="148" rx="16" fill="#130A08" stroke="#EF4444" stroke-opacity="0.55"/>
    <text x="618" y="212" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1.5" fill="#FCA5A5">TIERED FEES</text>
    <text x="618" y="246" font-family="${FONT}" font-size="14" font-weight="800" fill="#34D399">Up to 84 OVR: FREE</text>
    <text x="618" y="272" font-family="${FONT}" font-size="14" font-weight="800" fill="#FFFFFF">85-89: 100 · 90-94: 250</text>
    <text x="618" y="298" font-family="${FONT}" font-size="14" font-weight="800" fill="#FDE047">95-98 Peak: 500 Coins</text>
    <rect x="48" y="354" width="804" height="66" rx="14" fill="#120907" stroke="#3F241D"/>
    <text x="450" y="393" text-anchor="middle" font-family="${FONT}" font-size="14.5" font-weight="800" fill="#FED7AA">${esc(user.club_name.toUpperCase())}  ·  TRADEABLE OUTPUT  ·  XI &amp; ACTIVE EVO LOCKED SAFE</text>
  </svg>`;
}
