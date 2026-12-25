import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { ensureClubUser } from "./club.js";
import { fetchPlayerPhoto } from "./hilo.js";
import { fetchGitHubAsset, ensureTourProgressSchema, getTourProgress } from "./club_hq.js";
import { TOUR_FORMATS } from "./club_tour_data.js";

const fmtOvers = (b) => `${Math.floor(b / 6)}.${b % 6}`;
const shortName = (n) => {
  const p = String(n || "Player").trim().split(/\s+/);
  return p.length > 1 ? `${p[0][0]}. ${p[p.length - 1]}` : p[0];
};
const initialsOf = (n) =>
  String(n || "PP").trim().split(/\s+/).map((x) => x[0] || "").join("").slice(0, 2).toUpperCase();

// =========================================================================
// 1. ANTI-FARM TOUR RATING POINTS (TRP) CALCULATOR
// =========================================================================
export function computeMatchTrp(m, isFirstClear, prestigeLvl = 0) {
  const winner = m.result?.winner;
  if (winner === "draw" && m.fmt === "test") return isFirstClear ? 20 : 0;
  if (winner !== "user") return 0;
  if (!isFirstClear) return 0; // Prevents Stage-1 farming

  const st = Number(m.stage || 1);
  const cfg = TOUR_FORMATS[m.fmt];
  let pts = 0;

  if (m.fmt === "t20") {
    pts = 12 + st * 9;
    if (st === cfg.totalStages) pts += 150;
  } else if (m.fmt === "odi") {
    pts = 25 + st * 16;
    if (st === cfg.totalStages) pts += 250;
  } else {
    pts = 40 + st * 42;
    if (st === cfg.totalStages) pts += 400;
  }

  // Clinical Victory Bonus
  const margin = String(m.result?.margin || "");
  if (m.result?.inningsWin) {
    pts += 30;
  } else {
    const runM = margin.match(/(\d+)\s+run/i);
    const wktM = margin.match(/(\d+)\s+wicket/i);
    if ((runM && Number(runM[1]) >= 50) || (wktM && Number(wktM[1]) >= 7)) {
      pts += 15;
    }
  }

  // Prestige Season Multiplier (+15% per Title Defense)
  const mult = 1 + Math.min(5, Number(prestigeLvl || 0)) * 0.15;
  return Math.round(pts * mult);
}

// =========================================================================
// 2. CAREER STATS, 10-MATCH HISTORY & GLOBAL WORLD RECORDS
// =========================================================================
function pruneMap(obj, sortKey, limit = 25) {
  const entries = Object.entries(obj || {})
    .sort((a, b) => (b[1][sortKey] || 0) - (a[1][sortKey] || 0))
    .slice(0, limit);
  return Object.fromEntries(entries);
}

