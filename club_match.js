import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { getCardById } from "./club_pool.js";
import { ensureClubUser } from "./club.js";

export const CLUB_MATCH_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_matches (
    chat_id TEXT PRIMARY KEY, match_id TEXT, state_json TEXT, updated_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS club_reports (
    match_id TEXT PRIMARY KEY, report_json TEXT, created_at INTEGER
  )`
];

const BAT_TACTICS = [
  { id: 0, name: "Anchor", ico: "🛡️" },
  { id: 1, name: "Rotate", ico: "🔄" },
  { id: 2, name: "Counter", ico: "⚡" },
  { id: 3, name: "Assault", ico: "🔥" },
  { id: 4, name: "Improvise", ico: "🎭" }
];

const BWL_TACTICS = [
  { id: 0, name: "Stumps", ico: "🎯" },
  { id: 1, name: "Pace-Off", ico: "🐢" },
  { id: 2, name: "Ring Squeeze", ico: "🔒" },
  { id: 3, name: "Boundary Wall", ico: "🧱" },
  { id: 4, name: "Bait & Trap", ico: "🪤" }
];

// 5x5 Advantage Matrix [bat][bwl]: positive = batter wins, negative = bowler wins
const MATRIX = [
  [ 1,  2, -2,  1, -1], // Anchor
  [ 1,  1, -2,  2,  0], // Rotate
  [ 2, -2,  1, -1,  2], // Counter
  [-1, -2,  2, -2,  3], // Assault
  [-2,  2,  1,  2, -2]  // Improvise
];

const PITCHES = {
  green: { name: "Green Seam", ico: "🟢", pace: 6, spin: -2, bat: -2 },
  dry:   { name: "Dry Turn", ico: "🟤", pace: -2, spin: 6, bat: -2 },
  flat:  { name: "Flat Belter", ico: "🟡", pace: -3, spin: -3, bat: 6 }
};

async function loadXi(env, userId) {
  const res = await env.DB.prepare(
    "SELECT * FROM club_cards WHERE user_id = ? AND xi_slot > 0 ORDER BY xi_slot ASC"
  ).bind(userId).all();
  return (res.results || []).map((r) => {
    const c = getCardById(r.card_id, r.upgrade);
    return c ? { uid: r.uid, ...c, runs: 0, balls: 0, fours: 0, sixes: 0, out: false, overs: 0, wkts: 0, conc: 0, m50: false, m100: false, m3w: false, m5w: false } : null;
  }).filter(Boolean);
}

function makeInnings(batTeam, bwlTeam) {
  return {
    bat: batTeam, bwl: bwlTeam,
    runs: 0, wkts: 0, over: 0,
    striker: 0, nonStriker: 1, nextBat: 2,
    bowlerIdx: -1, lastBowler: -1,
    batPick: null, bwlPick: null,
    log: [], tacWins: { bat: 0, bwl: 0 }
  };
}

function getBowlers(team) {
  return team.xi.map((p, i) => ({ p, i })).sort((a, b) => b.p.bwl - a.p.bwl).slice(0, 6);
}

function simOver(s, inn, batT, bwlT) {
  const batTeam = s[inn.bat];
  const bwlTeam = s[inn.bwl];
  const bowler = bwlTeam.xi[inn.bowlerIdx];
  const pitch = PITCHES[s.pitch] || PITCHES.flat;
  const adv = MATRIX[batT][bwlT];
  if (adv > 0) inn.tacWins.bat++;
  else if (adv < 0) inn.tacWins.bwl++;

  const balls = [];
  const miles = [];
  let streakW = 0;

  for (let b = 0; b < 6; b++) {
    if (inn.wkts >= 10 || (s.target && inn.runs >= s.target)) break;
    const batter = batTeam.xi[inn.striker];
    const pMod = bowler.style === "SPIN" ? pitch.spin : pitch.pace;
    const diff = (batter.bat + pitch.bat + batter.clutch * 0.15) - (bowler.bwl + pMod + bowler.clutch * 0.15) + adv * 7;
    const aggr = batT >= 3 ? 8 : batT === 2 ? 4 : 0;

    const wktProb = Math.max(0.03, Math.min(0.32, 0.095 - diff * 0.0025 + aggr * 0.006));
    const roll = Math.random();

    batter.balls++;
    if (roll < wktProb) {
      inn.wkts++;
      batter.out = true;
      bowler.wkts++;
      streakW++;
      balls.push("W");

      if (streakW === 3) miles.push({ title: "HAT-TRICK!", player: bowler.name, stat: `${bowler.wkts}/${bowler.conc}`, club: bwlTeam.club, color: "#FF4D6D" });
      if (bowler.wkts === 3 && !bowler.m3w) { bowler.m3w = true; miles.push({ title: "3-WICKET HAUL", player: bowler.name, stat: `3/${bowler.conc}`, club: bwlTeam.club, color: "#34D399" }); }
      if (bowler.wkts === 5 && !bowler.m5w) { bowler.m5w = true; miles.push({ title: "5-WICKET HAUL", player: bowler.name, stat: `5/${bowler.conc}`, club: bwlTeam.club, color: "#F5B841" }); }

      if (inn.wkts < 10) {
        inn.striker = inn.nextBat++;
      }
      continue;
    }

    streakW = 0;
    const rRoll = Math.random() + diff * 0.004 + aggr * 0.012;
    let r = 0;
    if (rRoll > 0.92) r = 6;
    else if (rRoll > 0.74) r = 4;
    else if (rRoll > 0.56) r = 2;
    else if (rRoll > 0.28) r = 1;
    else r = 0;

    inn.runs += r;
    batter.runs += r;
    bowler.conc += r;
    if (r === 4) batter.fours++;
    if (r === 6) batter.sixes++;
    balls.push(String(r));

    if (batter.runs >= 50 && !batter.m50) { batter.m50 = true; miles.push({ title: "HALF-CENTURY!", player: batter.name, stat: `${batter.runs} (${batter.balls})`, club: batTeam.club, color: "#38BDF8" }); }
    if (batter.runs >= 100 && !batter.m100) { batter.m100 = true; miles.push({ title: "CENTURY!", player: batter.name, stat: `${batter.runs} (${batter.balls})`, club: batTeam.club, color: "#F5B841" }); }

    if (r % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
  }

  bowler.overs++;
  inn.over++;
  inn.lastBowler = inn.bowlerIdx;
  inn.bowlerIdx = -1;
  inn.batPick = null;
  inn.bwlPick = null;
  [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];

  const ovLine = `Ov ${inn.over}: ${bowler.name.split(" ").pop()} — [${balls.join(" ")}]`;
  inn.log.push(ovLine);
  return { balls, miles, ovLine, batT, bwlT, adv };
}

function matchBoardText(s, lastSummary = "") {
  const inn = s.inn;
  const batT = s[inn.bat];
  const bwlT = s[inn.bwl];
  const p1 = batT.xi[inn.striker];
  const p2 = batT.xi[inn.nonStriker];
  const pitch = PITCHES[s.pitch];
  const tgt = s.target ? `  ·  🎯 Target: <b>${s.target}</b> (Need ${Math.max(0, s.target - inn.runs)} in ${(s.overs - inn.over) * 6}b)` : "";

  let status = "";
  if (inn.bowlerIdx < 0) {
    status = `⚾ <b>${esc(bwlT.club)}</b>: Pick your bowler for Over ${inn.over + 1}`;
  } else {
    const bwl = bwlT.xi[inn.bowlerIdx];
    const bSt = inn.batPick !== null ? "✅ Locked" : "⏳ Picking...";
    const wSt = inn.bwlPick !== null ? "✅ Locked" : "⏳ Picking...";
    status =
      `⚾ Bowling: <b>${esc(bwl.name)}</b> (${bwl.wkts}/${bwl.conc})\n` +
      `🏏 ${esc(batT.club)}: ${bSt}   |   ⚾ ${esc(bwlT.club)}: ${wSt}`;
  }

  return (
    `🏟️ <b>${esc(s.home.club)} vs ${esc(s.away.club)}</b>  <i>(${s.overs} Ov · ${pitch.ico} ${pitch.name})</i>\n\n` +
    `<blockquote>📊 <b>${esc(batT.club)}: ${inn.runs}/${inn.wkts}</b>  (${inn.over}/${s.overs} ov)${tgt}\n` +
    `🏏 ${esc(p1.name)}* <b>${p1.runs}</b>(${p1.balls})  ·  ${esc(p2.name)} <b>${p2.runs}</b>(${p2.balls})</blockquote>\n` +
    (lastSummary ? `${lastSummary}\n\n` : "\n") +
    `${status}`
  );
}

function matchBoardKb(s) {
  const inn = s.inn;
  const rows = [];
  if (inn.bowlerIdx < 0) {
    const bwls = getBowlers(s[inn.bwl]).filter((x) => x.i !== inn.lastBowler);
    for (let i = 0; i < bwls.length; i += 2) {
      const r = [{ text: `⚾ ${bwls[i].p.name.split(" ").pop()} (${bwls[i].p.bwl})`, callback_data: `cm:bwl:${s.id}:${bwls[i].i}` }];
      if (bwls[i + 1]) r.push({ text: `⚾ ${bwls[i + 1].p.name.split(" ").pop()} (${bwls[i + 1].p.bwl})`, callback_data: `cm:bwl:${s.id}:${bwls[i + 1].i}` });
      rows.push(r);
    }
  } else {
    rows.push(BAT_TACTICS.slice(0, 3).map((t) => ({ text: `🏏 ${t.ico} ${t.name}`, callback_data: `cm:tac:${s.id}:b:${t.id}` })));
    rows.push(BAT_TACTICS.slice(3).map((t) => ({ text: `🏏 ${t.ico} ${t.name}`, callback_data: `cm:tac:${s.id}:b:${t.id}` })));
    rows.push(BWL_TACTICS.slice(0, 3).map((t) => ({ text: `⚾ ${t.ico} ${t.name}`, callback_data: `cm:tac:${s.id}:w:${t.id}` })));
    rows.push(BWL_TACTICS.slice(3).map((t) => ({ text: `⚾ ${t.ico} ${t.name}`, callback_data: `cm:tac:${s.id}:w:${t.id}` })));
  }
  rows.push([{ text: "⏱️ Auto-Play (45s AFK)", callback_data: `cm:afk:${s.id}` }]);
  return { inline_keyboard: rows };
}

export async function startClubMatch(env, chatId, userId, firstName, overs = 5, replyToId = null) {
  const ex = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (ex && Date.now() - ex.updated_at < 15 * 60 * 1000) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ A Cricket Club match is already active here! Use /resume or /forfeit." });
  }
  if (ex) await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();

  const { user } = await ensureClubUser(env, userId, firstName);
  const xi = await loadXi(env, userId);
  if (xi.length < 11) return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ Run /autoset first to fill all 11 XI slots!" });

  const id = randId();
  const state = {
    id, phase: "lobby", overs: overs === 2 ? 2 : 5, pitch: "flat",
    home: { uid: userId, name: firstName, club: user.club_name, xi },
    away: null, innNum: 1, target: null, inn1: null, inn: null, msgId: null
  };

  const sent = await tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text:
      `🏟️ <b>CRICKET CLUB  •  1v1 MATCH CHALLENGE</b>\n\n` +
      `👑 <b>Host (Home):</b> ${esc(user.club_name)}\n` +
      `🏏 <b>Format:</b> ${state.overs} Overs Tactical 5×5\n` +
      `<i>Home picks Pitch · Away wins Toss!</i>\n\n` +
      `Tap below to accept the challenge:`,
    reply_markup: {
      inline_keyboard: [
        [{ text: "⚔️ Accept Challenge (5 Ov)", callback_data: `cm:join:${id}:5` }, { text: "⚡ Quick Blitz (2 Ov)", callback_data: `cm:join:${id}:2` }],
        [{ text: "❌ Cancel", callback_data: `cm:cancel:${id}` }]
      ]
    }
  });
  state.msgId = sent?.result?.message_id || null;
  await env.DB.prepare("INSERT OR REPLACE INTO club_matches (chat_id, match_id, state_json, updated_at) VALUES (?, ?, ?, ?)")
    .bind(chatId, id, JSON.stringify(state), Date.now()).run();
}

export async function resumeClubMatch(env, chatId) {
  const row = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Cricket Club match. Type /play to start one!" });
  const s = JSON.parse(row.state_json);
  if (s.phase !== "live") return tg(env, "sendMessage", { chat_id: chatId, text: "Match is still in setup! Use the buttons above or /forfeit." });
  const sent = await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: matchBoardText(s), reply_markup: matchBoardKb(s) });
  if (sent?.result?.message_id) {
    s.msgId = sent.result.message_id;
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
  }
}

export async function forfeitClubMatch(env, chatId, userId, name) {
  const row = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Cricket Club match." });
  await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🏳️ Cricket Club match ended by <b>${esc(name)}</b>.` });
}

