import { PLAYERS, esc, randId, norm, tg, cardPngUrl, sendCardPhoto, recordWin, MODE_STATS_SQL } from "./data.js";
import { renderJourneySvg } from "./cards.js";
import { renderProfileCardSvg, renderRankingsCardSvg, buildRankingsCaption, rankingsKeyboard } from "./stats_ui.js";
import { startHilo, handleHiloCallback, endHilo, renderHiloSvg, HILO_TABLE_SQL, bindPhotoEnv, saveCustomPhoto, deleteCustomPhoto } from "./hilo.js";
import { startClash, nextClashBall, handleClashCallback, endClash, renderClashSvg, CLASH_TABLE_SQL, CLASH_HIST_SQL } from "./clash.js";
import { CLUB_SQLS, CLUB_MIGRATIONS, showClubHub, claimDaily, runScout, showXiCard, showBench, autoSetXi, renameClub, clubHelpText, handleClubCallback, renderClubCardSvg, renderClubXiSvg, renderClubHubSvg, showClubCareer, renderClubStatsSvg } from "./club.js";
import { CLUB_MATCH_SQLS, startClubMatch, resumeClubMatch, forfeitClubMatch, handleClubMatchCallback, renderMilestoneSvg, renderMatchHudSvg } from "./club_match.js";
import { CLUB_SHOP_SQLS, showClubShop, showClubMarket, showPackVault, startClubTrade, handleClubShopCallback, handleClubVaultCallback, renderClubShopSvg, sanitizeUserXi, sanitizeAllClubsXi, handleTradeCustomReply } from "./club_shop.js";
import { PAUC_SQLS, startPAuction, handlePAucJoinCmd, handlePAucSubCmd, endPAuction, showPAucPurse, showPAucSquad, showPAucStats, showPAucLb, handlePAucCallback, handlePAucTick, renderPAucSvg } from "./p_auction.js";
import { CLUB_TARGET_SQLS, showClubTarget, handleClubTargetCallback, renderClubTargetSvg } from "./club_target.js";
import { CLUB_QUEST_SQLS, showClubQuests, handleClubQuestCallback, renderClubQuestsSvg } from "./club_quests.js";
import { CLUB_TOUR_SQLS, showClubTour, handleClubTourCallback, renderClubTourSvg } from "./club_tour.js";
import { CLUB_EVO_SQLS, showClubEvo, handleClubEvoCallback, renderClubEvoSvg } from "./club_evo.js";
import { CLUB_FORGE_SQLS, showClubForge, handleClubForgeCallback, renderClubForgeSvg } from "./club_forge.js";
import { CLUB_TOUR_PROGRESS_SQLS, showClubHQ, handleClubHqCallback, renderClubHqSvg } from "./club_hq.js";
import { CLUB_POOL, unpackCard } from "./club_pool.js";
import { showTourStats, showTourGlobal, handleTourGlobalCallback, renderMilestoneSvg as renderTourMilestoneSvg, renderTourGlobalSvg } from "./club_tour_global.js";
import { CLUB_DUEL_SQLS, showDuelChallenge, showDuelRank, handleClubDuelCallback, renderClubDuelSvg } from "./club_duel.js";
import { showClubLoan, handleClubLoanCallback, renderClubLoanSvg, tickLoans } from "./club_loan.js";
import {
  trackBotGroup,
  broadcastAuctionAnnounce,
  startAuctionRun,
  handleAuctionCallback,
  tickAuction,
} from "./club_auction.js";
const HINT_WAIT_MS = 15000;
const REVEAL_WAIT_MS = 45000;
const MAINTENANCE = false;
const ADMIN_ID = "8831430700";
const BOT_USERNAME = "primepitch_bot";
const BOT_CMDS = new Set([
  "/start", "/pitch", "/journey", "/endjourney", "/hilo", "/endhilo",
  "/clash", "/endclash", "/nextball", "/pcard", "/ptable",
  "/club", "/daily", "/scout", "/xi", "/bench", "/autoset", "/rename",
  "/clubstats", "/clubhelp", "/play", "/resume", "/forfeit",
  "/clubshop", "/clubmarket", "/clubtrade", "/clubtarget", "/clubquests",
  "/clubtour", "/clubevo", "/clubforge",
  "/pauc", "/paucjoin", "/paucsub", "/endpauc", "/ppurse", "/psquad", "/paucstats", "/pauclb",
]);


function editDist(a, b) {
  const m = a.length, n = b.length;
  const dp = Array.from({ length: m + 1 }, (_, i) => [i]);
  for (let j = 1; j <= n; j++) dp[0][j] = j;
  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return dp[m][n];
}

function isPlayerMatch(rawText, player) {
  const guess = norm(rawText);
  if (!guess || guess.length < 2) return false;

  const fullName = norm(player.name);
  const candidates = new Set([fullName, ...player.aliases.map(norm)]);

  for (const part of fullName.split(" ")) {
    if (part.length >= 4) candidates.add(part);
  }

  if (candidates.has(guess)) return true;

  if (guess.length < 5) return false;
  for (const cand of candidates) {
    if (cand.length < 5) continue;
    const maxLen = Math.max(guess.length, cand.length);
    const maxTypos = maxLen >= 13 ? 3 : maxLen >= 7 ? 2 : 1;
    if (Math.abs(guess.length - cand.length) <= maxTypos && editDist(guess, cand) <= maxTypos) {
      return true;
    }
  }
  return false;
}