export async function recordMatchStatsAndHistory(env, userId, clubName, prog, m, isFirstClear, prestigeLvl = 0) {
  const st = prog.stats || {};
  const stats = {
    t20: { w: st.t20?.w || 0, l: st.t20?.l || 0 },
    odi: { w: st.odi?.w || 0, l: st.odi?.l || 0 },
    test: { w: st.test?.w || 0, l: st.test?.l || 0, d: st.test?.d || 0 },
    rFor: st.rFor || 0,
    bFor: st.bFor || 0,
    rAg: st.rAg || 0,
    bAg: st.bAg || 0,
    hiTeam: st.hiTeam || { r: 0, w: 0, opp: "", fmt: "" },
    bestBat: st.bestBat || { name: "", r: 0, b: 0, f4: 0, f6: 0, opp: "", fmt: "" },
    bestBwl: st.bestBwl || { name: "", w: 0, r: 0, ov: "", opp: "", fmt: "" },
    batters: { ...(st.batters || {}) },
    bowlers: { ...(st.bowlers || {}) }
  };

  const w = m.result.winner;
  if (w === "user") stats[m.fmt].w += 1;
  else if (w === "draw" && m.fmt === "test") stats.test.d += 1;
  else stats[m.fmt].l += 1;

  const trpGain = computeMatchTrp(m, isFirstClear, prestigeLvl);
  const innSummaries = [];
  const brokenRecs = [];

  // Process every innings for career stats, NRR, and match proof
  for (const inn of m.innings) {
    if (m.fmt !== "test") {
      const effBalls = inn.allOut ? inn.maxOvers * 6 : Math.max(1, inn.balls);
      if (inn.batSide === "user") { stats.rFor += inn.runs; stats.bFor += effBalls; }
      else { stats.rAg += inn.runs; stats.bAg += effBalls; }
    }

    if (inn.batSide === "user") {
      if (inn.runs > (stats.hiTeam.r || 0)) {
        stats.hiTeam = { r: inn.runs, w: inn.wkts, opp: m.aiName, fmt: m.fmt.toUpperCase() };
      }
      for (const b of inn.batCard) {
        if (b.b === 0 && !b.out) continue;
        const prev = stats.batters[b.name] || { r: 0, b: 0, inn: 0, hs: 0, f50: 0, f100: 0 };
        prev.r += b.r;
        prev.b += b.b;
        prev.inn += 1;
        if (b.r > prev.hs) prev.hs = b.r;
        if (b.r >= 100) prev.f100 += 1;
        else if (b.r >= 50) prev.f50 += 1;
        stats.batters[b.name] = prev;

        if (b.r > (stats.bestBat.r || 0) || (b.r === stats.bestBat.r && b.b < (stats.bestBat.b || 999))) {
          stats.bestBat = { name: b.name, r: b.r, b: b.b, f4: b.f4, f6: b.f6, opp: m.aiName, fmt: m.fmt.toUpperCase() };
        }
      }
    }

    if (inn.bowlSide === "user") {
      for (const bw of inn.bowlCard) {
        if (bw.b === 0) continue;
        const prev = stats.bowlers[bw.name] || { w: 0, r: 0, b: 0, w3: 0, w5: 0, bestW: 0, bestR: 999 };
        prev.w += bw.w;
        prev.r += bw.r;
        prev.b += bw.b;
        if (bw.w >= 5) prev.w5 += 1;
        else if (bw.w >= 3) prev.w3 += 1;
        if (bw.w > prev.bestW || (bw.w === prev.bestW && bw.r < prev.bestR)) {
          prev.bestW = bw.w;
          prev.bestR = bw.r;
        }
        stats.bowlers[bw.name] = prev;

        const curScore = bw.w * 1000 - bw.r;
        const bestScore = (stats.bestBwl.w || 0) * 1000 - (stats.bestBwl.r || 999);
        if (bw.w > 0 && curScore > bestScore) {
          stats.bestBwl = { name: bw.name, w: bw.w, r: bw.r, ov: fmtOvers(bw.b), opp: m.aiName, fmt: m.fmt.toUpperCase() };
        }
      }
    }

    const topBat = [...inn.batCard]
      .filter((x) => x.b > 0)
      .sort((a, b) => b.r - a.r || a.b - b.b)
      .slice(0, 2)
      .map((x) => `${shortName(x.name)} ${x.r}${x.out ? "" : "*"}(${x.b})`);

    const topBwl = [...inn.bowlCard]
      .filter((x) => x.b > 0)
      .sort((a, b) => b.w - a.w || a.r - b.r)
      .slice(0, 2)
      .map((x) => `${shortName(x.name)} ${x.w}/${x.r} (${fmtOvers(x.b)})`);

    innSummaries.push({
      side: inn.batSide,
      r: inn.runs,
      w: inn.wkts,
      b: inn.balls,
      dec: Boolean(inn.declared),
      topBat,
      topBwl
    });
  }

  stats.batters = pruneMap(stats.batters, "r", 25);
  stats.bowlers = pruneMap(stats.bowlers, "w", 25);

  const histEntry = {
    id: m.id,
    ts: Date.now(),
    fmt: m.fmt,
    stage: m.stage,
    opp: m.aiName,
    oppShort: m.aiShort,
    res: w,
    margin: m.result.margin,
    trp: trpGain,
    mvp: m.result.mvp?.name || "",
    mvpSum: m.result.mvp?.summary || "",
    inns: innSummaries
  };
  const history = [histEntry, ...(Array.isArray(prog.history) ? prog.history : [])].slice(0, 10);

  // Check & update cross-GC Global World Records
  try {
    const recRes = await env.DB.prepare("SELECT rec_key, val FROM club_tour_records").all();
    const recMap = new Map((recRes.results || []).map((r) => [r.rec_key, Number(r.val || 0)]));
    const upserts = [];

    const tryRecord = (key, val, label, detail) => {
      if (val > (recMap.get(key) || 0)) {
        recMap.set(key, val);
        brokenRecs.push(`🌍 <b>NEW WORLD RECORD (${label}):</b> ${esc(detail.text)} — <i>${esc(clubName)}</i>`);
        upserts.push(
          env.DB.prepare(
            `INSERT INTO club_tour_records (rec_key, val, detail_json, updated_at) VALUES (?, ?, ?, ?)
             ON CONFLICT(rec_key) DO UPDATE SET val = excluded.val, detail_json = excluded.detail_json, updated_at = excluded.updated_at`
          ).bind(key, val, JSON.stringify({ ...detail, club: clubName, userId }), Date.now())
        );
      }
    };

    const fUp = m.fmt.toUpperCase();
    for (const inn of m.innings) {
      if (inn.batSide === "user") {
        if (m.fmt !== "test") {
          tryRecord(`team_${m.fmt}`, inn.runs, `${fUp} Team Total`, {
            text: `${inn.runs}/${inn.wkts} (${fmtOvers(inn.balls)}) vs ${m.aiShort}`
          });
        }
        for (const b of inn.batCard) {
          if (b.r >= 50) {
            const scoreVal = b.r * 1000 - b.b;
            tryRecord(`bat_${m.fmt}`, scoreVal, `${fUp} Highest Score`, {
              text: `${b.name} ${b.r}${b.out ? "" : "*"}(${b.b}) vs ${m.aiShort}`
            });
          }
        }
      }
      if (inn.bowlSide === "user") {
        for (const bw of inn.bowlCard) {
          if (bw.w >= 3) {
            const bowlVal = bw.w * 1000 - bw.r;
            tryRecord(`bwl_${m.fmt}`, bowlVal, `${fUp} Best Bowling`, {
              text: `${bw.name} ${bw.w}/${bw.r} (${fmtOvers(bw.b)}) vs ${m.aiShort}`
            });
          }
        }
      }
    }
    if (upserts.length) await env.DB.batch(upserts);
  } catch {}

  return { stats, history, trpGain, brokenRecs };
}

