import { PLAYERS, esc, randId, tg, cardPngUrl, sendCardPhoto, recordWin } from "./data.js";
import { CATS, HILO_PLAYERS } from "./hilo.js";
import { RIVALRIES, CLASH_TRIVIA } from "./clash_data.js";

const BALL_MS = 15000;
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

function cleanSvg(str) {
  return String(str || "").replace(/[^\x20-\x7E]/g, "").trim();
}

function wrapLines(text, maxChars = 40) {
  const words = cleanSvg(text).split(/\s+/);
  const lines = [];
  let cur = "";
  for (const w of words) {
    if ((cur + " " + w).trim().length > maxChars) {
      if (cur) lines.push(cur);
      cur = w;
    } else {
      cur = (cur + " " + w).trim();
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

export function renderClashSvg(params) {
  const ball = parseInt(params.get("b") || "1", 10);
  const p = phaseInfo(ball);
  const tA = cleanSvg(params.get("ta") || "TEAM A").toUpperCase();
  const tB = cleanSvg(params.get("tb") || "TEAM B").toUpperCase();
  const sA = params.get("sa") || "0";
  const sB = params.get("sb") || "0";
  const kind = cleanSvg(params.get("k") || "TRIVIA").toUpperCase();
  const qText = params.get("q") || "";
  const lines = wrapLines(qText, 38);
  const w = 800, h = 420;

  const qSvg = lines.map((line, i) => {
    const y = 278 + i * 36;
    return `<text x="400" y="${y}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="800" text-anchor="middle">${esc(line)}</text>`;
  }).join("");

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#12131A"/>
      <stop offset="100%" stop-color="#090A0F"/>
    </linearGradient>
    <radialGradient id="glow" cx="50%" cy="0%" r="85%">
      <stop offset="0%" stop-color="${p.color}" stop-opacity="0.18"/>
      <stop offset="100%" stop-color="#090A0F" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#glow)"/>

  <text x="40" y="44" fill="#FFFFFF" fill-opacity="0.85" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="3">PRIME PITCH  ·  TEAM CLASH</text>
  <text x="${w - 40}" y="44" fill="${p.color}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="2" text-anchor="end">BALL ${ball}/${TOTAL_BALLS}  ·  ${p.name}</text>
  <line x1="40" y1="62" x2="${w - 40}" y2="62" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>

  <text x="200" y="114" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="2" text-anchor="middle">${esc(tA)}</text>
  <text x="200" y="164" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${esc(sA)}</text>

  <text x="400" y="148" fill="${p.color}" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" letter-spacing="2" text-anchor="middle">VS</text>

  <text x="600" y="114" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="2" text-anchor="middle">${esc(tB)}</text>
  <text x="600" y="164" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${esc(sB)}</text>

  <line x1="40" y1="194" x2="${w - 40}" y2="194" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>

  <text x="400" y="232" fill="${p.color}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3" text-anchor="middle">${esc(kind)}  ·  +${p.runs} RUNS PER RIGHT PICK</text>
  ${qSvg}
</svg>`;
}

function lobbyText(s) {
  const listA = Object.values(s.teamA).map((n) => `• ${esc(n)}`).join("\n") || "<i>Waiting for players...</i>";
  const listB = Object.values(s.teamB).map((n) => `• ${esc(n)}`).join("\n") || "<i>Waiting for players...</i>";
  return (
    `🏏 <b>PRIME PITCH  •  TEAM CLASH</b>\n` +
    `<b>${esc(s.nameA)}</b>  vs  <b>${esc(s.nameB)}</b>\n\n` +
    `<b>${esc(s.nameA)} (${Object.keys(s.teamA).length})</b>\n<blockquote>${listA}</blockquote>\n` +
    `<b>${esc(s.nameB)} (${Object.keys(s.teamB).length})</b>\n<blockquote>${listB}</blockquote>\n` +
    `📖 <b>HOW TO PLAY</b>\n` +
    `• Join a team &amp; tap the right option each ball (15s)\n` +
    `• Every right pick scores: <b>+4</b> (Balls 1-3) · <b>+6</b> (4-7) · <b>+8</b> (8-10)\n` +
    `• Fastest right pick adds <b>+2 Bonus Runs</b>\n\n` +
    `🏆 <b>Rewards:</b> Winning Team <b>+30 pts</b>  •  Match MVP <b>+20 pts</b>`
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

    return { kind: "TRIVIA", cardQ: q.q, prompt: esc(q.q), opts: q.o, ans: q.a, reveal: q.o[q.a] };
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
          kind: "STAT DUEL",
          cardQ: `Who has more ${cat.label}? ${p1.n} vs ${p2.n}`,
          prompt: `Who has more <b>${esc(cat.label)}</b>?\n<b>${esc(p1.n)}</b>  vs  <b>${esc(p2.n)}</b>`,
          opts: [p1.n, p2.n],
          ans: v1 > v2 ? 0 : 1,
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
  const plainPath = pick.p.path.map(([t, y]) => `${t} (${y})`).join(" -> ");
  const htmlPath = pick.p.path.map(([t, y]) => `<b>${t}</b> (${y})`).join(" ➔ ");
  return {
    kind: "IPL JOURNEY",
    cardQ: plainPath,
    prompt: `Guess the player from this IPL path:\n<blockquote>${htmlPath}</blockquote>`,
    opts,
    ans: opts.indexOf(pick.p.name),
    reveal: pick.p.name
  };
}

async function sendBall(env, origin, chatId, s) {
  const phase = phaseInfo(s.ball);
  const q = await buildBall(env, chatId, s);
  s.cur = { ...q, votes: {}, started: Date.now() };

  await env.DB.prepare("UPDATE clash_games SET state_json = ?, updated_at = ? WHERE chat_id = ? AND match_id = ?")
    .bind(JSON.stringify(s), Date.now(), chatId, s.id).run();

  const btnRows = [];
  for (let i = 0; i < q.opts.length; i += 2) {
    const row = [{ text: q.opts[i], callback_data: `cl:v:${s.id}:${s.ball}:${i}` }];
    if (q.opts[i + 1]) row.push({ text: q.opts[i + 1], callback_data: `cl:v:${s.id}:${s.ball}:${i + 1}` });
    btnRows.push(row);
  }
  btnRows.push([{ text: "🔓 Reveal Ball (15s)", callback_data: `cl:r:${s.id}:${s.ball}` }]);

  const qs = new URLSearchParams({
    b: String(s.ball), ta: s.nameA, tb: s.nameB,
    sa: String(s.scoreA), sb: String(s.scoreB),
    k: q.kind, q: q.cardQ, t: String(Date.now())
  }).toString();
  const png = cardPngUrl(origin, `/img/clash?${qs}`);

  const caption =
    `${phase.emoji} <b>BALL ${s.ball}/${TOTAL_BALLS}  •  ${phase.name}</b>\n\n` +
    `<b>${esc(s.nameA)}</b>  ${s.scoreA}  —  ${s.scoreB}  <b>${esc(s.nameB)}</b>\n\n` +
    `🎯 Right pick: <b>+${phase.runs} Runs</b>  ·  ⚡ Fastest: <b>+2 Bonus</b>`;

  const fallback = `${caption}\n\n📌 <i>${q.kind}</i>\n${q.prompt}`;

  await sendCardPhoto(env, chatId, png, caption, { inline_keyboard: btnRows }, fallback, null, true);
}

export async function startClash(env, origin, chatId, hostId, hostName, replyToId = null) {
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
    id, host: hostId, phase: "lobby",
    nameA: riv.a, nameB: riv.b,
    teamA: { [hostId]: hostName }, teamB: {},
    scoreA: 0, scoreB: 0, ball: 0,
    sched: shuffle(["T", "T", "T", "T", "H", "H", "H", "J", "J", "J"]),
    usedT: [], usedH: [], usedJ: [], mvp: {}, cur: null
  };

  await env.DB.prepare("INSERT OR IGNORE INTO clash_games (chat_id, match_id, state_json, updated_at) VALUES (?, ?, ?, ?)")
    .bind(chatId, id, JSON.stringify(state), Date.now()).run();

  await tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text: lobbyText(state), reply_markup: lobbyKb(state)
  });
  return null;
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
    await toast("Match started!");
    await tg(env, "editMessageText", {
      chat_id: chatId, message_id: msgId, parse_mode: "HTML",
      text: `🏏 <b>MATCH LIVE: ${esc(s.nameA)} vs ${esc(s.nameB)}</b>\n10 Balls  •  Every right pick scores runs!`
    });
    return sendBall(env, origin, chatId, s);
  }

  if (action === "v") {
    const bNum = parseInt(parts[3], 10);
    const pick = parseInt(parts[4], 10);
    if (s.phase !== "live" || s.ball !== bNum || !s.cur) return toast("Ball already closed!", true);
    const side = s.teamA[uid] ? "A" : s.teamB[uid] ? "B" : null;
    if (!side) return toast("⛔ You're not in this match! Wait for next /clash.", true);
    if (s.cur.votes[uid]) return toast("🔒 Vote already locked!", true);

    s.cur.votes[uid] = { side, name, pick, ts: Date.now() };
    await env.DB.prepare("UPDATE clash_games SET state_json = ?, updated_at = ? WHERE chat_id = ? AND match_id = ?")
      .bind(JSON.stringify(s), Date.now(), chatId, matchId).run();
    return toast(`🔒 Locked: ${s.cur.opts[pick]}`);
  }

  if (action === "r") {
    const bNum = parseInt(parts[3], 10);
    if (s.phase !== "live" || s.ball !== bNum || !s.cur) return toast("Already revealed!", true);
    const elapsed = Date.now() - s.cur.started;
    if (elapsed < BALL_MS) return toast(`⏳ Reveal unlocks in ${Math.ceil((BALL_MS - elapsed) / 1000)}s!`, true);

    await toast("Revealing ball...");
    const phase = phaseInfo(s.ball);
    const q = s.cur;
    const right = [];

    for (const [id, v] of Object.entries(q.votes)) {
      if (v.pick === q.ans) right.push({ id, ...v });
    }
    right.sort((a, b) => a.ts - b.ts);

    const scorerLines = [];
    for (let i = 0; i < right.length; i++) {
      const r = right[i];
      const earned = phase.runs + (i === 0 ? 2 : 0);
      if (r.side === "A") s.scoreA += earned;
      else s.scoreB += earned;
      s.mvp[r.id] = { name: r.name, pts: (s.mvp[r.id]?.pts || 0) + earned };
      const tag = r.side === "A" ? s.nameA : s.nameB;
      scorerLines.push(`${i === 0 ? "⚡" : "✅"} <b>${esc(r.name)}</b> (${esc(tag)})  <b>+${earned} Runs</b>`);
    }

    const scorersBlock = scorerLines.length
      ? `\n\n<blockquote>${scorerLines.slice(0, 8).join("\n")}</blockquote>`
      : `\n\n<i>▫️ Dot Ball — nobody picked the right answer!</i>`;

    const resCaption =
      `${phase.emoji} <b>BALL ${s.ball}/${TOTAL_BALLS} RESULT</b>\n\n` +
      `✅ Answer: <b>${esc(q.reveal)}</b>${scorersBlock}\n\n` +
      `📊 <b>${esc(s.nameA)}</b>  ${s.scoreA}  —  ${s.scoreB}  <b>${esc(s.nameB)}</b>`;

    const edit = await tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption: resCaption, parse_mode: "HTML" });
    if (!edit || !edit.ok) {
      await tg(env, "editMessageText", { chat_id: chatId, message_id: msgId, text: resCaption, parse_mode: "HTML" });
    }

    if (s.ball < TOTAL_BALLS) {
      s.ball += 1;
      return sendBall(env, origin, chatId, s);
    }

    await env.DB.prepare("DELETE FROM clash_games WHERE chat_id = ? AND match_id = ?").bind(chatId, matchId).run();
    const winSide = s.scoreA > s.scoreB ? "A" : s.scoreB > s.scoreA ? "B" : "TIE";
    const winTeam = winSide === "A" ? s.teamA : winSide === "B" ? s.teamB : { ...s.teamA, ...s.teamB };
    const winPts = winSide === "TIE" ? 15 : 30;

    for (const [id, pName] of Object.entries(winTeam)) {
      await recordWin(env, chatId, id, pName, winPts, 5000, 1);
    }

    const mvpList = Object.entries(s.mvp).sort((a, b) => b[1].pts - a[1].pts);
    let mvpLine = "";
    if (mvpList.length) {
      const [mId, mObj] = mvpList[0];
      await recordWin(env, chatId, mId, mObj.name, 20, 5000, 1);
      mvpLine = `\n\n🏅 <b>Match MVP:</b> ${esc(mObj.name)} (${mObj.pts} Runs • +20 bonus pts)`;
    }

    const headline = winSide === "TIE"
      ? `🤝 <b>SUPER OVER TIE!</b> (+15 pts each)`
      : `🏆 <b>${esc(winSide === "A" ? s.nameA : s.nameB)} WIN THE CLASH!</b> (+30 pts each)`;

    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text:
        `🏁 <b>FULL-TIME SCORECARD</b>\n\n` +
        `${headline}\n\n` +
        `<blockquote><b>${esc(s.nameA)}</b>   ${s.scoreA}  —  ${s.scoreB}   <b>${esc(s.nameB)}</b></blockquote>` +
        `${mvpLine}\n\nType /clash to start a rematch!`
    });
  }
}

export async function endClash(env, chatId, name) {
  const row = await env.DB.prepare("SELECT * FROM clash_games WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active /clash match right now!" });
  await env.DB.prepare("DELETE FROM clash_games WHERE chat_id = ? AND match_id = ?").bind(chatId, row.match_id).run();
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🛑 <b>Team Clash closed by ${esc(name)}.</b>` });
}
