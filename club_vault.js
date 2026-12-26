import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { CLUB_POOL, getCardById, unpackCard } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { getCardTheme, getCardPlayStyles, formatPlayStylesHtml } from "./club_styles.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { fetchGitHubAsset } from "./club_hq.js";

// =========================================================================
// 1. SCHEMA (1 ROW PER USER FOR MY VAULT & COIN-CHARGE PITY)
// =========================================================================
export const CLUB_VAULT_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_pack_vault (
    user_id TEXT PRIMARY KEY,
    packs_json TEXT DEFAULT '{}',
    pity_coins INTEGER DEFAULT 0,
    updated_at INTEGER DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS club_pack_pending (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    pack_key TEXT,
    cards_json TEXT,
    created_at INTEGER
  )`
];

let _vaultMigrated = false;
export async function ensureVaultSchema(env) {
  if (_vaultMigrated) return;
  for (const q of CLUB_VAULT_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  try { await env.DB.prepare("ALTER TABLE club_pack_pending ADD COLUMN mode TEXT DEFAULT 'open'").run(); } catch {}
  _vaultMigrated = true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const PITY_TARGET = 9000; // 9,000 coins on Premier/3x/Mythic -> Guaranteed 93+ OVR

// =========================================================================
// 2. CLEAN 4-PACK STORE (UNLIMITED BUYS · EXPLICIT OVR RANGES)
// =========================================================================
export const VAULT_PACKS = {
  starter: {
    key: "starter", name: "Starter Pack", short: "Starter", ico: "⚡",
    price: 400, count: 1, pity: false, col: "#38BDF8",
    ovrBadge: "75–87 OVR",
    tag: "EVO & FORGE FUEL",
    oddsTxt: "75–84 (90%) · 85–87 (10%)",
    tiers: [[75, 84, 90], [85, 87, 10]]
  },
  premier: {
    key: "premier", name: "Premier Pack", short: "Premier", ico: "💎",
    price: 2000, count: 1, pity: true, col: "#A855F7",
    ovrBadge: "83–99 OVR",
    tag: "0.2% GOAT CHANCE",
    oddsTxt: "83–88 (70%) · 89–92 (22%) · 93–95 (6.8%) · 96–98 (1%) · 99 (0.2%)",
    tiers: [[83, 88, 70], [89, 92, 22], [93, 95, 6.8], [96, 98, 1.0], [99, 99, 0.2]]
  },
  mega: {
    key: "mega", name: "3× Squad Box", short: "3× Box", ico: "📦",
    price: 3800, count: 3, pity: true, col: "#F97316",
    ovrBadge: "80–99 OVR",
    tag: "3 CARDS · 1× 87+ LOCK",
    oddsTxt: "3 Cards · 1× 87+ Lock · 92–95 (12%) · 96–98 (1.4%) · 99 (0.3%/card)",
    tiers: [[80, 86, 52], [87, 91, 34.3], [92, 95, 12], [96, 98, 1.4], [99, 99, 0.3]],
    anchorTiers: [[87, 91, 78], [92, 95, 18.5], [96, 98, 3.0], [99, 99, 0.5]]
  },
  mythic: {
    key: "mythic", name: "Mythic Pack", short: "Mythic", ico: "👑",
    price: 4800, count: 1, pity: true, col: "#FACC15",
    ovrBadge: "88–99 OVR",
    tag: "0.8% GOAT CHANCE",
    oddsTxt: "88–93 (75%) · 94–96 (18%) · 97 (4.5%) · 98 (1.7%) · 99 (0.8%)",
    tiers: [[88, 93, 75], [94, 96, 18], [97, 97, 4.5], [98, 98, 1.7], [99, 99, 0.8]]
  }
};

export const PACK_ORDER = ["starter", "premier", "mega", "mythic"];

let _poolCache = null;
export function getAllCards() {
  if (!_poolCache) _poolCache = CLUB_POOL.map((r) => unpackCard(r, 0)).filter(Boolean);
  return _poolCache;
}

export const normName = (n) => String(n || "").trim().toLowerCase();
export const initialsOf = (n) =>
  String(n || "PP").trim().split(/\s+/).map((x) => x[0] || "").join("").slice(0, 2).toUpperCase();

export function quickSellByOvr(ovr) {
  if (ovr >= 98) return 6000;
  if (ovr >= 96) return 3800;
  if (ovr >= 93) return 2100;
  if (ovr >= 89) return 950;
  if (ovr >= 84) return 350;
  return 120;
}

// =========================================================================
// 3. VAULT DB HELPERS & OVR-WEIGHTED ROLL ENGINE
// =========================================================================
export async function getVaultRow(env, userId) {
  await ensureVaultSchema(env);
  const uid = String(userId);
  const row = await env.DB.prepare("SELECT packs_json, pity_coins FROM club_pack_vault WHERE user_id = ?").bind(uid).first();
  let packs = {};
  try { packs = row?.packs_json ? JSON.parse(row.packs_json) : {}; } catch {}
  return { packs, pityCoins: Number(row?.pity_coins || 0) };
}

export async function saveVaultRow(env, userId, packs, pityCoins) {
  await ensureVaultSchema(env);
  const clean = {};
  for (const [k, v] of Object.entries(packs || {})) {
    if (VAULT_PACKS[k] && Number(v) > 0) clean[k] = Number(v);
  }
  await env.DB.prepare(
    `INSERT INTO club_pack_vault (user_id, packs_json, pity_coins, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET packs_json = excluded.packs_json, pity_coins = excluded.pity_coins, updated_at = excluded.updated_at`
  ).bind(String(userId), JSON.stringify(clean), Math.max(0, Math.round(pityCoins || 0)), Date.now()).run();
}

export async function addPackToVault(env, userId, packKey, qty = 1) {
  const key = VAULT_PACKS[packKey] ? packKey : "premier";
  const { packs, pityCoins } = await getVaultRow(env, userId);
  packs[key] = (packs[key] || 0) + qty;
  await saveVaultRow(env, userId, packs, pityCoins);
  return packs;
}

function rollTierRange(tiers) {
  const tot = tiers.reduce((s, t) => s + t[2], 0);
  let r = Math.random() * tot;
  for (const [lo, hi, w] of tiers) {
    r -= w;
    if (r <= 0) return [lo, hi];
  }
  return [tiers[0][0], tiers[0][1]];
}

export async function getUserMaxedNames(env, userId) {
  const res = await env.DB.prepare(
    "SELECT card_id, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(String(userId)).all();
  const blocked = new Set();
  for (const r of res.results || []) {
    const c = getCardById(r.card_id, r.upgrade || 0);
    if (c && (c.ovr >= 99 || Number(r.upgrade || 0) >= 5)) blocked.add(normName(c.name));
  }
  return blocked;
}

export function rollWeightedCard(tiers, opts = {}) {
  const { excludeIds = new Set(), blockedNames = new Set(), forcePity = false } = opts;
  const pool = getAllCards();
  const [lo, hi] = forcePity
    ? rollTierRange([[93, 95, 76], [96, 97, 18], [98, 98, 4.8], [99, 99, 1.2]])
    : rollTierRange(tiers);

  const okUniq = (c) => !excludeIds.has(c.id) && !blockedNames.has(normName(c.name));
  let cand = pool.filter((c) => c.ovr >= lo && c.ovr <= hi && okUniq(c));
  if (!cand.length) cand = pool.filter((c) => c.ovr >= lo && c.ovr <= hi);
  if (!cand.length) cand = pool.filter((c) => c.ovr >= Math.max(75, lo - 2) && c.ovr <= Math.min(99, hi + 1) && okUniq(c));
  if (!cand.length) cand = pool.filter((c) => !excludeIds.has(c.id));
  if (!cand.length) cand = pool;
  return cand[Math.floor(Math.random() * cand.length)];
}

export async function findOwnedByName(env, userId, playerName) {
  const target = normName(playerName);
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(String(userId)).all();
  let best = null;
  for (const r of res.results || []) {
    const card = getCardById(r.card_id, r.upgrade || 0);
    if (card && normName(card.name) === target) {
      if (!best || card.ovr > best.card.ovr) best = { ...r, uid: Number(r.uid), upgrade: Number(r.upgrade || 0), card };
    }
  }
  return best;
}

export async function grantVaultCard(env, userId, cardId) {
  const uid = String(userId);
  const incoming = getCardById(cardId, 0);
  const dup = await findOwnedByName(env, uid, incoming.name);
  if (dup) {
    if (incoming.ovr > dup.card.ovr) {
      const nextUpg = incoming.ovr >= 99 ? 0 : Math.min(5, dup.upgrade);
      await env.DB.prepare("UPDATE club_cards SET card_id = ?, upgrade = ?, untradeable = 0 WHERE uid = ?").bind(cardId, nextUpg, dup.uid).run();
      return { status: "promoted", card: getCardById(cardId, nextUpg), upg: nextUpg };
    }
    if (dup.card.ovr < 99 && dup.upgrade < 5) {
      const nextUpg = dup.upgrade + 1;
      await env.DB.prepare("UPDATE club_cards SET upgrade = ? WHERE uid = ?").bind(nextUpg, dup.uid).run();
      return { status: "upgraded", card: getCardById(dup.card.id, nextUpg), upg: nextUpg };
    }
    const refund = quickSellByOvr(incoming.ovr);
    await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(refund, uid).run();
    return { status: "maxed", card: incoming, upg: 0, refund };
  }
  await env.DB.prepare("INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, 0, 0)").bind(uid, cardId).run();
  return { status: "signed", card: incoming, upg: 0 };
}
// =========================================================================
// 4. VIEW BUILDERS (4-PACK STORE · COMPACT INSPECTOR · MY VAULT)
// =========================================================================
export function totalVaultCount(packs) {
  return Object.values(packs || {}).reduce((s, n) => s + Math.max(0, Number(n || 0)), 0);
}

export function buildShopStoreView(user, vault) {
  const uid = user.user_id;
  const saved = totalVaultCount(vault.packs);
  const pct = Math.min(100, Math.round((vault.pityCoins / PITY_TARGET) * 100));
  const pityTxt = vault.pityCoins >= PITY_TARGET
    ? "🔥 <b>READY! Next Premier/3×/Mythic = 93+ OVR!</b>"
    : `<code>${vault.pityCoins.toLocaleString()} / ${PITY_TARGET.toLocaleString()} 🪙</code> (${pct}%)`;

  const cap =
    `🏪 <b>CLUB VAULT STORE</b>  ·  🏟️ <b>${esc(user.club_name)}</b>\n` +
    `🪙 <code>${Number(user.coins || 0).toLocaleString()}</code>  ·  🔐 My Vault: <code>${saved}</code>\n` +
    `⚡ <b>93+ Pity:</b> ${pityTxt}\n\n` +
    `⚡ <b>Starter</b> (<code>75–87 OVR</code>) · 💎 <b>Premier</b> (<code>83–99 OVR</code>)\n` +
    `📦 <b>3× Box</b> (<code>80–99 OVR</code>) · 👑 <b>Mythic</b> (<code>88–99 OVR</code>)`;

  const kb = {
    inline_keyboard: [
      [
        { text: "⚡ Starter · 400", callback_data: `cv:ins:${uid}:starter` },
        { text: "💎 Premier · 2,000", callback_data: `cv:ins:${uid}:premier` }
      ],
      [
        { text: "📦 3× Box · 3,800", callback_data: `cv:ins:${uid}:mega` },
        { text: "👑 Mythic · 4,800", callback_data: `cv:ins:${uid}:mythic` }
      ],
      [
        { text: `🔐 My Vault (${saved})`, callback_data: `cv:vault:${uid}` },
        { text: "🌟 Daily Flash", callback_data: `cs:daily:${uid}` }
      ],
      [
        { text: "📈 Market", callback_data: `cs:mkt:${uid}:0:all` },
        { text: "📋 Quests", callback_data: `cq:tab:${uid}:d` }
      ]
    ]
  };
  return { cap, kb };
}

export function buildPackInspectView(user, vault, packKey) {
  const uid = user.user_id;
  const p = VAULT_PACKS[packKey] || VAULT_PACKS.starter;
  const owned = Number(vault.packs?.[p.key] || 0);

  const rows = [
    [
      { text: `🎁 Open Now`, callback_data: `cv:bopen:${uid}:${p.key}` },
      { text: `📦 Stash ×1`, callback_data: `cv:bkeep:${uid}:${p.key}:1` },
      { text: `📦 Stash ×3`, callback_data: `cv:bkeep:${uid}:${p.key}:3` }
    ]
  ];
  if (owned > 0) {
    rows.push([{ text: `🔓 Open From My Vault (×${owned})`, callback_data: `cv:vopen:${uid}:${p.key}:1` }]);
  }
  rows.push([
    { text: "⬅️ Store", callback_data: `cv:store:${uid}` },
    { text: `🔐 My Vault (${totalVaultCount(vault.packs)})`, callback_data: `cv:vault:${uid}` }
  ]);

  const cap =
    `${p.ico} <b>${p.name.toUpperCase()}</b>  ·  <code>${p.ovrBadge}</code>  ·  <b>${p.price.toLocaleString()} 🪙</b>\n` +
    `💼 Wallet: <code>${Number(user.coins || 0).toLocaleString()} 🪙</code>  ·  🔐 Owned: <code>×${owned}</code>\n` +
    `📊 <code>${esc(p.oddsTxt)}</code>`;

  return { cap, kb: { inline_keyboard: rows } };
}

export function buildPackVaultView(user, vault, pendingRow = null) {
  const uid = user.user_id;
  const rows = [];
  const lines = [];
  let totalVal = 0;

  if (pendingRow) {
    rows.push([{ text: "⚠️ Claim Unfinished Pack Pull", callback_data: `cv:pkeep:${uid}:${pendingRow.id}` }]);
  }

  for (const k of PACK_ORDER) {
    const qty = Number(vault.packs?.[k] || 0);
    if (qty <= 0) continue;
    const p = VAULT_PACKS[k];
    totalVal += p.price * qty;
    lines.push(`${p.ico} <b>${p.name}</b> (<code>${p.ovrBadge}</code>) × <b>${qty}</b>`);

    if (qty >= 3 && p.count === 1) {
      const turboN = Math.min(5, qty);
      rows.push([
        { text: `🎁 Open 1 ${p.short}`, callback_data: `cv:vopen:${uid}:${k}:1` },
        { text: `⚡ Turbo ×${turboN}`, callback_data: `cv:vturbo:${uid}:${k}:${turboN}` }
      ]);
    } else {
      rows.push([{ text: `🎁 Open 1 ${p.name} (×${qty})`, callback_data: `cv:vopen:${uid}:${k}:1` }]);
    }
  }

  rows.push([
    { text: "🛒 Store", callback_data: `cv:store:${uid}` },
    { text: "🏟️ Club HQ", callback_data: `hq:hub:${uid}` }
  ]);

  const listTxt = lines.length
    ? lines.join("\n")
    : "<i>My Vault is empty. Buy packs in /clubshop and tap Stash to open them whenever you want.</i>";

  const cap =
    `🔐 <b>MY VAULT</b>  ·  🏟️ <b>${esc(user.club_name)}</b>\n` +
    `💎 Stash Value: <code>${totalVal.toLocaleString()} 🪙</code>  ·  ⚡ Pity: <code>${vault.pityCoins.toLocaleString()}/${PITY_TARGET.toLocaleString()}</code>\n\n` +
    `${listTxt}`;

  return { cap, kb: { inline_keyboard: rows } };
}

// =========================================================================
// 5. PACK ROLLER & 97–99 OVR GC JACKPOT BROADCAST
// =========================================================================
export async function rollPackContents(env, uid, pack, pityCoins = 0) {
  const blocked = await getUserMaxedNames(env, uid);
  const used = new Set();
  const cards = [];

  const canPity = Boolean(pack.pity && pityCoins >= PITY_TARGET);
  for (let i = 0; i < pack.count; i++) {
    const forcePity = i === 0 && canPity;
    const tiers = (i === 0 && pack.anchorTiers) ? pack.anchorTiers : pack.tiers;
    const c = rollWeightedCard(tiers, { excludeIds: used, blockedNames: blocked, forcePity });
    used.add(c.id);
    blocked.add(normName(c.name));
    cards.push(c);
  }

  const hitHigh = cards.some((c) => c.ovr >= 93);
  let nextPity = pityCoins;
  if (pack.pity) nextPity = (canPity || hitHigh) ? 0 : Math.min(PITY_TARGET, pityCoins + pack.price);
  return { cards, triggeredPity: canPity, nextPity };
}

export async function broadcastGoatPull(env, origin, chatId, replyToId, clubName, card, packName) {
  if (!card || card.ovr < 97) return;
  const tag = card.ovr >= 99 ? "🚨 99 OVR GOAT JACKPOT PULL!" : "🔥 GALACTICO MONSTER PULL!";
  const psHtml = formatPlayStylesHtml(card);
  const cap =
    `${tag}\n` +
    `🏟️ <b>${esc(clubName)}</b> ripped <b>${esc(card.name)} (${card.ovr} OVR · ${card.role})</b> from <i>${esc(packName)}</i>!\n` +
    `${psHtml ? `${psHtml}\n` : ""}📊 BAT <code>${card.bat}</code> · BWL <code>${card.bwl}</code> · CLT <code>${card.clutch}</code>`;
  const png = cardPngUrl(origin, `/img/clubshop?v=goat&cid=${encodeURIComponent(card.id)}&club=${encodeURIComponent(clubName)}&t=${Date.now()}`);
  await sendCardPhoto(env, chatId, png, cap, null, cap, replyToId).catch(() => {});
}
// =========================================================================
// 6. PUBLIC COMMAND & ZERO-STUCK WALKOUT ENGINE
// =========================================================================
async function getLatestPending(env, uid) {
  return env.DB.prepare(
    "SELECT id, pack_key FROM club_pack_pending WHERE user_id = ? ORDER BY created_at DESC LIMIT 1"
  ).bind(String(uid)).first();
}

export async function showPackVault(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureVaultSchema(env);
  const { user } = await ensureClubUser(env, userId, firstName);
  const [vault, pending] = await Promise.all([
    getVaultRow(env, userId),
    getLatestPending(env, userId)
  ]);
  const v = buildPackVaultView(user, vault, pending);
  const png = cardPngUrl(origin, `/img/clubshop?v=vault&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

async function safeReveal(env, origin, chatId, msgId, imgPath, caption, reply_markup, spoiler = true) {
  try {
    const r1 = await tg(env, "editMessageMedia", {
      chat_id: chatId, message_id: msgId,
      media: {
        type: "photo",
        media: cardPngUrl(origin, imgPath),
        caption,
        parse_mode: "HTML",
        has_spoiler: spoiler
      },
      reply_markup
    });
    if (r1?.ok) return r1;
  } catch {}

  try {
    const r2 = await tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption, parse_mode: "HTML", reply_markup
    });
    if (r2?.ok) return r2;
  } catch {}

  return tg(env, "sendMessage", {
    chat_id: chatId, text: caption, parse_mode: "HTML", reply_markup
  });
}

