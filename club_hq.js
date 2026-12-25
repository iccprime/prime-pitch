import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { getCardById } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { getCardTheme, getCardPlayStyles } from "./club_styles.js";
import { fetchPlayerPhoto } from "./hilo.js";

// =========================================================================
// 1. SHARED GITHUB ASSET LOADER (ZERO D1 READS · EDGE + ISOLATE CACHED)
// =========================================================================
const GH_RAW_BASE = "https://raw.githubusercontent.com/iccprime/prime-pitch/main/";
const _assetCache = new Map();

function bufToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function fetchGitHubAsset(relPath) {
  const clean = String(relPath || "").replace(/^\/+/, "");
  if (!clean) return null;
  if (_assetCache.has(clean)) return _assetCache.get(clean);

  try {
    const res = await fetch(`${GH_RAW_BASE}${clean}`, {
      cf: { cacheTtl: 3600, cacheEverything: true }
    });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") || "";
    const mime = ct.includes("png") || clean.endsWith(".png") ? "image/png" : "image/jpeg";
    const uri = `data:${mime};base64,${bufToBase64(await res.arrayBuffer())}`;
    if (_assetCache.size >= 24) {
      const firstKey = _assetCache.keys().next().value;
      _assetCache.delete(firstKey);
    }
    _assetCache.set(clean, uri);
    return uri;
  } catch {
    return null;
  }
}

