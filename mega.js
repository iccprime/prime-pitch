import { esc, randId, tg, cardPngUrl, sendCardPhoto, delMsg } from "./data.js";
import { POOL_MAP } from "./mega_sim.js";

const FRANCHISES = ["MI", "CSK", "RCB", "KKR", "SRH", "RR", "DC", "PBKS", "GT", "LSG"];
const TEAM_META = {
  MI: { e: "🔵" }, CSK: { e: "🟡" }, RCB: { e: "🔴" }, KKR: { e: "🟣" }, SRH: { e: "🟠" },
  RR: { e: "🩷" }, DC: { e: "🔷" }, PBKS: { e: "♦️" }, GT: { e: "⚡" }, LSG: { e: "🩵" }
};
const DIV = "━━━━━━━━━━━━━━━━━━━━";
const PURSE_INIT = 60;
const SQUAD_MAX = 7;
const OS_MAX = 3;
const HAMMER_MS = 7000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmtCr = (n) => Number(n) < 1 ? `₹${Math.round(n * 100)}L` : `₹${Number(n).toFixed(2).replace(/\.00$/, "").replace(/(\.\d)0$/, "$1")} Cr`;
const fmtMgr = (t) => t.isAi ? "🤖 AI" : `${esc(t.name)}${t.username ? ` (${esc(t.username)})` : ""}`;
const getId = (s) => (typeof s === "object" ? s.id : s);
const getPrice = (s) => (typeof s === "object" ? Number(s.price || 0) : (POOL_MAP[s]?.base || 1));

export function countRoles(squad = []) {
  const c = { BAT: 0, AR: 0, WK: 0, FAST: 0, SPIN: 0, BOWL: 0, OS: 0 };
  for (const s of squad) {
    const p = POOL_MAP[getId(s)];
    if (!p) continue;
    if (c[p.role] !== undefined) c[p.role]++;
    if (p.role === "FAST" || p.role === "SPIN") c.BOWL++;
    if (p.os) c.OS++;
  }
  return c;
}

export function analyzeSquad(squad = [], purse = 0) {
  const c = countRoles(squad);
  const pros = [];
  const cons = [];
  let batPow = 0, bowlPow = 0, clutchPow = 0;

  for (const s of squad) {
    const p = POOL_MAP[getId(s)];
    if (!p) continue;
    batPow += p.bat || 75;
    bowlPow += p.bowl || 50;
    clutchPow += p.clutch || 75;
  }
  const n = Math.max(1, squad.length);
  const avgBat = Math.round(batPow / n);
  const avgBowl = Math.round(bowlPow / n);

  if (c.WK >= 1) pros.push("Reliable wicketkeeping core secured.");
  else cons.push("Missing a specialist Wicketkeeper (1 WK mandatory).");

  if (c.BAT >= 2 && avgBat >= 82) pros.push(`Explosive batting unit (Avg Rating ${avgBat}).`);
  else if (c.BAT < 2) cons.push(`Light on specialist batters (${c.BAT}/2 filled).`);

  if (c.BOWL >= 2 && avgBowl >= 72) pros.push("Lethal T10 bowling attack to defend totals.");
  else if (c.BOWL < 2) cons.push(`Vulnerable bowling attack (${c.BOWL}/2 strike bowlers).`);

  if (c.AR >= 1) pros.push("All-rounder adds crucial bat+ball flexibility.");
  else cons.push("No All-Rounder yet — lacks middle-over balance.");

  if (purse >= 15 && squad.length >= 4) pros.push(`Smart purse management (${fmtCr(purse)} left for late steals).`);
  if (c.OS >= 3 && squad.length < 7) cons.push("Overseas quota maxed (3/3) — must buy Indian stars only.");

  const score = (c.WK >= 1 ? 20 : 0) + Math.min(2, c.BAT) * 15 + Math.min(2, c.BOWL) * 15 + (c.AR >= 1 ? 15 : 0) + Math.min(20, Math.round((avgBat + avgBowl) / 9));
  const grade = score >= 85 ? "S-TIER" : score >= 70 ? "A-TIER" : score >= 55 ? "B-TIER" : "C-TIER";
  const shortTip = cons[0] || pros[0] || "Balanced Blitz VII ready for T10 Playoffs!";
  return { grade, pros, cons, shortTip };
}

export function getCoachTip(squad = []) {
  return analyzeSquad(squad, 0).shortTip;
}

function maxSafeBid(purse, count) {
  const rem = Math.max(0, SQUAD_MAX - count - 1);
  return Number(Math.max(0, purse - rem * 1).toFixed(2));
}

function buildBlitzQueue() {
  const all = Object.values(POOL_MAP);
  const shuf = (arr) => arr.sort(() => Math.random() - 0.5);
  const score = (p) => (p.bat || 75) + (p.bowl || 50) + (p.clutch || 75) + (p.set === 1 ? 40 : 0);
  const pick = (fn, n) => shuf(all.filter(fn).sort((a, b) => score(b) - score(a)).slice(0, n)).map((p) => p.id);
  const s1 = pick((p) => p.set === 1, 20);
  const used = new Set(s1);
  const s2 = pick((p) => !used.has(p.id) && (p.role === "BAT" || p.role === "WK"), 24);
  s2.forEach((id) => used.add(id));
  const s3 = pick((p) => !used.has(p.id) && p.role === "AR", 18);
  s3.forEach((id) => used.add(id));
  const s4 = pick((p) => !used.has(p.id) && (p.role === "FAST" || p.role === "SPIN"), 24);
  return [...s1, ...s2, ...s3, ...s4];
}

