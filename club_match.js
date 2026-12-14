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
  { id: 0, name: "Defensive", ico: "🧱" },
  { id: 1, name: "Rotate", ico: "🔄" },
  { id: 2, name: "Balanced", ico: "⚖️" },
  { id: 3, name: "Aggressive", ico: "💥" },
  { id: 4, name: "All-Out", ico: "🚀" }
];

const BWL_TACTICS = [
  { id: 0, name: "Contain", ico: "🛡️" },
  { id: 1, name: "Squeeze", ico: "🔒" },
  { id: 2, name: "Standard", ico: "⚖️" },
  { id: 3, name: "Attack", ico: "🎯" },
  { id: 4, name: "Variation", ico: "🃏" }
];

// Strictly Zero-Sum 5x5 Matrix [bat][bwl] (Pace & Spin friendly)
const MATRIX = [
  [-1, -2,  0,  2,  1], // Defensive
  [ 2, -2,  1,  0, -1], // Rotate
  [ 0,  1, -1, -2,  2], // Balanced
  [ 1,  2,  1, -2, -2], // Aggressive
  [-2,  1, -1,  2,  0]  // All-Out
];

const PITCHES = {
  green:    { name: "Green Seam", ico: "🟢", pace: 6, spin: -2, bat: -2 },
  dusty:    { name: "Dusty Turner", ico: "🟤", pace: -2, spin: 7, bat: -2 },
  flat:     { name: "Flat Road", ico: "🟡", pace: -3, spin: -3, bat: 6 },
  sporting: { name: "Sporting Pitch", ico: "⚪", pace: 2, spin: 2, bat: 2 },
  slow:     { name: "Slow & Low", ico: "🔵", pace: 1, spin: 4, bat: -3 },
  overcast: { name: "Overcast Swing", ico: "🌧️", pace: 7, spin: -1, bat: -3 }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shortName = (n, max = 14) => {
  const parts = String(n || "").trim().split(/\s+/);
  const s = parts.length > 1 ? `${parts[0][0]} ${parts.slice(1).join(" ")}` : parts[0];
  return s.slice(0, max);
};
const fmtOv = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;
const padR = (s, n) => String(s).slice(0, n).padEnd(n, " ");
const padL = (s, n) => String(s).slice(0, n).padStart(n, " ");

async function delMsg(env, chatId, msgId) {
  if (!msgId) return;
  try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: msgId }); } catch {}
}

async function loadXi(env, userId) {
  const res = await env.DB.prepare(
    "SELECT * FROM club_cards WHERE user_id = ? AND xi_slot > 0 ORDER BY xi_slot ASC"
  ).bind(userId).all();
  return (res.results || []).map((r) => {
    const c = getCardById(r.card_id, r.upgrade);
    return c ? {
      uid: r.uid, ...c,
      runs: 0, balls: 0, fours: 0, sixes: 0, out: false,
      bBalls: 0, wkts: 0, conc: 0,
      m50: false, m100: false, m3w: false, m5w: false
    } : null;
  }).filter(Boolean);
}

function makeInnings(batTeam, bwlTeam, isSO = false) {
  return {
    bat: batTeam, bwl: bwlTeam,
    runs: 0, wkts: 0, over: 0, ballInOver: 0,
    maxWkts: isSO ? 2 : 10,
    striker: 0, nonStriker: 1, nextBat: 2,
    bowlerIdx: -1, lastBowler: -1,
    step: "bwl", // bwl -> w_tac -> b_tac
    batPick: null, bwlPick: null,
    curBalls: [], lastComm: [], streakW: 0,
    part: { runs: 0, balls: 0, m50: false, m100: false }
  };
}

function maxOvFor(s) {
  if (s.isSuperOver) return 1;
  return Math.max(1, Math.ceil(s.overs / 5));
}

function getAvailBowlers(s, team, lastBowler) {
  const maxB = maxOvFor(s) * 6;
  const ranked = team.xi.map((p, i) => ({ p, i, left: Math.max(0, Math.floor((maxB - p.bBalls) / 6)) }))
    .filter((x) => x.left > 0)
    .sort((a, b) => b.p.bwl - a.p.bwl);
  const noConsec = ranked.filter((x) => s.isSuperOver || x.i !== lastBowler);
  return (noConsec.length ? noConsec : ranked).slice(0, 6);
}

function phaseName(s, inn) {
  if (s.isSuperOver) return `Super Over #${s.soNum}`;
  const pct = (inn.over + 1) / s.overs;
  if (pct <= 0.3) return "Powerplay";
  if (pct >= 0.75) return "Death Overs";
  return "Middle Overs";
}

