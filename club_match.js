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
  { id: 0, name: "Defend", ico: "🛡️" },
  { id: 1, name: "Singles", ico: "🔄" },
  { id: 2, name: "Balanced", ico: "🏏" },
  { id: 3, name: "Attack", ico: "💥" },
  { id: 4, name: "Slog", ico: "🚀" }
];

const BWL_TACTICS = [
  { id: 0, name: "Yorkers", ico: "🎯" },
  { id: 1, name: "Bouncers", ico: "🔥" },
  { id: 2, name: "Slower Balls", ico: "🐢" },
  { id: 3, name: "Off-Stump", ico: "🌀" },
  { id: 4, name: "Boundary Field", ico: "🧱" }
];

// Balanced Zero-Sum 5x5 Matrix [bat][bwl]
const MATRIX = [
  [ 2,  1,  0, -2, -1], // Defend
  [ 0, -2,  1, -1,  2], // Singles
  [-1, -1,  2,  1, -1], // Balanced
  [ 1,  0, -1,  2, -2], // Attack
  [-2,  2, -2,  0,  2]  // Slog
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
  const pool = noConsec.length ? noConsec : ranked;
  return pool.slice(0, 6);
}

function phaseName(s, inn) {
  if (s.isSuperOver) return `Super Over #${s.soNum}`;
  const pct = (inn.over + 1) / s.overs;
  if (pct <= 0.3) return "Powerplay";
  if (pct >= 0.75) return "Death Overs";
  return "Middle Overs";
}

function ballBadge(b) {
  if (b === "W") return "🔴W";
  if (b === "6") return "🟡6";
  if (b === "4") return "🔵4";
  return `▫️${b}`;
}