async function getAuction(env, chatId) {
  const row = await env.DB.prepare("SELECT state_json FROM mega_auctions WHERE chat_id = ?").bind(String(chatId)).first();
  return row ? JSON.parse(row.state_json) : null;
}

async function saveAuction(env, chatId, state) {
  await env.DB.prepare("INSERT OR REPLACE INTO mega_auctions (chat_id, state_json, updated_at) VALUES (?, ?, ?)").bind(String(chatId), JSON.stringify(state), Date.now()).run();
}

const findUserTeam = (state, uid) => Object.values(state.teams || {}).find((t) => String(t.userId) === String(uid));

async function safeSendCard(env, chatId, url, caption, reply_markup, fallbackText) {
  const res = await sendCardPhoto(env, chatId, url, caption, reply_markup);
  if (res?.ok) return { res, isPhoto: true };
  const txtRes = await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: fallbackText || caption, ...(reply_markup ? { reply_markup } : {}) });
  return { res: txtRes, isPhoto: false };
}

function buildLobbyCaption(state) {
  const teams = Object.values(state.teams || {});
  const list = teams.length ? teams.map((t) => `${TEAM_META[t.code]?.e || "🏏"} <b>${t.code}</b> — ${fmtMgr(t)}`).join("\n") : "<i>Tap a franchise below to join!</i>";
  const aiCount = Math.min(4, Math.max(0, 10 - teams.length));
  return `⚡ <b>BLITZ MINI-AUCTION LOBBY</b>\n${DIV}\n💰 <b>Purse:</b> ₹60 Cr  |  👥 <b>Squad:</b> 7 Players (Max 3 OS)\n🤖 <b>AI Bots on Start:</b> +${aiCount} (Total ${Math.min(10, teams.length + aiCount)} teams)\n\n<blockquote>${list}</blockquote>`;
}

function lobbyKeyboard(state) {
  const rows = [];
  for (let i = 0; i < FRANCHISES.length; i += 5) {
    rows.push(FRANCHISES.slice(i, i + 5).map((f) => ({
      text: state.teams[f] ? `✅ ${f}` : `${TEAM_META[f].e} ${f}`,
      callback_data: `mg:join:${f}`
    })));
  }
  rows.push([{ text: "🚀 START BLITZ AUCTION", callback_data: "mg:start" }, { text: "❌ Cancel", callback_data: "mg:cancel" }]);
  return { inline_keyboard: rows };
}

function liveBidKeyboard(lot) {
  const p = POOL_MAP[lot.playerId];
  const rows = lot.bid === 0
    ? [[{ text: `🔥 OPEN BID AT ${fmtCr(p.base)}`, callback_data: `mg:bid:${lot.lotId}:0` }]]
    : [[
        { text: `➕ +50L • ${fmtCr(lot.bid + 0.5)}`, callback_data: `mg:bid:${lot.lotId}:0.5` },
        { text: `➕ +1 Cr • ${fmtCr(lot.bid + 1)}`, callback_data: `mg:bid:${lot.lotId}:1` }
      ]];
  rows.push([{ text: "💼 My Purse & Squad", callback_data: "mg:purse" }, { text: "⏭️ Pass", callback_data: `mg:pass:${lot.lotId}` }]);
  rows.push([{ text: "🔨 Hammer Now (After 7s)", callback_data: `mg:hammer:${lot.lotId}` }]);
  return { inline_keyboard: rows };
}

function buildLiveCaption(lot, note = "") {
  const p = POOL_MAP[lot.playerId];
  const lead = lot.bidder ? `${TEAM_META[lot.bidder]?.e || "🏏"} <b>${lot.bidder}</b> — <b>${fmtCr(lot.bid)}</b> <i>(${esc(lot.bidderName)})</i>` : `<i>No bids yet — Base ${fmtCr(p.base)}</i>`;
  const hist = lot.history.slice(-4).join("\n");
  return `⚡ <b>LOT #${lot.lotNum}</b> • <b>${esc(p.name)}</b> (<code>${p.role}${p.os ? " • OS" : ""}</code>)\n${DIV}\n🔥 <b>Highest Bid:</b> ${lead}\n${hist ? `<blockquote>${hist}</blockquote>` : ""}${note ? `\n${note}` : ""}`;
}

async function editLiveMsg(env, chatId, lot, note = "") {
  const cap = buildLiveCaption(lot, note);
  return tg(env, lot.isPhoto ? "editMessageCaption" : "editMessageText", {
    chat_id: chatId, message_id: lot.msgId, parse_mode: "HTML",
    ...(lot.isPhoto ? { caption: cap } : { text: cap }),
    reply_markup: liveBidKeyboard(lot)
  });
}

