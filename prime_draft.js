import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { getDraftPlayer, generateDraftMarket } from "./pdraft_pool.js";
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

const BUDGET_CAP = 100;
const SQUAD_SIZE = 7;
const REQ_ROLES = { WK: 1, BAT: 2, AR: 1, BWL: 2 };
const MAX_LEGENDS = 1;
const DRAFT_TIMEOUT_MS = 120000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const shortName = (n, max = 14) => {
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

function squadStats(ids) {
  const players = ids.map(getDraftPlayer).filter(Boolean);
  const roles = { WK: 0, BAT: 0, AR: 0, BWL: 0 };
  let spent = 0, legends = 0;
  for (const p of players) {
    roles[p.role] = (roles[p.role] || 0) + 1;
    spent += p.price;
    if (p.isLegend) legends++;
  }
  const missing = [];
  for (const [r, min] of Object.entries(REQ_ROLES)) {
    if ((roles[r] || 0) < min) missing.push(`${min - (roles[r] || 0)} ${r}`);
  }
  const valid = players.length === SQUAD_SIZE && spent <= BUDGET_CAP && legends <= MAX_LEGENDS && missing.length === 0;
  return { players, roles, spent, left: BUDGET_CAP - spent, legends, missing, valid };
}

function canAddPlayer(currentIds, candId) {
  if (currentIds.includes(candId)) return { ok: true, remove: true };
  const p = getDraftPlayer(candId);
  if (!p) return { ok: false, err: "Player not found." };
  const st = squadStats(currentIds);
  if (st.players.length >= SQUAD_SIZE) return { ok: false, err: "Squad full (7/7)! Remove a player first." };
  if (st.spent + p.price > BUDGET_CAP) return { ok: false, err: `Over budget! Need ${p.price} Cr (only ${st.left} Cr left).` };
  if (p.isLegend && st.legends >= MAX_LEGENDS) return { ok: false, err: "Max 1 Retired Legend allowed per squad!" };

  // Check remaining slots can still satisfy mandatory roles
  const slotsLeftAfter = SQUAD_SIZE - (st.players.length + 1);
  const nextRoles = { ...st.roles, [p.role]: (st.roles[p.role] || 0) + 1 };
  let minStillNeeded = 0;
  for (const [r, req] of Object.entries(REQ_ROLES)) {
    minStillNeeded += Math.max(0, req - (nextRoles[r] || 0));
  }
  if (minStillNeeded > slotsLeftAfter) {
    const needTxt = Object.entries(REQ_ROLES).filter(([r, req]) => (nextRoles[r] || 0) < req).map(([r]) => r).join("/");
    return { ok: false, err: `Save slots for mandatory roles (${needTxt})!` };
  }
  return { ok: true, remove: false };
}

function autoFillSquad(marketIds, currentIds) {
  const picks = [...currentIds];
  const market = marketIds.map(getDraftPlayer).filter(Boolean).sort((a, b) => a.price - b.price);

  // 1) Satisfy mandatory roles cheaply first
  for (const [role, req] of Object.entries(REQ_ROLES)) {
    while (squadStats(picks).roles[role] < req && picks.length < SQUAD_SIZE) {
      const cands = market.filter((p) => p.role === role && !picks.includes(p.id) && canAddPlayer(picks, p.id).ok);
      if (!cands.length) break;
      picks.push(cands[0].id);
    }
  }
  // 2) Fill remaining flex slots with highest affordable value
  const byVal = [...market].sort((a, b) => b.price - a.price);
  while (picks.length < SQUAD_SIZE) {
    const c = byVal.find((p) => !picks.includes(p.id) && canAddPlayer(picks, p.id).ok);
    if (!c) break;
    picks.push(c.id);
  }
  return picks;
}

// =========================================================================
// LOBBY & DEEP-LINK AUTO-JOIN
// =========================================================================
async function lobbyKb(env, s) {
  const botU = await getBotUsername(env);
  const rows = [];
  rows.push([{ text: `⚔️ Join Draft (${s.managers.length}/10)`, callback_data: `pd:join:${s.id}` }]);
  if (botU) {
    rows.push([{ text: "📩 Activate DM & Auto-Join", url: `https://t.me/${botU}?start=pjoin_${s.id}` }]);
  }
  rows.push([
    { text: "🚀 Start Draft (Host)", callback_data: `pd:start:${s.id}` },
    { text: "❌ Cancel", callback_data: `pd:cancel:${s.id}` }
  ]);
  return { inline_keyboard: rows };
}

function lobbyCaption(s) {
  const p = PITCHES[s.pitch];
  return (
    `⚡  <b>PRIME DRAFT  ·  100 CR SALARY CAP</b>\n\n` +
    `${p.ico}  <b>Pitch:</b> ${p.name}   ·   🏏 <b>7-Player / 10 Overs</b>\n` +
    `👥  <b>Managers:</b> ${s.managers.length}/10  <i>(Min 2 to start · Max 1 Legend)</i>\n\n` +
    `<i>Drafting happens privately in Bot DM. New players: tap "Activate DM &amp; Auto-Join" once!</i>`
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
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ A Prime Draft cup is already active here! Use /pdraftlive or /endpdraft." });
  }
  if (ex) await env.DB.prepare("DELETE FROM pdraft_cups WHERE chat_id = ?").bind(chatId).run();

  const dmOk = await canDmUser(env, userId);
  const id = randId();
  const pitch = PITCH_KEYS[Math.floor(Math.random() * PITCH_KEYS.length)];
  const state = {
    id, chatId, phase: "lobby", pitch, hostId: userId, hostName: name,
    market: [], managers: [], gcMsgId: null, draftStartedAt: 0,
    groups: [], matches: [], finalMatch: null, podium: null
  };

  if (dmOk) {
    state.managers.push({ uid: userId, name, squad: [], capId: null, locked: false, dmMsgId: null });
  }

  await env.DB.prepare("INSERT OR REPLACE INTO pdraft_cups (id, chat_id, state_json, updated_at) VALUES (?, ?, ?, ?)")
    .bind(id, chatId, JSON.stringify(state), Date.now()).run();

  const cap = lobbyCaption(state) + (dmOk ? "" : `\n\n⚠️ <b>${esc(name)}</b>, tap <b>Activate DM &amp; Auto-Join</b> below to unlock your private Draft Room!`);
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
  if (!row) {
    return tg(env, "sendMessage", { chat_id: userId, parse_mode: "HTML", text: "⚡ <b>Prime Pitch DM Activated!</b>\nThat Prime Draft lobby has already started or ended — you're ready for the next one!" });
  }
  const s = JSON.parse(row.state_json);
  if (s.phase !== "lobby") {
    return tg(env, "sendMessage", { chat_id: userId, text: "⚠️ That Prime Draft has already locked its lobby! You're now DM-verified for the next cup." });
  }
  if (s.managers.some((m) => m.uid === userId)) {
    return tg(env, "sendMessage", { chat_id: userId, parse_mode: "HTML", text: `✅ You're already enrolled in <b>Prime Draft</b>! Wait for <b>${esc(s.hostName)}</b> to start the draft.` });
  }
  if (s.managers.length >= 10) {
    return tg(env, "sendMessage", { chat_id: userId, text: "⚠️ Lobby is full (10/10 managers)!" });
  }

  s.managers.push({ uid: userId, name, squad: [], capId: null, locked: false, dmMsgId: null });
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();

  const kb = await lobbyKb(env, s);
  await refreshGcCard(env, origin, s, `/img/pdraft?v=lobby&id=${s.id}&t=${Date.now()}`, lobbyCaption(s), kb);
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();

  const p = PITCHES[s.pitch];
  return tg(env, "sendMessage", {
    chat_id: userId, parse_mode: "HTML",
    text: `✅  <b>DM ACTIVATED &amp; JOINED PRIME DRAFT!</b>\n\n${p.ico}  <b>Pitch:</b> ${p.name}   ·   👥 <b>Roster:</b> ${s.managers.length}/10\n<i>Stay right here — your private 100 Cr Draft Room will drop here the moment ${esc(s.hostName)} hits Start!</i>`
  });
}

export async function showPrimeDraftStatus(env, origin, chatId) {
  await ensurePdSchema(env);
  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Prime Draft cup here. Type /pdraft to host one!" });
  const s = JSON.parse(row.state_json);
  s.gcMsgId = null; // Force repost at bottom of chat
  if (s.phase === "lobby") {
    const kb = await lobbyKb(env, s);
    await refreshGcCard(env, origin, s, `/img/pdraft?v=lobby&id=${s.id}&t=${Date.now()}`, lobbyCaption(s), kb);
  } else if (s.phase === "drafting") {
    await refreshGcCard(env, origin, s, `/img/pdraft?v=tracker&id=${s.id}&t=${Date.now()}`, trackerCaption(s), await trackerKb(env, s));
  } else {
    return tg(env, "sendMessage", { chat_id: chatId, text: "🏟️ Prime Draft tournament simulation is currently running!" });
  }
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
}

export async function endPrimeDraft(env, chatId, name) {
  await ensurePdSchema(env);
  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Prime Draft cup." });
  await env.DB.prepare("DELETE FROM pdraft_cups WHERE chat_id = ?").bind(chatId).run();
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🏳️ Prime Draft cup closed by <b>${esc(name)}</b>.` });
}

// =========================================================================
// SECRET DM DRAFT ROOM UI
// =========================================================================
function trackerCaption(s) {
  const locked = s.managers.filter((m) => m.locked).length;
  const p = PITCHES[s.pitch];
  const leftSec = Math.max(0, Math.ceil((s.draftStartedAt + DRAFT_TIMEOUT_MS - Date.now()) / 1000));
  return (
    `🛠️  <b>SECRET DRAFT LIVE  ·  ${locked}/${s.managers.length} LOCKED</b>\n\n` +
    `${p.ico}  <b>Pitch:</b> ${p.name}   ·   ⏱️ <b>Clock:</b> ${leftSec}s\n` +
    `<i>Check your Bot DM to build your 7-player squad under 100 Credits!</i>`
  );
}

async function trackerKb(env, s) {
  const botU = await getBotUsername(env);
  const rows = [];
  if (botU) rows.push([{ text: "🛠️ Open Private Draft Room (DM)", url: `https://t.me/${botU}` }]);
  rows.push([
    { text: "🔄 Refresh Tracker", callback_data: `pd:trk:${s.id}` },
    { text: "⏱️ Force Start (2m AFK)", callback_data: `pd:force:${s.id}` }
  ]);
  return { inline_keyboard: rows };
}

function getRolePageItems(s, role, page) {
  const list = s.market.map(getDraftPlayer).filter((p) => p && p.role === role)
    .sort((a, b) => (b.isLegend - a.isLegend) || (b.price - a.price));
  const per = 4;
  const pages = Math.max(1, Math.ceil(list.length / per));
  const p = Math.max(0, Math.min(page, pages - 1));
  return { slice: list.slice(p * per, p * per + per), page: p, pages };
}

function draftDmCaption(s, mgr, tab) {
  const st = squadStats(mgr.squad);
  const p = PITCHES[s.pitch];
  const roleStr = `WK ${st.roles.WK}/1 · BAT ${st.roles.BAT}/2 · AR ${st.roles.AR}/1 · BWL ${st.roles.BWL}/2`;
  const legStr = st.legends ? ` · 👑 Legend 1/1` : ` · 👑 Legend 0/1`;
  if (tab === "SQ") {
    const capName = mgr.capId ? getDraftPlayer(mgr.capId)?.name : "Not picked";
    return (
      `⭐  <b>YOUR 7-PLAYER SQUAD  (${st.players.length}/7)</b>\n\n` +
      `💰 <b>${st.left} Cr Left</b> (${st.spent}/100)  ·  ${p.ico} ${p.name}\n` +
      `📋 ${roleStr}${legStr}\n` +
      `👑 <b>Captain (+Clutch):</b> ${esc(capName)}\n\n` +
      (st.valid ? `<i>Tap a player below to set Captain, then hit Lock Squad!</i>` : `<i>Missing: ${st.missing.join(", ") || `${7 - st.players.length} more player(s)`}</i>`)
    );
  }
  return (
    `🛠️  <b>PRIME DRAFT ROOM  ·  ${tab} MARKET</b>\n\n` +
    `💰 <b>${st.left} Cr Left</b> (${st.spent}/100)  ·  ${p.ico} ${p.name}\n` +
    `📋 ${roleStr}${legStr}\n` +
    `<i>Tap any player below to Pick / Remove (Max 1 Retired Legend).</i>`
  );
}

function draftDmKb(s, mgr, tab, page = 0) {
  const rows = [];
  if (tab === "SQ") {
    const players = mgr.squad.map(getDraftPlayer).filter(Boolean);
    for (let i = 0; i < players.length; i += 2) {
      const a = players[i];
      const r = [{ text: `${mgr.capId === a.id ? "👑 " : ""}${shortName(a.name, 12)} (${a.price}Cr)`, callback_data: `pd:cap:${s.id}:${a.id}` }];
      if (players[i + 1]) {
        const b = players[i + 1];
        r.push({ text: `${mgr.capId === b.id ? "👑 " : ""}${shortName(b.name, 12)} (${b.price}Cr)`, callback_data: `pd:cap:${s.id}:${b.id}` });
      }
      rows.push(r);
    }
    const st = squadStats(mgr.squad);
    if (st.valid) {
      rows.push([{ text: "✅ LOCK FINAL SQUAD", callback_data: `pd:lock:${s.id}` }]);
    }
    rows.push([{ text: "⚡ Auto-Complete Squad", callback_data: `pd:auto:${s.id}` }]);
  } else {
    const { slice, page: p, pages } = getRolePageItems(s, tab, page);
    for (let i = 0; i < slice.length; i += 2) {
      const a = slice[i];
      const hasA = mgr.squad.includes(a.id);
      const r = [{ text: `${hasA ? "✅ " : a.isLegend ? "👑 " : ""}${shortName(a.name, 11)} · ${a.price}Cr`, callback_data: `pd:pk:${s.id}:${a.id}:${tab}:${p}` }];
      if (slice[i + 1]) {
        const b = slice[i + 1];
        const hasB = mgr.squad.includes(b.id);
        r.push({ text: `${hasB ? "✅ " : b.isLegend ? "👑 " : ""}${shortName(b.name, 11)} · ${b.price}Cr`, callback_data: `pd:pk:${s.id}:${b.id}:${tab}:${p}` });
      }
      rows.push(r);
    }
    if (pages > 1) {
      const nav = [];
      if (p > 0) nav.push({ text: "◀️ Prev 4", callback_data: `pd:tab:${s.id}:${tab}:${p - 1}` });
      if (p < pages - 1) nav.push({ text: "Next 4 ▶️", callback_data: `pd:tab:${s.id}:${tab}:${p + 1}` });
      rows.push(nav);
    }
  }

  // Persistent Role Switcher Bar
  rows.push([
    { text: tab === "WK" ? "• WK •" : "WK", callback_data: `pd:tab:${s.id}:WK:0` },
    { text: tab === "BAT" ? "• BAT •" : "BAT", callback_data: `pd:tab:${s.id}:BAT:0` },
    { text: tab === "AR" ? "• AR •" : "AR", callback_data: `pd:tab:${s.id}:AR:0` },
    { text: tab === "BWL" ? "• BWL •" : "BWL", callback_data: `pd:tab:${s.id}:BWL:0` }
  ]);
  const st = squadStats(mgr.squad);
  rows.push([{ text: st.valid ? `✅ Review & Lock Squad (${st.players.length}/7)` : `⭐ My Squad (${st.players.length}/7 · ${st.left} Cr left)`, callback_data: `pd:tab:${s.id}:SQ:0` }]);
  return { inline_keyboard: rows };
}

async function sendOrUpdateDraftDm(env, origin, s, mgr, tab = "BAT", page = 0) {
  const img = `/img/pdraft?v=draft&id=${s.id}&u=${encodeURIComponent(mgr.uid)}&tab=${tab}&p=${page}&t=${Date.now()}`;
  const cap = draftDmCaption(s, mgr, tab);
  const kb = draftDmKb(s, mgr, tab, page);
  if (mgr.dmMsgId) {
    const r = await tg(env, "editMessageMedia", {
      chat_id: mgr.uid, message_id: mgr.dmMsgId,
      media: { type: "photo", media: cardPngUrl(origin, img), caption: cap, parse_mode: "HTML" },
      reply_markup: kb
    });
    if (r?.ok) return;
  }
  const sent = await sendCardPhoto(env, mgr.uid, cardPngUrl(origin, img), cap, kb, cap);
  if (sent?.result?.message_id) mgr.dmMsgId = sent.result.message_id;
}

// =========================================================================
// REALISTIC, UNBIASED 10-OVER (60-BALL, 6-WKT) CRICKET SIMULATOR (ZERO OVR)
// =========================================================================
function buildBattingOrder(squadIds, capId) {
  const list = squadIds.map(getDraftPlayer).filter(Boolean).map((p) => ({
    ...p, isCap: p.id === capId,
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

function chooseBowler(lineup, overNum, lastIdx, pitch) {
  const bowlers = lineup.map((p, i) => ({ p, i })).filter((x) => x.p.role === "BWL" || x.p.role === "AR");
  const pool = bowlers.length >= 2 ? bowlers : lineup.map((p, i) => ({ p, i }));
  const maxB = pool.length >= 4 ? 18 : 24; // 3 ov max if 4+ bowlers, 4 ov max if exactly 3 bowlers
  const avail = pool.filter((x) => x.p.bB < maxB && x.i !== lastIdx);
  const cands = avail.length ? avail : pool.filter((x) => x.i !== lastIdx);

  const score = (p) => {
    const base = (10 - (p.econ || 8.8)) * 12 + (24 - (p.bsr || 24)) * 2.2 + (p.isCap ? 5 : 0);
    let phase = 0;
    if (overNum <= 2) {
      if (p.style === "PACE") phase += 6;
      if (p.tag === "Swing Ace" || p.tag === "Express Pace") phase += 7;
    } else if (overNum <= 6) {
      if (p.style === "SPIN") phase += 7;
      if (p.tag === "Mystery Spin" || p.tag === "Middle Squeeze") phase += 7;
    } else {
      if (p.tag === "Yorker King" || p.tag === "Death Ace") phase += 11;
      if (p.style === "PACE") phase += 4;
    }
    if (pitch.key === "dusty" && p.style === "SPIN") phase += 8;
    if (pitch.key === "green" && p.style === "PACE") phase += 8;
    return base + phase - (p.bB / 6) * 2.5 + Math.random() * 2;
  };
  cands.sort((a, b) => score(b.p) - score(a.p));
  return cands[0].i;
}

function simInnings(batOrder, bwlOrder, pitch, oversLimit, maxWkts, target = null) {
  let runs = 0, wkts = 0, balls = 0;
  let sIdx = 0, nsIdx = 1, nextIdx = 2, lastBwl = -1;

  for (let ov = 0; ov < oversLimit; ov++) {
    if (wkts >= maxWkts || (target && runs >= target)) break;
    const bIdx = chooseBowler(bwlOrder, ov, lastBwl, pitch);
    lastBwl = bIdx;
    const bwl = bwlOrder[bIdx];

    for (let ball = 0; ball < 6; ball++) {
      if (wkts >= maxWkts || (target && runs >= target)) break;
      const bat = batOrder[sIdx];
      bat.b++; bwl.bB++; balls++;

      // Base expected runs/ball from batter SR & bowler Econ
      const bwlEcon = (bwl.econ || 9.0) + (bwl.style === "SPIN" ? pitch.spinE : pitch.paceE) + (bwl.isCap ? -0.35 : 0);
      const bwlBsr = (bwl.bsr || 24.0) / (bwl.style === "SPIN" ? pitch.spinW : pitch.paceW) / (bwl.isCap ? 1.07 : 1);

      let effSr = (bat.sr || 115) * pitch.batSr * (bat.isCap ? 1.06 : 1);
      let effAvg = (bat.avg || 18) * (bat.isCap ? 1.12 : 1);

      // Situation & Specialty Tag Modifiers
      if (ov <= 2 && bat.tag === "PP Blitz") effSr *= 1.12;
      if (ov >= oversLimit - 3 && bat.tag === "Finisher") { effSr *= 1.15; effAvg *= 1.12; }
      if (target && bat.tag === "Chase Master") { effSr *= 1.06; effAvg *= 1.18; }
      if (bwl.style === "SPIN" && bat.tag === "Spin Crusher") effSr *= 1.14;
      if (bat.tag === "360 Striker") effSr *= 1.05;
      if (bat.tag === "Anchor" && bat.b <= 6) effAvg *= 1.20;

      let bwlEdge = 1.0;
      if (ov <= 2 && bwl.tag === "Swing Ace") bwlEdge *= 1.14;
      if (ov >= oversLimit - 3 && (bwl.tag === "Yorker King" || bwl.tag === "Death Ace")) bwlEdge *= 1.18;
      if (ov >= 3 && ov <= 6 && (bwl.tag === "Mystery Spin" || bwl.tag === "Middle Squeeze")) bwlEdge *= 1.14;

      // Settle-in curve & Chase Pressure
      const settleMod = bat.b <= 3 ? 0.90 : bat.r >= 15 ? 1.07 : 1.0;
      let aggr = 1.0;
      if (target) {
        const bLeft = Math.max(1, oversLimit * 6 - balls + 1);
        const rrr = ((target - runs) / bLeft) * 6;
        if (rrr > 12.5) aggr = 1.18;
        else if (rrr > 10) aggr = 1.08;
        else if (rrr < 7) aggr = 0.88;
      } else if (ov >= oversLimit - 2) {
        aggr = 1.15;
      }

      // Wicket Probability (blends batter dismissal rate & bowler strike rate)
      const batDisRate = (effSr / 100) / Math.max(8, effAvg);
      const bwlWktRate = (1 / Math.max(10, bwlBsr)) * bwlEdge;
      let wProb = (batDisRate * 0.52 + bwlWktRate * 0.48) * (aggr > 1 ? 1 + (aggr - 1) * 1.45 : 0.92);
      if (bat.b <= 3) wProb *= 1.12;
      wProb = Math.max(0.025, Math.min(0.24, wProb));

      if (Math.random() < wProb) {
        wkts++; bat.out = true; bwl.bW++; bwl.dots++;
        const modes = bwl.style === "SPIN"
          ? [`b ${shortName(bwl.name, 11)}`, `st WK b ${shortName(bwl.name, 10)}`, `c & b ${shortName(bwl.name, 10)}`, `lbw b ${shortName(bwl.name, 10)}`]
          : [`b ${shortName(bwl.name, 11)}`, `c deep b ${shortName(bwl.name, 10)}`, `c WK b ${shortName(bwl.name, 10)}`, `lbw b ${shortName(bwl.name, 10)}`];
        bat.how = modes[Math.floor(Math.random() * modes.length)];
        if (wkts < maxWkts) sIdx = nextIdx++;
      } else {
        const rpb = ((effSr / 100) * 0.56 + (bwlEcon / 6) * 0.44) * settleMod * aggr / (bwlEdge > 1 ? 1.06 : 1);
        const p6 = Math.min(0.22, Math.max(0.02, (rpb - 0.85) * 0.145));
        const p4 = Math.min(0.26, Math.max(0.06, (rpb - 0.55) * 0.19));
        const p2 = 0.11;
        const p1 = Math.max(0.26, Math.min(0.46, 0.36 + (rpb - 1.3) * 0.06));
        const roll = Math.random();
        let r = 0;
        if (roll < p6) r = 6;
        else if (roll < p6 + p4) r = 4;
        else if (roll < p6 + p4 + p2) r = 2;
        else if (roll < p6 + p4 + p2 + p1) r = 1;

        runs += r; bat.r += r; bwl.bR += r;
        if (r === 0) bwl.dots++;
        if (r === 4) bat.f4++;
        if (r === 6) bat.f6++;
        if (r % 2 === 1) [sIdx, nsIdx] = [nsIdx, sIdx];
      }
    }
    [sIdx, nsIdx] = [nsIdx, sIdx];
  }
  return { runs, wkts, balls, bats: batOrder, bwls: bwlOrder };
}

function simulateMatch(mA, mB, pitch, isKnockout = false) {
  // Fair 50/50 toss
  const [first, second] = Math.random() < 0.5 ? [mA, mB] : [mB, mA];
  const ord1Bat = buildBattingOrder(first.squad, first.capId);
  const ord2Bwl = buildBattingOrder(second.squad, second.capId);
  const inn1 = simInnings(ord1Bat, ord2Bwl, pitch, 10, 6, null);

  const ord2Bat = buildBattingOrder(second.squad, second.capId);
  const ord1Bwl = buildBattingOrder(first.squad, first.capId);
  const inn2 = simInnings(ord2Bat, ord1Bwl, pitch, 10, 6, inn1.runs + 1);

  let winner = null, loser = null, margin = "", superOver = null;
  if (inn2.runs > inn1.runs) {
    winner = second; loser = first;
    margin = `${second.name} won by ${6 - inn2.wkts} wkt${6 - inn2.wkts === 1 ? "" : "s"}`;
  } else if (inn1.runs > inn2.runs) {
    winner = first; loser = second;
    margin = `${first.name} won by ${inn1.runs - inn2.runs} run${inn1.runs - inn2.runs === 1 ? "" : "s"}`;
  } else if (isKnockout) {
    // Instant 1-Over Super Over (2 wkts = All Out)
    const so1 = simInnings(buildBattingOrder(second.squad, second.capId), buildBattingOrder(first.squad, first.capId), pitch, 1, 2, null);
    const so2 = simInnings(buildBattingOrder(first.squad, first.capId), buildBattingOrder(second.squad, second.capId), pitch, 1, 2, so1.runs + 1);
    const fWin = so2.runs >= so1.runs;
    winner = fWin ? first : second;
    loser = fWin ? second : first;
    superOver = `${second.name} ${so1.runs}/${so1.wkts} · ${first.name} ${so2.runs}/${so2.wkts}`;
    margin = `${winner.name} won Super Over (${superOver})`;
  } else {
    margin = "Match Tied";
  }

  // POTM Calculation (Bat + Bowl impact)
  const impactMap = new Map();
  const addImp = (p, mgrName, val) => {
    const cur = impactMap.get(`${mgrName}:${p.id}`) || { id: p.id, name: p.name, mgr: mgrName, price: p.price, r: 0, b: 0, f4: 0, f6: 0, w: 0, bR: 0, bB: 0, imp: 0 };
    cur.r += p.r; cur.b += p.b; cur.f4 += p.f4; cur.f6 += p.f6;
    cur.w += p.bW; cur.bR += p.bR; cur.bB += p.bB; cur.imp += val;
    impactMap.set(`${mgrName}:${p.id}`, cur);
  };
  for (const p of inn1.bats) addImp(p, first.name, p.r + p.f6 * 2 + (p.b >= 10 && p.r / p.b >= 1.6 ? 8 : 0));
  for (const p of inn1.bwls) if (p.bB > 0) addImp(p, second.name, p.bW * 24 + p.dots * 1.5 - (p.bR / p.bB) * 3);
  for (const p of inn2.bats) addImp(p, second.name, p.r + p.f6 * 2 + (p.b >= 10 && p.r / p.b >= 1.6 ? 8 : 0));
  for (const p of inn2.bwls) if (p.bB > 0) addImp(p, first.name, p.bW * 24 + p.dots * 1.5 - (p.bR / p.bB) * 3);
  const potm = [...impactMap.values()].sort((a, b) => b.imp - a.imp)[0];

  // NRR tracking (all-out counts as full 10 overs per ICC rules)
  const ov1 = inn1.wkts >= 6 ? 10 : inn1.balls / 6;
  const ov2 = inn2.wkts >= 6 ? 10 : inn2.balls / 6;

  return {
    t1: { uid: first.uid, name: first.name, runs: inn1.runs, wkts: inn1.wkts, balls: inn1.balls, ovNrr: Math.max(0.1, ov1), bats: inn1.bats, bwls: inn2.bwls },
    t2: { uid: second.uid, name: second.name, runs: inn2.runs, wkts: inn2.wkts, balls: inn2.balls, ovNrr: Math.max(0.1, ov2), bats: inn2.bats, bwls: inn1.bwls },
    winnerUid: winner?.uid || null,
    loserUid: loser?.uid || null,
    winnerName: winner?.name || "TIE",
    margin, potm, superOver
  };
}

function formatDmScorecard(stageLabel, pitch, m) {
  const dumpInn = (team, opp) => {
    const batLines = team.bats.filter((p) => p.b > 0).map((p) => {
      const sr = p.b ? Math.round((p.r / p.b) * 100) : 0;
      const cap = p.isCap ? " (C)" : "";
      const bd = (p.f4 || p.f6) ? ` · ${p.f4}×4, ${p.f6}×6` : "";
      return `• <b>${esc(p.name)}${cap}</b> — <b>${p.r}${p.out ? "" : "*"}</b>(${p.b})  <i>SR ${sr}${bd} · ${esc(p.how)}</i>`;
    }).join("\n");
    const bwlLines = opp.bwls.filter((p) => p.bB > 0).map((p) => {
      const ec = ((p.bR / p.bB) * 6).toFixed(2);
      return `• <b>${esc(p.name)}</b> — <b>${p.bW}/${p.bR}</b>  <i>(${fmtOv(p.bB)} ov · Econ ${ec})</i>`;
    }).join("\n");
    return (
      `🏏  <b>${esc(team.name)}:  ${team.runs}/${team.wkts}</b>  <i>(${fmtOv(team.balls)}/10 ov)</i>\n` +
      `${batLines}\n\n` +
      `⚾  <b>${esc(opp.name)} Bowling</b>\n${bwlLines}`
    );
  };
  return (
    `🏟️  <b>PRIME DRAFT  ·  ${esc(stageLabel)}</b>\n` +
    `${pitch.ico}  <i>${pitch.name}</i>   ·   🏆  <b>${esc(m.margin)}</b>\n\n` +
    `${dumpInn(m.t1, m.t2)}\n\n` +
    `───────────────\n\n` +
    `${dumpInn(m.t2, m.t1)}\n\n` +
    `🏅  <b>POTM:</b>  <b>${esc(m.potm.name)}</b> (${esc(m.potm.mgr)}) — ${m.potm.r}r, ${m.potm.w}/${m.potm.bR}`
  );
}

// =========================================================================
// AUTOMATED TOURNAMENT RUNNER (20–55 SECONDS TO CHAMPION!)
// =========================================================================
async function runTournament(env, origin, s) {
  const pitch = PITCHES[s.pitch];
  // Auto-fill any unfinished managers + default captain
  for (const m of s.managers) {
    if (!squadStats(m.squad).valid) m.squad = autoFillSquad(s.market, m.squad);
    if (!m.capId || !m.squad.includes(m.capId)) {
      const best = m.squad.map(getDraftPlayer).sort((a, b) => b.price - a.price)[0];
      m.capId = best?.id || m.squad[0];
    }
    m.locked = true;
  }
  s.phase = "simming";
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  // Award trackers across the entire cup
  const batTotals = new Map();
  const bwlTotals = new Map();
  const valTotals = new Map();
  const recordCupStats = (res) => {
    const eatInn = (bats, mgrName) => {
      for (const p of bats) {
        if (p.b > 0) {
          const k = `${mgrName}:${p.id}`;
          const cur = batTotals.get(k) || { name: p.name, mgr: mgrName, price: p.price, r: 0, b: 0 };
          cur.r += p.r; cur.b += p.b;
          batTotals.set(k, cur);
          const v = valTotals.get(k) || { name: p.name, mgr: mgrName, price: p.price, score: 0, r: 0, w: 0 };
          v.r += p.r; v.score += p.r;
          valTotals.set(k, v);
        }
      }
    };
    const eatBwl = (bwls, mgrName) => {
      for (const p of bwls) {
        if (p.bB > 0) {
          const k = `${mgrName}:${p.id}`;
          const cur = bwlTotals.get(k) || { name: p.name, mgr: mgrName, price: p.price, w: 0, r: 0, b: 0 };
          cur.w += p.bW; cur.r += p.bR; cur.b += p.bB;
          bwlTotals.set(k, cur);
          const v = valTotals.get(k) || { name: p.name, mgr: mgrName, price: p.price, score: 0, r: 0, w: 0 };
          v.w += p.bW; v.score += p.bW * 24;
          valTotals.set(k, v);
        }
      }
    };
    eatInn(res.t1.bats, res.t1.name); eatBwl(res.t2.bwls, res.t2.name);
    eatInn(res.t2.bats, res.t2.name); eatBwl(res.t1.bwls, res.t1.name);
  };

  const dmMatch = async (stage, res) => {
    const txt = formatDmScorecard(stage, pitch, res);
    await Promise.all([
      tg(env, "sendMessage", { chat_id: res.t1.uid, parse_mode: "HTML", text: txt }).catch(() => {}),
      tg(env, "sendMessage", { chat_id: res.t2.uid, parse_mode: "HTML", text: txt }).catch(() => {})
    ]);
  };

  const mgrById = new Map(s.managers.map((m) => [m.uid, m]));
  const N = s.managers.length;
  let finalistA, finalistB;

  if (N === 2) {
    finalistA = s.managers[0];
    finalistB = s.managers[1];
  } else {
    // Build 1 Group (3–4 players) or 2 Groups (5–10 players)
    const shuffled = [...s.managers].sort(() => Math.random() - 0.5);
    const groupLists = N <= 4
      ? [{ name: "LEAGUE TABLE", members: shuffled }]
      : [
          { name: "GROUP A", members: shuffled.slice(0, Math.ceil(N / 2)) },
          { name: "GROUP B", members: shuffled.slice(Math.ceil(N / 2)) }
        ];

    const tables = groupLists.map((g) => ({
      name: g.name,
      rows: g.members.map((m) => ({ uid: m.uid, name: m.name, p: 0, w: 0, l: 0, t: 0, pts: 0, rf: 0, of: 0, ra: 0, oa: 0, nrr: 0 }))
    }));

    const updateStandings = (tbl, res) => {
      const r1 = tbl.rows.find((x) => x.uid === res.t1.uid);
      const r2 = tbl.rows.find((x) => x.uid === res.t2.uid);
      r1.p++; r2.p++;
      r1.rf += res.t1.runs; r1.of += res.t1.ovNrr; r1.ra += res.t2.runs; r1.oa += res.t2.ovNrr;
      r2.rf += res.t2.runs; r2.of += res.t2.ovNrr; r2.ra += res.t1.runs; r2.oa += res.t1.ovNrr;
      if (res.winnerUid === r1.uid) { r1.w++; r1.pts += 2; r2.l++; }
      else if (res.winnerUid === r2.uid) { r2.w++; r2.pts += 2; r1.l++; }
      else { r1.t++; r2.t++; r1.pts += 1; r2.pts += 1; }
      for (const r of [r1, r2]) r.nrr = (r.rf / Math.max(0.1, r.of)) - (r.ra / Math.max(0.1, r.oa));
      tbl.rows.sort((a, b) => b.pts - a.pts || b.nrr - a.nrr);
    };

    // Simulate all group matches, batching GC table refresh smoothly in 2 waves
    const fixtures = [];
    for (let gi = 0; gi < groupLists.length; gi++) {
      const mem = groupLists[gi].members;
      for (let i = 0; i < mem.length; i++) {
        for (let j = i + 1; j < mem.length; j++) {
          fixtures.push({ gi, a: mem[i], b: mem[j] });
        }
      }
    }

    const midCut = Math.ceil(fixtures.length / 2);
    const recentLines = [];
    for (let idx = 0; idx < fixtures.length; idx++) {
      const f = fixtures[idx];
      const res = simulateMatch(f.a, f.b, pitch, false);
      recordCupStats(res);
      updateStandings(tables[f.gi], res);
      recentLines.push(`• ${esc(res.t1.name)} ${res.t1.runs}/${res.t1.wkts} vs ${esc(res.t2.name)} ${res.t2.runs}/${res.t2.wkts} — <b>${esc(res.margin)}</b>`);
      await dmMatch(groupLists[f.gi].name, res);

      if (idx + 1 === midCut || idx + 1 === fixtures.length) {
        s.groups = tables;
        s.recent = recentLines.slice(-4);
        await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
        const cap =
          `📊  <b>PRIME DRAFT  ·  ${idx + 1 === fixtures.length ? "GROUP STAGE COMPLETE" : "LIVE GROUP STANDINGS"}</b>\n\n` +
          `${s.recent.join("\n")}\n\n` +
          `<i>Full match scorecards sent directly to each manager's DM.</i>`;
        await refreshGcCard(env, origin, s, `/img/pdraft?v=table&id=${s.id}&t=${Date.now()}`, cap, { inline_keyboard: [] });
        await sleep(3200);
      }
    }

    if (tables.length === 1) {
      finalistA = mgrById.get(tables[0].rows[0].uid);
      finalistB = mgrById.get(tables[0].rows[1].uid);
    } else {
      // SEMI-FINALS: A1 vs B2 & B1 vs A2
      const sf1 = simulateMatch(mgrById.get(tables[0].rows[0].uid), mgrById.get(tables[1].rows[1].uid), pitch, true);
      const sf2 = simulateMatch(mgrById.get(tables[1].rows[0].uid), mgrById.get(tables[0].rows[1].uid), pitch, true);
      recordCupStats(sf1); recordCupStats(sf2);
      await dmMatch("SEMI-FINAL 1", sf1);
      await dmMatch("SEMI-FINAL 2", sf2);
      finalistA = mgrById.get(sf1.winnerUid);
      finalistB = mgrById.get(sf2.winnerUid);

      const sfCap =
        `🔥  <b>SEMI-FINALS DECIDED!</b>\n\n` +
        `1️⃣  ${esc(sf1.t1.name)} ${sf1.t1.runs}/${sf1.t1.wkts} vs ${esc(sf1.t2.name)} ${sf1.t2.runs}/${sf1.t2.wkts}\n` +
        `🏆  <b>${esc(sf1.margin)}</b>  <i>(POTM: ${esc(sf1.potm.name)})</i>\n\n` +
        `2️⃣  ${esc(sf2.t1.name)} ${sf2.t1.runs}/${sf2.t1.wkts} vs ${esc(sf2.t2.name)} ${sf2.t2.runs}/${sf2.t2.wkts}\n` +
        `🏆  <b>${esc(sf2.margin)}</b>  <i>(POTM: ${esc(sf2.potm.name)})</i>\n\n` +
        `<i>Full semi-final scorecards sent to finalists' DMs!</i>`;
      await tg(env, "sendMessage", { chat_id: s.chatId, parse_mode: "HTML", text: sfCap });
      await sleep(3200);
    }
  }

  // ============== GRAND FINAL — TALE OF THE TAPE (IN GC) ==============
  s.finalPair = { a: finalistA, b: finalistB };
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  const vsCap =
    `🏆  <b>PRIME DRAFT  ·  THE GRAND FINAL</b>\n\n` +
    `⚔️  <b>${esc(finalistA.name)}</b>  VS  <b>${esc(finalistB.name)}</b>\n` +
    `${pitch.ico}  <i>${pitch.name}  ·  10 Overs  ·  Live Toss &amp; Simulation starting...</i>`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=vs&id=${s.id}&t=${Date.now()}`), vsCap, null, vsCap);
  await sleep(3800);

  // ============== SIMULATE GRAND FINAL (GC + BOTH FINALISTS' DMs) ==============
  const finalRes = simulateMatch(finalistA, finalistB, pitch, true);
  recordCupStats(finalRes);
  s.finalMatch = finalRes;
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  const finalCap =
    `🏁  <b>GRAND FINAL SCORECARD</b>\n\n` +
    `🏆  <b>${esc(finalRes.margin)}</b>\n` +
    `🏏  ${esc(finalRes.t1.name)}: <b>${finalRes.t1.runs}/${finalRes.t1.wkts}</b> (${fmtOv(finalRes.t1.balls)})  vs  ${esc(finalRes.t2.name)}: <b>${finalRes.t2.runs}/${finalRes.t2.wkts}</b> (${fmtOv(finalRes.t2.balls)})\n` +
    `🏅  <b>Final POTM:</b> ${esc(finalRes.potm.name)} (${finalRes.potm.r}r, ${finalRes.potm.w}/${finalRes.potm.bR})`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=final&id=${s.id}&t=${Date.now()}`), finalCap, null, finalCap);
  await dmMatch("GRAND FINAL", finalRes);
  await sleep(3600);

  // ============== CHAMPION PODIUM, AWARDS & PITCH COIN PAYOUTS ==============
  const champ = mgrById.get(finalRes.winnerUid);
  const runner = mgrById.get(finalRes.loserUid);
  const champCoins = 60 + N * 20;
  const runnerCoins = 30 + N * 10;
  const partCoins = 25;

  const orange = [...batTotals.values()].sort((a, b) => b.r - a.r)[0] || { name: "—", mgr: "", r: 0 };
  const purple = [...bwlTotals.values()].sort((a, b) => b.w - a.w || a.r - b.r)[0] || { name: "—", mgr: "", w: 0 };
  const bestVal = [...valTotals.values()].sort((a, b) => (b.score / Math.max(8, b.price)) - (a.score / Math.max(8, a.price)))[0] || { name: "—", mgr: "", price: 10, r: 0, w: 0 };

  s.podium = {
    champName: champ.name, runnerName: runner.name,
    champCoins, runnerCoins, partCoins, N,
    champSquad: champ.squad, champCap: champ.capId,
    orange, purple, bestVal
  };
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  // Credit Pitch Coins to every participant's Club wallet
  for (const m of s.managers) {
    const reward = m.uid === champ.uid ? champCoins : m.uid === runner.uid ? runnerCoins : partCoins;
    try {
      await ensureClubUser(env, m.uid, m.name);
      await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(reward, m.uid).run();
    } catch {}
  }

  const podCap =
    `👑  <b>PRIME DRAFT CHAMPION:  ${esc(champ.name.toUpperCase())}!</b>\n\n` +
    `🪙  <b>Pitch Coins Awarded:</b>\n` +
    `🥇  ${esc(champ.name)}: <b>+${champCoins} 🪙</b>   ·   🥈 ${esc(runner.name)}: <b>+${runnerCoins} 🪙</b>${N > 2 ? `   ·   Others: <b>+${partCoins} 🪙</b>` : ""}\n\n` +
    `🧡  <b>Orange Cap:</b> ${esc(orange.name)} (${orange.r}r)\n` +
    `💜  <b>Purple Cap:</b> ${esc(purple.name)} (${purple.w}w)\n` +
    `💎  <b>Best Value Pick:</b> ${esc(bestVal.name)} (${bestVal.price} Cr)`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=podium&id=${s.id}&t=${Date.now()}`), podCap, null, podCap);

  // Clean up cup after rendering completes
  await env.DB.prepare("DELETE FROM pdraft_cups WHERE id = ?").bind(s.id).run();
}

// =========================================================================
// CALLBACK HANDLER (pd:*)
// =========================================================================
export async function handlePrimeDraftCallback(env, origin, cb) {
  await ensurePdSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1], cupId = parts[2];
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
    const toast = (t, a = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: a });

  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE id = ?").bind(cupId).first();
  if (!row) return toast("This Prime Draft cup has ended!", true);
  const s = JSON.parse(row.state_json);

  if (act === "cancel") {
    if (uid !== s.hostId) return toast("Only the host can cancel!", true);
    await env.DB.prepare("DELETE FROM pdraft_cups WHERE id = ?").bind(cupId).run();
    await toast("Cancelled");
    if (s.gcMsgId) try { await tg(env, "deleteMessage", { chat_id: s.chatId, message_id: s.gcMsgId }); } catch {}
    return;
  }

  if (act === "join") {
    if (s.phase !== "lobby") return toast("Draft already started!", true);
    if (s.managers.some((m) => m.uid === uid)) return toast("You're already in the draft!", true);
    if (s.managers.length >= 10) return toast("Lobby full (10/10)!", true);

    const dmOk = await canDmUser(env, uid);
    if (!dmOk) {
      return toast("⚠️ Start the bot in DM first! Tap 'Activate DM & Auto-Join' below to join automatically.", true);
    }

    s.managers.push({ uid, name, squad: [], capId: null, locked: false, dmMsgId: null });
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
    await toast("✅ Joined Prime Draft! Check DM when Host starts.");
    await tg(env, "sendMessage", { chat_id: uid, parse_mode: "HTML", text: `✅ You joined <b>Prime Draft</b>! Stay here — your private 100 Cr Draft Room will open once <b>${esc(s.hostName)}</b> starts.` }).catch(() => {});
    const kb = await lobbyKb(env, s);
    await refreshGcCard(env, origin, s, `/img/pdraft?v=lobby&id=${s.id}&t=${Date.now()}`, lobbyCaption(s), kb);
    return env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
  }

  if (act === "start") {
    if (s.phase !== "lobby") return toast("Already started!");
    if (uid !== s.hostId) return toast("Only the host can start the draft!", true);
    if (s.managers.length < 2) return toast("Need at least 2 managers to start!", true);

    s.phase = "drafting";
    s.market = generateDraftMarket();
    s.draftStartedAt = Date.now();
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
    await toast("🚀 Secret Draft Rooms opened in DM!");

    for (const mgr of s.managers) {
      await sendOrUpdateDraftDm(env, origin, s, mgr, "BAT", 0);
    }
    await refreshGcCard(env, origin, s, `/img/pdraft?v=tracker&id=${s.id}&t=${Date.now()}`, trackerCaption(s), await trackerKb(env, s));
    return env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
  }

  if (act === "trk") {
    if (s.phase !== "drafting") return toast("Draft phase ended!");
    await toast("Refreshed!");
    return refreshGcCard(env, origin, s, `/img/pdraft?v=tracker&id=${s.id}&t=${Date.now()}`, trackerCaption(s), await trackerKb(env, s));
  }

  if (act === "force") {
    if (s.phase !== "drafting") return toast("Already running!");
    const wait = (s.draftStartedAt + DRAFT_TIMEOUT_MS) - Date.now();
    if (wait > 0) return toast(`⏳ Auto-fill unlocks in ${Math.ceil(wait / 1000)}s`, true);
    const lock = await env.DB.prepare("UPDATE pdraft_cups SET updated_at = ? WHERE id = ? AND updated_at = ?").bind(Date.now(), cupId, row.updated_at).run();
    if (!lock.meta?.changes) return toast("Starting simulation...");
    await toast("⏱️ Auto-filling unfinished squads & starting cup!");
    return runTournament(env, origin, s);
  }

  if (s.phase !== "drafting") return toast("Draft has already closed!", true);
  const mgr = s.managers.find((m) => m.uid === uid);
  if (!mgr) return toast("You're not in this cup!", true);
  if (mgr.locked) return toast("Your squad is already locked!", true);

  if (act === "tab") {
    const tab = parts[3] || "BAT", page = parseInt(parts[4] || "0", 10);
    await toast(tab === "SQ" ? "Reviewing your squad" : `${tab} Market`);
    return sendOrUpdateDraftDm(env, origin, s, mgr, tab, page);
  }

  if (act === "pk") {
    const pid = parts[3], tab = parts[4] || "BAT", page = parseInt(parts[5] || "0", 10);
    const chk = canAddPlayer(mgr.squad, pid);
    if (!chk.ok) return toast(chk.err, true);
    const p = getDraftPlayer(pid);
    if (chk.remove) {
      mgr.squad = mgr.squad.filter((x) => x !== pid);
      if (mgr.capId === pid) mgr.capId = null;
      await toast(`Removed ${p.name}`);
    } else {
      mgr.squad.push(pid);
      if (!mgr.capId) mgr.capId = pid;
      await toast(`Picked ${p.name} (${p.price} Cr)`);
    }
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
    return sendOrUpdateDraftDm(env, origin, s, mgr, tab, page);
  }

  if (act === "cap") {
    const pid = parts[3];
    if (!mgr.squad.includes(pid)) return toast("Player not in your squad!", true);
    mgr.capId = pid;
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
    await toast(`👑 Captain set to ${getDraftPlayer(pid)?.name}!`);
    return sendOrUpdateDraftDm(env, origin, s, mgr, "SQ", 0);
  }

  if (act === "auto") {
    mgr.squad = autoFillSquad(s.market, mgr.squad);
    const best = mgr.squad.map(getDraftPlayer).sort((a, b) => b.price - a.price)[0];
    if (!mgr.capId || !mgr.squad.includes(mgr.capId)) mgr.capId = best?.id || mgr.squad[0];
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
    await toast("⚡ Squad auto-completed under 100 Cr!");
    return sendOrUpdateDraftDm(env, origin, s, mgr, "SQ", 0);
  }

  if (act === "lock") {
    const st = squadStats(mgr.squad);
    if (!st.valid) return toast(`Incomplete squad! Missing: ${st.missing.join(", ")}`, true);
    if (!mgr.capId || !mgr.squad.includes(mgr.capId)) mgr.capId = mgr.squad[0];
    mgr.locked = true;
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), cupId).run();
    await toast("✅ Squad Locked!");

    const list = mgr.squad.map(getDraftPlayer).map((p) => `• ${p.id === mgr.capId ? "👑 " : ""}${esc(p.name)} (${p.role} · ${p.price}Cr)`).join("\n");
    await tg(env, "editMessageCaption", {
      chat_id: uid, message_id: mgr.dmMsgId, parse_mode: "HTML",
      caption: `✅  <b>SQUAD LOCKED  (${st.spent}/100 Cr)</b>\n\n${list}\n\n<i>Head back to the group chat — scorecards will drop here as matches finish!</i>`,
      reply_markup: { inline_keyboard: [] }
    }).catch(() => {});

    const allLocked = s.managers.every((m) => m.locked);
    if (allLocked) {
      return runTournament(env, origin, s);
    }
    return refreshGcCard(env, origin, s, `/img/pdraft?v=tracker&id=${s.id}&t=${Date.now()}`, trackerCaption(s), await trackerKb(env, s));
  }
                                             }
  function avatarBox(img, name, x, y, size, borderCol, clipId) {
  const init = String(name || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  if (img) {
    return `<clipPath id="${clipId}"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="10"/></clipPath>` +
           `<image href="${img}" x="${x}" y="${y}" width="${size}" height="${size}" clip-path="url(#${clipId})" preserveAspectRatio="xMidYMin slice"/>` +
           `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="10" fill="none" stroke="${borderCol}" stroke-opacity="0.7" stroke-width="1.5"/>`;
  }
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="10" fill="#131724" stroke="${borderCol}" stroke-opacity="0.65" stroke-width="1.5"/>` +
         `<text x="${x + size / 2}" y="${y + size / 2 + 10}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="${Math.round(size * 0.34)}" font-weight="900" text-anchor="middle">${esc(init)}</text>`;
}

export async function renderPrimeDraftSvg(env, params) {
  await ensurePdSchema(env);
  const v = params.get("v") || "lobby";
  const id = params.get("id") || "";
  const row = await env.DB.prepare("SELECT state_json FROM pdraft_cups WHERE id = ?").bind(id).first();
  if (!row) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440"><rect width="800" height="440" fill="#07080C"/></svg>`;
  const s = JSON.parse(row.state_json);
  const pitch = PITCHES[s.pitch] || PITCHES.sporting;

  if (v === "lobby") {
    let slots = "";
    for (let i = 0; i < 10; i++) {
      const col = i % 2, r = Math.floor(i / 2);
      const bx = 42 + col * 366, by = 136 + r * 58;
      const m = s.managers[i];
      if (m) {
        slots += `<rect x="${bx}" y="${by}" width="350" height="46" rx="10" fill="#111522" stroke="#D4AF37" stroke-opacity="0.6" stroke-width="1.4"/>` +
                 `<text x="${bx + 18}" y="${by + 29}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">#${i + 1}</text>` +
                 `<text x="${bx + 54}" y="${by + 29}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900">${esc(m.name.slice(0, 18).toUpperCase())}</text>` +
                 `<text x="${bx + 332}" y="${by + 28}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">DM READY</text>`;
      } else {
        slots += `<rect x="${bx}" y="${by}" width="350" height="46" rx="10" fill="#0C0F18" stroke="#334155" stroke-opacity="0.45" stroke-dasharray="5,5"/>` +
                 `<text x="${bx + 175}" y="${by + 28}" fill="#475569" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="middle">OPEN MANAGER SLOT #${i + 1}</text>`;
      }
    }
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs>
  <rect width="800" height="460" fill="url(#bg)"/>
  <rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.8"/>
  <text x="42" y="58" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="4">PRIME DRAFT  ·  100 CREDIT SALARY CAP</text>
  <text x="42" y="96" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900">7-PLAYER PRO CUP  (${s.managers.length}/10)</text>
  <rect x="524" y="40" width="234" height="58" rx="12" fill="#111522" stroke="#38BDF8" stroke-opacity="0.55"/>
  <text x="641" y="64" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2" text-anchor="middle">PITCH SURFACE</text>
  <text x="641" y="86" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(pitch.name.toUpperCase())}</text>
  <line x1="42" y1="116" x2="758" y2="116" stroke="#D4AF37" stroke-opacity="0.25"/>
  ${slots}
</svg>`;
  }

  if (v === "draft") {
    const uid = params.get("u") || "";
    const tab = params.get("tab") || "BAT";
    const page = parseInt(params.get("p") || "0", 10);
    const mgr = s.managers.find((m) => m.uid === uid) || s.managers[0];
    const st = squadStats(mgr.squad);
    const barW = Math.round((st.spent / BUDGET_CAP) * 440);

    const pill = (x, label, cur, req) => {
      const ok = cur >= req;
      const col = ok ? "#34D399" : "#F5B841";
      return `<rect x="${x}" y="106" width="128" height="30" rx="15" fill="${col}" fill-opacity="0.16" stroke="${col}" stroke-opacity="0.7"/>` +
             `<text x="${x + 64}" y="126" fill="${col}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="middle">${label} ${cur}/${req}${ok ? " OK" : ""}</text>`;
    };

    let bodySvg = "";
    if (tab === "SQ") {
      const sq = mgr.squad.map(getDraftPlayer).filter(Boolean);
      const rows = sq.map((p, i) => {
        const y = 166 + i * 48;
        const isC = mgr.capId === p.id;
        const statTxt = p.role === "BWL" ? `ECON ${p.econ} · BSR ${p.bsr} · ${p.style}` : p.role === "AR" ? `SR ${p.sr} · ECON ${p.econ} · ${p.style}` : `AVG ${p.avg} · SR ${p.sr}`;
        return `<rect x="42" y="${y}" width="716" height="40" rx="10" fill="#10131E" stroke="${isC ? "#D4AF37" : "#334155"}" stroke-width="${isC ? "1.8" : "1"}"/>` +
               `<text x="60" y="${y + 26}" fill="${p.isLegend ? "#D4AF37" : "#38BDF8"}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900">${p.role}</text>` +
               `<text x="116" y="${y + 26}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900">${esc(p.name.toUpperCase())}${isC ? "  [CAPTAIN]" : ""}${p.isLegend ? "  ★" : ""}</text>` +
               `<text x="646" y="${y + 25}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="end">${esc(statTxt)}</text>` +
               `<text x="742" y="${y + 26}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${p.price} CR</text>`;
      }).join("");
      bodySvg = rows || `<text x="400" y="320" fill="#64748B" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="800" text-anchor="middle">No players drafted yet — tap WK / BAT / AR / BWL below!</text>`;
    } else {
      const { slice } = getRolePageItems(s, tab, page);
      const photos = await Promise.all(slice.map((p) => fetchPlayerPhoto(p.name)));
      bodySvg = slice.map((p, i) => {
        const col = i % 2, r = Math.floor(i / 2);
        const bx = 42 + col * 366, by = 156 + r * 158;
        const picked = mgr.squad.includes(p.id);
        const border = picked ? "#34D399" : p.isLegend ? "#D4AF37" : "#38BDF8";
        const stat1 = p.role === "BWL" ? `ECON ${p.econ}  ·  BSR ${p.bsr}` : p.role === "AR" ? `SR ${p.sr}  ·  ECON ${p.econ}` : `AVG ${p.avg}  ·  SR ${p.sr}`;
        const sub = `${p.nat}${p.style ? ` · ${p.style}` : ""} · ${p.tag.toUpperCase()}`;
        return `
          <rect x="${bx}" y="${by}" width="350" height="142" rx="14" fill="#10131E" stroke="${border}" stroke-opacity="${picked ? "0.95" : "0.55"}" stroke-width="${picked ? "2.2" : "1.5"}"/>
          ${avatarBox(photos[i], p.name, bx + 14, by + 20, 100, border, `dp${i}`)}
          <text x="${bx + 128}" y="${by + 36}" fill="${p.isLegend ? "#D4AF37" : "#94A3B8"}" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="1">${p.isLegend ? "LIMITED LEGEND" : `${p.role} MARKET`}</text>
          <text x="${bx + 128}" y="${by + 64}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900">${esc(shortName(p.name, 16).toUpperCase())}</text>
          <text x="${bx + 128}" y="${by + 88}" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900">${esc(stat1)}</text>
          <text x="${bx + 128}" y="${by + 110}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="800">${esc(sub)}</text>
          <rect x="${bx + 266}" y="${by + 12}" width="72" height="28" rx="8" fill="${picked ? "#34D399" : "#D4AF37"}"/>
          <text x="${bx + 302}" y="${by + 31}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="middle">${picked ? "PICKED" : `${p.price} CR`}</text>`;
      }).join("");
    }

    const bottomPills = Array.from({ length: 7 }, (_, i) => {
      const p = mgr.squad[i] ? getDraftPlayer(mgr.squad[i]) : null;
      const px = 42 + i * 103;
      return `<rect x="${px}" y="492" width="95" height="44" rx="8" fill="${p ? "#131724" : "#0C0F18"}" stroke="${p ? (p.isLegend ? "#D4AF37" : "#34D399") : "#334155"}" stroke-opacity="0.7"/>` +
             `<text x="${px + 47}" y="510" fill="${p ? "#D4AF37" : "#475569"}" font-family="Arial,Helvetica,sans-serif" font-size="10" font-weight="900" text-anchor="middle">${p ? `${p.role} · ${p.price}C` : `SLOT ${i + 1}`}</text>` +
             `<text x="${px + 47}" y="528" fill="${p ? "#FFFFFF" : "#475569"}" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="800" text-anchor="middle">${p ? esc(p.name.split(" ").pop().slice(0, 10)) : "—"}</text>`;
    }).join("");

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="560" viewBox="0 0 800 560">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs>
  <rect width="800" height="560" fill="url(#bg)"/>
  <rect x="16" y="16" width="768" height="528" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/>
  <text x="42" y="50" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="3">SECRET DRAFT ROOM  ·  ${esc(pitch.name.toUpperCase())}</text>
  <text x="758" y="50" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${st.left} CR LEFT  (${st.spent}/100)</text>
  <rect x="42" y="64" width="440" height="12" rx="6" fill="#1E2230"/><rect x="42" y="64" width="${barW}" height="12" rx="6" fill="#D4AF37"/>
  <text x="758" y="75" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="end">SQUAD ${st.players.length}/7  ·  LEGEND ${st.legends}/1</text>
  ${pill(42, "WK", st.roles.WK, 1)}${pill(184, "BAT", st.roles.BAT, 2)}${pill(326, "AR", st.roles.AR, 1)}${pill(468, "BWL", st.roles.BWL, 2)}
  <rect x="610" y="106" width="148" height="30" rx="15" fill="#131724" stroke="#38BDF8" stroke-opacity="0.55"/>
  <text x="684" y="126" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="middle">${tab === "SQ" ? "SQUAD REVIEW" : `${tab} PAGE ${page + 1}`}</text>
  ${bodySvg}
  ${bottomPills}
</svg>`;
  }

  if (v === "tracker") {
    const bars = s.managers.map((m, i) => {
      const col = i % 2, r = Math.floor(i / 2);
      const bx = 42 + col * 366, by = 114 + r * 60;
      const pct = Math.round((m.squad.length / 7) * 140);
      const colS = m.locked ? "#34D399" : "#F5B841";
      return `<rect x="${bx}" y="${by}" width="350" height="48" rx="10" fill="#10131E" stroke="${colS}" stroke-opacity="0.6"/>` +
             `<text x="${bx + 16}" y="${by + 22}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">${esc(m.name.slice(0, 15).toUpperCase())}</text>` +
             `<rect x="${bx + 16}" y="${by + 31}" width="140" height="7" rx="3.5" fill="#1E2230"/><rect x="${bx + 16}" y="${by + 31}" width="${pct}" height="7" rx="3.5" fill="${colS}"/>` +
             `<text x="${bx + 334}" y="${by + 30}" fill="${colS}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">${m.locked ? "LOCKED ✅" : `${m.squad.length}/7 DRAFTING`}</text>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs>
  <rect width="800" height="440" fill="url(#bg)"/>
  <rect x="16" y="16" width="768" height="408" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/>
  <text x="42" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">PRIME DRAFT  ·  LIVE WAR ROOM</text>
  <text x="42" y="88" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900">${s.managers.filter((m) => m.locked).length} / ${s.managers.length} SQUADS LOCKED</text>
  <text x="758" y="84" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" text-anchor="end">${esc(pitch.name.toUpperCase())}</text>
  ${bars}
</svg>`;
  }

  if (v === "table") {
    const groups = s.groups || [];
    let y = 96;
    let svgRows = "";
    for (const g of groups) {
      svgRows += `<rect x="40" y="${y}" width="720" height="28" rx="6" fill="#D4AF37"/>` +
                 `<text x="56" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2">${esc(g.name)}</text>` +
                 `<text x="440" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">P</text>` +
                 `<text x="500" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">W</text>` +
                 `<text x="560" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">L</text>` +
                 `<text x="655" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">NRR</text>` +
                 `<text x="744" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">PTS</text>`;
      y += 32;
      g.rows.forEach((r, idx) => {
        const qual = idx < 2;
        const nrrS = (r.nrr >= 0 ? "+" : "") + r.nrr.toFixed(2);
        svgRows += `<rect x="40" y="${y}" width="720" height="30" rx="5" fill="${idx % 2 === 0 ? "#10131E" : "#151928"}" stroke="${qual ? "#34D399" : "none"}" stroke-opacity="0.35"/>` +
                   `<text x="56" y="${y + 20}" fill="${qual ? "#34D399" : "#94A3B8"}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900">${idx + 1}</text>` +
                   `<text x="90" y="${y + 20}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">${esc(r.name.slice(0, 20).toUpperCase())}</text>` +
                   `<text x="440" y="${y + 20}" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${r.p}</text>` +
                   `<text x="500" y="${y + 20}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${r.w}</text>` +
                   `<text x="560" y="${y + 20}" fill="#F43F5E" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${r.l}</text>` +
                   `<text x="655" y="${y + 20}" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${nrrS}</text>` +
                   `<text x="744" y="${y + 20}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${r.pts}</text>`;
        y += 32;
      });
      y += 14;
    }
    const h = Math.max(460, y + 32);
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="${h}" viewBox="0 0 800 ${h}">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs>
  <rect width="800" height="${h}" fill="url(#bg)"/>
  <rect x="16" y="16" width="768" height="${h - 32}" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/>
  <text x="40" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="3">PRIME DRAFT  ·  POINTS TABLE</text>
  <text x="760" y="56" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">TOP 2 QUALIFY  ·  ${esc(pitch.name.toUpperCase())}</text>
  ${svgRows}
</svg>`;
  }

  if (v === "vs" && s.finalPair) {
    const { a, b } = s.finalPair;
    const cA = getDraftPlayer(a.capId) || getDraftPlayer(a.squad[0]);
    const cB = getDraftPlayer(b.capId) || getDraftPlayer(b.squad[0]);
    const [imgA, imgB] = await Promise.all([fetchPlayerPhoto(cA.name), fetchPlayerPhoto(cB.name)]);
    const listXml = (mgr, x, col) => mgr.squad.map(getDraftPlayer).map((p, i) => {
      const y = 262 + i * 26;
      return `<text x="${x}" y="${y}" fill="${p.id === mgr.capId ? "#D4AF37" : "#E2E8F0"}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">${p.role}  ${esc(shortName(p.name, 16))}${p.id === mgr.capId ? " (C)" : ""}</text>` +
             `<text x="${x + 282}" y="${y}" fill="${col}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">${p.price}Cr</text>`;
    }).join("");

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs>
  <rect width="800" height="480" fill="url(#bg)"/>
  <rect x="16" y="16" width="768" height="448" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.65" stroke-width="2"/>
  <text x="400" y="54" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" letter-spacing="5" text-anchor="middle">THE GRAND FINAL  ·  TALE OF THE TAPE</text>
  <rect x="42" y="74" width="318" height="370" rx="14" fill="#10131E" stroke="#38BDF8" stroke-opacity="0.5"/>
  ${avatarBox(imgA, cA.name, 146, 90, 110, "#38BDF8", "fa")}
  <text x="201" y="228" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">${esc(a.name.slice(0, 16).toUpperCase())}</text>
  ${listXml(a, 60, "#38BDF8")}
  <circle cx="400" cy="250" r="28" fill="#D4AF37"/><text x="400" y="258" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">VS</text>
  <rect x="440" y="74" width="318" height="370" rx="14" fill="#10131E" stroke="#34D399" stroke-opacity="0.5"/>
  ${avatarBox(imgB, cB.name, 544, 90, 110, "#34D399", "fb")}
  <text x="599" y="228" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">${esc(b.name.slice(0, 16).toUpperCase())}</text>
  ${listXml(b, 458, "#34D399")}
