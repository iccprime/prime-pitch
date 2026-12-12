import { PLAYERS, esc, randId, tg, recordWin } from "./data.js";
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
  if (ball <= 3) return { name: "POWERPLAY", diff: "E", runs: 4, emoji: "🟢" };
  if (ball <= 7) return { name: "MIDDLE OVERS", diff: "M", runs: 6, emoji: "🟡" };
  return { name: "DEATH OVERS", diff: "C", runs: 8, emoji: "🔴" };
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function lobbyText(s) {
  const listA = Object.values(s.teamA).map((n) => `• ${esc(n)}`).join("\n") || "<i>Waiting for players...</i>";
  const listB = Object.values(s.teamB).map((n) => `• ${esc(n)}`).join("\n") || "<i>Waiting for players...</i>";
  return (
    `🏏 <b>PRIME PITCH  •  TEAM CLASH</b>\n` +
    `<b>${esc(s.nameA)}</b>  vs  <b>${esc(s.nameB)}</b>\n\n` +
    `<b>${esc(s.nameA)} (${Object.keys(s.teamA).length})</b>\n<blockquote>${listA}</blockquote>\n` +
    `<b>${esc(s.nameB)} (${Object.keys(s.teamB).length})</b>\n<blockquote>${listB}</blockquote>\n` +
    `⚡ 10 Balls (Trivia + Hilo + Journey)  •  15s per ball\n` +
    `🏆 Winners: <b>+30 pts</b>  •  MVP: <b>+20 pts</b>`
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

  // 1. TRIVIA MCQ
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

    return { kind: "TRIVIA", prompt: esc(q.q), opts: q.o, ans: q.a, reveal: q.o[q.a] };
  }

  // 2. LIVE HILO STAT DUEL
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
        const ans = v1 > v2 ? 0 : 1;
        return {
          kind: "STAT DUEL",
          prompt: `Who has more <b>${esc(cat.label)}</b>?\n<b>${esc(p1.n)}</b>  vs  <b>${esc(p2.n)}</b>`,
          opts: [p1.n, p2.n],
          ans,
          reveal: `${p1.n} (${v1.toLocaleString()}) vs ${p2.n} (${v2.toLocaleString()})`
        };
      }
    }
  }

  // 3. MINI IPL JOURNEY
  const pool = PLAYERS.map((p, i) => ({ p, i })).filter((x) => !s.usedJ.includes(x.i));
  const pick = pool[Math.floor(Math.random() * pool.length)] || { p: PLAYERS[0], i: 0 };
  s.usedJ.push(pick.i);
  const decoys = shuffle(PLAYERS.filter((_, i) => i !== pick.i)).slice(0, 3).map((x) => x.name);
  const opts = shuffle([pick.p.name, ...decoys]);
  const path = pick.p.path.map(([t, y]) => `<b>${t}</b> (${y})`).join(" ➔ ");
  return {
    kind: "IPL JOURNEY",
    prompt: `Guess the player from this IPL path:\n<blockquote>${path}</blockquote>`,
    opts,
    ans: opts.indexOf(pick.p.name),
    reveal: pick.p.name
  };
}

async function sendBall(env, chatId, s) {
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

  const text =
    `${phase.emoji} <b>BALL ${s.ball}/${TOTAL_BALLS}  •  ${phase.name}</b>  (+${phase.runs} Runs)\n` +
    `<b>${esc(s.nameA)}</b> ${s.scoreA}  —  ${s.scoreB} <b>${esc(s.nameB)}</b>\n\n` +
    `📌 <i>${q.kind}</i>\n${q.prompt}`;

  await tg(env, "sendMessage", {
    chat_id: chatId, text, parse_mode: "HTML",
    reply_markup: { inline_keyboard: btnRows }
  });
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

export async function handleClashCallback(env, cb) {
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

  // JOIN TEAM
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

  // START MATCH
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
      text: `🏏 <b>MATCH LIVE: ${esc(s.nameA)} vs ${esc(s.nameB)}</b>\n10 Balls • Get ready!`
    });
    return sendBall(env, chatId, s);
  }

  // VOTE ON BALL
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

  // REVEAL BALL
  if (action === "r") {
    const bNum = parseInt(parts[3], 10);
    if (s.phase !== "live" || s.ball !== bNum || !s.cur) return toast("Already revealed!", true);
    const elapsed = Date.now() - s.cur.started;
    if (elapsed < BALL_MS) return toast(`⏳ Reveal unlocks in ${Math.ceil((BALL_MS - elapsed) / 1000)}s!`, true);

    await toast("Revealing ball...");
    const phase = phaseInfo(s.ball);
    const q = s.cur;
    let cA = 0, cB = 0;
    const right = [];

    for (const [id, v] of Object.entries(q.votes)) {
      if (v.pick === q.ans) {
        if (v.side === "A") cA++; else cB++;
        right.push({ id, ...v });
        s.mvp[id] = { name: v.name, pts: (s.mvp[id]?.pts || 0) + 1 };
      }
    }
    right.sort((a, b) => a.ts - b.ts);
    let fastLine = "";
    if (right.length) {
      const f = right[0];
      s.mvp[f.id].pts += 2;
      fastLine = `\n⚡ Fastest: <b>${esc(f.name)}</b> (+2 MVP)`;
    }

    const rateA = cA / Math.max(1, Object.keys(s.teamA).length);
    const rateB = cB / Math.max(1, Object.keys(s.teamB).length);
    let ballVerdict = "▫️ Dot Ball (0 Runs)";
    if (rateA > rateB) {
      s.scoreA += phase.runs;
      ballVerdict = `🏏 <b>${esc(s.nameA)}</b> takes the ball! (+${phase.runs} Runs)`;
    } else if (rateB > rateA) {
      s.scoreB += phase.runs;
      ballVerdict = `🏏 <b>${esc(s.nameB)}</b> takes the ball! (+${phase.runs} Runs)`;
    } else if (cA > 0 && cB > 0) {
      const half = phase.runs / 2;
      s.scoreA += half;
      s.scoreB += half;
      ballVerdict = `🤝 Tied Ball! (+${half} Runs each)`;
    }

    const resMsg =
      `${phase.emoji} <b>BALL ${s.ball}/${TOTAL_BALLS} RESULT</b>\n\n` +
      `✅ Answer: <b>${esc(q.reveal)}</b>\n` +
      `${ballVerdict}${fastLine}\n\n` +
      `📊 <b>${esc(s.nameA)}</b> ${s.scoreA}  —  ${s.scoreB} <b>${esc(s.nameB)}</b>`;

    await tg(env, "editMessageText", { chat_id: chatId, message_id: msgId, text: resMsg, parse_mode: "HTML" });

    // NEXT BALL OR FULL SCORECARD
    if (s.ball < TOTAL_BALLS) {
      s.ball += 1;
      return sendBall(env, chatId, s);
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
      mvpLine = `\n🏅 <b>Match MVP:</b> ${esc(mObj.name)} (+20 bonus pts)`;
    }

    const headline = winSide === "TIE"
      ? `🤝 <b>SUPER OVER TIE!</b> (+15 pts each)`
      : `🏆 <b>${esc(winSide === "A" ? s.nameA : s.nameB)} WIN THE CLASH!</b> (+30 pts each)`;

    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text:
        `🏁 <b>FULL-TIME SCORECARD</b>\n\n` +
        `${headline}\n` +
        `<blockquote><b>${esc(s.nameA)}</b>  ${s.scoreA}  —  ${s.scoreB}  <b>${esc(s.nameB)}</b></blockquote>` +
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
