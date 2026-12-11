import { esc, randId, tg, cardPngUrl, sendCardPhoto, delMsg } from "./data.js";
import { MEGA_POOL, POOL_MAP, FRANCHISES, countRoles, getCoachTip, maxSafeBid, simulateMatch } from "./mega_sim.js";

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtCr = (n) => (n < 1 ? `₹${Math.round(n * 100)}L` : `₹${Number(n).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")} Cr`);
const DIV = "━━━━━━━━━━━━━━━━━━━━━━━━━";

const TEAM_META = {
  MI: { e: "🔵", full: "Mumbai" },
  CSK: { e: "🟡", full: "Chennai" },
  RCB: { e: "🔴", full: "Bengaluru" },
  KKR: { e: "🟣", full: "Kolkata" },
  SRH: { e: "🟠", full: "Hyderabad" },
  RR: { e: "🩷", full: "Rajasthan" },
  DC: { e: "🔷", full: "Delhi" },
  PBKS: { e: "🔺", full: "Punjab" },
  GT: { e: "⚡", full: "Gujarat" },
  LSG: { e: "🩵", full: "Lucknow" }
};

function fmtMgr(t) {
  const n = esc((t.name || "Manager").slice(0, 14));
  const u = t.username ? ` (${esc(t.username.slice(0, 18))})` : "";
  return `<b>${n}</b>${u}`;
}

async function getAuction(env, chatId) {
  const row = await env.DB.prepare("SELECT state_json FROM mega_auctions WHERE chat_id = ?").bind(chatId).first();
  if (!row) return null;
  try { return JSON.parse(row.state_json); } catch { return null; }
}

async function saveAuction(env, chatId, state) {
  await env.DB.prepare("INSERT OR REPLACE INTO mega_auctions (chat_id, state_json, updated_at) VALUES (?, ?, ?)")
    .bind(chatId, JSON.stringify(state), Date.now()).run();
}

async function safeSendCard(env, chatId, png, caption, kb, fallback) {
  let res = await sendCardPhoto(env, chatId, png, caption, kb, fallback);
  if (res?.ok) return { res, isText: !res.result?.photo };
  const waitMs = Math.min(5000, (res?.parameters?.retry_after || 2) * 1000);
  await sleep(waitMs);
  res = await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: fallback, reply_markup: kb });
  return { res, isText: true };
}

async function editLiveMsg(env, chatId, lot, note) {
  if (!lot?.msgId) return;
  const text = buildLiveCaption(lot, note);
  const reply_markup = liveBidKeyboard(lot);
  if (lot.isText) {
    return tg(env, "editMessageText", { chat_id: chatId, message_id: lot.msgId, parse_mode: "HTML", text, reply_markup });
  }
  return tg(env, "editMessageCaption", { chat_id: chatId, message_id: lot.msgId, parse_mode: "HTML", caption: text, reply_markup });
}

function buildLobbyCaption(state) {
  const takenCount = Object.keys(state.teams).length;
  const lines = FRANCHISES.map((f) => {
    const m = TEAM_META[f];
    const t = state.teams[f];
    return t ? `${m.e} <b>${f}</b>  ➔  ${fmtMgr(t)}` : `${m.e} <b>${f}</b>  ➔  <i>Open Slot</i>`;
  });
  return (
    `🏏 <b>PRIME PITCH • ALL-TIME MEGA AUCTION</b>\n${DIV}\n\n` +
    `💰 <b>Purse:</b> ₹120 Cr   |   👥 <b>Squad:</b> 18–24 (Max 6 OS)\n\n` +
    `📋 <b>FRANCHISE LINEUP (${takenCount}/10 Claimed)</b>\n` +
    `<blockquote>${lines.join("\n")}</blockquote>\n\n` +
    `👇 <b>Tap a franchise below to claim your team &amp; discuss!</b>`
  );
}

function lobbyKeyboard(state) {
  const rows = [];
  for (let i = 0; i < FRANCHISES.length; i += 2) {
    rows.push(FRANCHISES.slice(i, i + 2).map((f) => {
      const m = TEAM_META[f];
      const t = state.teams[f];
      const label = t ? `✅ ${f} • ${(t.name || "Taken").slice(0, 9)}` : `${m.e} ${f} • ${m.full}`;
      return { text: label, callback_data: `mg:join:${f}` };
    }));
  }
  rows.push([{ text: "🚀 START AUCTION (AI Fills Open Slots)", callback_data: "mg:start" }]);
  rows.push([{ text: "❌ Cancel Lobby", callback_data: "mg:cancel" }]);
  return { inline_keyboard: rows };
}