// =========================================================================
// 3. SEPARATE LIVE MILESTONE BROADCAST POSTER (ZERO D1 READS!)
// =========================================================================
export async function sendMilestoneBroadcast(env, origin, chatId, replyToId, mile) {
  const qs = new URLSearchParams({
    type: mile.type || "MILESTONE",
    title: mile.title || "MILESTONE",
    name: mile.name || "Player",
    main: mile.main || "",
    sub: mile.sub || "",
    opp: mile.opp || "",
    fmt: mile.fmt || "T20",
    club: mile.club || "CLUB",
    t: String(Date.now())
  });
  const png = cardPngUrl(origin, `/img/tourmile?${qs.toString()}`);
  const cap =
    `🚨 <b>${esc(mile.title)}</b>  ·  <i>${esc(mile.fmt)} World Tour</i>\n\n` +
    `⭐ <b>${esc(mile.name)}</b>  (${esc(mile.club)})\n` +
    `📊 <code>${esc(mile.main)}</code>  ·  ${esc(mile.sub)}\n` +
    `⚔️ vs <b>${esc(mile.opp)}</b>`;

  return sendCardPhoto(env, chatId, png, cap, null, cap, replyToId);
}
// =========================================================================
// 4. CAREER STATS & 10-MATCH PROOF HISTORY VIEWS
// =========================================================================
function calcNrr(st) {
  if (!st?.bFor || !st?.bAg) return "0.00";
  const val = (st.rFor / (st.bFor / 6)) - (st.rAg / (st.bAg / 6));
  return `${val >= 0 ? "+" : ""}${val.toFixed(2)}`;
}

