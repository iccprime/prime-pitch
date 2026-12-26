import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { ensureClubUser } from "./club.js";
import { fetchGitHubAsset } from "./club_hq.js";

// =========================================================================
// 1. SCHEMA & CONSTANTS (FREE-TIER SAFE · 1 ROW PER DUEL + 1 PER PLAYER)
// =========================================================================
export const CLUB_DUEL_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_duels (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    chat_id TEXT NOT NULL,
    msg_id INTEGER DEFAULT 0,
    p1_id TEXT NOT NULL,
    p1_name TEXT NOT NULL,
    p2_id TEXT DEFAULT '',
    p2_name TEXT DEFAULT '',
    stake INTEGER NOT NULL,
    status TEXT DEFAULT 'open',
    inn INTEGER DEFAULT 1,
    ball_seq INTEGER DEFAULT 0,
    bat_pick TEXT DEFAULT '',
    bowl_pick TEXT DEFAULT '',
    state_json TEXT DEFAULT '{}',
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS club_duel_stats (
    user_id TEXT PRIMARY KEY,
    rp INTEGER DEFAULT 1000,
    peak_rp INTEGER DEFAULT 1000,
    wins INTEGER DEFAULT 0,
    losses INTEGER DEFAULT 0,
    draws INTEGER DEFAULT 0,
    streak INTEGER DEFAULT 0,
    best_streak INTEGER DEFAULT 0,
    coins_won INTEGER DEFAULT 0,
    coins_lost INTEGER DEFAULT 0,
    biggest_pot INTEGER DEFAULT 0,
    updated_at INTEGER DEFAULT 0
  )`,
  `CREATE INDEX IF NOT EXISTS idx_duels_pair ON club_duels(p1_id, p2_id, created_at)`,
  `CREATE INDEX IF NOT EXISTS idx_duel_rp ON club_duel_stats(rp DESC)`
];

const MIN_STAKE = 50;
const MAX_STAKE = 1000;
const RANKED_MIN = 100;
const FEE_RATE = 0.05;
const LOBBY_TTL_MS = 120000; // 2 min open challenge expiry
const TURN_TTL_MS = 90000;   // 90s AFK timeout
const calcPot = (stake) => Math.floor(stake * 2 * (1 - FEE_RATE));

let _duelMigrated = false;
async function ensureDuelSchema(env) {
  if (_duelMigrated) return;
  for (const q of CLUB_DUEL_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _duelMigrated = true;
}

// =========================================================================
// 2. RANK TIERS & ELO RATING CALCULATOR
// =========================================================================
export function getDuelTier(rp) {
  const r = Number(rp || 1000);
  if (r >= 1900) return { name: "Immortal", icon: "⚡", col: "#FDE047", bg: "#2B2105" };
  if (r >= 1700) return { name: "Legend", icon: "👑", col: "#F59E0B", bg: "#291804" };
  if (r >= 1500) return { name: "Elite", icon: "🔥", col: "#FB7185", bg: "#2B0B14" };
  if (r >= 1300) {
    const div = r >= 1430 ? "I" : r >= 1365 ? "II" : "III";
    return { name: `Plat ${div}`, icon: "💎", col: "#38BDF8", bg: "#071E2E" };
  }
  if (r >= 1100) {
    const div = r >= 1230 ? "I" : r >= 1165 ? "II" : "III";
    return { name: `Gold ${div}`, icon: "🥇", col: "#FACC15", bg: "#241D05" };
  }
  if (r >= 900) {
    const div = r >= 1030 ? "I" : r >= 965 ? "II" : "III";
    return { name: `Silver ${div}`, icon: "🥈", col: "#CBD5E1", bg: "#141B26" };
  }
  const div = r >= 800 ? "I" : r >= 700 ? "II" : "III";
  return { name: `Bronze ${div}`, icon: "🥉", col: "#D97706", bg: "#1F140A" };
}

async function getDuelStat(env, userId) {
  const uid = String(userId);
  const row = await env.DB.prepare("SELECT * FROM club_duel_stats WHERE user_id = ?").bind(uid).first();
  if (row) return row;
  return {
    user_id: uid, rp: 1000, peak_rp: 1000, wins: 0, losses: 0, draws: 0,
    streak: 0, best_streak: 0, coins_won: 0, coins_lost: 0, biggest_pot: 0
  };
}

function calcEloDelta(myRp, oppRp, score, totalPlayed, stake, isAfkWin = false) {
  const k = totalPlayed < 15 ? 32 : 24;
  const mult = stake >= 500 ? 1.2 : 1.0;
  const expected = 1 / (1 + Math.pow(10, (oppRp - myRp) / 400));
  let delta = Math.round(k * mult * (score - expected));
  if (score === 1) delta = Math.max(8, isAfkWin ? Math.min(12, Math.round(delta / 2)) : delta);
  if (score === 0) delta = Math.min(-6, delta);
  return delta;
}

// =========================================================================
// 3. TELEGRAM USER PFP LOADER (ISOLATE-CACHED · FALLBACK TO INITIALS)
// =========================================================================
const _pfpCache = new Map();
function bufToB64(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}

async function fetchTgAvatar(env, userId) {
  const uid = String(userId || "");
  if (!uid) return null;
  if (_pfpCache.has(uid)) return _pfpCache.get(uid);
  try {
    const ph = await tg(env, "getUserProfilePhotos", { user_id: Number(uid), limit: 1 });
    const sizes = ph?.result?.photos?.[0];
    if (!sizes?.length) { _pfpCache.set(uid, null); return null; }
    const fileId = sizes[Math.min(1, sizes.length - 1)].file_id;
    const f = await tg(env, "getFile", { file_id: fileId });
    const fpath = f?.result?.file_path;
    if (!fpath) return null;
    const res = await fetch(`https://api.telegram.org/file/bot${env.BOT_TOKEN}/${fpath}`);
    if (!res.ok) return null;
    const uri = `data:image/jpeg;base64,${bufToB64(await res.arrayBuffer())}`;
    if (_pfpCache.size >= 30) _pfpCache.delete(_pfpCache.keys().next().value);
    _pfpCache.set(uid, uri);
    return uri;
  } catch {
    return null;
  }
}
// =========================================================================
// 4. 3-BALL MIND GAME MATRIX (BALANCED ROCK-PAPER-SCISSORS · 2 WKTS ALL OUT)
// =========================================================================
const BAT_MOVES = { def: "DEFEND", drv: "DRIVE", slg: "SLOG" };
const BWL_MOVES = { yrk: "YORKER", sht: "SHORT", slw: "SLOWER" };