// =========================================================================
// 2. SHARED TOUR PROGRESS & TROPHY CABINET SCHEMA (REUSED BY PHASE 2)
// =========================================================================
export const CLUB_TOUR_PROGRESS_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_tour_progress (
    user_id TEXT PRIMARY KEY,
    t20_stage INTEGER DEFAULT 0,
    odi_stage INTEGER DEFAULT 0,
    test_stage INTEGER DEFAULT 0,
    t20_trophies INTEGER DEFAULT 0,
    odi_trophies INTEGER DEFAULT 0,
    test_trophies INTEGER DEFAULT 0,
    triple_crown INTEGER DEFAULT 0,
    total_wins INTEGER DEFAULT 0,
    total_matches INTEGER DEFAULT 0,
    claimed_json TEXT DEFAULT '{}',
    updated_at INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS club_tour_records (
    rec_key TEXT PRIMARY KEY,
    val REAL DEFAULT 0,
    detail_json TEXT DEFAULT '{}',
    updated_at INTEGER DEFAULT 0
  )`
];

const TOUR_ALTER_SQLS = [
  "ALTER TABLE club_tour_progress ADD COLUMN tour_points INTEGER DEFAULT 0",
  "ALTER TABLE club_tour_progress ADD COLUMN stats_json TEXT DEFAULT '{}'",
  "ALTER TABLE club_tour_progress ADD COLUMN history_json TEXT DEFAULT '[]'",
  "ALTER TABLE club_tour_progress ADD COLUMN prestige_json TEXT DEFAULT '{}'",
  "CREATE INDEX IF NOT EXISTS idx_tour_trp ON club_tour_progress(tour_points DESC)"
];

let _hqMigrated = false;
export async function ensureTourProgressSchema(env) {
  if (_hqMigrated) return;
  for (const q of [...CLUB_TOUR_PROGRESS_SQLS, ...TOUR_ALTER_SQLS]) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _hqMigrated = true;
}

export async function getTourProgress(env, userId) {
  await ensureTourProgressSchema(env);
  const uid = String(userId);
  const row = await env.DB.prepare("SELECT * FROM club_tour_progress WHERE user_id = ?").bind(uid).first();
  if (!row) {
    return {
      user_id: uid, t20_stage: 0, odi_stage: 0, test_stage: 0,
      t20_trophies: 0, odi_trophies: 0, test_trophies: 0,
      triple_crown: 0, total_wins: 0, total_matches: 0,
      tour_points: 0, claimed: {}, stats: {}, history: [], prestige: {}
    };
  }
  const safeJson = (s, fb) => { try { return JSON.parse(s || ""); } catch { return fb; } };
  return {
    ...row,
    t20_stage: Number(row.t20_stage || 0),
    odi_stage: Number(row.odi_stage || 0),
    test_stage: Number(row.test_stage || 0),
    t20_trophies: Number(row.t20_trophies || 0),
    odi_trophies: Number(row.odi_trophies || 0),
    test_trophies: Number(row.test_trophies || 0),
    triple_crown: Number(row.triple_crown || 0),
    total_wins: Number(row.total_wins || 0),
    total_matches: Number(row.total_matches || 0),
    tour_points: Number(row.tour_points || 0),
    claimed: safeJson(row.claimed_json, {}),
    stats: safeJson(row.stats_json, {}),
    history: safeJson(row.history_json, []),
    prestige: safeJson(row.prestige_json, {})
  };
}

// =========================================================================
// 3. SQUAD METRICS & BALANCED AUTO-BEST XI
// =========================================================================
const normName = (n) => String(n || "").trim().toLowerCase();
const initialsOf = (n) =>
  String(n || "PP").trim().split(/\s+/).map((x) => x[0] || "").join("").slice(0, 2).toUpperCase();

async function getClubSnapshot(env, userId) {
  const uid = String(userId);
  const [userRow, cardsRes, prog] = await Promise.all([
    env.DB.prepare("SELECT * FROM club_users WHERE user_id = ?").bind(uid).first(),
        env.DB.prepare("SELECT * FROM club_cards WHERE user_id = ? AND xi_slot >= 0").bind(uid).all(),
    getTourProgress(env, uid)
  ]);

  const cards = (cardsRes.results || [])
    .map((r) => ({
      uid: Number(r.uid),
      card_id: r.card_id,
      xi_slot: Number(r.xi_slot || 0),
      upgrade: Number(r.upgrade || 0),
      is_cap: Number(r.is_captain || r.captain || 0),
      card: getCardById(r.card_id, r.upgrade || 0)
    }))
    .filter((x) => x.card);

  const xi = cards.filter((c) => c.xi_slot >= 1 && c.xi_slot <= 11).sort((a, b) => a.xi_slot - b.xi_slot);
  const xiOvr = xi.length ? Math.round(xi.reduce((s, x) => s + x.card.ovr, 0) / xi.length) : 0;

  const capUid = Number(userRow?.captain_uid || userRow?.cap_uid || 0);
  const capId = String(userRow?.captain_id || userRow?.captain || "");
  const poolForStar = xi.length ? xi : cards;
  const captain = xi.find((c) =>
    c.is_cap === 1 ||
    (capUid && c.uid === capUid) ||
    (capId && (c.card_id === capId || normName(c.card.name) === normName(capId)))
  ) || null;
  const star = captain || [...poolForStar].sort((a, b) => (b.card.ovr - a.card.ovr) || (b.upgrade - a.upgrade))[0] || null;

  // Chemistry (0-100): squad fullness + role balance + nation links
  let chem = 0;
  if (xi.length) {
    const roles = { WK: 0, BAT: 0, AR: 0, BWL: 0 };
    const nats = {};
    for (const x of xi) {
      roles[x.card.role] = (roles[x.card.role] || 0) + 1;
      const nat = String(x.card.nat || "INT").toUpperCase();
      nats[nat] = (nats[nat] || 0) + 1;
    }
    const base = Math.round((xi.length / 11) * 52);
    const bal = (roles.WK >= 1 ? 12 : 0) + (roles.BAT >= 3 ? 10 : roles.BAT * 3) + (roles.BWL >= 3 ? 10 : roles.BWL * 3) + (roles.AR >= 1 ? 6 : 0);
    const links = Object.values(nats).reduce((s, n) => s + (n >= 2 ? (n - 1) * 4 : 0), 0);
    chem = Math.min(100, base + bal + Math.min(20, links));
  }

  return {
    user: userRow || { user_id: uid, club_name: "MY CLUB", coins: 0, wins: 0, losses: 0, streak: 0 },
    cards,
    xi,
    xiOvr,
    chem,
    star,
    prog
  };
}

function getFranchiseTier(ovr, tripleCrown) {
  if (tripleCrown) return { label: "IMMORTAL CHAMPION", color: "#FDE047", bg: "#261B06" };
  if (ovr >= 95) return { label: "GALACTICOS XI", color: "#FDE047", bg: "#1F1707" };
  if (ovr >= 90) return { label: "TITLE CONTENDER", color: "#38BDF8", bg: "#081C2E" };
  if (ovr >= 85) return { label: "PRO FRANCHISE", color: "#34D399", bg: "#072018" };
  return { label: "RISING FRANCHISE", color: "#CBD5E1", bg: "#141A24" };
}

async function runAutoBestXi(env, userId) {
  const uid = String(userId);
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(uid).all();

  const all = (res.results || [])
    .map((r) => ({ uid: Number(r.uid), card: getCardById(r.card_id, r.upgrade || 0), upgrade: Number(r.upgrade || 0) }))
    .filter((x) => x.card)
    .sort((a, b) => (b.card.ovr - a.card.ovr) || (b.upgrade - a.upgrade));

  // Keep highest OVR copy per unique player name
  const unique = [];
  const seen = new Set();
  for (const x of all) {
    const k = normName(x.card.name);
    if (seen.has(k)) continue;
    seen.add(k);
    unique.push(x);
  }

  const picked = [];
  const used = new Set();
  const take = (role, count) => {
    for (const x of unique) {
      if (picked.length >= 11 || count <= 0) break;
      if (used.has(x.uid)) continue;
      if (!role || x.card.role === role) {
        picked.push(x);
        used.add(x.uid);
        count--;
      }
    }
  };

  // Core balanced cricket skeleton -> fill remaining with highest OVR
  take("WK", 1);
  take("BAT", 3);
  take("AR", 1);
  take("BWL", 3);
  take(null, 11 - picked.length);

  // Order XI logically: BAT -> WK -> AR -> BWL (highest OVR within each role)
  const roleRank = { BAT: 1, WK: 2, AR: 3, BWL: 4 };
  picked.sort((a, b) => (roleRank[a.card.role] || 5) - (roleRank[b.card.role] || 5) || b.card.ovr - a.card.ovr);

  const stmts = [
    env.DB.prepare("UPDATE club_cards SET xi_slot = 0 WHERE user_id = ? AND xi_slot > 0").bind(uid)
  ];
  picked.forEach((x, idx) => {
    stmts.push(env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE uid = ? AND user_id = ?").bind(idx + 1, x.uid, uid));
  });
  await env.DB.batch(stmts);
  return picked.length;
}

// =========================================================================
// 4. HQ VIEW & INLINE KEYBOARD BUILDERS
// =========================================================================
function buildHqView(snap) {
  const u = snap.user;
  const uid = u.user_id;
  const p = snap.prog;
  const wins = Number(u.wins || 0);
  const losses = Number(u.losses || 0);
  const streak = Number(u.streak ?? u.daily_streak ?? 0);
  const totalBosses = Math.min(23, p.t20_stage + p.odi_stage + p.test_stage);

  const trophyLine = [
    p.t20_trophies ? `🏆 T20 ×${p.t20_trophies}` : `▫️ T20 (${p.t20_stage}/10)`,
    p.odi_trophies ? `🏆 ODI ×${p.odi_trophies}` : `▫️ ODI (${p.odi_stage}/8)`,
    p.test_trophies ? `🏏 Test ×${p.test_trophies}` : `▫️ Test (${p.test_stage}/5)`
  ].join("  ·  ");

  const crownBanner = p.triple_crown
    ? `👑 <b>TRIPLE CROWN WORLD CHAMPION</b>\n`
    : "";

  const cap =
    `${crownBanner}🏟️ <b>${esc(u.club_name || "MY CLUB")}</b>  ·  <i>Franchise HQ 2.0</i>\n` +
    `<blockquote>` +
    `🪙 <b>Coins:</b> <code>${Number(u.coins || 0).toLocaleString()}</code>  ·  🔥 <b>Streak:</b> Day ${streak}/7\n` +
    `⭐ <b>XI OVR:</b> <code>${snap.xiOvr}</code>  ·  🧪 <b>Chem:</b> <code>${snap.chem}/100</code>  ·  👥 <b>Squad:</b> ${snap.cards.length}\n` +
    `⚔️ <b>Record:</b> <code>${wins}W - ${losses}L</code>  ·  🌍 <b>Tour Bosses:</b> <code>${totalBosses}/23</code>\n` +
    `${trophyLine}` +
    `</blockquote>` +
    `<i>Tap any department below to manage your franchise:</i>`;

  const kb = {
    inline_keyboard: [
      [
        { text: "🌍 World Tour", callback_data: `hq:cmd:/clubtour:${uid}` },
        { text: "🏆 Trophy Cabinet", callback_data: `hq:trophies:${uid}` }
      ],
      [
        { text: "📋 Playing XI", callback_data: `cb:xi:${uid}` },
        { text: "🪑 Bench & Swap", callback_data: `hq:cmd:/bench:${uid}` }
      ],
      [
        { text: "🔭 Scout (1h)", callback_data: `hq:cmd:/scout:${uid}` },
        { text: "🎁 Daily Coins", callback_data: `hq:cmd:/daily:${uid}` }
      ],
      [
        { text: "🧬 Evo Lab", callback_data: `hq:cmd:/clubevo:${uid}` },
        { text: "🔥 Forge", callback_data: `hq:cmd:/clubforge:${uid}` },
        { text: "🎯 Quests", callback_data: `hq:cmd:/clubquest:${uid}` }
      ],
      [
        { text: "🛒 Shop", callback_data: `hq:cmd:/clubshop:${uid}` },
        { text: "⚡ Auto-Best XI", callback_data: `hq:autoxi:${uid}` },
        { text: "📖 Guide", callback_data: `hq:cmds:${uid}` }
      ]
    ]
  };

  return { cap, kb };
}

function buildTrophyCabinetView(snap) {
  const u = snap.user;
  const uid = u.user_id;
  const p = snap.prog;
  const totalBosses = Math.min(23, p.t20_stage + p.odi_stage + p.test_stage);

  const bar = (cur, max) => {
    const filled = Math.round((Math.min(cur, max) / max) * 8);
    return "█".repeat(filled) + "░".repeat(8 - filled);
  };

  const cap =
    `🏆 <b>${esc(u.club_name || "MY CLUB")} · TROPHY CABINET</b>\n\n` +
    `⚡ <b>T20 WORLD TOUR</b>  ${p.t20_trophies ? `🏆 <b>CHAMPION ×${p.t20_trophies}</b>` : "<i>In Progress</i>"}\n` +
    `<code>[${bar(p.t20_stage, 10)}] ${p.t20_stage}/10</code>  ·  Final Boss: 99 OVR T20 World XI\n\n` +
    `🌅 <b>ODI WORLD CUP TOUR</b>  ${p.odi_trophies ? `🏆 <b>CHAMPION ×${p.odi_trophies}</b>` : "<i>In Progress</i>"}\n` +
    `<code>[${bar(p.odi_stage, 8)}] ${p.odi_stage}/8</code>  ·  Final Boss: 99 OVR ODI World XI\n\n` +
    `🏏 <b>TEST CHAMPIONSHIP</b>  ${p.test_trophies ? `🏏 <b>MACE ×${p.test_trophies}</b>` : "<i>In Progress</i>"}\n` +
    `<code>[${bar(p.test_stage, 5)}] ${p.test_stage}/5</code>  ·  Final Boss: 99 OVR Test GOAT XI\n\n` +
    `👑 <b>TRIPLE CROWN (99 OVR GOAT PICK):</b> <code>${totalBosses}/23 Bosses Slain</code>\n` +
    `${p.triple_crown ? "✨ <b>UNLOCKED!</b> Permanent Champion Aura active on your HQ card." : "<i>Conquer all 3 formats to unlock a guaranteed Tradeable 99 OVR GOAT Pick + 5,000 Coins!</i>"}`;

  const kb = {
    inline_keyboard: [
      [{ text: "🌍 Enter World Tour", callback_data: `hq:cmd:/clubtour:${uid}` }],
      [{ text: "⬅️ Back to Franchise HQ", callback_data: `hq:hub:${uid}` }]
    ]
  };
  return { cap, kb };
}

function buildCommandsGuideView(uid) {
  const cap =
    `📖 <b>PRIME PITCH · PRO MANAGER GUIDE</b>\n\n` +
    `<b>🏟️ Club &amp; Squad</b>\n` +
    `• <code>/club</code> — Franchise HQ 2.0 &amp; Trophy Cabinet\n` +
    `• <code>/xi</code> · <code>/bench</code> — Set Playing XI, Captain &amp; swaps\n` +
    `• <code>/scout</code> · <code>/daily</code> — Hourly free scout &amp; daily coins\n\n` +
    `<b>⚔️ Matches &amp; Tours</b>\n` +
    `• <code>/clubtour</code> — Pro Manager World Tour (T20 · ODI · 5-Day Test)\n` +
    `• <code>/play</code> — Reply to a friend to challenge them 1v1\n\n` +
    `<b>⚡ Upgrades &amp; Economy</b>\n` +
    `• <code>/clubevo</code> — Evolve a bench/XI player with +OVR boosts\n` +
    `• <code>/clubforge</code> — Melt 3–6 bench cards into higher OVR stars\n` +
    `• <code>/clubshop</code> · <code>/clubmarket</code> · <code>/clubtrade</code> — Packs, auctions &amp; trades\n` +
    `• <code>/clubquest</code> — Daily &amp; weekly coin/pack missions`;

  const kb = {
    inline_keyboard: [[{ text: "⬅️ Back to Franchise HQ", callback_data: `hq:hub:${uid}` }]]
  };
  return { cap, kb };
}

// =========================================================================
// 5. PUBLIC COMMAND & CALLBACK HANDLERS
// =========================================================================
export async function showClubHQ(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureClubUser(env, userId, firstName);
  const snap = await getClubSnapshot(env, userId);
  const v = buildHqView(snap);
  const png = cardPngUrl(origin, `/img/clubhq?user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function handleClubHqCallback(env, origin, cb) {
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const ownerId = parts[parts.length - 1];
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;

  const toast = (text, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (uid !== ownerId) return toast("Type /club to open your own Franchise HQ!", true);

  await ensureClubUser(env, uid, name);

  if (act === "trophies") {
    const snap = await getClubSnapshot(env, uid);
    const v = buildTrophyCabinetView(snap);
    await toast("🏆 Trophy Cabinet");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb
    });
  }

  if (act === "cmds") {
    const v = buildCommandsGuideView(uid);
    await toast("📖 Manager Guide");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb
    });
  }

  if (act === "autoxi") {
    const count = await runAutoBestXi(env, uid);
    const snap = await getClubSnapshot(env, uid);
    const v = buildHqView(snap);
    await toast(`⚡ Auto-Best XI set! (${count} players · ${snap.xiOvr} OVR)`);
    return tg(env, "editMessageMedia", {
      chat_id: chatId,
      message_id: msgId,
      media: {
        type: "photo",
        media: cardPngUrl(origin, `/img/clubhq?user=${encodeURIComponent(uid)}&t=${Date.now()}`),
        caption: v.cap,
        parse_mode: "HTML"
      },
      reply_markup: v.kb
    });
  }

  if (act === "hub") {
    const snap = await getClubSnapshot(env, uid);
    const v = buildHqView(snap);
    await toast("🏟️ Franchise HQ refreshed");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb
    });
  }

  return toast("Done");
}

