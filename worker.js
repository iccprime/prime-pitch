import { PLAYERS, esc, randId, norm, tg, cardPngUrl, sendCardPhoto, recordWin } from "./data.js";
import { renderJourneySvg, renderProfileSvg, renderRankingsSvg } from "./cards.js";
import { handleMegaCommand, handleMegaCallback, getMegaStateForCard, countRoles, getCoachTip } from "./mega.js";
import { POOL_MAP } from "./mega_sim.js";
import {
  renderMegaRulesSvg, renderMegaPlayerSvg, renderMegaSoldSvg, renderMegaSquadSvg,
  renderMegaMatchSvg, renderMegaChampSvg, renderMegaManagerSvg, renderMegaTableSvg
} from "./mega_cards.js";

const HINT_WAIT_MS = 15000;
const REVEAL_WAIT_MS = 45000;
const MEGA_CMDS = new Set(["/mega", "/mysquad", "/allsq", "/playoffs", "/manager", "/megatable", "/endmega", "/next"]);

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

function rankingsKeyboard(scope, metric) {
  return {
    inline_keyboard: [
      [
        { text: `${scope === "group" ? "✅ " : ""}🏟️ Group`, callback_data: `rk:group:${metric}` },
        { text: `${scope === "global" ? "✅ " : ""}🌍 Worldwide`, callback_data: `rk:global:${metric}` }
      ],
      [
        { text: `${metric === "pts" ? "• " : ""}🏆 Points`, callback_data: `rk:${scope}:pts` },
        { text: `${metric === "fast" ? "• " : ""}⚡ Fastest`, callback_data: `rk:${scope}:fast` },
        { text: `${metric === "streak" ? "• " : ""}🔥 Streaks`, callback_data: `rk:${scope}:streak` }
      ]
    ]
  };
}