function simSingleBall(s, inn, batT, bwlT) {
  const batTeam = s[inn.bat];
  const bwlTeam = s[inn.bwl];
  const bowler = bwlTeam.xi[inn.bowlerIdx];
  const batter = batTeam.xi[inn.striker];
  const pitch = PITCHES[s.pitch] || PITCHES.sporting;
  const adv = MATRIX[batT][bwlT];

  const pMod = bowler.style === "SPIN" ? pitch.spin : pitch.pace;
  const diff = (batter.bat + pitch.bat + batter.clutch * 0.15) - (bowler.bwl + pMod + bowler.clutch * 0.15) + adv * 7;
  const aggr = batT === 4 ? 10 : batT === 3 ? 6 : batT === 2 ? 2 : 0;

  const wktProb = Math.max(0.03, Math.min(0.32, 0.095 - diff * 0.0025 + aggr * 0.006));
  const miles = [];
  let outcome = "0";
  let comm = "";

  batter.balls++;
  bowler.bBalls++;
  inn.ballInOver++;
  inn.part.balls++;
  const ovTag = `${inn.over}.${inn.ballInOver}`;

  if (Math.random() < wktProb) {
    inn.wkts++;
    batter.out = true;
    bowler.wkts++;
    inn.streakW++;
    outcome = "W";
    const how = ["Clean bowled!", "Caught in the deep!", "Edged & taken!", "Plumb LBW!", "Skied up!"][Math.floor(Math.random() * 5)];
    comm = `${ovTag} ${shortName(bowler.name, 10)} to ${shortName(batter.name, 10)}: <b>OUT!</b> ${how}`;

    if (!s.isSuperOver) {
      if (inn.streakW === 3) miles.push({ title: "HAT-TRICK!", player: bowler.name, stat: `${bowler.wkts}/${bowler.conc}`, club: bwlTeam.club, color: "#FF4D6D" });
      if (bowler.wkts === 3 && !bowler.m3w) { bowler.m3w = true; miles.push({ title: "3-WICKET HAUL", player: bowler.name, stat: `3/${bowler.conc}`, club: bwlTeam.club, color: "#34D399" }); }
      if (bowler.wkts === 5 && !bowler.m5w) { bowler.m5w = true; miles.push({ title: "5-WICKET HAUL", player: bowler.name, stat: `5/${bowler.conc}`, club: bwlTeam.club, color: "#F5B841" }); }
    }
    inn.part = { runs: 0, balls: 0, m50: false, m100: false };
    if (inn.wkts < inn.maxWkts) inn.striker = inn.nextBat++;
  } else {
    inn.streakW = 0;
    const rRoll = Math.random() + diff * 0.004 + aggr * 0.012;
    let r = 0;
    if (rRoll > 0.92) r = 6;
    else if (rRoll > 0.74) r = 4;
    else if (rRoll > 0.56) r = 2;
    else if (rRoll > 0.28) r = 1;

    inn.runs += r;
    batter.runs += r;
    bowler.conc += r;
    inn.part.runs += r;
    if (r === 4) batter.fours++;
    if (r === 6) batter.sixes++;
    outcome = String(r);

    const desc = r === 6 ? "<b>SIX!</b>" : r === 4 ? "<b>FOUR!</b>" : r === 2 ? "2 runs" : r === 1 ? "1 run" : "Dot ball";
    comm = `${ovTag} ${shortName(bowler.name, 10)} to ${shortName(batter.name, 10)}: ${desc}`;

    if (!s.isSuperOver) {
      if (batter.runs >= 50 && !batter.m50) { batter.m50 = true; miles.push({ title: "HALF-CENTURY!", player: batter.name, stat: `${batter.runs} (${batter.balls})`, club: batTeam.club, color: "#38BDF8" }); }
      if (batter.runs >= 100 && !batter.m100) { batter.m100 = true; miles.push({ title: "CENTURY!", player: batter.name, stat: `${batter.runs} (${batter.balls})`, club: batTeam.club, color: "#F5B841" }); }
      if (inn.part.runs >= 50 && !inn.part.m50) { inn.part.m50 = true; miles.push({ title: "50 PARTNERSHIP!", player: `${shortName(batTeam.xi[inn.striker].name, 10)} & ${shortName(batTeam.xi[inn.nonStriker].name, 10)}`, stat: `${inn.part.runs} (${inn.part.balls})`, club: batTeam.club, color: "#34D399" }); }
    }
    if (r % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
  }

  inn.curBalls.push(outcome);
  s.lastBalls = [...inn.curBalls];
  inn.lastComm.push(comm);
  return { outcome, miles, adv };
}

function finishOver(inn) {
  inn.over++;
  inn.ballInOver = 0;
  inn.lastBowler = inn.bowlerIdx;
  inn.bowlerIdx = -1;
  inn.step = "bwl";
  inn.batPick = null;
  inn.bwlPick = null;
  inn.curBalls = [];
  [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
}

function buildLiveCaption(s, banner = "") {
  const inn = s.inn;
  const batT = s[inn.bat];
  const bwlT = s[inn.bwl];
  const pitch = PITCHES[s.pitch] || PITCHES.sporting;
  const ovLimit = s.isSuperOver ? 1 : s.overs;
  const ballsBowled = inn.over * 6 + inn.ballInOver;
  const ballsLeft = Math.max(0, ovLimit * 6 - ballsBowled);
  const crr = ballsBowled > 0 ? ((inn.runs / ballsBowled) * 6).toFixed(2) : "0.00";
  const proj = ballsBowled > 0 ? Math.round((inn.runs / ballsBowled) * ovLimit * 6) : ovLimit * 8;

  const p1 = batT.xi[inn.striker];
  const p2 = batT.xi[inn.nonStriker];
  const batRow = (p, onStrike) => {
    const sr = p.balls ? Math.round((p.runs / p.balls) * 100) : 0;
    return `${onStrike ? "▸" : " "}${padR(shortName(p.name, 12), 12)} ${padL(p.runs, 3)} ${padL(p.balls, 2)} ${padL(p.fours, 2)} ${padL(p.sixes, 2)} ${padL(sr, 3)}`;
  };
  const batTable =
    `BATTER         R  B 4s 6s  SR\n` +
    `${batRow(p1, true)}\n` +
    `${batRow(p2, false)}`;

  const bowled = bwlT.xi.map((p, i) => ({ p, i })).filter((x) => x.p.bBalls > 0 || x.i === inn.bowlerIdx);
  const bwlRow = (p, active) => {
    const econ = p.bBalls ? ((p.conc / p.bBalls) * 6).toFixed(1) : "0.0";
    return `${active ? "▸" : " "}${padR(shortName(p.name, 13), 13)} ${padL(fmtOv(p.bBalls), 3)} ${padL(p.conc, 3)} ${padL(p.wkts, 2)} ${padL(econ, 4)}`;
  };
  const topBwls = bowled.slice(-2);
  const bwlTable = topBwls.length
    ? `BOWLER          O   R  W ECON\n` + topBwls.map((x) => bwlRow(x.p, x.i === inn.bowlerIdx)).join("\n")
    : `BOWLER          O   R  W ECON\n Waiting for bowler...`;

  const commBlock = inn.lastComm?.length
    ? `\n<blockquote expandable>🎙️ <b>Last Over (tap to expand)</b>\n${inn.lastComm.slice(-6).join("\n")}</blockquote>`
    : "";

  const rateLine = s.target
    ? `⚡ <b>CRR:</b> ${crr}  ·  🎯 <b>Need ${Math.max(0, s.target - inn.runs)}</b> off <b>${ballsLeft}b</b>`
    : `⚡ <b>CRR:</b> ${crr}  ·  📈 <b>Projected:</b> ${proj}`;

  let prompt = "";
  if (banner) {
    prompt = `\n\n${banner}`;
  } else if (inn.step === "bwl") {
    prompt = `\n\n⚾ <b>${esc(bwlT.name)}</b> (${esc(bwlT.club)}), pick bowler for <b>Over ${inn.over + 1}</b>:`;
  } else if (inn.step === "w_tac") {
    const bwl = bwlT.xi[inn.bowlerIdx];
    const lbl = s.isSuperOver ? `SO Ball ${inn.ballInOver + 1}/6` : `Over ${inn.over + 1}`;
    prompt = `\n\n⚾ <b>${esc(bwl.name)}</b> (${lbl})\n🔒 <b>${esc(bwlT.name)}</b> — Select Bowling Plan:`;
  } else if (inn.step === "b_tac") {
    const lbl = s.isSuperOver ? `SO Ball ${inn.ballInOver + 1}/6` : `Over ${inn.over + 1}`;
    prompt = `\n\n🔒 Bowling Plan Locked (${lbl})\n🏏 <b>${esc(batT.name)}</b> — Select Batting Intent:`;
  }

  return (
    `🏏 <b>${s.isSuperOver ? `Super Over #${s.soNum}` : `Innings ${s.innNum}`}  ·  ${phaseName(s, inn)}</b>  <i>(${pitch.ico} ${pitch.name})</i>\n` +
    `${rateLine}\n\n` +
    `<pre>${batTable}</pre>\n` +
    `🤝 <b>Stand:</b> ${inn.part.runs} (${inn.part.balls})\n\n` +
    `<pre>${bwlTable}</pre>` +
    `${commBlock}${prompt}`
  );
}

function matchKb(s) {
  const inn = s.inn;
  const rows = [];
  if (inn.step === "bwl") {
    const bwls = getAvailBowlers(s, s[inn.bwl], inn.lastBowler);
    for (let i = 0; i < bwls.length; i += 2) {
      const b1 = bwls[i];
      const r = [{ text: `${shortName(b1.p.name, 12)} (${b1.p.bwl}) · ${b1.left}ov`, callback_data: `cm:bwl:${s.id}:${b1.i}` }];
      if (bwls[i + 1]) {
        const b2 = bwls[i + 1];
        r.push({ text: `${shortName(b2.p.name, 12)} (${b2.p.bwl}) · ${b2.left}ov`, callback_data: `cm:bwl:${s.id}:${b2.i}` });
      }
      rows.push(r);
    }
  } else if (inn.step === "w_tac") {
    for (let i = 0; i < BWL_TACTICS.length; i += 2) {
      const r = [{ text: `${BWL_TACTICS[i].ico} ${BWL_TACTICS[i].name}`, callback_data: `cm:tac:${s.id}:w:${BWL_TACTICS[i].id}` }];
      if (BWL_TACTICS[i + 1]) r.push({ text: `${BWL_TACTICS[i + 1].ico} ${BWL_TACTICS[i + 1].name}`, callback_data: `cm:tac:${s.id}:w:${BWL_TACTICS[i + 1].id}` });
      rows.push(r);
    }
  } else if (inn.step === "b_tac") {
    for (let i = 0; i < BAT_TACTICS.length; i += 2) {
      const r = [{ text: `${BAT_TACTICS[i].ico} ${BAT_TACTICS[i].name}`, callback_data: `cm:tac:${s.id}:b:${BAT_TACTICS[i].id}` }];
      if (BAT_TACTICS[i + 1]) r.push({ text: `${BAT_TACTICS[i + 1].ico} ${BAT_TACTICS[i + 1].name}`, callback_data: `cm:tac:${s.id}:b:${BAT_TACTICS[i + 1].id}` });
      rows.push(r);
    }
  }
  rows.push([{ text: "⏱️ Auto-Play (45s AFK)", callback_data: `cm:afk:${s.id}` }]);
  return { inline_keyboard: rows };
}

// Sends NEW Broadcast Graphic + Scorecard FIRST, then deletes old message safely
async function postFreshOverMsg(env, origin, chatId, s, banner = "", kb = null) {
  const oldId = s.msgId;
  const cap = buildLiveCaption(s, banner);
  const png = cardPngUrl(origin, `/img/clubmatch?chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
  let sent = await sendCardPhoto(env, chatId, png, cap, kb, cap);
  let isPhoto = true;
  if (!sent?.result?.message_id) {
    sent = await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: cap, reply_markup: kb });
    isPhoto = false;
  }
  if (sent?.result?.message_id) {
    s.msgId = sent.result.message_id;
    s.msgIsPhoto = isPhoto;
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    if (oldId && oldId !== s.msgId) await delMsg(env, chatId, oldId);
  }
}

async function editLiveMsg(env, chatId, s, banner = "", kb = null) {
  const cap = buildLiveCaption(s, banner);
  if (s.msgIsPhoto) {
    const r = await tg(env, "editMessageCaption", { chat_id: chatId, message_id: s.msgId, caption: cap, parse_mode: "HTML", reply_markup: kb });
    if (r?.ok) return r;
  }
  return tg(env, "editMessageText", { chat_id: chatId, message_id: s.msgId, text: cap, parse_mode: "HTML", reply_markup: kb });
}

export async function startClubMatch(env, chatId, userId, firstName, overs = 5, replyToId = null) {
  const ex = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (ex && Date.now() - ex.updated_at < 20 * 60 * 1000) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ A Cricket Club match is already active! Use /resume or /forfeit." });
  }
  if (ex) await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();

  const { user } = await ensureClubUser(env, userId, firstName);
  const xi = await loadXi(env, userId);
  if (xi.length < 11) return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ Run /autoset first to fill all 11 XI slots!" });

  const id = randId();
  const state = {
    id, phase: "format", overs: 5, pitch: "sporting", tossWinner: null,
    home: { uid: userId, name: firstName, club: user.club_name, xi },
    away: null, innNum: 1, isSuperOver: false, soNum: 0,
    target: null, inn1: null, inn2: null, inn: null,
    lastBalls: [], tacLog: [], msgId: null, msgIsPhoto: false
  };

  const sent = await tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text:
      `🏟️  <b>CRICKET CLUB  ·  NEW MATCH</b>\n\n` +
      `👑  <b>Host:</b> ${esc(firstName)}  (<i>${esc(user.club_name)}</i>)\n\n` +
      `Select match format:`,
    reply_markup: {
      inline_keyboard: [
        [{ text: "⚡ 2 Overs (Blitz)", callback_data: `cm:fmt:${id}:2` }, { text: "🏏 5 Overs (Quick)", callback_data: `cm:fmt:${id}:5` }],
        [{ text: "🔥 10 Overs (T10)", callback_data: `cm:fmt:${id}:10` }, { text: "🏟️ 20 Overs (T20)", callback_data: `cm:fmt:${id}:20` }],
        [{ text: "❌ Cancel", callback_data: `cm:cancel:${id}` }]
      ]
    }
  });
  state.msgId = sent?.result?.message_id || null;
  await env.DB.prepare("INSERT OR REPLACE INTO club_matches (chat_id, match_id, state_json, updated_at) VALUES (?, ?, ?, ?)")
    .bind(chatId, id, JSON.stringify(state), Date.now()).run();
}

export async function resumeClubMatch(env, origin, chatId) {
  const row = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Cricket Club match. Type /play to start!" });
  const s = JSON.parse(row.state_json);
  if (s.phase !== "live") return tg(env, "sendMessage", { chat_id: chatId, text: "Match is still in setup! Use the buttons above or /forfeit." });
  return postFreshOverMsg(env, origin, chatId, s, "", matchKb(s));
}

export async function forfeitClubMatch(env, chatId, userId, name) {
  const row = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Cricket Club match." });
  const s = JSON.parse(row.state_json);
  await delMsg(env, chatId, s.msgId);
  await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();
  return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🏳️ Cricket Club match ended by <b>${esc(name)}</b>.` });
}

// Pure-JS Native PDF 1.4 Generator
function pdfEsc(str) {
  return String(str || "").replace(/[^\x20-\x7E]/g, "").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildMatchPdfBytes(s, winnerClub, potm) {
  const pages = [];
  const p1 = [];
  let y = 785;
  const line = (arr, txt, size = 10, bold = false, x = 42) => {
    arr.push(`BT /${bold ? "F2" : "F1"} ${size} Tf ${x} ${y} Td (${pdfEsc(txt)}) Tj ET`);
    y -= size + 5;
  };

  line(p1, "PRIME PITCH - OFFICIAL CRICKET CLUB SCORECARD", 15, true);
  line(p1, `${s.home.club.toUpperCase()} (${s.home.name})  vs  ${s.away.club.toUpperCase()} (${s.away.name})`, 10, false);
  line(p1, `FORMAT: ${s.overs} Overs   |   PITCH: ${PITCHES[s.pitch]?.name || "Sporting"}`, 10, false);
  y -= 6;
  line(p1, `WINNER: ${winnerClub.toUpperCase()}   |   POTM: ${potm.name} (${potm.runs}r, ${potm.wkts}w)`, 11, true);
  y -= 10;

  const dumpTeam = (team) => {
    line(p1, `${team.club.toUpperCase()} FULL SCORECARD`, 11, true);
    line(p1, "PLAYER                   BAT(B)    4s/6s   SR     BOWL (OV)   ECON", 9, true);
    for (const p of team.xi) {
      if (p.balls > 0 || p.bBalls > 0) {
        const nm = p.name.slice(0, 22).padEnd(24, " ");
        const bt = `${p.runs}(${p.balls})${p.out ? "" : "*"}`.padEnd(10, " ");
        const bd = `${p.fours}/${p.sixes}`.padEnd(8, " ");
        const sr = String(p.balls ? Math.round((p.runs / p.balls) * 100) : 0).padEnd(7, " ");
        const bw = p.bBalls ? `${p.wkts}/${p.conc} (${fmtOv(p.bBalls)})`.padEnd(12, " ") : "-".padEnd(12, " ");
        const ec = p.bBalls ? ((p.conc / p.bBalls) * 6).toFixed(2) : "-";
        line(p1, `${nm}${bt}${bd}${sr}${bw}${ec}`, 9, false);
      }
    }
    y -= 10;
  };
  dumpTeam(s.home);
  dumpTeam(s.away);
  pages.push(p1.join("\n"));

  const p2 = [];
  y = 785;
  line(p2, "SECRET 5x5 TACTICS REVEALED (OVER-BY-OVER LOG)", 14, true);
  line(p2, "INN / OV      BAT INTENT       BWL PLAN          EDGE         BALLS", 9, true);
  for (const t of (s.tacLog || []).slice(0, 46)) {
    const tag = String(t.tag).padEnd(14, " ");
    const bt = String(BAT_TACTICS[t.batT]?.name || "").padEnd(17, " ");
    const wt = String(BWL_TACTICS[t.bwlT]?.name || "").padEnd(18, " ");
    const ed = (t.adv > 0 ? "BATTER +" + t.adv : t.adv < 0 ? "BOWLER " + t.adv : "EVEN").padEnd(13, " ");
    line(p2, `${tag}${bt}${wt}${ed}${t.balls}`, 9, false);
  }
  pages.push(p2.join("\n"));

  const objs = [];
  objs.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj");
  const kidIds = pages.map((_, i) => `${5 + i * 2} 0 R`).join(" ");
  objs.push(`2 0 obj << /Type /Pages /Kids [${kidIds}] /Count ${pages.length} >> endobj`);
  objs.push("3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj");
  objs.push("4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >> endobj");

  pages.forEach((stream, i) => {
    const pId = 5 + i * 2;
    const cId = pId + 1;
    objs.push(`${pId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${cId} 0 R >> endobj`);
      objs.push(`${cId} 0 obj << /Length ${stream.length} >> stream\n${stream}\nendstream endobj`);
  });

  let pdf = "%PDF-1.4\n";
  const offsets = [0];
  for (const o of objs) { offsets.push(pdf.length); pdf += o + "\n"; }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  pdf += `trailer << /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xrefPos}\n%%EOF`;
  return new TextEncoder().encode(pdf);
}

async function sendPdfDocument(env, chatId, filename, bytes, caption) {
  const fd = new FormData();
  fd.append("chat_id", String(chatId));
  fd.append("caption", caption);
  fd.append("parse_mode", "HTML");
  fd.append("document", new Blob([bytes], { type: "application/pdf" }), filename);
  return fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendDocument`, { method: "POST", body: fd });
}

const FORMAT_REWARDS = {
  2:  { win: 80,  lose: 30,  dom: 30,  solid: 15, close: 10 },
  5:  { win: 140, lose: 50,  dom: 50,  solid: 25, close: 15 },
  10: { win: 220, lose: 80,  dom: 80,  solid: 40, close: 25 },
  20: { win: 350, lose: 120, dom: 120, solid: 60, close: 35 }
};

function calcMatchRewards(s, winnerTeam, i1, i2, t2) {
  const rw = FORMAT_REWARDS[s.overs] || FORMAT_REWARDS[5];
  let marginBonus = rw.close;
  let marginLabel = "Close Win";
  let loseBonus = 0;
  let loseLabel = "Match Fee";

  if (s.isSuperOver) {
    marginBonus = rw.solid;
    marginLabel = "Super Over Thriller";
    loseBonus = rw.close;
    loseLabel = "Fighting Spirit";
  } else if (winnerTeam.uid === t2.uid) {
    const wLeft = 10 - i2.wkts;
    if (wLeft >= 8) { marginBonus = rw.dom; marginLabel = "Dominant Margin"; }
    else if (wLeft >= 5) { marginBonus = rw.solid; marginLabel = "Solid Margin"; }
    else {
      marginBonus = rw.close;
      marginLabel = "Clutch Chase";
      if (wLeft <= 2) { loseBonus = rw.close; loseLabel = "Close Fight"; }
    }
  } else {
    const rDiff = Math.max(0, i1.runs - i2.runs);
    const rpo = rDiff / Math.max(1, s.overs);
    if (rpo >= 4) { marginBonus = rw.dom; marginLabel = "Dominant Margin"; }
    else if (rpo >= 2) { marginBonus = rw.solid; marginLabel = "Solid Margin"; }
    else {
      marginBonus = rw.close;
      marginLabel = "Tight Defence";
      if (rpo <= 1.2) { loseBonus = rw.close; loseLabel = "Close Fight"; }
    }
  }

  return {
    winBase: rw.win,
    marginBonus,
    marginLabel,
    winTotal: rw.win + marginBonus,
    loseBase: rw.lose,
    loseBonus,
    loseLabel,
    loseTotal: rw.lose + loseBonus
  };
}

// CRASH-PROOF: Renders Full-Time Visual Graphic + Coin Breakdown, sends PDF, updates D1, deletes match LAST
async function finalizeMatch(env, origin, chatId, s, winnerTeam, loserTeam, marginText) {
  const allP = [...s.home.xi.map((p) => ({ ...p, club: s.home.club })), ...s.away.xi.map((p) => ({ ...p, club: s.away.club }))];
  allP.sort((a, b) => (b.runs + b.wkts * 25) - (a.runs + a.wkts * 25));
  const potm = allP[0] || { uid: 0, name: "MVP", runs: 0, fours: 0, sixes: 0, wkts: 0, conc: 0 };

  const i1 = s.inn1, i2 = s.inn2 || s.inn;
  const t1 = s[i1.bat], t2 = s[i2.bat];
  const rew = calcMatchRewards(s, winnerTeam, i1, i2, t2);

  // Store Full-Time snapshot so /img/clubmatch renders the Full-Time Visual Graphic
  s.ft = {
    marginText,
    winnerClub: winnerTeam.club,
    winnerName: winnerTeam.name,
    loserClub: loserTeam.club,
    loserName: loserTeam.name,
    t1Club: t1.club, t1Score: `${i1.runs}/${i1.wkts} (${i1.over}.${i1.ballInOver})`,
    t2Club: t2.club, t2Score: `${i2.runs}/${i2.wkts} (${i2.over}.${i2.ballInOver})`,
    potmName: potm.name,
    potmStat: `${potm.runs}r · ${potm.wkts}/${potm.conc}`,
    rew
  };
  try {
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?")
      .bind(JSON.stringify(s), Date.now(), chatId).run();
  } catch {}

  const topBat = (t) => [...t.xi].sort((a, b) => b.runs - a.runs).slice(0, 2).filter((p) => p.balls > 0)
    .map((p) => `${shortName(p.name, 13)} ${p.runs}${p.out ? "" : "*"}(${p.balls})`).join("  ·  ") || "—";

  const loseExtra = rew.loseBonus ? ` + ${rew.loseBonus} ${rew.loseLabel}` : "";
  const fullText =
    `🏁  <b>FULL-TIME  ·  ${s.overs} OVERS</b>\n` +
    `🏆  <b>${esc(marginText)}</b>\n\n` +
    `🏏  <b>${esc(t1.club)}:</b>  <b>${i1.runs}/${i1.wkts}</b>  <i>(${i1.over}.${i1.ballInOver} ov)</i>\n` +
    `<i>${esc(topBat(t1))}</i>\n\n` +
    `🏏  <b>${esc(t2.club)}:</b>  <b>${i2.runs}/${i2.wkts}</b>  <i>(${i2.over}.${i2.ballInOver} ov)</i>\n` +
    `<i>${esc(topBat(t2))}</i>\n\n` +
    `🏅  <b>POTM:</b>  <b>${esc(potm.name)}</b>  (${potm.runs}r, ${potm.fours}×4, ${potm.sixes}×6 · ${potm.wkts}/${potm.conc})\n\n` +
    `🪙  <b>MATCH REWARDS EARNED</b>\n` +
    `👑  <b>${esc(winnerTeam.name)}:</b>  <b>+${rew.winTotal} 🪙</b>  <i>(${rew.winBase} Win + ${rew.marginBonus} ${rew.marginLabel})</i>\n` +
    `🤝  <b>${esc(loserTeam.name)}:</b>  <b>+${rew.loseTotal} 🪙</b>  <i>(${rew.loseBase} Base${loseExtra})</i>`;

  const png = cardPngUrl(origin, `/img/clubmatch?chat=${encodeURIComponent(chatId)}&ft=1&t=${Date.now()}`);
  const sentFt = await sendCardPhoto(env, chatId, png, fullText, null, fullText);
  if (!sentFt?.result?.message_id) {
    await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: fullText });
  }

  try {
    const pdfBytes = buildMatchPdfBytes(s, winnerTeam.club, potm);
    const fname = `PrimePitch_${s.home.club.replace(/\W+/g, "")}_vs_${s.away.club.replace(/\W+/g, "")}.pdf`;
    await sendPdfDocument(env, chatId, fname, pdfBytes, `📄  <b>Official Scorecard &amp; Secret Tactics Report</b>\n<i>Tap to open full scorecard &amp; hidden 5×5 mind-game log.</i>`);
  } catch {}

  try {
    await env.DB.batch([
      env.DB.prepare("UPDATE club_users SET wins = wins + 1, coins = coins + ? WHERE user_id = ?").bind(rew.winTotal, winnerTeam.uid),
      env.DB.prepare("UPDATE club_users SET losses = losses + 1, coins = coins + ? WHERE user_id = ?").bind(rew.loseTotal, loserTeam.uid)
    ]);
  } catch {}

  const played = allP.filter((p) => p.balls > 0 || p.bBalls > 0);
  if (played.length) {
    try {
      await env.DB.batch(played.map((p) => env.DB.prepare(
        `UPDATE club_cards SET
          runs = runs + ?, wickets = wickets + ?, matches = matches + 1, potm = potm + ?,
          balls_faced = COALESCE(balls_faced, 0) + ?, fours = COALESCE(fours, 0) + ?, sixes = COALESCE(sixes, 0) + ?,
          outs = COALESCE(outs, 0) + ?, balls_bowled = COALESCE(balls_bowled, 0) + ?, runs_conceded = COALESCE(runs_conceded, 0) + ?,
          high_score = CASE WHEN ? > COALESCE(high_score, 0) THEN ? ELSE COALESCE(high_score, 0) END
        WHERE uid = ?`
      ).bind(
        p.runs, p.wkts, p.uid === potm.uid ? 1 : 0,
        p.balls, p.fours, p.sixes, p.out ? 1 : 0,
        p.bBalls, p.conc, p.runs, p.runs, p.uid
      )));
    } catch {
      try {
        await env.DB.batch(played.map((p) => env.DB.prepare(
          "UPDATE club_cards SET runs = runs + ?, wickets = wickets + ?, matches = matches + 1, potm = potm + ? WHERE uid = ?"
        ).bind(p.runs, p.wkts, p.uid === potm.uid ? 1 : 0, p.uid)));
      } catch {}
    }
  }

  await delMsg(env, chatId, s.msgId);
  await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();
}

async function handleInningsEnd(env, origin, chatId, s) {
  const inn = s.inn;

  if (s.innNum === 1) {
    s.inn1 = inn;
    s.target = inn.runs + 1;
    s.innNum = 2;
    s.inn = makeInnings(inn.bwl, inn.bat, false);
    s.lastBalls = [];
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    return postFreshOverMsg(env, origin, chatId, s, `🔔  <b>INNINGS BREAK!</b>  ${esc(s[s.inn1.bat].club)} posted <b>${s.inn1.runs}/${s.inn1.wkts}</b> — Target: <b>${s.target}</b>!`, matchKb(s));
  }

  if (s.innNum === 2) {
    s.inn2 = inn;
    const t1 = s[s.inn1.bat], t2 = s[inn.bat];
    if (inn.runs > s.inn1.runs) return finalizeMatch(env, origin, chatId, s, t2, t1, `${t2.club} WON BY ${10 - inn.wkts} WICKETS!`);
    if (s.inn1.runs > inn.runs) return finalizeMatch(env, origin, chatId, s, t1, t2, `${t1.club} WON BY ${s.inn1.runs - inn.runs} RUNS!`);

    // TIE -> SUPER OVER
    s.isSuperOver = true;
    s.soNum = 1;
    s.innNum = 3;
    s.target = null;
    s.inn = makeInnings(inn.bat, inn.bwl, true);
    s.lastBalls = [];
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    return postFreshOverMsg(env, origin, chatId, s, `🔥  <b>MATCH TIED! SUPER OVER #1 BEGINS!</b>\n<i>Ball-by-ball picks · 2 wickets = All Out!</i>`, matchKb(s));
  }

  if (s.innNum === 3) {
    s.so1 = inn;
    s.target = inn.runs + 1;
    s.innNum = 4;
    s.inn = makeInnings(inn.bwl, inn.bat, true);
    s.lastBalls = [];
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    return postFreshOverMsg(env, origin, chatId, s, `🔥  <b>SUPER OVER CHASE!</b>  Target: <b>${s.target}</b> off 6 balls!`, matchKb(s));
  }

  const t1 = s[s.so1.bat], t2 = s[inn.bat];
  if (inn.runs > s.so1.runs) return finalizeMatch(env, origin, chatId, s, t2, t1, `${t2.club} WON IN SUPER OVER #${s.soNum}!`);
  if (s.so1.runs > inn.runs) return finalizeMatch(env, origin, chatId, s, t1, t2, `${t1.club} WON IN SUPER OVER #${s.soNum}!`);

  s.soNum++;
  s.innNum = 3;
  s.target = null;
  s.inn = makeInnings(inn.bat, inn.bwl, true);
  s.lastBalls = [];
  await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
  return postFreshOverMsg(env, origin, chatId, s, `🤯  <b>SUPER OVER TIED! SUPER OVER #${s.soNum} BEGINS!</b>`, matchKb(s));
}

async function fireMilestones(env, origin, chatId, miles) {
  for (const m of miles) {
    const q = `t=${encodeURIComponent(m.title)}&p=${encodeURIComponent(m.player)}&s=${encodeURIComponent(m.stat)}&c=${encodeURIComponent(m.club)}&col=${encodeURIComponent(m.color)}`;
    await sendCardPhoto(env, chatId, cardPngUrl(origin, `/img/clubmile?${q}`), `✨  <b>${esc(m.title)}</b> — ${esc(m.player)} (${esc(m.stat)})`, null, "");
  }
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
    return delMsg(env, chatId, s.msgId);
  }

  if (act === "fmt") {
    if (s.phase !== "format" || uid !== s.home.uid) return toast("Only the host chooses the format!", true);
    s.overs = parseInt(parts[3] || "5", 10);
    s.phase = "lobby";
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast(`${s.overs} Overs selected!`);
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: s.msgId, parse_mode: "HTML",
      text:
        `🏟️  <b>CRICKET CLUB  ·  1v1 CHALLENGE</b>\n\n` +
        `👑  <b>Host:</b> ${esc(s.home.name)}  (<i>${esc(s.home.club)}</i>)\n` +
        `🏏  <b>Format:</b> ${s.overs} Overs\n\n` +
        `<i>Waiting for an opponent to join...</i>`,
      reply_markup: {
        inline_keyboard: [
          [{ text: `⚔️ Join Match (${s.overs} Ov)`, callback_data: `cm:join:${mid}` }],
          [{ text: "❌ Cancel", callback_data: `cm:cancel:${mid}` }]
        ]
      }
    });
  }

  if (act === "join") {
    if (s.phase !== "lobby") return toast("Match already filled!", true);
    if (uid === s.home.uid) return toast("Wait for another player to join!", true);
    const { user } = await ensureClubUser(env, uid, name);
    const xi = await loadXi(env, uid);
    if (xi.length < 11) return toast("Run /autoset first to fill your 11!", true);

    s.away = { uid, name, club: user.club_name, xi };
    s.phase = "pitch";
    const lock = await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ? AND updated_at = ?")
      .bind(JSON.stringify(s), Date.now(), chatId, row.updated_at).run();
    if (!lock.meta?.changes) return toast("Someone else just joined!");

    await toast("Match joined!");
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: s.msgId, parse_mode: "HTML",
      text:
        `⚔️  <b>MATCH CONFIRMED  ·  ${s.overs} OVERS</b>\n\n` +
        `👑  <b>Home:</b> ${esc(s.home.name)}  (<i>${esc(s.home.club)}</i>)\n` +
        `✈️  <b>Away:</b> ${esc(s.away.name)}  (<i>${esc(s.away.club)}</i>)\n\n` +
        `🏟️  <b>${esc(s.home.name)}</b> (Home) — Select Pitch Surface:`,
      reply_markup: {
        inline_keyboard: [
          [{ text: "🟢 Green Seam", callback_data: `cm:pitch:${mid}:green` }, { text: "🟤 Dusty Turner", callback_data: `cm:pitch:${mid}:dusty` }],
          [{ text: "🟡 Flat Road", callback_data: `cm:pitch:${mid}:flat` }, { text: "⚪ Sporting Pitch", callback_data: `cm:pitch:${mid}:sporting` }],
          [{ text: "🔵 Slow & Low", callback_data: `cm:pitch:${mid}:slow` }, { text: "🌧️ Overcast Swing", callback_data: `cm:pitch:${mid}:overcast` }]
        ]
      }
    });
  }

  if (act === "pitch") {
    if (s.phase !== "pitch" || uid !== s.home.uid) return toast("Only Home Captain picks the pitch!", true);
    s.pitch = parts[3] || "sporting";
    s.phase = "coin";
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("Pitch locked!");
    const p = PITCHES[s.pitch];
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: s.msgId, parse_mode: "HTML",
      text:
        `🪙  <b>COIN TOSS</b>\n\n` +
        `${p.ico}  <b>Pitch:</b> ${p.name}  (${s.overs} Overs)\n` +
        `👑  ${esc(s.home.club)}  vs  ${esc(s.away.club)}  ✈️\n\n` +
        `✈️  <b>${esc(s.away.name)}</b> (Away) — Call Heads or Tails:`,
      reply_markup: {
        inline_keyboard: [[
          { text: "🪙 Heads", callback_data: `cm:coin:${mid}:H` },
          { text: "🪙 Tails", callback_data: `cm:coin:${mid}:T` }
        ]]
      }
    });
  }

  if (act === "coin") {
    if (s.phase !== "coin" || uid !== s.away.uid) return toast("Only Away Captain calls the coin!", true);
    const call = parts[3];
    const flip = Math.random() < 0.5 ? "H" : "T";
    const flipWord = flip === "H" ? "HEADS" : "TAILS";
    s.tossWinner = call === flip ? "away" : "home";
    s.phase = "toss";
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    const tw = s[s.tossWinner];
    await toast(`Coin landed on ${flipWord}!`);
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: s.msgId, parse_mode: "HTML",
      text:
        `🪙  <b>COIN LANDED ON ${flipWord}!</b>\n\n` +
        `🎉  <b>${esc(tw.name)}</b> (<i>${esc(tw.club)}</i>) won the toss!\n\n` +
        `Choose whether to Bat or Bowl first:`,
      reply_markup: {
        inline_keyboard: [[
          { text: "🏏 Bat First", callback_data: `cm:toss:${mid}:bat` },
          { text: "⚾ Bowl First", callback_data: `cm:toss:${mid}:bowl` }
        ]]
      }
    });
  }

  if (act === "toss") {
    if (s.phase !== "toss" || uid !== s[s.tossWinner].uid) return toast("Only the toss winner decides!", true);
    const other = s.tossWinner === "away" ? "home" : "away";
    const batFirst = parts[3] === "bat" ? s.tossWinner : other;
    const bwlFirst = batFirst === "away" ? "home" : "away";
    s.phase = "live";
    s.inn = makeInnings(batFirst, bwlFirst, false);
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("Match Live!");
    return postFreshOverMsg(env, origin, chatId, s, "", matchKb(s));
  }

  if (s.phase !== "live") return toast("Match not live!", true);
  const inn = s.inn;
  const batUid = s[inn.bat].uid;
  const bwlUid = s[inn.bwl].uid;

  if (act === "bwl") {
    if (uid !== bwlUid) return toast("Only the bowling captain picks the bowler!", true);
    if (inn.step !== "bwl") return toast("Bowler already locked!");
    inn.bowlerIdx = parseInt(parts[3], 10);
    inn.step = "w_tac";
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("Bowler locked!");
    return editLiveMsg(env, chatId, s, "", matchKb(s));
  }

  const executePlay = async () => {
    const batT = inn.batPick, bwlT = inn.bwlPick;

    if (s.isSuperOver) {
      inn.lastComm = [];
      const res = simSingleBall(s, inn, batT, bwlT);
      s.tacLog.push({ tag: `SO${s.soNum}.${inn.ballInOver}`, batT, bwlT, adv: res.adv, balls: res.outcome });
      inn.batPick = null;
      inn.bwlPick = null;
      inn.step = "w_tac";
      const done = inn.ballInOver >= 6 || inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target);
      await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
      if (done) return handleInningsEnd(env, origin, chatId, s);
      return postFreshOverMsg(env, origin, chatId, s, "", matchKb(s));
    }

    if (s.innNum === 2 && inn.over === s.overs - 1) {
      const allMiles = [];
      const ballsRec = [];
      inn.lastComm = [];
      await postFreshOverMsg(env, origin, chatId, s, `🔥  <b>FINAL OVER LIVE...</b>`, { inline_keyboard: [] });
      for (let b = 0; b < 6; b++) {
        if (inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target)) break;
        const res = simSingleBall(s, inn, batT, bwlT);
        ballsRec.push(res.outcome);
        allMiles.push(...res.miles);
        await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
        const tag = res.outcome === "W" ? "💥 WICKET!" : res.outcome === "6" ? "🚀 MASSIVE SIX!" : res.outcome === "4" ? "⚡ CRACKING FOUR!" : `🏏 ${res.outcome} Run(s)`;
        await editLiveMsg(env, chatId, s, `🔥  <b>FINAL OVER  ·  BALL ${b + 1}:</b>  ${tag}`, { inline_keyboard: [] });
        if (inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target)) break;
        await sleep(1400);
      }
      s.tacLog.push({ tag: `I2 Ov${s.overs}`, batT, bwlT, adv: MATRIX[batT][bwlT], balls: ballsRec.join(" ") });
      await fireMilestones(env, origin, chatId, allMiles);
      finishOver(inn);
      return handleInningsEnd(env, origin, chatId, s);
    }

    const allMiles = [];
    const ballsRec = [];
    inn.lastComm = [];
    for (let b = 0; b < 6; b++) {
      if (inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target)) break;
      const res = simSingleBall(s, inn, batT, bwlT);
      ballsRec.push(res.outcome);
      allMiles.push(...res.miles);
    }
    s.tacLog.push({ tag: `I${s.innNum} Ov${inn.over + 1}`, batT, bwlT, adv: MATRIX[batT][bwlT], balls: ballsRec.join(" ") });
    finishOver(inn);
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await fireMilestones(env, origin, chatId, allMiles);

    const doneInn = inn.over >= s.overs || inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target);
    if (doneInn) return handleInningsEnd(env, origin, chatId, s);
    return postFreshOverMsg(env, origin, chatId, s, "", matchKb(s));
  };

  if (act === "afk") {
    const wait = 45000 - (Date.now() - row.updated_at);
    if (wait > 0) return toast(`⏳ Auto-Play unlocks in ${Math.ceil(wait / 1000)}s`, true);
    if (inn.bowlerIdx < 0) inn.bowlerIdx = getAvailBowlers(s, s[inn.bwl], inn.lastBowler)[0].i;
    if (inn.bwlPick === null) inn.bwlPick = Math.floor(Math.random() * 5);
    if (inn.batPick === null) inn.batPick = Math.floor(Math.random() * 5);
    await toast("⏱️ Auto-played AFK turn!");
    return executePlay();
  }

  if (act === "tac") {
    const side = parts[3], pick = parseInt(parts[4], 10);
    if (side === "w") {
      if (uid !== bwlUid) return toast("Only the bowling captain picks Bowling Plan!", true);
      if (inn.step !== "w_tac") return toast("Already locked!");
      inn.bwlPick = pick;
      inn.step = "b_tac";
      await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
      await toast("🔒 Bowling Plan locked!");
      return editLiveMsg(env, chatId, s, "", matchKb(s));
    }
    if (side === "b") {
      if (uid !== batUid) return toast("Only the batting captain picks Batting Intent!", true);
      if (inn.step !== "b_tac") return toast("Wait for bowling captain!");
      inn.batPick = pick;
      const lock = await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ? AND updated_at = ?")
        .bind(JSON.stringify(s), Date.now(), chatId, row.updated_at).run();
      if (!lock.meta?.changes) return toast("Simulating...");
      await toast("🔒 Batting Intent locked! Simming...");
      return executePlay();
    }
  }
}