function liveBidKeyboard(lot) {
  const p = POOL_MAP[lot.playerId];
  const rows = [];
  if (lot.bid === 0) {
    rows.push([{ text: `🔥 OPEN BID AT ${fmtCr(p.base)}`, callback_data: `mg:bid:${lot.lotId}:0` }]);
  } else {
    rows.push([
      { text: `➕ +50L • ${fmtCr(lot.bid + 0.5)}`, callback_data: `mg:bid:${lot.lotId}:0.5` },
      { text: `➕ +1 Cr • ${fmtCr(lot.bid + 1)}`, callback_data: `mg:bid:${lot.lotId}:1` }
    ]);
    rows.push([
      { text: `🔥 +2 Cr • ${fmtCr(lot.bid + 2)}`, callback_data: `mg:bid:${lot.lotId}:2` },
      { text: `🚀 +5 Cr • ${fmtCr(lot.bid + 5)}`, callback_data: `mg:bid:${lot.lotId}:5` }
    ]);
  }
  rows.push([
    { text: "💼 My Purse & Squad", callback_data: "mg:purse" },
    { text: "⏭️ Pass Player", callback_data: `mg:pass:${lot.lotId}` }
  ]);
  rows.push([{ text: "🔨 Hammer Now (After 10s)", callback_data: `mg:hammer:${lot.lotId}` }]);
  return { inline_keyboard: rows };
}

function buildLiveCaption(lot, note = "⏳ <b>10s Auto-Hammer</b> — <i>Tap below to bid!</i>") {
  const p = POOL_MAP[lot.playerId];
  const origin = p.os ? "OVERSEAS" : "INDIAN";
  let bidBlock;
  if (lot.bidder) {
    const m = TEAM_META[lot.bidder] || { e: "🏏" };
    const uTag = lot.bidderUser ? ` (${esc(lot.bidderUser.slice(0, 18))})` : "";
    bidBlock =
      `💰 <b>CURRENT BID:  ${fmtCr(lot.bid)}</b>\n` +
      `👑 <b>LEADING:</b>  ${m.e} <b>${lot.bidder}</b> — <b>${esc((lot.bidderName || "").slice(0, 14))}</b>${uTag}`;
  } else {
    bidBlock =
      `💰 <b>OPENING BID:  ${fmtCr(p.base)}</b>\n` +
      `👑 <b>LEADING:</b>  <i>No bids yet — open at base price!</i>`;
  }

  const recent = lot.history.slice(-4);
  const logBlock = recent.length
    ? `\n\n📈 <b>RECENT BIDS</b>\n<blockquote>${recent.join("\n")}</blockquote>`
    : "";

  return (
    `🏏 <b>${esc(p.name.toUpperCase())}</b>\n` +
    `<code>${origin}  •  ${p.role}  •  BASE ${fmtCr(p.base)}</code>\n${DIV}\n\n` +
    `${bidBlock}${logBlock}\n\n${note}`
  );
}

function findUserTeam(state, userId) {
  return Object.values(state.teams).find((t) => t.userId === userId) || null;
}

function shuffleSets() {
  const order = [];
  for (let s = 1; s <= 7; s++) {
    const list = MEGA_POOL.filter((p) => p.set === s).map((p) => p.id);
    for (let i = list.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [list[i], list[j]] = [list[j], list[i]];
    }
    order.push(...list);
  }
  return order;
}

function aiMaxPrice(p) {
  const ovr = Math.max(p.bat, p.bowl) * 0.7 + p.clutch * 0.3;
  const jitter = 0.85 + Math.random() * 0.3;
  if (ovr >= 94) return Number(((13 + (ovr - 94) * 2.5) * jitter).toFixed(1));
  if (ovr >= 90) return Number(((6.5 + (ovr - 90) * 1.6) * jitter).toFixed(1));
  if (ovr >= 85) return Number(((2.2 + (ovr - 85) * 0.85) * jitter).toFixed(1));
  return Number((0.5 + Math.random() * 1.5).toFixed(1));
}

