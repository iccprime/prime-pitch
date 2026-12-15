import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { PDRAFT_ALL, getDraftPlayer } from "./pdraft_pool.js";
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

const PITCHES = {
  green:    { key: "green",    name: "Green Seam",    ico: "🟢", paceE: -0.55, paceW: 1.18, spinE: 0.25,  spinW: 0.90, batSr: 0.96 },
  dusty:    { key: "dusty",    name: "Dusty Turner",  ico: "🟤", paceE: 0.25,  paceW: 0.92, spinE: -0.65, spinW: 1.24, batSr: 0.94 },
  flat:     { key: "flat",     name: "Flat Road",     ico: "🟡", paceE: 0.65,  paceW: 0.82, spinE: 0.55,  spinW: 0.84, batSr: 1.10 },
  sporting: { key: "sporting", name: "Sporting Turf", ico: "⚪", paceE: 0.0,   paceW: 1.02, spinE: 0.0,   spinW: 1.02, batSr: 1.01 },
  slow:     { key: "slow",     name: "Slow & Low",    ico: "🔵", paceE: -0.15, paceW: 1.04, spinE: -0.45, spinW: 1.14, batSr: 0.92 }
};
const PITCH_KEYS = Object.keys(PITCHES);

const STAGES = [
  { key: "BAT",  label: "BATTERS POOL",      short: "BAT",  req: 2, ico: "🏏" },
  { key: "BWL",  label: "BOWLERS POOL",      short: "BWL",  req: 2, ico: "⚾" },
  { key: "AR",   label: "ALL-ROUNDERS POOL", short: "AR",   req: 1, ico: "⚡" },
  { key: "WK",   label: "WICKETKEEPERS",     short: "WK",   req: 1, ico: "🧤" },
  { key: "FLEX", label: "WILDCARD #7 POOL",  short: "FLEX", req: 1, ico: "🌟" }
];

const PURSE_START = 100;
const SQUAD_SIZE = 7;
const MIN_BID = 2;
const LOT_MS = 15000;
const TIE_MS = 10000;
const CAP_MS = 20000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const shortName = (n, max = 16) => {
  const parts = String(n || "").trim().split(/\s+/);
  const s = parts.length > 1 ? `${parts[0][0]} ${parts.slice(1).join(" ")}` : parts[0];
  return s.slice(0, max);
};
const fmtOv = (b) => `${Math.floor(b / 6)}.${b % 6}`;
const shuffle = (arr) => {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};

function makeMgr(uid, name) {
  return { uid, name, purse: PURSE_START, squad: [], prices: {}, counts: { BAT: 0, BWL: 0, AR: 0, WK: 0, FLEX: 0 }, capId: null };
}

function maxBidFor(s, mgr) {
  const remAfter = Math.max(0, SQUAD_SIZE - mgr.squad.length - 1);
  return Math.max(0, mgr.purse - remAfter * MIN_BID);
}

function eligibleInPool(s) {
  const st = STAGES[s.stageIdx];
  if (!st) return [];
  return s.managers.filter((m) => m.squad.length < SQUAD_SIZE && (m.counts[st.key] || 0) < st.req);
}

function buildStagePools() {
  const rankPool = (role) => {
    const list = role === "FLEX" ? PDRAFT_ALL : PDRAFT_ALL.filter((p) => p.role === role);
    const top = shuffle(list.filter((p) => p.isLegend || p.tier === 1));
    const rest = shuffle(list.filter((p) => !p.isLegend && p.tier !== 1));
    return [...top, ...rest].map((p) => p.id);
  };
  return { BAT: rankPool("BAT"), BWL: rankPool("BWL"), AR: rankPool("AR"), WK: rankPool("WK"), FLEX: rankPool("FLEX") };
}

async function mutateCup(env, cupId, fn) {
  for (let i = 0; i < 4; i++) {
    const row = await env.DB.prepare("SELECT state_json, updated_at FROM pdraft_cups WHERE id = ?").bind(cupId).first();
    if (!row) return { err: "This auction has ended!" };
    const s = JSON.parse(row.state_json);
    const out = fn(s);
    if (out?.abort) return out;
    const lock = await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ? AND updated_at = ?")
      .bind(JSON.stringify(s), Date.now(), cupId, row.updated_at).run();
    if (lock.meta?.changes) return { ok: true, s, out };
  }
  return { err: "Busy — tap again!" };
}

function lobbyKb(s) {
  return {
    inline_keyboard: [
      [{ text: `⚔️ Join Auction (${s.managers.length}/10)`, callback_data: `pd:join:${s.id}` }],
      [{ text: "🔨 Start 7-Player Auction", callback_data: `pd:start:${s.id}` }, { text: "❌ Cancel", callback_data: `pd:cancel:${s.id}` }]
    ]
  };
}

function lobbyCaption(s) {
  const p = PITCHES[s.pitch];
  return (
    `🔨  <b>PRIME DRAFT  ·  GC BLIND-BID AUCTION</b>\n\n` +
    `💰  <b>Purse:</b> 100 Cr   ·   🏏  <b>7 Players (10 Overs)</b>\n` +
    `${p.ico}  <b>Pitch:</b> ${p.name}   ·   👥  <b>Managers:</b> ${s.managers.length}/10\n\n` +
    `<i>Bid secretly right here in GC (no DM needed!) · 15s Auto-Gavel · 2 BAT, 2 BWL, 1 AR, 1 WK, 1 Flex.</i>`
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
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ A Prime Draft Auction is already live! Use /pdraftlive or /endpdraft." });
  }
  if (ex) await env.DB.prepare("DELETE FROM pdraft_cups WHERE chat_id = ?").bind(chatId).run();

  const id = randId();
  const state = {
    id, chatId, phase: "lobby", pitch: PITCH_KEYS[Math.floor(Math.random() * PITCH_KEYS.length)],
    hostId: userId, hostName: name, gcMsgId: null,
    pools: null, stageIdx: 0, lotNum: 0, curPid: null, soldIds: [],
    bids: {}, tie: null, lotToken: "", lotTs: 0, lastSold: null,
    managers: [makeMgr(userId, name)], groups: [], finalMatch: null, podium: null
  };
  await env.DB.prepare("INSERT OR REPLACE INTO pdraft_cups (id, chat_id, state_json, updated_at) VALUES (?, ?, ?, ?)")
    .bind(id, chatId, JSON.stringify(state), Date.now()).run();

  const cap = lobbyCaption(state);
  const sent = await sendCardPhoto(env, chatId, cardPngUrl(origin, `/img/pdraft?v=lobby&id=${id}&t=${Date.now()}`), cap, lobbyKb(state), cap, replyToId);
  if (sent?.result?.message_id) {
    state.gcMsgId = sent.result.message_id;
    await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(state), Date.now(), id).run();
  }
}

export async function handleDraftDeepLinkJoin(env, origin, userId, name, cupId) {
  return tg(env, "sendMessage", { chat_id: userId, parse_mode: "HTML", text: "⚡ <b>DM Ready!</b> Prime Draft bidding now runs directly inside the Group Chat — your private match scorecards will arrive here!" });
}

export async function showPrimeDraftStatus(env, origin, chatId) {
  await ensurePdSchema(env);
  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Prime Draft Auction. Type /pdraft to start!" });
  const s = JSON.parse(row.state_json);
  s.gcMsgId = null;
  if (s.phase === "lobby") await refreshGcCard(env, origin, s, `/img/pdraft?v=lobby&id=${s.id}&t=${Date.now()}`, lobbyCaption(s), lobbyKb(s));
  else if (s.phase === "auction") await refreshGcCard(env, origin, s, `/img/pdraft?v=${s.tie ? "tie" : "lot"}&id=${s.id}&t=${Date.now()}`, s.tie ? gcTieCaption(s) : gcLotCaption(s), s.tie ? gcTieKb(s) : gcLotKb(s));
  else if (s.phase === "captain") await refreshGcCard(env, origin, s, `/img/pdraft?v=captrk&id=${s.id}&t=${Date.now()}`, capCaption(s), capKb(s));
  else return tg(env, "sendMessage", { chat_id: chatId, text: "🏟️ Tournament matches are simulating right now!" });
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
}