async function finalizeMatch(env, origin, chatId, s) {
  await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();
  const i1 = s.inn1, i2 = s.inn;
  const t1 = s[i1.bat], t2 = s[i2.bat];
  const winner = i2.runs > i1.runs ? t2 : i1.runs > i2.runs ? t1 : null;
  const loser = winner ? (winner.uid === t1.uid ? t2 : t1) : null;

  // Pick POTM
  const allP = [...s.home.xi.map((p) => ({ ...p, club: s.home.club })), ...s.away.xi.map((p) => ({ ...p, club: s.away.club }))];
  allP.sort((a, b) => (b.runs + b.wkts * 25) - (a.runs + a.wkts * 25));
  const potm = allP[0];

  // Update D1 stats & Pitch Coins
  const stmts = [];
  if (winner && loser) {
    stmts.push(env.DB.prepare("UPDATE club_users SET wins = wins + 1, coins = coins + 120 WHERE user_id = ?").bind(winner.uid));
    stmts.push(env.DB.prepare("UPDATE club_users SET losses = losses + 1, coins = coins + 40 WHERE user_id = ?").bind(loser.uid));
  } else {
    stmts.push(env.DB.prepare("UPDATE club_users SET coins = coins + 70 WHERE user_id = ?").bind(s.home.uid));
    stmts.push(env.DB.prepare("UPDATE club_users SET coins = coins + 70 WHERE user_id = ?").bind(s.away.uid));
  }
  for (const p of allP) {
    if (p.balls > 0 || p.overs > 0) {
      stmts.push(env.DB.prepare("UPDATE club_cards SET runs = runs + ?, wickets = wickets + ?, matches = matches + 1, potm = potm + ? WHERE uid = ?")
        .bind(p.runs, p.wkts, p.uid === potm.uid ? 1 : 0, p.uid));
    }
  }
  stmts.push(env.DB.prepare("INSERT OR REPLACE INTO club_reports (match_id, report_json, created_at) VALUES (?, ?, ?)")
    .bind(s.id, JSON.stringify({ s, winner: winner?.club || "TIE", potm }), Date.now()));
  await env.DB.batch(stmts);

  const margin = !winner
    ? `🤝 <b>MATCH TIED!</b> (+70 🪙 each)`
    : winner.uid === t2.uid
      ? `🏆 <b>${esc(t2.club)} WON BY ${10 - i2.wkts} WICKETS!</b> (+120 🪙)`
      : `🏆 <b>${esc(t1.club)} WON BY ${i1.runs - i2.runs} RUNS!</b> (+120 🪙)`;

  const pdfUrl = `${origin}/report/club?id=${encodeURIComponent(s.id)}`;
  return tg(env, "editMessageText", {
    chat_id: chatId, message_id: s.msgId, parse_mode: "HTML",
    text:
      `🏁 <b>FULL-TIME  •  CRICKET CLUB</b>\n\n` +
      `${margin}\n\n` +
      `<blockquote>🏏 <b>${esc(t1.club)}:</b> ${i1.runs}/${i1.wkts} (${i1.over} ov)\n` +
      `🏏 <b>${esc(t2.club)}:</b> ${i2.runs}/${i2.wkts} (${i2.over} ov)\n` +
      `🏅 <b>POTM:</b> ${esc(potm.name)} (${potm.runs}r · ${potm.wkts}w)</blockquote>\n\n` +
      `<i>Tap below to view or save the Luxury Tactical PDF Report:</i>`,
    reply_markup: { inline_keyboard: [[{ text: "📄 Open Tactical PDF Report", url: pdfUrl }]] }
  });
}