function pickAiBidder(state, p, nextBid, excludeCode) {
  const candidates = Object.values(state.teams).filter((t) => {
    if (!t.isAi || t.code === excludeCode || t.squad.length >= 23) return false;
    const c = countRoles(t.squad);
    if (p.os && c.OS >= 6) return false;
    return maxSafeBid(t.purse, t.squad.length) >= nextBid;
  });
  return candidates.length ? candidates[Math.floor(Math.random() * candidates.length)] : null;
}

async function dropNextLot(env, origin, chatId, state, ctx) {
  if (Object.values(state.teams).every((t) => t.squad.length >= 24) || state.cursor >= state.queue.length) {
    return finishAuction(env, chatId, state);
  }

  const playerId = state.queue[state.cursor++];
  const p = POOL_MAP[playerId];
  const lotId = randId();

  state.lot = {
    lotId, playerId, bid: 0, bidder: null, bidderName: null, bidderUser: "",
    passed: [], history: [], bidSeq: 1, aiBids: 0, lastBidAt: Date.now(), msgId: null, isText: false
  };
  await saveAuction(env, chatId, state);

  const png = cardPngUrl(origin, `/img/mega/player?id=${p.id}&lot=${state.cursor}&tot=${state.queue.length}`);
  const cap = buildLiveCaption(state.lot);
  const { res, isText } = await safeSendCard(env, chatId, png, cap, liveBidKeyboard(state.lot), cap);

  state.lot.msgId = res?.result?.message_id || null;
  state.lot.isText = isText;
  state.lot.lastBidAt = Date.now();
  await saveAuction(env, chatId, state);

  if (ctx) ctx.waitUntil(runLotTimer(env, origin, chatId, lotId, 1, ctx));
}

async function runLotTimer(env, origin, chatId, lotId, seq, ctx) {
  await sleep(3500);
  let state = await getAuction(env, chatId);
  if (!state || state.phase !== "LIVE" || !state.lot || state.lot.lotId !== lotId || state.lot.bidSeq !== seq) return;

  const lot = state.lot;
  const p = POOL_MAP[lot.playerId];
  const cap = aiMaxPrice(p);
  const nextBid = lot.bid === 0 ? p.base : Number((lot.bid + (lot.bid >= 5 ? 1 : 0.5)).toFixed(2));
  const lastWasAi = lot.bidder && state.teams[lot.bidder]?.isAi;

  const shouldAiBid = (!lot.bidder && (p.set <= 4 || Math.random() < 0.8)) || (lot.bidder && !lastWasAi && lot.aiBids < 2 && nextBid <= cap * 0.75 && Math.random() < 0.55);
  if (shouldAiBid && nextBid <= cap) {
    const ai = pickAiBidder(state, p, nextBid, lot.bidder);
    if (ai) {
      const m = TEAM_META[ai.code] || { e: "🤖" };
      lot.bid = nextBid;
      lot.bidder = ai.code;
      lot.bidderName = ai.name;
      lot.bidderUser = "";
      lot.bidSeq++;
      lot.aiBids++;
      lot.lastBidAt = Date.now();
      lot.history.push(`${m.e} <b>${ai.code}</b> — <b>${fmtCr(nextBid)}</b> <i>(AI)</i>`);
      await saveAuction(env, chatId, state);

      await editLiveMsg(env, chatId, lot, "🤖 <b>AI Bid Placed!</b> — <i>10s to counter-bid...</i>");
      return runLotTimer(env, origin, chatId, lotId, lot.bidSeq, ctx);
    }
  }

  await sleep(6500);
  state = await getAuction(env, chatId);
  if (!state || state.phase !== "LIVE" || !state.lot || state.lot.lotId !== lotId || state.lot.bidSeq !== seq) return;

  await finalizeLot(env, origin, chatId, state, ctx);
}

