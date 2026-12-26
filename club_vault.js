import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { CLUB_POOL, RARITY_META, getCardById, unpackCard } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { renderCard2Svg, getCardTheme, getCardPlayStyles, formatPlayStylesHtml } from "./club_styles.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { fetchGitHubAsset } from "./club_hq.js";

// =========================================================================
// 1. SCHEMA (1 ROW PER USER FOR PACK VAULT & COIN-CHARGE PITY)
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

export const PITY_TARGET = 9000; // 9,000 coins on Premier+ packs -> Guaranteed 93+ OVR Walkout

// =========================================================================
// 2. 6-PACK ECONOMY 2.0 (UNLIMITED BUYS · ALIGNED TO /clubtarget 5,800)
// =========================================================================
export const VAULT_PACKS = {
  starter: {
    key: "starter", name: "Academy Starter", short: "Starter", ico: "⚡",
    price: 400, count: 1, mode: "single", pity: false, col: "#38BDF8",
    tag: "75–87 OVR · EVO & FORGE FUEL",
    oddsTxt: "75–84 (90%) · 85–87 (10%)",
    tiers: [[75, 84, 90], [85, 87, 10]]
  },
  role: {
    key: "role", name: "Role Specialist", short: "Role Pack", ico: "🎯",
    price: 1100, count: 1, mode: "role", pity: false, col: "#34D399",
    tag: "CHOOSE BAT / BWL / AR ON OPEN",
    oddsTxt: "80–86 (78%) · 87–90 (19%) · 91–93 (3%)",
    tiers: [[80, 86, 78], [87, 90, 19], [91, 93, 3]]
  },
  premier: {
    key: "premier", name: "Premier Vault", short: "Premier", ico: "💎",
    price: 2000, count: 1, mode: "single", pity: true, col: "#A855F7",
    tag: "83–99 OVR · 0.2% GOAT CHANCE",
    oddsTxt: "83–88 (70%) · 89–92 (22%) · 93–95 (6.8%) · 96–98 (1%) · 99 (0.2%)",
    tiers: [[83, 88, 70], [89, 92, 22], [93, 95, 6.8], [96, 98, 1.0], [99, 99, 0.2]]
  },
  mega: {
    key: "mega", name: "Mega 3× Box", short: "Mega 3×", ico: "📦",
    price: 3800, count: 3, mode: "bundle", pity: true, col: "#F97316",
    tag: "3 CARDS · 1× 87+ GUARANTEED",
    oddsTxt: "3 Cards · 1× 87+ Lock · 92–95 (12%) · 96–98 (1.4%) · 99 (0.3%/slot)",
    tiers: [[80, 86, 52], [87, 91, 34.3], [92, 95, 12], [96, 98, 1.4], [99, 99, 0.3]],
    anchorTiers: [[87, 91, 78], [92, 95, 18.5], [96, 98, 3.0], [99, 99, 0.5]]
  },
  mythic: {
    key: "mythic", name: "Mythic Crown", short: "Mythic", ico: "👑",
    price: 4800, count: 1, mode: "single", pity: true, col: "#FACC15",
    tag: "88–99 OVR · 0.8% GOAT CHANCE",
    oddsTxt: "88–93 (75%) · 94–96 (18%) · 97 (4.5%) · 98 (1.7%) · 99 (0.8%)",
    tiers: [[88, 93, 75], [94, 96, 18], [97, 97, 4.5], [98, 98, 1.7], [99, 99, 0.8]]
  },
  pick3: {
    key: "pick3", name: "Galactico 1-of-3", short: "Pick 1/3", ico: "🏆",
    price: 6500, count: 3, mode: "pick3", pity: true, col: "#FDE047",
    tag: "CHOOSE 1 OF 3 STARS · 1.2% GOAT",
    oddsTxt: "Pick 1 of 3 · 89–94 Base · 95–98 Boosted · 99 (~1.2% across 3)",
    tiers: [[89, 94, 78], [95, 96, 15.6], [97, 97, 4.2], [98, 98, 1.8], [99, 99, 0.4]]
  }
};