export async function renderMatchHudSvg(env, chatId) {
  const row = await env.DB.prepare("SELECT state_json FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (!row) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="320"><rect width="800" height="320" fill="#08090D"/></svg>`;
  const s = JSON.parse(row.state_json);
    if (s.ft) {
    const f = s.ft;
    const r = f.rew;
    const pitchName = (PITCHES[s.pitch]?.name || "Sporting").toUpperCase();
    const loseSub = r.loseBonus ? `${r.loseBase} BASE + ${r.loseBonus} ${r.loseLabel.toUpperCase()}` : `${r.loseBase} PARTICIPATION`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="18%" r="68%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.24"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="440" fill="url(#bg)"/>
  <rect width="800" height="440" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="408" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.55" stroke-width="2"/>

  <text x="42" y="54" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">FULL-TIME  ·  CRICKET CLUB</text>
  <text x="758" y="54" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="2" text-anchor="end">${s.overs} OVERS  ·  ${esc(pitchName)}</text>
  <line x1="42" y1="70" x2="758" y2="70" stroke="#D4AF37" stroke-opacity="0.28"/>

  <text x="400" y="114" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900" text-anchor="middle">${esc(f.marginText.toUpperCase())}</text>

  <text x="210" y="162" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="middle">${esc(f.t1Club.toUpperCase())}:  ${esc(f.t1Score)}</text>
  <text x="400" y="162" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" text-anchor="middle">VS</text>
  <text x="590" y="162" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="middle">${esc(f.t2Club.toUpperCase())}:  ${esc(f.t2Score)}</text>

  <line x1="42" y1="186" x2="758" y2="186" stroke="#D4AF37" stroke-opacity="0.22"/>
  <text x="400" y="214" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="4" text-anchor="middle">PITCH COINS EARNED</text>

  <rect x="42" y="230" width="344" height="122" rx="14" fill="#131724" stroke="#D4AF37" stroke-opacity="0.7" stroke-width="1.5"/>
  <text x="214" y="258" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="middle">WINNER  ·  ${esc(f.winnerClub.slice(0, 14).toUpperCase())}</text>
  <text x="214" y="308" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="42" font-weight="900" text-anchor="middle">+${r.winTotal} COINS</text>
  <text x="214" y="336" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="middle">${r.winBase} WIN  +  ${r.marginBonus} ${esc(r.marginLabel.toUpperCase())}</text>

  <rect x="414" y="230" width="344" height="122" rx="14" fill="#11131C" stroke="#64748B" stroke-opacity="0.5" stroke-width="1.5"/>
  <text x="586" y="258" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="middle">RUNNER-UP  ·  ${esc(f.loserClub.slice(0, 14).toUpperCase())}</text>
  <text x="586" y="308" fill="#E2E8F0" font-family="Arial,Helvetica,sans-serif" font-size="42" font-weight="900" text-anchor="middle">+${r.loseTotal} COINS</text>
  <text x="586" y="336" fill="#64748B" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" text-anchor="middle">${esc(loseSub)}</text>

  <text x="400" y="396" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="2" text-anchor="middle">PLAYER OF THE MATCH:  ${esc(f.potmName.toUpperCase())}  (${esc(f.potmStat)})</text>
</svg>`;
    }
  const inn = s.inn;
  const batT = s[inn.bat], bwlT = s[inn.bwl];
  const p1 = batT.xi[inn.striker] || batT.xi[0];
  const bwl = inn.bowlerIdx >= 0 ? bwlT.xi[inn.bowlerIdx] : bwlT.xi[inn.lastBowler >= 0 ? inn.lastBowler : 0];
    const pitch = PITCHES[s.pitch] || PITCHES.sporting;
  const ovLimit = s.isSuperOver ? 1 : s.overs;
  const ballsBowled = inn.over * 6 + inn.ballInOver;
  const ballsLeft = Math.max(0, ovLimit * 6 - ballsBowled);
  const crr = ballsBowled > 0 ? ((inn.runs / ballsBowled) * 6).toFixed(2) : "0.00";

  const bubbles = (s.lastBalls || []).slice(-6).map((b, i) => {
    const cx = 468 + i * 50;
    const fill = b === "W" ? "#E11D48" : b === "6" ? "#D4AF37" : b === "4" ? "#0284C7" : b === "0" ? "#1E2230" : "#334155";
    const tCol = b === "6" ? "#08090D" : "#FFFFFF";
    return `<circle cx="${cx}" cy="262" r="18" fill="${fill}" stroke="#D4AF37" stroke-opacity="0.4"/><text x="${cx}" y="268" fill="${tCol}" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(b)}</text>`;
  }).join("");

  const badge = `${pitch.name.toUpperCase()}  ·  ${phaseName(s, inn).toUpperCase()}`;
  const rightPill = s.target
    ? `<rect x="466" y="88" width="294" height="86" rx="14" fill="#131724" stroke="#D4AF37" stroke-opacity="0.55"/>
       <text x="613" y="120" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="middle">TARGET ${s.target}</text>
       <text x="613" y="156" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="23" font-weight="900" text-anchor="middle">NEED ${Math.max(0, s.target - inn.runs)} OFF ${ballsLeft}B</text>`
    : `<rect x="466" y="88" width="294" height="86" rx="14" fill="#131724" stroke="#D4AF37" stroke-opacity="0.35"/>
       <text x="613" y="120" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="2" text-anchor="middle">${s.isSuperOver ? "SUPER OVER" : "1ST INNINGS"}</text>
       <text x="613" y="156" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">CRR ${crr}</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="320" viewBox="0 0 800 320">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="15%" r="72%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.18"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="320" fill="url(#bg)"/>
  <rect width="800" height="320" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="288" rx="16" fill="none" stroke="#D4AF37" stroke-opacity="0.42" stroke-width="1.5"/>

  <text x="42" y="54" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="2">${esc(s.home.club.toUpperCase())}  VS  ${esc(s.away.club.toUpperCase())}</text>
  <text x="758" y="54" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" letter-spacing="2" text-anchor="end">${esc(badge)}</text>
  <line x1="42" y1="70" x2="758" y2="70" stroke="#D4AF37" stroke-opacity="0.25"/>

  <text x="42" y="106" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="2">${esc(batT.club.toUpperCase())}</text>
  <text x="42" y="172" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="70" font-weight="900">${inn.runs}/${inn.wkts}</text>
  <text x="270" y="170" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="800">(${inn.over}.${inn.ballInOver}/${ovLimit})</text>

  ${rightPill}

  <line x1="42" y1="202" x2="758" y2="202" stroke="#D4AF37" stroke-opacity="0.22"/>

  <text x="42" y="238" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="2">STRIKER</text>
  <text x="42" y="270" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900">${esc(shortName(p1.name, 13))}  ${p1.runs}*(${p1.balls})</text>

  <text x="255" y="238" fill="#F5B841" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="2">BOWLER</text>
  <text x="255" y="270" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900">${esc(shortName(bwl.name, 12))}  ${bwl.wkts}/${bwl.conc}</text>

  <text x="448" y="234" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="11" font-weight="800" letter-spacing="2">LAST OVER</text>
  ${bubbles || `<text x="595" y="268" fill="#64748B" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="700" text-anchor="middle">Match Ready</text>`}
</svg>`;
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
  <text x="400" y="176" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${esc(player.toUpperCase())}</text>
  <text x="400" y="246" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${esc(stat)}</text>
  <text x="400" y="302" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="4" text-anchor="middle">${esc(club.toUpperCase())}  ·  CRICKET CLUB</text>
</svg>`;
}