async function buildRankingsCaption(env, scope, metric, chatId) {
  const orderCol = metric === "fast" ? "fastest_ms ASC" : metric === "streak" ? "best_streak DESC, points DESC" : "points DESC, solved DESC";
  const whereFast = metric === "fast" ? "AND fastest_ms > 0" : "";
  const sql = scope === "global"
    ? `SELECT name, points, solved, fastest_ms, best_streak FROM global_stats WHERE 1=1 ${whereFast} ORDER BY ${orderCol} LIMIT 10`
    : `SELECT name, points, solved, fastest_ms, best_streak FROM group_stats WHERE chat_id = ? ${whereFast} ORDER BY ${orderCol} LIMIT 10`;

  const { results } = await (scope === "global" ? env.DB.prepare(sql) : env.DB.prepare(sql).bind(chatId)).all();
  const title = `🏆 <b>PRIME PITCH • ${scope === "global" ? "WORLDWIDE" : "GROUP"} TABLE</b>`;
  if (!results || !results.length) return `${title}\n<i>No players yet! Type /journey to claim #1.</i>`;

  const medals = ["🥇", "🥈", "🥉"];
  const lines = results.map((r, i) => {
    const tag = medals[i] || `<b>${i + 1}.</b>`;
    const val = metric === "fast"
      ? `<b>${(r.fastest_ms / 1000).toFixed(1)}s</b>`
      : metric === "streak" ? `🔥 <b>${r.best_streak}</b>` : `<b>${r.points} pts</b>`;
    return `${tag} ${esc(r.name)} — ${val} (${r.solved} solved)`;
  });
  return `${title}\n<blockquote>${lines.join("\n")}</blockquote>`;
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

  const png = cardPngUrl(origin, `/img/journey?idx=${idx}&v=${roundId}`);
  const kb = { inline_keyboard: [[
    { text: "💡 Hint (15s)", callback_data: `jh:${roundId}` },
    { text: "🏳️ Reveal (45s)", callback_data: `jr:${roundId}` }
  ]] };
  const textPath = p.path.map(([t, y]) => `<b>${t}</b> (${y})`).join(" ➔ ");
  const fallback = `🏏 <b>PRIME PITCH • IPL JOURNEY</b> [${p.diff}]\n<blockquote>${textPath}</blockquote>\n💬 Type the player's name!`;

  await sendCardPhoto(env, chatId, png, `💬 <b>Guess the player!</b> Timer started...`, kb, fallback, replyToId);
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
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mega_auctions (
      chat_id TEXT PRIMARY KEY, state_json TEXT, updated_at INTEGER
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mega_group_stats (
      chat_id TEXT, user_id TEXT, name TEXT, trophies INTEGER DEFAULT 0, wins INTEGER DEFAULT 0,
      matches INTEGER DEFAULT 0, finals INTEGER DEFAULT 0, updated_at INTEGER,
      PRIMARY KEY (chat_id, user_id)
    )`),
    env.DB.prepare(`CREATE TABLE IF NOT EXISTS mega_global_stats (
      user_id TEXT PRIMARY KEY, name TEXT, trophies INTEGER DEFAULT 0, wins INTEGER DEFAULT 0,
      matches INTEGER DEFAULT 0, finals INTEGER DEFAULT 0, updated_at INTEGER
    )`)
  ]);

  const wh = await tg(env, "setWebhook", { url: `${origin}/webhook`, allowed_updates: ["message", "callback_query"] });
  await tg(env, "setMyCommands", {
    commands: [
      { command: "journey", description: "Play IPL Journey visual quiz" },
      { command: "pcard", description: "Your IPL Journey stat card" },
      { command: "ptable", description: "IPL Journey leaderboard" },
      { command: "mega", description: "Start All-Time IPL Mega Auction" },
      { command: "mysquad", description: "View your Mega Auction squad" },
      { command: "allsq", description: "All teams purse & squad summary" },
      { command: "playoffs", description: "Launch Dynamic XI Playoffs" },
      { command: "manager", description: "Your Auction Manager card" },
      { command: "megatable", description: "Mega Auction leaderboard" },
      { command: "pitch", description: "All commands & rules" }
    ]
  });

  return new Response(
    `✅ PRIME PITCH V3 (Journey + Mega Auction) is LIVE!\n\nJourney Players: ${PLAYERS.length}\nMega Pool: ${Object.keys(POOL_MAP).length}\nWebhook: ${JSON.stringify(wh)}`,
    { headers: { "Content-Type": "text/plain; charset=utf-8" } }
  );
}

async function handleMessage(env, origin, msg, ctx) {
  if (!msg.text || !msg.from || msg.from.is_bot) return;
  const chatId = String(msg.chat.id);
  const userId = String(msg.from.id);
  const name = msg.from.first_name || "Player";
  const text = msg.text.trim();
  const cmd = text.split(/\s+/)[0].toLowerCase().split("@")[0];

  if (MEGA_CMDS.has(cmd)) {
    return handleMegaCommand(env, origin, msg, cmd, ctx);
  }

  if (cmd === "/start" || cmd === "/pitch") {
    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text:
        `🏏 <b>PRIME PITCH ARENA</b>\n━━━━━━━━━━━━━━━━\n` +
        `<b>⚡ MODE 1: IPL JOURNEY</b>\n` +
        `• /journey — Guess cricketer by IPL teams\n` +
        `• /pcard • /ptable • /endjourney\n\n` +
        `<b>🔨 MODE 2: ALL-TIME MEGA AUCTION</b>\n` +
        `• /mega — Open ₹120 Cr Auction Lobby\n` +
        `• /mysquad • /allsq • /playoffs\n` +
        `• /manager • /megatable • /endmega`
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

  if (cmd === "/pcard") {
    const target = msg.reply_to_message?.from && !msg.reply_to_message.from.is_bot ? msg.reply_to_message.from : msg.from;
    const tId = String(target.id);
    const png = cardPngUrl(origin, `/img/profile?chat=${encodeURIComponent(chatId)}&user=${tId}&t=${Date.now()}`);
    return sendCardPhoto(env, chatId, png, `📊 <b>${esc(target.first_name)}'s Prime Pitch Card</b>`, null, `📊 Profile for ${esc(target.first_name)}`, msg.message_id);
  }

  if (cmd === "/ptable") {
    const png = cardPngUrl(origin, `/img/rankings?scope=group&metric=pts&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
    const caption = await buildRankingsCaption(env, "group", "pts", chatId);
    return sendCardPhoto(env, chatId, png, caption, rankingsKeyboard("group", "pts"), caption, msg.message_id);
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
  const data = cb.data || "";
  if (data.startsWith("mg:") || data.startsWith("mt:")) {
    return handleMegaCallback(env, origin, cb, ctx);
  }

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
    const [, scope, metric] = data.split(":");
    await toast(`Loading ${scope} table...`);
    const png = cardPngUrl(origin, `/img/rankings?scope=${scope}&metric=${metric}&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
    const caption = await buildRankingsCaption(env, scope, metric, chatId);
    return tg(env, "editMessageMedia", {
      chat_id: chatId, message_id: msgId,
      media: { type: "photo", media: png, caption, parse_mode: "HTML" },
      reply_markup: rankingsKeyboard(scope, metric)
    });
  }
}

export default {
  async fetch(request, env, ctx) {
    try {
      const url = new URL(request.url);
      const q = url.searchParams;
      if (url.pathname === "/setup") return await handleSetup(env, url.origin);

      // Journey Image Routes
      if (url.pathname === "/img/journey") {
        return new Response(await renderJourneySvg(parseInt(q.get("idx") || "0", 10)), { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/img/profile") {
        return new Response(await renderProfileSvg(env, q.get("chat") || "", q.get("user") || ""), { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/img/rankings") {
        return new Response(await renderRankingsSvg(env, q.get("scope") || "group", q.get("metric") || "pts", q.get("chat") || ""), { headers: { "Content-Type": "image/svg+xml" } });
      }

      // Mega Auction Image Routes (Theme 3 Broadcast Crimson)
      if (url.pathname === "/img/mega/rules") {
        return new Response(renderMegaRulesSvg(), { headers: { "Content-Type": "image/svg+xml" } });
      }
            if (url.pathname === "/img/mega/player") {
        const p = POOL_MAP[parseInt(q.get("id") || "1", 10)] || Object.values(POOL_MAP)[0];
        return new Response(await renderMegaPlayerSvg(p, q.get("lot") || "1", q.get("tot") || "260"), { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/img/mega/sold") {
        const svg = await renderMegaSoldSvg(q.get("team") || "MI", q.get("name") || "Player", q.get("price") || "2", q.get("mgr") || "Manager");
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/img/mega/squad") {
        const state = await getMegaStateForCard(env, q.get("chat") || "");
        const code = q.get("team") || "MI";
        const t = state?.teams?.[code] || { name: "Manager", purse: 120, squad: [] };
        const c = countRoles(t.squad);
        const svg = await renderMegaSquadSvg(code, t.name, t.purse, c, t.squad.length, c.OS, getCoachTip(t.squad), t.squad);
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/img/mega/match") {
        const state = await getMegaStateForCard(env, q.get("chat") || "");
        const m = state?.lastMatch || { stage: "MATCH", pitch: "🏏 BATTING PARADISE", t1: "MI", t2: "CSK", s1: "180/5", s2: "175/7", winner: "MI", margin: "5 RUNS", motm: "Player", motmStat: "75 (44)", topBat: "Player 75(44)", topBowl: "Bowler 3/22" };
        return new Response(await renderMegaMatchSvg(m), { headers: { "Content-Type": "image/svg+xml" } });
      }
            if (url.pathname === "/img/mega/champ") {
        const svg = await renderMegaChampSvg(
          q.get("team") || "MI",
          q.get("mgr") || "Manager",
          q.get("pott") || "Player",
          q.get("stat") || "MVP"
        );
        return new Response(svg, { headers: { "Content-Type": "image/svg+xml" } });
      }
      if (url.pathname === "/img/mega/manager") {
        return new Response(
          await renderMegaManagerSvg(env, q.get("chat") || "", q.get("user") || ""),
          { headers: { "Content-Type": "image/svg+xml" } }
        );
      }
      if (url.pathname === "/img/mega/table") {
        return new Response(
          await renderMegaTableSvg(env, q.get("scope") || "group", q.get("metric") || "trophies", q.get("chat") || ""),
          { headers: { "Content-Type": "image/svg+xml" } }
        );
      }

      if (url.pathname === "/webhook" && request.method === "POST") {
        const update = await request.json();
        if (update.message) await handleMessage(env, url.origin, update.message, ctx);
        else if (update.callback_query) await handleCallback(env, url.origin, update.callback_query, ctx);
        return new Response("OK");
      }
      return new Response("🏏 Prime Pitch Server is running!");
    } catch (err) {
      return new Response("OK");
    }
  }
};