async function isChatAdmin(env, chatId, userId) {
  const res = await tg(env, "getChatMember", { chat_id: chatId, user_id: userId });
  return ["administrator", "creator"].includes(res?.result?.status);
}

async function pickPlayer(env, chatId) {
  const hist = await env.DB.prepare("SELECT recent_json FROM journey_history WHERE chat_id = ?").bind(chatId).first();
  let recent = [];
  try { recent = hist ? JSON.parse(hist.recent_json) : []; } catch { recent = []; }

  const pool = [];
  for (let i = 0; i < PLAYERS.length; i++) if (!recent.includes(i)) pool.push(i);
  const idx = pool.length ? pool[Math.floor(Math.random() * pool.length)] : Math.floor(Math.random() * PLAYERS.length);

  recent.push(idx);
  const keep = Math.max(1, PLAYERS.length - 10);
  if (recent.length > keep) recent = recent.slice(-keep);
  await env.DB.prepare("INSERT OR REPLACE INTO journey_history (chat_id, recent_json) VALUES (?, ?)").bind(chatId, JSON.stringify(recent)).run();
  return idx;
}

async function startJourney(env, origin, chatId, replyToId = null) {
  const existing = await env.DB.prepare("SELECT * FROM journey_games WHERE chat_id = ?").bind(chatId).first();
  if (existing) {
    if (Date.now() - existing.started_at > 5 * 60 * 1000) {
      await env.DB.prepare("DELETE FROM journey_games WHERE chat_id = ? AND round_id = ?").bind(chatId, existing.round_id).run();
    } else {
      return existing;
    }
  }

  const idx = await pickPlayer(env, chatId);
  const p = PLAYERS[idx];
  const roundId = randId();

  const ins = await env.DB.prepare(
    "INSERT OR IGNORE INTO journey_games (chat_id, round_id, player_idx, hint_used, started_at) VALUES (?, ?, ?, 0, ?)"
  ).bind(chatId, roundId, idx, Date.now()).run();
  if (!ins.meta || ins.meta.changes !== 1) {
    return await env.DB.prepare("SELECT * FROM journey_games WHERE chat_id = ?").bind(chatId).first();
  }

  const png = cardPngUrl(origin, `/img/journey?idx=${idx}&v=5`);
  const kb = { inline_keyboard: [[
    { text: "💡 Hint (15s)", callback_data: `jh:${roundId}` },
    { text: "🏳️ Reveal (45s)", callback_data: `jr:${roundId}` }
  ]] };
  const textPath = p.path.map(([t, y]) => `<b>${t}</b> (${y})`).join(" ➔ ");
  const fallback = `🏏 <b>PRIME PITCH • IPL JOURNEY</b> [${p.diff}]\n<blockquote>${textPath}</blockquote>\n💬 Type the player's name!`;

  await sendCardPhoto(env, chatId, png, `💬 <b>Guess the player!</b> Timer started...`, kb, fallback, replyToId, true);
  return null;
}

