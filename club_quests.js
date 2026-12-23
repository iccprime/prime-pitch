import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { CLUB_POOL, RARITY_META, getCardById, unpackCard } from "./club_pool.js";
import { ensureClubUser } from "./club.js";

export const CLUB_QUEST_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_quests_prog (
    period_key TEXT, user_id TEXT, qid TEXT,
    prog INTEGER DEFAULT 0, claimed INTEGER DEFAULT 0,
    PRIMARY KEY (period_key, user_id, qid)
  )`,
  `CREATE TABLE IF NOT EXISTS club_quest_opp_daily (
    day_key TEXT, user_id TEXT, opp_id TEXT, wins INTEGER DEFAULT 0,
    PRIMARY KEY (day_key, user_id, opp_id)
  )`
];

let _qMig = false;
async function ensureQuestSchema(env) {
  if (_qMig) return;
  for (const q of CLUB_QUEST_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _qMig = true;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let _allCache = null;
function allCards() {
  if (!_allCache) _allCache = CLUB_POOL.map((row) => unpackCard(row, 0));
  return _allCache;
}

function dayKey() {
  return new Date().toISOString().slice(0, 10);
}

function getMondayUtcMs(now = Date.now()) {
  const d = new Date(now);
  const diffToMon = (d.getUTCDay() + 6) % 7;
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - diffToMon);
}

function weekKey() {
  return `W:${new Date(getMondayUtcMs()).toISOString().slice(0, 10)}`;
}

function dailyResetLeft() {
  const now = new Date();
  const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
  const s = Math.max(0, Math.floor((next - now.getTime()) / 1000));
  return `${String(Math.floor(s / 3600)).padStart(2, "0")}H ${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}M`;
}

function weeklyResetLeft() {
  const nextMon = getMondayUtcMs() + 7 * 86400000;
  const s = Math.max(0, Math.floor((nextMon - Date.now()) / 1000));
  return `${Math.floor(s / 86400)}D ${Math.floor((s % 86400) / 3600)}H`;
}

const DAILY_POOL = [
  { id: "d_bnd",  name: "Boundary Blitz",  desc: "Hit 6 boundaries (4s/6s) in /play",          req: 6, coins: 80, col: "#38BDF8" },
  { id: "d_anc",  name: "Anchor Knock",    desc: "Score 30+ runs with 1 batter in /play",      req: 1, coins: 90, col: "#D4AF37" },
  { id: "d_wkt",  name: "Wicket Cartel",   desc: "Take 4 wickets in /play matches",            req: 4, coins: 85, col: "#34D399" },
  { id: "d_win",  name: "Matchday Winner", desc: "Win 1 Club match (/play)",                   req: 1, coins: 90, col: "#F5B841" },
  { id: "d_play", name: "Club Grinder",    desc: "Complete 2 Club matches (/play)",            req: 2, coins: 70, col: "#A855F7" },
  { id: "d_act",  name: "Arena & Scout",   desc: "Run /scout 2x or win 1 Arena round",         req: 2, coins: 60, col: "#38BDF8" }
];

const DAILY_SWEEP = {
  id: "d_sweep", name: "Daily Sweep Bonus",
  coins: 100, pack: { name: "Quest Spark Pack", minOvr: 74, maxOvr: 83, label: "74-83 OVR PACK" }
};

const WEEKLY_LIST = [
  { id: "w_bnd", name: "Carnage Club",    desc: "Hit 30 boundaries (4s/6s) in /play", req: 30, coins: 250, col: "#38BDF8", pack: { name: "Quest Rare Pack",  minOvr: 78, maxOvr: 85, label: "78-85 OVR PACK" } },
  { id: "w_wkt", name: "Lethal Attack",   desc: "Take 20 wickets in /play matches",   req: 20, coins: 300, col: "#A855F7", pack: { name: "Quest Epic Pack",  minOvr: 82, maxOvr: 87, label: "82-87 OVR PACK" } },
  { id: "w_win", name: "Pitch Dominator", desc: "Win 8 Club matches (/play)",         req: 8,  coins: 450, col: "#D4AF37", pack: { name: "Quest Elite Pack", minOvr: 84, maxOvr: 89, label: "84-89 OVR PACK" } }
];

const WEEKLY_SWEEP = {
  id: "w_sweep", name: "Weekly Grand Sweep",
  coins: 0, pack: { name: "Marquee Quest Pack", minOvr: 86, maxOvr: 92, label: "86-92 OVR PACK" }
};

function getTodaysDailies(dk = dayKey()) {
  const arr = [...DAILY_POOL];
  let seed = 2166136261;
  for (let i = 0; i < dk.length; i++) {
    seed ^= dk.charCodeAt(i);
    seed = Math.imul(seed, 16777619);
  }
  for (let i = arr.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr.slice(0, 3);
}

function rollCappedCard(minOvr, maxOvr) {
  const pool = allCards().filter((c) => c.ovr >= minOvr && c.ovr <= maxOvr);
  const src = pool.length ? pool : allCards().filter((c) => c.ovr <= maxOvr);
  return src[Math.floor(Math.random() * src.length)] || allCards()[0];
}

async function loadProgMap(env, periodKey, userId) {
  const res = await env.DB.prepare(
    "SELECT qid, prog, claimed FROM club_quests_prog WHERE period_key = ? AND user_id = ?"
  ).bind(periodKey, userId).all();
  const map = {};
  for (const r of res.results || []) map[r.qid] = { prog: r.prog || 0, claimed: r.claimed || 0 };
  return map;
}

async function incQuest(env, periodKey, userId, qid, delta) {
  if (!delta || delta <= 0) return;
  await env.DB.prepare(
    `INSERT INTO club_quests_prog (period_key, user_id, qid, prog, claimed) VALUES (?, ?, ?, ?, 0)
     ON CONFLICT(period_key, user_id, qid) DO UPDATE SET prog = prog + excluded.prog`
  ).bind(periodKey, userId, qid, delta).run();
}

export async function trackScoutOrArenaQuest(env, userId, delta = 1) {
  try {
    await ensureQuestSchema(env);
    const dk = dayKey();
    const todays = getTodaysDailies(dk);
    if (!todays.some((q) => q.id === "d_act")) return;
    await incQuest(env, `D:${dk}`, String(userId), "d_act", delta);
  } catch {}
}

// Called from finalizeMatch in club_match.js for both managers (never forfeits)
export async function trackMatchQuests(env, winnerTeam, loserTeam) {
  await ensureQuestSchema(env);
  const dk = dayKey();
  const dKey = `D:${dk}`;
  const wKey = weekKey();
  const todays = new Set(getTodaysDailies(dk).map((q) => q.id));

  // Enforce max 4 wins/day vs same opponent for Weekly Dominator quest
  let countWin = true;
  const opp = await env.DB.prepare(
    "SELECT wins FROM club_quest_opp_daily WHERE day_key = ? AND user_id = ? AND opp_id = ?"
  ).bind(dk, String(winnerTeam.uid), String(loserTeam.uid)).first();
  if ((opp?.wins || 0) >= 4) countWin = false;
  else {
    await env.DB.prepare(
      `INSERT INTO club_quest_opp_daily (day_key, user_id, opp_id, wins) VALUES (?, ?, ?, 1)
       ON CONFLICT(day_key, user_id, opp_id) DO UPDATE SET wins = wins + 1`
    ).bind(dk, String(winnerTeam.uid), String(loserTeam.uid)).run();
  }

  const newlyDone = [];
  const processTeam = async (team, isWinner) => {
    const uid = String(team.uid);
    const beforeD = await loadProgMap(env, dKey, uid);
    const beforeW = await loadProgMap(env, wKey, uid);

    const bounds = team.xi.reduce((s, p) => s + (p.fours || 0) + (p.sixes || 0), 0);
    const wkts = team.xi.reduce((s, p) => s + (p.wkts || 0), 0);
    const anchor = team.xi.some((p) => (p.runs || 0) >= 30) ? 1 : 0;

    if (todays.has("d_bnd") && bounds > 0) await incQuest(env, dKey, uid, "d_bnd", bounds);
    if (todays.has("d_anc") && anchor > 0) await incQuest(env, dKey, uid, "d_anc", 1);
    if (todays.has("d_wkt") && wkts > 0) await incQuest(env, dKey, uid, "d_wkt", wkts);
    if (todays.has("d_win") && isWinner) await incQuest(env, dKey, uid, "d_win", 1);
    if (todays.has("d_play")) await incQuest(env, dKey, uid, "d_play", 1);

    if (bounds > 0) await incQuest(env, wKey, uid, "w_bnd", bounds);
    if (wkts > 0) await incQuest(env, wKey, uid, "w_wkt", wkts);
    if (isWinner && countWin) await incQuest(env, wKey, uid, "w_win", 1);

    const afterD = await loadProgMap(env, dKey, uid);
    const afterW = await loadProgMap(env, wKey, uid);

    for (const q of getTodaysDailies(dk)) {
      if ((beforeD[q.id]?.prog || 0) < q.req && (afterD[q.id]?.prog || 0) >= q.req) {
        newlyDone.push(`${esc(team.name)}: ${q.name}`);
      }
    }
    for (const q of WEEKLY_LIST) {
      if ((beforeW[q.id]?.prog || 0) < q.req && (afterW[q.id]?.prog || 0) >= q.req) {
        newlyDone.push(`${esc(team.name)}: ${q.name} (Weekly)`);
      }
    }
  };

  await processTeam(winnerTeam, true);
  await processTeam(loserTeam, false);

  if (!newlyDone.length) return null;
  return `📜  <b>Quest Complete!</b>  ${newlyDone.slice(0, 3).join("  ·  ")} — <i>Type /clubquests to claim!</i>`;
}

async function buildQuestView(env, uid, tab = "d") {
  const isW = tab === "w";
  const pKey = isW ? weekKey() : `D:${dayKey()}`;
  const list = isW ? WEEKLY_LIST : getTodaysDailies();
  const sweep = isW ? WEEKLY_SWEEP : DAILY_SWEEP;
  const prog = await loadProgMap(env, pKey, uid);

  const claimBtns = [];
  let doneCount = 0;
  for (const q of list) {
    const st = prog[q.id] || { prog: 0, claimed: 0 };
    const isDone = st.prog >= q.req;
    if (isDone) doneCount++;
    if (isDone && !st.claimed) {
      claimBtns.push({ text: `🎁 Claim ${q.name.split(" ")[0]}`, callback_data: `cq:clm:${uid}:${tab}:${q.id}` });
    }
  }

  const rows = [];
  for (let i = 0; i < claimBtns.length; i += 2) {
    const r = [claimBtns[i]];
    if (claimBtns[i + 1]) r.push(claimBtns[i + 1]);
    rows.push(r);
  }

  const sweepClaimed = prog[sweep.id]?.claimed === 1;
  if (doneCount >= 3 && !sweepClaimed) {
    rows.push([{ text: `🏆 Claim ${sweep.name}!`, callback_data: `cq:clm:${uid}:${tab}:${sweep.id}` }]);
  }

  rows.push([
    { text: isW ? "📅 Daily Quests" : "🏆 Weekly Quests", callback_data: `cq:tab:${uid}:${isW ? "d" : "w"}` },
    { text: "🔄 Refresh", callback_data: `cq:tab:${uid}:${tab}` }
  ]);
  rows.push([{ text: "📦 Club Vault Shop", callback_data: `cs:tab:${uid}:1` }]);

  const resetStr = isW ? weeklyResetLeft() : dailyResetLeft();
  const cap = isW
    ? `🏆  <b>WEEKLY PRESTIGE QUESTS</b>  ·  <i>Resets in ${resetStr}</i>\n\n` +
      `Complete all 3 for a <b>Marquee Pack (86–92 OVR Cap)</b>!\n` +
      `<i>Progress tracks automatically after every completed /play match.</i>`
    : `📜  <b>DAILY QUEST MISSIONS</b>  ·  <i>Resets in ${resetStr}</i>\n\n` +
      `Clear all 3 for <b>+100 🪙 + Quest Spark Pack (74–83 OVR Cap)</b>!\n` +
      `<i>Tap any completed mission below to claim rewards.</i>`;

  return { cap, kb: { inline_keyboard: rows } };
}

export async function showClubQuests(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureQuestSchema(env);
  await ensureClubUser(env, userId, firstName);
  const v = await buildQuestView(env, userId, "d");
  const png = cardPngUrl(origin, `/img/clubquests?user=${encodeURIComponent(userId)}&tab=d&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function handleClubQuestCallback(env, origin, cb) {
  await ensureQuestSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1], owner = parts[2];
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const toast = (t, a = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: a });

  if (uid !== owner) return toast("Type /clubquests to open your own Quest Board!", true);
  await ensureClubUser(env, uid, name);

  const swapMedia = (tab, cap, kb) => tg(env, "editMessageMedia", {
    chat_id: chatId, message_id: msgId,
    media: {
      type: "photo",
      media: cardPngUrl(origin, `/img/clubquests?user=${encodeURIComponent(uid)}&tab=${tab}&t=${Date.now()}`),
      caption: cap, parse_mode: "HTML"
    },
    reply_markup: kb
  });

  if (act === "tab") {
    const tab = parts[3] === "w" ? "w" : "d";
    const v = await buildQuestView(env, uid, tab);
    await toast(tab === "w" ? "Weekly Prestige Quests" : "Daily Quests");
    return swapMedia(tab, v.cap, v.kb);
  }

  if (act === "clm") {
    const tab = parts[3] === "w" ? "w" : "d";
    const qid = parts[4];
    const isW = tab === "w";
    const pKey = isW ? weekKey() : `D:${dayKey()}`;
    const list = isW ? WEEKLY_LIST : getTodaysDailies();
    const sweep = isW ? WEEKLY_SWEEP : DAILY_SWEEP;

    let rewardCoins = 0;
    let rewardPack = null;
    let questName = "";

    if (qid === sweep.id) {
      const prog = await loadProgMap(env, pKey, uid);
      const allDone = list.every((q) => (prog[q.id]?.prog || 0) >= q.req);
      if (!allDone) return toast("Complete all 3 missions first!", true);
      const ins = await env.DB.prepare(
        "INSERT OR IGNORE INTO club_quests_prog (period_key, user_id, qid, prog, claimed) VALUES (?, ?, ?, 3, 1)"
      ).bind(pKey, uid, qid).run();
      if (!ins.meta?.changes) return toast("Already claimed!", true);
      rewardCoins = sweep.coins;
      rewardPack = sweep.pack;
      questName = sweep.name;
    } else {
      const q = list.find((x) => x.id === qid);
      if (!q) return toast("Mission expired!", true);
      const upd = await env.DB.prepare(
        "UPDATE club_quests_prog SET claimed = 1 WHERE period_key = ? AND user_id = ? AND qid = ? AND claimed = 0 AND prog >= ?"
      ).bind(pKey, uid, qid, q.req).run();
      if (!upd.meta?.changes) return toast("Already claimed or not complete!", true);
      rewardCoins = q.coins;
      rewardPack = q.pack || null;
      questName = q.name;
    }

    if (rewardCoins > 0) {
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(rewardCoins, uid).run();
    }

    // Refresh the Quest Board in-place immediately
    const v = await buildQuestView(env, uid, tab);
    await swapMedia(tab, v.cap, v.kb);

    if (!rewardPack) {
      return toast(`🎁 Claimed +${rewardCoins} Pitch Coins!`);
    }

    // Roll OVR-Capped Quest Pack & Sign (with Walkout Reveal!)
    const c = rollCappedCard(rewardPack.minOvr, rewardPack.maxOvr);
    const dup = await env.DB.prepare("SELECT uid, upgrade FROM club_cards WHERE user_id = ? AND card_id = ? AND xi_slot >= 0").bind(uid, c.id).first();
    let signTxt = `✅  Signed to your Bench (100% Tradeable)!`;
    if (dup && dup.upgrade < 5) {
      await env.DB.prepare("UPDATE club_cards SET upgrade = upgrade + 1 WHERE uid = ?").bind(dup.uid).run();
      signTxt = `⚡  Duplicate Boost — Upgraded to <b>+${dup.upgrade + 1} OVR</b>!`;
    } else if (dup) {
      const sell = RARITY_META[c.rarity]?.sell || 60;
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(sell, uid).run();
      signTxt = `🪙  Already maxed (+5) — Auto-sold for <b>+${sell} 🪙</b>`;
    } else {
      await env.DB.prepare("INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, 0, 0)")
        .bind(uid, c.id).run();
    }

    await toast(`🎁 ${questName} Claimed! Opening ${rewardPack.name}...`);

    const isBig = c.ovr >= 86;
    const rm = RARITY_META[c.rarity] || { name: "QUEST", color: "#D4AF37" };
    const sent = await sendCardPhoto(
      env, chatId,
      cardPngUrl(origin, `/img/clubshop?v=walkout&step=${isBig ? 1 : 2}&cid=${encodeURIComponent(c.id)}&t=${Date.now()}`),
      `🎁  <b>${esc(questName.toUpperCase())}  ·  ${esc(rewardPack.name.toUpperCase())}</b>\n<i>Opening capped reward pack (${rewardPack.minOvr}–${rewardPack.maxOvr} OVR)...</i>`,
      null, ""
    );
    const wMsgId = sent?.result?.message_id;
    if (wMsgId) {
      if (isBig) {
        await sleep(1150);
        await tg(env, "editMessageMedia", {
          chat_id: chatId, message_id: wMsgId,
          media: {
            type: "photo",
            media: cardPngUrl(origin, `/img/clubshop?v=walkout&step=2&cid=${encodeURIComponent(c.id)}&t=${Date.now()}`),
            caption: `🏟️  <b>${esc(c.nat)}  ·  ${esc(c.role)}  ·  ${c.ovr} OVR</b>\n<i>Stepping onto the turf...</i>`,
            parse_mode: "HTML"
          }
        });
      }
      await sleep(1100);
      const coinLine = rewardCoins ? `🪙  <b>+${rewardCoins} Pitch Coins</b>   ·   ` : "";
      const finalCap =
        `🎁  <b>${esc(rewardPack.name.toUpperCase())}</b>  <i>(${rewardPack.minOvr}–${rewardPack.maxOvr} OVR Cap)</i>\n\n` +
        `⭐  <b>${esc(c.name)}</b>  (${c.ovr} OVR · ${rm.name} · ${c.role})\n` +
        `${coinLine}🏏 BAT <b>${c.bat}</b> · ⚾ BWL <b>${c.bwl}</b> · 🔥 CLT <b>${c.clutch}</b>\n` +
        `${signTxt}`;
      return tg(env, "editMessageMedia", {
        chat_id: chatId, message_id: wMsgId,
        media: {
          type: "photo",
          media: cardPngUrl(origin, `/img/clubcard?cid=${encodeURIComponent(c.id)}&t=${Date.now()}`),
          caption: finalCap, parse_mode: "HTML"
        },
        reply_markup: { inline_keyboard: [[{ text: "📋 View Bench", callback_data: `cb:bench:${uid}:0` }]] }
      });
    }
  }
}