export async function handleClubMatchCallback(env, origin, cb) {
  const parts = (cb.data || "").split(":");
  const act = parts[1], mid = parts[2];
  const chatId = String(cb.message.chat.id);
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Player";
  const toast = (t, a = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text: t, show_alert: a });

  const row = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ? AND match_id = ?").bind(chatId, mid).first();
  if (!row) return toast("Match ended or expired!", true);
  const s = JSON.parse(row.state_json);

  if (act === "cancel") {
    if (uid !== s.home.uid) return toast("Only the host can cancel!", true);
    await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();
    await toast("Cancelled");
    return tg(env, "deleteMessage", { chat_id: chatId, message_id: s.msgId });
  }

  if (act === "join") {
    if (s.phase !== "lobby") return toast("Already started!", true);
    if (uid === s.home.uid) return toast("You can't play yourself! Wait for a friend.", true);
    const { user } = await ensureClubUser(env, uid, name);
    const xi = await loadXi(env, uid);
    if (xi.length < 11) return toast("Run /autoset first to fill your 11!", true);

    s.overs = parseInt(parts[3] || "5", 10);
    s.away = { uid, name, club: user.club_name, xi };
    s.phase = "pitch";
    const lock = await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ? AND updated_at = ?")
      .bind(JSON.stringify(s), Date.now(), chatId, row.updated_at).run();
    if (!lock.meta?.changes) return toast("Already joined!");

    await toast("Challenge accepted!");
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: s.msgId, parse_mode: "HTML",
      text: `🏟️ <b>${esc(s.home.club)} vs ${esc(s.away.club)}</b> (${s.overs} Ov)\n\n👑 <b>${esc(s.home.club)} (Home)</b>: Select the Pitch Surface:`,
      reply_markup: { inline_keyboard: [[
        { text: "🟢 Green Seam", callback_data: `cm:pitch:${mid}:green` },
        { text: "🟤 Dry Turn", callback_data: `cm:pitch:${mid}:dry` },
        { text: "🟡 Flat Belter", callback_data: `cm:pitch:${mid}:flat` }
      ]] }
    });
  }

  if (act === "pitch") {
    if (s.phase !== "pitch" || uid !== s.home.uid) return toast("Only Home Captain picks the pitch!", true);
    s.pitch = parts[3] || "flat";
    s.phase = "toss";
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("Pitch locked!");
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: s.msgId, parse_mode: "HTML",
      text: `🪙 <b>TOSS TIME!</b>  (${PITCHES[s.pitch].ico} ${PITCHES[s.pitch].name})\n\n✈️ <b>${esc(s.away.club)} (Away)</b> wins the toss! Choose:`,
      reply_markup: { inline_keyboard: [[
        { text: "🏏 Bat First", callback_data: `cm:toss:${mid}:bat` },
        { text: "⚾ Bowl First", callback_data: `cm:toss:${mid}:bowl` }
      ]] }
    });
  }

  if (act === "toss") {
    if (s.phase !== "toss" || uid !== s.away.uid) return toast("Only Away Captain calls the toss!", true);
    const batFirst = parts[3] === "bat" ? "away" : "home";
    const bwlFirst = batFirst === "away" ? "home" : "away";
    s.phase = "live";
    s.inn = makeInnings(batFirst, bwlFirst);
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("Match Live!");
    return tg(env, "editMessageText", { chat_id: chatId, message_id: s.msgId, parse_mode: "HTML", text: matchBoardText(s), reply_markup: matchBoardKb(s) });
  }

  if (s.phase !== "live") return toast("Not live!", true);
  const inn = s.inn;
  const batUid = s[inn.bat].uid;
  const bwlUid = s[inn.bwl].uid;

  if (act === "bwl") {
    if (uid !== bwlUid) return toast("Only the bowling captain picks the bowler!", true);
    if (inn.bowlerIdx >= 0) return toast("Bowler already locked!");
    inn.bowlerIdx = parseInt(parts[3], 10);
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("Bowler locked!");
    return tg(env, "editMessageText", { chat_id: chatId, message_id: s.msgId, parse_mode: "HTML", text: matchBoardText(s), reply_markup: matchBoardKb(s) });
  }

  const resolveIfReady = async () => {
    const res = simOver(s, inn, inn.batPick, inn.bwlPick);
    const lock = await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ? AND updated_at = ?")
      .bind(JSON.stringify(s), Date.now(), chatId, row.updated_at).run();
    if (!lock.meta?.changes) return;

    // Fire permanent Milestone Cards into GC
    for (const m of res.miles) {
      const q = `t=${encodeURIComponent(m.title)}&p=${encodeURIComponent(m.player)}&s=${encodeURIComponent(m.stat)}&c=${encodeURIComponent(m.club)}&col=${encodeURIComponent(m.color)}`;
      await sendCardPhoto(env, chatId, cardPngUrl(origin, `/img/clubmile?${q}`), `✨ <b>${esc(m.title)}</b> — ${esc(m.player)} (${esc(m.stat)})`, null, "");
    }

    const doneInn = inn.over >= s.overs || inn.wkts >= 10 || (s.target && inn.runs >= s.target);
    if (doneInn && s.innNum === 1) {
      s.inn1 = inn;
      s.target = inn.runs + 1;
      s.innNum = 2;
      s.inn = makeInnings(inn.bwl, inn.bat);
      await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
      return tg(env, "editMessageText", {
        chat_id: chatId, message_id: s.msgId, parse_mode: "HTML",
        text: matchBoardText(s, `🔔 <b>INNINGS BREAK!</b> ${esc(s[s.inn1.bat].club)} set <b>${s.target}</b> to win!`),
        reply_markup: matchBoardKb(s)
      });
    }
    if (doneInn && s.innNum === 2) return finalizeMatch(env, origin, chatId, s);

    const bN = BAT_TACTICS[res.batT], wN = BWL_TACTICS[res.bwlT];
    const edge = res.adv > 0 ? "🏏 Batter Edge" : res.adv < 0 ? "⚾ Bowler Edge" : "⚖️ Even";
        const sum = `📝 <code>${res.ovLine}</code>\n<i>${bN.ico} ${bN.name} vs ${wN.ico} ${wN.name} → ${edge}</i>`;
    return tg(env, "editMessageText", { chat_id: chatId, message_id: s.msgId, parse_mode: "HTML", text: matchBoardText(s, sum), reply_markup: matchBoardKb(s) });
  };

  if (act === "afk") {
    const wait = 45000 - (Date.now() - row.updated_at);
    if (wait > 0) return toast(`⏳ Auto-Play unlocks in ${Math.ceil(wait / 1000)}s`, true);
    if (inn.bowlerIdx < 0) inn.bowlerIdx = getBowlers(s[inn.bwl]).find((x) => x.i !== inn.lastBowler).i;
    if (inn.batPick === null) inn.batPick = Math.floor(Math.random() * 5);
    if (inn.bwlPick === null) inn.bwlPick = Math.floor(Math.random() * 5);
    await toast("⏱️ Auto-played AFK turn!");
    return resolveIfReady();
  }

  if (act === "tac") {
    const side = parts[3], pick = parseInt(parts[4], 10);
    if (side === "b" && uid !== batUid) return toast("Only the batting captain picks Batting Tactics!", true);
    if (side === "w" && uid !== bwlUid) return toast("Only the bowling captain picks Bowling Tactics!", true);
    if (side === "b") inn.batPick = pick; else inn.bwlPick = pick;

    if (inn.batPick !== null && inn.bwlPick !== null) {
      await toast("Both locked! Simming over...");
      return resolveIfReady();
    }
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("🔒 Tactic locked!");
    return tg(env, "editMessageText", { chat_id: chatId, message_id: s.msgId, parse_mode: "HTML", text: matchBoardText(s), reply_markup: matchBoardKb(s) });
  }
}