function simSingleBall(s, inn, batT, bwlT) {
  const batTeam = s[inn.bat];
  const bwlTeam = s[inn.bwl];
  const bowler = bwlTeam.xi[inn.bowlerIdx];
  const batter = batTeam.xi[inn.striker];
  const pitch = PITCHES[s.pitch] || PITCHES.flat;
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
    const how = ["Clean bowled!", "Caught at deep midwicket!", "Edged and taken!", "Plumb LBW!", "Skied straight up!"][Math.floor(Math.random() * 5)];
    comm = `${ovTag}  ${shortName(bowler.name, 12)} to ${shortName(batter.name, 12)} — <b>OUT!</b> ${how}`;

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

    const desc = r === 6 ? "<b>SIX!</b> Launched into the stands!" : r === 4 ? "<b>FOUR!</b> Cracked through the gap!" : r === 2 ? "2 runs — sharp running." : r === 1 ? "1 run — rotated strike." : "Dot ball — tight delivery.";
    comm = `${ovTag}  ${shortName(bowler.name, 12)} to ${shortName(batter.name, 12)} — ${desc}`;

    if (!s.isSuperOver) {
      if (batter.runs >= 50 && !batter.m50) { batter.m50 = true; miles.push({ title: "HALF-CENTURY!", player: batter.name, stat: `${batter.runs} (${batter.balls})`, club: batTeam.club, color: "#38BDF8" }); }
      if (batter.runs >= 100 && !batter.m100) { batter.m100 = true; miles.push({ title: "CENTURY!", player: batter.name, stat: `${batter.runs} (${batter.balls})`, club: batTeam.club, color: "#F5B841" }); }
      if (inn.part.runs >= 50 && !inn.part.m50) { inn.part.m50 = true; miles.push({ title: "50 PARTNERSHIP!", player: `${shortName(batTeam.xi[inn.striker].name, 11)} & ${shortName(batTeam.xi[inn.nonStriker].name, 11)}`, stat: `${inn.part.runs} (${inn.part.balls})`, club: batTeam.club, color: "#34D399" }); }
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

function buildLiveCardText(s, banner = "") {
  const inn = s.inn;
  const batT = s[inn.bat];
  const bwlT = s[inn.bwl];
  const pitch = PITCHES[s.pitch] || PITCHES.flat;
  const ovLimit = s.isSuperOver ? 1 : s.overs;
  const ballsBowled = inn.over * 6 + inn.ballInOver;
  const ballsLeft = Math.max(0, ovLimit * 6 - ballsBowled);
  const crr = ballsBowled > 0 ? ((inn.runs / ballsBowled) * 6).toFixed(2) : "0.00";
  const proj = ballsBowled > 0 ? Math.round((inn.runs / ballsBowled) * ovLimit * 6) : ovLimit * 8;

  const p1 = batT.xi[inn.striker];
  const p2 = batT.xi[inn.nonStriker];
  const batRow = (p, onStrike) => {
    const sr = p.balls ? Math.round((p.runs / p.balls) * 100) : 0;
    return `${onStrike ? "▸" : " "}${padR(shortName(p.name, 13), 13)} ${padL(p.runs, 3)} ${padL(p.balls, 3)} ${padL(p.fours, 2)} ${padL(p.sixes, 2)} ${padL(sr, 4)}`;
  };
  const batTable =
    `BATTER          R   B 4s 6s   SR\n` +
    `${batRow(p1, true)}\n` +
    `${batRow(p2, false)}`;

  // Active / Recent Bowlers
  const bowled = bwlT.xi
    .map((p, i) => ({ p, i }))
    .filter((x) => x.p.bBalls > 0 || x.i === inn.bowlerIdx);
  const bwlRow = (p, active) => {
    const econ = p.bBalls ? ((p.conc / p.bBalls) * 6).toFixed(2) : "0.00";
    return `${active ? "▸" : " "}${padR(shortName(p.name, 14), 14)} ${padL(fmtOv(p.bBalls), 4)} ${padL(p.conc, 3)} ${padL(p.wkts, 2)} ${padL(econ, 5)}`;
  };
  const topBwls = bowled.slice(-2);
  const bwlTable = topBwls.length
    ? `BOWLER           O   R  W  ECON\n` + topBwls.map((x) => bwlRow(x.p, x.i === inn.bowlerIdx)).join("\n")
    : `BOWLER           O   R  W  ECON\n Waiting for opening bowler...`;

  const allBwlBlock = bowled.length > 2
    ? `\n<blockquote expandable>📋 <b>All Bowlers (${bowled.length}) — tap to expand</b>\n<pre>BOWLER           O   R  W  ECON\n${bowled.map((x) => bwlRow(x.p, x.i === inn.bowlerIdx)).join("\n")}</pre></blockquote>`
    : "";

  const commBlock = inn.lastComm?.length
    ? `\n<blockquote expandable>🎙️ <b>Commentary — Last Over (tap to expand)</b>\n${inn.lastComm.slice(-6).join("\n")}</blockquote>`
    : "";

  const rateLine = s.target
    ? `⚡ <b>CRR:</b> ${crr}   ·   🎯 <b>Need ${Math.max(0, s.target - inn.runs)}</b> off <b>${ballsLeft}b</b> (RRR ${ballsLeft ? (((Math.max(0, s.target - inn.runs)) / ballsLeft) * 6).toFixed(2) : "—"})`
    : `⚡ <b>CRR:</b> ${crr}   ·   📈 <b>Projected:</b> ${proj}`;

  const lastOverLine = s.lastBalls?.length ? `\n🎯 <b>Last Over:</b>  ${s.lastBalls.map(ballBadge).join("  ")}` : "";

  let prompt = "";
  if (banner) {
    prompt = `\n\n${banner}`;
  } else if (inn.step === "bwl") {
    prompt = `\n\n⚾ <b>${esc(bwlT.name)}</b> (${esc(bwlT.club)}), pick your bowler for <b>Over ${inn.over + 1}</b>:`;
  } else if (inn.step === "w_tac") {
    const bwl = bwlT.xi[inn.bowlerIdx];
    const lbl = s.isSuperOver ? `Super Over Ball ${inn.ballInOver + 1}/6` : `Over ${inn.over + 1}`;
    prompt = `\n\n⚾ <b>${esc(bwl.name)}</b> ready (${lbl})\n🔒 <b>${esc(bwlT.name)}</b> — Select Bowling Plan (Hidden):`;
  } else if (inn.step === "b_tac") {
    const lbl = s.isSuperOver ? `Super Over Ball ${inn.ballInOver + 1}/6` : `Over ${inn.over + 1}`;
    prompt = `\n\n🔒 Bowling Plan Locked (${lbl})\n🏏 <b>${esc(batT.name)}</b> — Select Batting Approach (Hidden):`;
  }

  return (
    `🏏  <b>Innings ${s.isSuperOver ? `SO #${s.soNum}` : s.innNum}  ·  ${phaseName(s, inn)}</b>\n` +
    `${pitch.ico}  <i>${pitch.name}  ·  ${s.overs} Overs  ·  #${s.id}</i>\n\n` +
    `<b>${esc(batT.club)}</b>   <b>${inn.runs}/${inn.wkts}</b>   <i>(${inn.over}.${inn.ballInOver}/${ovLimit} ov)</i>\n` +
    `<i>vs ${esc(bwlT.club)}${s.target ? `  ·  Target ${s.target}` : "  ·  Yet to bat"}</i>\n\n` +
    `${rateLine}\n\n` +
    `<pre>${batTable}</pre>\n` +
    `🤝 <b>Partnership:</b>  ${inn.part.runs} (${inn.part.balls})${lastOverLine}\n\n` +
    `<pre>${bwlTable}</pre>` +
    `${allBwlBlock}${commBlock}${prompt}`
  );
}

function matchKb(s) {
  const inn = s.inn;
  const rows = [];
  if (inn.step === "bwl") {
    const bwls = getAvailBowlers(s, s[inn.bwl], inn.lastBowler);
    for (let i = 0; i < bwls.length; i += 2) {
      const b1 = bwls[i];
      const r = [{ text: `${shortName(b1.p.name, 12)} (${b1.p.bwl}) · ${b1.left} left`, callback_data: `cm:bwl:${s.id}:${b1.i}` }];
      if (bwls[i + 1]) {
        const b2 = bwls[i + 1];
        r.push({ text: `${shortName(b2.p.name, 12)} (${b2.p.bwl}) · ${b2.left} left`, callback_data: `cm:bwl:${s.id}:${b2.i}` });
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

async function postFreshOverMsg(env, chatId, s, banner = "", kb = null) {
  await delMsg(env, chatId, s.msgId);
  const sent = await tg(env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: buildLiveCardText(s, banner),
    reply_markup: kb
  });
  if (sent?.result?.message_id) {
    s.msgId = sent.result.message_id;
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
  }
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
    id, phase: "format", overs: 5, pitch: "sporting", tossWinner: null,
    home: { uid: userId, name: firstName, club: user.club_name, xi },
    away: null, innNum: 1, isSuperOver: false, soNum: 0,
    target: null, inn1: null, inn2: null, inn: null,
    lastBalls: [], tacLog: [], msgId: null
  };

  const sent = await tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text:
      `🏟️  <b>CRICKET CLUB  ·  NEW MATCH</b>\n\n` +
      `👑  <b>Host:</b> ${esc(firstName)}  (<i>${esc(user.club_name)}</i>)\n\n` +
      `Select the match format:`,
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
  return postFreshOverMsg(env, chatId, s, "", matchKb(s));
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
  line(p2, "INN / OV      BAT APPROACH     BWL PLAN          EDGE         BALLS", 9, true);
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
  objs.push("4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >> end