async function presentOpenedPack(env, origin, chatId, msgId, uid, clubName, pack, cards, triggeredPity) {
  const pid = randId();
  await env.DB.prepare(
    "INSERT INTO club_pack_pending (id, user_id, pack_key, cards_json, mode, created_at) VALUES (?, ?, ?, ?, 'open', ?)"
  ).bind(pid, uid, pack.key, JSON.stringify(cards.map((c) => c.id)), Date.now()).run();

  const best = [...cards].sort((a, b) => b.ovr - a.ovr)[0];
  const rankLbl = best.ovr >= 99 ? "🚨 99 OVR GOAT"
    : best.ovr >= 97 ? "🔥 GALACTICO"
    : best.ovr >= 93 ? "👑 MYTHIC ICON"
    : best.ovr >= 88 ? "💎 ELITE STAR"
    : best.ovr >= 83 ? "⚡ PRO TIER" : "✨ STARTER";

  if (best && best.ovr >= 97) {
    await broadcastGoatPull(env, origin, chatId, msgId, clubName, best, pack.name);
  }

  // --- MULTI-CARD (3x BOX / TURBO) REVEAL ---
  if (cards.length > 1) {
    const totalSell = cards.reduce((s, c) => s + quickSellByOvr(c.ovr), 0);
    const listTxt = [...cards]
      .sort((a, b) => b.ovr - a.ovr)
      .map((c) => `• <b>${esc(c.name)}</b> — <b>${c.ovr} OVR</b> (${c.role})`)
      .join("\n");
    const cap =
      `${rankLbl}  ·  <b>${pack.name.toUpperCase()} (${cards.length})</b>${triggeredPity ? "  ⚡ <i>PITY!</i>" : ""}\n` +
      `<i>👆 Tap the shimmering card above to reveal your best pull!</i>\n\n` +
      `${listTxt}`;
    const kb = {
      inline_keyboard: [
        [{ text: `✅ Sign All ${cards.length}`, callback_data: `cv:pkeep:${uid}:${pid}` }],
        [{ text: `🪙 Quick-Sell All (+${totalSell.toLocaleString()})`, callback_data: `cv:psell:${uid}:${pid}` }]
      ]
    };
    return safeReveal(env, origin, chatId, msgId, `/img/clubshop?v=reveal&cid=${encodeURIComponent(best.id)}&club=${encodeURIComponent(clubName)}&t=${Date.now()}`, cap, kb, true);
  }

  // --- SINGLE 4:5 PORTRAIT SPARKLE REVEAL ---
  const c = cards[0];
  const dup = await findOwnedByName(env, uid, c.name);
  const qs = quickSellByOvr(c.ovr);
  const keepLbl = dup
    ? (c.ovr > dup.card.ovr ? `⬆️ Promote (${c.ovr})` : "⚡ Upgrade (+1)")
    : "✅ Sign to Club";
  const cap =
    `${rankLbl}  ·  <b>${c.ovr} OVR</b>  ·  <code>${esc(c.nat)} · ${esc(c.role)}</code>${triggeredPity ? "  ⚡ <i>PITY!</i>" : ""}\n` +
    `<i>👆 Tap the shimmering card above to reveal who you pulled!</i>\n\n` +
    `📊 BAT <code>${c.bat}</code> · BWL <code>${c.bwl}</code> · CLT <code>${c.clutch}</code>`;
  const kb = {
    inline_keyboard: [[
      { text: keepLbl, callback_data: `cv:pkeep:${uid}:${pid}` },
      { text: `🪙 Quick-Sell (+${qs.toLocaleString()})`, callback_data: `cv:psell:${uid}:${pid}` }
    ]]
  };
  return safeReveal(env, origin, chatId, msgId, `/img/clubshop?v=reveal&cid=${encodeURIComponent(c.id)}&club=${encodeURIComponent(clubName)}&t=${Date.now()}`, cap, kb, true);
}

  // --- INSTANT PURE-SVG WALKOUT FLARE (0 EXTERNAL FETCHES · NEVER STUCK) ---
    // --- AAA SHIELD WALKOUT TUNNEL (RANK + OVR + NATION + ROLE · NEVER STUCK) ---
  try {
    const rankLbl = best.ovr >= 99 ? "🚨 99 OVR GOAT WALKOUT!"
      : best.ovr >= 97 ? "🔥 GALACTICO WALKOUT!"
      : best.ovr >= 93 ? "👑 MYTHIC ICON WALKOUT!"
      : best.ovr >= 88 ? "💎 ELITE STAR WALKOUT!"
      : best.ovr >= 83 ? "⚡ PRO TIER PACK!" : "✨ STARTER PACK!";
    const flareCap = `${rankLbl}\n⭐ <b>${best.ovr} OVR</b>  ·  <code>${esc(best.nat)} · ${esc(best.role)}</code>\n<i>Revealing player card...</i>`;
    await tg(env, "editMessageMedia", {
      chat_id: chatId, message_id: msgId,
      media: {
        type: "photo",
        media: cardPngUrl(origin, `/img/clubshop?v=walkout&cid=${encodeURIComponent(best.id)}&t=${Date.now()}`),
        caption: flareCap,
        parse_mode: "HTML"
      }
    });
    await sleep(1100);
  } catch {}

  if (best && best.ovr >= 97) {
    await broadcastGoatPull(env, origin, chatId, msgId, clubName, best, pack.name);
  }

  // --- MULTI-CARD (3x BOX / TURBO) REVEAL ---
  if (cards.length > 1) {
    const totalSell = cards.reduce((s, c) => s + quickSellByOvr(c.ovr), 0);
    const listTxt = [...cards]
      .sort((a, b) => b.ovr - a.ovr)
      .map((c) => `• <b>${esc(c.name)}</b> — <b>${c.ovr} OVR</b> (${c.role})`)
      .join("\n");
    const cap =
      `${pack.ico} <b>${pack.name.toUpperCase()} (${cards.length} CARDS)</b>${triggeredPity ? "  ⚡ <i>93+ PITY!</i>" : ""}\n\n` +
      `${listTxt}\n\n<i>Best pull shown above · Duplicates auto-upgrade (+1 OVR).</i>`;
    const kb = {
      inline_keyboard: [
        [{ text: `✅ Sign All ${cards.length}`, callback_data: `cv:pkeep:${uid}:${pid}` }],
        [{ text: `🪙 Quick-Sell All (+${totalSell.toLocaleString()})`, callback_data: `cv:psell:${uid}:${pid}` }]
      ]
    };
    return safeReveal(env, origin, chatId, msgId, `/img/clubshop?v=reveal&cid=${encodeURIComponent(best.id)}&club=${encodeURIComponent(clubName)}&t=${Date.now()}`, cap, kb);
  }

  // --- SINGLE 4:5 PORTRAIT REVEAL ---
  const c = cards[0];
  const dup = await findOwnedByName(env, uid, c.name);
  const qs = quickSellByOvr(c.ovr);
  const psHtml = formatPlayStylesHtml(c);
  const keepLbl = dup
    ? (c.ovr > dup.card.ovr ? `⬆️ Promote (${c.ovr})` : "⚡ Upgrade (+1)")
    : "✅ Sign to Club";
  const cap =
    `${pack.ico} <b>${esc(c.name.toUpperCase())}</b> — <b>${c.ovr} OVR</b>${triggeredPity ? "  ⚡ <i>93+ PITY!</i>" : ""}\n` +
    `${psHtml ? `${psHtml}\n` : ""}🏏 BAT <code>${c.bat}</code> · ⚾ BWL <code>${c.bwl}</code> · 🔥 CLT <code>${c.clutch}</code>\n` +
    `<i>${esc(c.nat)} · ${esc(c.role)} · Tradeable on /clubmarket</i>`;
  const kb = {
    inline_keyboard: [[
      { text: keepLbl, callback_data: `cv:pkeep:${uid}:${pid}` },
      { text: `🪙 Quick-Sell (+${qs.toLocaleString()})`, callback_data: `cv:psell:${uid}:${pid}` }
    ]]
  };
  return safeReveal(env, origin, chatId, msgId, `/img/clubshop?v=reveal&cid=${encodeURIComponent(c.id)}&club=${encodeURIComponent(clubName)}&t=${Date.now()}`, cap, kb);
}