export async function endPrimeDraft(env, chatId, name) {
  await ensurePdSchema(env);
  const row = await env.DB.prepare("SELECT * FROM pdraft_cups WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Prime Draft Auction." });
  await env.DB.prepare("DELETE FROM pdraft_cups WHERE chat_id = ?").bind(chatId).run();
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🏳️ Prime Draft Auction closed by <b>${esc(name)}</b>.` });
  }
      function scheduleTimer(env, origin, ctx, cupId, token, delayMs, mode) {
  if (!ctx || typeof ctx.waitUntil !== "function") return;
  ctx.waitUntil((async () => {
    await sleep(delayMs);
    try {
      const row = await env.DB.prepare("SELECT state_json, updated_at FROM pdraft_cups WHERE id = ?").bind(cupId).first();
      if (!row) return;
      const s = JSON.parse(row.state_json);
      if (s.lotToken !== token) return;
      const lock = await env.DB.prepare("UPDATE pdraft_cups SET updated_at = ? WHERE id = ? AND updated_at = ?").bind(Date.now(), cupId, row.updated_at).run();
      if (!lock.meta?.changes) return;
      if (mode === "lot") await resolveCurrentLot(env, origin, s, ctx);
      else if (mode === "tie") await resolveTieBreak(env, origin, s, ctx);
      else if (mode === "cap") await runTournament(env, origin, s);
    } catch {}
  })());
}

function purseTicker(s) {
  const st = STAGES[s.stageIdx];
  return s.managers.map((m) => {
    const done = st ? `${st.short} ${m.counts[st.key] || 0}/${st.req}` : `${m.squad.length}/7`;
    const mk = st && (m.counts[st.key] || 0) >= st.req ? "✅" : "•";
    return `${mk} <b>${esc(m.name.slice(0, 12))}</b>: ${m.purse} Cr  <i>(${done} · ${m.squad.length}/7)</i>`;
  }).join(s.managers.length <= 4 ? "\n" : "  |  ");
}

function gcLotCaption(s) {
  const st = STAGES[s.stageIdx], p = getDraftPlayer(s.curPid), elig = eligibleInPool(s);
  const badge = p.isLegend ? "👑 RETIRED LEGEND" : `🏏 IPL 2026 · ${p.nat}`;
  if (elig.length === 1) {
    return (
      `${st.ico}  <b>${st.label}  ·  SOLO FAST-TRACK</b>\n\n` +
      `⭐  <b>${esc(p.name.toUpperCase())}</b>  <i>(${badge})</i>\n` +
      `👤  <b>${esc(elig[0].name)}</b> — Sign for <b>2 Cr</b> or skip to next star!  <i>(15s auto-sign)</i>\n\n` +
      `${purseTicker(s)}`
    );
  }
  const sealed = elig.map((m) => `${esc(m.name.slice(0, 10))} ${s.bids[m.uid] !== undefined ? "✅" : "⏳"}`).join("  ·  ");
  return (
    `${st.ico}  <b>LOT #${s.lotNum}  ·  ${st.label}</b>  <i>(Need ${st.req} ${st.short})</i>\n\n` +
    `⭐  <b>${esc(p.name.toUpperCase())}</b>  <i>(${badge})</i>\n` +
    `🔒  <b>Sealed (${elig.filter((m) => s.bids[m.uid] !== undefined).length}/${elig.length}):</b>  ${sealed}\n\n` +
    `<i>Tap your secret bid below — 15s Auto-Gavel!</i>`
  );
}

function gcLotKb(s) {
  const elig = eligibleInPool(s), p = getDraftPlayer(s.curPid);
  if (elig.length === 1) {
    return {
      inline_keyboard: [
        [{ text: `✅ Sign ${p.name.split(" ").pop()} (2 Cr)`, callback_data: `pd:solo:${s.id}:${s.lotToken}:buy` }, { text: "⏭️ Next Star", callback_data: `pd:solo:${s.id}:${s.lotToken}:skip` }],
        [{ text: "📋 My Purse & Squad", callback_data: `pd:me:${s.id}` }]
      ]
    };
  }
  const topMax = Math.max(MIN_BID, ...elig.map((m) => maxBidFor(s, m)));
  const amts = [2, 5, 8, 12, 16, 20, 25, 30, 35].filter((x) => x <= topMax);
  if (!amts.length) amts.push(MIN_BID);
  const rows = [];
  for (let i = 0; i < amts.length; i += 3) {
    rows.push(amts.slice(i, i + 3).map((a) => ({ text: `🪙 ${a} Cr`, callback_data: `pd:bid:${s.id}:${s.lotToken}:${a}` })));
  }
  rows.push([{ text: "⏭️ Pass", callback_data: `pd:bid:${s.id}:${s.lotToken}:0` }, { text: "📋 My Purse & Squad", callback_data: `pd:me:${s.id}` }]);
  rows.push([{ text: "⏱️ Force Gavel (15s)", callback_data: `pd:gavel:${s.id}:${s.lotToken}` }]);
  return { inline_keyboard: rows };
}

function gcTieCaption(s) {
  const p = getDraftPlayer(s.curPid), t = s.tie;
  const names = t.uids.map((id) => {
    const m = s.managers.find((x) => x.uid === id);
    return `${esc(m?.name || "")} ${t.bids[id] !== undefined ? "✅" : "🔥"}`;
  }).join("  vs  ");
  return (
    `🔥  <b>BIDDING WAR!  TIED AT ${t.base} CR</b>\n\n` +
    `⭐  <b>${esc(p.name.toUpperCase())}</b>\n` +
    `⚔️  ${names}\n\n` +
    `<i>Tied managers only: raise bid or drop out! (10s auto-hammer · fastest tap breaks deadlock)</i>`
  );
}

function gcTieKb(s) {
  const b = s.tie.base;
  return {
    inline_keyboard: [
      [
        { text: `🔥 ${b + 2} Cr`, callback_data: `pd:tbid:${s.id}:${s.lotToken}:${b + 2}` },
        { text: `🔥 ${b + 5} Cr`, callback_data: `pd:tbid:${s.id}:${s.lotToken}:${b + 5}` },
        { text: `🔥 ${b + 8} Cr`, callback_data: `pd:tbid:${s.id}:${s.lotToken}:${b + 8}` }
      ],
      [{ text: "🏳️ Drop Out", callback_data: `pd:tbid:${s.id}:${s.lotToken}:0` }, { text: "📋 My Purse", callback_data: `pd:me:${s.id}` }]
    ]
  };
}

function popNextPlayer(s) {
  const st = STAGES[s.stageIdx];
  const pool = s.pools[st.key] || [];
  const sold = new Set(s.soldIds);
  while (pool.length) {
    const id = pool.shift();
    if (!sold.has(id)) return id;
  }
  // Recycle unsold stars from this role if everyone skipped too many
  const fresh = PDRAFT_ALL.filter((p) => !sold.has(p.id) && (st.key === "FLEX" || p.role === st.key)).map((p) => p.id);
  if (fresh.length) { s.pools[st.key] = shuffle(fresh); return s.pools[st.key].shift(); }
  return null;
}

async function broadcastCurrentLot(env, origin, s, ctx) {
  while (s.stageIdx < STAGES.length && eligibleInPool(s).length === 0) s.stageIdx++;
  if (s.stageIdx >= STAGES.length) return startCaptainPhase(env, origin, s, ctx);

  const pid = popNextPlayer(s);
  if (!pid) { s.stageIdx++; return broadcastCurrentLot(env, origin, s, ctx); }

  s.curPid = pid; s.lotNum++; s.bids = {}; s.tie = null;
  s.lotToken = randId(); s.lotTs = Date.now();
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  await refreshGcCard(env, origin, s, `/img/pdraft?v=lot&id=${s.id}&t=${Date.now()}`, gcLotCaption(s), gcLotKb(s));
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
  scheduleTimer(env, origin, ctx, s.id, s.lotToken, LOT_MS, "lot");
}