export const PACK_ORDER = ["starter", "role", "premier", "mega", "mythic", "pick3"];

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
// 3. VAULT DB HELPERS & OVR-WEIGHTED DROP ENGINE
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
  const { packs, pityCoins } = await getVaultRow(env, userId);
  packs[packKey] = (packs[packKey] || 0) + qty;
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
  const { roles = null, excludeIds = new Set(), blockedNames = new Set(), forcePity = false } = opts;
  const pool = getAllCards();
  const [lo, hi] = forcePity
    ? rollTierRange([[93, 95, 76], [96, 97, 18], [98, 98, 4.8], [99, 99, 1.2]])
    : rollTierRange(tiers);

  const okRole = (c) => !roles || roles.includes(c.role);
  const okUniq = (c) => !excludeIds.has(c.id) && !blockedNames.has(normName(c.name));

  let cand = pool.filter((c) => c.ovr >= lo && c.ovr <= hi && okRole(c) && okUniq(c));
  if (!cand.length) cand = pool.filter((c) => c.ovr >= lo && c.ovr <= hi && okRole(c));
  if (!cand.length) cand = pool.filter((c) => c.ovr >= Math.max(75, lo - 2) && c.ovr <= Math.min(99, hi + 1) && okRole(c) && okUniq(c));
  if (!cand.length) cand = pool.filter((c) => okRole(c) && !excludeIds.has(c.id));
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
// 4. VIEW BUILDERS (STORE HUB · PACK INSPECTOR · PERSONAL PACK VAULT)
// =========================================================================
export function totalVaultCount(packs) {
  return Object.values(packs || {}).reduce((s, n) => s + Math.max(0, Number(n || 0)), 0);
}