// =========================================================================
// 7. CALLBACK HANDLER
// =========================================================================
export async function handleClubVaultCallback(env, origin, cb) {
  await ensureVaultSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1], ownerId = parts[2];
  const uid = String(cb.from.id), name = cb.from.first_name || "Manager";
  const chatId = String(cb.message.chat.id), msgId = cb.message.message_id;

  const toast = (t, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: alert });
  if (uid !== ownerId) return toast("Type /clubshop or /packs to open your own Vault!", true);

  const swapMedia = (path, caption, reply_markup) =>
    tg(env, "editMessageMedia", {
      chat_id: chatId, message_id: msgId,
      media: { type: "photo", media: cardPngUrl(origin, path), caption, parse_mode: "HTML" },
      reply_markup
    });

  const { user } = await ensureClubUser(env, uid, name);

  if (act === "store") {
    const vault = await getVaultRow(env, uid);
    await toast("🏪 Club Vault Store");
    const v = buildShopStoreView(user, vault);
    return swapMedia(`/img/clubshop?v=shop&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "ins") {
    const pKey = parts[3] || "starter";
    const vault = await getVaultRow(env, uid);
    await toast(VAULT_PACKS[pKey]?.name || "Pack");
    const v = buildPackInspectView(user, vault, pKey);
    return tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb });
  }

  if (act === "vault") {
    const [vault, pending] = await Promise.all([getVaultRow(env, uid), getLatestPending(env, uid)]);
    await toast("🔐 My Vault");
    const v = buildPackVaultView(user, vault, pending);
    return swapMedia(`/img/clubshop?v=vault&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "bkeep") {
    const pKey = parts[3], qty = Math.max(1, Math.min(5, parseInt(parts[4] || "1", 10)));
    const pack = VAULT_PACKS[pKey];
    if (!pack) return toast("Unknown pack!", true);
    const cost = pack.price * qty;
    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?").bind(cost, uid, cost).run();
    if (!pay.meta?.changes) return toast(`Need ${cost.toLocaleString()} 🪙!`, true);

    await addPackToVault(env, uid, pKey, qty);
    const vault = await getVaultRow(env, uid);
    await toast(`🔐 Stashed ${qty}× ${pack.short} in My Vault!`);
    const v = buildPackInspectView({ ...user, coins: Number(user.coins || 0) - cost }, vault, pKey);
    return tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb });
  }

  if (act === "bopen") {
    const pKey = parts[3], pack = VAULT_PACKS[pKey];
    if (!pack) return toast("Unknown pack!", true);
    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?").bind(pack.price, uid, pack.price).run();
    if (!pay.meta?.changes) return toast(`Need ${pack.price.toLocaleString()} 🪙!`, true);

    const vault = await getVaultRow(env, uid);
    const { cards, triggeredPity, nextPity } = await rollPackContents(env, uid, pack, vault.pityCoins);
    if (nextPity !== vault.pityCoins) await saveVaultRow(env, uid, vault.packs, nextPity);
    await toast(`🎁 Opening ${pack.name}...`);
    return presentOpenedPack(env, origin, chatId, msgId, uid, user.club_name, pack, cards, triggeredPity);
  }

  if (act === "vopen" || act === "vturbo") {
    const pKey = parts[3], pack = VAULT_PACKS[pKey];
    if (!pack) return toast("Unknown pack!", true);
    const vault = await getVaultRow(env, uid);
    const owned = Number(vault.packs?.[pKey] || 0);
    const qty = act === "vturbo" ? Math.min(owned, Math.max(2, Math.min(5, parseInt(parts[4] || "3", 10)))) : 1;
    if (owned < qty || qty < 1) return toast("No packs left in My Vault!", true);

    vault.packs[pKey] = owned - qty;
    let curPity = vault.pityCoins, anyPity = false;
    const allCards = [];
    for (let i = 0; i < qty; i++) {
      const r = await rollPackContents(env, uid, pack, curPity);
      allCards.push(...r.cards);
      if (r.triggeredPity) anyPity = true;
      curPity = r.nextPity;
    }
    await saveVaultRow(env, uid, vault.packs, curPity);
    await toast(qty > 1 ? `⚡ Turbo Opening ${qty}× ${pack.short}!` : `🎁 Opening ${pack.name}...`);
    return presentOpenedPack(env, origin, chatId, msgId, uid, user.club_name, pack, allCards, anyPity);
  }

  if (act === "pkeep" || act === "psell") {
    const pid = parts[3];
    const row = await env.DB.prepare("SELECT * FROM club_pack_pending WHERE id = ? AND user_id = ?").bind(pid, uid).first();
    if (!row) return toast("Already claimed!", true);
    const del = await env.DB.prepare("DELETE FROM club_pack_pending WHERE id = ? AND user_id = ?").bind(pid, uid).run();
    if (!del.meta?.changes) return toast("Already processed!");

    const pack = VAULT_PACKS[row.pack_key] || VAULT_PACKS.starter;
    const cards = JSON.parse(row.cards_json || "[]").map((id) => getCardById(id, 0)).filter(Boolean);
    const backKb = {
      inline_keyboard: [
        [{ text: `🔁 Open Another ${pack.short} (${pack.price.toLocaleString()} 🪙)`, callback_data: `cv:bopen:${uid}:${pack.key}` }],
        [
          { text: "🛒 Store", callback_data: `cv:store:${uid}` },
          { text: "🔐 My Vault", callback_data: `cv:vault:${uid}` },
          { text: "🏟️ Bench", callback_data: `cb:bench:${uid}:0` }
        ]
      ]
    };

    if (act === "psell") {
      const total = cards.reduce((s, c) => s + quickSellByOvr(c.ovr), 0);
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(total, uid).run();
      await toast(`🪙 Quick-sold for +${total.toLocaleString()} Coins!`);
      return tg(env, "editMessageCaption", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML", reply_markup: backKb,
        caption: `🪙 <b>QUICK-SOLD FOR +${total.toLocaleString()} PITCH COINS!</b>`
      });
    }

    const summary = [];
    for (const c of cards) {
      const g = await grantVaultCard(env, uid, c.id);
      summary.push(
        g.status === "promoted" ? `⬆️ <b>${esc(c.name)}</b> promoted to <b>${g.card.ovr} OVR</b>`
          : g.status === "upgraded" ? `⚡ <b>${esc(g.card.name)}</b> upgraded to <b>+${g.upg}</b>`
            : g.status === "maxed" ? `🪙 <b>${esc(c.name)}</b> maxed (+${g.refund} 🪙)`
              : `✅ <b>${esc(c.name)}</b> (${c.ovr} OVR) signed`
      );
    }
    await toast(`✅ Signed ${cards.length} card(s)!`);
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML", reply_markup: backKb,
      caption: `✅ <b>SQUAD UPDATED!</b>\n\n${summary.join("\n")}`
    });
  }

  return toast("Done");
}
// =========================================================================
// 8. MOBILE-FIRST SVG RENDERER (INSTANT WALKOUT · 4:5 REVEAL · 2x2 STORE)
// =========================================================================
export async function renderClubVaultSvg(env, sp) {
  await ensureVaultSchema(env);
  const v = sp.get("v") || "shop";
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  // --- 1. INSTANT PURE-SVG WALKOUT FLARE (0 EXTERNAL FETCHES · NEVER STUCK) ---
    // --- 1. AAA METALLIC SHIELD WALKOUT TUNNEL (800 x 1000 PORTRAIT) ---
  if (v === "walkout") {
    const c = getCardById(sp.get("cid") || "", 0) || getAllCards()[0];
    const isGoat = c.ovr >= 97;
    const bgUri = await fetchGitHubAsset(isGoat ? "assets/shop/walkout_goat.jpg" : "assets/shop/walkout_elite.jpg");
    const pss = getCardPlayStyles(c);

    const tier = c.ovr >= 99
      ? { rank: "99 OVR GOAT", badge: "GOAT TIER", c1: "#FEF08A", c2: "#EAB308", glow: "#FDE047" }
      : c.ovr >= 97
      ? { rank: "GALACTICO WALKOUT", badge: "GALACTICO", c1: "#FDE047", c2: "#F97316", glow: "#FACC15" }
      : c.ovr >= 93
      ? { rank: "MYTHIC ICON WALKOUT", badge: "MYTHIC ICON", c1: "#FDE68A", c2: "#D97706", glow: "#F59E0B" }
      : c.ovr >= 88
      ? { rank: "ELITE STAR WALKOUT", badge: "ELITE STAR", c1: "#E9D5FF", c2: "#9333EA", glow: "#C084FC" }
      : c.ovr >= 83
      ? { rank: "PRO TIER SIGNING", badge: "PRO CARD", c1: "#BAE6FD", c2: "#0284C7", glow: "#38BDF8" }
      : { rank: "ACADEMY STARTER", badge: "STARTER", c1: "#CBD5E1", c2: "#475569", glow: "#94A3B8" };

    const nat = String(c.nat || "INT").toUpperCase();
    const role = String(c.role || "BAT").toUpperCase();
    const subTag = pss.length
      ? `${pss[0].short}${pss[0].suffix}`.toUpperCase()
      : String(c.edition || "PRIME EDITION").toUpperCase();

    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">
      <defs>
        <radialGradient id="wkBg" cx="50%" cy="44%" r="58%">
          <stop offset="0%" stop-color="${tier.glow}" stop-opacity="0.42"/>
          <stop offset="55%" stop-color="${tier.c2}" stop-opacity="0.12"/>
          <stop offset="100%" stop-color="#04070F" stop-opacity="0.96"/>
        </radialGradient>
        <linearGradient id="wkBeam" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="${tier.c1}" stop-opacity="0.34"/>
          <stop offset="100%" stop-color="${tier.c2}" stop-opacity="0"/>
        </linearGradient>
        <linearGradient id="wkRim" x1="0%" y1="0%" x2="100%" y2="100%">
          <stop offset="0%" stop-color="${tier.c1}"/>
          <stop offset="48%" stop-color="#FFFFFF"/>
          <stop offset="100%" stop-color="${tier.c2}"/>
        </linearGradient>
        <linearGradient id="wkOvr" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#FFFFFF"/>
          <stop offset="55%" stop-color="${tier.c1}"/>
          <stop offset="100%" stop-color="${tier.c2}"/>
        </linearGradient>
        <linearGradient id="wkGlass" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#111827" stop-opacity="0.92"/>
          <stop offset="100%" stop-color="#050811" stop-opacity="0.97"/>
        </linearGradient>
        <clipPath id="wkShieldClip">
          <path d="M 400 186 L 642 256 L 620 638 Q 612 762 400 854 Q 188 762 180 638 L 158 256 Z"/>
        </clipPath>
      </defs>

      <rect width="800" height="1000" fill="#04070F"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="800" height="1000" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="800" height="1000" fill="#04070F" fill-opacity="${isGoat ? 0.50 : 0.62}"/>
      <rect width="800" height="1000" fill="url(#wkBg)"/>

      <!-- Stadium Vertical Light Beams -->
      <polygon points="400,0 130,1000 320,1000" fill="url(#wkBeam)"/>
      <polygon points="400,0 480,1000 670,1000" fill="url(#wkBeam)"/>
      <polygon points="400,0 320,1000 480,1000" fill="url(#wkBeam)" fill-opacity="0.7"/>

      <!-- Outer Metallic Frame -->
      <rect x="22" y="22" width="756" height="956" rx="28" fill="none" stroke="url(#wkRim)" stroke-opacity="0.65" stroke-width="2.5"/>
      <rect x="34" y="34" width="732" height="932" rx="22" fill="none" stroke="${tier.glow}" stroke-opacity="0.22" stroke-width="1.2"/>

      <!-- Top Header -->
      <text x="400" y="84" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="5" fill="#94A3B8">PRIME PITCH  ·  WALKOUT TUNNEL</text>
      <text x="400" y="138" text-anchor="middle" font-family="${FONT}" font-size="38" font-weight="900" letter-spacing="2.5" fill="url(#wkOvr)">${esc(tier.rank)}</text>

      <!-- Center Metallic Shield Crest -->
      <path d="M 400 174 L 654 248 L 632 642 Q 624 772 400 868 Q 176 772 168 642 L 146 248 Z" fill="${tier.glow}" fill-opacity="0.16"/>
      <path d="M 400 186 L 642 256 L 620 638 Q 612 762 400 854 Q 188 762 180 638 L 158 256 Z" fill="url(#wkGlass)" stroke="url(#wkRim)" stroke-width="5"/>
      <g clip-path="url(#wkShieldClip)">
        <polygon points="120,180 340,180 180,860 40,860" fill="#FFFFFF" fill-opacity="0.045"/>
        <polygon points="440,180 510,180 350,860 280,860" fill="${tier.c1}" fill-opacity="0.06"/>
      </g>
      <path d="M 400 202 L 626 268 L 605 632 Q 598 746 400 834 Q 202 746 195 632 L 174 268 Z" fill="none" stroke="${tier.glow}" stroke-opacity="0.35" stroke-width="1.5"/>

      <!-- Rank Pill Inside Shield -->
      <rect x="262" y="268" width="276" height="48" rx="24" fill="url(#wkRim)"/>
      <text x="400" y="300" text-anchor="middle" font-family="${FONT}" font-size="21" font-weight="900" letter-spacing="2.5" fill="#050811">${esc(tier.badge)}</text>

      <!-- Giant Metallic OVR -->
      <text x="405" y="505" text-anchor="middle" font-family="${FONT}" font-size="184" font-weight="900" fill="#000000" fill-opacity="0.55">${c.ovr}</text>
      <text x="400" y="498" text-anchor="middle" font-family="${FONT}" font-size="184" font-weight="900" fill="url(#wkOvr)">${c.ovr}</text>
      <text x="400" y="542" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="6" fill="${tier.c1}">OVERALL RATING</text>

      <!-- Divider -->
      <line x1="230" y1="572" x2="570" y2="572" stroke="url(#wkRim)" stroke-opacity="0.55" stroke-width="2"/>

      <!-- Nation & Role Capsules -->
      <rect x="220" y="598" width="166" height="104" rx="18" fill="#0B1221" stroke="${tier.glow}" stroke-opacity="0.7" stroke-width="2"/>
      <text x="303" y="630" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="3" fill="#94A3B8">NATION</text>
      <text x="303" y="682" text-anchor="middle" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">${esc(nat)}</text>

      <rect x="414" y="598" width="166" height="104" rx="18" fill="#0B1221" stroke="${tier.glow}" stroke-opacity="0.7" stroke-width="2"/>
      <text x="497" y="630" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="3" fill="#94A3B8">ROLE</text>
      <text x="497" y="682" text-anchor="middle" font-family="${FONT}" font-size="44" font-weight="900" fill="${tier.c1}">${esc(role)}</text>

      <!-- PlayStyle / Edition Teaser -->
      <text x="400" y="766" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="900" letter-spacing="2.5" fill="${pss.length ? pss[0].color : tier.c1}">${esc(subTag)}</text>

      <!-- Bottom Reveal Status -->
      <rect x="220" y="906" width="360" height="8" rx="4" fill="#1E293B"/>
      <rect x="220" y="906" width="270" height="8" rx="4" fill="url(#wkRim)"/>
      <text x="400" y="948" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="4" fill="#CBD5E1">UNLOCKING PLAYER IDENTITY...</text>
    </svg>`;
  }


  // --- 2. PORTRAIT 4:5 CARD REVEAL & 97-99 GOAT JACKPOT (800 x 1000) ---
  if (v === "reveal" || v === "goat") {
    const cid = sp.get("cid") || "";
    const club = String(sp.get("club") || "PRIME PITCH").toUpperCase().slice(0, 18);
    const c = getCardById(cid, 0) || getAllCards()[0];
    const isGoat = v === "goat" || c.ovr >= 97;
    const [bgUri, photo] = await Promise.all([
      fetchGitHubAsset(isGoat ? "assets/shop/walkout_goat.jpg" : "assets/shop/walkout_elite.jpg"),
      fetchPlayerPhoto(c.name).catch(() => null)
    ]);
    const t = getCardTheme(c.ovr, false);
    const pss = getCardPlayStyles(c);
    const accent = c.ovr >= 99 ? "#FDE047" : (isGoat ? "#FACC15" : t.accent);
    const hdr = c.ovr >= 99 ? "99 OVR GOAT JACKPOT!" : (isGoat ? "GALACTICO MONSTER PULL" : "VAULT WALKOUT REVEAL");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000" viewBox="0 0 800 1000">
      <defs>
        <clipPath id="vrClip"><rect x="130" y="168" width="540" height="690" rx="34"/></clipPath>
        <linearGradient id="vrFade" x1="0%" y1="0%" x2="0%" y2="100%">
          <stop offset="0%" stop-color="#060912" stop-opacity="0"/>
          <stop offset="52%" stop-color="#060912" stop-opacity="0.82"/>
          <stop offset="100%" stop-color="#060912" stop-opacity="0.99"/>
        </linearGradient>
      </defs>
      <rect width="800" height="1000" fill="#050811"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="800" height="1000" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="800" height="1000" fill="#04070F" fill-opacity="${isGoat ? 0.42 : 0.56}"/>
      <rect x="20" y="20" width="760" height="960" rx="28" fill="none" stroke="${accent}" stroke-opacity="0.7" stroke-width="2.5"/>

      <text x="400" y="76" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="4" fill="${accent}">${hdr}</text>
      <text x="400" y="124" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="#FFFFFF">${esc(club)}</text>

      <rect x="130" y="168" width="540" height="690" rx="34" fill="${t.bg1}" stroke="${accent}" stroke-width="${isGoat ? 5 : 3.5}"/>
      <g clip-path="url(#vrClip)">
        ${photo
          ? `<image href="${photo}" x="130" y="168" width="540" height="495" preserveAspectRatio="xMidYMin slice"/>`
          : `<rect x="130" y="168" width="540" height="495" fill="${t.bg2}"/><text x="400" y="425" text-anchor="middle" font-family="${FONT}" font-size="110" font-weight="900" fill="${accent}">${esc(initialsOf(c.name))}</text>`}
        <rect x="130" y="405" width="540" height="455" fill="url(#vrFade)"/>
      </g>

      <rect x="158" y="196" width="116" height="154" rx="20" fill="${t.pillBg}" fill-opacity="0.94" stroke="${accent}" stroke-width="2.2"/>
      <text x="216" y="266" text-anchor="middle" font-family="${FONT}" font-size="60" font-weight="900" fill="${accent}">${c.ovr}</text>
      <text x="216" y="302" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FFFFFF">${esc(c.role)}</text>
      <text x="216" y="332" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="800" fill="#94A3B8">${esc(String(c.nat || "INT").toUpperCase())}</text>

      <text x="400" y="654" text-anchor="middle" font-family="${FONT}" font-size="${c.name.length > 14 ? 36 : 44}" font-weight="900" fill="#FFFFFF">${esc(c.name.toUpperCase().slice(0, 18))}</text>
      <text x="400" y="692" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="900" letter-spacing="2" fill="${pss.length ? pss[0].color : "#34D399"}">${pss.length ? `${esc(pss[0].short)}${pss[0].suffix}  ·  TRADEABLE` : "TRADEABLE CLUB STAR"}</text>

      <rect x="166" y="720" width="468" height="106" rx="18" fill="#070B14" fill-opacity="0.94" stroke="${t.border2}" stroke-opacity="0.6"/>
      <text x="244" y="756" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="800" fill="#94A3B8">BATTING</text>
      <text x="244" y="802" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="#FFFFFF">${c.bat}</text>
      <text x="400" y="756" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="800" fill="#94A3B8">BOWLING</text>
      <text x="400" y="802" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="#FFFFFF">${c.bwl}</text>
      <text x="556" y="756" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="800" fill="#94A3B8">CLUTCH</text>
      <text x="556" y="802" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="${accent}">${c.clutch}</text>

      <text x="400" y="924" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="3" fill="#94A3B8">PRIME PITCH  ·  CLUB VAULT</text>
    </svg>`;
  }

  const userId = String(sp.get("user") || "");
  const [userRow, vault] = await Promise.all([
    env.DB.prepare("SELECT club_name, coins FROM club_users WHERE user_id = ?").bind(userId).first(),
    getVaultRow(env, userId)
  ]);
  const club = String(userRow?.club_name || "MY CLUB").toUpperCase().slice(0, 18);
  const coins = Number(userRow?.coins || 0);
  const saved = totalVaultCount(vault.packs);

  // --- 3. 1:1 MY VAULT (960 x 960 · BIG 2x2 CARDS) ---
  if (v === "vault") {
    const bgUri = await fetchGitHubAsset("assets/shop/pack_vault.jpg");
    const ownedList = PACK_ORDER.filter((k) => Number(vault.packs?.[k] || 0) > 0);
    const tiles = ownedList.length
      ? ownedList.map((k, i) => {
          const p = VAULT_PACKS[k], qty = vault.packs[k];
          const x = 44 + (i % 2) * 448, y = 232 + Math.floor(i / 2) * 336;
          return `
            <rect x="${x}" y="${y}" width="424" height="306" rx="26" fill="#070B14" fill-opacity="0.93" stroke="${p.col}" stroke-width="2.6"/>
            <rect x="${x + 1}" y="${y + 1}" width="422" height="9" rx="4" fill="${p.col}"/>
            <text x="${x + 28}" y="${y + 72}" font-family="${FONT}" font-size="34" font-weight="900" fill="#FFFFFF">${esc(p.name.toUpperCase())}</text>
            <rect x="${x + 28}" y="${y + 96}" width="170" height="44" rx="12" fill="#0F172A" stroke="${p.col}" stroke-width="1.8"/>
            <text x="${x + 113}" y="${y + 125}" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="${p.col}">${esc(p.ovrBadge)}</text>
            <text x="${x + 28}" y="${y + 186}" font-family="${FONT}" font-size="20" font-weight="800" fill="#94A3B8">${esc(p.tag)}</text>
            <text x="${x + 28}" y="${y + 266}" font-family="${FONT}" font-size="24" font-weight="900" fill="#FDE047">${(p.price * qty).toLocaleString()} COINS</text>
            <rect x="${x + 292}" y="${y + 214}" width="104" height="68" rx="16" fill="${p.col}"/>
            <text x="${x + 344}" y="${y + 260}" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="#050811">×${qty}</text>`;
        }).join("")
      : `<rect x="44" y="340" width="872" height="250" rx="26" fill="#070B14" fill-opacity="0.93" stroke="#334155" stroke-width="2.4"/>
         <text x="480" y="450" text-anchor="middle" font-family="${FONT}" font-size="36" font-weight="900" fill="#FFFFFF">MY VAULT IS EMPTY</text>
         <text x="480" y="505" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="800" fill="#94A3B8">BUY PACKS IN /CLUBSHOP AND TAP STASH TO SAVE FOR LATER</text>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
      <rect width="960" height="960" fill="#050811"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="960" height="960" fill="#04070F" fill-opacity="0.68"/>
      <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="#34D399" stroke-opacity="0.6" stroke-width="2.4"/>
      <text x="48" y="80" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="3.2" fill="#34D399">MY VAULT  ·  ${esc(club)}</text>
      <text x="48" y="142" font-family="${FONT}" font-size="48" font-weight="900" fill="#FFFFFF">${saved} SAVED PACK${saved === 1 ? "" : "S"}</text>
      <text x="48" y="186" font-family="${FONT}" font-size="20" font-weight="800" fill="#CBD5E1">WALLET: ${coins.toLocaleString()} COINS  ·  OPEN ANYTIME</text>
      ${tiles}
    </svg>`;
  }

  // --- 4. 1:1 CLUB VAULT STORE (960 x 960 · BIG 2x2 GRID WITH EXPLICIT OVR) ---
  const bgUri = await fetchGitHubAsset("assets/shop/shop_store.jpg");
  const pityW = Math.round((832 * Math.min(vault.pityCoins, PITY_TARGET)) / PITY_TARGET);
  const grid = PACK_ORDER.map((k, i) => {
    const p = VAULT_PACKS[k], owned = Number(vault.packs?.[k] || 0);
    const x = 44 + (i % 2) * 448, y = 276 + Math.floor(i / 2) * 324;
    return `
      <rect x="${x}" y="${y}" width="424" height="296" rx="26" fill="#070B14" fill-opacity="0.93" stroke="${p.col}" stroke-width="2.5"/>
      <rect x="${x + 1}" y="${y + 1}" width="422" height="9" rx="4" fill="${p.col}"/>
      <text x="${x + 26}" y="${y + 68}" font-family="${FONT}" font-size="33" font-weight="900" fill="#FFFFFF">${esc(p.name.toUpperCase())}</text>
      <rect x="${x + 26}" y="${y + 92}" width="174" height="44" rx="12" fill="#0F172A" stroke="${p.col}" stroke-width="1.8"/>
      <text x="${x + 113}" y="${y + 122}" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="${p.col}">${esc(p.ovrBadge)}</text>
      ${owned > 0 ? `<text x="${x + 398}" y="${y + 122}" text-anchor="end" font-family="${FONT}" font-size="20" font-weight="900" fill="#34D399">VAULT ×${owned}</text>` : ""}
      <text x="${x + 26}" y="${y + 180}" font-family="${FONT}" font-size="19" font-weight="800" fill="#CBD5E1">${esc(p.tag)}</text>
      <rect x="${x + 26}" y="${y + 210}" width="218" height="58" rx="14" fill="${p.col}"/>
      <text x="${x + 135}" y="${y + 249}" text-anchor="middle" font-family="${FONT}" font-size="27" font-weight="900" fill="#050811">${p.price.toLocaleString()} COINS</text>
      <text x="${x + 398}" y="${y + 247}" text-anchor="end" font-family="${FONT}" font-size="17" font-weight="900" fill="#94A3B8">${p.pity ? "⚡ 93+ PITY" : "UNLIMITED"}</text>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
    <rect width="960" height="960" fill="#050811"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="960" height="960" fill="#04070F" fill-opacity="0.68"/>
    <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.6" stroke-width="2.4"/>
    <text x="48" y="76" font-family="${FONT}" font-size="17" font-weight="900" letter-spacing="3.5" fill="#FDE047">PRIME PITCH  ·  ${esc(club)}</text>
    <text x="48" y="132" font-family="${FONT}" font-size="46" font-weight="900" fill="#FFFFFF">CLUB VAULT STORE</text>
    <text x="912" y="96" text-anchor="end" font-family="${FONT}" font-size="28" font-weight="900" fill="#FDE047">${coins.toLocaleString()} COINS</text>
    <text x="912" y="134" text-anchor="end" font-family="${FONT}" font-size="18" font-weight="900" fill="#34D399">MY VAULT: ${saved}</text>

    <rect x="44" y="164" width="872" height="84" rx="18" fill="#080D18" fill-opacity="0.94" stroke="#334155" stroke-width="1.8"/>
    <text x="64" y="198" font-family="${FONT}" font-size="16" font-weight="900" fill="#CBD5E1">93+ COIN-CHARGE PITY (PREMIER · 3× BOX · MYTHIC)</text>
    <text x="896" y="198" text-anchor="end" font-family="${FONT}" font-size="18" font-weight="900" fill="#FDE047">${vault.pityCoins.toLocaleString()} / ${PITY_TARGET.toLocaleString()}</text>
    <rect x="64" y="216" width="832" height="16" rx="8" fill="#1E293B"/>
    <rect x="64" y="216" width="${Math.min(832, pityW)}" height="16" rx="8" fill="#FACC15"/>

    ${grid}
  </svg>`;
}
