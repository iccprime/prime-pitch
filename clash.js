import { PLAYERS, esc, randId, tg, cardPngUrl, sendCardPhoto, recordWin } from "./data.js";
import { CATS, HILO_PLAYERS, fetchPlayerPhoto } from "./hilo.js";
import { RIVALRIES, CLASH_TRIVIA } from "./clash_data.js";

const BALL_MS = 10000;
const TOTAL_BALLS = 10;

export const CLASH_TABLE_SQL = `CREATE TABLE IF NOT EXISTS clash_games (
  chat_id TEXT PRIMARY KEY, match_id TEXT, state_json TEXT, updated_at INTEGER
)`;
export const CLASH_HIST_SQL = `CREATE TABLE IF NOT EXISTS clash_history (
  chat_id TEXT PRIMARY KEY, recent_json TEXT DEFAULT '[]'
)`;

function phaseInfo(ball) {
  if (ball <= 3) return { name: "POWERPLAY", diff: "E", runs: 4, emoji: "🟢", color: "#34D399" };
  if (ball <= 7) return { name: "MIDDLE OVERS", diff: "M", runs: 6, emoji: "🟡", color: "#F5B841" };
  return { name: "DEATH OVERS", diff: "C", runs: 8, emoji: "🔴", color: "#FF4D6D" };
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function stripEmoji(str) {
  return String(str || "").replace(/[^\x20-\x7E]/g, "").trim();
}

function wrapLines(text, max = 36) {
  const words = String(text || "").split(/\s+/);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > max) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + " " + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 4);
}

async function deleteOldMsg(env, chatId, msgId) {
  if (!msgId) return;
  try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: msgId }); } catch {}
}

function lobbyText(s) {
  const listA = Object.values(s.teamA).map((n) => `• ${esc(n)}`).join("\n") || "<i>Waiting for players...</i>";
  const listB = Object.values(s.teamB).map((n) => `• ${esc(n)}`).join("\n") || "<i>Waiting for players...</i>";
  return (
    `🏏 <b>PRIME PITCH  •  TEAM CLASH</b>\n` +
    `<b>${esc(s.nameA)}</b>  vs  <b>${esc(s.nameB)}</b>\n\n` +
    `<b>${esc(s.nameA)} (${Object.keys(s.teamA).length})</b>\n<blockquote>${listA}</blockquote>\n\n` +
    `<b>${esc(s.nameB)} (${Object.keys(s.teamB).length})</b>\n<blockquote>${listB}</blockquote>\n\n` +
        `📊 <b>HOW SCORING WORKS</b>\n` +
    `• ⚡ Fastest Right: <b>+6 Runs (SIX)</b>\n` +
    `• 🏏 Other Right Picks: <b>+4 Runs (FOUR)</b>\n` +
    `• ⏱️ <b>10s timer</b> — auto-reveals when everyone locks!`
  );
}

function lobbyKb(s) {
  return {
    inline_keyboard: [
      [
        { text: `Join ${s.nameA}`, callback_data: `cl:j:${s.id}:A` },
        { text: `Join ${s.nameB}`, callback_data: `cl:j:${s.id}:B` }
      ],
      [
        { text: "🎲 Auto-Balance", callback_data: `cl:j:${s.id}:R` },
        { text: "🏏 Start Match", callback_data: `cl:s:${s.id}` }
      ]
    ]
  };
}

