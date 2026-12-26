import { tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { ensureClubUser } from "./club.js";
import {
  CLUB_VAULT_SQLS,
  ensureVaultSchema,
  getVaultRow,
  buildShopStoreView,
  showPackVault,
  handleClubVaultCallback,
  renderClubVaultSvg,
  addPackToVault
} from "./club_vault.js";
import {
  CLUB_MARKET_SQLS,
  ensureMarketSchema,
  showClubMarket,
  startClubTrade,
  handleTradeCustomReply,
  handleClubMarketCallback,
  renderClubMarketSvg
} from "./club_market.js";

export const CLUB_SHOP_SQLS = [...CLUB_VAULT_SQLS, ...CLUB_MARKET_SQLS];

export {
  showPackVault,
  handleClubVaultCallback,
  addPackToVault,
  showClubMarket,
  startClubTrade,
  handleTradeCustomReply
};

export async function showClubShop(env, origin, chatId, userId, firstName, replyToId = null) {
  await Promise.all([ensureVaultSchema(env), ensureMarketSchema(env)]);
  const { user } = await ensureClubUser(env, userId, firstName);
  const vault = await getVaultRow(env, userId);
  const v = buildShopStoreView(user, vault);
  const png = cardPngUrl(origin, `/img/clubshop?v=shop&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function handleClubShopCallback(env, origin, cb) {
  const data = cb.data || "";
  if (data.startsWith("cv:")) return handleClubVaultCallback(env, origin, cb);

  const parts = data.split(":");
  const act = parts[1];

  // Redirect legacy /clubshop & HQ "cs:tab:..." buttons cleanly to Vault Store 2.0
  if (act === "tab") {
    const uid = String(cb.from.id);
    if (uid !== parts[2]) {
      return tg(env, "answerCallbackQuery", {
        callback_query_id: cb.id, text: "Type /clubshop to open your own Vault Store!", show_alert: true
      });
    }
    await ensureVaultSchema(env);
    const { user } = await ensureClubUser(env, uid, cb.from.first_name || "Manager");
    const vault = await getVaultRow(env, uid);
    const v = buildShopStoreView(user, vault);
    await tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "🏪 Vault Store 2.0" });
    return tg(env, "editMessageMedia", {
      chat_id: cb.message.chat.id,
      message_id: cb.message.message_id,
      media: { type: "photo", media: cardPngUrl(origin, `/img/clubshop?v=shop&user=${encodeURIComponent(uid)}&t=${Date.now()}`), caption: v.cap, parse_mode: "HTML" },
      reply_markup: v.kb
    });
  }

  if (["buy", "odds", "pkeep", "psell"].includes(act)) {
    return tg(env, "answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "🏪 Store upgraded to Economy 2.0! Send /clubshop to open the new Vault Store.",
      show_alert: true
    });
  }

  return handleClubMarketCallback(env, origin, cb);
}

export async function renderClubShopSvg(env, params) {
  const v = params.get("v") || "shop";
  if (["market", "daily", "deal", "trade"].includes(v)) {
    return renderClubMarketSvg(env, params);
  }
  return renderClubVaultSvg(env, params);
}
import { getCardById } from "./club_pool.js";
import { normName } from "./club_vault.js";

export async function sanitizeUserXi(env, userId) {
  const uid = String(userId);
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot > 0 ORDER BY xi_slot ASC, upgrade DESC, uid ASC"
  ).bind(uid).all();
  const seenNames = new Set(), seenSlots = new Set();
  const demote = [];
  for (const r of res.results || []) {
    const c = getCardById(r.card_id, r.upgrade || 0);
    const nm = c ? normName(c.name) : `id:${r.card_id}`;
    if (seenNames.has(nm) || seenSlots.has(r.xi_slot) || r.xi_slot > 11) {
      demote.push(r.uid);
    } else {
      seenNames.add(nm);
      seenSlots.add(r.xi_slot);
    }
  }
  for (const id of demote) {
    await env.DB.prepare("UPDATE club_cards SET xi_slot = 0 WHERE uid = ?").bind(id).run();
  }
  return demote.length;
}

export async function sanitizeAllClubsXi(env) {
  const res = await env.DB.prepare("SELECT DISTINCT user_id FROM club_cards WHERE xi_slot > 0").all();
  let fixed = 0;
  for (const r of res.results || []) {
    fixed += await sanitizeUserXi(env, r.user_id);
  }
  return { users: (res.results || []).length, fixed };
}