async function dropNextLot(env, origin, chatId, state, ctx) {
  if (state.lot) return; // Prevent double-drop
  const humans = Object.values(state.teams).filter((t) => !t.isAi);
  const allHumansFull = humans.length > 0 && humans.every((t) => t.squad.length >= SQUAD_MAX);
  if (allHumansFull || state.cursor >= state.queue.length) return finishAuction(env, origin, chatId, state);

  const playerId = state.queue[state.cursor];
  const p = POOL_MAP[playerId];
  if (!p) { state.cursor++; await saveAuction(env, chatId, state); return dropNextLot(env, origin, chatId, state, ctx); }

  const lotId = randId(6);
  const lotNum = state.cursor + 1;
  const lot = { lotId, lotNum, playerId, bid: 0, bidder: null, bidderName: "", bidSeq: 0, lastBidAt: Date.now(), passed: [], history: [], msgId: null, isPhoto: true };
  const imgUrl = cardPngUrl(origin, `/img/mega/player?id=${p.id}&lot=${lotNum}&tot=${state.queue.length}`);
  const cap = buildLiveCaption(lot);
  const { res, isPhoto } = await safeSendCard(env, chatId, imgUrl, cap, liveBidKeyboard(lot), cap);

  if (!res?.result?.message_id) return; // Never advance cursor if message failed to appear
  lot.msgId = res.result.message_id;
  lot.isPhoto = isPhoto;
  state.cursor++;
  state.lot = lot;
  await saveAuction(env, chatId, state);
  if (ctx) ctx.waitUntil(runLotTimer(env, origin, chatId, lotId, 0, ctx));
}

async function runLotTimer(env, origin, chatId, lotId, seq, ctx) {
  await sleep(2200);
  let state = await getAuction(env, chatId);
  if (!state || state.phase !== "LIVE" || !state.lot || state.lot.lotId !== lotId || state.lot.bidSeq !== seq) return;

  // Smart AI bidding
  const lot = state.lot;
  const p = POOL_MAP[lot.playerId];
  const aiCands = Object.values(state.teams).filter((t) => {
    if (!t.isAi || t.code === lot.bidder || lot.passed.includes(t.code) || t.squad.length >= SQUAD_MAX) return false;
    const c = countRoles(t.squad);
    if (p.os && c.OS >= OS_MAX) return false;
    const val = (p.set === 1 ? 11 : 6) + Math.random() * 5;
    const next = lot.bid === 0 ? p.base : Number((lot.bid + (lot.bid >= 6 ? 1 : 0.5)).toFixed(2));
    return next <= Math.min(val, maxSafeBid(t.purse, t.squad.length));
  });

  if (aiCands.length && Math.random() < 0.72) {
    const ai = aiCands[Math.floor(Math.random() * aiCands.length)];
    const next = lot.bid === 0 ? p.base : Number((lot.bid + (lot.bid >= 6 ? 1 : 0.5)).toFixed(2));
    lot.bid = next; lot.bidder = ai.code; lot.bidderName = ai.name; lot.bidSeq++; lot.lastBidAt = Date.now();
    lot.history.push(`${TEAM_META[ai.code]?.e || "🏏"} <b>${ai.code}</b> — <b>${fmtCr(next)}</b> <i>(AI)</i>`);
    await saveAuction(env, chatId, state);
    await editLiveMsg(env, chatId, lot, "🤖 <i>AI bid placed — 7s to counter...</i>");
    return runLotTimer(env, origin, chatId, lotId, lot.bidSeq, ctx);
  }

  await sleep(HAMMER_MS - 2200);
  state = await getAuction(env, chatId);
  if (!state || state.phase !== "LIVE" || !state.lot || state.lot.lotId !== lotId || state.lot.bidSeq !== seq) return;
  return finalizeLot(env, origin, chatId, lotId, ctx);
}