async function finalizeSale(env, origin, s, ctx, winnerUid, price, entries, tieNote = "") {
  const st = STAGES[s.stageIdx], p = getDraftPlayer(s.curPid);
  if (winnerUid) {
    const wm = s.managers.find((m) => m.uid === winnerUid);
    wm.squad.push(p.id);
    wm.prices[p.id] = price;
    wm.counts[st.key] = (wm.counts[st.key] || 0) + 1;
    wm.purse = Math.max(0, wm.purse - price);
    s.soldIds.push(p.id);
    s.lastSold = { id: p.id, sold: true, winnerName: wm.name, price, entries, tieNote };
  } else {
    s.lastSold = { id: p.id, sold: false, winnerName: "UNSOLD", price: 0, entries, tieNote: "" };
  }
  s.tie = null; s.lotToken = randId();
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  const rev = entries.map((e) => e.amt > 0 ? `${e.uid === winnerUid ? "🏆" : "•"} <b>${esc(e.name)}</b>: ${e.amt}Cr` : `• ${esc(e.name)}: <i>Pass</i>`).join("  |  ");
  const nextPoolMsg = eligibleInPool(s).length === 0 && s.stageIdx + 1 < STAGES.length ? `\n\n⚡ <b>${STAGES[s.stageIdx].label} COMPLETE!</b> Advancing to <b>${STAGES[s.stageIdx + 1].label}</b>...` : "";
  const cap = s.lastSold.sold
    ? `🔨  <b>SOLD!  ·  ${esc(p.name.toUpperCase())}</b>\n\n🏆  <b>${esc(s.lastSold.winnerName)}</b> wins for <b>${price} Cr</b>!${tieNote ? `  <i>(${esc(tieNote)})</i>` : ""}\n<i>Bids:</i> ${rev}\n\n💰  <b>LIVE PURSES</b>\n${purseTicker(s)}${nextPoolMsg}`
    : `🔨  <b>UNSOLD  ·  ${esc(p.name.toUpperCase())}</b>\n\n<i>All managers passed — next star walking out!</i>`;

  await refreshGcCard(env, origin, s, `/img/pdraft?v=sold&id=${s.id}&t=${Date.now()}`, cap, { inline_keyboard: [] });
  await sleep(s.lastSold.sold ? 2400 : 1400);
  return broadcastCurrentLot(env, origin, s, ctx);
}

async function resolveCurrentLot(env, origin, s, ctx) {
  const elig = eligibleInPool(s);
  if (elig.length === 1) {
    const m = elig[0], cost = Math.min(m.purse, MIN_BID);
    return finalizeSale(env, origin, s, ctx, m.uid, cost, [{ uid: m.uid, name: m.name, amt: cost }]);
  }

  const entries = elig.map((m) => ({ uid: m.uid, name: m.name, amt: s.bids[m.uid]?.amt || 0, ts: s.bids[m.uid]?.ts || 9e15 }));
  const pos = entries.filter((e) => e.amt > 0).sort((a, b) => b.amt - a.amt || a.ts - b.ts);
  if (!pos.length) return finalizeSale(env, origin, s, ctx, null, 0, entries);

  const maxAmt = pos[0].amt;
  const leaders = pos.filter((e) => e.amt === maxAmt);
  if (leaders.length === 1) return finalizeSale(env, origin, s, ctx, leaders[0].uid, maxAmt, entries);

  // Check if at least one tied leader can afford to raise (+2 Cr)
  const canRaise = leaders.some((l) => maxBidFor(s, s.managers.find((m) => m.uid === l.uid)) >= maxAmt + 2);
  if (!canRaise) {
    const diff = Math.max(0.1, (leaders[1].ts - leaders[0].ts) / 1000).toFixed(1);
    return finalizeSale(env, origin, s, ctx, leaders[0].uid, maxAmt, entries, `Fastest tap by ${diff}s`);
  }

  s.tie = { base: maxAmt, uids: leaders.map((l) => l.uid), origTs: Object.fromEntries(leaders.map((l) => [l.uid, l.ts])), bids: {} };
  s.lotToken = randId(); s.lotTs = Date.now();
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  await refreshGcCard(env, origin, s, `/img/pdraft?v=tie&id=${s.id}&t=${Date.now()}`, gcTieCaption(s), gcTieKb(s));
  scheduleTimer(env, origin, ctx, s.id, s.lotToken, TIE_MS, "tie");
}

async function resolveTieBreak(env, origin, s, ctx) {
  const t = s.tie;
  if (!t) return;
  const entries = t.uids.map((uid) => {
    const m = s.managers.find((x) => x.uid === uid), tb = t.bids[uid];
    const amt = tb === undefined ? t.base : tb.amt;
    const ts = tb === undefined ? (t.origTs[uid] || 9e15) : tb.ts;
    return { uid, name: m?.name || "", amt, ts };
  });
  const active = entries.filter((e) => e.amt > 0).sort((a, b) => b.amt - a.amt || a.ts - b.ts);
  if (!active.length) {
    const fallback = t.uids.map((uid) => ({ uid, name: s.managers.find((x) => x.uid === uid)?.name || "", amt: t.base, ts: t.origTs[uid] || 9e15 })).sort((a, b) => a.ts - b.ts);
    return finalizeSale(env, origin, s, ctx, fallback[0].uid, t.base, fallback, "Won Sudden-Death");
  }
  const tiedTop = active.filter((e) => e.amt === active[0].amt);
  const note = tiedTop.length > 1 ? `Fastest tap by ${Math.max(0.1, (tiedTop[1].ts - tiedTop[0].ts) / 1000).toFixed(1)}s` : "Won Bidding War!";
  return finalizeSale(env, origin, s, ctx, active[0].uid, active[0].amt, entries, note);
}

function capCaption(s) {
  const ready = s.managers.filter((m) => m.capId).length;
  return (
    `👑  <b>AUCTION COMPLETE  ·  CAPTAIN LOCK (${ready}/${s.managers.length})</b>\n\n` +
    `Tap <b>📋 My #1–#7 Squad</b> to see your numbers, then tap your Captain slot below!\n` +
    `<i>20s Auto-Start — unpicked captains default to your costliest star.</i>`
  );
}

function capKb(s) {
  return {
    inline_keyboard: [
      [{ text: "📋 Check My #1–#7 Squad", callback_data: `pd:me:${s.id}` }],
      [1, 2, 3, 4].map((n) => ({ text: `👑 #${n}`, callback_data: `pd:cap:${s.id}:${n - 1}` })),
      [5, 6, 7].map((n) => ({ text: `👑 #${n}`, callback_data: `pd:cap:${s.id}:${n - 1}` })),
      [{ text: "⚡ Auto-Pick My Best (C)", callback_data: `pd:cap:${s.id}:auto` }]
    ]
  };
}

async function startCaptainPhase(env, origin, s, ctx) {
  s.phase = "captain"; s.lotToken = randId(); s.lotTs = Date.now();
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
  await refreshGcCard(env, origin, s, `/img/pdraft?v=captrk&id=${s.id}&t=${Date.now()}`, capCaption(s), capKb(s));
  scheduleTimer(env, origin, ctx, s.id, s.lotToken, CAP_MS, "cap");
                                                                            }
    function buildBattingOrder(mgr) {
  const list = mgr.squad.map(getDraftPlayer).filter(Boolean).map((p) => ({
    ...p, paid: mgr.prices[p.id] || 2, isCap: p.id === mgr.capId,
    r: 0, b: 0, f4: 0, f6: 0, out: false, how: "not out", bB: 0, bR: 0, bW: 0, dots: 0
  }));
  const rank = (p) => {
    const rt = (p.role === "WK" || p.role === "BAT") ? 0 : p.role === "AR" ? 1 : 2;
    const so = p.tag === "PP Blitz" ? 0 : p.tag === "Anchor" || p.tag === "Chase Master" ? 1 : p.tag === "360 Striker" || p.tag === "Spin Crusher" ? 2 : 3;
    return rt * 100 + so * 10 - (p.avg * 0.15 + p.sr * 0.05);
  };
  return list.sort((a, b) => rank(a) - rank(b));
}

function chooseBowler(lineup, ov, lastIdx, pitch) {
  const realB = lineup.map((p, i) => ({ p, i })).filter((x) => x.p.role === "BWL" || x.p.role === "AR");
  const pool = realB.length >= 2 ? realB : lineup.map((p, i) => ({ p, i }));
  const maxB = pool.length >= 4 ? 18 : 24;
  const avail = pool.filter((x) => x.p.bB < maxB && x.i !== lastIdx);
  const cands = avail.length ? avail : pool.filter((x) => x.i !== lastIdx);
  const sc = (p) => {
    let v = (11 - (p.econ || 10.6)) * 12 + (28 - (p.bsr || 28)) * 2.2 + (p.isCap ? 5 : 0) - (p.bB / 6) * 2.5 + Math.random() * 2;
    if (ov <= 2 && (p.tag === "Swing Ace" || p.tag === "Express Pace")) v += 8;
    else if (ov >= 7 && (p.tag === "Yorker King" || p.tag === "Death Ace")) v += 10;
    else if (p.style === "SPIN") v += 6;
    if (pitch.key === "dusty" && p.style === "SPIN") v += 8;
    if (pitch.key === "green" && p.style === "PACE") v += 8;
    return v;
  };
  return cands.sort((a, b) => sc(b.p) - sc(a.p))[0].i;
}