function buildStatsView(uid, clubName, prog) {
  const st = prog.stats || {};
  const t20 = st.t20 || { w: 0, l: 0 };
  const odi = st.odi || { w: 0, l: 0 };
  const tst = st.test || { w: 0, l: 0, d: 0 };
  const totM = prog.total_matches || (t20.w + t20.l + odi.w + odi.l + tst.w + tst.l + tst.d);
  const winPct = totM > 0 ? Math.round((prog.total_wins / totM) * 100) : 0;

  const topBatEntry = Object.entries(st.batters || {}).sort((a, b) => b[1].r - a[1].r)[0];
  const topBwlEntry = Object.entries(st.bowlers || {}).sort((a, b) => b[1].w - a[1].w)[0];

  const batLine = topBatEntry
    ? `🟠 <b>Top Scorer:</b> ${esc(topBatEntry[0])} — <b>${topBatEntry[1].r} runs</b> (HS ${topBatEntry[1].hs} · ${topBatEntry[1].f100}×100 ${topBatEntry[1].f50}×50)`
    : `🟠 <b>Top Scorer:</b> <i>Play a match to track</i>`;
  const bwlLine = topBwlEntry
    ? `🟣 <b>Top Bowler:</b> ${esc(topBwlEntry[0])} — <b>${topBwlEntry[1].w} wkts</b> (Best ${topBwlEntry[1].bestW}/${topBwlEntry[1].bestR} · ${topBwlEntry[1].w5}×5W ${topBwlEntry[1].w3}×3W)`
    : `🟣 <b>Top Bowler:</b> <i>Play a match to track</i>`;

  const hiBat = st.bestBat?.r ? `🏏 <b>Best Knock:</b> ${esc(st.bestBat.name)} ${st.bestBat.r}(${st.bestBat.b}) vs ${esc(st.bestBat.opp)} (${st.bestBat.fmt})` : "";
  const hiBwl = st.bestBwl?.w ? `🔥 <b>Best Spell:</b> ${esc(st.bestBwl.name)} ${st.bestBwl.w}/${st.bestBwl.r} (${st.bestBwl.ov}) vs ${esc(st.bestBwl.opp)} (${st.bestBwl.fmt})` : "";
  const hiTeam = st.hiTeam?.r ? `🏟️ <b>Highest Total:</b> ${st.hiTeam.r}/${st.hiTeam.w} vs ${esc(st.hiTeam.opp)} (${st.hiTeam.fmt})` : "";
  const recs = [hiBat, hiBwl, hiTeam].filter(Boolean).join("\n");

  const cap =
    `📈 <b>${esc(clubName)} · WORLD TOUR CAREER STATS</b>\n\n` +
    `🏅 <b>Tour Rating (TRP):</b> <code>${prog.tour_points.toLocaleString()}</code>  ·  <b>Win %:</b> <code>${winPct}%</code>  ·  <b>NRR:</b> <code>${calcNrr(st)}</code>\n` +
    `<blockquote>` +
    `⚡ <b>T20:</b> ${t20.w}W - ${t20.l}L${prog.t20_trophies ? ` (🏆 ×${prog.t20_trophies})` : ""}\n` +
    `🌅 <b>ODI:</b> ${odi.w}W - ${odi.l}L${prog.odi_trophies ? ` (🏆 ×${prog.odi_trophies})` : ""}\n` +
    `🏏 <b>Test:</b> ${tst.w}W - ${tst.l}L - ${tst.d}D${prog.test_trophies ? ` (🏏 ×${prog.test_trophies})` : ""}` +
    `</blockquote>\n` +
    `<b>🏛️ Club Hall of Fame</b>\n` +
    `${batLine}\n${bwlLine}` +
    `${recs ? `\n\n<blockquote>${recs}</blockquote>` : ""}`;

  const kb = {
    inline_keyboard: [
      [
        { text: `📜 Match History (${(prog.history || []).length})`, callback_data: `tgb:hist:${uid}` },
        { text: "🌍 Global Top 10", callback_data: `tgb:glob:${uid}` }
      ],
      [{ text: "⬅️ Back to World Tour Hub", callback_data: `tr:hub:${uid}` }]
    ]
  };
  return { cap, kb };
}