async function finalizeLot(env, origin, chatId, lotId, ctx) {
  const state = await getAuction(env, chatId);
  if (!state || state.phase !== "LIVE" || !state.lot || state.lot.lotId !== lotId) return;
  const lot = state.lot;
  const p = POOL_MAP[lot.playerId];
  state.lot = null;

  if (lot.msgId) await delMsg(env, chatId, lot.msgId);
  if (state.lastResultMsgId) await delMsg(env, chatId, state.lastResultMsgId);

  const nextKb = { inline_keyboard: [[{ text: "▶️ Next Player (If Paused)", callback_data: "mg:next" }]] };

  if (lot.bidder) {
    const team = state.teams[lot.bidder];
    team.squad.push({ id: p.id, price: lot.bid });
    team.purse = Number((team.purse - lot.bid).toFixed(2));
    const soldUrl = cardPngUrl(origin, `/img/mega/sold?team=${encodeURIComponent(team.code)}&name=${encodeURIComponent(p.name)}&price=${lot.bid}&mgr=${encodeURIComponent(team.name)}`);
    const msg = `🔨 <b>SOLD!</b> <b>${esc(p.name)}</b> → ${TEAM_META[team.code]?.e || ""} <b>${team.code}</b> for <b>${fmtCr(lot.bid)}</b>\n💼 Purse: ${fmtCr(team.purse)}  |  👥 Squad: ${team.squad.length}/${SQUAD_MAX}`;
    const { res } = await safeSendCard(env, chatId, soldUrl, msg, nextKb, msg);
    state.lastResultMsgId = res?.result?.message_id || null;
  } else {
    state.unsold.push(p.id);
    const res = await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🚫 <b>UNSOLD:</b> <b>${esc(p.name)}</b> (Base ${fmtCr(p.base)})`, reply_markup: nextKb });
    state.lastResultMsgId = res?.result?.message_id || null;
  }
  await saveAuction(env, chatId, state);

  await sleep(1200);
  const fresh = await getAuction(env, chatId);
  if (fresh && fresh.phase === "LIVE" && !fresh.lot) await dropNextLot(env, origin, chatId, fresh, ctx);
}

async function finishAuction(env, origin, chatId, state) {
  const used = new Set(Object.values(state.teams).flatMap((t) => t.squad.map(getId)));
  const pool = [...state.unsold, ...state.queue.slice(state.cursor)].filter((id) => !used.has(id));
  for (const t of Object.values(state.teams)) {
    while (t.squad.length < SQUAD_MAX && pool.length) {
      const c = countRoles(t.squad);
      const idx = pool.findIndex((id) => { const p = POOL_MAP[id]; return p && (!p.os || c.OS < OS_MAX); });
      if (idx === -1) break;
      const pid = pool.splice(idx, 1)[0];
      const price = Math.min(t.purse, POOL_MAP[pid]?.base || 1);
      t.squad.push({ id: pid, price });
      t.purse = Number(Math.max(0, t.purse - price).toFixed(2));
    }
  }
  state.phase = "READY_PLAYOFFS";
  state.lot = null;
  await saveAuction(env, chatId, state);

  // Instant T10 League Stage → Top 4 Playoffs
  const codes = Object.keys(state.teams);
  const pts = Object.fromEntries(codes.map((c) => [c, { code: c, w: 0, l: 0, nrr: 0 }]));
  for (let i = 0; i < codes.length; i++) {
    for (let j = i + 1; j < codes.length; j++) {
      const m = simT10(state.teams[codes[i]], state.teams[codes[j]], "LEAGUE");
      pts[m.winner].w++; pts[m.loser].l++;
      pts[m.winner].nrr += m.nrrDelta; pts[m.loser].nrr -= m.nrrDelta;
    }
  }
  const table = Object.values(pts).sort((a, b) => b.w - a.w || b.nrr - a.nrr);
  const top4 = table.slice(0, 4).map((x) => x.code);
  state.tourney = {
    queue: [
      { stage: "SEMI-FINAL 1", t1: top4[0], t2: top4[3] },
      { stage: "SEMI-FINAL 2", t1: top4[1], t2: top4[2] }
    ],
    winners: []
  };
  await saveAuction(env, chatId, state);

  const lines = table.map((r, i) => `${i < 4 ? "🟢" : "⚪"} <b>#${i + 1} ${r.code}</b> — ${r.w}W ${r.l}L  <i>(NRR ${r.nrr >= 0 ? "+" : ""}${r.nrr.toFixed(2)})</i>`).join("\n");
  return tg(env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: `🏁 <b>BLITZ AUCTION COMPLETE!</b>\n${DIV}\n📊 <b>T10 LEAGUE POINTS TABLE</b>\n<blockquote>${lines}</blockquote>\nTop 4 qualify for Live Playoffs!`,
    reply_markup: { inline_keyboard: [[{ text: "🏆 Launch Top-4 Playoffs", callback_data: "mg:nextmatch" }]] }
  });
}

function simT10(t1, t2, stage) {
  const pitches = ["BATTING PARADISE", "PACE DECK", "SPIN TRACK"];
  const pitch = pitches[Math.floor(Math.random() * pitches.length)];
  const power = (t) => {
    const c = countRoles(t.squad);
    const bal = (c.WK >= 1 ? 5 : -8) + (c.BAT >= 2 ? 5 : -5) + (c.BOWL >= 2 ? 5 : -8) + (c.AR >= 1 ? 4 : -4);
    const raw = t.squad.reduce((s, x) => { const p = POOL_MAP[getId(x)]; return s + (p ? (p.bat || 75) + (p.bowl || 55) + (p.clutch || 75) : 180); }, 0) / Math.max(1, t.squad.length);
    return raw + bal + (Math.random() * 24 - 12);
  };
  const p1 = power(t1), p2 = power(t2);
  const r1 = Math.max(68, Math.round(92 + (p1 - 190) * 0.6 + Math.random() * 28));
  const w1 = Math.min(6, Math.floor(Math.random() * 6));
  const r2 = Math.max(65, Math.round(92 + (p2 - 190) * 0.6 + Math.random() * 28));
  const w2 = Math.min(6, Math.floor(Math.random() * 6));
  const win1 = r1 >= r2;
  const winner = win1 ? t1.code : t2.code, loser = win1 ? t2.code : t1.code;
  const wTeam = win1 ? t1 : t2;
  const star = POOL_MAP[getId(wTeam.squad[Math.floor(Math.random() * wTeam.squad.length)])] || { name: "Captain" };
  return {
    stage, pitch, t1: t1.code, t2: t2.code, s1: `${r1}/${w1}`, s2: `${r2}/${w2}`,
    winner, loser, margin: win1 ? `${Math.max(1, r1 - r2)} RUNS` : `${Math.max(1, 6 - w2)} WKTS`,
    nrrDelta: Math.abs(r1 - r2) / 10,
    motm: star.name, motmStat: `${28 + Math.floor(Math.random() * 26)}* (${14 + Math.floor(Math.random() * 9)})`,
    topBat: `${star.name} ${32 + Math.floor(Math.random() * 20)}`, topBowl: `${star.name} 2/${12 + Math.floor(Math.random() * 10)}`
  };
}