function resolveDuelBall(bat, bowl) {
  const key = `${bat}_${bowl}`;
  const MATRIX = {
    def_yrk: { r: 2, w: 0, txt: "2 RUNS · DEFEND beat YORKER" },
    def_sht: { r: 0, w: 0, txt: "DOT BALL · SHORT pinned DEFEND" },
    def_slw: { r: 0, w: 1, txt: "WICKET! · SLOWER trapped DEFEND" },
    drv_yrk: { r: 1, w: 0, txt: "1 RUN · Dug out the YORKER" },
    drv_sht: { r: 0, w: 1, txt: "WICKET! · SHORT caught DRIVE" },
    drv_slw: { r: 4, w: 0, txt: "FOUR! · DRIVE punished SLOWER" },
    slg_yrk: { r: 0, w: 1, txt: "BOWLED! · YORKER shattered SLOG" },
    slg_sht: { r: 6, w: 0, txt: "MONSTER SIX! · SLOG destroyed SHORT" },
    slg_slw: { r: 2, w: 0, txt: "2 RUNS · Muscled the SLOWER" }
  };
  return MATRIX[key] || { r: 1, w: 0, txt: "1 RUN" };
}

function parseState(raw) {
  try { return JSON.parse(raw || "{}"); } catch { return {}; }
}

const initialsOf = (n) =>
  String(n || "PP").trim().split(/\s+/).map((x) => x[0] || "").join("").slice(0, 2).toUpperCase();

// =========================================================================
// 5. CLEAN MOBILE-FIRST TELEGRAM CAPTIONS & NON-CLIPPING BUTTONS
// =========================================================================
function buildLobbyView(duel, p1Stat, p2Stat) {
  const pot = calcPot(duel.stake);
  const t1 = getDuelTier(p1Stat.rp);
  const isOpen = !duel.p2_id;
  const oppLine = isOpen
    ? `<b>${esc(duel.p1_name)}</b> <i>(${t1.icon} ${t1.name} · ${p1Stat.rp})</i> dropped an <b>OPEN CHALLENGE!</b>`
    : `<b>${esc(duel.p1_name)}</b> <i>(${t1.name})</i> vs <b>${esc(duel.p2_name)}</b> <i>(${getDuelTier(p2Stat.rp).name})</i>`;

  const modeTxt = duel.stake >= RANKED_MIN ? "🏅 Ranked" : "🤝 Friendly";
  const cap =
    `⚔️ <b>PRIME PITCH · 3-BALL DUEL</b>\n\n` +
    `${oppLine}\n\n` +
    `🪙 Stake: <code>${duel.stake}</code> each  ·  🏆 Pot: <b>${pot} 🪙</b> <i>(5% fee)</i>\n` +
    `${modeTxt}  ·  ⏱️ Expires in <code>2 min</code>\n\n` +
    `<i>Tap below to lock stakes and start Innings 1:</i>`;

  const kb = {
    inline_keyboard: [
      [
        { text: `✅ Accept (${duel.stake})`, callback_data: `dl:acc:${duel.id}` },
        { text: "❌ Cancel", callback_data: `dl:can:${duel.id}` }
      ],
      [{ text: "🏆 Duel Leaderboard", callback_data: `dl:rk:rp` }]
    ]
  };
  return { cap, kb };
}

function buildLiveView(duel, st) {
  const pot = calcPot(duel.stake);
  const batName = duel.inn === 1 ? duel.p1_name : duel.p2_name;
  const bwlName = duel.inn === 1 ? duel.p2_name : duel.p1_name;
  const cur = duel.inn === 1 ? st.i1 : st.i2;
  const ballNum = Math.min(3, duel.ball_seq + 1);
  const remBalls = Math.max(0, 3 - duel.ball_seq);

  let chaseLine = `🏏 <b>${esc(batName)}</b>  <code>${cur.r}/${cur.w}</code>  <i>(${duel.ball_seq}/3 balls)</i>`;
  if (duel.inn === 2) {
    const need = Math.max(0, (st.i1.r + 1) - cur.r);
    chaseLine = `🎯 <b>${esc(batName)}</b> need <b>${need}</b> off <b>${remBalls}b</b>  <i>(${cur.r}/${cur.w} vs ${st.i1.r}/${st.i1.w})</i>`;
  }

  const batStatus = duel.bat_pick ? "✅ Locked" : "⏳ Picking...";
  const bwlStatus = duel.bowl_pick ? "✅ Locked" : "⏳ Picking...";
  const lastLine = st.lastNote ? `\n⚡ <b>${esc(st.lastNote)}</b>\n` : "";

  const cap =
    `⚔️ <b>INN ${duel.inn} · BALL ${ballNum}/3</b>  ·  Pot <b>${pot} 🪙</b>\n\n` +
    `${chaseLine}\n` +
    `${lastLine}\n` +
    `🏏 <b>${esc(batName)}:</b> <code>${batStatus}</code>\n` +
    `⚾ <b>${esc(bwlName)}:</b> <code>${bwlStatus}</code>\n\n` +
    `<i>Batter picks top row · Bowler picks bottom row:</i>`;

  const kb = {
    inline_keyboard: [
      [
        { text: "🧱 Defend", callback_data: `dl:mv:${duel.id}:b:def` },
        { text: "🏏 Drive", callback_data: `dl:mv:${duel.id}:b:drv` },
        { text: "💥 Slog", callback_data: `dl:mv:${duel.id}:b:slg` }
      ],
      [
        { text: "🎯 Yorker", callback_data: `dl:mv:${duel.id}:w:yrk` },
        { text: "🔥 Short", callback_data: `dl:mv:${duel.id}:w:sht` },
        { text: "🌪️ Slower", callback_data: `dl:mv:${duel.id}:w:slw` }
      ],
      [
        { text: "⏱️ Claim AFK (90s)", callback_data: `dl:forf:${duel.id}` },
        { text: "🏆 Ranks", callback_data: `dl:rk:rp` }
      ]
    ]
  };
  return { cap, kb };
}