function buildHistoryView(uid, clubName, prog) {
  const hist = Array.isArray(prog.history) ? prog.history : [];
  if (!hist.length) {
    return {
      cap: `📜 <b>${esc(clubName)} · MATCH HISTORY</b>\n\n<i>No completed Tour matches yet. Finish a T20, ODI, or Test to store permanent proof here!</i>`,
      kb: { inline_keyboard: [[{ text: "⬅️ Back to Career Stats", callback_data: `tgb:stats:${uid}` }]] }
    };
  }

  const lines = hist.map((h, i) => {
    const ic = h.res === "user" ? "🟢 W" : h.res === "draw" ? "🤝 D" : "🔴 L";
    return `<b>${i + 1}.</b> ${ic} · <b>${h.fmt.toUpperCase()}</b> vs ${esc(h.opp)} — <i>${esc(h.margin)}</i>${h.trp ? ` (+${h.trp} TRP)` : ""}`;
  }).join("\n");

  const rows = [];
  for (let i = 0; i < hist.length; i += 2) {
    const r = [];
    for (let j = i; j < Math.min(i + 2, hist.length); j++) {
      const h = hist[j];
      const ic = h.res === "user" ? "🟢" : h.res === "draw" ? "🤝" : "🔴";
      r.push({ text: `${ic} #${j + 1} ${h.fmt.toUpperCase()} vs ${h.oppShort}`, callback_data: `tgb:prf:${uid}:${j}` });
    }
    rows.push(r);
  }
  rows.push([
    { text: "📈 Career Stats", callback_data: `tgb:stats:${uid}` },
    { text: "🌍 Tour Hub", callback_data: `tr:hub:${uid}` }
  ]);

  const cap =
    `📜 <b>${esc(clubName)} · LAST ${hist.length} MATCHES (PROOF LOG)</b>\n\n` +
    `<blockquote>${lines}</blockquote>\n` +
    `<i>Tap any match below to inspect its permanent scoreboard &amp; top performers:</i>`;
  return { cap, kb: { inline_keyboard: rows } };
}

function buildProofView(uid, clubName, h) {
  const badge = h.res === "user" ? "🏆 VICTORY" : h.res === "draw" ? "🤝 DRAW" : "💔 DEFEAT";
  const dt = new Date(h.ts || Date.now()).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric" });
  const innBlocks = (h.inns || []).map((inn, i) => {
    const nm = inn.side === "user" ? clubName : h.opp;
    const batTxt = inn.topBat?.length ? `🏏 ${esc(inn.topBat.join(" · "))}` : "";
    const bwlTxt = inn.topBwl?.length ? `⚾ ${esc(inn.topBwl.join(" · "))}` : "";
    return `<b>Inn ${i + 1} · ${esc(nm)}</b> — <code>${inn.r}/${inn.w} (${fmtOvers(inn.b)}${inn.dec ? "d" : ""})</code>\n${batTxt}${bwlTxt ? `\n${bwlTxt}` : ""}`;
  }).join("\n\n");

  const cap =
    `🧾 <b>OFFICIAL MATCH PROOF · ${h.fmt.toUpperCase()} STAGE #${h.stage}</b>\n` +
    `${badge} vs <b>${esc(h.opp)}</b>  ·  <i>${dt}</i>\n` +
    `📣 <b>Result:</b> ${esc(h.margin)}${h.trp ? `  ·  <b>+${h.trp} TRP</b>` : ""}\n` +
    `⭐ <b>MVP:</b> ${esc(h.mvp)} (${esc(h.mvpSum)})\n\n` +
    `<blockquote>${innBlocks}</blockquote>`;

  const kb = {
    inline_keyboard: [[
      { text: "⬅️ Match History", callback_data: `tgb:hist:${uid}` },
      { text: "📈 Career Stats", callback_data: `tgb:stats:${uid}` }
    ]]
  };
  return { cap, kb };
}

// =========================================================================
// 5. GLOBAL MULTI-GC LEADERBOARD (/tourglobal · 10 D1 READS TOTAL)
// =========================================================================
async function fetchGlobalBoard(env, userId) {
  await ensureTourProgressSchema(env);
  const [topRes, recRes, myProg] = await Promise.all([
    env.DB.prepare(
      `SELECT p.user_id, p.tour_points, p.t20_trophies, p.odi_trophies, p.test_trophies,
              p.triple_crown, p.total_wins, p.total_matches, u.club_name
       FROM club_tour_progress p
       LEFT JOIN club_users u ON u.user_id = p.user_id
       WHERE p.tour_points > 0
       ORDER BY p.tour_points DESC, p.total_wins DESC
       LIMIT 10`
    ).all(),
    env.DB.prepare("SELECT rec_key, detail_json FROM club_tour_records").all(),
    getTourProgress(env, userId)
  ]);

  const top = (topRes.results || []).map((r) => ({
    uid: String(r.user_id),
    club: r.club_name || "CLUB",
    trp: Number(r.tour_points || 0),
    trophies: Number(r.t20_trophies || 0) + Number(r.odi_trophies || 0) + Number(r.test_trophies || 0),
    crown: Number(r.triple_crown || 0) > 0,
    wins: Number(r.total_wins || 0),
    matches: Number(r.total_matches || 0)
  }));

  const recs = {};
  for (const r of recRes.results || []) {
    try { recs[r.rec_key] = JSON.parse(r.detail_json || "{}"); } catch {}
  }

  let myRank = top.findIndex((x) => x.uid === String(userId)) + 1;
  if (!myRank && myProg.tour_points > 0) {
    const rk = await env.DB.prepare(
      "SELECT COUNT(*) AS c FROM club_tour_progress WHERE tour_points > ?"
    ).bind(myProg.tour_points).first();
    myRank = Number(rk?.c || 0) + 1;
  }

  return { top, recs, myProg, myRank };
}