async function finalizeLot(env, origin, chatId, state, ctx) {
  const lot = state.lot;
  if (!lot) return;
  const p = POOL_MAP[lot.playerId];
  state.lot = null;

  // Delete the old live bidding card & previous SOLD/UNSOLD message
  if (lot.msgId) await delMsg(env, chatId, lot.msgId);
  if (state.lastResultMsgId) await delMsg(env, chatId, state.lastResultMsgId);

  if (lot.bidder) {
    const team = state.teams[lot.bidder];
    const m = TEAM_META[team.code] || { e: "🏏" };
    team.squad.push(p.id);
    team.purse = Number((team.purse - lot.bid).toFixed(2));

    const soldUrl = cardPngUrl(
      origin,
      `/img/mega/sold?team=${encodeURIComponent(team.code)}&name=${encodeURIComponent(p.name)}&price=${lot.bid}&mgr=${encodeURIComponent(team.name)}`
    );
    const msg =
      `🔨 <b>SOLD!</b>\n${DIV}\n\n` +
      `🏏 <b>${esc(p.name)}</b>  •  <code>${p.role}</code>\n` +
      `${m.e} <b>Team:</b> <b>${team.code}</b> — ${fmtMgr(team)}\n` +
      `💰 <b>Final Price:</b> <b>${fmtCr(lot.bid)}</b>\n` +
      `💼 <b>Purse Left:</b> ${fmtCr(team.purse)}   |   👥 <b>Squad:</b> ${team.squad.length}/24`;
    const { res } = await safeSendCard(env, chatId, soldUrl, msg, null, msg);
    state.lastResultMsgId = res?.result?.message_id || null;
    await saveAuction(env, chatId, state);
  } else {
    state.unsold.push(p.id);
    const res = await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🚫 <b>UNSOLD:</b> <b>${esc(p.name)}</b> (Base ${fmtCr(p.base)})` });
    state.lastResultMsgId = res?.result?.message_id || null;
    await saveAuction(env, chatId, state);
  }

  await sleep(1500);
  const fresh = await getAuction(env, chatId);
  if (fresh && fresh.phase === "LIVE" && !fresh.lot) {
    await dropNextLot(env, origin, chatId, fresh, ctx);
  }
      }

async function finishAuction(env, chatId, state) {
  const used = new Set(Object.values(state.teams).flatMap((t) => t.squad));
  const pool = [...state.unsold, ...state.queue.slice(state.cursor)].filter((id) => !used.has(id));

  for (const team of Object.values(state.teams)) {
    while (team.squad.length < 18 && pool.length) {
      const c = countRoles(team.squad);
      const idx = pool.findIndex((id) => {
        const p = POOL_MAP[id];
        return p && (!p.os || c.OS < 6);
      });
      if (idx === -1) break;
      team.squad.push(pool.splice(idx, 1)[0]);
      team.purse = Math.max(0, Number((team.purse - 0.5).toFixed(2)));
    }
  }

  state.phase = "READY_PLAYOFFS";
  state.lot = null;
  await saveAuction(env, chatId, state);

  const lines = Object.values(state.teams).map((t) => {
    const m = TEAM_META[t.code] || { e: "🏏" };
    return `${m.e} <b>${t.code}</b> (${fmtMgr(t)}): ${t.squad.length} players | ${fmtCr(t.purse)} left`;
  });
  return tg(env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: `🏁 <b>MEGA AUCTION COMPLETE!</b>\n${DIV}\n\nAll teams locked at 18–24 players:\n<blockquote>${lines.join("\n")}</blockquote>`,
    reply_markup: { inline_keyboard: [[{ text: "🏆 Launch Dynamic XI Playoffs", callback_data: "mg:playoffs" }]] }
  });
}

async function recordMegaStat(env, chatId, userId, name, wonMatch, isFinal, isChamp) {
  if (!userId || userId.startsWith("AI_")) return;
  const now = Date.now();
  const up = async (table, isGroup) => {
    const row = await (isGroup
      ? env.DB.prepare(`SELECT * FROM ${table} WHERE chat_id = ? AND user_id = ?`).bind(chatId, userId).first()
      : env.DB.prepare(`SELECT * FROM ${table} WHERE user_id = ?`).bind(userId).first());
    const trophies = (row?.trophies || 0) + (isChamp ? 1 : 0);
    const wins = (row?.wins || 0) + (wonMatch ? 1 : 0);
    const matches = (row?.matches || 0) + 1;
    const finals = (row?.finals || 0) + (isFinal ? 1 : 0);
    if (isGroup) {
      await env.DB.prepare(`INSERT OR REPLACE INTO ${table} (chat_id, user_id, name, trophies, wins, matches, finals, updated_at) VALUES (?,?,?,?,?,?,?,?)`)
        .bind(chatId, userId, name, trophies, wins, matches, finals, now).run();
    } else {
      await env.DB.prepare(`INSERT OR REPLACE INTO ${table} (user_id, name, trophies, wins, matches, finals, updated_at) VALUES (?,?,?,?,?,?,?)`)
        .bind(userId, name, trophies, wins, matches, finals, now).run();
    }
  };
  await up("mega_group_stats", true);
  await up("mega_global_stats", false);
}

async function runNextPlayoffMatch(env, origin, chatId, state) {
  const t = state.tourney;
  if (!t || !t.queue.length) return;
  const pair = t.queue.shift();
  const team1 = state.teams[pair.t1];
  const team2 = state.teams[pair.t2];

  const res = simulateMatch(team1, team2, pair.stage, t.formMap, t.pottMap);
  const isFinal = pair.stage === "GRAND FINAL";
  const winTeam = state.teams[res.winner];
  const loseTeam = state.teams[res.winner === team1.code ? team2.code : team1.code];

  await recordMegaStat(env, chatId, winTeam.userId, winTeam.name, true, isFinal, isFinal);
  await recordMegaStat(env, chatId, loseTeam.userId, loseTeam.name, false, isFinal, false);

  t.winners.push(res.winner);
  if (!t.queue.length && !isFinal) {
    if (t.winners.length === 2) {
      t.queue.push({ stage: "GRAND FINAL", t1: t.winners[0], t2: t.winners[1] });
    } else {
      for (let i = 0; i < t.winners.length; i += 2) {
        if (t.winners[i + 1]) t.queue.push({ stage: `SEMI-FINAL ${i / 2 + 1}`, t1: t.winners[i], t2: t.winners[i + 1] });
      }
    }
    t.winners = [];
  }

  state.lastMatch = res;
  if (isFinal) state.phase = "FINISHED";
  await saveAuction(env, chatId, state);

  const matchUrl = cardPngUrl(origin, `/img/mega/match?chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
  const dropLine = res.dropped.length ? `\n❄️ <i>Rotated (Cold Form): ${esc(res.dropped.join(", "))}</i>` : "";
  const cap = `🏟️ <b>${res.stage}</b> • ${res.pitch}\n${DIV}\n\n<b>${res.t1}:</b> ${res.s1}   |   <b>${res.t2}:</b> ${res.s2}\n🏆 <b>${res.winner} WON BY ${res.margin}</b>${dropLine}`;
  const kb = !isFinal ? { inline_keyboard: [[{ text: "▶️ Simulate Next Match", callback_data: "mg:nextmatch" }]] } : null;

  await safeSendCard(env, chatId, matchUrl, cap, kb, cap);

  if (isFinal) {
    const pottEntry = Object.entries(t.pottMap).sort((a, b) => b[1] - a[1])[0];
    const pottName = (pottEntry && POOL_MAP[Number(pottEntry[0])]?.name) || res.motm;
    const champUrl = cardPngUrl(
      origin,
      `/img/mega/champ?team=${encodeURIComponent(winTeam.code)}&mgr=${encodeURIComponent(winTeam.name)}&pott=${encodeURIComponent(pottName)}&stat=MVP`
    );
    const champCap = `🏆 <b>${winTeam.code} (${fmtMgr(winTeam)}) ARE THE ALL-TIME MEGA CHAMPIONS!</b>\n\nCheck /megatable &amp; /manager for updated Hall of Fame stats!`;
    await safeSendCard(env, chatId, champUrl, champCap, null, champCap);
  }
}

export function megaTableKeyboard(scope, metric) {
  return {
    inline_keyboard: [
      [
        { text: `${scope === "group" ? "✅ " : ""}🏟️ Group`, callback_data: `mt:group:${metric}` },
        { text: `${scope === "global" ? "✅ " : ""}🌍 Worldwide`, callback_data: `mt:global:${metric}` }
      ],
      [
        { text: `${metric === "trophies" ? "• " : ""}🏆 Trophies`, callback_data: `mt:${scope}:trophies` },
        { text: `${metric === "wins" ? "• " : ""}⚔️ Wins`, callback_data: `mt:${scope}:wins` },
        { text: `${metric === "pct" ? "• " : ""}📈 Win %`, callback_data: `mt:${scope}:pct` }
      ]
    ]
  };
}

export async function handleMegaCommand(env, origin, msg, cmd, ctx) {
  const chatId = String(msg.chat.id);
  const userId = String(msg.from.id);
  const name = msg.from.first_name || "Manager";

  if (cmd === "/mega") {
    const existing = await getAuction(env, chatId);
    if (existing && existing.phase !== "FINISHED") {
      return tg(env, "sendMessage", {
        chat_id: chatId, parse_mode: "HTML",
        text: `⚡ A Mega Auction is already active (<b>${existing.phase}</b>). Use /mysquad, /playoffs, or /endmega.`
      });
    }
    const state = { phase: "LOBBY", hostId: userId, teams: {}, queue: [], cursor: 0, unsold: [], lot: null, tourney: null };
    await saveAuction(env, chatId, state);
    const rulesUrl = cardPngUrl(origin, `/img/mega/rules?v=1`);
    const cap = buildLobbyCaption(state);
    const { res } = await safeSendCard(env, chatId, rulesUrl, cap, lobbyKeyboard(state), cap);
state.lobbyMsgId = res?.result?.message_id || null;
return saveAuction(env, chatId, state);
  }

  if (cmd === "/mysquad") {
    const state = await getAuction(env, chatId);
    if (!state) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Mega Auction! Start one with /mega." });
    const team = findUserTeam(state, userId);
    if (!team) return tg(env, "sendMessage", { chat_id: chatId, text: "You haven't joined a franchise in this auction." });
    const sqUrl = cardPngUrl(origin, `/img/mega/squad?chat=${encodeURIComponent(chatId)}&team=${encodeURIComponent(team.code)}&t=${Date.now()}`);
    const list = team.squad.map((id, i) => `${i + 1}. ${POOL_MAP[id]?.name || "?"} (${POOL_MAP[id]?.role})`).join("\n") || "No players bought yet.";
    return safeSendCard(env, chatId, sqUrl, `📋 <b>${team.code} Roster (${team.squad.length}/24)</b>\n<blockquote>${esc(list)}</blockquote>`, null, list);
  }

  if (cmd === "/allsq") {
    const state = await getAuction(env, chatId);
    if (!state) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Mega Auction! Start one with /mega." });
    const lines = Object.values(state.teams).map((t) => {
      const m = TEAM_META[t.code] || { e: "🏏" };
      const c = countRoles(t.squad);
      return `${m.e} <b>${t.code}</b> — ${fmtMgr(t)}\n    💰 <b>${fmtCr(t.purse)}</b>  |  👥 ${t.squad.length}/24  |  ✈️ OS ${c.OS}/6`;
    });
    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `📊 <b>MEGA AUCTION STANDINGS</b>\n${DIV}\n\n<blockquote>${lines.join("\n\n") || "No teams yet."}</blockquote>`
    });
  }

  if (cmd === "/playoffs") {
    const state = await getAuction(env, chatId);
    if (!state) return tg(env, "sendMessage", { chat_id: chatId, text: "No active auction! Use /mega first." });
    if (state.phase === "LIVE") await finishAuction(env, chatId, state);
    const fresh = await getAuction(env, chatId);
    const codes = Object.keys(fresh.teams);
    if (codes.length < 2) return tg(env, "sendMessage", { chat_id: chatId, text: "Need at least 2 teams!" });

    const queue = [];
    for (let i = 0; i < codes.length; i += 2) {
      if (codes[i + 1]) {
        const stg = codes.length === 2 ? "GRAND FINAL" : codes.length <= 4 ? `SEMI-FINAL ${i / 2 + 1}` : `QUARTER-FINAL ${i / 2 + 1}`;
        queue.push({ stage: stg, t1: codes[i], t2: codes[i + 1] });
      }
    }
    fresh.phase = "PLAYOFFS";
    fresh.tourney = { queue, winners: [], formMap: {}, pottMap: {} };
    await saveAuction(env, chatId, fresh);
        return runNextPlayoffMatch(env, origin, chatId, fresh);
  }

  if (cmd === "/manager") {
    const target = msg.reply_to_message?.from && !msg.reply_to_message.from.is_bot ? msg.reply_to_message.from : msg.from;
    const png = cardPngUrl(origin, `/img/mega/manager?chat=${encodeURIComponent(chatId)}&user=${target.id}&t=${Date.now()}`);
    return safeSendCard(env, chatId, png, `🏆 <b>${esc(target.first_name)}'s Auction Manager Card</b>`, null, `Manager Card`);
  }

  if (cmd === "/megatable") {
    const png = cardPngUrl(origin, `/img/mega/table?scope=group&metric=trophies&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
    return safeSendCard(env, chatId, png, `🏆 <b>PRIME PITCH • MEGA AUCTION LEADERBOARD</b>`, megaTableKeyboard("group", "trophies"), `Mega Leaderboard`);
  }

  if (cmd === "/endmega") {
    await env.DB.prepare("DELETE FROM mega_auctions WHERE chat_id = ?").bind(chatId).run();
    return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🛑 <b>Mega Auction stopped by ${esc(name)}.</b> Type /mega to start a fresh room!` });
  }
}

