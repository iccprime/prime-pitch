import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { getDraftPlayer, generateAuctionQueue } from "./pdraft_pool.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { ensureClubUser } from "./club.js";

export const PDRAFT_SQLS = [
  `CREATE TABLE IF NOT EXISTS pdraft_cups (
    id TEXT PRIMARY KEY, chat_id TEXT UNIQUE, state_json TEXT, updated_at INTEGER
  )`
];

let _pdSchemaOk = false;
async function ensurePdSchema(env) {
  if (_pdSchemaOk) return;
  try { await env.DB.prepare(PDRAFT_SQLS[0]).run(); } catch {}
  _pdSchemaOk = true;
}

let _botUserCache = null;
async function getBotUsername(env) {
  if (_botUserCache) return _botUserCache;
  try {
    const r = await tg(env, "getMe", {});
    if (r?.result?.username) _botUserCache = r.result.username;
  } catch {}
  return _botUserCache || "";
}

const PITCHES = {
  green:    { key: "green",    name: "Green Seam",    ico: "🟢", paceE: -0.55, paceW: 1.18, spinE: 0.25,  spinW: 0.90, batSr: 0.96 },
  dusty:    { key: "dusty",    name: "Dusty Turner",  ico: "🟤", paceE: 0.25,  paceW: 0.92, spinE: -0.65, spinW: 1.24, batSr: 0.94 },
  flat:     { key: "flat",     name: "Flat Road",     ico: "🟡", paceE: 0.65,  paceW: 0.82, spinE: 0.55,  spinW: 0.84, batSr: 1.10 },
  sporting: { key: "sporting", name: "Sporting Turf", ico: "⚪", paceE: 0.0,   paceW: 1.02, spinE: 0.0,   spinW: 1.02, batSr: 1.01 },
  slow:     { key: "slow",     name: "Slow & Low",    ico: "🔵", paceE: -0.15, paceW: 1.04, spinE: -0.45, spinW: 1.14, batSr: 0.92 }
};
const PITCH_KEYS = Object.keys(PITCHES);

const PURSE_START = 100;
const MIN_BID = 2;
const LOT_AFK_MS = 22000;
const CAP_AFK_MS = 25000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const shortName = (n, max = 16) => {
  const parts = String(n || "").trim().split(/\s+/);
  const s = parts.length > 1 ? `${parts[0][0]} ${parts.slice(1).join(" ")}` : parts[0];
  return s.slice(0, max);
};
const fmtOv = (b) => `${Math.floor(b / 6)}.${b % 6}`;

async function canDmUser(env, uid) {
  try {
    const r = await tg(env, "sendChatAction", { chat_id: uid, action: "typing" });
    return Boolean(r && r.ok);
  } catch {
    return false;
  }
}

function maxBidFor(s, mgr) {
  const needAfter = Math.max(0, s.squadSize - mgr.squad.length - 1);
  return Math.max(0, mgr.purse - needAfter * MIN_BID);
}

function activeBidders(s) {
  return s.managers.filter((m) => m.squad.length < s.squadSize);
}

async function lobbyKb(env, s) {
  const botU = await getBotUsername(env);
  const fmtLbl = s.squadSize === 5 ? "⚡ Format: 5-Player (5 Ov)" : "🏟️ Format: 7-Player (10 Ov)";
  const rows = [
    [{ text: `⚔️ Join Auction (${s.managers.length}/10)`, callback_data: `pd:join:${s.id}` }],
    [{ text: fmtLbl, callback_data: `pd:fmt:${s.id}` }]
  ];
  if (botU) rows.push([{ text: "📩 Activate DM & Auto-Join", url: `https://t.me/${botU}?start=pjoin_${s.id}` }]);
  rows.push([
    { text: "🔨 Start Auction", callback_data: `pd:start:${s.id}` },
    { text: "❌ Cancel", callback_data: `pd:cancel:${s.id}` }
  ]);
  return { inline_keyboard: rows };
}

function lobbyCaption(s) {
  const p = PITCHES[s.pitch];
  const ov = s.squadSize === 5 ? 5 : 10;
  return (
    `🔨  <b>PRIME DRAFT  ·  BLIND-BID AUCTION</b>\n\n` +
    `💰  <b>Purse:</b> 100 Cr   ·   🏏  <b>Squad:</b> ${s.squadSize} Players (${ov} Ov)\n` +
    `${p.ico}  <b>Pitch:</b> ${p.name}   ·   👥  <b>Managers:</b> ${s.managers.length}/10\n\n` +
    `<i>IPL 2026 Superstars &amp; Iconic Legends — sealed bids in DM, live gavel in GC!</i>`
  );
}

async function refreshGcCard(env, origin, s, imgPath, caption, kb) {
  if (s.gcMsgId) {
    const r = await tg(env, "editMessageMedia", {
      chat_id: s.chatId, message_id: s.gcMsgId,
      media: { type: "photo", media: cardPngUrl(origin, imgPath), caption, parse_mode: "HTML" },
      reply_markup: kb
    });
    if (r?.ok) return;
  }
  const sent = await sendCardPhoto(env, s.chatId, cardPngUrl(origin, imgPath), caption, kb, caption);
  if (sent?.result?.message_id) s.gcMsgId = sent.result.message_id;
}

export async function startPrimeDraft(env, origin, chatId, userId, name, replyToId = null) {
  await ensurePdSchema(env);
  const ex = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE chat_id = ?").bind(chatId).first();
  if (ex && Date.now() - ex.updated_at < 20 * 60 * 1000) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ A Prime Draft Auction is already active here! Use /pdraftlive or /endpdraft." });
  }
  if (ex) await env.DB.prepare("DELETE FROM pdraft_cups WHERE chat_id = ?").bind(chatId).run();

  const dmOk = await canDmUser(env, userId);
  const id = randId();
  const pitch = PITCH_KEYS[Math.floor(Math.random() * PITCH_KEYS.length)];
  const state = {
    id, chatId, phase: "lobby", pitch, squadSize: 5,
    hostId: userId, hostName: name, gcMsgId: null,
    queue: [], lotIdx: 0, bids: {}, lotTs: 0, lastSold: null,
    managers: [], groups: [], finalMatch: null, podium: null
  };
  if (dmOk) state.managers.push({ uid: userId, name, purse: PURSE_START, squad: [], prices: {}, capId: null, dmMsgId: null });

  await env.DB.prepare("INSERT OR REPLACE INTO pdraft_cups (id, chat_id, state_json, updated_at) VALUES (?, ?, ?, ?)")
    .bind(id, chatId, JSON.stringify(state), Date.now()).run();

  const cap = lobbyCaption(state) + (dmOk ? "" : `\n\n⚠️ <b>${esc(name)}</b>, tap <b>Activate DM &amp; Auto-Join</b> below to unlock your bidding paddle!`);
  const kb = await lobbyKb(env, state);
  const sent = await sendCardPhoto(env, chatId, cardPngUrl(origin, `/img/pdraft?v=lobby&id=${id}&t=${Date.now()}`), cap, kb, cap, replyToId);
  if (sent?.result?.message_id) {
    state.gcMsgId = sent.result.message_id;
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(state), Date.now(), id).run();
  }
}

export async function handleDraftDeepLinkJoin(env, origin, userId, name, cupId) {
  await ensurePdSchema(env);
  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE id = ?").bind(cupId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: userId, parse_mode: "HTML", text: "⚡ <b>Prime Pitch DM Activated!</b>\nYou're verified for the next Prime Draft Auction." });
  const s = JSON.parse(row.state_json);
  if (s.phase !== "lobby") return tg(env, "sendMessage", { chat_id: userId, text: "⚠️ That auction has already begun! You're now DM-verified for the next cup." });
  if (s.managers.some((m) => m.uid === userId)) return tg(env, "sendMessage", { chat_id: userId, parse_mode: "HTML", text: `✅ You're seated at the Auction Table! Wait for <b>${esc(s.hostName)}</b> to start.` });
  if (s.managers.length >= 10) return tg(env, "sendMessage", { chat_id: userId, text: "⚠️ Auction table full (10/10)!" });

  s.managers.push({ uid: userId, name, purse: PURSE_START, squad: [], prices: {}, capId: null, dmMsgId: null });
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
  await refreshGcCard(env, origin, s, `/img/pdraft?v=lobby&id=${s.id}&t=${Date.now()}`, lobbyCaption(s), await lobbyKb(env, s));
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();

  const p = PITCHES[s.pitch];
  return tg(env, "sendMessage", {
    chat_id: userId, parse_mode: "HTML",
    text: `✅  <b>AUCTION PADDLE ACTIVATED!</b>\n\n💰  <b>Purse:</b> 100 Cr   ·   ${p.ico}  <b>Pitch:</b> ${p.name}\n\n<i>Stay right here — your private Blind-Bid Paddle will drop the moment ${esc(s.hostName)} starts!</i>`
  });
}