function buildGlobalView(uid, clubName, data) {
  const { top, recs, myProg, myRank } = data;
  const medals = ["🥇", "🥈", "🥉"];
  const rankLines = top.length
    ? top.map((x, i) => {
        const ic = medals[i] || `<b>#${i + 1}</b>`;
        const pct = x.matches > 0 ? Math.round((x.wins / x.matches) * 100) : 0;
        const cr = x.crown ? "👑 " : "";
        return `${ic} ${cr}<b>${esc(x.club)}</b> — <code>${x.trp.toLocaleString()} TRP</code> · 🏆${x.trophies} · ${pct}%W`;
      }).join("\n")
    : "<i>No ranked franchises yet — clear Stage #1 in /clubtour to claim Global #1!</i>";

  const recLines = [
    recs.bat_t20 ? `⚡ <b>T20 High Score:</b> ${esc(recs.bat_t20.text)} <i>(${esc(recs.bat_t20.club)})</i>` : "",
    recs.bwl_t20 ? `⚡ <b>T20 Best Bowl:</b> ${esc(recs.bwl_t20.text)} <i>(${esc(recs.bwl_t20.club)})</i>` : "",
    recs.bat_odi ? `🌅 <b>ODI High Score:</b> ${esc(recs.bat_odi.text)} <i>(${esc(recs.bat_odi.club)})</i>` : "",
    recs.bat_test ? `🏏 <b>Test High Score:</b> ${esc(recs.bat_test.text)} <i>(${esc(recs.bat_test.club)})</i>` : "",
    recs.bwl_test ? `🏏 <b>Test Best Bowl:</b> ${esc(recs.bwl_test.text)} <i>(${esc(recs.bwl_test.club)})</i>` : ""
  ].filter(Boolean).join("\n");

  const cap =
    `🌍 <b>PRIME PITCH · GLOBAL WORLD TOUR RANKINGS</b>\n` +
    `<i>All Groups Compete · Anti-Farm Tour Rating Points (TRP)</i>\n\n` +
    `<blockquote>${rankLines}</blockquote>\n` +
    `${recLines ? `<b>🏛️ All-GC World Records</b>\n<blockquote>${recLines}</blockquote>\n` : ""}` +
    `📍 <b>Your Rank (${esc(clubName)}):</b> ${myRank ? `#${myRank}` : "Unranked"} · <code>${myProg.tour_points.toLocaleString()} TRP</code>`;

  const kb = {
    inline_keyboard: [
      [
        { text: "📈 My Tour Stats", callback_data: `tgb:stats:${uid}` },
        { text: "📜 My Match History", callback_data: `tgb:hist:${uid}` }
      ],
      [{ text: "🌍 Open World Tour Hub", callback_data: `tr:hub:${uid}` }]
    ]
  };
  return { cap, kb };
}