export function buildShopStoreView(user, vault) {
  const uid = user.user_id;
  const saved = totalVaultCount(vault.packs);
  const pct = Math.min(100, Math.round((vault.pityCoins / PITY_TARGET) * 100));
  const pityTxt = vault.pityCoins >= PITY_TARGET
    ? "🔥 <b>READY! Next Premier+ Pack = 93+ OVR Walkout!</b>"
    : `<code>${vault.pityCoins.toLocaleString()} / ${PITY_TARGET.toLocaleString()} 🪙</code> (${pct}%)`;

  const cap =
    `🏪 <b>PRIME PITCH · VAULT STORE 2.0</b>\n` +
    `🏟️ <b>${esc(user.club_name)}</b>  ·  🪙 <code>${Number(user.coins || 0).toLocaleString()}</code>  ·  🎒 <code>${saved} Saved</code>\n` +
    `⚡ <b>93+ Coin-Charge Pity:</b> ${pityTxt}\n\n` +
    `<i>Unlimited buys · True OVR-weighted odds · Buy &amp; Keep packs in your Vault anytime!</i>`;

  const kb = {
    inline_keyboard: [
      [
        { text: "⚡ Starter · 400 🪙", callback_data: `cv:ins:${uid}:starter` },
        { text: "🎯 Role Pack · 1,100 🪙", callback_data: `cv:ins:${uid}:role` }
      ],
      [
        { text: "💎 Premier · 2,000 🪙", callback_data: `cv:ins:${uid}:premier` },
        { text: "📦 Mega 3× · 3,800 🪙", callback_data: `cv:ins:${uid}:mega` }
      ],
      [
        { text: "👑 Mythic · 4,800 🪙", callback_data: `cv:ins:${uid}:mythic` },
        { text: "🏆 Pick 1/3 · 6,500 🪙", callback_data: `cv:ins:${uid}:pick3` }
      ],
      [
        { text: `🎒 My Pack Vault (${saved})`, callback_data: `cv:vault:${uid}` },
        { text: "🌟 Daily Flash", callback_data: `cs:daily:${uid}` }
      ],
      [
        { text: "📈 Transfer Market", callback_data: `cs:mkt:${uid}:0` },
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
  const rows = [];

  if (p.mode === "role") {
    rows.push([
      { text: "🏏 Open BAT", callback_data: `cv:bopen:${uid}:role:BAT` },
      { text: "⚾ Open BWL", callback_data: `cv:bopen:${uid}:role:BWL` },
      { text: "⚡ Open AR", callback_data: `cv:bopen:${uid}:role:AR` }
    ]);
  } else {
    rows.push([{ text: `🎁 Buy & Open Now (${p.price.toLocaleString()} 🪙)`, callback_data: `cv:bopen:${uid}:${p.key}` }]);
  }

  rows.push([
    { text: `🎒 Keep ×1 (${p.price.toLocaleString()})`, callback_data: `cv:bkeep:${uid}:${p.key}:1` },
    { text: `🎒 Keep ×3 (${(p.price * 3).toLocaleString()})`, callback_data: `cv:bkeep:${uid}:${p.key}:3` }
  ]);
  if (owned > 0) {
    rows.push([{ text: `🔓 Open From My Vault (×${owned} Owned)`, callback_data: `cv:vault:${uid}` }]);
  }
  rows.push([
    { text: "⬅️ Back to Store", callback_data: `cv:store:${uid}` },
    { text: "🎒 Pack Vault", callback_data: `cv:vault:${uid}` }
  ]);

  const cap =
    `${p.ico} <b>${p.name.toUpperCase()}</b>  ·  🪙 <b>${p.price.toLocaleString()} Coins</b>\n` +
    `💼 Wallet: <code>${Number(user.coins || 0).toLocaleString()} 🪙</code>  ·  🎒 In Vault: <code>×${owned}</code>\n\n` +
    `📊 <b>Drop Rates:</b> <code>${esc(p.oddsTxt)}</code>\n` +
    `⚡ <b>Coin-Charge Pity:</b> ${p.pity ? `<b>YES (+${p.price.toLocaleString()} charge)</b>` : "No (Starter/Role tier)"}\n\n` +
    `<i>Rip immediately for a Portrait Walkout, or stash in your Pack Vault for later!</i>`;

  return { cap, kb: { inline_keyboard: rows } };
}

export function buildPackVaultView(user, vault) {
  const uid = user.user_id;
  const rows = [];
  const lines = [];
  let totalVal = 0;

  for (const k of PACK_ORDER) {
    const qty = Number(vault.packs?.[k] || 0);
    if (qty <= 0) continue;
    const p = VAULT_PACKS[k];
    totalVal += p.price * qty;
    lines.push(`${p.ico} <b>${p.name}</b> × <code>${qty}</code> <i>(${(p.price * qty).toLocaleString()} 🪙 value)</i>`);

    if (p.mode === "role") {
      rows.push([
        { text: `🎯 Open BAT`, callback_data: `cv:vopen:${uid}:role:BAT` },
        { text: `🎯 Open BWL`, callback_data: `cv:vopen:${uid}:role:BWL` },
        { text: `🎯 Open AR`, callback_data: `cv:vopen:${uid}:role:AR` }
      ]);
    } else if (qty >= 3 && p.mode === "single") {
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
    { text: "🛒 Buy More Packs", callback_data: `cv:store:${uid}` },
    { text: "🏟️ Club HQ", callback_data: `hq:hub:${uid}` }
  ]);

  const listTxt = lines.length
    ? lines.join("\n")
    : "<i>Your Pack Vault is empty! Buy packs from /clubshop and tap Keep to hoard them for a GC pack-opening.</i>";

  const cap =
    `🎒 <b>PERSONAL PACK VAULT</b>  ·  🏟️ <b>${esc(user.club_name)}</b>\n` +
    `💎 <b>Total Stash Value:</b> <code>${totalVal.toLocaleString()} 🪙</code>  ·  ⚡ Pity: <code>${vault.pityCoins.toLocaleString()}/${PITY_TARGET.toLocaleString()}</code>\n\n` +
    `${listTxt}`;

  return { cap, kb: { inline_keyboard: rows } };
}

// =========================================================================
// 5. PACK ROLLER & 97–99 OVR GC JACKPOT BROADCAST
// =========================================================================
export async function rollPackContents(env, uid, pack, roleChoice = null, pityCoins = 0) {
  const blocked = await getUserMaxedNames(env, uid);
  const used = new Set();
  const cards = [];
  const roles = pack.mode === "role"
    ? (roleChoice === "BAT" ? ["BAT", "WK"] : roleChoice === "BWL" ? ["BWL"] : ["AR"])
    : null;

  const canPity = Boolean(pack.pity && pityCoins >= PITY_TARGET);
  for (let i = 0; i < pack.count; i++) {
    const forcePity = i === 0 && canPity;
    const tiers = (i === 0 && pack.anchorTiers) ? pack.anchorTiers : pack.tiers;
    const c = rollWeightedCard(tiers, { roles, excludeIds: used, blockedNames: blocked, forcePity });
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
    `🏟️ <b>${esc(clubName)}</b> just ripped <b>${esc(card.name)} (${card.ovr} OVR · ${card.role})</b> from <i>${esc(packName)}</i>!\n` +
    `${psHtml ? `${psHtml}\n` : ""}📊 BAT <code>${card.bat}</code> · BWL <code>${card.bwl}</code> · CLT <code>${card.clutch}</code>`;
  const png = cardPngUrl(origin, `/img/clubshop?v=goat&cid=${encodeURIComponent(card.id)}&club=${encodeURIComponent(clubName)}&t=${Date.now()}`);
  await sendCardPhoto(env, chatId, png, cap, null, cap, replyToId).catch(() => {});
}
// =========================================================================
// 6. PUBLIC COMMAND & CALLBACK HANDLER
// =========================================================================
export async function showPackVault(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureVaultSchema(env);
  const { user } = await ensureClubUser(env, userId, firstName);
  const vault = await getVaultRow(env, userId);
  const v = buildPackVaultView(user, vault);
  const png = cardPngUrl(origin, `/img/clubshop?v=vault&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

async function presentOpenedPack(env, origin, chatId, msgId, uid, clubName, pack, cards, triggeredPity, swapMedia) {
  const pid = randId();
  await env.DB.prepare(
    "INSERT INTO club_pack_pending (id, user_id, pack_key, cards_json, mode, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).bind(pid, uid, pack.key, JSON.stringify(cards.map((c) => c.id)), pack.mode, Date.now()).run();

  const best = [...cards].sort((a, b) => b.ovr - a.ovr)[0];
  if (best && best.ovr >= 97 && pack.mode !== "pick3") {
    await broadcastGoatPull(env, origin, chatId, msgId, clubName, best, pack.name);
  }

  // --- 1-OF-3 PICK MODE ---
  if (pack.mode === "pick3") {
    const lines = cards.map((c, i) => {
      const ps = getCardPlayStyles(c);
      return `<b>${i + 1}. ${esc(c.name)}</b> — <b>${c.ovr} OVR</b> (${c.role} · ${c.nat})${ps.length ? ` · ${ps[0].emoji} ${ps[0].short}${ps[0].suffix}` : ""}`;
    }).join("\n");
    const kb = {
      inline_keyboard: cards.map((c, i) => [
        { text: `✅ Pick #${i + 1}: ${c.name} (${c.ovr} ${c.role})`, callback_data: `cv:ppick:${uid}:${pid}:${i}` }
      ])
    };
    const cap =
      `🏆 <b>${pack.name.toUpperCase()}</b>${triggeredPity ? "  ⚡ <i>93+ PITY!</i>" : ""}\n` +
      `Choose <b>1 Tradeable Star</b> to sign to <b>${esc(clubName)}</b>:\n\n${lines}`;
    return swapMedia(`/img/clubshop?v=pick3&pid=${encodeURIComponent(pid)}&t=${Date.now()}`, cap, kb);
  }

  // --- BUNDLE / TURBO MULTI-CARD MODE ---
  if (cards.length > 1) {
    const totalSell = cards.reduce((s, c) => s + quickSellByOvr(c.ovr), 0);
    const listTxt = cards
      .sort((a, b) => b.ovr - a.ovr)
      .map((c) => `• <b>${esc(c.name)}</b> — <b>${c.ovr} OVR</b> (${c.role})`)
      .join("\n");
    const cap =
      `${pack.ico} <b>${pack.name.toUpperCase()} (${cards.length} CARDS)</b>${triggeredPity ? "  ⚡ <i>93+ PITY!</i>" : ""}\n\n` +
      `${listTxt}\n\n<i>Highlight card shown above · Duplicates auto-upgrade (+1 OVR)!</i>`;
    const kb = {
      inline_keyboard: [
        [{ text: `✅ Sign / Upgrade All ${cards.length}`, callback_data: `cv:pkeep:${uid}:${pid}` }],
        [{ text: `🪙 Quick-Sell All (+${totalSell.toLocaleString()})`, callback_data: `cv:psell:${uid}:${pid}` }]
      ]
    };
    return swapMedia(`/img/clubshop?v=reveal&cid=${encodeURIComponent(best.id)}&club=${encodeURIComponent(clubName)}&t=${Date.now()}`, cap, kb);
  }

  // --- SINGLE PORTRAIT 4:5 CARD REVEAL ---
  const c = cards[0];
  const dup = await findOwnedByName(env, uid, c.name);
  const qs = quickSellByOvr(c.ovr);
  const psHtml = formatPlayStylesHtml(c);
  const keepLbl = dup
    ? (c.ovr > dup.card.ovr ? `⬆️ Promote to ${c.ovr} OVR` : "⚡ Upgrade (+1 OVR)")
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
  return swapMedia(`/img/clubshop?v=reveal&cid=${encodeURIComponent(c.id)}&club=${encodeURIComponent(clubName)}&t=${Date.now()}`, cap, kb);
}

export async function handleClubVaultCallback(env, origin, cb) {
  await ensureVaultSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const ownerId = parts[2];
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;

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
    await toast("🏪 Vault Store 2.0");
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
    const vault = await getVaultRow(env, uid);
    await toast("🎒 Personal Pack Vault");
    const v = buildPackVaultView(user, vault);
    return swapMedia(`/img/clubshop?v=vault&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  // --- BUY & KEEP IN VAULT (x1 or x3) ---
  if (act === "bkeep") {
    const pKey = parts[3], qty = Math.max(1, Math.min(5, parseInt(parts[4] || "1", 10)));
    const pack = VAULT_PACKS[pKey];
    if (!pack) return toast("Unknown pack!", true);
    const cost = pack.price * qty;
    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?")
      .bind(cost, uid, cost).run();
    if (!pay.meta?.changes) return toast(`Need ${cost.toLocaleString()} 🪙! You have ${Number(user.coins || 0).toLocaleString()} 🪙.`, true);

    await addPackToVault(env, uid, pKey, qty);
    const updatedUser = { ...user, coins: Number(user.coins || 0) - cost };
    const vault = await getVaultRow(env, uid);
    await toast(`🎒 Stashed ${qty}× ${pack.short} in your Pack Vault!`);
    const v = buildPackInspectView(updatedUser, vault, pKey);
    return tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb });
  }

  // --- BUY & OPEN IMMEDIATELY ---
  if (act === "bopen") {
    const pKey = parts[3], roleChoice = parts[4] || null;
    const pack = VAULT_PACKS[pKey];
    if (!pack) return toast("Unknown pack!", true);
    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?")
      .bind(pack.price, uid, pack.price).run();
    if (!pay.meta?.changes) return toast(`Need ${pack.price.toLocaleString()} 🪙!`, true);

    const vault = await getVaultRow(env, uid);
    const { cards, triggeredPity, nextPity } = await rollPackContents(env, uid, pack, roleChoice, vault.pityCoins);
    if (nextPity !== vault.pityCoins) await saveVaultRow(env, uid, vault.packs, nextPity);
    await toast(`🎁 Ripping ${pack.name}...`);
    return presentOpenedPack(env, origin, chatId, msgId, uid, user.club_name, pack, cards, triggeredPity, swapMedia);
  }

  // --- OPEN 1 OR TURBO OPEN FROM PERSONAL PACK VAULT ---
  if (act === "vopen" || act === "vturbo") {
    const pKey = parts[3], arg = parts[4] || "1";
    const pack = VAULT_PACKS[pKey];
    if (!pack) return toast("Unknown pack!", true);
    const vault = await getVaultRow(env, uid);
    const owned = Number(vault.packs?.[pKey] || 0);
    const qty = act === "vturbo" ? Math.min(owned, Math.max(2, Math.min(5, parseInt(arg, 10) || 3))) : 1;
    if (owned < qty || qty < 1) return toast("Not enough packs in Vault!", true);

    vault.packs[pKey] = owned - qty;
    let curPity = vault.pityCoins, anyPity = false;
    const allCards = [];
    const roleChoice = pack.mode === "role" ? arg : null;
    for (let i = 0; i < qty; i++) {
      const r = await rollPackContents(env, uid, pack, roleChoice, curPity);
      allCards.push(...r.cards);
      if (r.triggeredPity) anyPity = true;
      curPity = r.nextPity;
    }
    await saveVaultRow(env, uid, vault.packs, curPity);
    await toast(qty > 1 ? `⚡ Turbo Ripping ${qty}× ${pack.short}!` : `🎁 Opening ${pack.name}...`);
    return presentOpenedPack(env, origin, chatId, msgId, uid, user.club_name, pack, allCards, anyPity, swapMedia);
  }

  // --- CLAIM 1-OF-3 PICK, SIGN ALL, OR QUICK-SELL ---
  if (act === "ppick" || act === "pkeep" || act === "psell") {
    const pid = parts[3];
    const row = await env.DB.prepare("SELECT * FROM club_pack_pending WHERE id = ? AND user_id = ?").bind(pid, uid).first();
    if (!row) return toast("Already claimed!", true);
    const del = await env.DB.prepare("DELETE FROM club_pack_pending WHERE id = ? AND user_id = ?").bind(pid, uid).run();
    if (!del.meta?.changes) return toast("Already processed!");

    const pack = VAULT_PACKS[row.pack_key] || VAULT_PACKS.starter;
    const cids = JSON.parse(row.cards_json || "[]");
    const cards = cids.map((id) => getCardById(id, 0)).filter(Boolean);
    const backKb = {
      inline_keyboard: [[
        { text: "🛒 Store", callback_data: `cv:store:${uid}` },
        { text: "🎒 Pack Vault", callback_data: `cv:vault:${uid}` },
        { text: "🏟️ Bench", callback_data: `cb:bench:${uid}:0` }
      ]]
    };

    if (act === "psell") {
      const total = cards.reduce((s, c) => s + quickSellByOvr(c.ovr), 0);
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(total, uid).run();
      await toast(`🪙 Quick-sold for +${total.toLocaleString()} Coins!`);
      return tg(env, "editMessageCaption", {
        chat_id: chatId, message_id: msgId, parse_mode: "HTML", reply_markup: backKb,
        caption: `🪙 <b>QUICK-SOLD FOR +${total.toLocaleString()} PITCH COINS!</b>\n<i>Coins credited straight to ${esc(user.club_name)}.</i>`
      });
    }

    const targets = act === "ppick" ? [cards[parseInt(parts[4] || "0", 10)] || cards[0]] : cards;
    const summary = [];
    for (const c of targets) {
      const g = await grantVaultCard(env, uid, c.id);
      if (act === "ppick" && c.ovr >= 97) await broadcastGoatPull(env, origin, chatId, msgId, user.club_name, c, pack.name);
      summary.push(
        g.status === "promoted" ? `⬆️ <b>${esc(c.name)}</b> promoted to <b>${g.card.ovr} OVR</b>`
          : g.status === "upgraded" ? `⚡ <b>${esc(g.card.name)}</b> upgraded to <b>+${g.upg}</b>`
            : g.status === "maxed" ? `🪙 <b>${esc(c.name)}</b> maxed (+${g.refund} 🪙)`
              : `✅ <b>${esc(c.name)}</b> (${c.ovr} OVR) signed to Bench`
      );
    }
    await toast(act === "ppick" ? `🏆 Claimed ${targets[0]?.name}!` : `✅ Signed ${targets.length} card(s)!`);
    if (act === "ppick" && targets[0]) {
      return swapMedia(
        `/img/clubshop?v=reveal&cid=${encodeURIComponent(targets[0].id)}&club=${encodeURIComponent(user.club_name)}&t=${Date.now()}`,
        `🏆 <b>GALACTICO PICK CLAIMED!</b>\n${summary.join("\n")}`, backKb
      );
    }
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML", reply_markup: backKb,
      caption: `✅ <b>SQUAD UPDATED!</b>\n\n${summary.join("\n")}`
    });
  }

  return toast("Done");
}
// =========================================================================
// 7. MOBILE-FIRST SVG RENDERER (1:1 SQUARE HUBS · 4:5 PORTRAIT REVEALS)
// =========================================================================
export async function renderClubVaultSvg(env, sp) {
  await ensureVaultSchema(env);
  const v = sp.get("v") || "shop";
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  // --- 1. PORTRAIT 4:5 WALKOUT & 97-99 GOAT JACKPOT REVEAL (800 x 1000) ---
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

      <text x="400" y="924" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="3" fill="#94A3B8">PRIME PITCH  ·  ECONOMY 2.0</text>
    </svg>`;
  }

  // --- 2. 1:1 GALACTICO 1-OF-3 PICK BOARD (960 x 960) ---
  if (v === "pick3") {
    const pid = sp.get("pid") || "";
    const row = await env.DB.prepare("SELECT cards_json FROM club_pack_pending WHERE id = ?").bind(pid).first();
    const ids = row ? JSON.parse(row.cards_json || "[]") : [];
    const items = ids.slice(0, 3).map((id) => getCardById(id, 0)).filter(Boolean);
    const [bgUri, ...photos] = await Promise.all([
      fetchGitHubAsset("assets/shop/walkout_elite.jpg"),
      ...items.map((c) => fetchPlayerPhoto(c.name).catch(() => null))
    ]);

    let defs = "", cardsSvg = "";
    items.forEach((c, i) => {
      const t = getCardTheme(c.ovr, false);
      const y = 178 + i * 246;
      defs += `<clipPath id="pk${i}"><rect x="66" y="${y + 20}" width="160" height="184" rx="18"/></clipPath>`;
      cardsSvg += `
        <rect x="44" y="${y}" width="872" height="224" rx="22" fill="#070B14" fill-opacity="0.93" stroke="${c.ovr >= 97 ? "#FDE047" : t.border1}" stroke-width="${c.ovr >= 97 ? 3 : 2}"/>
        <g clip-path="url(#pk${i})">
          ${photos[i] ? `<image href="${photos[i]}" x="66" y="${y + 20}" width="160" height="184" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="66" y="${y + 20}" width="160" height="184" fill="${t.bg2}"/><text x="146" y="${y + 128}" text-anchor="middle" font-family="${FONT}" font-size="48" font-weight="900" fill="${t.accent}">${esc(initialsOf(c.name))}</text>`}
        </g>
        <text x="254" y="${y + 52}" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="2" fill="#FDE047">PICK #${i + 1}  ·  ${esc(c.role)}  ·  ${esc(String(c.nat || "INT").toUpperCase())}</text>
        <text x="254" y="${y + 102}" font-family="${FONT}" font-size="34" font-weight="900" fill="#FFFFFF">${esc(c.name.toUpperCase().slice(0, 18))}</text>
        <text x="254" y="${y + 150}" font-family="${FONT}" font-size="22" font-weight="800" fill="#CBD5E1">BAT ${c.bat}   ·   BWL ${c.bwl}   ·   CLT ${c.clutch}</text>
        <text x="254" y="${y + 190}" font-family="${FONT}" font-size="16" font-weight="900" fill="#34D399">TRADEABLE ON /CLUBMARKET</text>
        <rect x="756" y="${y + 42}" width="132" height="140" rx="20" fill="${t.pillBg}" stroke="${t.accent}" stroke-width="2.2"/>
        <text x="822" y="${y + 114}" text-anchor="middle" font-family="${FONT}" font-size="56" font-weight="900" fill="${t.accent}">${c.ovr}</text>
        <text x="822" y="${y + 156}" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FFFFFF">OVR</text>`;
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
      <defs>${defs}</defs>
      <rect width="960" height="960" fill="#050811"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="960" height="960" fill="#04070F" fill-opacity="0.65"/>
      <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.6" stroke-width="2"/>
      <text x="480" y="76" text-anchor="middle" font-family="${FONT}" font-size="17" font-weight="900" letter-spacing="3.5" fill="#FDE047">GALACTICO 1-OF-3 PICK VAULT</text>
      <text x="480" y="132" text-anchor="middle" font-family="${FONT}" font-size="42" font-weight="900" fill="#FFFFFF">CHOOSE YOUR STAR</text>
      ${cardsSvg}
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

  // --- 3. 1:1 PERSONAL PACK VAULT (960 x 960) ---
  if (v === "vault") {
    const bgUri = await fetchGitHubAsset("assets/shop/pack_vault.jpg");
    const ownedList = PACK_ORDER.filter((k) => Number(vault.packs?.[k] || 0) > 0);
    const tiles = ownedList.length
      ? ownedList.map((k, i) => {
          const p = VAULT_PACKS[k], qty = vault.packs[k];
          const x = 44 + (i % 2) * 448, y = 216 + Math.floor(i / 2) * 218;
          return `
            <rect x="${x}" y="${y}" width="424" height="196" rx="22" fill="#070B14" fill-opacity="0.92" stroke="${p.col}" stroke-width="2.2"/>
            <rect x="${x + 1}" y="${y + 1}" width="422" height="7" rx="3" fill="${p.col}"/>
            <text x="${x + 26}" y="${y + 58}" font-family="${FONT}" font-size="26" font-weight="900" fill="#FFFFFF">${esc(p.name.toUpperCase())}</text>
            <text x="${x + 26}" y="${y + 92}" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">${esc(p.tag)}</text>
            <text x="${x + 26}" y="${y + 162}" font-family="${FONT}" font-size="20" font-weight="900" fill="#FDE047">${(p.price * qty).toLocaleString()} COINS VALUE</text>
            <rect x="${x + 312}" y="${y + 114}" width="88" height="58" rx="14" fill="#0F172A" stroke="${p.col}" stroke-width="1.8"/>
            <text x="${x + 356}" y="${y + 153}" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="${p.col}">×${qty}</text>`;
        }).join("")
      : `<rect x="44" y="340" width="872" height="220" rx="24" fill="#070B14" fill-opacity="0.92" stroke="#334155" stroke-width="2"/>
         <text x="480" y="438" text-anchor="middle" font-family="${FONT}" font-size="32" font-weight="900" fill="#FFFFFF">YOUR PACK VAULT IS EMPTY</text>
         <text x="480" y="486" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="800" fill="#94A3B8">BUY PACKS IN /CLUBSHOP AND TAP KEEP TO HOARD FOR LATER</text>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
      <rect width="960" height="960" fill="#050811"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="960" height="960" fill="#04070F" fill-opacity="0.68"/>
      <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="#34D399" stroke-opacity="0.55" stroke-width="2"/>
      <text x="48" y="76" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="3.2" fill="#34D399">PERSONAL PACK VAULT  ·  ${esc(club)}</text>
      <text x="48" y="132" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">${saved} SAVED PACK${saved === 1 ? "" : "S"}</text>
      <text x="48" y="172" font-family="${FONT}" font-size="18" font-weight="800" fill="#CBD5E1">WALLET: ${coins.toLocaleString()} COINS  ·  OPEN 1 OR TURBO ×5 ANYTIME</text>
      ${tiles}
    </svg>`;
  }

  // --- 4. 1:1 VAULT STORE 2.0 HUB (960 x 960 · 2x3 PACK GRID) ---
  const bgUri = await fetchGitHubAsset("assets/shop/shop_store.jpg");
  const pityW = Math.round((872 * Math.min(vault.pityCoins, PITY_TARGET)) / PITY_TARGET);
  const grid = PACK_ORDER.map((k, i) => {
    const p = VAULT_PACKS[k], owned = Number(vault.packs?.[k] || 0);
    const x = 44 + (i % 2) * 448, y = 264 + Math.floor(i / 2) * 218;
    return `
      <rect x="${x}" y="${y}" width="424" height="196" rx="22" fill="#070B14" fill-opacity="0.92" stroke="${p.col}" stroke-width="2"/>
      <rect x="${x + 1}" y="${y + 1}" width="422" height="6" rx="3" fill="${p.col}"/>
      <text x="${x + 24}" y="${y + 52}" font-family="${FONT}" font-size="26" font-weight="900" fill="#FFFFFF">${esc(p.name.toUpperCase())}</text>
      <text x="${x + 24}" y="${y + 84}" font-family="${FONT}" font-size="13.5" font-weight="800" fill="${p.col}">${esc(p.tag)}</text>
      ${owned > 0 ? `<text x="${x + 24}" y="${y + 114}" font-family="${FONT}" font-size="14" font-weight="900" fill="#34D399">IN VAULT: ×${owned}</text>` : ""}
      <rect x="${x + 24}" y="${y + 130}" width="184" height="46" rx="12" fill="${p.col}"/>
      <text x="${x + 116}" y="${y + 161}" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#050811">${p.price.toLocaleString()} COINS</text>
      <text x="${x + 398}" y="${y + 160}" text-anchor="end" font-family="${FONT}" font-size="14" font-weight="900" fill="#94A3B8">${p.pity ? "⚡ PITY +93" : "UNLIMITED"}</text>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="960" viewBox="0 0 960 960">
    <rect width="960" height="960" fill="#050811"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="960" height="960" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="960" height="960" fill="#04070F" fill-opacity="0.68"/>
    <rect x="20" y="20" width="920" height="920" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.55" stroke-width="2"/>
    <text x="48" y="74" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="3.5" fill="#FDE047">PRIME PITCH  ·  ECONOMY 2.0</text>
    <text x="48" y="128" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">CLUB VAULT STORE</text>
    <text x="912" y="96" text-anchor="end" font-family="${FONT}" font-size="26" font-weight="900" fill="#FDE047">${coins.toLocaleString()} COINS</text>
    <text x="912" y="130" text-anchor="end" font-family="${FONT}" font-size="16" font-weight="900" fill="#34D399">${saved} PACKS IN VAULT</text>

    <rect x="44" y="160" width="872" height="78" rx="16" fill="#080D18" fill-opacity="0.94" stroke="#334155"/>
    <text x="64" y="190" font-family="${FONT}" font-size="14" font-weight="900" fill="#CBD5E1">93+ COIN-CHARGE PITY (PREMIER / MEGA / MYTHIC / PICK)</text>
    <text x="896" y="190" text-anchor="end" font-family="${FONT}" font-size="15" font-weight="900" fill="#FDE047">${vault.pityCoins.toLocaleString()} / ${PITY_TARGET.toLocaleString()}</text>
    <rect x="64" y="206" width="832" height="14" rx="7" fill="#1E293B"/>
    <rect x="64" y="206" width="${Math.min(832, pityW)}" height="14" rx="7" fill="#FACC15"/>

    ${grid}
  </svg>`;
}