export async function showPrimeDraftStatus(env, origin, chatId) {
  await ensurePdSchema(env);
  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Prime Draft Auction here. Type /pdraft to host!" });
  const s = JSON.parse(row.state_json);
  s.gcMsgId = null;
  if (s.phase === "lobby") await refreshGcCard(env, origin, s, `/img/pdraft?v=lobby&id=${s.id}&t=${Date.now()}`, lobbyCaption(s), await lobbyKb(env, s));
  else if (s.phase === "auction") await refreshGcCard(env, origin, s, `/img/pdraft?v=lot&id=${s.id}&t=${Date.now()}`, gcLotCaption(s), await gcLotKb(env, s));
  else if (s.phase === "captain") await refreshGcCard(env, origin, s, `/img/pdraft?v=captrk&id=${s.id}&t=${Date.now()}`, capTrackerCaption(s), await capTrackerKb(env, s));
  else return tg(env, "sendMessage", { chat_id: chatId, text: "🏟️ Tournament simulation is live!" });
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
}

export async function endPrimeDraft(env, chatId, name) {
  await ensurePdSchema(env);
  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Prime Draft Auction." });
  await env.DB.prepare("DELETE FROM pdraft_cups WHERE chat_id = ?").bind(chatId).run();
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🏳️ Prime Draft Auction ended by <b>${esc(name)}</b>.` });
                                }
    function gcLotCaption(s) {
  const lot = s.queue[s.lotIdx];
  const p = getDraftPlayer(lot.id);
  const elig = activeBidders(s);
  const done = elig.filter((m) => s.bids[m.uid] !== undefined).length;
  const pitch = PITCHES[s.pitch];
  const badge = p.isLegend ? "👑 RETIRED LEGEND" : `🏏 IPL 2026 · ${p.nat}`;
  return (
    `🔨  <b>LOT #${s.lotIdx + 1}  ·  ${esc(lot.set)}</b>\n\n` +
    `⭐  <b>${esc(p.name.toUpperCase())}</b>  <i>(${badge})</i>\n` +
    `${pitch.ico}  <b>Pitch:</b> ${pitch.name}   ·   🔒  <b>Bids Sealed:</b> ${done}/${elig.length}\n\n` +
    `<i>Open Bot DM to place your secret bid!</i>`
  );
}

async function gcLotKb(env, s) {
  const botU = await getBotUsername(env);
  const rows = [];
  if (botU) rows.push([{ text: "🔨 Open Bidding Paddle (DM)", url: `https://t.me/${botU}` }]);
  rows.push([{ text: "⏱️ Hammer Gavel (22s AFK)", callback_data: `pd:afk:${s.id}:${s.lotIdx}` }]);
  return { inline_keyboard: rows };
}

function dmPaddleCaption(s, mgr) {
  const lot = s.queue[s.lotIdx];
  const p = getDraftPlayer(lot.id);
  const maxB = maxBidFor(s, mgr);
  const myBid = s.bids[mgr.uid];
  const elig = activeBidders(s);
  const done = elig.filter((m) => s.bids[m.uid] !== undefined).length;

  const sqLine = mgr.squad.length
    ? mgr.squad.map((id) => `${shortName(getDraftPlayer(id)?.name || "", 10)}`).join(" · ")
    : "No signings yet";

  const status = mgr.squad.length >= s.squadSize
    ? `✅  <b>YOUR SQUAD IS FULL (${s.squadSize}/${s.squadSize})!</b>\n<i>Watch the GC gavel while other managers finish.</i>`
    : myBid !== undefined
      ? `🔒  <b>YOUR BID SEALED:</b>  ${myBid === 0 ? "<b>PASSED</b>" : `<b>${myBid} Cr</b>`}   <i>(${done}/${elig.length} bids in)</i>`
      : `👇  <b>Tap your secret bid below</b>  <i>(Max allowed: ${maxB} Cr)</i>`;

  return (
    `🔨  <b>LOT #${s.lotIdx + 1}  ·  ${esc(p.name.toUpperCase())}</b>\n\n` +
    `💰  <b>Purse:</b> ${mgr.purse} Cr   ·   📋  <b>Squad:</b> ${mgr.squad.length}/${s.squadSize}\n` +
    `<i>${esc(sqLine)}</i>\n\n` +
    `${status}`
  );
}

function dmPaddleKb(s, mgr) {
  if (mgr.squad.length >= s.squadSize || s.bids[mgr.uid] !== undefined) {
    return { inline_keyboard: [] };
  }
  const maxB = maxBidFor(s, mgr);
  const presets = [2, 5, 8, 12, 16, 20, 25, 30].filter((x) => x <= maxB);
  if (!presets.includes(maxB) && maxB >= MIN_BID) presets.push(maxB);
  const uniq = [...new Set(presets)].slice(0, 9);

  const rows = [];
  for (let i = 0; i < uniq.length; i += 3) {
    rows.push(uniq.slice(i, i + 3).map((amt) => ({
      text: amt === maxB && amt > 2 ? `🔥 ${amt} Cr` : `🪙 ${amt} Cr`,
      callback_data: `pd:bid:${s.id}:${s.lotIdx}:${amt}`
    })));
  }
  rows.push([{ text: "⏭️ Pass This Player", callback_data: `pd:bid:${s.id}:${s.lotIdx}:0` }]);
  return { inline_keyboard: rows };
}

async function broadcastCurrentLot(env, origin, s) {
  // If <= 1 manager still needs players, auto-complete their final slots at 2 Cr so nobody bids alone!
  const elig = activeBidders(s);
  if (elig.length <= 1) {
    if (elig.length === 1) {
      const m = elig[0];
      while (m.squad.length < s.squadSize && s.lotIdx < s.queue.length) {
        const lid = s.queue[s.lotIdx++].id;
        const cost = Math.min(m.purse, MIN_BID);
        m.squad.push(lid);
        m.prices[lid] = cost;
        m.purse = Math.max(0, m.purse - cost);
      }
    }
    return startCaptainPhase(env, origin, s);
  }

  // Ensure queue never runs dry
  if (s.lotIdx >= s.queue.length) {
    for (const m of elig) {
      while (m.squad.length < s.squadSize) {
        const extra = generateAuctionQueue(6).find((x) => !s.managers.some((mm) => mm.squad.includes(x.id)));
        if (!extra) break;
        const cost = Math.min(m.purse, MIN_BID);
        m.squad.push(extra.id); m.prices[extra.id] = cost; m.purse = Math.max(0, m.purse - cost);
      }
    }
    return startCaptainPhase(env, origin, s);
  }

  s.bids = {};
  s.lotTs = Date.now();
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  const img = `/img/pdraft?v=lot&id=${s.id}&t=${Date.now()}`;
  await refreshGcCard(env, origin, s, img, gcLotCaption(s), await gcLotKb(env, s));

  for (const mgr of s.managers) {
    const cap = dmPaddleCaption(s, mgr);
    const kb = dmPaddleKb(s, mgr);
    if (mgr.dmMsgId) {
      const r = await tg(env, "editMessageMedia", {
        chat_id: mgr.uid, message_id: mgr.dmMsgId,
        media: { type: "photo", media: cardPngUrl(origin, img), caption: cap, parse_mode: "HTML" },
        reply_markup: kb
      });
      if (r?.ok) continue;
    }
    const sent = await sendCardPhoto(env, mgr.uid, cardPngUrl(origin, img), cap, kb, cap);
    if (sent?.result?.message_id) mgr.dmMsgId = sent.result.message_id;
  }
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
}

async function resolveCurrentLot(env, origin, s) {
  const lot = s.queue[s.lotIdx];
  const p = getDraftPlayer(lot.id);
  const elig = activeBidders(s);

  const entries = elig.map((m) => ({
    uid: m.uid, name: m.name, amt: s.bids[m.uid] || 0, sqLen: m.squad.length
  }));
  const positive = entries.filter((e) => e.amt > 0);
  positive.sort((a, b) => b.amt - a.amt || a.sqLen - b.sqLen || (Math.random() - 0.5));

  if (positive.length) {
    const win = positive[0];
    const wm = s.managers.find((m) => m.uid === win.uid);
    wm.squad.push(p.id);
    wm.prices[p.id] = win.amt;
    wm.purse = Math.max(0, wm.purse - win.amt);
    s.lastSold = { id: p.id, sold: true, winnerName: wm.name, price: win.amt, entries };
  } else {
    s.lastSold = { id: p.id, sold: false, winnerName: "UNSOLD", price: 0, entries };
  }

  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  const revealLines = entries.map((e) =>
    e.amt > 0 ? `${s.lastSold.sold && e.name === s.lastSold.winnerName ? "🏆" : "•"} <b>${esc(e.name)}</b>: ${e.amt} Cr` : `• ${esc(e.name)}: <i>Pass</i>`
  ).join("   |   ");

  const soldCap = s.lastSold.sold
    ? `🔨  <b>SOLD!  ·  ${esc(p.name.toUpperCase())}</b>\n\n🏆  <b>${esc(s.lastSold.winnerName)}</b> wins for <b>${s.lastSold.price} Cr</b>!\n\n<i>Secret Bids:</i> ${revealLines}`
    : `🔨  <b>UNSOLD  ·  ${esc(p.name.toUpperCase())}</b>\n\n<i>All managers passed — bringing out the next star!</i>`;

  await refreshGcCard(env, origin, s, `/img/pdraft?v=sold&id=${s.id}&t=${Date.now()}`, soldCap, { inline_keyboard: [] });
  await sleep(2300);

  s.lotIdx++;
  return broadcastCurrentLot(env, origin, s);
}