export async function handleMegaCallback(env, origin, cb, ctx) {
  const data = cb.data || "";
  const chatId = String(cb.message.chat.id);
  const userId = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const username = cb.from.username ? `@${cb.from.username}` : "";
  const toast = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (data.startsWith("mt:")) {
    const [, scope, metric] = data.split(":");
    await toast(`Loading ${scope} mega table...`);
    const png = cardPngUrl(origin, `/img/mega/table?scope=${scope}&metric=${metric}&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
    return tg(env, "editMessageMedia", {
      chat_id: chatId, message_id: cb.message.message_id,
      media: { type: "photo", media: png, caption: `🏆 <b>PRIME PITCH • MEGA AUCTION LEADERBOARD</b>`, parse_mode: "HTML" },
      reply_markup: megaTableKeyboard(scope, metric)
    });
  }

  const state = await getAuction(env, chatId);
  if (!state) return toast("No active auction!", true);

  if (data.startsWith("mg:join:")) {
    if (state.phase !== "LOBBY") return toast("Auction already started!", true);
    const code = data.split(":")[2];
    if (state.teams[code]) return toast(`${code} is already taken!`, true);
    if (findUserTeam(state, userId)) return toast("You already claimed a franchise!", true);
    state.teams[code] = { code, userId, name, username, isAi: false, purse: 120, squad: [] };
    await saveAuction(env, chatId, state);
    await toast(`You claimed ${code}!`);
    const cap = buildLobbyCaption(state);
    const isPhoto = Boolean(cb.message?.photo);
    return tg(env, isPhoto ? "editMessageCaption" : "editMessageText", {
      chat_id: chatId, message_id: cb.message.message_id, parse_mode: "HTML",
      ...(isPhoto ? { caption: cap } : { text: cap }),
      reply_markup: lobbyKeyboard(state)
    });
  }

  if (data === "mg:cancel") {
    if (userId !== state.hostId) return toast("Only the host can cancel!", true);
    await env.DB.prepare("DELETE FROM mega_auctions WHERE chat_id = ?").bind(chatId).run();
    await toast("Auction cancelled.");
        return delMsg(env, chatId, cb.message.message_id);
  }

  if (data === "mg:start") {
    if (state.phase !== "LOBBY") return toast("Already live!", true);
    if (Object.keys(state.teams).length < 1) return toast("At least 1 manager must join!", true);
    const len = Object.keys(state.teams).length;
    const targetTeams = Math.max(4, len % 2 === 0 ? len : len + 1);
    for (const f of FRANCHISES) {
      if (Object.keys(state.teams).length >= Math.min(8, targetTeams)) break;
      if (!state.teams[f]) state.teams[f] = { code: f, userId: `AI_${f}`, name: `${f} AI`, username: "", isAi: true, purse: 120, squad: [] };
    }
    state.phase = "LIVE";
    state.queue = shuffleSets();
    state.cursor = 0;
    await saveAuction(env, chatId, state);
    await toast("Auction LIVE!");
        await delMsg(env, chatId, state.lobbyMsgId || cb.message.message_id);
    state.lobbyMsgId = null;
    await saveAuction(env, chatId, state);
    return dropNextLot(env, origin, chatId, state, ctx);
  }

  if (data === "mg:purse") {
    const team = findUserTeam(state, userId);
    if (!team) return toast("You are not a manager in this auction!", true);
    const c = countRoles(team.squad);
    const safe = maxSafeBid(team.purse, team.squad.length);
    return toast(
      `💼 ${team.code} — Purse & Slots\n💰 Purse: ${fmtCr(team.purse)} (Max safe: ${fmtCr(safe)})\n👥 Squad: ${team.squad.length}/18 min (Max 24) | OS: ${c.OS}/6\n📌 ${getCoachTip(team.squad)}`,
      true
    );
  }

  if (data.startsWith("mg:bid:")) {
    const [, , lotId, incStr] = data.split(":");
    const inc = parseFloat(incStr);
    const lot = state.lot;
    if (!lot || lot.lotId !== lotId) return toast("🔨 That lot just finished!");
    const team = findUserTeam(state, userId);
    if (!team) return toast("Join the auction to bid!", true);
    if (lot.passed.includes(team.code)) return toast("You passed on this player!", true);
    if (lot.bidder === team.code) return toast("You already hold the highest bid!", true);
    if (team.squad.length >= 24) return toast("Your 24-player squad is full!", true);
    if (inc === 0 && lot.bid > 0) return toast(`⚡ Already opened at ${fmtCr(lot.bid)}! Tap a raise button.`, true);

    const p = POOL_MAP[lot.playerId];
    const c = countRoles(team.squad);
    if (p.os && c.OS >= 6) return toast("✈️ Overseas limit (6/6) reached!", true);

    const nextBid = lot.bid === 0 ? p.base : Number((lot.bid + inc).toFixed(2));
    const safe = maxSafeBid(team.purse, team.squad.length);
    if (nextBid > safe) return toast(`💰 Exceeds max safe bid (${fmtCr(safe)})! Reserve needed for 18 players.`, true);

    const m = TEAM_META[team.code] || { e: "🏏" };
    lot.bid = nextBid;
    lot.bidder = team.code;
    lot.bidderName = team.name;
    lot.bidderUser = team.username || "";
    lot.bidSeq++;
    lot.lastBidAt = Date.now();
    lot.history.push(`${m.e} <b>${team.code}</b> — <b>${fmtCr(nextBid)}</b> <i>(${esc(team.name.slice(0, 12))})</i>`);
    await saveAuction(env, chatId, state);

    await toast(`Bid placed: ${fmtCr(nextBid)}!`);
    await editLiveMsg(env, chatId, lot);
    if (ctx) ctx.waitUntil(runLotTimer(env, origin, chatId, lotId, lot.bidSeq, ctx));
    return;
  }

  if (data.startsWith("mg:pass:")) {
    const lotId = data.split(":")[2];
    const lot = state.lot;
    if (!lot || lot.lotId !== lotId) return toast("🔨 That lot just finished!");
    const team = findUserTeam(state, userId);
    if (!team) return toast("Not a manager!", true);
    if (lot.bidder === team.code) return toast("You can't pass while leading!", true);
    if (!lot.passed.includes(team.code)) lot.passed.push(team.code);
    await saveAuction(env, chatId, state);
    return toast("Passed on this player.");
  }

  if (data.startsWith("mg:hammer:")) {
    const lotId = data.split(":")[2];
    const lot = state.lot;
    if (!lot || lot.lotId !== lotId) return toast("🔨 Already hammered!");
    const left = Math.ceil((10000 - (Date.now() - lot.lastBidAt)) / 1000);
    if (left > 0) return toast(`⏳ Auto-hammer in ${left}s!`, true);
    await toast("🔨 Hammered!");
    return finalizeLot(env, origin, chatId, state, ctx);
  }

  if (data === "mg:playoffs") {
    await toast("Launching Playoffs!");
    const fakeMsg = { chat: { id: chatId }, from: cb.from, message_id: cb.message.message_id };
    return handleMegaCommand(env, origin, fakeMsg, "/playoffs", ctx);
  }

  if (data === "mg:nextmatch") {
    await toast("Simulating next match...");
    return runNextPlayoffMatch(env, origin, chatId, state);
  }
}

export async function getMegaStateForCard(env, chatId) {
  return getAuction(env, chatId);
      }
  