async function runNextPlayoffMatch(env, origin, chatId, state) {
  const q = state.tourney?.queue || [];
  if (!q.length) return;
  const next = q.shift();
  const m = simT10(state.teams[next.t1], state.teams[next.t2], next.stage);
  state.lastMatch = m;
  state.tourney.winners.push(m.winner);
  if (q.length === 0 && state.tourney.winners.length === 2) {
    state.tourney.queue.push({ stage: "GRAND FINAL", t1: state.tourney.winners[0], t2: state.tourney.winners[1] });
    state.tourney.winners = [];
  }
  await saveAuction(env, chatId, state);

  const img = cardPngUrl(origin, `/img/mega/match?chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
  const isFinal = next.stage === "GRAND FINAL";
  const kb = isFinal ? null : { inline_keyboard: [[{ text: "▶️ Next Playoff Match", callback_data: "mg:nextmatch" }]] };
  await safeSendCard(env, chatId, img, `🏏 <b>${m.stage}:</b> ${m.winner} won by ${m.margin}!`, kb);

  if (isFinal) {
    const champ = state.teams[m.winner];
    const cUrl = cardPngUrl(origin, `/img/mega/champ?team=${encodeURIComponent(champ.code)}&mgr=${encodeURIComponent(champ.name)}&pott=${encodeURIComponent(m.motm)}&stat=MVP`);
    await safeSendCard(env, chatId, cUrl, `🏆 <b>${champ.code} ARE BLITZ MINI-AUCTION CHAMPIONS!</b>\nManager: ${fmtMgr(champ)}`);
    state.phase = "FINISHED";
    await saveAuction(env, chatId, state);
  }
}

function buildAnalyticsPdf(state, endedBy) {
  const clean = (s) => String(s || "").replace(/₹/g, "Rs.").replace(/[^\x20-\x7E]/g, "").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
  const teams = Object.values(state.teams || {});
  const allBuys = teams.flatMap((t) => (t.squad || []).map((s) => ({ team: t.code, p: POOL_MAP[getId(s)], price: getPrice(s) }))).filter((x) => x.p);
  const totalSpend = allBuys.reduce((a, b) => a + b.price, 0);
  const topBuy = [...allBuys].sort((a, b) => b.price - a.price)[0];

  const pageStreams = [];
  let cmds = [];
  let y = 760;

  const startPage = (isFirst = false) => {
    cmds = [
      // Deep Navy Background (#0E1726) + Cyan Top Bar (#00E5FF)
      "0.055 0.09 0.149 rg 0 0 595 842 re f",
      "0 0.898 1 rg 0 834 595 8 re f",
      "0 0.902 0.463 rg 0 830 595 4 re f"
    ];
    if (isFirst) {
      cmds.push(
        "0.07 0.125 0.21 rg 30 725 535 90 re f",
        "BT /F2 18 Tf 0 0.898 1 rg 46 788 Td (PRIME PITCH  |  BLITZ AUCTION ANALYTICS) Tj ET",
        `BT /F1 9 Tf 0.7 0.78 0.88 rg 46 768 Td (${clean(`Ended by: ${endedBy}  |  Phase: ${state.phase}  |  ${new Date().toUTCString()}`)}) Tj ET`,
        `BT /F2 10 Tf 0 0.902 0.463 rg 46 744 Td (${clean(`Sold: ${allBuys.length}  |  Unsold: ${(state.unsold || []).length}  |  Total Spend: ${fmtCr(totalSpend)}  |  Top Buy: ${topBuy ? `${topBuy.p.name} (${topBuy.team} - ${fmtCr(topBuy.price)})` : "N/A"}`)}) Tj ET`
      );
      y = 700;
    } else {
      cmds.push("BT /F2 12 Tf 0 0.898 1 rg 36 806 Td (PRIME PITCH  |  FRANCHISE ANALYTICS (CONT.)) Tj ET");
      y = 780;
    }
  };

  startPage(true);

  for (const t of teams) {
    const neededH = 125 + Math.max(1, t.squad.length) * 14;
    if (y - neededH < 40) { pageStreams.push(cmds.join("\n")); startPage(false); }

    const c = countRoles(t.squad);
    const spent = Number((PURSE_INIT - t.purse).toFixed(2));
    const pct = Math.min(1, spent / PURSE_INIT);
    const an = analyzeSquad(t.squad, t.purse);

    // Team Card Box
    cmds.push(`0.075 0.133 0.224 rg 30 ${y - neededH + 14} 535 ${neededH - 8} re f`);
    cmds.push(`0 0.898 1 RG 1 w 30 ${y - neededH + 14} 535 ${neededH - 8} re S`);

    // Header + Grade Badge
    cmds.push(`BT /F2 12 Tf 1 1 1 rg 44 ${y - 12} Td (${clean(`${t.code} - ${t.name}`)}) Tj ET`);
    cmds.push(`0 0.902 0.463 rg 480 ${y - 18} 72 18 re f`);
    cmds.push(`BT /F2 9 Tf 0.05 0.09 0.15 rg 494 ${y - 12} Td (${an.grade}) Tj ET`);

    // Spend Progress Bar
    cmds.push(`0.14 0.21 0.33 rg 44 ${y - 34} 260 8 re f`);
    cmds.push(`0 0.898 1 rg 44 ${y - 34} ${Math.round(260 * pct)} 8 re f`);
    cmds.push(`BT /F1 9 Tf 0.78 0.85 0.94 rg 314 ${y - 33} Td (${clean(`Spent: ${fmtCr(spent)} / Rs.60 Cr | Left: ${fmtCr(t.purse)} | ${t.squad.length}/7 (OS:${c.OS}/3)`)}) Tj ET`);

    // Pros & Cons
    cmds.push(`BT /F2 8 Tf 0 0.902 0.463 rg 44 ${y - 50} Td (${clean(`PROS: ${an.pros[0] || "Building core"}`)}) Tj ET`);
    cmds.push(`BT /F2 8 Tf 1 0.42 0.42 rg 44 ${y - 63} Td (${clean(`CONS: ${an.cons[0] || "No major weaknesses!"}`)}) Tj ET`);
    cmds.push(`BT /F1 8 Tf 0.65 0.74 0.85 rg 44 ${y - 77} Td (${clean(`ROLES: WK ${c.WK}  |  BAT ${c.BAT}  |  AR ${c.AR}  |  FAST ${c.FAST}  |  SPIN ${c.SPIN}`)}) Tj ET`);

    let py = y - 94;
    if (!t.squad.length) {
      cmds.push(`BT /F1 9 Tf 0.6 0.68 0.78 rg 52 ${py} Td ((No players bought)) Tj ET`);
    } else {
      t.squad.forEach((s, i) => {
        const p = POOL_MAP[getId(s)];
        cmds.push(`BT /F1 9 Tf 0.94 0.96 1 rg 52 ${py} Td (${clean(`${i + 1}. ${p?.name || "?"} (${p?.role || "?"}${p?.os ? " - OS" : ""})`)}) Tj ET`);
        cmds.push(`BT /F2 9 Tf 0 0.902 0.463 rg 465 ${py} Td (${clean(fmtCr(getPrice(s)))}) Tj ET`);
        py -= 14;
      });
    }
    y -= neededH + 10;
  }

  pageStreams.push(cmds.join("\n"));

  const objs = [
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    `2 0 obj\n<< /Type /Pages /Kids [${pageStreams.map((_, i) => `${5 + i * 2} 0 R`).join(" ")}] /Count ${pageStreams.length} >>\nendobj\n`,
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n",
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n"
  ];
  pageStreams.forEach((stream, i) => {
    objs.push(`${5 + i * 2} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${6 + i * 2} 0 R >>\nendobj\n`);
    objs.push(`${6 + i * 2} 0 obj\n<< /Length ${stream.length} >>\nstream\n${stream}\nendstream\nendobj\n`);
  });

  let pdf = "%PDF-1.4\n";
  const off = [0];
  for (const o of objs) { off.push(pdf.length); pdf += o; }
  const xref = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + off.slice(1).map((x) => `${String(x).padStart(10, "0")} 00000 n \n`).join("") + `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

async function sendAnalyticsPdf(env, chatId, state, endedBy) {
  const fd = new FormData();
  fd.append("chat_id", chatId);
  fd.append("caption", `📊 <b>Blitz Auction Analytics PDF</b>\n🛑 Ended by <b>${esc(endedBy)}</b>. Type /mega to start a new Blitz room!`);
  fd.append("parse_mode", "HTML");
    fd.append("document", new Blob([buildAnalyticsPdf(state, endedBy)], { type: "application/pdf" }), "Blitz_Auction_Analytics.pdf");
  await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: fd });
}