export function renderMilestoneSvg(title, player, stat, club, color = "#F5B841") {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="360" viewBox="0 0 800 360">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="40%" r="60%"><stop offset="0%" stop-color="${color}" stop-opacity="0.28"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="360" fill="url(#bg)"/>
  <rect width="800" height="360" fill="url(#gl)"/>
  <rect x="20" y="20" width="760" height="320" rx="18" fill="none" stroke="${color}" stroke-opacity="0.55" stroke-width="2"/>
  <text x="400" y="88" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" letter-spacing="6" text-anchor="middle">✨ ${esc(title.toUpperCase())} ✨</text>
  <text x="400" y="176" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="50" font-weight="900" text-anchor="middle">${esc(player.toUpperCase())}</text>
  <text x="400" y="246" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${esc(stat)}</text>
  <text x="400" y="302" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="4" text-anchor="middle">${esc(club.toUpperCase())}  ·  CRICKET CLUB</text>
</svg>`;
}

export async function renderTacticalReportHtml(env, matchId) {
  const row = await env.DB.prepare("SELECT report_json FROM club_reports WHERE match_id = ?").bind(matchId).first();
  if (!row) return "<h2>Match Report not found.</h2>";
  const { s, winner, potm } = JSON.parse(row.report_json);
  const teamRows = (t) => t.xi.filter((p) => p.balls > 0 || p.overs > 0)
    .map((p) => `<tr><td>${esc(p.name)}</td><td>${p.runs} (${p.balls})</td><td>${p.fours}/${p.sixes}</td><td>${p.overs}</td><td>${p.wkts}/${p.conc}</td></tr>`).join("");

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Tactical Report — ${esc(s.home.club)} vs ${esc(s.away.club)}</title>
  <style>
    body{background:#08090D;color:#E2E8F0;font-family:system-ui,sans-serif;margin:0;padding:24px}
    .card{max-width:780px;margin:auto;background:#11131B;border:1px solid rgba(212,175,55,.4);border-radius:16px;padding:28px}
    h1,h2{color:#D4AF37;margin:0 0 10px;letter-spacing:1px}
    .meta{color:#94A3B8;font-size:14px;margin-bottom:20px}
    table{width:100%;border-collapse:collapse;margin:14px 0 24px;font-size:14px}
    th,td{padding:10px;border-bottom:1px solid #1E2230;text-align:left} th{color:#D4AF37}
    .btn{background:#D4AF37;color:#08090D;border:0;padding:12px 20px;border-radius:10px;font-weight:900;cursor:pointer}
    @media print{.btn{display:none}body{background:#08090D;-webkit-print-color-adjust:exact;print-color-adjust:exact}}
  </style></head><body><div class="card">
    <button class="btn" onclick="window.print()">📄 Save / Print as PDF</button>
    <h1>CRICKET CLUB · TACTICAL MATCH REPORT</h1>
    <div class="meta">${esc(s.home.club)} vs ${esc(s.away.club)} · ${s.overs} Overs · Winner: <b>${esc(winner)}</b> · POTM: <b>${esc(potm.name)}</b></div>
    <h2>${esc(s.home.club)} Scorecard</h2>
    <table><tr><th>Player</th><th>Bat</th><th>4s/6s</th><th>Ov</th><th>Bowl</th></tr>${teamRows(s.home)}</table>
    <h2>${esc(s.away.club)} Scorecard</h2>
    <table><tr><th>Player</th><th>Bat</th><th>4s/6s</th><th>Ov</th><th>Bowl</th></tr>${teamRows(s.away)}</table>
  </div></body></html>`;
}