function buildEndView(duel, st, winnerSide, reason) {
  const pot = calcPot(duel.stake);
  const burn = duel.stake * 2 - pot;
  const header = winnerSide === "tie"
    ? `🤝 <b>DUEL TIED · FULL REFUND!</b>`
    : `🏆 <b>WINNER: ${esc(winnerSide === "p1" ? duel.p1_name : duel.p2_name)}</b>`;

  const payLine = winnerSide === "tie"
    ? `🪙 Both managers refunded <code>${duel.stake} 🪙</code>`
    : `🪙 Payout: <b>+${pot} 🪙</b> <i>(${burn} burned)</i>`;

  let rpBlock = "";
  if (st.rpSummary) {
    rpBlock = `\n\n${st.rpSummary}`;
  }

  const cap =
    `${header}\n\n` +
    `🏁 ${esc(reason)}\n` +
    `📊 ${esc(duel.p1_name)} <code>${st.i1.r}/${st.i1.w}</code>  vs  ${esc(duel.p2_name)} <code>${st.i2.r}/${st.i2.w}</code>\n` +
    `${payLine}${rpBlock}`;

  const kb = {
    inline_keyboard: [
      [
        { text: `🔁 Rematch (${duel.stake})`, callback_data: `dl:rm:${duel.id}` },
        { text: "🏆 Leaderboard", callback_data: `dl:rk:rp` }
      ]
    ]
  };
  return { cap, kb };
}
// =========================================================================
// 6. RANKED SETTLEMENT & ANTI-BOOST GUARD (MAX 3 RANKED DUELS/PAIR/DAY IST)
// =========================================================================
async function settleDuelRank(env, duel, winnerSide, isAfkWin = false) {
  const pot = calcPot(duel.stake);
  const [s1, s2] = await Promise.all([getDuelStat(env, duel.p1_id), getDuelStat(env, duel.p2_id)]);

  // Check IST midnight for same-opponent 3/day cap
  const istNow = Date.now() + 19800000;
  const istStart = Date.now() - (istNow % 86400000);
  const pairRow = await env.DB.prepare(
    `SELECT COUNT(*) AS cnt FROM club_duels
     WHERE status = 'done' AND stake >= ? AND updated_at >= ?
     AND ((p1_id = ? AND p2_id = ?) OR (p1_id = ? AND p2_id = ?))`
  ).bind(RANKED_MIN, istStart, duel.p1_id, duel.p2_id, duel.p2_id, duel.p1_id).first();

  const isRanked = duel.stake >= RANKED_MIN && Number(pairRow?.cnt || 0) <= 3;

  const sc1 = winnerSide === "p1" ? 1 : winnerSide === "tie" ? 0.5 : 0;
  const sc2 = winnerSide === "p2" ? 1 : winnerSide === "tie" ? 0.5 : 0;
  const tot1 = Number(s1.wins) + Number(s1.losses) + Number(s1.draws);
  const tot2 = Number(s2.wins) + Number(s2.losses) + Number(s2.draws);

  const d1 = isRanked ? calcEloDelta(s1.rp, s2.rp, sc1, tot1, duel.stake, isAfkWin && sc1 === 1) : 0;
  const d2 = isRanked ? calcEloDelta(s2.rp, s1.rp, sc2, tot2, duel.stake, isAfkWin && sc2 === 1) : 0;

  const nRp1 = Math.max(600, Number(s1.rp) + d1);
  const nRp2 = Math.max(600, Number(s2.rp) + d2);
  const st1 = sc1 === 1 ? Number(s1.streak) + 1 : 0;
  const st2 = sc2 === 1 ? Number(s2.streak) + 1 : 0;

  const upsert = `
    INSERT INTO club_duel_stats (
      user_id, rp, peak_rp, wins, losses, draws, streak, best_streak, coins_won, coins_lost, biggest_pot, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      rp = excluded.rp, peak_rp = MAX(peak_rp, excluded.peak_rp),
      wins = excluded.wins, losses = excluded.losses, draws = excluded.draws,
      streak = excluded.streak, best_streak = MAX(best_streak, excluded.best_streak),
      coins_won = excluded.coins_won, coins_lost = excluded.coins_lost,
      biggest_pot = MAX(biggest_pot, excluded.biggest_pot), updated_at = excluded.updated_at`;

  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(upsert).bind(
      duel.p1_id, nRp1, Math.max(s1.peak_rp, nRp1),
      s1.wins + (sc1 === 1 ? 1 : 0), s1.losses + (sc1 === 0 ? 1 : 0), s1.draws + (sc1 === 0.5 ? 1 : 0),
      st1, Math.max(s1.best_streak, st1),
      s1.coins_won + (sc1 === 1 ? pot - duel.stake : 0), s1.coins_lost + (sc1 === 0 ? duel.stake : 0),
      sc1 === 1 ? Math.max(s1.biggest_pot, pot) : s1.biggest_pot, now
    ),
    env.DB.prepare(upsert).bind(
      duel.p2_id, nRp2, Math.max(s2.peak_rp, nRp2),
      s2.wins + (sc2 === 1 ? 1 : 0), s2.losses + (sc2 === 0 ? 1 : 0), s2.draws + (sc2 === 0.5 ? 1 : 0),
      st2, Math.max(s2.best_streak, st2),
      s2.coins_won + (sc2 === 1 ? pot - duel.stake : 0), s2.coins_lost + (sc2 === 0 ? duel.stake : 0),
      sc2 === 1 ? Math.max(s2.biggest_pot, pot) : s2.biggest_pot, now
    )
  ]);

  if (!isRanked) {
    return duel.stake < RANKED_MIN
      ? `<i>🤝 Friendly Duel (&lt;${RANKED_MIN} 🪙) — No RP change</i>`
      : `<i>🛡️ Daily 3-duel RP cap reached vs this opponent — Coins settled, 0 RP</i>`;
  }
  const t1 = getDuelTier(nRp1);
  const t2 = getDuelTier(nRp2);
  const fmtD = (d) => (d >= 0 ? `+${d}` : `${d}`);
  return (
    `${d1 >= 0 ? "📈" : "📉"} <b>${esc(duel.p1_name)}:</b> <code>${s1.rp} → ${nRp1}</code> (<b>${fmtD(d1)} RP</b>) · ${t1.icon} ${t1.name}\n` +
    `${d2 >= 0 ? "📈" : "📉"} <b>${esc(duel.p2_name)}:</b> <code>${s2.rp} → ${nRp2}</code> (<b>${fmtD(d2)} RP</b>) · ${t2.icon} ${t2.name}`
  );
}