export async function handleMegaCommand(env, origin, msg, cmd, ctx) {
  const chatId = String(msg.chat.id), userId = String(msg.from.id), name = msg.from.first_name || "Manager";
  if (cmd === "/mega") {
    const existing = await getAuction(env, chatId);
    if (existing && existing.phase !== "FINISHED") return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `⚡ A Blitz Auction is active (<b>${existing.phase}</b>). Use /mysquad or /endmega.` });
    const state = { phase: "LOBBY", hostId: userId, teams: {}, queue: [], cursor: 0, unsold: [], lot: null, tourney: null };
    await saveAuction(env, chatId, state);
    const cap = buildLobbyCaption(state);
    const { res } = await safeSendCard(env, chatId, cardPngUrl(origin, "/img/mega/rules?v=2"), cap, lobbyKeyboard(state), cap);
    state.lobbyMsgId = res?.result?.message_id || null;
    return saveAuction(env, chatId, state);
  }
      if (cmd === "/next") {
    const state = await getAuction(env, chatId);
    if (!state || state.phase !== "LIVE") return tg(env, "sendMessage", { chat_id: chatId, text: "No live Blitz Auction running." });
    if (state.lot) {
      const left = Math.ceil((HAMMER_MS - (Date.now() - state.lot.lastBidAt)) / 1000);
      if (left > 0) return tg(env, "sendMessage", { chat_id: chatId, text: `⏳ Current lot active — wait ${left}s or tap Hammer Now.` });
      return finalizeLot(env, origin, chatId, state.lot.lotId, ctx);
    }
    return dropNextLot(env, origin, chatId, state, ctx);
  }
  if (cmd === "/mysquad") {
    const state = await getAuction(env, chatId);
    if (!state) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Blitz Auction! Start one with /mega." });
    const team = findUserTeam(state, userId);
    if (!team) return tg(env, "sendMessage", { chat_id: chatId, text: "You haven't joined a franchise!" });
    const url = cardPngUrl(origin, `/img/mega/squad?chat=${encodeURIComponent(chatId)}&team=${encodeURIComponent(team.code)}&t=${Date.now()}`);
    const an = analyzeSquad(team.squad, team.purse);
    const prosTxt = an.pros.length ? an.pros.map((x) => `✅ ${x}`).join("\n") : "• Still building core.";
    const consTxt = an.cons.length ? an.cons.map((x) => `⚠️ ${x}`).join("\n") : "• Zero major flaws!";
    const cap = `📋 <b>${team.code} BLITZ VII (${team.squad.length}/7) • Grade: ${an.grade}</b>\n${DIV}\n🧠 <b>AI EXPERT COACH ANALYSIS</b>\n<blockquote><b>PROS:</b>\n${prosTxt}\n\n<b>CONS:</b>\n${consTxt}</blockquote>`;
    return safeSendCard(env, chatId, url, cap);
  }
  if (cmd === "/endmega") {
    const old = await getAuction(env, chatId);
    if (!old) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Blitz Auction to end." });
    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `⚠️ <b>End Blitz Auction?</b>\nConfirm to stop the auction, clean up old messages, and export the <b>Detailed Analytics PDF</b>.`,
      reply_markup: { inline_keyboard: [[{ text: "✅ Yes, End & Send PDF", callback_data: "mg:endyes" }, { text: "❌ Cancel", callback_data: "mg:endno" }]] }
    });
  }
  if (cmd === "/manager") {
    const t = msg.reply_to_message?.from && !msg.reply_to_message.from.is_bot ? msg.reply_to_message.from : msg.from;
    return safeSendCard(env, chatId, cardPngUrl(origin, `/img/mega/manager?chat=${encodeURIComponent(chatId)}&user=${t.id}&t=${Date.now()}`), `🏆 <b>${esc(t.first_name)}'s Manager Card</b>`);
  }
  if (cmd === "/megatable") {
    return safeSendCard(env, chatId, cardPngUrl(origin, `/img/mega/table?scope=group&metric=trophies&chat=${encodeURIComponent(chatId)}&t=${Date.now()}`), `🏆 <b>BLITZ AUCTION LEADERBOARD</b>`);
  }
}