</svg>`;
  }

  if (v === "final" && s.finalMatch) {
    const m = s.finalMatch;
    const panel = (team, opp, bx, accent) => {
      const topB = [...team.bats].filter((p) => p.b > 0).sort((a, b) => b.r - a.r).slice(0, 3);
      const topW = [...opp.bwls].filter((p) => p.bB > 0).sort((a, b) => b.bW - a.bW || a.bR - b.bR).slice(0, 3);
        const bSvg = topB.map((p, i) => `<text x="${bx + 16}" y="${214 + i * 28}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">${esc(shortName(p.name, 14))}</text><text x="${bx + 324}" y="${214 + i * 28}" fill="${accent}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${p.r}${p.out ? "" : "*"}(${p.b})  ${p.f4}x4/${p.f6}x6</text>`).join("");
      const wSvg = topW.map((p, i) => `<text x="${bx + 16}" y="${336 + i * 28}" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800">${esc(shortName(p.name, 14))}</text><text x="${bx + 324}" y="${336 + i * 28}" fill="#F5B841" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${p.bW}/${p.bR} (${fmtOv(p.bB)})</text>`).join("");
      return `
        <rect x="${bx}" y="114" width="340" height="312" rx="14" fill="#10131E" stroke="${accent}" stroke-opacity="0.45"/>
        <text x="${bx + 16}" y="144" fill="${accent}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">${esc(team.name.slice(0, 14).toUpperCase())}</text>
        <text x="${bx + 324}" y="148" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900" text-anchor="end">${team.runs}/${team.wkts} (${fmtOv(team.balls)})</text>
        <line x1="${bx + 16}" y1="162" x2="${bx + 324}" y2="162" stroke="#FFFFFF" stroke-opacity="0.1"/>
        <text x="${bx + 16}" y="186" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2">TOP BATTERS</text>
        ${bSvg}
        <text x="${bx + 16}" y="308" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2">${esc(opp.name.slice(0, 12).toUpperCase())} BOWLING</text>
        ${wSvg}`;
    };
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
  <defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs>
  <rect width="800" height="520" fill="url(#bg)"/>
  <rect x="16" y="16" width="768" height="488" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.65" stroke-width="2"/>
  <text x="400" y="54" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="4" text-anchor="middle">PRIME DRAFT  ·  GRAND FINAL RESULT</text>
  <text x="400" y="92" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900" text-anchor="middle">${esc(m.margin.toUpperCase())}</text>
  ${panel(m.t1, m.t2, 42, "#38BDF8")}
  ${panel(m.t2, m.t1, 418, "#34D399")}
  <rect x="42" y="442" width="716" height="44" rx="10" fill="#131724" stroke="#D4AF37" stroke-opacity="0.5"/>
  <text x="400" y="470" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">FINAL POTM:  ${esc(m.potm.name.toUpperCase())}  (${m.potm.r}R · ${m.potm.w}/${m.potm.bR})</text>