// =========================================================================
// 6. PUBLIC COMMANDS & CALLBACK ROUTER (PREFIX: tgb:)
// =========================================================================
export async function showTourStats(env, origin, chatId, userId, firstName, replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const prog = await getTourProgress(env, userId);
  const v = buildStatsView(String(userId), user.club_name || "MY CLUB", prog);
  const png = cardPngUrl(origin, `/img/tourglobal?user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function showTourGlobal(env, origin, chatId, userId, firstName, replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const data = await fetchGlobalBoard(env, userId);
  const v = buildGlobalView(String(userId), user.club_name || "MY CLUB", data);
  const png = cardPngUrl(origin, `/img/tourglobal?user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function handleTourGlobalCallback(env, origin, cb) {
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const ownerId = parts[2];
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;

  const toast = (text, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });
  if (uid !== ownerId) return toast("Run /tourglobal or /tourstats to open your own view!", true);

  const { user } = await ensureClubUser(env, uid, name);
  const clubName = user.club_name || "MY CLUB";

  if (act === "glob") {
    const data = await fetchGlobalBoard(env, uid);
    const v = buildGlobalView(uid, clubName, data);
    await toast("🌍 Global World Tour Rankings");
    return tg(env, "editMessageMedia", {
      chat_id: chatId,
      message_id: msgId,
      media: {
        type: "photo",
        media: cardPngUrl(origin, `/img/tourglobal?user=${encodeURIComponent(uid)}&t=${Date.now()}`),
        caption: v.cap,
        parse_mode: "HTML"
      },
      reply_markup: v.kb
    });
  }

  const prog = await getTourProgress(env, uid);
  if (act === "stats") {
    const v = buildStatsView(uid, clubName, prog);
    await toast("📈 Career Tour Stats");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb
    });
  }
  if (act === "hist") {
    const v = buildHistoryView(uid, clubName, prog);
    await toast("📜 Match History");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb
    });
  }
  if (act === "prf") {
    const idx = parseInt(parts[3] || "0", 10);
    const entry = (prog.history || [])[idx];
    if (!entry) return toast("Match proof not found!", true);
    const v = buildProofView(uid, clubName, entry);
    await toast("🧾 Match Proof");
    return tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption: v.cap, parse_mode: "HTML", reply_markup: v.kb
    });
  }
  return toast("Done");
}