export async function handleMegaCallback(env, origin, cb, ctx) {
  const data = cb.data || "", chatId = String(cb.message.chat.id), userId = String(cb.from.id);
  const name = cb.from.first_name || "Manager", username = cb.from.username ? `@${cb.from.username}` : "";
  const toast = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });
  const state = await getAuction(env, chatId);
  if (!state) return toast("No active auction!", true);

  if (data === "mg:endno") { await toast("Cancelled!"); return delMsg(env, chatId, cb.message.message_id); }
  if (data === "mg:endyes") {
    await toast("Generating Analytics PDF...");
    await delMsg(env, chatId, cb.message.message_id);
    await delMsg(env, chatId, state.lobbyMsgId);
    await delMsg(env, chatId, state.lot?.msgId);
    await delMsg(env, chatId, state.lastResultMsgId);
    await sendAnalyticsPdf(env, chatId, state, name);
    await env.DB.prepare("DELETE FROM mega_auctions WHERE chat_id = ?").bind(chatId).run();
    return;
  }
      if (data === "mg:next") {
    if (state.phase !== "LIVE") return toast("Auction not live!", true);
    if (state.lot) {
      const left = Math.ceil((HAMMER_MS - (Date.now() - state.lot.lastBidAt)) / 1000);
      if (left > 0) return toast(`⏳ Wait ${left}s for current lot!`);
      await toast("🔨 Force-hammering stuck lot...");
      return finalizeLot(env, origin, chatId, state.lot.lotId, ctx);
    }
    await toast("Dropping next player...");
    return dropNextLot(env, origin, chatId, state, ctx);
  }
  if (data.startsWith("mg:join:")) {
    if (state.phase !== "LOBBY") return toast("Already started!", true);
    const code = data.split(":")[2];
    if (state.teams[code]) return toast(`${code} is taken!`, true);
    if (findUserTeam(state, userId)) return toast("Already joined a franchise!", true);
    state.teams[code] = { code, userId, name, username, isAi: false, purse: PURSE_INIT, squad: [] };
    await saveAuction(env, chatId, state);
    await toast(`Joined ${code}!`);
    const cap = buildLobbyCaption(state), isPhoto = Boolean(cb.message?.photo);
    return tg(env, isPhoto ? "editMessageCaption" : "editMessageText", { chat_id: chatId, message_id: cb.message.message_id, parse_mode: "HTML", ...(isPhoto ? { caption: cap } : { text: cap }), reply_markup: lobbyKeyboard(state) });
  }
  if (data === "mg:cancel") {
    if (userId !== state.hostId) return toast("Only host can cancel!", true);
    await env.DB.prepare("DELETE FROM mega_auctions WHERE chat_id = ?").bind(chatId).run();
    await toast("Lobby cancelled.");
    return delMsg(env, chatId, cb.message.message_id);
  }
  if (data === "mg:start") {
    if (state.phase !== "LOBBY") return toast("Already live!", true);
    const humans = Object.keys(state.teams).length;
    if (humans < 1) return toast("At least 1 manager must join!", true);
    const aiToAdd = Math.min(4, Math.max(0, 10 - humans));
    let added = 0;
    for (const f of FRANCHISES) {
      if (added >= aiToAdd) break;
      if (!state.teams[f]) { state.teams[f] = { code: f, userId: `AI_${f}`, name: `${f} AI`, username: "", isAi: true, purse: PURSE_INIT, squad: [] }; added++; }
    }
    state.phase = "LIVE"; state.queue = buildBlitzQueue(); state.cursor = 0;
    await delMsg(env, chatId, state.lobbyMsgId || cb.message.message_id);
    state.lobbyMsgId = null;
    await saveAuction(env, chatId, state);
    await toast("Blitz Auction LIVE!");
    return dropNextLot(env, origin, chatId, state, ctx);
  }
  if (data === "mg:purse") {
    const team = findUserTeam(state, userId);
    if (!team) return toast("Not a manager!", true);
    const c = countRoles(team.squad);
    return toast(`💼 ${team.code}\n💰 Purse: ${fmtCr(team.purse)} (Max safe: ${fmtCr(maxSafeBid(team.purse, team.squad.length))})\n👥 Squad: ${team.squad.length}/7 | OS: ${c.OS}/3\n📌 ${getCoachTip(team.squad)}`, true);
  }
  if (data.startsWith("mg:bid:")) {
    const [, , lotId, incStr] = data.split(":"), inc = parseFloat(incStr), lot = state.lot;
    if (!lot || lot.lotId !== lotId) return toast("🔨 Lot finished!");
    const team = findUserTeam(state, userId);
    if (!team) return toast("Join to bid!", true);
    if (lot.passed.includes(team.code)) return toast("You passed!", true);
    if (lot.bidder === team.code) return toast("You hold the highest bid!", true);
    if (team.squad.length >= SQUAD_MAX) return toast("Your 7-player squad is full!", true);
    if (inc === 0 && lot.bid > 0) return toast(`Already opened at ${fmtCr(lot.bid)}!`, true);
    const p = POOL_MAP[lot.playerId], c = countRoles(team.squad);
    if (p.os && c.OS >= OS_MAX) return toast("✈️ Overseas limit (3/3) reached!", true);
    const nextBid = lot.bid === 0 ? p.base : Number((lot.bid + inc).toFixed(2));
    const safe = maxSafeBid(team.purse, team.squad.length);
    if (nextBid > safe) return toast(`💰 Exceeds max safe bid (${fmtCr(safe)})!`, true);
    lot.bid = nextBid; lot.bidder = team.code; lot.bidderName = team.name; lot.bidSeq++; lot.lastBidAt = Date.now();
    lot.history.push(`${TEAM_META[team.code]?.e || "🏏"} <b>${team.code}</b> — <b>${fmtCr(nextBid)}</b> <i>(${esc(team.name.slice(0, 12))})</i>`);
    await saveAuction(env, chatId, state);
    await toast(`Bid placed: ${fmtCr(nextBid)}!`);
    await editLiveMsg(env, chatId, lot);
    if (ctx) ctx.waitUntil(runLotTimer(env, origin, chatId, lotId, lot.bidSeq, ctx));
    return;
  }
  if (data.startsWith("mg:pass:")) {
    const lotId = data.split(":")[2], lot = state.lot;
    if (!lot || lot.lotId !== lotId) return toast("🔨 Lot finished!");
    const team = findUserTeam(state, userId);
    if (!team || lot.bidder === team.code) return toast("Can't pass right now!", true);
    if (!lot.passed.includes(team.code)) lot.passed.push(team.code);
    await saveAuction(env, chatId, state);
    return toast("Passed.");
  }
  if (data.startsWith("mg:hammer:")) {
    const lotId = data.split(":")[2], lot = state.lot;
    if (!lot || lot.lotId !== lotId) return toast("🔨 Already hammered!");
    const left = Math.ceil((HAMMER_MS - (Date.now() - lot.lastBidAt)) / 1000);
    if (left > 0) return toast(`⏳ Auto-hammer in ${left}s!`, true);
    await toast("🔨 Hammered!");
    return finalizeLot(env, origin, chatId, lotId, ctx);
  }
  if (data === "mg:nextmatch") {
    await toast("Simulating T10 Playoff...");
    return runNextPlayoffMatch(env, origin, chatId, state);
  }
}

export async function getMegaStateForCard(env, chatId) { return getAuction(env, chatId); }
                  