function capTrackerCaption(s) {
  const ready = s.managers.filter((m) => m.capId).length;
  return (
    `👑  <b>AUCTION COMPLETE  ·  CAPTAIN LOCK (${ready}/${s.managers.length})</b>\n\n` +
    `<i>Check your Bot DM and tap your Captain (+Clutch Boost) to kick off the Cup!</i>`
  );
}

async function capTrackerKb(env, s) {
  const botU = await getBotUsername(env);
  const rows = [];
  if (botU) rows.push([{ text: "👑 Pick Captain in DM", url: `https://t.me/${botU}` }]);
  rows.push([{ text: "⏱️ Start Matches (25s AFK)", callback_data: `pd:capafk:${s.id}` }]);
  return { inline_keyboard: rows };
}

async function startCaptainPhase(env, origin, s) {
  s.phase = "captain";
  s.lotTs = Date.now();
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  await refreshGcCard(env, origin, s, `/img/pdraft?v=captrk&id=${s.id}&t=${Date.now()}`, capTrackerCaption(s), await capTrackerKb(env, s));

  for (const mgr of s.managers) {
    const sq = mgr.squad.map(getDraftPlayer).filter(Boolean);
    const listTxt = sq.map((p) => `• <b>${esc(p.name)}</b>  <i>(${p.role} · ${mgr.prices[p.id] || 2} Cr)</i>`).join("\n");
    const cap = `👑  <b>AUCTION COMPLETE  ·  SELECT CAPTAIN</b>\n\n${listTxt}\n\n<i>Tap 1 star below to award Captaincy (+Clutch Boost):</i>`;
    const kb = { inline_keyboard: sq.map((p) => [{ text: `👑 ${p.name} (${p.role})`, callback_data: `pd:cap:${s.id}:${p.id}` }]) };
    const img = `/img/pdraft?v=mysq&id=${s.id}&u=${encodeURIComponent(mgr.uid)}&t=${Date.now()}`;
    if (mgr.dmMsgId) {
      const r = await tg(env, "editMessageMedia", {
        chat_id: mgr.uid, message_id: mgr.dmMsgId,
        media: { type: "photo", media: cardPngUrl(origin, img), caption: cap, parse_mode: "HTML" },
        reply_markup: kb
      });
      if (r?.ok) continue;
    }
    const sent = await sendCardPhoto(env, mgr.uid, cardPngUrl(origin, img), cap, kb, cap);
    if (sent?.result?.message_id) mgr.dmMsgId = sent.result.message_id;
  }
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
    }
                           function buildBattingOrder(mgr) {
  const list = mgr.squad.map(getDraftPlayer).filter(Boolean).map((p) => ({
    ...p, paid: mgr.prices[p.id] || 2, isCap: p.id === mgr.capId,
    r: 0, b: 0, f4: 0, f6: 0, out: false, how: "not out",
    bB: 0, bR: 0, bW: 0, dots: 0
  }));
  const rankBat = (p) => {
    const roleTier = (p.role === "WK" || p.role === "BAT") ? 0 : p.role === "AR" ? 1 : 2;
    const styleOrder = p.tag === "PP Blitz" ? 0 : p.tag === "Anchor" || p.tag === "Chase Master" ? 1 : p.tag === "360 Striker" || p.tag === "Spin Crusher" ? 2 : 3;
    return roleTier * 100 + styleOrder * 10 - (p.avg * 0.15 + p.sr * 0.05);
  };
  return list.sort((a, b) => rankBat(a) - rankBat(b));
}

function chooseBowler(lineup, overNum, lastIdx, pitch, oversLimit) {
  const realB = lineup.map((p, i) => ({ p, i })).filter((x) => x.p.role === "BWL" || x.p.role === "AR");
  const pool = realB.length >= 2 ? realB : lineup.map((p, i) => ({ p, i }));
  const maxB = oversLimit <= 5 ? 12 : (pool.length >= 4 ? 18 : 24);
  const avail = pool.filter((x) => x.p.bB < maxB && x.i !== lastIdx);
  const cands = avail.length ? avail : pool.filter((x) => x.i !== lastIdx);

  const score = (p) => {
    const base = (11 - (p.econ || 10.6)) * 12 + (28 - (p.bsr || 28)) * 2.2 + (p.isCap ? 5 : 0);
    let ph = 0;
    if (overNum <= 1 && (p.tag === "Swing Ace" || p.tag === "Express Pace")) ph += 8;
    else if (overNum >= oversLimit - 2 && (p.tag === "Yorker King" || p.tag === "Death Ace")) ph += 10;
    else if (p.style === "SPIN") ph += 6;
    if (pitch.key === "dusty" && p.style === "SPIN") ph += 8;
    if (pitch.key === "green" && p.style === "PACE") ph += 8;
    return base + ph - (p.bB / 6) * 2.5 + Math.random() * 2;
  };
  cands.sort((a, b) => score(b.p) - score(a.p));
  return cands[0].i;
}

function simInnings(batOrder, bwlOrder, pitch, oversLimit, maxWkts, target = null) {
  let runs = 0, wkts = 0, balls = 0, sIdx = 0, nsIdx = 1, nextIdx = 2, lastBwl = -1;
  for (let ov = 0; ov < oversLimit; ov++) {
    if (wkts >= maxWkts || (target && runs >= target)) break;
    const bIdx = chooseBowler(bwlOrder, ov, lastBwl, pitch, oversLimit);
    lastBwl = bIdx;
    const bwl = bwlOrder[bIdx];

    for (let ball = 0; ball < 6; ball++) {
      if (wkts >= maxWkts || (target && runs >= target)) break;
      const bat = batOrder[sIdx];
      bat.b++; bwl.bB++; balls++;

      const bwlEcon = (bwl.econ || 10.6) + (bwl.style === "SPIN" ? pitch.spinE : pitch.paceE) + (bwl.isCap ? -0.35 : 0);
      const bwlBsr = (bwl.bsr || 28.0) / (bwl.style === "SPIN" ? pitch.spinW : pitch.paceW) / (bwl.isCap ? 1.07 : 1);
      let effSr = (bat.sr || 115) * pitch.batSr * (bat.isCap ? 1.06 : 1);
      let effAvg = (bat.avg || 18) * (bat.isCap ? 1.12 : 1);

      if (ov <= 1 && bat.tag === "PP Blitz") effSr *= 1.12;
      if (ov >= oversLimit - 2 && bat.tag === "Finisher") { effSr *= 1.14; effAvg *= 1.12; }
      if (target && bat.tag === "Chase Master") { effSr *= 1.06; effAvg *= 1.18; }
      if (bwl.style === "SPIN" && bat.tag === "Spin Crusher") effSr *= 1.14;
      if (bat.tag === "360 Striker") effSr *= 1.05;

      let bwlEdge = 1.0;
      if (ov <= 1 && bwl.tag === "Swing Ace") bwlEdge *= 1.14;
      if (ov >= oversLimit - 2 && (bwl.tag === "Yorker King" || bwl.tag === "Death Ace")) bwlEdge *= 1.18;
      if (bwl.tag === "Mystery Spin" || bwl.tag === "Middle Squeeze") bwlEdge *= 1.10;

      const settle = bat.b <= 3 ? 0.90 : bat.r >= 15 ? 1.07 : 1.0;
      let aggr = 1.0;
      if (target) {
        const rrr = ((target - runs) / Math.max(1, oversLimit * 6 - balls + 1)) * 6;
        if (rrr > 13) aggr = 1.18; else if (rrr > 10.5) aggr = 1.08; else if (rrr < 7.5) aggr = 0.88;
      } else if (ov >= oversLimit - 2) aggr = 1.14;

      const wProb = Math.max(0.025, Math.min(0.24, (((effSr / 100) / Math.max(8, effAvg)) * 0.52 + (1 / Math.max(10, bwlBsr)) * bwlEdge * 0.48) * (aggr > 1 ? 1 + (aggr - 1) * 1.45 : 0.92) * (bat.b <= 3 ? 1.12 : 1)));
      if (Math.random() < wProb) {
        wkts++; bat.out = true; bwl.bW++; bwl.dots++;
        const modes = bwl.style === "SPIN"
          ? [`b ${shortName(bwl.name, 11)}`, `st WK b ${shortName(bwl.name, 10)}`, `c & b ${shortName(bwl.name, 10)}`, `lbw b ${shortName(bwl.name, 10)}`]
          : [`b ${shortName(bwl.name, 11)}`, `c deep b ${shortName(bwl.name, 10)}`, `c WK b ${shortName(bwl.name, 10)}`, `lbw b ${shortName(bwl.name, 10)}`];
        bat.how = modes[Math.floor(Math.random() * modes.length)];
        if (wkts < maxWkts) sIdx = nextIdx++;
      } else {
        const rpb = ((effSr / 100) * 0.56 + (bwlEcon / 6) * 0.44) * settle * aggr / (bwlEdge > 1 ? 1.06 : 1);
        const p6 = Math.min(0.23, Math.max(0.02, (rpb - 0.85) * 0.145));
        const p4 = Math.min(0.26, Math.max(0.06, (rpb - 0.55) * 0.19));
        const p2 = 0.11, p1 = Math.max(0.25, Math.min(0.45, 0.36 + (rpb - 1.3) * 0.06));
        const roll = Math.random();
        const r = roll < p6 ? 6 : roll < p6 + p4 ? 4 : roll < p6 + p4 + p2 ? 2 : roll < p6 + p4 + p2 + p1 ? 1 : 0;
        runs += r; bat.r += r; bwl.bR += r;
        if (r === 0) bwl.dots++; if (r === 4) bat.f4++; if (r === 6) bat.f6++;
        if (r % 2 === 1) [sIdx, nsIdx] = [nsIdx, sIdx];
      }
    }
    [sIdx, nsIdx] = [nsIdx, sIdx];
  }
  return { runs, wkts, balls, bats: batOrder, bwls: bwlOrder };
}