// =========================================================================
// 7. SVG RENDERERS (MILESTONE BROADCAST + GLOBAL RANKINGS · 1280x720)
// =========================================================================
export async function renderMilestoneSvg(env, sp) {
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const title = (sp.get("title") || "MILESTONE").toUpperCase();
  const name = sp.get("name") || "Player";
  const main = sp.get("main") || "";
  const sub = sp.get("sub") || "";
  const opp = (sp.get("opp") || "OPPOSITION").toUpperCase();
  const fmt = (sp.get("fmt") || "T20").toUpperCase();
  const club = (sp.get("club") || "CLUB").toUpperCase().slice(0, 18);
  const isBowl = (sp.get("type") || "").toLowerCase().includes("bowl");
  const accent = isBowl ? "#FB923C" : "#FDE047";

  const [bgUri, photo] = await Promise.all([
    fetchGitHubAsset("assets/tour/mom_milestone.jpg"),
    fetchPlayerPhoto(name).catch(() => null)
  ]);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <defs><clipPath id="mlP"><rect x="74" y="104" width="368" height="512" rx="26"/></clipPath></defs>
    <rect width="1280" height="720" fill="#060911"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="1280" height="720" fill="#04070F" fill-opacity="0.64"/>
    <rect x="24" y="24" width="1232" height="672" rx="28" fill="none" stroke="${accent}" stroke-width="2.6"/>

    <rect x="74" y="104" width="368" height="512" rx="26" fill="#0B1120" stroke="${accent}" stroke-width="2.4"/>
    <g clip-path="url(#mlP)">
      ${photo
        ? `<image href="${photo}" x="74" y="104" width="368" height="512" preserveAspectRatio="xMidYMin slice"/>`
        : `<text x="258" y="390" text-anchor="middle" font-family="${FONT}" font-size="112" font-weight="900" fill="${accent}">${esc(initialsOf(name))}</text>`}
    </g>

    <rect x="492" y="108" width="236" height="44" rx="22" fill="${accent}"/>
    <text x="610" y="137" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="900" fill="#050811">${esc(fmt)} MILESTONE</text>

    <text x="492" y="226" font-family="${FONT}" font-size="${title.length > 16 ? 44 : 54}" font-weight="900" fill="${accent}">${esc(title)}</text>
    <text x="492" y="302" font-family="${FONT}" font-size="${name.length > 15 ? 44 : 56}" font-weight="900" fill="#FFFFFF">${esc(name.toUpperCase().slice(0, 20))}</text>

    <rect x="492" y="344" width="712" height="176" rx="22" fill="#070B14" fill-opacity="0.92" stroke="${accent}" stroke-opacity="0.6" stroke-width="2"/>
    <text x="530" y="424" font-family="${FONT}" font-size="60" font-weight="900" fill="#FFFFFF">${esc(main)}</text>
    <text x="530" y="484" font-family="${FONT}" font-size="25" font-weight="800" fill="#CBD5E1">${esc(sub)}</text>

    <text x="492" y="592" font-family="${FONT}" font-size="23" font-weight="900" fill="#94A3B8">${esc(club)}  VS  ${esc(opp)}</text>
  </svg>`;
}

export async function renderTourGlobalSvg(env, sp) {
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const uid = String(sp.get("user") || "");
  const [bgUri, data] = await Promise.all([
    fetchGitHubAsset("assets/tour/hub_main.jpg"),
    fetchGlobalBoard(env, uid)
  ]);

  const rowsSvg = data.top.slice(0, 8).map((x, i) => {
    const y = 188 + i * 60;
    const isMe = x.uid === uid;
    const col = i === 0 ? "#FDE047" : i === 1 ? "#E2E8F0" : i === 2 ? "#FB923C" : "#94A3B8";
    return `
      <rect x="52" y="${y}" width="664" height="50" rx="12" fill="${isMe ? "#10233F" : "#080D19"}" fill-opacity="0.92" stroke="${isMe ? "#38BDF8" : "#1E293B"}" stroke-width="${isMe ? 2 : 1.2}"/>
      <text x="84" y="${y + 33}" font-family="${FONT}" font-size="22" font-weight="900" fill="${col}">#${i + 1}</text>
      <text x="148" y="${y + 33}" font-family="${FONT}" font-size="21" font-weight="900" fill="#FFFFFF">${esc(x.club.toUpperCase().slice(0, 17))}${x.crown ? " ★" : ""}</text>
      <text x="520" y="${y + 33}" text-anchor="end" font-family="${FONT}" font-size="18" font-weight="800" fill="#94A3B8">CUPS: ${x.trophies}</text>
      <text x="694" y="${y + 33}" text-anchor="end" font-family="${FONT}" font-size="22" font-weight="900" fill="#FDE047">${x.trp.toLocaleString()} TRP</text>`;
  }).join("") || `<text x="384" y="390" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="900" fill="#94A3B8">BE THE FIRST CLUB ON THE GLOBAL BOARD</text>`;

  const recEntries = [
    ["T20 HIGH SCORE", data.recs.bat_t20],
    ["T20 BEST BOWLING", data.recs.bwl_t20],
    ["ODI HIGH SCORE", data.recs.bat_odi],
    ["TEST HIGH SCORE", data.recs.bat_test],
    ["TEST BEST BOWLING", data.recs.bwl_test]
  ];
  const recsSvg = recEntries.map(([lbl, r], i) => {
    const y = 188 + i * 96;
    return `
      <rect x="748" y="${y}" width="480" height="82" rx="14" fill="#080D19" fill-opacity="0.92" stroke="#D4AF37" stroke-opacity="0.45"/>
      <text x="772" y="${y + 28}" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="1.6" fill="#FDE047">${lbl}</text>
      <text x="772" y="${y + 62}" font-family="${FONT}" font-size="20" font-weight="900" fill="#FFFFFF">${esc((r?.text || "UNCLAIMED RECORD").slice(0, 34))}</text>`;
  }).join("");

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <rect width="1280" height="720" fill="#060911"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="1280" height="720" fill="#04070F" fill-opacity="0.76"/>
    <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.55" stroke-width="2"/>

    <text x="52" y="76" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="3.5" fill="#FDE047">ALL-GC GLOBAL CHAMPIONSHIP</text>
    <text x="52" y="132" font-family="${FONT}" font-size="46" font-weight="900" fill="#FFFFFF">WORLD TOUR GLOBAL BOARD</text>

    <text x="52" y="172" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="2" fill="#38BDF8">TOP FRANCHISES (TRP)</text>
    <text x="748" y="172" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="2" fill="#34D399">GLOBAL WORLD RECORDS</text>
    ${rowsSvg}
    ${recsSvg}
  </svg>`;
}