// =========================================================================
// OBSIDIAN & GOLD QUEST BOARD SVG (800x460 — Daily / Weekly)
// =========================================================================
export async function renderClubQuestsSvg(env, params) {
  await ensureQuestSchema(env);
  const uid = params.get("user") || "";
  const tab = params.get("tab") === "w" ? "w" : "d";
  const isW = tab === "w";
  const u = await env.DB.prepare("SELECT club_name, coins FROM club_users WHERE user_id = ?").bind(uid).first();

  const pKey = isW ? weekKey() : `D:${dayKey()}`;
  const list = isW ? WEEKLY_LIST : getTodaysDailies();
  const sweep = isW ? WEEKLY_SWEEP : DAILY_SWEEP;
  const prog = await loadProgMap(env, pKey, uid);

  let doneCount = 0;
  const rowsSvg = list.map((q, i) => {
    const st = prog[q.id] || { prog: 0, claimed: 0 };
    const cur = Math.min(q.req, st.prog);
    const done = cur >= q.req;
    if (done) doneCount++;
    const barW = Math.round((cur / Math.max(1, q.req)) * 410);
    const ry = 104 + i * 78;
    const rewardTxt = q.pack ? `+${q.coins} COINS + ${q.pack.label}` : `+${q.coins} COINS`;
    const badgeCol = st.claimed ? "#34D399" : done ? "#D4AF37" : q.col;
    const statusTxt = st.claimed ? "CLAIMED" : done ? "READY TO CLAIM" : `${cur} / ${q.req}`;

    return `
      <rect x="40" y="${ry}" width="720" height="66" rx="12" fill="#10131E" stroke="${badgeCol}" stroke-opacity="0.55" stroke-width="1.4"/>
      <text x="58" y="${ry + 25}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900">${esc(q.name.toUpperCase())}</text>
      <text x="58" y="${ry + 46}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="700">${esc(q.desc)}</text>
      <rect x="58" y="${ry + 53}" width="410" height="6" rx="3" fill="#1E2230"/>
      <rect x="58" y="${ry + 53}" width="${barW}" height="6" rx="3" fill="${badgeCol}"/>
      <text x="742" y="${ry + 26}" fill="${badgeCol}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">${esc(rewardTxt)}</text>
      <text x="742" y="${ry + 49}" fill="${st.claimed ? "#34D399" : done ? "#D4AF37" : "#CBD5E1"}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">${esc(statusTxt)}</text>`;
  }).join("");

  const swClaimed = prog[sweep.id]?.claimed === 1;
  const swReady = doneCount >= 3;
  const swCol = swClaimed ? "#34D399" : swReady ? "#D4AF37" : "#64748B";
  const swReward = sweep.coins ? `+${sweep.coins} COINS  +  ${sweep.pack.label}` : sweep.pack.label;
  const swStatus = swClaimed ? "SWEEP CLAIMED" : swReady ? "TAP CLAIM BELOW!" : `${doneCount} / 3 MISSIONS COMPLETE`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="10%" r="72%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.22"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="460" fill="url(#bg)"/><rect width="800" height="460" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/>

    <text x="40" y="54" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700" letter-spacing="2">CRICKET CLUB · ${isW ? "WEEKLY PRESTIGE" : "DAILY MISSIONS"}</text>
  <text x="40" y="84" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900">${esc((u?.club_name || "YOUR CLUB").toUpperCase())}</text>
  <text x="760" y="54" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="700" text-anchor="end">${isW ? "RESETS MON 00:00 UTC" : "RESETS 00:00 UTC"}</text>
  <text x="760" y="82" fill="#FACC15" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="end">${u?.coins ?? 0} COINS</text>
  ${rowsSvg}
  <rect x="40" y="344" width="720" height="76" rx="12" fill="#10131E" stroke="${swCol}" stroke-width="2"/>
  <text x="58" y="374" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900">${isW ? "WEEKLY GRAND SWEEP" : "DAILY GRAND SWEEP"}</text>
  <text x="58" y="400" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700">${swReward}</text>
  <text x="742" y="388" fill="${swCol}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${swStatus}</text>
</svg>`;
}