// =========================================================================
// 7. PUBLIC COMMANDS: /pduel <amount> & /pduelrank
// =========================================================================
export async function showDuelChallenge(env, origin, chatId, userId, firstName, args, replyMsg = null, replyToId = null) {
  await ensureDuelSchema(env);
  const { user } = await ensureClubUser(env, userId, firstName);
  const stake = parseInt(String(args || "").trim().split(/\s+/)[0] || "0", 10);

  if (!stake || isNaN(stake) || stake < MIN_STAKE || stake > MAX_STAKE) {
    return tg(env, "sendMessage", {
      chat_id: chatId,
      reply_to_message_id: replyToId || undefined,
      parse_mode: "HTML",
      text:
        `⚔️ <b>PRIME PITCH · 3-BALL PVP DUEL</b>\n\n` +
        `Usage: <code>/pduel 500</code> <i>(reply to a friend, or send open to GC)</i>\n` +
        `🪙 Stake Cap: <code>${MIN_STAKE} – ${MAX_STAKE}</code> Pitch Coins <i>(5% fee)</i>\n` +
        `🏅 Ranked: <code>${RANKED_MIN}+</code> coins  ·  Check ranks: <code>/pduelrank</code>`
    });
  }

  if (Number(user.coins || 0) < stake) {
    return tg(env, "sendMessage", {
      chat_id: chatId, reply_to_message_id: replyToId || undefined, parse_mode: "HTML",
      text: `❌ You need <b>${stake} 🪙</b> to challenge (Wallet: <code>${user.coins}</code>).`
    });
  }

  let p2Id = "";
  let p2Name = "";
  if (replyMsg?.from && !replyMsg.from.is_bot && String(replyMsg.from.id) !== String(userId)) {
    p2Id = String(replyMsg.from.id);
    const { user: u2 } = await ensureClubUser(env, p2Id, replyMsg.from.first_name || "Rival");
    p2Name = u2.club_name || replyMsg.from.first_name || "Rival";
  }

  const now = Date.now();
  const initSt = { i1: { r: 0, w: 0, b: [] }, i2: { r: 0, w: 0, b: [] }, lastNote: "" };
  const ins = await env.DB.prepare(
    `INSERT INTO club_duels (chat_id, p1_id, p1_name, p2_id, p2_name, stake, status, state_json, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?, ?, ?)`
  ).bind(String(chatId), String(userId), user.club_name || firstName, p2Id, p2Name, stake, JSON.stringify(initSt), now, now).run();

  const duelId = ins.meta?.last_row_id;
  const duel = { id: duelId, p1_id: String(userId), p1_name: user.club_name || firstName, p2_id: p2Id, p2_name: p2Name, stake };
  const [s1, s2] = await Promise.all([getDuelStat(env, userId), p2Id ? getDuelStat(env, p2Id) : Promise.resolve({ rp: 1000 })]);

  const v = buildLobbyView(duel, s1, s2);
  const png = cardPngUrl(origin, `/img/clubduel?id=${duelId}&t=${now}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function showDuelRank(env, origin, chatId, userId, firstName, replyToId = null, sortBy = "rp") {
  await ensureDuelSchema(env);
  await ensureClubUser(env, userId, firstName);
  const orderCol = sortBy === "profit" ? "(s.coins_won - s.coins_lost) DESC" : sortBy === "streak" ? "s.best_streak DESC" : "s.rp DESC";
  const [me, topRes] = await Promise.all([
    getDuelStat(env, userId),
    env.DB.prepare(
      `SELECT s.*, u.club_name FROM club_duel_stats s
       LEFT JOIN club_users u ON u.user_id = s.user_id
       ORDER BY ${orderCol} LIMIT 10`
    ).all()
  ]);

  const myTier = getDuelTier(me.rp);
  const myNet = Number(me.coins_won || 0) - Number(me.coins_lost || 0);
  const list = (topRes.results || []).map((r, i) => {
    const t = getDuelTier(r.rp);
    const net = Number(r.coins_won || 0) - Number(r.coins_lost || 0);
    const val = sortBy === "profit" ? `${net >= 0 ? "+" : ""}${net} 🪙` : sortBy === "streak" ? `🔥 ${r.best_streak}W` : `${t.icon} <b>${r.rp}</b> RP`;
    return `${i + 1}. <b>${esc(r.club_name || "Manager")}</b> — ${val} <i>(${r.wins}W-${r.losses}L)</i>`;
  }).join("\n") || "<i>No ranked duels completed yet!</i>";

  const text =
    `🏆 <b>PRIME PITCH · DUEL RANKINGS</b>\n\n` +
    `👤 <b>Your Rank:</b> ${myTier.icon} <b>${myTier.name}</b> (<code>${me.rp} RP</code> · Peak ${me.peak_rp})\n` +
    `📊 Record: <code>${me.wins}W-${me.losses}L-${me.draws}D</code>  ·  Net: <code>${myNet >= 0 ? "+" : ""}${myNet} 🪙</code>  ·  🔥 ${me.streak}W\n\n` +
    `<b>Top 10 (${sortBy === "profit" ? "Net Profit" : sortBy === "streak" ? "Best Streak" : "Rating Points"})</b>\n<blockquote>${list}</blockquote>`;

  const kb = {
    inline_keyboard: [[
      { text: `${sortBy === "rp" ? "✅ " : ""}🏆 RP`, callback_data: "dl:rk:rp" },
      { text: `${sortBy === "profit" ? "✅ " : ""}🪙 Profit`, callback_data: "dl:rk:profit" },
      { text: `${sortBy === "streak" ? "✅ " : ""}🔥 Streak`, callback_data: "dl:rk:streak" }
    ]]
  };
  return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId || undefined, text, parse_mode: "HTML", reply_markup: kb });
}

// =========================================================================
// 8. CALLBACK HANDLER (ATOMIC LOCK · AUTO-REFUND · ZERO-LAG BLIND PICKS)
// =========================================================================
export async function handleClubDuelCallback(env, origin, cb) {
  await ensureDuelSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const uid = String(cb.from.id);
  const uname = cb.from.first_name || "Manager";
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;

  const toast = (text, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (act === "rk") {
    await toast("Leaderboard loaded");
    return showDuelRank(env, origin, chatId, uid, uname, null, parts[2] || "rp");
  }

  const duelId = parseInt(parts[2] || "0", 10);
  const duel = await env.DB.prepare("SELECT * FROM club_duels WHERE id = ?").bind(duelId).first();
  if (!duel) return toast("Duel not found!", true);

  const swapMedia = (cap, kb) =>
    tg(env, "editMessageMedia", {
      chat_id: chatId, message_id: msgId,
      media: { type: "photo", media: cardPngUrl(origin, `/img/clubduel?id=${duelId}&t=${Date.now()}`), caption: cap, parse_mode: "HTML" },
      reply_markup: kb
    });
  const editCap = (cap, kb) =>
    tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption: cap, parse_mode: "HTML", reply_markup: kb });

  // --- CANCEL OPEN DUEL ---
  if (act === "can") {
    if (duel.status !== "open") return toast("Duel already started/closed!", true);
    if (uid !== duel.p1_id && uid !== duel.p2_id) return toast("Only players in this duel can cancel!", true);
    await env.DB.prepare("UPDATE club_duels SET status = 'cancelled', updated_at = ? WHERE id = ? AND status = 'open'").bind(Date.now(), duelId).run();
    await toast("Duel cancelled");
    return editCap(`❌ <b>DUEL CANCELLED</b> by ${esc(uname)}.`, { inline_keyboard: [] });
  }

  // --- ACCEPT DUEL (ATOMIC COIN LOCK + AUTO-REFUND GUARD) ---
  if (act === "acc") {
    if (duel.status !== "open") return toast("This challenge is no longer open!", true);
    if (Date.now() - Number(duel.created_at) > LOBBY_TTL_MS) {
      await env.DB.prepare("UPDATE club_duels SET status = 'expired', updated_at = ? WHERE id = ?").bind(Date.now(), duelId).run();
      return toast("Challenge expired (2 min limit)!", true);
    }
    if (uid === duel.p1_id) return toast("You can't accept your own challenge!", true);
    if (duel.p2_id && uid !== duel.p2_id) return toast(`This challenge is reserved for ${duel.p2_name}!`, true);

    const { user: u2 } = await ensureClubUser(env, uid, uname);
    const p2Club = u2.club_name || uname;
    const stake = Number(duel.stake);
    let p1Ded = false, p2Ded = false;

    try {
      const r1 = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?").bind(stake, duel.p1_id, stake).run();
      if (!r1.meta?.changes) return toast(`${duel.p1_name} no longer has ${stake} coins!`, true);
      p1Ded = true;

      const r2 = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?").bind(stake, uid, stake).run();
      if (!r2.meta?.changes) {
        await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(stake, duel.p1_id).run();
        return toast(`You need ${stake} Pitch Coins to accept!`, true);
      }
      p2Ded = true;

      const st = { i1: { r: 0, w: 0, b: [] }, i2: { r: 0, w: 0, b: [] }, lastNote: `${duel.p1_name} bats first!` };
      const now = Date.now();
      await env.DB.prepare(
        "UPDATE club_duels SET status = 'live', p2_id = ?, p2_name = ?, inn = 1, ball_seq = 0, bat_pick = '', bowl_pick = '', state_json = ?, updated_at = ? WHERE id = ? AND status = 'open'"
      ).bind(uid, p2Club, JSON.stringify(st), now, duelId).run();

      const liveDuel = { ...duel, status: "live", p2_id: uid, p2_name: p2Club, inn: 1, ball_seq: 0, bat_pick: "", bowl_pick: "" };
      await toast("⚔️ Stakes locked! Pick your move!");
      const v = buildLiveView(liveDuel, st);
      return swapMedia(v.cap, v.kb);
    } catch {
      if (p1Ded) await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(stake, duel.p1_id).run();
      if (p2Ded) await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(stake, uid).run();
      return toast("Error starting duel — any deducted coins were auto-refunded!", true);
    }
  }

  // --- BLIND MOVE SELECTION ---
  if (act === "mv") {
    if (duel.status !== "live") return toast("Duel is already finished!", true);
    const side = parts[3]; // "b" or "w"
    const move = parts[4];
    const batId = duel.inn === 1 ? duel.p1_id : duel.p2_id;
    const bwlId = duel.inn === 1 ? duel.p2_id : duel.p1_id;

    if (side === "b" && uid !== batId) return toast("You are BOWLING this innings — tap the bottom row!", true);
    if (side === "w" && uid !== bwlId) return toast("You are BATTING this innings — tap the top row!", true);

    const col = side === "b" ? "bat_pick" : "bowl_pick";
    if (duel[col]) return toast("Move already locked! Waiting for opponent.", true);

    await env.DB.prepare(`UPDATE club_duels SET ${col} = ?, updated_at = ? WHERE id = ? AND status = 'live'`).bind(move, Date.now(), duelId).run();
    const fresh = await env.DB.prepare("SELECT * FROM club_duels WHERE id = ?").bind(duelId).first();
    const st = parseState(fresh.state_json);

    // If only 1 player locked -> instant caption edit (zero image lag!)
    if (!fresh.bat_pick || !fresh.bowl_pick) {
      await toast("✅ Move locked! Waiting for rival...");
      const v = buildLiveView(fresh, st);
      return editCap(v.cap, v.kb);
    }

    // Both locked -> resolve ball!
    const res = resolveDuelBall(fresh.bat_pick, fresh.bowl_pick);
    const cur = fresh.inn === 1 ? st.i1 : st.i2;
    cur.r += res.r;
    cur.w += res.w;
    cur.b.push(res.w ? "W" : String(res.r));
    st.lastNote = res.txt;

    let nextInn = fresh.inn;
    let nextSeq = fresh.ball_seq + 1;
    let winnerSide = null;
    let reason = "";

    const chased = fresh.inn === 2 && cur.r > st.i1.r;
    const innOver = nextSeq >= 3 || cur.w >= 2 || chased;

    if (innOver && fresh.inn === 1) {
      nextInn = 2;
      nextSeq = 0;
      st.lastNote = `${res.txt} · Target: ${st.i1.r + 1}!`;
    } else if (innOver && fresh.inn === 2) {
      if (st.i2.r > st.i1.r) { winnerSide = "p2"; reason = `${fresh.p2_name} chased ${st.i1.r + 1} with ${3 - nextSeq}b left!`; }
      else if (st.i1.r > st.i2.r) { winnerSide = "p1"; reason = `${fresh.p1_name} defended ${st.i1.r} by ${st.i1.r - st.i2.r} runs!`; }
      else { winnerSide = "tie"; reason = `Deadlocked at ${st.i1.r} runs each!`; }
    }

    if (winnerSide) {
      const pot = calcPot(fresh.stake);
      const lock = await env.DB.prepare("UPDATE club_duels SET status = 'done', bat_pick = '', bowl_pick = '', updated_at = ? WHERE id = ? AND status = 'live'").bind(Date.now(), duelId).run();
      if (!lock.meta?.changes) return toast("Already settled!");

      if (winnerSide === "tie") {
        await env.DB.batch([
          env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(fresh.stake, fresh.p1_id),
          env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(fresh.stake, fresh.p2_id)
        ]);
      } else {
        const winId = winnerSide === "p1" ? fresh.p1_id : fresh.p2_id;
        await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(pot, winId).run();
      }
      st.winnerSide = winnerSide;
      st.reason = reason;
      st.rpSummary = await settleDuelRank(env, fresh, winnerSide, false);
      await env.DB.prepare("UPDATE club_duels SET state_json = ? WHERE id = ?").bind(JSON.stringify(st), duelId).run();

      await toast(winnerSide === "tie" ? "🤝 Duel Tied!" : "🏆 Duel Finished!");
      const v = buildEndView(fresh, st, winnerSide, reason);
      return swapMedia(v.cap, v.kb);
    }

    await env.DB.prepare(
      "UPDATE club_duels SET inn = ?, ball_seq = ?, bat_pick = '', bowl_pick = '', state_json = ?, updated_at = ? WHERE id = ?"
    ).bind(nextInn, nextSeq, JSON.stringify(st), Date.now(), duelId).run();

    const upd = { ...fresh, inn: nextInn, ball_seq: nextSeq, bat_pick: "", bowl_pick: "" };
    await toast(res.txt);
    const v = buildLiveView(upd, st);
    return swapMedia(v.cap, v.kb);
  }

  // --- 90s AFK TIMEOUT ---
  if (act === "forf") {
    if (duel.status !== "live") return toast("Duel is already finished!", true);
    if (uid !== duel.p1_id && uid !== duel.p2_id) return toast("You aren't in this duel!", true);
    const elapsed = Date.now() - Number(duel.updated_at);
    if (elapsed < TURN_TTL_MS) return toast(`Wait ${Math.ceil((TURN_TTL_MS - elapsed) / 1000)}s more to claim AFK!`, true);

    const lock = await env.DB.prepare("UPDATE club_duels SET status = 'done', updated_at = ? WHERE id = ? AND status = 'live'").bind(Date.now(), duelId).run();
    if (!lock.meta?.changes) return toast("Already settled!");

    const st = parseState(duel.state_json);
    const batIsP1 = duel.inn === 1;
    let winnerSide = "tie";
    let reason = "Mutual inactivity — 100% refunded!";
    if (duel.bat_pick && !duel.bowl_pick) { winnerSide = batIsP1 ? "p1" : "p2"; reason = "Opponent timed out (90s AFK)!"; }
    else if (duel.bowl_pick && !duel.bat_pick) { winnerSide = batIsP1 ? "p2" : "p1"; reason = "Opponent timed out (90s AFK)!"; }

    if (winnerSide === "tie") {
      await env.DB.batch([
        env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(duel.stake, duel.p1_id),
        env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(duel.stake, duel.p2_id)
      ]);
    } else {
      const winId = winnerSide === "p1" ? duel.p1_id : duel.p2_id;
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(calcPot(duel.stake), winId).run();
    }
    st.winnerSide = winnerSide;
    st.reason = reason;
    st.rpSummary = await settleDuelRank(env, duel, winnerSide, winnerSide !== "tie");
    await env.DB.prepare("UPDATE club_duels SET state_json = ? WHERE id = ?").bind(JSON.stringify(st), duelId).run();

    await toast("⏱️ Timeout settled!");
    const v = buildEndView(duel, st, winnerSide, reason);
    return swapMedia(v.cap, v.kb);
  }

  // --- 1-TAP REMATCH ---
  if (act === "rm") {
    if (uid !== duel.p1_id && uid !== duel.p2_id) return toast("Only duelists can rematch!", true);
    const oppId = uid === duel.p1_id ? duel.p2_id : duel.p1_id;
    const oppName = uid === duel.p1_id ? duel.p2_name : duel.p1_name;
    await toast("Sending rematch...");
    return showDuelChallenge(env, origin, chatId, uid, uname, String(duel.stake), { from: { id: Number(oppId), first_name: oppName, is_bot: false } });
  }

  return toast("Done");
}
// =========================================================================
// 9. 4:3 (1200 x 900) BROADCAST SVG RENDERER (TELEGRAM PFP + RANK BADGES)
// =========================================================================
export async function renderClubDuelSvg(env, sp) {
  await ensureDuelSchema(env);
  const duelId = parseInt(sp.get("id") || "0", 10);
  const duel = await env.DB.prepare("SELECT * FROM club_duels WHERE id = ?").bind(duelId).first();
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  if (!duel) return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><rect width="1200" height="900" fill="#060911"/></svg>`;

  const st = parseState(duel.state_json);
  const pot = calcPot(duel.stake);
  const bgPath = duel.status === "done"
    ? "assets/tour/mom_victory.jpg"
    : duel.status === "live"
      ? "assets/duel/duel_live.jpg"
      : "assets/duel/duel_vs.jpg";

  const [bgUri, s1, s2, pfp1, pfp2] = await Promise.all([
    fetchGitHubAsset(bgPath),
    getDuelStat(env, duel.p1_id),
    duel.p2_id ? getDuelStat(env, duel.p2_id) : Promise.resolve({ rp: 1000 }),
    fetchTgAvatar(env, duel.p1_id),
    duel.p2_id ? fetchTgAvatar(env, duel.p2_id) : Promise.resolve(null)
  ]);

  const t1 = getDuelTier(s1.rp);
  const t2 = getDuelTier(s2.rp);
  const p1Name = String(duel.p1_name || "CHALLENGER").toUpperCase().slice(0, 14);
  const p2Name = String(duel.p2_name || "OPEN SLOT").toUpperCase().slice(0, 14);

  let topRight = duel.status === "open" ? "OPEN CHALLENGE" : duel.status === "done" ? "FULL TIME" : `INN ${duel.inn} · BALL ${Math.min(3, duel.ball_seq + 1)}/3`;
  if (duel.status === "live" && duel.inn === 2) {
    const need = Math.max(0, (st.i1?.r || 0) + 1 - (st.i2?.r || 0));
    topRight = `NEED ${need} OFF ${Math.max(0, 3 - duel.ball_seq)}B`;
  }

  const verdict = duel.status === "open"
    ? `STAKE ${duel.stake} COINS EACH  ·  WINNER TAKES ${pot} COINS`
    : duel.status === "done"
      ? (st.reason || "DUEL COMPLETE").toUpperCase().slice(0, 44)
      : (st.lastNote || "BLIND 3-BALL MIND GAME · LOCK YOUR MOVE").toUpperCase().slice(0, 44);

  const orbs = (arr, startX) => Array.from({ length: 3 }, (_, i) => {
    const v = arr?.[i] ?? "";
    const cx = startX + i * 86;
    const fill = v === "W" ? "#DC2626" : v === "6" ? "#D97706" : v === "4" ? "#0284C7" : v ? "#1E293B" : "#0B1120";
    const strk = v === "W" ? "#FCA5A5" : v === "6" ? "#FDE047" : v === "4" ? "#38BDF8" : "#334155";
    return `<circle cx="${cx}" cy="816" r="28" fill="${fill}" stroke="${strk}" stroke-width="2.5"/>
      <text x="${cx}" y="825" text-anchor="middle" font-family="${FONT}" font-size="25" font-weight="900" fill="#FFFFFF">${esc(v || "·")}</text>`;
  }).join("");

  const role1 = duel.status === "live" ? (duel.inn === 1 ? "BATTING" : "BOWLING") : "CHALLENGER";
  const role2 = duel.status === "live" ? (duel.inn === 2 ? "BATTING" : "BOWLING") : (duel.p2_id ? "OPPONENT" : "ANYONE CAN JOIN");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900" viewBox="0 0 1200 900">
    <defs>
      <clipPath id="c1"><circle cx="285" cy="316" r="96"/></clipPath>
      <clipPath id="c2"><circle cx="915" cy="316" r="96"/></clipPath>
    </defs>

    <rect width="1200" height="900" fill="#060911"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1200" height="900" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="1200" height="900" fill="#04070F" fill-opacity="0.58"/>

    <!-- Top Bar (y: 30..148) -->
    <rect x="40" y="30" width="1120" height="118" rx="22" fill="#070B14" fill-opacity="0.92" stroke="#D4AF37" stroke-opacity="0.7" stroke-width="2"/>
    <rect x="64" y="64" width="196" height="50" rx="14" fill="#38BDF8"/>
    <text x="162" y="97" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#050811">PDUEL · 3-BALL</text>

    <text x="600" y="76" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="2.4" fill="#94A3B8">WINNER POT (5% FEE)</text>
    <text x="600" y="124" text-anchor="middle" font-family="${FONT}" font-size="42" font-weight="900" fill="#FDE047">${pot.toLocaleString()} COINS</text>

    <rect x="854" y="54" width="282" height="70" rx="14" fill="#0E1526" stroke="#334155" stroke-width="1.6"/>
    <text x="995" y="98" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FFFFFF">${esc(topRight)}</text>

    <!-- Left Player Card (P1) -->
    <rect x="40" y="174" width="490" height="428" rx="24" fill="#070B14" fill-opacity="0.88" stroke="#38BDF8" stroke-width="2.2"/>
    <circle cx="285" cy="316" r="102" fill="#0B1220" stroke="#38BDF8" stroke-width="4"/>
    <g clip-path="url(#c1)">
      ${pfp1
        ? `<image href="${pfp1}" x="189" y="220" width="192" height="192" preserveAspectRatio="xMidYMid slice"/>`
        : `<rect x="189" y="220" width="192" height="192" fill="#0F172A"/><text x="285" y="340" text-anchor="middle" font-family="${FONT}" font-size="68" font-weight="900" fill="#38BDF8">${esc(initialsOf(p1Name))}</text>`}
    </g>
    <rect x="195" y="190" width="180" height="32" rx="16" fill="#0B1324" stroke="#38BDF8" stroke-width="1.4"/>
    <text x="285" y="212" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" fill="#38BDF8">${role1}</text>
    <text x="285" y="466" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="#FFFFFF">${esc(p1Name)}</text>
    <rect x="145" y="484" width="280" height="38" rx="19" fill="${t1.bg}" stroke="${t1.col}" stroke-width="1.6"/>
    <text x="285" y="510" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="${t1.col}">${esc(t1.name.toUpperCase())}  ·  ${s1.rp} RP</text>
    <text x="285" y="576" text-anchor="middle" font-family="${FONT}" font-size="48" font-weight="900" fill="#FDE047">${st.i1?.r || 0}/${st.i1?.w || 0}</text>

    <!-- Center VS Orb -->
    <circle cx="600" cy="388" r="52" fill="#070B14" stroke="#FDE047" stroke-width="3.2"/>
    <text x="600" y="402" text-anchor="middle" font-family="${FONT}" font-size="38" font-weight="900" fill="#FDE047">VS</text>

    <!-- Right Player Card (P2) -->
    <rect x="670" y="174" width="490" height="428" rx="24" fill="#070B14" fill-opacity="0.88" stroke="#F97316" stroke-width="2.2"/>
    <circle cx="915" cy="316" r="102" fill="#0B1220" stroke="#F97316" stroke-width="4"/>
    <g clip-path="url(#c2)">
      ${pfp2
        ? `<image href="${pfp2}" x="819" y="220" width="192" height="192" preserveAspectRatio="xMidYMid slice"/>`
        : `<rect x="819" y="220" width="192" height="192" fill="#0F172A"/><text x="915" y="340" text-anchor="middle" font-family="${FONT}" font-size="68" font-weight="900" fill="#FB923C">${esc(duel.p2_id ? initialsOf(p2Name) : "?")}</text>`}
    </g>
    <rect x="825" y="190" width="180" height="32" rx="16" fill="#0B1324" stroke="#F97316" stroke-width="1.4"/>
    <text x="915" y="212" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" fill="#FB923C">${role2}</text>
    <text x="915" y="466" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="#FFFFFF">${esc(p2Name)}</text>
    <rect x="775" y="484" width="280" height="38" rx="19" fill="${t2.bg}" stroke="${t2.col}" stroke-width="1.6"/>
    <text x="915" y="510" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="${t2.col}">${duel.p2_id ? `${esc(t2.name.toUpperCase())}  ·  ${s2.rp} RP` : "WAITING FOR RIVAL"}</text>
    <text x="915" y="576" text-anchor="middle" font-family="${FONT}" font-size="48" font-weight="900" fill="#FDE047">${st.i2?.r || 0}/${st.i2?.w || 0}</text>

    <!-- Verdict Strip (y: 626..716) -->
    <rect x="40" y="626" width="1120" height="90" rx="20" fill="#0B1220" fill-opacity="0.94" stroke="#FDE047" stroke-opacity="0.65" stroke-width="2"/>
    <text x="600" y="681" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FDE047">${esc(verdict)}</text>

    <!-- 3-Ball Tracker Strip (y: 740..870) -->
    <rect x="40" y="740" width="546" height="130" rx="20" fill="#070B14" fill-opacity="0.94" stroke="#38BDF8" stroke-opacity="0.55" stroke-width="1.6"/>
    <text x="68" y="782" font-family="${FONT}" font-size="18" font-weight="900" fill="#38BDF8">INN 1 · ${esc(p1Name)}</text>
    ${orbs(st.i1?.b, 140)}

    <rect x="614" y="740" width="546" height="130" rx="20" fill="#070B14" fill-opacity="0.94" stroke="#F97316" stroke-opacity="0.55" stroke-width="1.6"/>
    <text x="642" y="782" font-family="${FONT}" font-size="18" font-weight="900" fill="#FB923C">INN 2 · ${esc(p2Name)}</text>
    ${orbs(st.i2?.b, 714)}
  </svg>`;
}