function simInnings(batOrder, bwlOrder, pitch, ovLim, maxW, target = null) {
  let runs = 0, wkts = 0, balls = 0, sIdx = 0, nsIdx = 1, nextIdx = 2, lastBwl = -1;
  for (let ov = 0; ov < ovLim; ov++) {
    if (wkts >= maxW || (target && runs >= target)) break;
    const bIdx = chooseBowler(bwlOrder, ov, lastBwl, pitch); lastBwl = bIdx;
    const bwl = bwlOrder[bIdx];
    for (let ball = 0; ball < 6; ball++) {
      if (wkts >= maxW || (target && runs >= target)) break;
      const bat = batOrder[sIdx]; bat.b++; bwl.bB++; balls++;
      const bEcon = (bwl.econ || 10.6) + (bwl.style === "SPIN" ? pitch.spinE : pitch.paceE) + (bwl.isCap ? -0.35 : 0);
      const bBsr = (bwl.bsr || 28) / (bwl.style === "SPIN" ? pitch.spinW : pitch.paceW) / (bwl.isCap ? 1.07 : 1);
      let eSr = (bat.sr || 115) * pitch.batSr * (bat.isCap ? 1.06 : 1);
      let eAvg = (bat.avg || 18) * (bat.isCap ? 1.12 : 1);
      if (ov <= 2 && bat.tag === "PP Blitz") eSr *= 1.12;
      if (ov >= ovLim - 3 && bat.tag === "Finisher") { eSr *= 1.14; eAvg *= 1.12; }
      if (target && bat.tag === "Chase Master") { eSr *= 1.06; eAvg *= 1.18; }
      if (bwl.style === "SPIN" && bat.tag === "Spin Crusher") eSr *= 1.14;
      let bEdge = 1.0;
      if (ov <= 2 && bwl.tag === "Swing Ace") bEdge *= 1.14;
      if (ov >= ovLim - 3 && (bwl.tag === "Yorker King" || bwl.tag === "Death Ace")) bEdge *= 1.18;
      if (bwl.tag === "Mystery Spin" || bwl.tag === "Middle Squeeze") bEdge *= 1.10;
      const settle = bat.b <= 3 ? 0.90 : bat.r >= 15 ? 1.07 : 1.0;
      let aggr = 1.0;
      if (target) {
        const rrr = ((target - runs) / Math.max(1, ovLim * 6 - balls + 1)) * 6;
        if (rrr > 13) aggr = 1.18; else if (rrr > 10.5) aggr = 1.08; else if (rrr < 7.5) aggr = 0.88;
      } else if (ov >= ovLim - 2) aggr = 1.14;
      const wProb = Math.max(0.025, Math.min(0.24, (((eSr / 100) / Math.max(8, eAvg)) * 0.52 + (1 / Math.max(10, bBsr)) * bEdge * 0.48) * (aggr > 1 ? 1 + (aggr - 1) * 1.45 : 0.92) * (bat.b <= 3 ? 1.12 : 1)));
      if (Math.random() < wProb) {
        wkts++; bat.out = true; bwl.bW++; bwl.dots++;
        const m = bwl.style === "SPIN" ? [`b ${shortName(bwl.name, 10)}`, `st WK b ${shortName(bwl.name, 10)}`, `lbw b ${shortName(bwl.name, 10)}`] : [`b ${shortName(bwl.name, 10)}`, `c deep b ${shortName(bwl.name, 10)}`, `lbw b ${shortName(bwl.name, 10)}`];
        bat.how = m[Math.floor(Math.random() * m.length)];
        if (wkts < maxW) sIdx = nextIdx++;
      } else {
        const rpb = ((eSr / 100) * 0.56 + (bEcon / 6) * 0.44) * settle * aggr / (bEdge > 1 ? 1.06 : 1);
        const p6 = Math.min(0.23, Math.max(0.02, (rpb - 0.85) * 0.145)), p4 = Math.min(0.26, Math.max(0.06, (rpb - 0.55) * 0.19));
        const p2 = 0.11, p1 = Math.max(0.25, Math.min(0.45, 0.36 + (rpb - 1.3) * 0.06)), roll = Math.random();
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

function simulateMatch(mA, mB, pitch, isKO = false) {
  const [first, second] = Math.random() < 0.5 ? [mA, mB] : [mB, mA];
  const inn1 = simInnings(buildBattingOrder(first), buildBattingOrder(second), pitch, 10, 6, null);
  const inn2 = simInnings(buildBattingOrder(second), buildBattingOrder(first), pitch, 10, 6, inn1.runs + 1);
  let winner = null, loser = null, margin = "";
  if (inn2.runs > inn1.runs) { winner = second; loser = first; margin = `${second.name} won by ${6 - inn2.wkts} wkt${6 - inn2.wkts === 1 ? "" : "s"}`; }
  else if (inn1.runs > inn2.runs) { winner = first; loser = second; margin = `${first.name} won by ${inn1.runs - inn2.runs} run${inn1.runs - inn2.runs === 1 ? "" : "s"}`; }
  else if (isKO) {
    const so1 = simInnings(buildBattingOrder(second), buildBattingOrder(first), pitch, 1, 2, null);
    const so2 = simInnings(buildBattingOrder(first), buildBattingOrder(second), pitch, 1, 2, so1.runs + 1);
    winner = so2.runs >= so1.runs ? first : second; loser = winner === first ? second : first;
    margin = `${winner.name} won Super Over (${so2.runs}/${so2.wkts} vs ${so1.runs}/${so1.wkts})`;
  } else margin = "Match Tied";

  const imp = new Map();
  const add = (p, mgr, v) => { const k = `${mgr}:${p.id}`, c = imp.get(k) || { name: p.name, mgr, r: 0, w: 0, bR: 0, imp: 0 }; c.r += p.r; c.w += p.bW; c.bR += p.bR; c.imp += v; imp.set(k, c); };
  for (const p of inn1.bats) add(p, first.name, p.r + p.f6 * 2);
  for (const p of inn1.bwls) if (p.bB > 0) add(p, second.name, p.bW * 24 + p.dots * 1.5 - (p.bR / p.bB) * 3);
  for (const p of inn2.bats) add(p, second.name, p.r + p.f6 * 2);
  for (const p of inn2.bwls) if (p.bB > 0) add(p, first.name, p.bW * 24 + p.dots * 1.5 - (p.bR / p.bB) * 3);
  const potm = [...imp.values()].sort((a, b) => b.imp - a.imp)[0];
  return {
    t1: { uid: first.uid, name: first.name, runs: inn1.runs, wkts: inn1.wkts, balls: inn1.balls, ovNrr: Math.max(0.1, inn1.wkts >= 6 ? 10 : inn1.balls / 6), bats: inn1.bats, bwls: inn2.bwls },
    t2: { uid: second.uid, name: second.name, runs: inn2.runs, wkts: inn2.wkts, balls: inn2.balls, ovNrr: Math.max(0.1, inn2.wkts >= 6 ? 10 : inn2.balls / 6), bats: inn2.bats, bwls: inn1.bwls },
    winnerUid: winner?.uid || null, loserUid: loser?.uid || null, margin, potm
  };
}

function posReward(pos, N) {
  if (pos === 1) return 80 + N * 25;
  if (pos === 2) return 45 + N * 15;
  if (pos === 3) return 35 + N * 10;
  if (pos === 4) return 30 + N * 8;
  if (pos <= 6)  return 25 + N * 5;
  if (pos <= 8)  return 20 + N * 4;
  return 10 + N * 3;
}

function formatDmScorecard(stage, pitch, m) {
  const innTxt = (team, opp) => {
    const bl = team.bats.filter((p) => p.b > 0).map((p) => `• <b>${esc(p.name)}${p.isCap ? " (C)" : ""}</b> — <b>${p.r}${p.out ? "" : "*"}</b>(${p.b})  <i>SR ${Math.round((p.r / p.b) * 100)} · ${p.f4}×4, ${p.f6}×6 · ${esc(p.how)}</i>`).join("\n");
    const wl = opp.bwls.filter((p) => p.bB > 0).map((p) => `• <b>${esc(p.name)}</b> — <b>${p.bW}/${p.bR}</b>  <i>(${fmtOv(p.bB)} ov · Econ ${((p.bR / p.bB) * 6).toFixed(2)})</i>`).join("\n");
    return `🏏  <b>${esc(team.name)}:  ${team.runs}/${team.wkts}</b>  <i>(${fmtOv(team.balls)}/10 ov)</i>\n${bl}\n\n⚾  <b>${esc(opp.name)} Bowling</b>\n${wl}`;
  };
  return `🏟️  <b>PRIME DRAFT  ·  ${esc(stage)}</b>\n${pitch.ico}  <i>${pitch.name}</i>   ·   🏆  <b>${esc(m.margin)}</b>\n\n${innTxt(m.t1, m.t2)}\n\n───────────────\n\n${innTxt(m.t2, m.t1)}\n\n🏅  <b>POTM:</b>  <b>${esc(m.potm.name)}</b> (${m.potm.r}r · ${m.potm.w}/${m.potm.bR})`;
}

async function runTournament(env, origin, s) {
  const pitch = PITCHES[s.pitch];
  for (const m of s.managers) if (!m.capId || !m.squad.includes(m.capId)) m.capId = [...m.squad].sort((a, b) => (m.prices[b] || 0) - (m.prices[a] || 0))[0];
  s.phase = "simming"; s.lotToken = randId();
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  const batT = new Map(), bwlT = new Map(), valT = new Map(), winsMap = new Map(), sfLosers = new Set(), tblRowMap = new Map();
  const track = (res) => {
    if (res.winnerUid) winsMap.set(res.winnerUid, (winsMap.get(res.winnerUid) || 0) + 1);
    const eb = (bats, mn, uid) => { for (const p of bats) if (p.b > 0) { const k = `${uid}:${p.id}`, c = batT.get(k) || { uid, name: p.name, mgr: mn, r: 0 }; c.r += p.r; batT.set(k, c); const v = valT.get(k) || { uid, name: p.name, mgr: mn, paid: p.paid || 2, sc: 0, r: 0, w: 0 }; v.r += p.r; v.sc += p.r; valT.set(k, v); } };
    const ew = (bwls, mn, uid) => { for (const p of bwls) if (p.bB > 0) { const k = `${uid}:${p.id}`, c = bwlT.get(k) || { uid, name: p.name, mgr: mn, w: 0, r: 0 }; c.w += p.bW; c.r += p.bR; bwlT.set(k, c); const v = valT.get(k) || { uid, name: p.name, mgr: mn, paid: p.paid || 2, sc: 0, r: 0, w: 0 }; v.w += p.bW; v.sc += p.bW * 24; valT.set(k, v); } };
    eb(res.t1.bats, res.t1.name, res.t1.uid); ew(res.t2.bwls, res.t2.name, res.t2.uid);
    eb(res.t2.bats, res.t2.name, res.t2.uid); ew(res.t1.bwls, res.t1.name, res.t1.uid);
  };
  const dm = async (st, r) => {
    const t = formatDmScorecard(st, pitch, r);
    await Promise.all([tg(env, "sendMessage", { chat_id: r.t1.uid, parse_mode: "HTML", text: t }).catch(() => {}), tg(env, "sendMessage", { chat_id: r.t2.uid, parse_mode: "HTML", text: t }).catch(() => {})]);
  };

  const byId = new Map(s.managers.map((m) => [m.uid, m])), N = s.managers.length;
  let finA, finB;

  if (N === 2) { finA = s.managers[0]; finB = s.managers[1]; }
  else {
    const sh = shuffle(s.managers);
    const gl = N <= 4 ? [{ name: "LEAGUE TABLE", members: sh }] : [{ name: "GROUP A", members: sh.slice(0, Math.ceil(N / 2)) }, { name: "GROUP B", members: sh.slice(Math.ceil(N / 2)) }];
    const tbls = gl.map((g) => ({ name: g.name, rows: g.members.map((m) => ({ uid: m.uid, name: m.name, p: 0, w: 0, l: 0, pts: 0, rf: 0, of: 0, ra: 0, oa: 0, nrr: 0 })) }));
    const fix = [];
    gl.forEach((g, gi) => { for (let i = 0; i < g.members.length; i++) for (let j = i + 1; j < g.members.length; j++) fix.push({ gi, a: g.members[i], b: g.members[j] }); });
    const cut = Math.ceil(fix.length / 2), rec = [];
    for (let i = 0; i < fix.length; i++) {
      const f = fix[i], res = simulateMatch(f.a, f.b, pitch, false);
      track(res); await dm(gl[f.gi].name, res);
      const tbl = tbls[f.gi], r1 = tbl.rows.find((x) => x.uid === res.t1.uid), r2 = tbl.rows.find((x) => x.uid === res.t2.uid);
      r1.p++; r2.p++; r1.rf += res.t1.runs; r1.of += res.t1.ovNrr; r1.ra += res.t2.runs; r1.oa += res.t2.ovNrr;
      r2.rf += res.t2.runs; r2.of += res.t2.ovNrr; r2.ra += res.t1.runs; r2.oa += res.t1.ovNrr;
      if (res.winnerUid === r1.uid) { r1.w++; r1.pts += 2; r2.l++; } else if (res.winnerUid === r2.uid) { r2.w++; r2.pts += 2; r1.l++; } else { r1.pts++; r2.pts++; }
      for (const r of [r1, r2]) { r.nrr = (r.rf / r.of) - (r.ra / r.oa); tblRowMap.set(r.uid, r); }
      tbl.rows.sort((a, b) => b.pts - a.pts || b.nrr - a.nrr);
      rec.push(`• ${esc(res.t1.name)} ${res.t1.runs}/${res.t1.wkts} vs ${esc(res.t2.name)} ${res.t2.runs}/${res.t2.wkts} — <b>${esc(res.margin)}</b>`);
      if (i + 1 === cut || i + 1 === fix.length) {
        s.groups = tbls;
        await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
        await refreshGcCard(env, origin, s, `/img/pdraft?v=table&id=${s.id}&t=${Date.now()}`, `📊  <b>GROUP STANDINGS</b>\n\n${rec.slice(-4).join("\n")}\n\n<i>Full scorecards delivered to players with bot DM active.</i>`, { inline_keyboard: [] });
        await sleep(2800);
      }
    }
    if (tbls.length === 1) { finA = byId.get(tbls[0].rows[0].uid); finB = byId.get(tbls[0].rows[1].uid); }
    else {
      const sf1 = simulateMatch(byId.get(tbls[0].rows[0].uid), byId.get(tbls[1].rows[1].uid), pitch, true);
      const sf2 = simulateMatch(byId.get(tbls[1].rows[0].uid), byId.get(tbls[0].rows[1].uid), pitch, true);
      track(sf1); track(sf2); sfLosers.add(sf1.loserUid); sfLosers.add(sf2.loserUid);
      await dm("SEMI-FINAL 1", sf1); await dm("SEMI-FINAL 2", sf2);
      finA = byId.get(sf1.winnerUid); finB = byId.get(sf2.winnerUid);
      await tg(env, "sendMessage", { chat_id: s.chatId, parse_mode: "HTML", text: `🔥  <b>SEMI-FINALS DECIDED!</b>\n\n1️⃣  <b>${esc(sf1.margin)}</b>\n2️⃣  <b>${esc(sf2.margin)}</b>` });
      await sleep(2600);
    }
  }

  s.finalPair = { a: finA, b: finB };
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
  const vsCap = `🏆  <b>PRIME DRAFT  ·  THE GRAND FINAL</b>\n\n⚔️  <b>${esc(finA.name)}</b>  VS  <b>${esc(finB.name)}</b>\n${pitch.ico}  <i>${pitch.name} · 10 Overs · Simulating live...</i>`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=vs&id=${s.id}&t=${Date.now()}`), vsCap, null, vsCap);
  await sleep(3200);

  const fRes = simulateMatch(finA, finB, pitch, true);
  track(fRes); s.finalMatch = fRes;
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();
  const fCap = `🏁  <b>GRAND FINAL SCORECARD</b>\n\n🏆  <b>${esc(fRes.margin)}</b>\n🏏  ${esc(fRes.t1.name)}: <b>${fRes.t1.runs}/${fRes.t1.wkts}</b> (${fmtOv(fRes.t1.balls)})  vs  ${esc(fRes.t2.name)}: <b>${fRes.t2.runs}/${fRes.t2.wkts}</b> (${fmtOv(fRes.t2.balls)})\n🏅  <b>Final POTM:</b> ${esc(fRes.potm.name)} (${fRes.potm.r}r · ${fRes.potm.w}/${fRes.potm.bR})`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=final&id=${s.id}&t=${Date.now()}`), fCap, null, fCap);
  await dm("GRAND FINAL", fRes);
  await sleep(3000);

  // Rank 1st -> Nth + Award Bonuses + Exploit-Proof Purse Cashback
  const champ = byId.get(fRes.winnerUid), runner = byId.get(fRes.loserUid);
  const others = s.managers.filter((m) => m.uid !== champ.uid && m.uid !== runner.uid).sort((a, b) => {
    const sfA = sfLosers.has(a.uid) ? 1 : 0, sfB = sfLosers.has(b.uid) ? 1 : 0;
    if (sfB !== sfA) return sfB - sfA;
    const ra = tblRowMap.get(a.uid) || { pts: 0, nrr: 0 }, rb = tblRowMap.get(b.uid) || { pts: 0, nrr: 0 };
    return rb.pts - ra.pts || rb.nrr - ra.nrr;
  });
  const ranked = [champ, runner, ...others];
  const orange = [...batT.values()].sort((a, b) => b.r - a.r)[0] || { uid: "", name: "—", mgr: "", r: 0 };
  const purple = [...bwlT.values()].sort((a, b) => b.w - a.w || a.r - b.r)[0] || { uid: "", name: "—", mgr: "", w: 0 };
  const bestVal = [...valT.values()].sort((a, b) => (b.sc / Math.max(2, b.paid)) - (a.sc / Math.max(2, a.paid)))[0] || { uid: "", name: "—", mgr: "", paid: 2, r: 0, w: 0 };

  const payouts = [];
  for (let i = 0; i < ranked.length; i++) {
    const m = ranked[i], pos = i + 1, base = posReward(pos, N);
    const wins = winsMap.get(m.uid) || 0;
    const cash = pos === 1 ? Math.min(40, m.purse * 2) : (wins >= 1 ? Math.min(25, m.purse) : 0);
    let award = 0;
    if (orange.uid === m.uid) award += 25;
    if (purple.uid === m.uid) award += 25;
    if (bestVal.uid === m.uid) award += 20;
    const total = base + cash + award;
    payouts.push({ pos, uid: m.uid, name: m.name, base, cash, award, total });
    try { await ensureClubUser(env, m.uid, m.name); await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(total, m.uid).run(); } catch {}
  }

  s.podium = { champName: champ.name, runnerName: runner.name, champTotal: payouts[0].total, runnerTotal: payouts[1].total, N, champSquad: champ.squad, champCap: champ.capId, orange, purple, bestVal, payouts };
  await env.DB.prepare("UPDATE pdraft_cups SET state_json = ?, updated_at = ? WHERE id = ?").bind(JSON.stringify(s), Date.now(), s.id).run();

  const medals = ["🥇", "🥈", "🥉"];
  const payLines = payouts.map((p) => {
    const ex = [p.cash ? `+${p.cash} Purse` : "", p.award ? `+${p.award} Award` : ""].filter(Boolean).join(" ");
    return `${medals[p.pos - 1] || `#${p.pos}`}  <b>${esc(p.name)}:</b>  <b>+${p.total} 🪙</b>  <i>(${p.base}${ex ? ` ${ex}` : ""})</i>`;
  }).join("\n");

  const pCap =
    `👑  <b>PRIME DRAFT CHAMPION:  ${esc(champ.name.toUpperCase())}!</b>\n\n` +
    `🪙  <b>FINAL STANDINGS &amp; PITCH COINS</b>\n${payLines}\n\n` +
    `🧡  <b>Orange Cap (+25 🪙):</b> ${esc(orange.name)} (${orange.r}r)\n` +
    `💜  <b>Purple Cap (+25 🪙):</b> ${esc(purple.name)} (${purple.w}w)\n` +
    `💎  <b>Steal of Auction (+20 🪙):</b> ${esc(bestVal.name)} (${bestVal.paid} Cr)`;
  await sendCardPhoto(env, s.chatId, cardPngUrl(origin, `/img/pdraft?v=podium&id=${s.id}&t=${Date.now()}`), pCap, null, pCap);
  await env.DB.prepare("DELETE FROM pdraft_cups WHERE id = ?").bind(s.id).run();
    }
    export async function handlePrimeDraftCallback(env, origin, cb, ctx = null) {
  await ensurePdSchema(env);
  const parts = (cb.data || "").split(":"), act = parts[1], cupId = parts[2];
  const uid = String(cb.from.id), name = cb.from.first_name || "Manager";
  const toast = (t, a = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: a });

  if (act === "me") {
    const row = await env.DB.prepare("SELECT state_json FROM pdraft_cups WHERE id = ?").bind(cupId).first();
    if (!row) return toast("Auction ended!", true);
    const s = JSON.parse(row.state_json), m = s.managers.find((x) => x.uid === uid);
    if (!m) return toast("You're not in this auction!", true);
    const c = m.counts;
    const sq = m.squad.map((id, i) => `${i + 1}.${shortName(getDraftPlayer(id)?.name || "", 9)}(${m.prices[id] || 2})`).join(" ") || "None yet";
    const info = `💰 Purse: ${m.purse}Cr | Max Bid: ${maxBidFor(s, m)}Cr\n📊 BAT ${c.BAT}/2 · BWL ${c.BWL}/2 · AR ${c.AR}/1 · WK ${c.WK}/1 · FLX ${c.FLEX}/1\n🏏 ${sq}`.slice(0, 198);
    return toast(info, true);
  }

  if (act === "cancel") {
    const row = await env.DB.prepare("SELECT state_json FROM pdraft_cups WHERE id = ?").bind(cupId).first();
    if (!row) return toast("Already ended!");
    const s = JSON.parse(row.state_json);
    if (uid !== s.hostId) return toast("Only the host can cancel!", true);
    await env.DB.prepare("DELETE FROM pdraft_cups WHERE id = ?").bind(cupId).run();
    await toast("Cancelled");
    if (s.gcMsgId) try { await tg(env, "deleteMessage", { chat_id: s.chatId, message_id: s.gcMsgId }); } catch {}
    return;
  }

  if (act === "join") {
    const res = await mutateCup(env, cupId, (s) => {
      if (s.phase !== "lobby") return { abort: true, err: "Auction already live!" };
      if (s.managers.some((m) => m.uid === uid)) return { abort: true, err: "Already seated!" };
      if (s.managers.length >= 10) return { abort: true, err: "Table full (10/10)!" };
      s.managers.push(makeMgr(uid, name));
    });
    if (res.err) return toast(res.err, true);
    await toast("✅ Joined! Bid directly in GC when Host starts.");
    return refreshGcCard(env, origin, res.s, `/img/pdraft?v=lobby&id=${cupId}&t=${Date.now()}`, lobbyCaption(res.s), lobbyKb(res.s));
  }

  if (act === "start") {
    const res = await mutateCup(env, cupId, (s) => {
      if (s.phase !== "lobby") return { abort: true, err: "Already live!" };
      if (uid !== s.hostId) return { abort: true, err: "Only the host can start!" };
      if (s.managers.length < 2) return { abort: true, err: "Need at least 2 managers!" };
      s.phase = "auction"; s.pools = buildStagePools(); s.stageIdx = 0; s.lotNum = 0;
    });
    if (res.err) return toast(res.err, true);
    await toast("🔨 Auction Live! Bid right here in GC!");
    return broadcastCurrentLot(env, origin, res.s, ctx);
  }

  if (act === "solo") {
    const tok = parts[3], choice = parts[4];
    const res = await mutateCup(env, cupId, (s) => {
      if (s.phase !== "auction" || s.lotToken !== tok) return { abort: true, err: "Lot moved on!" };
      const elig = eligibleInPool(s);
      if (elig.length !== 1 || elig[0].uid !== uid) return { abort: true, err: `Only ${elig[0]?.name || "the eligible manager"} can pick here!` };
      s.lotToken = randId();
    });
    if (res.err) return toast(res.err, true);
    if (choice === "skip") {
      await toast("⏭️ Next star!");
      return broadcastCurrentLot(env, origin, res.s, ctx);
    }
    const m = res.s.managers.find((x) => x.uid === uid), cost = Math.min(m.purse, MIN_BID);
    await toast(`✅ Signed for ${cost} Cr!`);
    return finalizeSale(env, origin, res.s, ctx, uid, cost, [{ uid, name: m.name, amt: cost }]);
  }

  if (act === "bid") {
    const tok = parts[3], amt = parseInt(parts[4], 10), now = Date.now();
    const res = await mutateCup(env, cupId, (s) => {
      if (s.phase !== "auction" || s.tie || s.lotToken !== tok) return { abort: true, err: "Bidding closed for this lot!" };
      const st = STAGES[s.stageIdx], m = s.managers.find((x) => x.uid === uid);
      if (!m) return { abort: true, err: "You're not in this auction!" };
      if ((m.counts[st.key] || 0) >= st.req) return { abort: true, err: `Your ${st.short} quota (${st.req}/${st.req}) is already full!` };
      if (s.bids[uid] !== undefined) return { abort: true, err: "Your secret bid is already sealed!" };
      const mx = maxBidFor(s, m);
      if (amt > mx) return { abort: true, err: `Max allowed bid is ${mx} Cr (${(SQUAD_SIZE - m.squad.length - 1) * 2} Cr reserved)!` };
      s.bids[uid] = { amt, ts: now };
      return { leftIfWon: m.purse - amt, allIn: eligibleInPool(s).every((x) => s.bids[x.uid] !== undefined) };
    });
    if (res.err) return toast(res.err, true);
    await toast(amt > 0 ? `🔒 Sealed ${amt} Cr! (Purse if won: ${res.out.leftIfWon} Cr)` : "⏭️ Passed this star!");
    if (res.out.allIn) return resolveCurrentLot(env, origin, res.s, ctx);
    return tg(env, "editMessageCaption", { chat_id: res.s.chatId, message_id: res.s.gcMsgId, parse_mode: "HTML", caption: gcLotCaption(res.s), reply_markup: gcLotKb(res.s) }).catch(() => {});
  }

  if (act === "tbid") {
    const tok = parts[3], amt = parseInt(parts[4], 10), now = Date.now();
    const res = await mutateCup(env, cupId, (s) => {
      if (s.phase !== "auction" || !s.tie || s.lotToken !== tok) return { abort: true, err: "Bidding war ended!" };
      if (!s.tie.uids.includes(uid)) return { abort: true, err: "Only tied managers can bid in Sudden-Death!" };
      if (s.tie.bids[uid] !== undefined) return { abort: true, err: "Sudden-Death bid locked!" };
      const m = s.managers.find((x) => x.uid === uid), mx = maxBidFor(s, m);
      if (amt > mx) return { abort: true, err: `Max allowed bid is ${mx} Cr!` };
      s.tie.bids[uid] = { amt, ts: now };
      return { allIn: s.tie.uids.every((id) => s.tie.bids[id] !== undefined) };
    });
    if (res.err) return toast(res.err, true);
    await toast(amt > 0 ? `🔥 Raised to ${amt} Cr!` : "🏳️ Dropped out!");
    if (res.out.allIn) return resolveTieBreak(env, origin, res.s, ctx);
    return tg(env, "editMessageCaption", { chat_id: res.s.chatId, message_id: res.s.gcMsgId, parse_mode: "HTML", caption: gcTieCaption(res.s), reply_markup: gcTieKb(res.s) }).catch(() => {});
  }

  if (act === "gavel") {
    const tok = parts[3];
    const res = await mutateCup(env, cupId, (s) => {
      if (s.phase !== "auction" || s.lotToken !== tok) return { abort: true, err: "Lot already resolved!" };
      const wait = (s.lotTs + LOT_MS) - Date.now();
      if (wait > 0) return { abort: true, err: `⏳ Auto-Gavel in ${Math.ceil(wait / 1000)}s!` };
    });
    if (res.err) return toast(res.err, true);
    await toast("🔨 Hammering gavel!");
    return res.s.tie ? resolveTieBreak(env, origin, res.s, ctx) : resolveCurrentLot(env, origin, res.s, ctx);
  }

  if (act === "cap") {
    const pick = parts[3];
    const res = await mutateCup(env, cupId, (s) => {
      if (s.phase !== "captain") return { abort: true, err: "Matches already started!" };
      const m = s.managers.find((x) => x.uid === uid);
      if (!m) return { abort: true, err: "Not in this cup!" };
      const pid = pick === "auto"
        ? [...m.squad].sort((a, b) => (m.prices[b] || 0) - (m.prices[a] || 0))[0]
        : m.squad[parseInt(pick, 10)];
      if (!pid) return { abort: true, err: "Invalid slot!" };
      m.capId = pid;
      return { cName: getDraftPlayer(pid)?.name || "Captain", allIn: s.managers.every((x) => x.capId) };
    });
    if (res.err) return toast(res.err, true);
    await toast(`👑 Captain locked: ${res.out.cName}!`);
    if (res.out.allIn) return runTournament(env, origin, res.s);
    return refreshGcCard(env, origin, res.s, `/img/pdraft?v=captrk&id=${cupId}&t=${Date.now()}`, capCaption(res.s), capKb(res.s));
  }
                                                                  }
      function avatarBox(img, name, x, y, size, col, cid) {
  const init = String(name || "?").split(/\s+/).map((w) => w[0]).slice(0, 2).join("").toUpperCase();
  if (img) {
    return `<clipPath id="${cid}"><rect x="${x}" y="${y}" width="${size}" height="${size}" rx="14"/></clipPath>` +
           `<image href="${img}" x="${x}" y="${y}" width="${size}" height="${size}" clip-path="url(#${cid})" preserveAspectRatio="xMidYMin slice"/>` +
           `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="14" fill="none" stroke="${col}" stroke-opacity="0.8" stroke-width="2"/>`;
  }
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="14" fill="#131724" stroke="${col}" stroke-opacity="0.7" stroke-width="2"/>` +
         `<text x="${x + size / 2}" y="${y + size / 2 + 14}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="${Math.round(size * 0.34)}" font-weight="900" text-anchor="middle">${esc(init)}</text>`;
}

function purseStripSvg(s, y) {
  const st = STAGES[s.stageIdx], list = s.managers.slice(0, 5), w = Math.floor(716 / Math.max(1, list.length)) - 8;
  return list.map((m, i) => {
    const x = 42 + i * (w + 8), done = st && (m.counts[st.key] || 0) >= st.req;
    const sub = st ? `${m.purse}CR · ${st.short} ${m.counts[st.key] || 0}/${st.req}` : `${m.purse}CR · ${m.squad.length}/7`;
    return `<rect x="${x}" y="${y}" width="${w}" height="52" rx="10" fill="#10131E" stroke="${done ? "#34D399" : "#D4AF37"}" stroke-opacity="0.5"/>` +
           `<text x="${x + w / 2}" y="${y + 21}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="middle">${esc(m.name.slice(0, 10).toUpperCase())}</text>` +
           `<text x="${x + w / 2}" y="${y + 41}" fill="${done ? "#34D399" : "#D4AF37"}" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="middle">${sub}</text>`;
  }).join("");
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
      const bx = 42 + (i % 2) * 366, by = 136 + Math.floor(i / 2) * 58, m = s.managers[i];
      slots += m
        ? `<rect x="${bx}" y="${by}" width="350" height="46" rx="10" fill="#111522" stroke="#D4AF37" stroke-opacity="0.65" stroke-width="1.4"/><text x="${bx + 18}" y="${by + 29}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">#${i + 1}</text><text x="${bx + 54}" y="${by + 29}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900">${esc(m.name.slice(0, 17).toUpperCase())}</text><text x="${bx + 332}" y="${by + 28}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">100 CR</text>`
        : `<rect x="${bx}" y="${by}" width="350" height="46" rx="10" fill="#0C0F18" stroke="#334155" stroke-opacity="0.45" stroke-dasharray="5,5"/><text x="${bx + 175}" y="${by + 28}" fill="#475569" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="middle">OPEN SEAT #${i + 1}</text>`;
    }
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#151926"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="460" fill="url(#bg)"/><rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.6" stroke-width="1.8"/><text x="42" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="4">PRIME DRAFT  ·  GC BLIND-BID AUCTION</text><text x="42" y="96" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900">7-PLAYER PRO CUP  (${s.managers.length}/10)</text><rect x="524" y="38" width="234" height="60" rx="12" fill="#111522" stroke="#38BDF8" stroke-opacity="0.55"/><text x="641" y="62" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" letter-spacing="2" text-anchor="middle">100 CR PURSE  ·  15S GAVEL</text><text x="641" y="86" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(pitch.name.toUpperCase())}</text><line x1="42" y1="116" x2="758" y2="116" stroke="#D4AF37" stroke-opacity="0.25"/>${slots}</svg>`;
  }

  if ((v === "lot" || v === "tie") && s.curPid) {
    const st = STAGES[s.stageIdx] || STAGES[0], p = getDraftPlayer(s.curPid), img = await fetchPlayerPhoto(p.name);
    const isTie = v === "tie" && s.tie, acc = isTie ? "#F43F5E" : (p.isLegend ? "#D4AF37" : "#38BDF8");
    const s1L = p.role === "BWL" ? "ECONOMY" : "BATTING AVG", s1V = p.role === "BWL" ? String(p.econ) : String(p.avg);
    const s2L = "STRIKE RATE", s2V = p.role === "BWL" ? `${p.bsr} B/W` : String(p.sr);
    const s3L = p.role === "AR" ? "BOWL ECON" : "SPECIALTY", s3V = p.role === "AR" ? String(p.econ) : p.tag.toUpperCase();
    const topLbl = isTie ? `SUDDEN-DEATH BIDDING WAR  ·  TIED AT ${s.tie.base} CR` : `LOT #${s.lotNum}  ·  ${st.label} (NEED ${st.req} ${st.short})`;
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="500" viewBox="0 0 800 500"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#171C2B"/><stop offset="100%" stop-color="#07080C"/></linearGradient><radialGradient id="gl" cx="22%" cy="44%" r="55%"><stop offset="0%" stop-color="${acc}" stop-opacity="0.3"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient></defs><rect width="800" height="500" fill="url(#bg)"/><rect width="800" height="500" fill="url(#gl)"/><rect x="16" y="16" width="768" height="468" rx="18" fill="none" stroke="${acc}" stroke-opacity="0.7" stroke-width="2"/><text x="42" y="56" fill="${acc}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">${esc(topLbl)}</text><text x="758" y="56" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">${esc(pitch.name.toUpperCase())}</text><line x1="42" y1="74" x2="758" y2="74" stroke="${acc}" stroke-opacity="0.28"/>${avatarBox(img, p.name, 46, 108, 224, acc, "lotp")}<rect x="296" y="108" width="218" height="30" rx="15" fill="${acc}" fill-opacity="0.18" stroke="${acc}" stroke-opacity="0.7"/><text x="405" y="128" fill="${acc}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="middle">${p.isLegend ? "★ RETIRED LEGEND" : `IPL 2026  ·  ${esc(p.nat)}`}</text><text x="296" y="188" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="38" font-weight="900">${esc(p.name.slice(0, 19).toUpperCase())}</text><text x="296" y="218" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="2">${p.role}${p.style ? `  ·  ${p.style}` : ""}  ·  ${esc(p.tag.toUpperCase())}</text><rect x="296" y="246" width="144" height="86" rx="12" fill="#10131E" stroke="${acc}" stroke-opacity="0.4"/><text x="368" y="274" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" text-anchor="middle">${s1L}</text><text x="368" y="314" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="28" font-weight="900" text-anchor="middle">${s1V}</text><rect x="454" y="246" width="144" height="86" rx="12" fill="#10131E" stroke="${acc}" stroke-opacity="0.4"/><text x="526" y="274" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" text-anchor="middle">${s2L}</text><text x="526" y="314" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900" text-anchor="middle">${s2V}</text><rect x="612" y="246" width="146" height="86" rx="12" fill="#10131E" stroke="${acc}" stroke-opacity="0.4"/><text x="685" y="274" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="900" text-anchor="middle">${s3L}</text><text x="685" y="312" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(s3V)}</text><text x="42" y="396" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="3">LIVE PURSES &amp; POOL QUOTA</text>${purseStripSvg(s, 412)}</svg>`;
  }

  if (v === "sold" && s.lastSold) {
    const ls = s.lastSold, p = getDraftPlayer(ls.id), img = await fetchPlayerPhoto(p.name), col = ls.sold ? "#34D399" : "#F43F5E";
    const rows = (ls.entries || []).slice(0, 3).map((e, i) => `<text x="296" y="${262 + i * 26}" fill="${ls.sold && e.name === ls.winnerName ? "#D4AF37" : "#CBD5E1"}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800">${esc(e.name.slice(0, 18).toUpperCase())}</text><text x="748" y="${262 + i * 26}" fill="${e.amt > 0 ? "#FFFFFF" : "#64748B"}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" text-anchor="end">${e.amt > 0 ? `${e.amt} CR` : "PASSED"}</text>`).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#151926"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="460" fill="url(#bg)"/><rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="${col}" stroke-opacity="0.7" stroke-width="2"/>${avatarBox(img, p.name, 46, 62, 210, col, "sldp")}<rect x="296" y="54" width="160" height="34" rx="10" fill="${col}"/><text x="376" y="77" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900" letter-spacing="3" text-anchor="middle">${ls.sold ? "SOLD!" : "UNSOLD"}</text><text x="296" y="138" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="34" font-weight="900">${esc(p.name.slice(0, 19).toUpperCase())}</text><text x="296" y="178" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900">${ls.sold ? `TO ${esc(ls.winnerName.toUpperCase())}  ·  ${ls.price} CR` : "NO BIDS RECEIVED"}</text><text x="296" y="208" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800">${esc((ls.tieNote || "SECRET BIDS REVEALED").toUpperCase())}</text>${rows}<text x="42" y="362" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="3">UPDATED PURSES</text>${purseStripSvg(s, 376)}</svg>`;
  }

  if (v === "captrk") {
    const bars = s.managers.map((m, i) => {
      const bx = 42 + (i % 2) * 366, by = 114 + Math.floor(i / 2) * 60, ok = Boolean(m.capId);
      return `<rect x="${bx}" y="${by}" width="350" height="48" rx="10" fill="#10131E" stroke="${ok ? "#34D399" : "#F5B841"}" stroke-opacity="0.6"/><text x="${bx + 18}" y="${by + 30}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900">${esc(m.name.slice(0, 15).toUpperCase())}</text><text x="${bx + 334}" y="${by + 30}" fill="${ok ? "#34D399" : "#F5B841"}" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" text-anchor="end">${ok ? "CAPTAIN LOCKED" : "PICKING..."}</text>`;
    }).join("");
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient></defs><rect width="800" height="440" fill="url(#bg)"/><rect x="16" y="16" width="768" height="408" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="1.6"/><text x="42" y="56" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">AUCTION COMPLETE  ·  CAPTAIN LOCK</text><text x="42" y="88" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900">${s.managers.filter((m) => m.capId).length} / ${s.managers.length} CAPTAINS READY</text>${bars}</svg>`;
  }

  if (v === "table") {
    let y = 96, svgRows = "";
    for (const g of (s.groups || [])) {
      svgRows += `<rect x="40" y="${y}" width="720" height="28" rx="6" fill="#D4AF37"/><text x="56" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2">${esc(g.name)}</text><text x="440" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">P</text><text x="500" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">W</text><text x="560" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">L</text><text x="655" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">NRR</text><text x="744" y="${y + 19}" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">PTS</text>`;
      y += 32;
      g.rows.forEach((r, idx) => {
        const q = idx < 2, ns = (r.nrr >= 0 ? "+" : "") + r.nrr.toFixed(2);
        svgRows += `<rect x="40" y="${y}" width="720" height="30" rx="5" fill="${idx % 2 === 0 ? "#10131E" : "#151928"}" stroke="${q ? "#34D399" : "none"}" stroke-opacity="0.35"/><text x="56" y="${y + 20}" fill="${q ? "#34D399" : "#94A3B8"}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900">${idx + 1}</text><text x="90" y="${y + 20}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900">${esc(r.name.slice(0, 20).toUpperCase())}</text><text x="440" y="${y + 20}" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${r.p}</text><text x="500" y="${y + 20}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" text-anchor="end">${r.w}</text><text x="560" y="${y + 20}" fill="#F43F5E" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${r.l}</text><text x="655" y="${y + 20}" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" text-anchor="end">${ns}</text><text x="744" y="${y + 20}" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${r.pts}</text>`;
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
    return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" width="800" height="480" viewBox="0 0 800 480"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#161926"/><stop offset="100%" stop-color="#07080C"/></linearGradient><radialGradient id="gl" cx="50%" cy="22%" r="65%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.32"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient></defs><rect width="800" height="480" fill="url(#bg)"/><rect width="800" height="480" fill="url(#gl)"/><rect x="16" y="16" width="768" height="448" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.7" stroke-width="2"/><text x="400" y="64" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" letter-spacing="5" text-anchor="middle">PRIME DRAFT CHAMPION  ·  ${p.N}-MANAGER AUCTION</text><text x="400" y="130" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${esc(p.champName.toUpperCase())}</text><rect x="230" y="152" width="340" height="44" rx="12" fill="#D4AF37"/><text x="400" y="181" fill="#07080C" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">WON +${p.champTotal} PITCH COINS</text><text x="400" y="232" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" text-anchor="middle">RUNNER-UP: ${esc(p.runnerName.toUpperCase())} (+${p.runnerTotal} COINS)</text><text x="400" y="264" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="700" text-anchor="middle">${esc(sqStr.slice(0, 96))}</text>${box(40, "ORANGE CAP +25", p.orange.name, `${p.orange.r} RUNS (${p.orange.mgr.slice(0, 10)})`, "#FB923C")}${box(286, "PURPLE CAP +25", p.purple.name, `${p.purple.w} WKTS (${p.purple.mgr.slice(0, 10)})`, "#C084FC")}${box(532, "STEAL +20", p.bestVal.name, `${p.bestVal.paid} CR · ${p.bestVal.r}R / ${p.bestVal.w}W`, "#34D399")}</svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440"><rect width="800" height="440" fill="#07080C"/></svg>`;
}