export async function renderClashSvg(env, chatId) {
  const row = await env.DB.prepare("SELECT state_json FROM clash_games WHERE chat_id = ?").bind(chatId).first();
  if (!row) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="420"><rect width="800" height="420" fill="#090A0F"/></svg>`;
  const s = JSON.parse(row.state_json);
  const q = s.cur;
  const phase = phaseInfo(s.ball);
  const w = 800, h = 420;
  const scoreLabel = `${stripEmoji(s.nameA)}  ${s.scoreA}  -  ${s.scoreB}  ${stripEmoji(s.nameB)}`;

  let bodySvg = "";

  if (q && q.kind === "STAT DUEL") {
    const [img1, img2] = await Promise.all([fetchPlayerPhoto(q.p1), fetchPlayerPhoto(q.p2)]);
    const portrait = (cx, img, name, id) => {
      const init = name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
      if (img) {
        return `
          <clipPath id="${id}"><circle cx="${cx}" cy="242" r="68"/></clipPath>
          <image href="${img}" x="${cx - 68}" y="174" width="136" height="136" clip-path="url(#${id})" preserveAspectRatio="xMidYMin slice"/>
          <circle cx="${cx}" cy="242" r="69" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="2"/>`;
      }
      return `
        <circle cx="${cx}" cy="242" r="68" fill="#1A1C26" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="2"/>
        <text x="${cx}" y="258" fill="${phase.color}" font-family="Arial,Helvetica,sans-serif" font-size="40" font-weight="900" text-anchor="middle">${esc(init)}</text>`;
    };

    bodySvg = `
      <text x="400" y="114" fill="${phase.color}" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" letter-spacing="3" text-anchor="middle">${esc(q.catLabel)}</text>
      <text x="400" y="138" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700" letter-spacing="2.5" text-anchor="middle">WHO HAS MORE?</text>
      ${portrait(210, img1, q.p1, "cp1")}
      <text x="210" y="350" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">${esc(q.p1)}</text>
      <line x1="400" y1="184" x2="400" y2="320" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1"/>
      <text x="400" y="258" fill="${phase.color}" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="middle">VS</text>
      ${portrait(590, img2, q.p2, "cp2")}
      <text x="590" y="350" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">${esc(q.p2)}</text>`;
  } else if (q && q.kind === "IPL JOURNEY") {
    const lines = wrapLines(q.plainPath, 42);
    const startY = 235 - (lines.length - 1) * 20;
    const textSvg = lines.map((l, i) =>
      `<text x="400" y="${startY + i * 42}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="26" font-weight="900" text-anchor="middle">${esc(l)}</text>`
    ).join("");
    bodySvg = `
      <text x="400" y="128" fill="${phase.color}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="3" text-anchor="middle">IPL JOURNEY  ·  GUESS THE PLAYER</text>
      ${textSvg}`;
  } else if (q) {
    const lines = wrapLines(q.plainQ, 36);
    const startY = 232 - (lines.length - 1) * 22;
    const textSvg = lines.map((l, i) =>
      `<text x="400" y="${startY + i * 44}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="29" font-weight="900" text-anchor="middle">${esc(l)}</text>`
    ).join("");
    bodySvg = `
      <text x="400" y="124" fill="${phase.color}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="3" text-anchor="middle">CRICKET TRIVIA  ·  +${phase.runs} RUNS</text>
      ${textSvg}`;
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#12131A"/>
      <stop offset="100%" stop-color="#090A0F"/>
    </linearGradient>
    <radialGradient id="ambient" cx="50%" cy="0%" r="85%">
      <stop offset="0%" stop-color="${phase.color}" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#090A0F" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#ambient)"/>

  <text x="40" y="44" fill="#FFFFFF" fill-opacity="0.85" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="2.5">BALL ${s.ball}/${TOTAL_BALLS}  ·  ${phase.name}</text>
  <text x="${w - 40}" y="44" fill="${phase.color}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="1.5" text-anchor="end">${esc(scoreLabel)}</text>
  <line x1="40" y1="62" x2="${w - 40}" y2="62" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>

  ${bodySvg}

  <line x1="40" y1="${h - 24}" x2="${w - 40}" y2="${h - 24}" stroke="${phase.color}" stroke-opacity="0.35" stroke-width="2"/>
</svg>`;
}

async function buildBall(env, chatId, s) {
  const phase = phaseInfo(s.ball);
  const type = s.sched[s.ball - 1];

  if (type === "T") {
    const hist = await env.DB.prepare("SELECT recent_json FROM clash_history WHERE chat_id = ?").bind(chatId).first();
    let recent = [];
    try { recent = hist ? JSON.parse(hist.recent_json) : []; } catch {}

    let pool = CLASH_TRIVIA.filter((q) => q.d === phase.diff && !recent.includes(q.id) && !s.usedT.includes(q.id));
    if (!pool.length) pool = CLASH_TRIVIA.filter((q) => !s.usedT.includes(q.id));
    const q = pool[Math.floor(Math.random() * pool.length)];

    s.usedT.push(q.id);
    recent.push(q.id);
    if (recent.length > Math.floor(CLASH_TRIVIA.length * 0.9)) recent = recent.slice(-80);
    await env.DB.prepare("INSERT OR REPLACE INTO clash_history (chat_id, recent_json) VALUES (?, ?)").bind(chatId, JSON.stringify(recent)).run();

    return { kind: "TRIVIA", plainQ: q.q, opts: q.o, ans: q.a, reveal: q.o[q.a] };
  }

  if (type === "H") {
    const band = phase.diff === "C" ? [0.005, 0.10] : phase.diff === "M" ? [0.10, 0.20] : [0.20, 0.35];
    for (const cat of shuffle(CATS)) {
      const valid = HILO_PLAYERS.map((p, i) => ({ i, v: p.s[cat.id] })).filter((x) => x.v > 0 && !s.usedH.includes(x.i));
      const pairs = [];
      for (let a = 0; a < valid.length; a++) {
        for (let b = a + 1; b < valid.length; b++) {
          const v1 = valid[a].v, v2 = valid[b].v;
          if (v1 === v2) continue;
          const pct = Math.abs(v1 - v2) / Math.max(v1, v2);
          if (pct >= band[0] && pct <= band[1]) pairs.push([valid[a].i, valid[b].i]);
        }
      }
      if (pairs.length) {
        const [i1, i2] = pairs[Math.floor(Math.random() * pairs.length)];
        s.usedH.push(i1, i2);
        const p1 = HILO_PLAYERS[i1], p2 = HILO_PLAYERS[i2];
        const v1 = p1.s[cat.id], v2 = p2.s[cat.id];
        return {
          kind: "STAT DUEL", p1: p1.n, p2: p2.n, catLabel: cat.label,
          opts: [p1.n, p2.n], ans: v1 > v2 ? 0 : 1,
          reveal: `${p1.n} (${v1.toLocaleString()}) vs ${p2.n} (${v2.toLocaleString()})`
        };
      }
    }
  }

  const pool = PLAYERS.map((p, i) => ({ p, i })).filter((x) => !s.usedJ.includes(x.i));
  const pick = pool[Math.floor(Math.random() * pool.length)] || { p: PLAYERS[0], i: 0 };
  s.usedJ.push(pick.i);
  const decoys = shuffle(PLAYERS.filter((_, i) => i !== pick.i)).slice(0, 3).map((x) => x.name);
  const opts = shuffle([pick.p.name, ...decoys]);
  const plainPath = pick.p.path.map(([t, y]) => `${t} (${y})`).join("  ->  ");
  return { kind: "IPL JOURNEY", plainPath, opts, ans: opts.indexOf(pick.p.name), reveal: pick.p.name };
}

async function sendBall(env, origin, chatId, s, reuseExisting = false) {
  const phase = phaseInfo(s.ball);
  if (!reuseExisting || !s.cur) {
    const q = await buildBall(env, chatId, s);
    s.cur = { ...q, votes: {}, started: Date.now() };
  }
  const q = s.cur;

  if (s.lastMsgId) {
    await deleteOldMsg(env, chatId, s.lastMsgId);
    s.lastMsgId = null;
  }

  const now = Date.now();
  await env.DB.prepare("UPDATE clash_games SET state_json = ?, updated_at = ? WHERE chat_id = ? AND match_id = ?")
    .bind(JSON.stringify(s), now, chatId, s.id).run();

  const btnRows = [];
  for (let i = 0; i < q.opts.length; i += 2) {
    const row = [{ text: q.opts[i], callback_data: `cl:v:${s.id}:${s.ball}:${i}` }];
    if (q.opts[i + 1]) row.push({ text: q.opts[i + 1], callback_data: `cl:v:${s.id}:${s.ball}:${i + 1}` });
    btnRows.push(row);
  }
    btnRows.push([{ text: "🔓 Reveal Ball (10s)", callback_data: `cl:r:${s.id}:${s.ball}` }]);

  const png = cardPngUrl(origin, `/img/clash?chat=${encodeURIComponent(chatId)}&b=${s.ball}&t=${now}`);
  const caption =
    `${phase.emoji} <b>BALL ${s.ball}/${TOTAL_BALLS}</b>  •  <b>${phase.name}</b>\n\n` +
    `<b>${esc(s.nameA)}</b>  <code>${s.scoreA}</code>  —  <code>${s.scoreB}</code>  <b>${esc(s.nameB)}</b>\n\n` +
    `🎯 <i>Tap below to lock (auto-reveals once all players lock)</i>\n` +
    `<i>⚡ Fastest = 6 Runs  ·  🏏 Right = 4 Runs</i>`;

  const fallback = `${caption}\n\n<b>${esc(q.plainQ || q.plainPath || `${q.p1} vs ${q.p2}`)}</b>`;
  const sent = await sendCardPhoto(env, chatId, png, caption, { inline_keyboard: btnRows }, fallback, null, true);
  if (sent?.result?.message_id) {
    s.lastMsgId = sent.result.message_id;
    await env.DB.prepare("UPDATE clash_games SET state_json = ? WHERE chat_id = ? AND match_id = ?")
      .bind(JSON.stringify(s), chatId, s.id).run();
  }
}

export async function startClash(env, chatId, hostId, hostName, replyToId = null) {
  const existing = await env.DB.prepare("SELECT * FROM clash_games WHERE chat_id = ?").bind(chatId).first();
  if (existing) {
    if (Date.now() - existing.updated_at > 10 * 60 * 1000) {
      await env.DB.prepare("DELETE FROM clash_games WHERE chat_id = ? AND match_id = ?").bind(chatId, existing.match_id).run();
    } else {
      return existing;
    }
  }

  const riv = RIVALRIES[Math.floor(Math.random() * RIVALRIES.length)];
  const id = randId();
  const state = {
    id, host: hostId, phase: "lobby", lastMsgId: null,
    nameA: riv.a, nameB: riv.b,
    teamA: { [hostId]: hostName }, teamB: {},
    scoreA: 0, scoreB: 0, ball: 0,
    sched: shuffle(["T", "T", "T", "T", "H", "H", "H", "J", "J", "J"]),
    usedT: [], usedH: [], usedJ: [], mvp: {}, cur: null
  };

  const sent = await tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text: lobbyText(state), reply_markup: lobbyKb(state)
  });
  state.lastMsgId = sent?.result?.message_id || null;

  await env.DB.prepare("INSERT OR IGNORE INTO clash_games (chat_id, match_id, state_json, updated_at) VALUES (?, ?, ?, ?)")
    .bind(chatId, id, JSON.stringify(state), Date.now()).run();
  return null;
}

export async function nextClashBall(env, origin, chatId) {
  const row = await env.DB.prepare("SELECT * FROM clash_games WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active /clash match! Type /clash to start." });
  const s = JSON.parse(row.state_json);
  if (s.phase !== "live") return tg(env, "sendMessage", { chat_id: chatId, text: "Match is still in the lobby! Tap Start Match above." });
  return sendBall(env, origin, chatId, s, true);
}

export async function handleClashCallback(env, origin, cb) {
  const parts = (cb.data || "").split(":");
  const action = parts[1];
  const matchId = parts[2];
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Player";
  const toast = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  const row = await env.DB.prepare("SELECT * FROM clash_games WHERE chat_id = ? AND match_id = ?").bind(chatId, matchId).first();
  if (!row) return toast("Match already ended!", true);
  const s = JSON.parse(row.state_json);

  if (action === "j") {
    if (s.phase !== "lobby") return toast("Match already started!", true);
    let side = parts[3];
    delete s.teamA[uid];
    delete s.teamB[uid];
    if (side === "R") side = Object.keys(s.teamA).length <= Object.keys(s.teamB).length ? "A" : "B";
    if (side === "A") s.teamA[uid] = name;
    else s.teamB[uid] = name;

    await env.DB.prepare("UPDATE clash_games SET state_json = ?, updated_at = ? WHERE chat_id = ? AND match_id = ?")
      .bind(JSON.stringify(s), Date.now(), chatId, matchId).run();
    await toast(`Joined ${side === "A" ? s.nameA : s.nameB}!`);
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      text: lobbyText(s), reply_markup: lobbyKb(s)
    });
  }

  if (action === "s") {
    if (s.phase !== "lobby") return toast("Already live!");
    if (!Object.keys(s.teamA).length || !Object.keys(s.teamB).length) {
      return toast("⚠️ Need at least 1 player on BOTH teams to start!", true);
    }
    s.phase = "live";
    s.ball = 1;
    s.lastMsgId = msgId;
    const lock = await env.DB.prepare("UPDATE clash_games SET state_json = ?, updated_at = ? WHERE chat_id = ? AND match_id = ? AND updated_at = ?")
      .bind(JSON.stringify(s), Date.now(), chatId, matchId, row.updated_at).run();
    if (!lock.meta || lock.meta.changes !== 1) return toast("Starting...");
    await toast("Match started!");
    return sendBall(env, origin, chatId, s);
  }

    const resolveBall = async (auto = false) => {
    const phase = phaseInfo(s.ball);
    const q = s.cur;
    s.cur = null;
    const lock = await env.DB.prepare("UPDATE clash_games SET state_json = ?, updated_at = ? WHERE chat_id = ? AND match_id = ? AND updated_at = ?")
      .bind(JSON.stringify(s), Date.now(), chatId, matchId, row.updated_at).run();
    if (!lock.meta || lock.meta.changes !== 1) return;

    const right = [];
    for (const [id, v] of Object.entries(q.votes)) {
      if (v.pick === q.ans) right.push({ id, ...v });
    }
    right.sort((a, b) => a.ts - b.ts);

    let addA = 0, addB = 0;
    const lines = [];
    for (let i = 0; i < right.length; i++) {
      const w = right[i];
      const runs = i === 0 ? 6 : 4;
      const sec = ((Math.max(100, w.ts - q.started)) / 1000).toFixed(1);
      if (w.side === "A") addA += runs; else addB += runs;
      s.mvp[w.id] = { name: w.name, side: w.side, pts: (s.mvp[w.id]?.pts || 0) + runs };
      await recordWin(env, chatId, w.id, w.name, runs, Math.max(500, w.ts - q.started), 1, "clash");
      const tag = w.side === "A" ? esc(s.nameA) : esc(s.nameB);
      lines.push(`${i === 0 ? "⚡" : "🏏"} <b>${esc(w.name)}</b> (${tag}) — <b>+${runs} Runs</b> <i>(${sec}s)</i>`);
    }

    s.scoreA += addA;
    s.scoreB += addB;

    await deleteOldMsg(env, chatId, msgId);
    s.lastMsgId = null;

    const body = lines.length
      ? `<blockquote>${lines.join("\n")}</blockquote>`
      : `<blockquote>• <i>Dot Ball — Nobody got it right!</i></blockquote>`;

    const resMsg =
      `${phase.emoji} <b>BALL ${s.ball}/${TOTAL_BALLS} RESULT</b>${auto ? "  <i>(All Locked!)</i>" : ""}\n\n` +
      `✅ <b>Answer:</b> ${esc(q.reveal)}\n` +
      `🏏 <b>${esc(s.nameA)}</b> <code>+${addA}</code>   |   <b>${esc(s.nameB)}</b> <code>+${addB}</code>\n\n` +
      `${body}\n\n` +
      `📊 <b>SCORE:</b>  <b>${esc(s.nameA)}</b> <code>${s.scoreA}</code>  —  <code>${s.scoreB}</code> <b>${esc(s.nameB)}</b>`;

    await tg(env, "sendMessage", { chat_id: chatId, text: resMsg, parse_mode: "HTML" });

    if (s.ball < TOTAL_BALLS) {
      s.ball += 1;
      return sendBall(env, origin, chatId, s);
    }

    await env.DB.prepare("DELETE FROM clash_games WHERE chat_id = ? AND match_id = ?").bind(chatId, matchId).run();
    const winSide = s.scoreA > s.scoreB ? "A" : s.scoreB > s.scoreA ? "B" : "TIE";
    const winTeam = winSide === "A" ? s.teamA : winSide === "B" ? s.teamB : { ...s.teamA, ...s.teamB };
    const winPts = winSide === "TIE" ? 15 : 30;

    for (const [id, pName] of Object.entries(winTeam)) {
      await recordWin(env, chatId, id, pName, winPts, 5000, 1, "clash");
    }

    const mvpList = Object.entries(s.mvp).sort((a, b) => b[1].pts - a[1].pts);
    let mvpLine = "";
    if (mvpList.length) {
      const [mId, mObj] = mvpList[0];
      await recordWin(env, chatId, mId, mObj.name, 20, 5000, 1, "clash");
      const mTeam = mObj.side === "A" ? esc(s.nameA) : esc(s.nameB);
      mvpLine = `🏅 <b>Match MVP:</b> ${esc(mObj.name)} (${mTeam}) — <b>${mObj.pts} Runs</b> (+20 bonus pts)`;
    }

    const headline = winSide === "TIE"
      ? `🤝 <b>SUPER OVER TIE!</b> (+15 pts each)`
      : `🏆 <b>${esc(winSide === "A" ? s.nameA : s.nameB)} WIN THE CLASH!</b> (+30 pts each)`;

    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text:
        `🏁 <b>FULL-TIME SCORECARD</b>\n\n` +
        `${headline}\n\n` +
        `<blockquote><b>${esc(s.nameA)}</b>  <code>${s.scoreA}</code>  —  <code>${s.scoreB}</code>  <b>${esc(s.nameB)}</b></blockquote>\n` +
        `${mvpLine}\n\nType /clash to start a rematch!`
    });
  };

  if (action === "v") {
    const bNum = parseInt(parts[3], 10);
    const pick = parseInt(parts[4], 10);
    if (s.phase !== "live" || s.ball !== bNum || !s.cur) return toast("Ball already closed!", true);
    const side = s.teamA[uid] ? "A" : s.teamB[uid] ? "B" : null;
    if (!side) return toast("⛔ You're not in this match! Wait for next /clash.", true);
    if (s.cur.votes[uid]) return toast("🔒 Vote already locked!", true);

    s.cur.votes[uid] = { side, name, pick, ts: Date.now() };
    const totalPlayers = Object.keys(s.teamA).length + Object.keys(s.teamB).length;
    const allLocked = Object.keys(s.cur.votes).length >= totalPlayers;

    if (allLocked) {
      await toast(`🔒 Locked: ${s.cur.opts[pick]} — All locked! Revealing...`);
      return resolveBall(true);
    }

    await env.DB.prepare("UPDATE clash_games SET state_json = ?, updated_at = ? WHERE chat_id = ? AND match_id = ?")
      .bind(JSON.stringify(s), Date.now(), chatId, matchId).run();
    return toast(`🔒 Locked: ${s.cur.opts[pick]}`);
  }

  if (action === "r") {
    const bNum = parseInt(parts[3], 10);
    if (s.phase !== "live" || s.ball !== bNum || !s.cur) return toast("Already revealed!", true);
    const elapsed = Date.now() - s.cur.started;
    if (elapsed < BALL_MS) return toast(`⏳ Reveal unlocks in ${Math.ceil((BALL_MS - elapsed) / 1000)}s!`, true);
    await toast("Revealing ball!");
    return resolveBall(false);
  }
}
export async function endClash(env, chatId, name) {
  const row = await env.DB.prepare("SELECT * FROM clash_games WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active /clash match right now!" });
  const s = JSON.parse(row.state_json);
  await deleteOldMsg(env, chatId, s.lastMsgId);
  await env.DB.prepare("DELETE FROM clash_games WHERE chat_id = ? AND match_id = ?").bind(chatId, row.match_id).run();
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🛑 <b>Team Clash closed by ${esc(name)}.</b>` });
}