function simulateMatch(s, mA, mB, pitch, isKnockout = false) {
  const ovLim = s.squadSize === 5 ? 5 : 10, maxW = s.squadSize - 1;
  const [first, second] = Math.random() < 0.5 ? [mA, mB] : [mB, mA];
  const inn1 = simInnings(buildBattingOrder(first), buildBattingOrder(second), pitch, ovLim, maxW, null);
  const inn2 = simInnings(buildBattingOrder(second), buildBattingOrder(first), pitch, ovLim, maxW, inn1.runs + 1);

  let winner = null, loser = null, margin = "";
  if (inn2.runs > inn1.runs) { winner = second; loser = first; margin = `${second.name} won by ${maxW - inn2.wkts} wkt${maxW - inn2.wkts === 1 ? "" : "s"}`; }
  else if (inn1.runs > inn2.runs) { winner = first; loser = second; margin = `${first.name} won by ${inn1.runs - inn2.runs} run${inn1.runs - inn2.runs === 1 ? "" : "s"}`; }
  else if (isKnockout) {
    const so1 = simInnings(buildBattingOrder(second), buildBattingOrder(first), pitch, 1, 2, null);
    const so2 = simInnings(buildBattingOrder(first), buildBattingOrder(second), pitch, 1, 2, so1.runs + 1);
    winner = so2.runs >= so1.runs ? first : second; loser = winner === first ? second : first;
    margin = `${winner.name} won Super Over (${so2.runs}/${so2.wkts} vs ${so1.runs}/${so1.wkts})`;
  } else margin = "Match Tied";

  const imp = new Map();
  const add = (p, mgr, v) => {
    const k = `${mgr}:${p.id}`, cur = imp.get(k) || { id: p.id, name: p.name, mgr, paid: p.paid || 2, r: 0, b: 0, w: 0, bR: 0, imp: 0 };
    cur.r += p.r; cur.b += p.b; cur.w += p.bW; cur.bR += p.bR; cur.imp += v; imp.set(k, cur);
  };
  for (const p of inn1.bats) add(p, first.name, p.r + p.f6 * 2);
  for (const p of inn1.bwls) if (p.bB > 0) add(p, second.name, p.bW * 24 + p.dots * 1.5 - (p.bR / p.bB) * 3);
  for (const p of inn2.bats) add(p, second.name, p.r + p.f6 * 2);
  for (const p of inn2.bwls) if (p.bB > 0) add(p, first.name, p.bW * 24 + p.dots * 1.5 - (p.bR / p.bB) * 3);
  const potm = [...imp.values()].sort((a, b) => b.imp - a.imp)[0];

  return {
    t1: { uid: first.uid, name: first.name, runs: inn1.runs, wkts: inn1.wkts, balls: inn1.balls, ovNrr: Math.max(0.1, inn1.wkts >= maxW ? ovLim : inn1.balls / 6), bats: inn1.bats, bwls: inn2.bwls },
    t2: { uid: second.uid, name: second.name, runs: inn2.runs, wkts: inn2.wkts, balls: inn2.balls, ovNrr: Math.max(0.1, inn2.wkts >= maxW ? ovLim : inn2.balls / 6), bats: inn2.bats, bwls: inn1.bwls },
    winnerUid: winner?.uid || null, loserUid: loser?.uid || null, margin, potm, ovLim
  };
}

function formatDmScorecard(stage, pitch, m) {
  const innTxt = (team, opp) => {
    const bl = team.bats.filter((p) => p.b > 0).map((p) => `• <b>${esc(p.name)}${p.isCap ? " (C)" : ""}</b> — <b>${p.r}${p.out ? "" : "*"}</b>(${p.b})  <i>SR ${Math.round((p.r / p.b) * 100)} · ${p.f4}×4, ${p.f6}×6 · ${esc(p.how)}</i>`).join("\n");
    const wl = opp.bwls.filter((p) => p.bB > 0).map((p) => `• <b>${esc(p.name)}</b> — <b>${p.bW}/${p.bR}</b>  <i>(${fmtOv(p.bB)} ov · Econ ${((p.bR / p.bB) * 6).toFixed(2)})</i>`).join("\n");
    return `🏏  <b>${esc(team.name)}:  ${team.runs}/${team.wkts}</b>  <i>(${fmtOv(team.balls)}/${m.ovLim} ov)</i>\n${bl}\n\n⚾  <b>${esc(opp.name)} Bowling</b>\n${wl}`;
  };
  return `🏟️  <b>PRIME DRAFT  ·  ${esc(stage)}</b>\n${pitch.ico}  <i>${pitch.name}</i>   ·   🏆  <b>${esc(m.margin)}</b>\n\n${innTxt(m.t1, m.t2)}\n\n───────────────\n\n${innTxt(m.t2, m.t1)}\n\n🏅  <b>POTM:</b>  <b>${esc(m.potm.name)}</b> (${m.potm.r}r · ${m.potm.w}/${m.potm.bR})`;
}