</svg>`;
  }

  if (v === "podium" && s.podium) {
    const p = s.podium;
    const sqStr = p.champSquad.map(getDraftPlayer).map((x) => `${shortName(x.name, 11)}${x.id === p.champCap ? "(C)" : ""}`).join("  ·  ");
    const box = (x, lbl, name, sub, col) => `
      <rect x="${x}" y="294" width="228" height="128" rx="14" fill="#10131E" stroke="${col}" stroke-opacity="0.6" stroke-width="1.5"/>
      <text x="${x + 114}" y="324" fill="${col}" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2" text-anchor="middle">${lbl}</text>
      <text x="${x + 114}" y="362" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${esc(shortName(name, 15).toUpperCase())}</text>
      <text x="${x + 114}" y="394" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="middle">${esc(sub)}</text>`;

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#161926"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="22%" r="65%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.32"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="480" fill="url(#bg)"/><rect width="800" height="480" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="448" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.7" stroke-width="2"/>
  <text x="400" y="64" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" letter-spacing="5" text-anchor="middle">PRIME DRAFT CHAMPION  ·  ${p.N}-MANAGER CUP</text>
  <text x="400" y="130" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${esc(p.champName.toUpperCase())}</text>
  <rect x="230" y="152" width="340" height="44" rx="12" fill="#D4AF37"/>
  <text x="400" y="181" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">WON +${p.champCoins} PITCH COINS</text>
  <text x="400" y="232" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="middle">RUNNER-UP: ${esc(p.runnerName.toUpperCase())} (+${p.runnerCoins} COINS)</text>
  <text x="400" y="264" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="700" text-anchor="middle">${esc(sqStr.slice(0, 96))}</text>
  ${box(40, "ORANGE CAP", p.orange.name, `${p.orange.r} RUNS (${p.orange.mgr.slice(0, 10)})`, "#FB923C")}
  ${box(286, "PURPLE CAP", p.purple.name, `${p.purple.w} WKTS (${p.purple.mgr.slice(0, 10)})`, "#C084FC")}
  ${box(532, "BEST VALUE PICK", p.bestVal.name, `${p.bestVal.price} CR · ${p.bestVal.r}R / ${p.bestVal.w}W`, "#34D399")}
</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440"><rect width="800" height="440" fill="#07080C"/></svg>`;
                                                                                             }
                                                                                                                                                   