// =========================================================================
// 6. AAA FRANCHISE HQ 2.0 SVG RENDERER (1280 x 720 + GITHUB BACKDROP)
// =========================================================================
function renderTrophyPedestal(x, y, w, h, opts) {
  const { title, sub, stage, maxStage, count, accent, glow, iconType, FONT } = opts;
  const won = count > 0;
  const pct = Math.min(1, stage / maxStage);
  const barW = Math.round((w - 44) * pct);
  const strokeCol = won ? accent : "#334155";
  const iconCol = won ? accent : "#475569";
  const cx = x + w / 2;

  let iconSvg = "";
  if (iconType === "t20") {
    // Sleek Modern T20 Cup Silhouette
    iconSvg = `
      <g transform="translate(${cx},${y + 72})" opacity="${won ? 1 : 0.35}">
        ${won ? `<circle cx="0" cy="0" r="44" fill="${glow}" fill-opacity="0.22"/>` : ""}
        <path d="M-24,-26 L24,-26 L18,6 C15,18 6,24 0,24 C-6,24 -15,18 -18,6 Z" fill="${iconCol}" stroke="#FFFFFF" stroke-opacity="${won ? 0.55 : 0.15}" stroke-width="1.5"/>
        <path d="M-23,-18 C-34,-18 -34,-2 -20,2 M23,-18 C34,-18 34,-2 20,2" fill="none" stroke="${iconCol}" stroke-width="4" stroke-linecap="round"/>
        <rect x="-5" y="22" width="10" height="14" fill="${iconCol}"/>
        <rect x="-20" y="34" width="40" height="8" rx="3" fill="${iconCol}"/>
        <polygon points="0,-16 4,-6 14,-6 6,0 9,10 0,4 -9,10 -6,0 -14,-6 -4,-6" fill="#0B0F17" fill-opacity="0.45"/>
      </g>`;
  } else if (iconType === "odi") {
    // Classic World Cup Globe + Pillars Silhouette
    iconSvg = `
      <g transform="translate(${cx},${y + 72})" opacity="${won ? 1 : 0.35}">
        ${won ? `<circle cx="0" cy="0" r="44" fill="${glow}" fill-opacity="0.22"/>` : ""}
        <circle cx="0" cy="-12" r="18" fill="${iconCol}" stroke="#FFFFFF" stroke-opacity="${won ? 0.55 : 0.15}" stroke-width="1.5"/>
        <path d="M-16,12 L-10,-2 M0,16 L0,6 M16,12 L10,-2" stroke="${iconCol}" stroke-width="5" stroke-linecap="round"/>
        <path d="M-18,16 L18,16 L13,34 L-13,34 Z" fill="${iconCol}"/>
        <rect x="-22" y="34" width="44" height="8" rx="3" fill="${iconCol}"/>
      </g>`;
  } else {
    // Heritage Test Championship Mace Silhouette
    iconSvg = `
      <g transform="translate(${cx},${y + 72})" opacity="${won ? 1 : 0.35}">
        ${won ? `<circle cx="0" cy="0" r="44" fill="${glow}" fill-opacity="0.22"/>` : ""}
        <line x1="-26" y1="26" x2="18" y2="-18" stroke="${iconCol}" stroke-width="8" stroke-linecap="round"/>
        <circle cx="20" cy="-20" r="14" fill="${iconCol}" stroke="#FFFFFF" stroke-opacity="${won ? 0.6 : 0.15}" stroke-width="1.6"/>
        <circle cx="20" cy="-20" r="6" fill="#0B0F17" fill-opacity="0.35"/>
        <rect x="-26" y="34" width="52" height="7" rx="3" fill="${iconCol}"/>
      </g>`;
  }

  return `
    <g>
      <rect x="${x}" y="${y}" width="${w}" height="${h}" rx="16" fill="#0B101B" fill-opacity="0.88" stroke="${strokeCol}" stroke-width="${won ? 2 : 1.2}"/>
      ${won ? `<rect x="${x + 1}" y="${y + 1}" width="${w - 2}" height="5" rx="3" fill="${accent}"/>` : ""}
      ${iconSvg}
      <text x="${cx}" y="${y + 144}" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="1" fill="${won ? "#FFFFFF" : "#94A3B8"}">${esc(title)}</text>
      <text x="${cx}" y="${y + 165}" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="800" fill="${won ? accent : "#64748B"}">${won ? `CHAMPION  ×${count}` : esc(sub)}</text>
      <rect x="${x + 22}" y="${y + 186}" width="${w - 44}" height="8" rx="4" fill="#1E293B"/>
            <rect x="${x + 22}" y="${y + 186}" width="${Math.max(won ? w - 44 : 0, barW)}" height="8" rx="4" fill="${won ? accent : "#38BDF8"}"/>
      <text x="${cx}" y="${y + 216}" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="${won ? accent : "#CBD5E1"}">${stage}/${maxStage} STAGES</text>
    </g>`;
}