async function runTournament(env, origin, s) {
  const pitch = PITCHES[s.pitch];
  for (const m of s.managers) {
    if (!m.capId || !m.squad.includes(m.capId)) m.capId = [...m.squad].sort((a, b) => (m.prices[b] || 0) - (m.prices[a] || 0))[0];
  }
  s.phase = "simming";
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  const batT = new Map(), bwlT = new Map(), valT = new Map();
  const track = (res) => {
    const eb = (bats, mn) => { for (const p of bats) if (p.b > 0) { const k = `${mn}:${p.id}`, c = batT.get(k) || { name: p.name, mgr: mn, r: 0 }; c.r += p.r; batT.set(k, c); const v = valT.get(k) || { name: p.name, mgr: mn, paid: p.paid || 2, sc: 0, r: 0, w: 0 }; v.r += p.r; v.sc += p.r; valT.set(k, v); } };
    const ew = (bwls, mn) => { for (const p of bwls) if (p.bB > 0) { const k = `${mn}:${p.id}`, c = bwlT.get(k) || { name: p.name, mgr: mn, w: 0, r: 0 }; c.w += p.bW; c.r += p.bR; bwlT.set(k, c); const v = valT.get(k) || { name: p.name, mgr: mn, paid: p.paid || 2, sc: 0, r: 0, w: 0 }; v.w += p.bW; v.sc += p.bW * 24; valT.set(k, v); } };
    eb(res.t1.bats, res.t1.name); ew(res.t2.bwls, res.t2.name); eb(res.t2.bats, res.t2.name); ew(res.t1.bwls, res.t1.name);
  };
  const dm = async (st, r) => {
    const t = formatDmScorecard(st, pitch, r);
    await Promise.all([tg(env, "sendMessage", { chat_id: r.t1.uid, parse_mode: "HTML", text: t }).catch(() => {}), tg(env, "sendMessage", { chat_id: r.t2.uid, parse_mode: "HTML", text: t }).catch(() => {})]);
  };

  const byId = new Map(s.managers.map((m) => [m.uid, m]));
  const N = s.managers.length;
  let finA, finB;

  if (N === 2) { finA = s.managers[0]; finB = s.managers[1]; }
  else {
    const sh = [...s.managers].sort(() => Math.random() - 0.5);
    const gl = N <= 4 ? [{ name: "LEAGUE TABLE", members: sh }] : [{ name: "GROUP A", members: sh.slice(0, Math.ceil(N / 2)) }, { name: "GROUP B", members: sh.slice(Math.ceil(N / 2)) }];
    const tbls = gl.map((g) => ({ name: g.name, rows: g.members.map((m) => ({ uid: m.uid, name: m.name, p: 0, w: 0, l: 0, pts: 0, rf: 0, of: 0, ra: 0, oa: 0, nrr: 0 })) }));
    const fix = [];
    gl.forEach((g, gi) => { for (let i = 0; i < g.members.length; i++) for (let j = i + 1; j < g.members.length; j++) fix.push({ gi, a: g.members[i], b: g.members[j] }); });
    const cut = Math.ceil(fix.length / 2), rec = [];

    for (let i = 0; i < fix.length; i++) {
      const f = fix[i], res = simulateMatch(s, f.a, f.b, pitch, false);
      track(res); await dm(gl[f.gi].name, res);
      const tbl = tbls[f.gi], r1 = tbl.rows.find((x) => x.uid === res.t1.uid), r2 = tbl.rows.find((x) => x.uid === res.t2.uid);
      r1.p++; r2.p++; r1.rf += res.t1.runs; r1.of += res.t1.ovNrr; r1.ra += res.t2.runs; r1.oa += res.t2.ovNrr;
      r2.rf += res.t2.runs; r2.of += res.t2.ovNrr; r2.ra += res.t1.runs; r2.oa += res.t1.ovNrr;
      if (res.winnerUid === r1.uid) { r1.w++; r1.pts += 2; r2.l++; } else if (res.winnerUid === r2.uid) { r2.w++; r2.pts += 2; r1.l++; } else { r1.pts++; r2.pts++; }
      for (const r of [r1, r2]) r.nrr = (r.rf / r.of) - (r.ra / r.oa);
      tbl.rows.sort((a, b) => b.pts - a.pts || b.nrr - a.nrr);
      rec.push(`• ${esc(res.t1.name)} ${res.t1.runs}/${res.t1.wkts} vs ${esc(res.t2.name)} ${res.t2.runs}/${res.t2.wkts} — <b>${esc(res.margin)}</b>`);

      if (i + 1 === cut || i + 1 === fix.length) {
        s.groups = tbls;
        await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
        await refreshGcCard(env, origin, s, `/img/pdraft?v=table&id=${s.id}&t=${Date.now()}`, `📊  <b>GROUP STANDINGS</b>\n\n${rec.slice(-4).join("\n")}\n\n<i>Full scorecards sent to each manager's DM.</i>`, { inline_keyboard: [] });
        await sleep(3000);
      }
    }
    if (tbls.length === 1) { finA = byId.get(tbls[0].rows[0].uid); finB = byId.get(tbls[0].rows[1].uid); }
    else {
      const sf1 = simulateMatch(s, byId.get(tbls[0].rows[0].uid), byId.get(tbls[1].rows[1].uid), pitch, true);
      const sf2 = simulateMatch(s, byId.get(tbls[1].rows[0].uid), byId.get(tbls[0].rows[1].uid), pitch, true);
      track(sf1); track(sf2); await dm("SEMI-FINAL 1", sf1); await dm("SEMI-FINAL 2", sf2);
      finA = byId.get(sf1.winnerUid); finB = byId.get(sf2.winnerUid);
      await tg(env, "sendMessage", { chat_id: s.chatId, parse_mode: "HTML", text: `🔥  <b>SEMI-FINALS DECIDED!</b>\n\n1️⃣  <b>${esc(sf1.margin)}</b>\n2️⃣  <b>${esc(sf2.margin)}</b>\n\n<i>Full scorecards sent to finalists' DMs!</i>` });
      await sleep(2800);
    }
  }

  s.finalPair = { a: finA, b: finB };
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
  const vsCap = `🏆  <b>PRIME DRAFT  ·  THE GRAND FINAL</b>\n\n⚔️  <b>${esc(finA.name)}</b>  VS  <b>${esc(finB.name)}</b>\n${pitch.ico}  <i>${pitch.name} · Simulating live...</i>`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=vs&id=${s.id}&t=${Date.now()}`), vsCap, null, vsCap);
  await sleep(3400);

  const fRes = simulateMatch(s, finA, finB, pitch, true);
  track(fRes); s.finalMatch = fRes;
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
  const fCap = `🏁  <b>GRAND FINAL SCORECARD</b>\n\n🏆  <b>${esc(fRes.margin)}</b>\n🏏  ${esc(fRes.t1.name)}: <b>${fRes.t1.runs}/${fRes.t1.wkts}</b>  vs  ${esc(fRes.t2.name)}: <b>${fRes.t2.runs}/${fRes.t2.wkts}</b>\n🏅  <b>Final POTM:</b> ${esc(fRes.potm.name)} (${fRes.potm.r}r · ${fRes.potm.w}/${fRes.potm.bR})`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=final&id=${s.id}&t=${Date.now()}`), fCap, null, fCap);
  await dm("GRAND FINAL", fRes);
  await sleep(3200);

  const champ = byId.get(fRes.winnerUid), runner = byId.get(fRes.loserUid);
  const cCoins = 60 + N * 20, rCoins = 30 + N * 10, pCoins = 25;
  const orange = [...batT.values()].sort((a, b) => b.r - a.r)[0] || { name: "—", mgr: "", r: 0 };
  const purple = [...bwlT.values()].sort((a, b) => b.w - a.w || a.r - b.r)[0] || { name: "—", mgr: "", w: 0 };
  const bestVal = [...valT.values()].sort((a, b) => (b.sc / Math.max(2, b.paid)) - (a.sc / Math.max(2, a.paid)))[0] || { name: "—", mgr: "", paid: 2, r: 0, w: 0 };
  s.podium = { champName: champ.name, runnerName: runner.name, cCoins, rCoins, N, champSquad: champ.squad, champCap: champ.capId, orange, purple, bestVal };
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  for (const m of s.managers) {
    const rw = m.uid === champ.uid ? cCoins : m.uid === runner.uid ? rCoins : pCoins;
    try { await ensureClubUser(env, m.uid, m.name); await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(rw, m.uid).run(); } catch {}
  }

  const pCap = `👑  <b>PRIME DRAFT CHAMPION:  ${esc(champ.name.toUpperCase())}!</b>\n\n🪙  <b>Rewards:</b>  🥇 +${cCoins} 🪙  ·  🥈 +${rCoins} 🪙${N > 2 ? `  ·  Others +${pCoins} 🪙` : ""}\n\n🧡  <b>Orange Cap:</b> ${esc(orange.name)} (${orange.r}r)\n💜  <b>Purple Cap:</b> ${esc(purple.name)} (${purple.w}w)\n💎  <b>Steal of Auction:</b> ${esc(bestVal.name)} (${bestVal.paid} Cr)`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=podium&id=${s.id}&t=${Date.now()}`), pCap, null, pCap);
  await env.DB.prepare("DELETE FROM pdraft_cups WHERE id = ?").bind(s.id).run();
}

export async function handlePrimeDraftCallback(env, origin, cb) {
  await ensurePdSchema(env);
  const parts = (cb.data || "").split(":"), act = parts[1], cupId = parts[2];
  const uid = String(cb.from.id), name = cb.from.first_name || "Manager";
  const toast = (t, a = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: a });

  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE id = ?").bind(cupId).first();
  if (!row) return toast("This auction has ended!", true);
  const s = JSON.parse(row.state_json);

  if (act === "cancel") {
    if (uid !== s.hostId) return toast("Only the host can cancel!", true);
    await env.DB.prepare("DELETE FROM pdraft_cups WHERE id = ?").bind(cupId).run();
    await toast("Cancelled");
    if (s.gcMsgId) try { await tg(env, "deleteMessage", { chat_id: s.chatId, message_id: s.gcMsgId }); } catch {}
    return;
  }

  if (act === "fmt") {
    if (s.phase !== "lobby" || uid !== s.hostId) return toast("Only the host toggles format!", true);
    s.squadSize = s.squadSize === 5 ? 7 : 5;
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
    await toast(`${s.squadSize}-Player Auction selected!`);
    return refreshGcCard(env, origin, s, `/img/pdraft?v=lobby&id=${s.id}&t=${Date.now()}`, lobbyCaption(s), await lobbyKb(env, s));
  }

  if (act === "join") {
    if (s.phase !== "lobby") return toast("Auction already live!", true);
    if (s.managers.some((m) => m.uid === uid)) return toast("Already joined!", true);
    if (s.managers.length >= 10) return toast("Table full (10/10)!", true);
    if (!(await canDmUser(env, uid))) return toast("⚠️ Start the bot in DM first! Tap 'Activate DM & Auto-Join' below.", true);
    s.managers.push({ uid, name, purse: PURSE_START, squad: [], prices: {}, capId: null, dmMsgId: null });
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
    await toast("✅ Seated at Auction Table!");
    await tg(env, "sendMessage", { chat_id: uid, parse_mode: "HTML", text: `✅ You're in the <b>Prime Draft Auction</b> (100 Cr Purse)! Wait for <b>${esc(s.hostName)}</b> to hammer Lot #1.` }).catch(() => {});
    await refreshGcCard(env, origin, s, `/img/pdraft?v=lobby&id=${s.id}&t=${Date.now()}`, lobbyCaption(s), await lobbyKb(env, s));
    return env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
  }

  if (act === "start") {
    if (s.phase !== "lobby" || uid !== s.hostId) return toast("Only the host starts the auction!", true);
    if (s.managers.length < 2) return toast("Need at least 2 managers!", true);
    s.phase = "auction";
    s.queue = generateAuctionQueue(s.managers.length * s.squadSize);
    s.lotIdx = 0;
    await toast("🔨 Auction Live! Check Bot DM!");
    return broadcastCurrentLot(env, origin, s);
  }

  if (act === "bid") {
    if (s.phase !== "auction") return toast("Bidding closed!");
    const lIdx = parseInt(parts[3], 10), amt = parseInt(parts[4], 10);
    if (lIdx !== s.lotIdx) return toast("That lot already closed!");
    const mgr = s.managers.find((m) => m.uid === uid);
    if (!mgr || mgr.squad.length >= s.squadSize) return toast("Your squad is already full!");
    if (s.bids[uid] !== undefined) return toast("Bid already sealed!");
    if (amt > maxBidFor(s, mgr)) return toast(`Max allowed bid is ${maxBidFor(s, mgr)} Cr!`, true);

    s.bids[uid] = amt;
        const lock = await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ? AND updated_at = ?")
      .bind(JSON.stringify(s), Date.now(), cupId, row.updated_at).run();
    if (!lock.meta?.changes) return toast("Syncing bids — tap again!");

    await toast(amt > 0 ? `🔒 Sealed ${amt} Cr bid!` : "⏭️ Passed this lot!");
    await tg(env, "editMessageCaption", { chat_id: uid, message_id: mgr.dmMsgId, parse_mode: "HTML", caption: dmPaddleCaption(s, mgr), reply_markup: { inline_keyboard: [] } }).catch(() => {});

    const elig = activeBidders(s);
    if (elig.every((m) => s.bids[m.uid] !== undefined)) return resolveCurrentLot(env, origin, s);
    return tg(env, "editMessageCaption", { chat_id: s.chatId, message_id: s.gcMsgId, parse_mode: "HTML", caption: gcLotCaption(s), reply_markup: await gcLotKb(env, s) }).catch(() => {});
  }

  if (act === "afk") {
    if (s.phase !== "auction" || parseInt(parts[3], 10) !== s.lotIdx) return toast("Lot already moved!");
    const wait = (s.lotTs + LOT_AFK_MS) - Date.now();
    if (wait > 0) return toast(`⏳ Gavel unlocks in ${Math.ceil(wait / 1000)}s`, true);
    const lock = await env.DB.prepare("UPDATE pdraft_cups SET updated_at = ? WHERE id = ? AND updated_at = ?").bind(Date.now(), cupId, row.updated_at).run();
    if (!lock.meta?.changes) return toast("Resolving...");
    await toast("🔨 Hammering gavel!");
    return resolveCurrentLot(env, origin, s);
  }

  if (act === "cap") {
    if (s.phase !== "captain") return toast("Matches already running!");
    const pid = parts[3], mgr = s.managers.find((m) => m.uid === uid);
    if (!mgr || !mgr.squad.includes(pid)) return toast("Invalid captain!", true);
    mgr.capId = pid;
    const lock = await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ? AND updated_at = ?")
      .bind(JSON.stringify(s), Date.now(), cupId, row.updated_at).run();
    if (!lock.meta?.changes) return toast("Syncing — tap again!");
    await toast(`👑 ${getDraftPlayer(pid)?.name} named Captain!`);
    await tg(env, "editMessageCaption", { chat_id: uid, message_id: mgr.dmMsgId, parse_mode: "HTML", caption: `✅  <b>CAPTAIN LOCKED: ${esc(getDraftPlayer(pid)?.name)}</b>\n\n<i>Head to the GC — match scorecards will arrive here!</i>`, reply_markup: { inline_keyboard: [] } }).catch(() => {});
    if (s.managers.every((m) => m.capId)) return runTournament(env, origin, s);
    return refreshGcCard(env, origin, s, `/img/pdraft?v=captrk&id=${s.id}&t=${Date.now()}`, capTrackerCaption(s), await capTrackerKb(env, s));
  }

  if (act === "capafk") {
    if (s.phase !== "captain") return toast("Already running!");
    const wait = (s.lotTs + CAP_AFK_MS) - Date.now();
    if (wait > 0) return toast(`⏳ Unlocks in ${Math.ceil(wait / 1000)}s`, true);
    const lock = await env.DB.prepare("UPDATE pdraft_cups SET updated_at = ? WHERE id = ? AND updated_at = ?").bind(Date.now(), cupId, row.updated_at).run();
    if (!lock.meta?.changes) return toast("Starting...");
    await toast("🚀 Starting tournament!");
    return runTournament(env, origin, s);
  }
        }
                   function avatarBox(img, name, x, y, size, borderCol, clipId) {
  const init = String(name || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  if (img) {
    return `<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="14"/></clipPath>` +
           `<image href="${img}" x="${x}" y="${y}" width="${size}" height="${size}" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMin slice"/>` +
           `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="14" fill="none" stroke="${borderCol}" stroke-opacity="0.8" stroke-width="2"/>`;
  }
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="14" fill="#131724" stroke="${borderCol}" stroke-opacity="0.7" stroke-width="2"/>` +
         `<text x="${x + size / 2}" y="${y + size / 2 + 14}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="${Math.round(size * 0.34)}" font-weight="900" text-anchor="middle">${esc(init)}</text>`;
}

export async function renderPrimeDraftSvg(env, params) {
  await ensurePdSchema(env);
  const v = params.get("v") || "lobby", id = params.get("id") || "";
  const row = await env.DB.prepare("SELECT state_json FROM pdraft_cups WHERE id = ?").bind(id).first();
  if (!row) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440"><rect width="800" height="440" fill="#07080C"/></svg>`;
  const s = JSON.parse(row.state_json), pitch = PITCHES[s.pitch] || PITCHES.sporting;

  if (v === "lobby") {
    let slots = "";
    for (let i = 0; i < 10; i++) {
      const col = i % 2, r = Math.floor(i / 2), bx = 42 + col * 366, by = 136 + r * 58, m = s.managers[i];
      slots += m
        ? `<rect x="${bx}" y="${by}" width="350" height="46" rx="10" fill="#111522" stroke="#D4AF37" stroke-opacity="0.65" stroke-width="1.4"/><text x="${bx + 18}" y="${by + 29}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">#${i + 1}</text><text x="${bx + 54}" y="${by + 29}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900">${esc(m.name.slice(0, 17).toUpperCase())}</text><text x="${bx + 332}" y="${by + 28}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">100 CR</text>`
        : `<rect x="${bx}" y="${by}" width="350" height="46" rx="10" fill="#0C0F18" stroke="#334155" stroke-opacity="0.45" stroke-dasharray="5,5"/><text x="${bx + 175}" y="${by + 28}" fill="#475569" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="middle">OPEN SEAT #${i + 1}</text>`;
    }
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#151926"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="460" fill="url(#bg)"/><rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.6" stroke-width="1.8"/><text x="42" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="4">PRIME DRAFT  ·  BLIND-BID AUCTION</text><text x="42" y="96" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900">${s.squadSize}-PLAYER CUP  (${s.managers.length}/10)</text><rect x="524" y="38" width="234" height="60" rx="12" fill="#111522" stroke="#38BDF8" stroke-opacity="0.55"/><text x="641" y="62" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2" text-anchor="middle">PITCH  ·  100 CR PURSE</text><text x="641" y="86" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(pitch.name.toUpperCase())}</text><line x1="42" y1="116" x2="758" y2="116" stroke="#D4AF37" stroke-opacity="0.25"/>${slots}</svg>`;
  }

  if (v === "lot" && s.queue[s.lotIdx]) {
    const lot = s.queue[s.lotIdx], p = getDraftPlayer(lot.id);
    const img = await fetchPlayerPhoto(p.name);
    const acc = p.isLegend ? "#D4AF37" : "#38BDF8";
    const s1L = p.role === "BWL" ? "ECONOMY" : "BATTING AVG", s1V = p.role === "BWL" ? String(p.econ) : String(p.avg);
    const s2L = p.role === "BWL" ? "STRIKE RATE" : "STRIKE RATE", s2V = p.role === "BWL" ? `${p.bsr} B/W` : String(p.sr);
    const s3L = p.role === "AR" ? "BOWL ECON" : "SPECIALTY", s3V = p.role === "AR" ? String(p.econ) : p.tag.toUpperCase();
    const strip = s.managers.slice(0, 5).map((m, i) => {
      const w = Math.floor(716 / Math.min(5, s.managers.length)) - 8, x = 42 + i * (w + 8), full = m.squad.length >= s.squadSize;
      return `<rect x="${x}" y="410" width="${w}" height="56" rx="10" fill="#10131E" stroke="${full ? "#34D399" : "#D4AF37"}" stroke-opacity="0.45"/><text x="${x + w / 2}" y="432" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="middle">${esc(m.name.slice(0, 10).toUpperCase())}</text><text x="${x + w / 2}" y="454" fill="${full ? "#34D399" : "#D4AF37"}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="middle">${m.purse} CR · ${m.squad.length}/${s.squadSize}</text>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#171C2B"/><stop offset="100%" stop-color="#07080C"/></linearGradient><radialGradient id="gl" cx="22%" cy="44%" r="55%"><stop offset="0%" stop-color="${acc}" stop-opacity="0.28"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient></defs><rect width="800" height="500" fill="url(#bg)"/><rect width="800" height="500" fill="url(#gl)"/><rect x="16" y="16" width="768" height="468" rx="18" fill="none" stroke="${acc}" stroke-opacity="0.65" stroke-width="2"/><text x="42" y="56" fill="${acc}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">LOT #${s.lotIdx + 1}  ·  ${esc(lot.set)}</text><text x="758" y="56" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="end">${esc(pitch.name.toUpperCase())}</text><line x1="42" y1="74" x2="758" y2="74" stroke="${acc}" stroke-opacity="0.28"/>${avatarBox(img, p.name, 46, 108, 224, acc, "lotp")}<rect x="296" y="108" width="210" height="30" rx="15" fill="${acc}" fill-opacity="0.18" stroke="${acc}" stroke-opacity="0.7"/><text x="401" y="128" fill="${acc}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="middle">${p.isLegend ? "★ RETIRED LEGEND" : `IPL 2026  ·  ${esc(p.nat)}`}</text><text x="296" y="188" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900">${esc(p.name.slice(0, 20).toUpperCase())}</text><text x="296" y="218" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="2">${p.role}${p.style ? `  ·  ${p.style}` : ""}  ·  ${esc(p.tag.toUpperCase())}</text><rect x="296" y="246" width="144" height="86" rx="12" fill="#10131E" stroke="${acc}" stroke-opacity="0.4"/><text x="368" y="274" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" text-anchor="middle">${s1L}</text><text x="368" y="314" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="28" font-weight="900" text-anchor="middle">${s1V}</text><rect x="454" y="246" width="144" height="86" rx="12" fill="#10131E" stroke="${acc}" stroke-opacity="0.4"/><text x="526" y="274" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" text-anchor="middle">${s2L}</text><text x="526" y="314" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900" text-anchor="middle">${s2V}</text><rect x="612" y="246" width="146" height="86" rx="12" fill="#10131E" stroke="${acc}" stroke-opacity="0.4"/><text x="685" y="274" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" text-anchor="middle">${s3L}</text><text x="685" y="312" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(s3V)}</text><text x="42" y="394" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="3">LIVE MANAGER PURSES</text>${strip}</svg>`;
  }

  if (v === "sold" && s.lastSold) {
    const ls = s.lastSold, p = getDraftPlayer(ls.id), img = await fetchPlayerPhoto(p.name), col = ls.sold ? "#34D399" : "#F43F5E";
    const rows = (ls.entries || []).slice(0, 4).map((e, i) => `<text x="296" y="${300 + i * 26}" fill="${ls.sold && e.name === ls.winnerName ? "#D4AF37" : "#CBD5E1"}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800">${esc(e.name.slice(0, 18).toUpperCase())}</text><text x="748" y="${300 + i * 26}" fill="${e.amt > 0 ? "#FFFFFF" : "#64748B"}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" text-anchor="end">${e.amt > 0 ? `${e.amt} CR` : "PASSED"}</text>`).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#151926"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="440" fill="url(#bg)"/><rect x="16" y="16" width="768" height="408" rx="18" fill="none" stroke="${col}" stroke-opacity="0.7" stroke-width="2"/>${avatarBox(img, p.name, 48, 86, 210, col, "sldp")}<rect x="296" y="64" width="160" height="36" rx="10" fill="${col}"/><text x="376" y="88" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" letter-spacing="3" text-anchor="middle">${ls.sold ? "SOLD!" : "UNSOLD"}</text><text x="296" y="152" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="36" font-weight="900">${esc(p.name.slice(0, 19).toUpperCase())}</text><text x="296" y="196" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900">${ls.sold ? `TO ${esc(ls.winnerName.toUpperCase())}  ·${ls.price} CR` : "NO BIDS RECEIVED"}</text><line x1="296" y1="230" x2="752" y2="230" stroke="#FFFFFF" stroke-opacity="0.14"/><text x="296" y="264" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="3">SECRET BIDS REVEALED</text>${rows}</svg>`;
  }

  if (v === "mysq" || v === "captrk") {
    if (v === "mysq") {
      const mgr = s.managers.find((m) => m.uid === params.get("u")) || s.managers[0];
      const rows = mgr.squad.map(getDraftPlayer).filter(Boolean).map((p, i) => {
        const y = 114 + i * 48;
        const st = p.role === "BWL" ? `ECON ${p.econ} · BSR ${p.bsr}` : p.role === "AR" ? `SR ${p.sr} · ECON ${p.econ}` : `AVG ${p.avg} · SR ${p.sr}`;
        return `<rect x="42" y="${y}" width="716" height="40" rx="10" fill="#10131E" stroke="${p.isLegend ? "#D4AF37" : "#38BDF8"}" stroke-opacity="0.55"/><text x="60" y="${y + 26}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900">${p.role}</text><text x="116" y="${y + 26}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900">${esc(p.name.toUpperCase())}</text><text x="646" y="${y + 25}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="end">${esc(st)}</text><text x="742" y="${y + 26}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" text-anchor="end">${mgr.prices[p.id] || 2} CR</text>`;
      }).join("");
      return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="480" fill="url(#bg)"/><rect x="16" y="16" width="768" height="448" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.6" stroke-width="1.8"/><text x="42" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">AUCTION COMPLETE  ·  YOUR SQUAD</text><text x="42" y="90" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900">SELECT YOUR CAPTAIN</text><text x="758" y="86" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${mgr.purse} CR REMAINING</text>${rows}</svg>`;
    }
    const bars = s.managers.map((m, i) => {
      const col = i % 2, r = Math.floor(i / 2), bx = 42 + col * 366, by = 114 + r * 60, ok = Boolean(m.capId);
      return `<rect x="${bx}" y="${by}" width="350" height="48" rx="10" fill="#10131E" stroke="${ok ? "#34D399" : "#F5B841"}" stroke-opacity="0.6"/><text x="${bx + 18}" y="${by + 30}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900">${esc(m.name.slice(0, 15).toUpperCase())}</text><text x="${bx + 334}" y="${by + 30}" fill="${ok ? "#34D399" : "#F5B841"}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">${ok ? "CAPTAIN LOCKED" : "PICKING..."}</text>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="440" fill="url(#bg)"/><rect x="16" y="16" width="768" height="408" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/><text x="42" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">AUCTION COMPLETE  ·  MATCHES LOADING</text><text x="42" y="88" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900">${s.managers.filter((m) => m.capId).length} / ${s.managers.length} CAPTAINS READY</text>${bars}</svg>`;
}
          if (v === "table") {
    let y = 96, svgRows = "";
    for (const g of (s.groups || [])) {
      svgRows += `<rect x="40" y="${y}" width="720" height="28" rx="6" fill="#D4AF37"/><text x="56" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2">${esc(g.name)}</text><text x="440" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">P</text><text x="500" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">W</text><text x="560" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">L</text><text x="655" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">NRR</text><text x="744" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">PTS</text>`;
      y += 32;
      g.rows.forEach((r, idx) => {
        const qual = idx < 2, nrrS = (r.nrr >= 0 ? "+" : "") + r.nrr.toFixed(2);
        svgRows += `<rect x="40" y="${y}" width="720" height="30" rx="5" fill="${idx % 2 === 0 ? "#10131E" : "#151928"}" stroke="${qual ? "#34D399" : "none"}" stroke-opacity="0.35"/><text x="56" y="${y + 20}" fill="${qual ? "#34D399" : "#94A3B8"}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900">${idx + 1}</text><text x="90" y="${y + 20}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">${esc(r.name.slice(0, 20).toUpperCase())}</text><text x="440" y="${y + 20}" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${r.p}</text><text x="500" y="${y + 20}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${r.w}</text><text x="560" y="${y + 20}" fill="#F43F5E" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${r.l}</text><text x="655" y="${y + 20}" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${nrrS}</text><text x="744" y="${y + 20}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${r.pts}</text>`;
        y += 32;
      });
      y += 14;
    }
    const h = Math.max(460, y + 32);
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="${h}" viewBox="0 0 800 ${h}"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="${h}" fill="url(#bg)"/><rect x="16" y="16" width="768" height="${h - 32}" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/><text x="40" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="3">PRIME DRAFT  ·  POINTS TABLE</text><text x="760" y="56" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">TOP 2 QUALIFY  ·  ${esc(pitch.name.toUpperCase())}</text>${svgRows}</svg>`;
  }

  if (v === "vs" && s.finalPair) {
    const { a, b } = s.finalPair, cA = getDraftPlayer(a.capId) || getDraftPlayer(a.squad[0]), cB = getDraftPlayer(b.capId) || getDraftPlayer(b.squad[0]);
    const [imgA, imgB] = await Promise.all([fetchPlayerPhoto(cA.name), fetchPlayerPhoto(cB.name)]);
    const listXml = (mgr, x, col) => mgr.squad.map(getDraftPlayer).map((p, i) => `<text x="${x}" y="${262 + i * 26}" fill="${p.id === mgr.capId ? "#D4AF37" : "#E2E8F0"}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">${p.role}  ${esc(shortName(p.name, 16))}${p.id === mgr.capId ? " (C)" : ""}</text><text x="${x + 282}" y="${262 + i * 26}" fill="${col}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">${mgr.prices[p.id] || 2}Cr</text>`).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="480" fill="url(#bg)"/><rect x="16" y="16" width="768" height="448" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.65" stroke-width="2"/><text x="400" y="54" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" letter-spacing="5" text-anchor="middle">THE GRAND FINAL  ·  TALE OF THE TAPE</text><rect x="42" y="74" width="318" height="370" rx="14" fill="#10131E" stroke="#38BDF8" stroke-opacity="0.5"/>${avatarBox(imgA, cA.name, 146, 90, 110, "#38BDF8", "fa")}<text x="201" y="228" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">${esc(a.name.slice(0, 16).toUpperCase())}</text>${listXml(a, 60, "#38BDF8")}<circle cx="400" cy="250" r="28" fill="#D4AF37"/><text x="400" y="258" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">VS</text><rect x="440" y="74" width="318" height="370" rx="14" fill="#10131E" stroke="#34D399" stroke-opacity="0.5"/>${avatarBox(imgB, cB.name, 544, 90, 110, "#34D399", "fb")}<text x="599" y="228" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">${esc(b.name.slice(0, 16).toUpperCase())}</text>${listXml(b, 458, "#34D399")}</svg>`;
  }

  if (v === "final" && s.finalMatch) {
    const m = s.finalMatch;
    const panel = (team, opp, bx, acc) => {
      const bSvg = [...team.bats].filter((p) => p.b > 0).sort((a, b) => b.r - a.r).slice(0, 3).map((p, i) => `<text x="${bx + 16}" y="${214 + i * 28}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">${esc(shortName(p.name, 14))}</text><text x="${bx + 324}" y="${214 + i * 28}" fill="${acc}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${p.r}${p.out ? "" : "*"}(${p.b})  ${p.f4}x4/${p.f6}x6</text>`).join("");
      const wSvg = [...opp.bwls].filter((p) => p.bB > 0).sort((a, b) => b.bW - a.bW || a.bR - b.bR).slice(0, 3).map((p, i) => `<text x="${bx + 16}" y="${336 + i * 28}" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">${esc(shortName(p.name, 14))}</text><text x="${bx + 324}" y="${336 + i * 28}" fill="#F5B841" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${p.bW}/${p.bR} (${fmtOv(p.bB)})</text>`).join("");
      return `<rect x="${bx}" y="114" width="340" height="312" rx="14" fill="#10131E" stroke="${acc}" stroke-opacity="0.45"/><text x="${bx + 16}" y="144" fill="${acc}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">${esc(team.name.slice(0, 14).toUpperCase())}</text><text x="${bx + 324}" y="148" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900" text-anchor="end">${team.runs}/${team.wkts} (${fmtOv(team.balls)})</text><line x1="${bx + 16}" y1="162" x2="${bx + 324}" y2="162" stroke="#FFFFFF" stroke-opacity="0.1"/><text x="${bx + 16}" y="186" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2">TOP BATTERS</text>${bSvg}<text x="${bx + 16}" y="308" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2">${esc(opp.name.slice(0, 12).toUpperCase())} BOWLING</text>${wSvg}`;
    };
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="520" fill="url(#bg)"/><rect x="16" y="16" width="768" height="488" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.65" stroke-width="2"/><text x="400" y="54" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="4" text-anchor="middle">PRIME DRAFT  ·  GRAND FINAL RESULT</text><text x="400" y="92" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900" text-anchor="middle">${esc(m.margin.toUpperCase())}</text>${panel(m.t1, m.t2, 42, "#38BDF8")}${panel(m.t2, m.t1, 418, "#34D399")}<rect x="42" y="442" width="716" height="44" rx="10" fill="#131724" stroke="#D4AF37" stroke-opacity="0.5"/><text x="400" y="470" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">FINAL POTM:  ${esc(m.potm.name.toUpperCase())}  (${m.potm.r}R · ${m.potm.w}/${m.potm.bR})</text></svg>`;
  }

  if (v === "podium" && s.podium) {
    const p = s.podium, sqStr = p.champSquad.map(getDraftPlayer).map((x) => `${shortName(x.name, 11)}${x.id === p.champCap ? "(C)" : ""}`).join("  ·  ");
    const box = (x, lbl, nm, sub, col) => `<rect x="${x}" y="294" width="228" height="128" rx="14" fill="#10131E" stroke="${col}" stroke-opacity="0.6" stroke-width="1.5"/><text x="${x + 114}" y="324" fill="${col}" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">${lbl}</text><text x="${x + 114}" y="362" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${esc(shortName(nm, 15).toUpperCase())}</text><text x="${x + 114}" y="394" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="middle">${esc(sub)}</text>`;
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#161926"/><stop offset="100%" stop-color="#07080C"/></linearGradient><radialGradient id="gl" cx="50%" cy="22%" r="65%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.32"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient></defs><rect width="800" height="480" fill="url(#bg)"/><rect width="800" height="480" fill="url(#gl)"/><rect x="16" y="16" width="768" height="448" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.7" stroke-width="2"/><text x="400" y="64" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" letter-spacing="5" text-anchor="middle">PRIME DRAFT CHAMPION  ·  ${p.N}-MANAGER AUCTION</text><text x="400" y="130" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${esc(p.champName.toUpperCase())}</text><rect x="230" y="152" width="340" height="44" rx="12" fill="#D4AF37"/><text x="400" y="181" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">WON +${p.cCoins} PITCH COINS</text><text x="400" y="232" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="middle">RUNNER-UP: ${esc(p.runnerName.toUpperCase())} (+${p.rCoins} COINS)</text><text x="400" y="264" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="700" text-anchor="middle">${esc(sqStr.slice(0, 96))}</text>${box(40, "ORANGE CAP", p.orange.name, `${p.orange.r} RUNS (${p.orange.mgr.slice(0, 10)})`, "#FB923C")}${box(286, "PURPLE CAP", p.purple.name, `${p.purple.w} WKTS (${p.purple.mgr.slice(0, 10)})`, "#C084FC")}${box(532, "STEAL OF AUCTION", p.bestVal.name, `${p.bestVal.paid} CR · ${p.bestVal.r}R / ${p.bestVal.w}W`, "#34D399")}</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440"><rect width="800" height="440" fill="#07080C"/></svg>`;
      }
                                                                                                   