async function handleSetup(env, origin) {
  if (!env.BOT_TOKEN) return new Response("❌ Missing BOT_TOKEN secret!", { status: 400 });
  if (!env.DB) return new Response("❌ Missing DB binding!", { status: 400 });

  await env.DB.batch([
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS group_stats (
      chat_id TEXT, user_id TEXT, name TEXT, points INTEGER DEFAULT 0, solved INTEGER DEFAULT 0,
      fastest_ms INTEGER DEFAULT 0, total_ms INTEGER DEFAULT 0, best_streak INTEGER DEFAULT 0,
      updated_at INTEGER, PRIMARY KEY (chat_id, user_id)
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS global_stats (
      user_id TEXT PRIMARY KEY, name TEXT, points INTEGER DEFAULT 0, solved INTEGER DEFAULT 0,
      fastest_ms INTEGER DEFAULT 0, total_ms INTEGER DEFAULT 0, best_streak INTEGER DEFAULT 0,
      updated_at INTEGER
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS journey_games (
      chat_id TEXT PRIMARY KEY, round_id TEXT, player_idx INTEGER, hint_used INTEGER DEFAULT 0, started_at INTEGER
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS journey_history (
      chat_id TEXT PRIMARY KEY, recent_json TEXT DEFAULT '[]', last_winner_id TEXT, streak INTEGER DEFAULT 0
    )`),
    env.DB.prepare(HILO_TABLE_SQL),
    env.DB.prepare(CLASH_TABLE_SQL),
    env.DB.prepare(CLASH_HIST_SQL),
    env.DB.prepare(CLASH_HIST_SQL),
    env.DB.prepare(MODE_STATS_SQL),
...CLUB_SQLS.map((q) => env.DB.prepare(q)),
    ...CLUB_MATCH_SQLS.map((q) => env.DB.prepare(q)),
    ...CLUB_SHOP_SQLS.map((q) => env.DB.prepare(q)),
    ...CLUB_TARGET_SQLS.map((q) => env.DB.prepare(q)),
          ...CLUB_QUEST_SQLS.map((q) => env.DB.prepare(q)),
     ...CLUB_TOUR_SQLS.map((q) => env.DB.prepare(q)),
          ...CLUB_EVO_SQLS.map((q) => env.DB.prepare(q)),
    ...PAUC_SQLS.map((q) => env.DB.prepare(q)),
     ...CLUB_FORGE_SQLS.map((q) => env.DB.prepare(q)),
          ...CLUB_TOUR_PROGRESS_SQLS.map((q) => env.DB.prepare(q)),
          ...CLUB_DUEL_SQLS.map((q) => env.DB.prepare(q))
  ]);
  await sanitizeAllClubsXi(env);
  const wh = await tg(env, "setWebhook", { url: `${origin}/webhook`, allowed_updates: ["message", "callback_query"] });
  await tg(env, "setMyCommands", {
        commands: [
      { command: "club", description: "Open Cricket Club Hub & wallet" },
      { command: "play", description: "Start 1v1 Tactical Club match" },
      { command: "clubshop", description: "Vault Packs & 24h Daily Desk" },
      { command: "clubmarket", description: "Live Transfer Market" },
      { command: "clubtrade", description: "Reply to trade bench players" },
        { command: "clubtarget", description: "Lock & grind a specific target player" },
                { command: "clubquests", description: "Daily & Weekly missions + capped packs" },
           { command: "clubtour", description: "World XI Tour — Solo vs Iconic AI" },
                { command: "clubevo", description: "Evolve a 75-84 OVR card by +5 OVR" },
           { command: "clubforge", description: "Forge 3-6 bench cards into higher OVR stars" },
      { command: "xi", description: "View Playing XI & reorder order" },
      { command: "bench", description: "Swap bench players or release" },
      { command: "scout", description: "Free random player every hour" },
      { command: "daily", description: "Claim 24h streak Pitch Coins" },
      { command: "autoset", description: "Auto-pick strongest balanced XI" },
      { command: "rename", description: "Rename your Cricket Club" },
      { command: "clubstats", description: "Club & player visual career stats" },
      { command: "resume", description: "Repost active Club match" },
      { command: "forfeit", description: "End active Club match" },
      { command: "clubhelp", description: "All Cricket Club commands" },
      { command: "journey", description: "Play IPL Journey visual quiz" },
      { command: "hilo", description: "Play Higher or Lower showdown" },
      { command: "clash", description: "Start 10-ball Team Clash" },
      { command: "pcard", description: "View your Arena stat card" },
      { command: "ptable", description: "Group & Worldwide leaderboard" },
      { command: "pitch", description: "Arena commands & scoring guide" }
    ]
  });

  return new Response(`✅ PRIME PITCH (Journey + Higher or Lower) is LIVE!\n\nJourney Players: ${PLAYERS.length}\nWebhook: ${JSON.stringify(wh)}`, {
    headers: { "Content-Type": "text/plain; charset=utf-8" }
  });
}

async function handleMessage(env, origin, msg) {
  if (!msg.text || !msg.from || msg.from.is_bot) return;
    await trackBotGroup(env.DB, msg.chat);
  const chatId = String(msg.chat.id);
  const userId = String(msg.from.id);
  const name = msg.from.first_name || "Player";
  const text = msg.text.trim();
  const [cmd, targetBot] = text.startsWith("/") ? text.split(/\s+/)[0].toLowerCase().split("@") : ["", ""];
  if (targetBot && targetBot !== BOT_USERNAME) return;
  if (MAINTENANCE && userId !== ADMIN_ID && BOT_CMDS.has(cmd)) {
    return tg(env, "sendMessage", {
      chat_id: chatId,
      reply_to_message_id: msg.message_id,
      parse_mode: "HTML",
      text: "🛠️ <b>PRIME PITCH · SCHEDULED MAINTENANCE</b>\n\nWe're rolling out economy upgrades, squad balance fixes, and new quest missions. All clubs, cards, and coins remain completely safe.\n\n⏳ <i>Back online shortly. Thank you for your patience.</i>"
    });
    }
  
    if (cmd === "/start" || cmd === "/help") {
    const startText =
      `🏏 <b>PRIME PITCH</b>  ·  <i>ULTIMATE CRICKET ARENA</i>\n` +
      `<i>Build a 99 OVR dream XI, rip Vault packs, conquer World Tours, and battle friends in live cricket trivia.</i>\n\n` +
      `<blockquote>` +
      `🏟️ <b>CLUB ULTIMATE TEAM</b>\n` +
      `• <code>/club</code> — Squad XI, Tactics &amp; World Tour\n` +
      `• <code>/clubshop</code> — Vault Store &amp; Daily Flash\n` +
      `• <code>/packs</code> — Open My Vault &amp; Stashed Packs\n` +
      `• <code>/clubmarket</code> — Live Transfer Market\n` +
      `• <code>/clubtrade</code> — Reply to a manager to swap` +
      `</blockquote>\n\n` +
      `<blockquote>` +
      `⚡ <b>ARCADE ARENA</b>\n` +
      `• <code>/journey</code> — Guess the IPL Career Path\n` +
      `• <code>/hilo</code> — Higher or Lower (IPL + Intl)\n` +
      `• <code>/pcard</code> — Your Stat Card (or reply to scout)\n` +
      `• <code>/ptable</code> — Group &amp; Global Leaderboards` +
      `</blockquote>\n\n` +
      `<i>Tap any command above or add Prime Pitch to your cricket group to start playing.</i>`;

    return tg(env, "sendMessage", {
      chat_id: chatId,
      reply_to_message_id: msg.message_id,
      parse_mode: "HTML",
      text: startText,
      reply_markup: {
        inline_keyboard: [
          [{ text: "➕ Add Prime Pitch to Group", url: "https://t.me/PrimePitch_Bot?startgroup=true" }]
        ]
      }
    });
  }

  if (cmd === "/journey") {
    const active = await startJourney(env, origin, chatId, msg.message_id);
    if (active) {
      return tg(env, "sendMessage", {
        chat_id: chatId, reply_to_message_id: msg.message_id,
        text: "⏳ A journey round is already live! Answer it above or admins can use /endjourney."
      });
    }
    return;
  }

  if (cmd === "/hilo") {
    const active = await startHilo(env, origin, chatId, msg.chat.type === "private", msg.message_id);
    if (active) {
      return tg(env, "sendMessage", {
        chat_id: chatId, reply_to_message_id: msg.message_id,
        text: "⏳ A Higher or Lower round is already live! Tap above or use /endhilo."
      });
    }
    return;
  }

  if (cmd === "/endhilo") {
    return endHilo(env, chatId, name);
      }
    if (cmd === "/clash") {
    const active = await startClash(env, chatId, userId, name, msg.message_id);
    if (active) return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: "⏳ A Team Clash is already live! Use /endclash to close it." });
    return;
  }

  if (cmd === "/endclash") {
    return endClash(env, chatId, name);
  }
  if (cmd === "/nextball") return nextClashBall(env, origin, chatId);
  if (cmd === "/daily") return claimDaily(env, chatId, userId, name, msg.message_id);
  if (cmd === "/scout") return runScout(env, origin, chatId, userId, name, msg.message_id);
    if (cmd === "/xi") { await sanitizeUserXi(env, userId); return showXiCard(env, origin, chatId, userId, name, msg.message_id); }
  if (cmd === "/bench") return showBench(env, chatId, userId, name, msg.message_id);
    if (cmd === "/autoset") { await autoSetXi(env, chatId, userId, name); await sanitizeUserXi(env, userId); return showXiCard(env, origin, chatId, userId, name, msg.message_id); }
    if (cmd === "/rename") return renameClub(env, chatId, userId, name, text.replace(/^\/rename(?:@\S+)?\s*/i, ""), msg.message_id);
      if (cmd === "/clubstats") return showClubCareer(env, origin, chatId, userId, name, text.replace(/^\/clubstats(?:@\S+)?\s*/i, ""), msg.message_id);
  if (cmd === "/clubhelp") return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, parse_mode: "HTML", text: clubHelpText() });
      if (cmd === "/play") { await sanitizeUserXi(env, userId); return startClubMatch(env, chatId, userId, name, 5, msg.message_id); }
    if (cmd === "/resume") return resumeClubMatch(env, origin, chatId);
  if (cmd === "/forfeit") return forfeitClubMatch(env, chatId, userId, name);
    if (cmd === "/clubshop") return showClubShop(env, origin, chatId, userId, name, msg.message_id);
    if (cmd === "/packs" || cmd === "/clubpacks") return showPackVault(env, origin, chatId, userId, name, msg.message_id);
  if (cmd === "/clubmarket") return showClubMarket(env, origin, chatId, userId, name, msg.message_id);
  if (cmd === "/clubtrade") return startClubTrade(env, chatId, userId, name, msg);
  if (cmd === "/pauc") return startPAuction(env, origin, chatId, userId, name, msg.from.username || "", msg.message_id);
if (cmd === "/paucjoin") return handlePAucJoinCmd(env, chatId, userId, name, msg.from.username || "", text, msg.message_id);
if (cmd === "/paucsub") return handlePAucSubCmd(env, chatId, userId, msg, await isChatAdmin(env, chatId, userId));
if (cmd === "/endpauc") return endPAuction(env, chatId, userId, name, await isChatAdmin(env, chatId, userId));
if (cmd === "/ppurse") return showPAucPurse(env, origin, chatId, msg.message_id);
if (cmd === "/psquad") return showPAucSquad(env, origin, chatId, userId, text, msg.message_id);
if (cmd === "/paucstats") return showPAucStats(env, chatId, userId, name, msg.message_id);
if (cmd === "/pauclb") return showPAucLb(env, chatId, msg.message_id);
    if (cmd === "/clubtarget") return showClubTarget(env, origin, chatId, userId, name, text.replace(/^\/clubtarget(?:@\S+)?\s*/i, ""), msg.message_id);
    if (cmd === "/clubevo") return showClubEvo(env, origin, chatId, userId, name, msg.message_id);
    if (cmd === "/clubforge") return showClubForge(env, origin, chatId, userId, name, msg.message_id);
      if (cmd === "/pduel") return showDuelChallenge(env, origin, chatId, userId, name, (msg.text || "").replace(/^\/\S+\s*/, ""), msg.reply_to_message, msg.message_id);
  if (cmd === "/pduelrank") return showDuelRank(env, origin, chatId, userId, name, msg.message_id);
    if (cmd === "/club") return showClubHQ(env, origin, chatId, userId, name, msg.message_id);
    if (cmd === "/tourglobal") return showTourGlobal(env, origin, chatId, userId, name, msg.message_id);
  if (cmd === "/tourstats") return showTourStats(env, origin, chatId, userId, name, msg.message_id);
  if (cmd === "/clubloan") return showClubLoan(env, origin, chatId, userId, name, msg.message_id);
        if (cmd === "/setpic" && String(userId) === String(ADMIN_ID)) {
    try {
      const pName = text.replace(/^\/setpic(@\S+)?\s*/i, "").trim();
      const rep = msg.reply_to_message;
      const repDoc = rep?.document && /^image\/(png|jpeg|jpg|webp)$/i.test(rep.document.mime_type || "") ? rep.document : null;
      const repPhotos = rep?.photo;
      if (!pName || (!repDoc && !repPhotos?.length)) {
        return tg(env, "sendMessage", {
          chat_id: chatId, reply_to_message_id: msg.message_id,
          text: "📸 Reply to a photo OR PNG file with:\n/setpic Shashank Singh"
        });
      }
      if (repDoc && (repDoc.file_size || 0) > 1500000) {
        return tg(env, "sendMessage", {
          chat_id: chatId, reply_to_message_id: msg.message_id,
          text: "⚠️ PNG file is too large (max 1.5 MB). Compress it slightly and resend."
        });
      }
      const token = env.BOT_TOKEN || env.TELEGRAM_BOT_TOKEN || env.TG_TOKEN || env.TOKEN;
      if (!token) throw new Error("Bot token env var not found");
      const fileId = repDoc ? repDoc.file_id : repPhotos[Math.min(1, repPhotos.length - 1)].file_id;
      const mime = repDoc ? repDoc.mime_type : "image/jpeg";
      const fInfo = await tg(env, "getFile", { file_id: fileId });
      const fPath = fInfo?.result?.file_path;
      if (!fPath) throw new Error("Telegram getFile failed");
      const imgRes = await fetch(`https://api.telegram.org/file/bot${token}/${fPath}`);
      if (!imgRes.ok) throw new Error(`Photo download HTTP ${imgRes.status}`);
      const bytes = new Uint8Array(await imgRes.arrayBuffer());
      let bin = "";
      for (let i = 0; i < bytes.length; i += 8192) bin += String.fromCharCode(...bytes.subarray(i, i + 8192));
      const dataUri = `data:${mime};base64,${btoa(bin)}`;
      await saveCustomPhoto(env, pName, dataUri);
      return tg(env, "sendMessage", {
        chat_id: chatId, reply_to_message_id: msg.message_id,
        text: `✅ Saved custom ${repDoc ? "transparent PNG" : "photo"} for ${pName}! Run /xi to see it live.`
      });
    } catch (e) {
      return tg(env, "sendMessage", {
        chat_id: chatId, reply_to_message_id: msg.message_id,
        text: `❌ /setpic error: ${e.message}`
      });
    }
  }
    
  if (cmd === "/delpic" && userId === ADMIN_ID) {
    const pName = text.replace(/^\/delpic(@\S+)?\s*/i, "").trim();
    if (pName) await deleteCustomPhoto(env, pName);
    return tg(env, "sendMessage", {
      chat_id: chatId, reply_to_message_id: msg.message_id,
      text: `🗑️ Removed custom photo for ${pName || "player"}.`
    });
  }
  if (cmd === "/givecoins") {
  // Use your exact same admin check from /auc_start here:
  if (String(userId) !== String(env.ADMIN_ID)) return;

  const args = (msg.text || "").trim().split(/\s+/);
  const replyUser = msg.reply_to_message?.from;

  let targetId = "";
  let targetName = "";
  let amount = 0;

  if (replyUser && !replyUser.is_bot) {
    // Usage: Reply to a user with "/givecoins 5000" (or "-500" to deduct)
    targetId = String(replyUser.id);
    targetName = replyUser.first_name || targetId;
    amount = parseInt(args[1], 10);
  } else {
    // Usage: "/givecoins <user_id> 5000"
    targetId = String(args[1] || "");
    targetName = targetId;
    amount = parseInt(args[2], 10);
  }

  if (!targetId || !Number.isFinite(amount) || amount === 0) {
    return tg(env, "sendMessage", {
      chat_id: chatId,
      reply_to_message_id: msg.message_id,
      parse_mode: "HTML",
      text: "⚠️ <b>Usage:</b>\n• Reply to a user: <code>/givecoins 5000</code>\n• Or by ID: <code>/givecoins 123456789 5000</code>\n<i>(Use a negative number like -500 to deduct)</i>",
    });
  }

  const res = await env.DB.prepare(
    `UPDATE club_users SET coins = MAX(0, coins + ?) WHERE user_id = ?`
  ).bind(amount, targetId).run();

  if (!res.meta?.changes) {
    return tg(env, "sendMessage", {
      chat_id: chatId,
      reply_to_message_id: msg.message_id,
      text: "❌ That user doesn't have a club yet.",
    });
  }

  const updated = await env.DB.prepare(
    `SELECT club_name, coins FROM club_users WHERE user_id = ?`
  ).bind(targetId).first();

  const sign = amount > 0 ? "+" : "";
  return tg(env, "sendMessage", {
    chat_id: chatId,
    reply_to_message_id: msg.message_id,
    parse_mode: "HTML",
    text:
      `🪙 <b>ADMIN COIN TRANSFER</b>\n` +
            `👤 <b>Club:</b> ${String(updated?.club_name || targetName).replace(/[<>&]/g, "")}\n` +
      `💸 <b>Change:</b> <code>${sign}${amount.toLocaleString()} 🪙</code>\n` +
      `💰 <b>New Balance:</b> <code>${Number(updated?.coins || 0).toLocaleString()} 🪙</code>`,
  });
  }
    if (cmd === "/givecard" && String(userId) === String(ADMIN_ID)) {
    const args = text.replace(/^\/givecard(@\S+)?\s*/i, "").trim().split(/\s+/);
    const targetUid = args.shift();
    const qName = args.join(" ").trim().toLowerCase();
    if (!targetUid || !qName) {
      return tg(env, "sendMessage", { chat_id: chatId, text: "Usage: /givecard <userId> <player name>" });
    }
    const all = CLUB_POOL.map((r) => unpackCard(r, 0));
    const card = all.find((c) => c.name.toLowerCase() === qName) || all.find((c) => c.name.toLowerCase().includes(qName));
    if (!card) {
      return tg(env, "sendMessage", { chat_id: chatId, text: `❌ Player "${qName}" not found in CLUB_POOL.` });
    }
    await env.DB.prepare(
      "INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, 0, 0)"
    ).bind(String(targetUid), card.id).run();
    return tg(env, "sendMessage", {
      chat_id: chatId, reply_to_message_id: msg.message_id, parse_mode: "HTML",
      text: `✅ Granted <b>${esc(card.name)}</b> (${card.ovr} OVR · ${card.role}) to user <code>${esc(targetUid)}</code>!`
    });
    }
    if (cmd === "/auc_announce" && String(userId) === String(ADMIN_ID)) {
    const res = await broadcastAuctionAnnounce(env, tg, 1, "TONIGHT · 9:00 PM IST");
    return tg(env, "sendMessage", {
      chat_id: chatId,
      text: `📢 Sent to ${res.sent}/${res.total} GCs (📌 Pinned: ${res.pinned})`,
    });
  }
  if (cmd === "/auc_start" && String(userId) === String(ADMIN_ID)) {
    const res = await startAuctionRun(env, tg, 1);
    return tg(env, "sendMessage", {
      chat_id: chatId,
      text: res.error ? `❌ ${res.error}` : `🔨 Auction Run #${res.runId} is LIVE!`,
    });
  }
    if (cmd === "/clubquests") return showClubQuests(env, origin, chatId, userId, name, msg.message_id);
    if (cmd === "/clubtour") { await sanitizeUserXi(env, userId); return showClubTour(env, origin, chatId, userId, name, msg.message_id); }
  if (cmd === "/pcard") {
    const target = msg.reply_to_message?.from && !msg.reply_to_message.from.is_bot ? msg.reply_to_message.from : msg.from;
    const tId = String(target.id);
    const png = cardPngUrl(origin, `/img/profile?chat=${encodeURIComponent(chatId)}&user=${tId}&t=${Date.now()}`);
    return sendCardPhoto(env, chatId, png, `📊 <b>${esc(target.first_name)}'s Prime Pitch Card</b>`, null, `📊 Profile for ${esc(target.first_name)}`, msg.message_id);
  }

    if (cmd === "/ptable") {
    const png = cardPngUrl(origin, `/img/rankings?scope=group&mode=all&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
    const caption = await buildRankingsCaption(env, "group", "all", chatId);
    return sendCardPhoto(env, chatId, png, caption, rankingsKeyboard("group", "all"), caption, msg.message_id);
  }

  if (cmd === "/endjourney") {
    const round = await env.DB.prepare("SELECT * FROM journey_games WHERE chat_id = ?").bind(chatId).first();
    if (!round) return tg(env, "sendMessage", { chat_id: chatId, text: "No active round right now! Type /journey to start." });
    const ok = msg.chat.type === "private" || (Date.now() - round.started_at > 90000) || await isChatAdmin(env, chatId, userId);
    if (!ok) return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: msg.message_id, text: "⏳ Only GC admins can end a fresh round." });

    await env.DB.prepare("DELETE FROM journey_games WHERE chat_id = ? AND round_id = ?").bind(chatId, round.round_id).run();
    const p = PLAYERS[round.player_idx];
    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `🛑 <b>Round closed by ${esc(name)}!</b>\nThe player was <b>${esc(p.name)}</b>.`,
      reply_markup: { inline_keyboard: [[{ text: "🔄 Next Journey", callback_data: "jn" }]] }
    });
  }

  if (!text.startsWith("/")) {
    if (msg.reply_to_message && /^\d+$/.test(text.trim())) {
      if (await handleTradeCustomReply(env, origin, msg)) return;
    }

    const round = await env.DB.prepare("SELECT * FROM journey_games WHERE chat_id = ?").bind(chatId).first();
    if (!round) return;
    const p = PLAYERS[round.player_idx];
    if (!p || !isPlayerMatch(text, p)) return;

    const del = await env.DB.prepare("DELETE FROM journey_games WHERE chat_id = ? AND round_id = ?").bind(chatId, round.round_id).run();
    if (del.meta && del.meta.changes === 1) {
      const ms = Math.max(500, Date.now() - round.started_at);
      const sec = (ms / 1000).toFixed(1);
      const basePts = ms <= 10000 ? 50 : ms <= 20000 ? 30 : ms <= 30000 ? 20 : 10;

      const hist = await env.DB.prepare("SELECT last_winner_id, streak FROM journey_history WHERE chat_id = ?").bind(chatId).first();
      const streak = hist && hist.last_winner_id === userId ? (hist.streak || 1) + 1 : 1;
      const bonus = streak >= 2 ? 10 : 0;
      const totalPts = basePts + bonus;

      await env.DB.prepare("UPDATE journey_history SET last_winner_id = ?, streak = ? WHERE chat_id = ?").bind(userId, streak, chatId).run();
      await recordWin(env, chatId, userId, name, totalPts, ms, streak);

      const streakLine = streak >= 2 ? `\n🔥 <b>${streak}x HOT STREAK!</b> (+10 bonus pts)` : "";
      return tg(env, "sendMessage", {
        chat_id: chatId, reply_to_message_id: msg.message_id, parse_mode: "HTML",
        text: `⚡ <b>CRACKED IN ${sec}s!</b>\nIt's <b>${esc(p.name)}</b>!\n<b>${esc(name)}</b> earns <b>+${totalPts} pts</b>!${streakLine}`,
        reply_markup: { inline_keyboard: [[{ text: "🔄 Next Journey", callback_data: "jn" }]] }
      });
    }
  }
}

async function handleCallback(env, origin, cb, ctx) {
  if (MAINTENANCE && String(cb.from?.id) !== ADMIN_ID) {
    return tg(env, "answerCallbackQuery", {
      callback_query_id: cb.id,
      text: "🛠️ Prime Pitch is under scheduled maintenance. All squads and coins are safe — back live shortly!",
      show_alert: true
    });
    }
  const data = cb.data || "";
  if (data.startsWith("hl:")) return handleHiloCallback(env, origin, cb);
    if (data.startsWith("cl:")) return handleClashCallback(env, origin, cb);
    if (data.startsWith("cb:")) return handleClubCallback(env, origin, cb);
    if (data.startsWith("cm:")) return handleClubMatchCallback(env, origin, cb);
    if (data.startsWith("cs:")) return handleClubShopCallback(env, origin, cb);
    if (data.startsWith("cv:")) return handleClubVaultCallback(env, origin, cb);
    if (data.startsWith("ct:")) return handleClubTargetCallback(env, origin, cb);
    if (data.startsWith("cq:")) return handleClubQuestCallback(env, origin, cb);
    if (data.startsWith("tr:")) return handleClubTourCallback(env, origin, cb);
    if (data.startsWith("ev:")) return handleClubEvoCallback(env, origin, cb);
  if (data.startsWith("pa:")) return handlePAucCallback(env, origin, cb, ctx);
    if (data.startsWith("fg:")) return handleClubForgeCallback(env, origin, cb);
    if (data.startsWith("tgb:")) return handleTourGlobalCallback(env, origin, cb);
    if (data.startsWith("dl:")) return handleClubDuelCallback(env, origin, cb);
    if (data.startsWith("auc_")) return handleAuctionCallback(env, tg, cb, deliverTitaniumCard);
  if (data.startsWith("ln:")) return handleClubLoanCallback(env, origin, cb);
    if (data.startsWith("hq:cmd:")) {
    const [, , slash, ownerId] = data.split(":");
    if (String(cb.from.id) !== ownerId) {
      return tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: "Type /club to open your own HQ!", show_alert: true });
    }
    await tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: `Opening ${slash}...` });
    return handleMessage(env, origin, { chat: cb.message.chat, from: cb.from, message_id: cb.message.message_id, text: slash });
  }
  if (data.startsWith("hq:")) return handleClubHqCallback(env, origin, cb);
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;
  const toast = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (data === "jn") {
    const active = await startJourney(env, origin, chatId);
    if (active) return toast("⚠️ A round is already active in the GC! Answer it first.", true);
    return toast("Dropping next IPL Journey!");
  }

  if (data.startsWith("jh:")) {
    const roundId = data.split(":")[1];
    const round = await env.DB.prepare("SELECT * FROM journey_games WHERE chat_id = ? AND round_id = ?").bind(chatId, roundId).first();
    if (!round) return toast("Round already ended!", true);
    const elapsed = Date.now() - round.started_at;
    if (elapsed < HINT_WAIT_MS) return toast(`⏳ Hint unlocks in ${Math.ceil((HINT_WAIT_MS - elapsed) / 1000)}s!`, true);
    const p = PLAYERS[round.player_idx];
    await toast("Hint unlocked!");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: `💡 <b>Hint:</b> ${esc(p.hint)}\n💬 Type the player's name in chat!`,
      reply_markup: { inline_keyboard: [[{ text: "🏳️ Reveal (45s)", callback_data: `jr:${roundId}` }]] }
    });
  }

  if (data.startsWith("jr:")) {
    const roundId = data.split(":")[1];
    const round = await env.DB.prepare("SELECT * FROM journey_games WHERE chat_id = ? AND round_id = ?").bind(chatId, roundId).first();
    if (!round) return toast("Round already ended!", true);
    const elapsed = Date.now() - round.started_at;
    if (elapsed < REVEAL_WAIT_MS) return toast(`🔒 Reveal unlocks in ${Math.ceil((REVEAL_WAIT_MS - elapsed) / 1000)}s!`, true);

    const del = await env.DB.prepare("DELETE FROM journey_games WHERE chat_id = ? AND round_id = ?").bind(chatId, roundId).run();
    if (!del.meta || del.meta.changes !== 1) return toast("Already revealed!");
    const p = PLAYERS[round.player_idx];
    await toast("Answer revealed!");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      caption: `🏳️ <b>REVEALED!</b> The player was <b>${esc(p.name)}</b> (${esc(p.hint)}).`,
      reply_markup: { inline_keyboard: [[{ text: "🔄 Next Journey", callback_data: "jn" }]] }
    });
  }

    if (data.startsWith("rk:")) {
    const [, scope, mode] = data.split(":");
    await toast(`Loading ${scope} table...`);
    const png = cardPngUrl(origin, `/img/rankings?scope=${scope}&mode=${mode}&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
    const caption = await buildRankingsCaption(env, scope, mode, chatId);
    return tg(env, "editMessageMedia", {
      chat_id: chatId, message_id: msgId,
      media: { type: "photo", media: png, caption, parse_mode: "HTML" },
      reply_markup: rankingsKeyboard(scope, mode)
    });
  }
}
async function deliverTitaniumCard(db, userId, card) {
  await db.prepare(
    "INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, 0, 1)"
  ).bind(String(userId), card.id).run();
}

export default {
  async fetch(request, env, ctx) {
    try {
            bindPhotoEnv(env);
      const url = new URL(request.url);
      if (url.pathname === "/setup") return await handleSetup(env, url.origin);
      if (url.pathname === "/img/journey") {
        const idx = parseInt(url.searchParams.get("idx") || "0", 10);
        const svg = await renderJourneySvg(idx);
        return new Response(svg, {
          headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" }
        });
      }
      if (url.pathname === "/img/hilo") {
        const p1 = parseInt(url.searchParams.get("p1") || "0", 10);
        const p2 = parseInt(url.searchParams.get("p2") || "1", 10);
        const cat = url.searchParams.get("cat") || "ipl_r";
        const r = url.searchParams.get("r") || "RARE";
        return new Response(await renderHiloSvg(p1, p2, cat, r), {
          headers: { "Content-Type": "image/svg+xml", "Cache-Control": "public, max-age=86400" }
        });
      }
          if (url.pathname === "/img/clash") {
      const svg = await renderClashSvg(env, url.searchParams.get("chat") || "");
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
          }
                    if (url.pathname === "/img/clubcard") {
        const svg = await renderClubCardSvg(url.searchParams.get("cid") || "");
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/img/clubxi") {
        const svg = await renderClubXiSvg(env, url.searchParams.get("user") || "");
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
                                }
            if (url.pathname === "/img/clubhub") {
        const svg = await renderClubHubSvg(env, url.searchParams.get("user") || "");
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
            if (url.pathname === "/img/clubmile") {
        const p = url.searchParams;
        const svg = renderMilestoneSvg(p.get("t") || "", p.get("p") || "", p.get("s") || "", p.get("c") || "", p.get("col") || "#F5B841");
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
      }
        if (url.pathname === "/img/clubmatch") {
    const svg = await renderMatchHudSvg(env, url.searchParams.get("chat") || "");
    return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
  }
        if (url.pathname === "/img/clubstats") {
    const svg = await renderClubStatsSvg(env, url.searchParams.get("user") || "", url.searchParams.get("q") || "");
    return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
        }
          if (url.pathname === "/img/clubshop") {
      const svg = await renderClubShopSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
          }
          if (url.pathname === "/img/clubtarget") {
      const svg = await renderClubTargetSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
          }
          if (url.pathname === "/img/clubquests") {
      const svg = await renderClubQuestsSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
          if (url.pathname === "/img/clubtour") {
      const svg = await renderClubTourSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
                if (url.pathname === "/img/tourmile") {
      const svg = await renderTourMilestoneSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
    if (url.pathname === "/img/tourglobal") {
      const svg = await renderTourGlobalSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
            
          if (url.pathname === "/img/clubevo") {
      const svg = await renderClubEvoSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
          }
      if (url.pathname === "/auc/tick" && request.method === "POST") {
  return handlePAucTick(env, url.origin, url, ctx);
}
if (url.pathname === "/img/pauc") {
  const svg = await renderPAucSvg(env, url.searchParams);
  return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
}
              if (url.pathname === "/img/clubforge") {
      const svg = await renderClubForgeSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
    if (url.pathname === "/img/clubhq") {
      const svg = await renderClubHqSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
          if (url.pathname === "/img/clubduel") {
      const svg = await renderClubDuelSvg(env, url.searchParams);
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
          }
    if (url.pathname === "/img/clubloan") {
      const svg = await renderClubLoanSvg(env, url.searchParams.get("user") || "");
      return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
    }
         if (url.pathname === "/img/profile") {
        const svg = await renderProfileCardSvg(env, url.searchParams.get("chat") || "", url.searchParams.get("user") || "");
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/img/rankings") {
        const svg = await renderRankingsCardSvg(
          env,
          url.searchParams.get("scope") || "group",
          url.searchParams.get("mode") || "all",
          url.searchParams.get("chat") || ""
        );
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/webhook" && request.method === "POST") {
        const update = await request.json();
        if (update.message) await handleMessage(env, url.origin, update.message);
      else if (update.callback_query) await handleCallback(env, url.origin, update.callback_query, ctx);
        return new Response("OK");
      }
      return new Response("🏏 Prime Pitch Server is running!");
    } catch (err) {
      return new Response("OK");
    }
  },
  async scheduled(event, env, ctx) {
        ctx.waitUntil(Promise.all([
      tickAuction(env, tg, deliverTitaniumCard),
      tickLoans(env.DB),
    ]));
  },
};