export async function renderClubHqSvg(env, sp) {
  const userId = String(sp.get("user") || "");
  const snap = await getClubSnapshot(env, userId);
  const u = snap.user;
  const p = snap.prog;
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  const [bgUri, starPhoto] = await Promise.all([
    fetchGitHubAsset("assets/club/hq_bg.jpg"),
    snap.star ? fetchPlayerPhoto(snap.star.card.name).catch(() => null) : Promise.resolve(null)
  ]);

  const wins = Number(u.wins || 0);
  const losses = Number(u.losses || 0);
  const streak = Number(u.streak ?? u.daily_streak ?? 0);
  const totalMatches = wins + losses;
  const winPct = totalMatches > 0 ? Math.round((wins / totalMatches) * 100) : 0;
  const totalBosses = Math.min(23, p.t20_stage + p.odi_stage + p.test_stage);
  const tier = getFranchiseTier(snap.xiOvr, p.triple_crown > 0);

  const sc = snap.star?.card || null;
  const st = sc ? getCardTheme(sc.ovr, false) : { bg1: "#111827", bg2: "#0B1120", border1: "#D4AF37", border2: "#92400E", accent: "#FDE047", pillBg: "#0B0F19", label: "STAR" };
  const sps = sc ? getCardPlayStyles(sc) : [];

  const starImgEl = sc && starPhoto
    ? `<image href="${starPhoto}" x="46" y="46" width="348" height="390" preserveAspectRatio="xMidYMin slice"/>`
    : `<rect x="46" y="46" width="348" height="390" fill="${st.bg2}"/>
       <text x="220" y="255" text-anchor="middle" font-family="${FONT}" font-size="74" font-weight="900" fill="${st.accent}" opacity="0.85">${esc(sc ? initialsOf(sc.name) : "XI")}</text>`;

  const starCardSvg = sc ? `
    <g>
      <rect x="46" y="46" width="348" height="512" rx="22" fill="${st.bg1}" stroke="${st.border1}" stroke-width="2.6"/>
      <g clip-path="url(#starClip)">
        ${starImgEl}
        <rect x="46" y="235" width="348" height="323" fill="url(#starFade)"/>
      </g>
      <rect x="64" y="64" width="76" height="108" rx="14" fill="${st.pillBg}" fill-opacity="0.92" stroke="${st.border1}" stroke-width="1.5"/>
      <text x="102" y="108" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="${st.accent}">${sc.ovr}</text>
      <text x="102" y="134" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="900" fill="#FFFFFF">${esc(sc.role)}</text>
      <text x="102" y="156" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="800" fill="#94A3B8">${esc(String(sc.nat || "INT").toUpperCase())}</text>

      <rect x="262" y="64" width="114" height="30" rx="15" fill="#0B0F1A" fill-opacity="0.92" stroke="${st.border1}" stroke-width="1.3"/>
      <text x="319" y="83" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="900" letter-spacing="1" fill="${st.accent}">${snap.star.upgrade > 0 ? `STAR  +${snap.star.upgrade}` : "FRANCHISE STAR"}</text>

      <text x="220" y="422" text-anchor="middle" font-family="${FONT}" font-size="${sc.name.length > 15 ? 22 : 26}" font-weight="900" fill="#FFFFFF">${esc(sc.name.toUpperCase().slice(0, 19))}</text>

      <rect x="68" y="440" width="304" height="54" rx="12" fill="#070A12" fill-opacity="0.92" stroke="${st.border2}" stroke-opacity="0.55"/>
      <text x="120" y="460" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">BAT</text>
      <text x="120" y="483" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="900" fill="#FFFFFF">${sc.bat}</text>
      <text x="220" y="460" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">BWL</text>
      <text x="220" y="483" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="900" fill="#FFFFFF">${sc.bwl}</text>
      <text x="320" y="460" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">CLT</text>
      <text x="320" y="483" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="900" fill="${st.accent}">${sc.clutch}</text>

      ${sps.length
        ? `<rect x="76" y="508" width="288" height="32" rx="16" fill="${sps[0].bg}" stroke="${sps[0].border}" stroke-width="1.3"/>
           <text x="220" y="529" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1.2" fill="${sps[0].color}">${esc(sps[0].short)}${sps[0].suffix}</text>`
        : `<text x="220" y="529" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="800" letter-spacing="1.8" fill="${st.accent}">${esc(st.label)} CAPTAIN</text>`}
    </g>` : `
    <g>
      <rect x="46" y="46" width="348" height="512" rx="22" fill="#0B111E" stroke="#D4AF37" stroke-width="2"/>
      <text x="220" y="300" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="900" fill="#FDE047">NO STAR SIGNED</text>
      <text x="220" y="334" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="700" fill="#94A3B8">TAP SCOUT TO BUILD XI</text>
    </g>`;

  const metrics = [
    { k: "XI OVR", v: String(snap.xiOvr), c: tier.color },
    { k: "CHEMISTRY", v: `${snap.chem}/100`, c: snap.chem >= 80 ? "#34D399" : "#38BDF8" },
    { k: "PITCH COINS", v: Number(u.coins || 0).toLocaleString(), c: "#FDE047" },
    { k: "RECORD", v: `${wins}W-${losses}L`, c: "#FFFFFF" },
    { k: "STREAK", v: `DAY ${streak}/7`, c: "#34D399" }
  ];
  const metricsSvg = metrics.map((m, i) => {
    const mx = 422 + i * 165;
    return `
      <rect x="${mx}" y="158" width="152" height="104" rx="16" fill="#0A0F1A" fill-opacity="0.88" stroke="#D4AF37" stroke-opacity="0.32" stroke-width="1.4"/>
      <text x="${mx + 76}" y="192" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" letter-spacing="1.4" fill="#94A3B8">${m.k}</text>
      <text x="${mx + 76}" y="236" text-anchor="middle" font-family="${FONT}" font-size="${m.v.length > 7 ? 22 : 28}" font-weight="900" fill="${m.c}">${esc(m.v)}</text>`;
  }).join("");

  const pT20 = renderTrophyPedestal(446, 344, 242, 234, {
    title: "T20 WORLD CUP",
    sub: "BEAT 10 T20 BOSSES",
    stage: p.t20_stage,
    maxStage: 10,
    count: p.t20_trophies,
    accent: "#38BDF8",
    glow: "#0EA5E9",
    iconType: "t20",
    FONT
  });
  const pOdi = renderTrophyPedestal(707, 344, 242, 234, {
    title: "ODI WORLD CUP",
    sub: "BEAT 8 ODI BOSSES",
    stage: p.odi_stage,
    maxStage: 8,
    count: p.odi_trophies,
    accent: "#FBBF24",
    glow: "#F59E0B",
    iconType: "odi",
    FONT
  });
  const pTest = renderTrophyPedestal(968, 344, 242, 234, {
    title: "TEST MACE",
    sub: "BEAT 5 TEST BOSSES",
    stage: p.test_stage,
    maxStage: 5,
    count: p.test_trophies,
    accent: "#34D399",
    glow: "#10B981",
    iconType: "test",
    FONT
  });

  const crownFillW = Math.round((764 * totalBosses) / 23);
  const clubTitle = String(u.club_name || "MY CLUB").toUpperCase().slice(0, 20);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <defs>
      <linearGradient id="hqFallback" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#141824"/><stop offset="55%" stop-color="#090D16"/><stop offset="100%" stop-color="#04060B"/>
      </linearGradient>
      <linearGradient id="hqScrim" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#050811" stop-opacity="0.48"/>
        <stop offset="34%" stop-color="#050811" stop-opacity="0.80"/>
        <stop offset="100%" stop-color="#050811" stop-opacity="0.92"/>
      </linearGradient>
      <linearGradient id="starFade" x1="0%" y1="0%" x2="0%" y2="100%">
        <stop offset="0%" stop-color="#070A12" stop-opacity="0"/>
        <stop offset="52%" stop-color="#070A12" stop-opacity="0.88"/>
        <stop offset="100%" stop-color="#070A12" stop-opacity="0.99"/>
      </linearGradient>
      <linearGradient id="goldBar" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#D97706"/><stop offset="50%" stop-color="#FDE047"/><stop offset="100%" stop-color="#F59E0B"/>
      </linearGradient>
      <clipPath id="starClip"><rect x="46" y="46" width="348" height="512" rx="22"/></clipPath>
    </defs>

    <rect width="1280" height="720" fill="url(#hqFallback)"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="1280" height="720" fill="url(#hqScrim)"/>

    <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${p.triple_crown ? "#FDE047" : "#D4AF37"}" stroke-opacity="${p.triple_crown ? 0.85 : 0.45}" stroke-width="${p.triple_crown ? 2.5 : 1.8}"/>

    ${starCardSvg}
    <rect x="46" y="574" width="348" height="100" rx="18" fill="${tier.bg}" fill-opacity="0.92" stroke="${tier.color}" stroke-opacity="0.6" stroke-width="1.6"/>
    <text x="220" y="608" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" letter-spacing="2.2" fill="#94A3B8">FRANCHISE STATUS</text>
    <text x="220" y="638" text-anchor="middle" font-family="${FONT}" font-size="21" font-weight="900" fill="${tier.color}">${esc(tier.label)}</text>
    <text x="220" y="661" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="800" fill="#CBD5E1">SQUAD: ${snap.cards.length} PLAYERS  ·  XI: ${snap.xi.length}/11</text>

    <text x="422" y="74" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="3.2" fill="#EAB308">PRIME PITCH  ·  FRANCHISE HQ 2.0</text>
    <rect x="1010" y="48" width="224" height="34" rx="17" fill="${p.triple_crown ? "#3B2804" : "#0F172A"}" stroke="${p.triple_crown ? "#FDE047" : "#334155"}" stroke-width="1.4"/>
    <text x="1122" y="70" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1.2" fill="${p.triple_crown ? "#FDE047" : "#94A3B8"}">${p.triple_crown ? "TRIPLE CROWN CLUB" : `WIN RATE: ${winPct}%`}</text>

    <text x="422" y="130" font-family="${FONT}" font-size="${clubTitle.length > 14 ? 40 : 48}" font-weight="900" fill="#FFFFFF">${esc(clubTitle)}</text>

    ${metricsSvg}

    <rect x="422" y="282" width="812" height="392" rx="22" fill="#070B14" fill-opacity="0.86" stroke="#D4AF37" stroke-opacity="0.38" stroke-width="1.6"/>
    <text x="448" y="318" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="2.4" fill="#FDE047">TROPHY CABINET  ·  WORLD TOUR FLEX</text>
    <rect x="1034" y="295" width="176" height="32" rx="16" fill="#131C2E" stroke="#38BDF8" stroke-opacity="0.55" stroke-width="1.2"/>
    <text x="1122" y="316" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="900" fill="#38BDF8">BOSSES: ${totalBosses}/23</text>

    ${pT20}
    ${pOdi}
    ${pTest}

    <rect x="446" y="596" width="764" height="56" rx="14" fill="#0D1424" stroke="${p.triple_crown ? "#FDE047" : "#334155"}" stroke-width="1.4"/>
    <rect x="446" y="596" width="${crownFillW}" height="56" rx="14" fill="url(#goldBar)" fill-opacity="${p.triple_crown ? 0.32 : 0.16}"/>
    <text x="828" y="630" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="1.2" fill="${p.triple_crown ? "#FDE047" : "#E2E8F0"}">${p.triple_crown ? "IMMORTAL TRIPLE CROWN CHAMPION  ·  ALL 23 ICONIC TEAMS CONQUERED" : `TRIPLE CROWN PROGRESS (${totalBosses}/23)  ·  CONQUER ALL 3 FORMATS FOR 99 OVR GOAT PICK`}</text>
  </svg>`;
}
