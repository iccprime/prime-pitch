import { esc, randId, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { getCardById } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { recordTargetWin } from "./club_target.js";
import { trackMatchQuests } from "./club_quests.js";

export const CLUB_MATCH_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_matches (
    chat_id TEXT PRIMARY KEY, match_id TEXT, state_json TEXT, updated_at INTEGER
  )`,
  `CREATE TABLE IF NOT EXISTS club_reports (
    match_id TEXT PRIMARY KEY, report_json TEXT, created_at INTEGER
  )`
];

const AUTO_MIGRATIONS = [
  "ALTER TABLE club_cards ADD COLUMN balls_faced INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN fours INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN sixes INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN outs INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN high_score INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN balls_bowled INTEGER DEFAULT 0",
  "ALTER TABLE club_cards ADD COLUMN runs_conceded INTEGER DEFAULT 0"
];

let _migRan = false;
async function ensureCardCols(env) {
  if (_migRan) return;
  for (const q of AUTO_MIGRATIONS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _migRan = true;
}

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

const MATRIX = [
  [-1, -2,  0,  2,  1],
  [ 2, -2,  1,  0, -1],
  [ 0,  1, -1, -2,  2],
  [ 1,  2,  1, -2, -2],
  [-2,  1, -1,  2,  0]
];

const PITCHES = {
  green:    { name: "Green Seam", ico: "🟢", pace: 6, spin: -2, bat: -2 },
  dusty:    { name: "Dusty Turner", ico: "🟤", pace: -2, spin: 7, bat: -2 },
  flat:     { name: "Flat Road", ico: "🟡", pace: -3, spin: -3, bat: 6 },
  sporting: { name: "Sporting Pitch", ico: "⚪", pace: 2, spin: 2, bat: 2 },
  slow:     { name: "Slow & Low", ico: "🔵", pace: 1, spin: 4, bat: -3 },
  overcast: { name: "Overcast Swing", ico: "🌧️", pace: 7, spin: -1, bat: -3 }
};

const FORMAT_REWARDS = {
  2:  { win: 80,  lose: 30,  dom: 30,  solid: 15, close: 10 },
  5:  { win: 140, lose: 50,  dom: 50,  solid: 25, close: 15 },
  10: { win: 220, lose: 80,  dom: 80,  solid: 40, close: 25 },
  20: { win: 350, lose: 120, dom: 120, solid: 60, close: 35 }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const shortName = (n, max = 14) => {
  const parts = String(n || "").trim().split(/\s+/);
  const s = parts.length > 1 ? `${parts[0][0]} ${parts.slice(1).join(" ")}` : parts[0];
  return s.slice(0, max);
};
const fmtOv = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;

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
    step: "bwl",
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
  const ov = inn.over + 1;
  if (s.overs <= 2) return ov <= 1 ? "Opening Over" : "Final Over";
  if (s.overs <= 5) return ov <= 2 ? "Powerplay" : ov === 3 ? "Middle Over" : "Death Overs";
  if (s.overs <= 10) return ov <= 3 ? "Powerplay" : ov <= 7 ? "Middle Overs" : "Death Overs";
  return ov <= 6 ? "Powerplay" : ov <= 15 ? "Middle Overs" : "Death Overs";
}

// Realistic base outcome weights [W, 0, 1, 2, 3, 4, 6] per Batting Intent (equal 80v80 matchup)
const BAT_PROFILES = [
  [ 2.0, 48.0, 34.0, 10.0, 1.0,  4.5,  0.5], // 0: Defensive (~4.7 RPO)
  [ 3.0, 29.0, 44.0, 13.5, 2.0,  7.5,  1.0], // 1: Rotate    (~6.9 RPO)
  [ 4.5, 31.0, 34.0, 11.5, 1.5, 13.0,  4.5], // 2: Balanced  (~8.5 RPO)
  [ 7.2, 27.0, 27.0,  9.8, 1.0, 18.0, 10.0], // 3: Aggressive(~10.9 RPO)
  [11.5, 26.0, 18.0,  7.0, 0.5, 20.5, 16.5]  // 4: All-Out   (~13.0 RPO)
];

// Bowling Plan multipliers [W, 0, 1, 2, 3, 4, 6] (works for both Pace & Spin)
const BWL_PROFILES = [
  [0.84, 1.12, 1.04, 0.94, 0.90, 0.80, 0.76], // 0: Contain
  [0.96, 1.26, 0.84, 0.82, 0.85, 0.96, 0.94], // 1: Squeeze
  [1.00, 1.00, 1.00, 1.00, 1.00, 1.00, 1.00], // 2: Standard
  [1.30, 1.06, 0.90, 0.95, 1.00, 1.12, 1.08], // 3: Attack
  [1.20, 1.10, 0.94, 0.95, 0.95, 0.92, 1.06]  // 4: Variation
];

function simSingleBall(s, inn, batT, bwlT) {
  const batTeam = s[inn.bat];
  const bwlTeam = s[inn.bwl];
  const bowler = bwlTeam.xi[inn.bowlerIdx];
  const batter = batTeam.xi[inn.striker];
  const pitch = PITCHES[s.pitch] || PITCHES.sporting;
  const adv = MATRIX[batT][bwlT];

  // Effective ratings with pitch match, eye-in settling, and tailender realism
  const pMod = bowler.style === "SPIN" ? pitch.spin : pitch.pace;
  const settle = batter.balls >= 12 ? 4.5 : batter.balls >= 5 ? 2.5 : 0;
  const tailPen = batter.bat < 55 ? (55 - batter.bat) * 0.4 : 0;
  const effBat = batter.bat + pitch.bat + (batter.clutch - 75) * 0.12 + settle - tailPen;
  const effBwl = bowler.bwl + pMod + (bowler.clutch - 75) * 0.12;

  const skillDiff = Math.max(-35, Math.min(35, effBat - effBwl));
  const netEdge = (skillDiff + adv * 5.5) / 30; // Smooth ~ -1.5 to +1.5

  // Start from Batting Intent + Bowling Plan physics
  const base = BAT_PROFILES[batT] || BAT_PROFILES[2];
  const bMod = BWL_PROFILES[bwlT] || BWL_PROFILES[2];
  const w = base.map((v, i) => v * bMod[i]);

  // Apply match phase dynamics
  const ph = phaseName(s, inn);
  if (ph === "Powerplay" || ph === "Opening Over") {
    w[0] *= 1.08; w[5] *= 1.15;
  } else if (ph === "Death Overs" || ph === "Final Over" || s.isSuperOver) {
    w[0] *= 1.18; w[1] *= 0.90; w[5] *= 1.08; w[6] *= 1.22;
  }

  // Smooth exponential skill + tactical scaling
  w[0] *= Math.exp(-netEdge * 0.44); // Wicket
  w[1] *= Math.exp(-netEdge * 0.28); // Dot
  w[3] *= Math.exp(netEdge * 0.10);  // 2s
  w[5] *= Math.exp(netEdge * 0.38);  // 4s
  w[6] *= Math.exp(netEdge * 0.50);  // 6s

  // Genuine tailenders rarely clear the ropes consistently
  if (batter.bat < 50) { w[5] *= 0.60; w[6] *= 0.40; w[0] *= 1.25; }

  // Clamp wicket share to realistic bounds (1.2% - 28%)
  const nonWkt = w[1] + w[2] + w[3] + w[4] + w[5] + w[6];
  const wktRatio = Math.max(0.012, Math.min(0.28, w[0] / (w[0] + nonWkt)));
  const scale = (1 - wktRatio) / nonWkt;

  // Weighted roll
  let roll = Math.random();
  let pick = 0; // 0=W, 1=0, 2=1, 3=2, 4=3, 5=4, 6=6
  if (roll < wktRatio) {
    pick = 0;
  } else {
    roll -= wktRatio;
    for (let i = 1; i <= 6; i++) {
      roll -= w[i] * scale;
      if (roll <= 0 || i === 6) { pick = i; break; }
    }
  }

  const miles = [];
  let outcome = "0";
  let comm = "";
  let rScored = 0;
  let isWkt = false;

  batter.balls++;
  bowler.bBalls++;
  inn.ballInOver++;
  inn.part.balls++;
  const ovTag = `${inn.over}.${inn.ballInOver}`;

  if (pick === 0) {
    isWkt = true;
    inn.wkts++;
    batter.out = true;
    bowler.wkts++;
    inn.streakW++;
    outcome = "W";
    const how = ["Clean bowled!", "Caught in the deep!", "Edged & taken!", "Plumb LBW!", "Skied straight up!"][Math.floor(Math.random() * 5)];
    comm = `${ovTag}  ${shortName(bowler.name, 11)} to ${shortName(batter.name, 11)} — <b>OUT!</b> ${how}`;

    if (!s.isSuperOver) {
      if (inn.streakW === 3) miles.push({ title: "HAT-TRICK!", player: bowler.name, stat: `${bowler.wkts}/${bowler.conc}`, club: bwlTeam.club, color: "#FF4D6D" });
      if (bowler.wkts === 3 && !bowler.m3w) { bowler.m3w = true; miles.push({ title: "3-WICKET HAUL", player: bowler.name, stat: `3/${bowler.conc}`, club: bwlTeam.club, color: "#34D399" }); }
      if (bowler.wkts === 5 && !bowler.m5w) { bowler.m5w = true; miles.push({ title: "5-WICKET HAUL", player: bowler.name, stat: `5/${bowler.conc}`, club: bwlTeam.club, color: "#F5B841" }); }
    }
    inn.part = { runs: 0, balls: 0, m50: false, m100: false };
    if (inn.wkts < inn.maxWkts) inn.striker = inn.nextBat++;
  } else {
    inn.streakW = 0;
    const runsMap = [0, 0, 1, 2, 3, 4, 6];
    const r = runsMap[pick];
    rScored = r;
    inn.runs += r;
    batter.runs += r;
    bowler.conc += r;
    inn.part.runs += r;
    if (r === 4) batter.fours++;
    if (r === 6) batter.sixes++;
    outcome = String(r);

    const desc =
      r === 6 ? "<b>SIX!</b> Launched into the stands!" :
      r === 4 ? "<b>FOUR!</b> Cracked through the gap!" :
      r === 3 ? "3 runs — sharp running!" :
      r === 2 ? "2 runs" :
      r === 1 ? "1 run" : "Dot ball";
    comm = `${ovTag}  ${shortName(bowler.name, 11)} to ${shortName(batter.name, 11)} — ${desc}`;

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
  return { outcome, miles, adv, rScored, isWkt };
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

// Clean, zero-<pre> broadcast caption (stays well under Telegram's 1024-char photo caption cap)
function buildLiveCaption(s, banner = "") {
  const inn = s.inn;
  const batT = s[inn.bat];
  const bwlT = s[inn.bwl];
  const pitch = PITCHES[s.pitch] || PITCHES.sporting;
  const ovLimit = s.isSuperOver ? 1 : s.overs;
  const ballsBowled = inn.over * 6 + inn.ballInOver;
  const ballsLeft = Math.max(0, ovLimit * 6 - ballsBowled);
  const crr = ballsBowled > 0 ? ((inn.runs / ballsBowled) * 6).toFixed(2) : "0.00";

  const p1 = batT.xi[inn.striker];
  const p2 = batT.xi[inn.nonStriker];
  const rateLine = s.target
    ? `🎯  <b>Target ${s.target}</b>  ·  Need <b>${Math.max(0, s.target - inn.runs)}</b> off <b>${ballsLeft}b</b>`
    : `⚡  <b>CRR:</b> ${crr}  ·  🤝  <b>Stand:</b> ${inn.part.runs} (${inn.part.balls})`;

  const commBlock = inn.lastComm?.length
    ? `\n<blockquote expandable>🎙️ <b>Last Over Commentary (tap to expand)</b>\n${inn.lastComm.slice(-6).join("\n")}</blockquote>`
    : "";

  let prompt = "";
  if (banner) {
    prompt = `\n\n${banner}`;
  } else if (inn.step === "bwl") {
    prompt = `\n\n⚾  <b>${esc(bwlT.name)}</b> (${esc(bwlT.club)}) — Pick bowler for <b>Over ${inn.over + 1}</b>:`;
  } else if (inn.step === "w_tac") {
    const bwl = bwlT.xi[inn.bowlerIdx];
    const lbl = s.isSuperOver ? `SO Ball ${inn.ballInOver + 1}/6` : `Over ${inn.over + 1}`;
    prompt = `\n\n⚾  <b>${esc(bwl.name)}</b> ready (${lbl})\n🔒  <b>${esc(bwlT.name)}</b> — Select Bowling Plan:`;
  } else if (inn.step === "b_tac") {
    const lbl = s.isSuperOver ? `SO Ball ${inn.ballInOver + 1}/6` : `Over ${inn.over + 1}`;
    prompt = `\n\n🔒  Bowling Plan Locked (${lbl})\n🏏  <b>${esc(batT.name)}</b> — Select Batting Intent:`;
  }

  return (
    `🏏  <b>${esc(batT.club)}:  ${inn.runs}/${inn.wkts}</b>  <i>(${inn.over}.${inn.ballInOver}/${ovLimit} ov  ·  ${phaseName(s, inn)})</i>\n` +
    `${pitch.ico}  <i>${pitch.name}</i>   ·   ${rateLine}\n\n` +
    `▸ <b>${esc(shortName(p1.name, 14))}</b>  ${p1.runs}*(${p1.balls})   |   ${esc(shortName(p2.name, 14))}  ${p2.runs}(${p2.balls})` +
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

async function postFreshOverMsg(env, origin, chatId, s, banner = "", kb = null, keepOld = false) {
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
    if (!keepOld && oldId && oldId !== s.msgId) await delMsg(env, chatId, oldId);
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
  await ensureCardCols(env);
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
    lastBalls: [], tacLog: [], overLog: [], breakInfo: null, ft: null,
    msgId: null, msgIsPhoto: false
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
  if (s.phase === "innings_break") {
    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `🔔  <b>INNINGS BREAK</b> — Target: <b>${s.target}</b>. Tap below to start 2nd Innings:`,
      reply_markup: { inline_keyboard: [[{ text: "🏏 Start 2nd Innings", callback_data: `cm:nextinn:${s.id}` }]] }
    });
  }
  if (s.phase !== "live") return tg(env, "sendMessage", { chat_id: chatId, text: "Match is still in setup! Use the buttons above or /forfeit." });
  return postFreshOverMsg(env, origin, chatId, s, "", matchKb(s));
}

const FORFEIT_FINES = { 2: 60, 5: 100, 10: 160, 20: 250 };

export async function forfeitClubMatch(env, chatId, userId, name) {
  const row = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (!row) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Cricket Club match." });
  const s = JSON.parse(row.state_json);
  const uid = String(userId);
  const isHome = uid === String(s.home?.uid);
  const isAway = Boolean(s.away && uid === String(s.away.uid));
  const isLive = s.phase === "live" || s.phase === "innings_break";

  if (!isHome && !isAway) {
    const mem = await tg(env, "getChatMember", { chat_id: chatId, user_id: uid });
    const isAdmin = ["administrator", "creator"].includes(mem?.result?.status);
    const stalled = Date.now() - row.updated_at >= 5 * 60 * 1000;
    if (isAdmin && stalled) {
      await delMsg(env, chatId, s.msgId);
      await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();
      return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🛡️ Stalled match force-cleared by Admin <b>${esc(name)}</b> (5m+ AFK, no fines).` });
    }
    const who = s.away ? `<b>${esc(s.home.name)}</b> &amp; <b>${esc(s.away.name)}</b>` : `host <b>${esc(s.home.name)}</b>`;
    return tg(env, "sendMessage", {
      chat_id: chatId, parse_mode: "HTML",
      text: `🚫 Only ${who} can forfeit this match!${isAdmin ? "\n<i>Admins can force-clear only if stalled 5+ minutes.</i>" : ""}`
    });
  }

  if (!isLive) {
    await delMsg(env, chatId, s.msgId);
    await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();
    return tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: `🏳️ Match setup cancelled by <b>${esc(name)}</b> (No fine).` });
  }

  const fine = FORFEIT_FINES[s.overs] || 100;
  return tg(env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text:
      `🏳️  <b>CONFIRM MATCH FORFEIT?</b>\n\n` +
      `<b>${esc(name)}</b>, quitting this live <b>${s.overs}-Over</b> match applies:\n` +
      `• Your Penalty:  <b>-${fine} 🪙</b>  &amp;  <b>+1 Loss</b>\n` +
      `• Opponent Reward:  <b>+${fine} 🪙</b>  &amp;  <b>+1 Win</b>`,
    reply_markup: {
      inline_keyboard: [[
        { text: `🏳️ Confirm Forfeit (-${fine} 🪙)`, callback_data: `cm:ffok:${s.id}:${uid}` },
        { text: "❌ Keep Playing", callback_data: `cm:ffno:${s.id}:${uid}` }
      ]]
    }
  });
}

function calcMatchRewards(s, winnerTeam, i1, i2, t2) {
  const rw = FORMAT_REWARDS[s.overs] || FORMAT_REWARDS[5];
  let marginBonus = rw.close;
  let marginLabel = "Close Win";
  let loseBonus = 0;
  let loseLabel = "Match Fee";

  if (s.isSuperOver) {
    marginBonus = rw.solid; marginLabel = "Super Over Thriller";
    loseBonus = rw.close; loseLabel = "Fighting Spirit";
  } else if (winnerTeam.uid === t2.uid) {
    const wLeft = 10 - i2.wkts;
    if (wLeft >= 8) { marginBonus = rw.dom; marginLabel = "Dominant Margin"; }
    else if (wLeft >= 5) { marginBonus = rw.solid; marginLabel = "Solid Margin"; }
    else {
      marginBonus = rw.close; marginLabel = "Clutch Chase";
      if (wLeft <= 2) { loseBonus = rw.close; loseLabel = "Close Fight"; }
    }
  } else {
    const rDiff = Math.max(0, i1.runs - i2.runs);
    const rpo = rDiff / Math.max(1, s.overs);
    if (rpo >= 4) { marginBonus = rw.dom; marginLabel = "Dominant Margin"; }
    else if (rpo >= 2) { marginBonus = rw.solid; marginLabel = "Solid Margin"; }
    else {
      marginBonus = rw.close; marginLabel = "Tight Defence";
      if (rpo <= 1.2) { loseBonus = rw.close; loseLabel = "Close Fight"; }
    }
  }
  return {
    winBase: rw.win, marginBonus, marginLabel, winTotal: rw.win + marginBonus,
    loseBase: rw.lose, loseBonus, loseLabel, loseTotal: rw.lose + loseBonus
  };
}

// =========================================================================
// LUXURY 3-PAGE DARK OBSIDIAN & GOLD VECTOR PDF DOSSIER (Pure PDF 1.4)
// =========================================================================
function pdfEsc(str) {
  return String(str || "").replace(/[^\x20-\x7E]/g, "").replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function buildMatchPdfBytes(s, winnerClub, potm, marginText, rew) {
  const C = {
    bg:    "0.043 0.051 0.078",
    card:  "0.082 0.098 0.145",
    rowA:  "0.068 0.082 0.122",
    rowB:  "0.098 0.114 0.165",
    gold:  "0.831 0.686 0.216",
    white: "1 1 1",
    slate: "0.600 0.655 0.740",
    sky:   "0.220 0.741 0.973",
    green: "0.204 0.827 0.600",
    red:   "0.945 0.278 0.420"
  };

  const startPage = (subtitle) => {
    const ops = [];
    ops.push(`${C.bg} rg 0 0 595 842 re f`);
    ops.push(`${C.gold} RG 1.4 w 18 18 559 806 re S`);
    ops.push(`${C.card} rg 28 754 539 60 re f`);
    ops.push(`${C.gold} rg 28 810 539 4 re f`);
    ops.push(`${C.gold} rg BT /F2 14 Tf 42 786 Td (PRIME PITCH  -  OFFICIAL CRICKET CLUB DOSSIER) Tj ET`);
    ops.push(`${C.slate} rg BT /F1 9 Tf 42 766 Td (${pdfEsc(subtitle)}) Tj ET`);
    return ops;
  };

  const txt = (ops, font, size, color, x, y, text) => {
    ops.push(`${color} rg BT /${font} ${size} Tf ${x} ${y} Td (${pdfEsc(text)}) Tj ET`);
  };
  const rect = (ops, color, x, y, w, h) => {
    ops.push(`${color} rg ${x} ${y} ${w} ${h} re f`);
  };
  const strokeRect = (ops, color, x, y, w, h, lw = 0.8) => {
    ops.push(`${color} RG ${lw} w ${x} ${y} ${w} ${h} re S`);
  };

  const i1 = s.inn1, i2 = s.inn2 || s.inn;
  const t1 = s[i1.bat], t2 = s[i2.bat];
  const pitchName = PITCHES[s.pitch]?.name || "Sporting Pitch";
  const headerSub = `${s.home.club.toUpperCase()} (${s.home.name})  VS  ${s.away.club.toUpperCase()} (${s.away.name})  |  ${s.overs} OVERS  |  ${pitchName.toUpperCase()}`;

  const drawScorecardBlock = (ops, startY, innLabel, batTeam, bwlTeam, innObj) => {
    let y = startY;
    rect(ops, C.gold, 28, y, 539, 20);
    txt(ops, "F2", 10, C.bg, 38, y + 6, `${innLabel}: ${batTeam.club.toUpperCase()}  -  ${innObj.runs}/${innObj.wkts}  (${innObj.over}.${innObj.ballInOver} OV)`);
    y -= 20;

    rect(ops, C.card, 28, y, 539, 17);
    txt(ops, "F4", 8.5, C.gold, 36, y + 5, "BATTER                     STATUS      R     B    4s   6s     SR");
    y -= 16;

    const batters = batTeam.xi.filter((p) => p.balls > 0);
    batters.forEach((p, idx) => {
      rect(ops, idx % 2 === 0 ? C.rowA : C.rowB, 28, y, 539, 15);
      const nm = p.name.slice(0, 24).padEnd(26, " ");
      const st = (p.out ? "OUT" : "NOT OUT").padEnd(10, " ");
      const sr = p.balls ? ((p.runs / p.balls) * 100).toFixed(1) : "0.0";
      const line = `${nm} ${st} ${String(p.runs).padStart(3)}   ${String(p.balls).padStart(3)}   ${String(p.fours).padStart(3)}  ${String(p.sixes).padStart(3)}  ${sr.padStart(6)}`;
      txt(ops, "F3", 8.5, p.runs >= 30 ? C.sky : C.white, 36, y + 4, line);
      y -= 15;
    });

    y -= 8;
    rect(ops, C.card, 28, y, 539, 17);
    txt(ops, "F4", 8.5, C.gold, 36, y + 5, `${bwlTeam.club.slice(0, 18).toUpperCase()} BOWLING          OVERS    RUNS   WKTS    ECON`);
    y -= 16;

    const bowlers = bwlTeam.xi.filter((p) => p.bBalls > 0);
    bowlers.forEach((p, idx) => {
      rect(ops, idx % 2 === 0 ? C.rowA : C.rowB, 28, y, 539, 15);
      const nm = p.name.slice(0, 26).padEnd(28, " ");
      const ec = p.bBalls ? ((p.conc / p.bBalls) * 6).toFixed(2) : "0.00";
      const line = `${nm} ${fmtOv(p.bBalls).padStart(5)}    ${String(p.conc).padStart(4)}    ${String(p.wkts).padStart(3)}   ${ec.padStart(6)}`;
      txt(ops, "F3", 8.5, p.wkts >= 2 ? C.green : C.white, 36, y + 4, line);
      y -= 15;
    });

    return y;
  };

  // PAGE 1: RESULT HERO + STATS + 1ST INNINGS
  const p1 = startPage(headerSub);
  rect(p1, C.card, 28, 636, 539, 106);
  strokeRect(p1, C.gold, 28, 636, 539, 106, 1.0);
  txt(p1, "F2", 15, C.gold, 42, 716, marginText.toUpperCase());
  txt(p1, "F2", 11, C.white, 42, 694, `${t1.club.toUpperCase()}: ${i1.runs}/${i1.wkts} (${i1.over}.${i1.ballInOver} ov)     VS     ${t2.club.toUpperCase()}: ${i2.runs}/${i2.wkts} (${i2.over}.${i2.ballInOver} ov)`);
  txt(p1, "F2", 10, C.sky, 42, 672, `PLAYER OF THE MATCH:  ${potm.name.toUpperCase()}   (${potm.runs} runs, ${potm.fours}x4, ${potm.sixes}x6  |  ${potm.wkts}/${potm.conc})`);
  txt(p1, "F1", 9, C.green, 42, 650, `REWARDS:  Winner +${rew.winTotal} Coins (${rew.winBase} Win + ${rew.marginBonus} ${rew.marginLabel})   |   Runner-Up +${rew.loseTotal} Coins`);

  const allXI = [...s.home.xi, ...s.away.xi];
  const tot4 = allXI.reduce((a, p) => a + (p.fours || 0), 0);
  const tot6 = allXI.reduce((a, p) => a + (p.sixes || 0), 0);
  const batWins = (s.tacLog || []).filter((t) => t.adv > 0).length;
  const bwlWins = (s.tacLog || []).filter((t) => t.adv < 0).length;
  const boxes = [
    { lbl: "TOTAL RUNS", val: String(i1.runs + i2.runs), col: C.white },
    { lbl: "TOTAL WICKETS", val: String(i1.wkts + i2.wkts), col: C.red },
    { lbl: "BOUNDARIES", val: `${tot4}x4  /  ${tot6}x6`, col: C.gold },
    { lbl: "TACTICAL EDGE", val: `BAT ${batWins} - ${bwlWins} BWL`, col: C.sky }
  ];
  boxes.forEach((b, idx) => {
    const bx = 28 + idx * 137;
    rect(p1, C.card, bx, 574, 128, 50);
    strokeRect(p1, C.gold, bx, 574, 128, 50, 0.5);
    txt(p1, "F2", 7.5, C.slate, bx + 10, 608, b.lbl);
    txt(p1, "F2", 12, b.col, bx + 10, 586, b.val);
  });

  drawScorecardBlock(p1, 536, "1ST INNINGS", t1, t2, i1);
  txt(p1, "F1", 8, C.slate, 245, 28, "PRIME PITCH CRICKET CLUB  ·  PAGE 1 OF 3");

  // PAGE 2: 2ND INNINGS + OVER-BY-OVER CHART
  const p2 = startPage(headerSub);
  const yAfter2 = drawScorecardBlock(p2, 718, "2ND INNINGS", t2, t1, i2);

  const chartBottom = 68;
  const chartTop = Math.min(260, yAfter2 - 36);
  if (chartTop - chartBottom >= 90) {
    rect(p2, C.card, 28, chartBottom - 20, 539, chartTop - chartBottom + 48);
    strokeRect(p2, C.gold, 28, chartBottom - 20, 539, chartTop - chartBottom + 48, 0.7);
    txt(p2, "F2", 10, C.gold, 40, chartTop + 10, "OVER-BY-OVER RUNS CHART  (SKY = 1ST INN  |  GOLD = 2ND INN  |  RED = WICKET)");

    const logs1 = (s.overLog || []).filter((o) => o.inn === 1);
    const logs2 = (s.overLog || []).filter((o) => o.inn === 2);
    const maxOv = Math.max(logs1.length, logs2.length, 1);
    const maxRuns = Math.max(12, ...[...logs1, ...logs2].map((o) => o.runs));
    const plotH = chartTop - chartBottom - 16;
    const groupW = Math.min(48, Math.floor(490 / maxOv));
    const barW = Math.max(6, Math.floor(groupW / 2) - 4);

    p2.push(`${C.slate} RG 0.6 w 44 ${chartBottom} m 550 ${chartBottom} l S`);
    for (let i = 0; i < maxOv; i++) {
      const gx = 52 + i * groupW;
      const o1 = logs1[i], o2 = logs2[i];
      if (o1) {
        const h1 = Math.max(4, Math.round((o1.runs / maxRuns) * plotH));
        rect(p2, C.sky, gx, chartBottom, barW, h1);
        txt(p2, "F1", 7, C.white, gx + 1, chartBottom + h1 + 3, String(o1.runs));
        if (o1.wkts > 0) rect(p2, C.red, gx, chartBottom + h1 + 11, barW, 4);
      }
      if (o2) {
        const h2 = Math.max(4, Math.round((o2.runs / maxRuns) * plotH));
        rect(p2, C.gold, gx + barW + 2, chartBottom, barW, h2);
        txt(p2, "F1", 7, C.gold, gx + barW + 3, chartBottom + h2 + 3, String(o2.runs));
        if (o2.wkts > 0) rect(p2, C.red, gx + barW + 2, chartBottom + h2 + 11, barW, 4);
      }
      txt(p2, "F1", 7, C.slate, gx + 2, chartBottom - 11, `O${i + 1}`);
    }
  }
  txt(p2, "F1", 8, C.slate, 245, 28, "PRIME PITCH CRICKET CLUB  ·  PAGE 2 OF 3");

  // PAGE 3: SECRET 5x5 TACTICS REVEALED
  const p3 = startPage(headerSub);
  rect(p3, C.gold, 28, 718, 539, 20);
  txt(p3, "F2", 10, C.bg, 38, 724, "SECRET 5x5 TACTICAL MIND-GAME LOG  (HIDDEN DURING MATCH)");
  rect(p3, C.card, 28, 699, 539, 17);
  txt(p3, "F4", 8.5, C.gold, 36, 704, "OVER          BAT INTENT        BWL PLAN           TACTICAL EDGE    BALL-BY-BALL");

  let ty = 682;
  for (let i = 0; i < (s.tacLog || []).length && ty > 50; i++) {
    const t = s.tacLog[i];
    rect(p3, i % 2 === 0 ? C.rowA : C.rowB, 28, ty, 539, 15);
    const tag = String(t.tag).padEnd(13, " ");
    const bt = String(BAT_TACTICS[t.batT]?.name || "-").padEnd(17, " ");
    const wt = String(BWL_TACTICS[t.bwlT]?.name || "-").padEnd(18, " ");
    const ed = (t.adv > 0 ? `BATTER +${t.adv}` : t.adv < 0 ? `BOWLER ${t.adv}` : "EVEN").padEnd(16, " ");
    const eCol = t.adv > 0 ? C.green : t.adv < 0 ? C.red : C.slate;
    txt(p3, "F3", 8.5, C.white, 36, ty + 4, `${tag} ${bt} ${wt}`);
    txt(p3, "F4", 8.5, eCol, 288, ty + 4, ed);
    txt(p3, "F3", 8.5, C.gold, 390, ty + 4, String(t.balls || ""));
    ty -= 15;
  }
  txt(p3, "F1", 8, C.slate, 245, 28, "PRIME PITCH CRICKET CLUB  ·  PAGE 3 OF 3");

  const pages = [p1.join("\n"), p2.join("\n"), p3.join("\n")];
  const objs = [];
  objs.push("1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj");
  const kidIds = pages.map((_, i) => `${7 + i * 2} 0 R`).join(" ");
  objs.push(`2 0 obj << /Type /Pages /Kids [${kidIds}] /Count ${pages.length} >> endobj`);
  objs.push("3 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj");
  objs.push("4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >> endobj");
  objs.push("5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier >> endobj");
  objs.push("6 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Courier-Bold >> endobj");

  pages.forEach((stream, i) => {
    const pId = 7 + i * 2;
    const cId = pId + 1;
    objs.push(`${pId} 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R /F3 5 0 R /F4 6 0 R >> >> /Contents ${cId} 0 R >> endobj`);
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

async function finalizeMatch(env, origin, chatId, s, winnerTeam, loserTeam, marginText) {
  await ensureCardCols(env);
  const allP = [...s.home.xi.map((p) => ({ ...p, club: s.home.club })), ...s.away.xi.map((p) => ({ ...p, club: s.away.club }))];
  allP.sort((a, b) => (b.runs + b.wkts * 25) - (a.runs + a.wkts * 25));
  const potm = allP[0] || { uid: 0, name: "MVP", runs: 0, fours: 0, sixes: 0, wkts: 0, conc: 0 };

  const i1 = s.inn1, i2 = s.inn2 || s.inn;
  const t1 = s[i1.bat], t2 = s[i2.bat];
  const rew = calcMatchRewards(s, winnerTeam, i1, i2, t2);

  s.breakInfo = null;
  s.ft = {
    marginText,
    winnerClub: winnerTeam.club, winnerName: winnerTeam.name,
    loserClub: loserTeam.club, loserName: loserTeam.name,
    t1Club: t1.club, t1Score: `${i1.runs}/${i1.wkts} (${i1.over}.${i1.ballInOver})`,
    t2Club: t2.club, t2Score: `${i2.runs}/${i2.wkts} (${i2.over}.${i2.ballInOver})`,
    potmName: potm.name, potmStat: `${potm.runs}r · ${potm.wkts}/${potm.conc}`,
    rew
  };
  try {
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?")
      .bind(JSON.stringify(s), Date.now(), chatId).run();
  } catch {}
    try {
    const qLine = await trackMatchQuests(env, winnerTeam, loserTeam);
    if (qLine) finalText += `\n${qLine}`;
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
    `🪙  <b>PITCH COINS EARNED</b>\n` +
    `👑  <b>${esc(winnerTeam.name)}:</b>  <b>+${rew.winTotal} 🪙</b>  <i>(${rew.winBase} Win + ${rew.marginBonus} ${rew.marginLabel})</i>\n` +
    `🤝  <b>${esc(loserTeam.name)}:</b>  <b>+${rew.loseTotal} 🪙</b>  <i>(${rew.loseBase} Base${loseExtra})</i>`;

    let ftKb = null;
  let finalText = fullText;
  try {
    const tr = await recordTargetWin(env, winnerTeam.uid, loserTeam.uid, s.overs);
    if (tr?.line) finalText += `\n\n${tr.line}`;
    if (tr?.ready) {
      ftKb = { inline_keyboard: [[{ text: `✨ Claim ${tr.cardName}`, callback_data: `ct:claim:${winnerTeam.uid}` }]] };
    }
  } catch {}

  const png = cardPngUrl(origin, `/img/clubmatch?chat=${encodeURIComponent(chatId)}&ft=1&t=${Date.now()}`);
  const sentFt = await sendCardPhoto(env, chatId, png, finalText, ftKb, finalText);
  if (!sentFt?.result?.message_id) {
    await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: finalText, reply_markup: ftKb });
  }

  try {
    const pdfBytes = buildMatchPdfBytes(s, winnerTeam.club, potm, marginText, rew);
    const fname = `PrimePitch_${s.home.club.replace(/\W+/g, "")}_vs_${s.away.club.replace(/\W+/g, "")}.pdf`;
    await sendPdfDocument(env, chatId, fname, pdfBytes, `📄  <b>Official Dark Broadcast Dossier &amp; Secret Tactics PDF</b>\n<i>3-Page Report: Full Scorecards, Run Chart &amp; 5×5 Mind-Game Log.</i>`);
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
    } catch {}
  }

  await delMsg(env, chatId, s.msgId);
  await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();
}

async function handleInningsEnd(env, origin, chatId, s) {
  const inn = s.inn;

  if (s.innNum === 1) {
    s.inn1 = inn;
    s.target = inn.runs + 1;
    s.phase = "innings_break";
    const t1 = s[inn.bat], t2 = s[inn.bwl];
    const f4 = t1.xi.reduce((a, p) => a + p.fours, 0);
    const f6 = t1.xi.reduce((a, p) => a + p.sixes, 0);

    s.breakInfo = {
      batClub: t1.club, bwlClub: t2.club,
      score: `${inn.runs}/${inn.wkts}`, ov: `${inn.over}.${inn.ballInOver}/${s.overs}`,
      target: s.target, fours: f4, sixes: f6,
      lastBalls: [...(s.lastBalls || [])],
      topBats: [...t1.xi].filter((p) => p.balls > 0).sort((a, b) => b.runs - a.runs).slice(0, 4),
      topBwls: [...t2.xi].filter((p) => p.bBalls > 0).sort((a, b) => b.wkts - a.wkts || a.conc - b.conc).slice(0, 3)
    };

    const oldId = s.msgId;
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();

    const batSummary = s.breakInfo.topBats
      .map((p) => `• <b>${esc(shortName(p.name, 14))}</b>  ${p.runs}${p.out ? "" : "*"}(${p.balls})  <i>${p.fours}×4, ${p.sixes}×6</i>`).join("\n");
    const bwlSummary = s.breakInfo.topBwls
      .map((p) => `• <b>${esc(shortName(p.name, 14))}</b>  ${p.wkts}/${p.conc}  <i>(${fmtOv(p.bBalls)} ov)</i>`).join("\n");
    const commBlock = inn.lastComm?.length
      ? `\n<blockquote expandable>🎙️ <b>Final Over of 1st Innings (tap to expand)</b>\n${inn.lastComm.slice(-6).join("\n")}</blockquote>`
      : "";

    const cap =
      `🔔  <b>INNINGS BREAK  ·  1ST INNINGS COMPLETE</b>\n\n` +
      `🏏  <b>${esc(t1.club)}:  ${inn.runs}/${inn.wkts}</b>  <i>(${inn.over}.${inn.ballInOver}/${s.overs} ov  ·  ${f4}×4, ${f6}×6)</i>\n` +
      `🎯  <b>${esc(t2.club)} need ${s.target} runs to win!</b>\n\n` +
      `${batSummary}\n\n` +
      `${bwlSummary}${commBlock}`;

    const kb = { inline_keyboard: [[{ text: "🏏 Start 2nd Innings", callback_data: `cm:nextinn:${s.id}` }]] };
    const png = cardPngUrl(origin, `/img/clubmatch?chat=${encodeURIComponent(chatId)}&brk=1&t=${Date.now()}`);
    const sent = await sendCardPhoto(env, chatId, png, cap, kb, cap);
    if (!sent?.result?.message_id) {
      await tg(env, "sendMessage", { chat_id: chatId, parse_mode: "HTML", text: cap, reply_markup: kb });
    }
    if (oldId) await delMsg(env, chatId, oldId);
    s.msgId = sent?.result?.message_id || null;
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    return;
  }

  if (s.innNum === 2) {
    s.inn2 = inn;
    const t1 = s[s.inn1.bat], t2 = s[inn.bat];
    if (inn.runs > s.inn1.runs) return finalizeMatch(env, origin, chatId, s, t2, t1, `${t2.club} WON BY ${10 - inn.wkts} WICKETS!`);
    if (s.inn1.runs > inn.runs) return finalizeMatch(env, origin, chatId, s, t1, t2, `${t1.club} WON BY ${s.inn1.runs - inn.runs} RUNS!`);

    s.isSuperOver = true; s.soNum = 1; s.innNum = 3; s.target = null;
    s.inn = makeInnings(inn.bat, inn.bwl, true);
    s.lastBalls = [];
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    return postFreshOverMsg(env, origin, chatId, s, `🔥  <b>MATCH TIED! SUPER OVER #1 BEGINS!</b>\n<i>Ball-by-ball picks · 2 wickets = All Out!</i>`, matchKb(s));
  }

  if (s.innNum === 3) {
    s.so1 = inn; s.target = inn.runs + 1; s.innNum = 4;
    s.inn = makeInnings(inn.bwl, inn.bat, true);
    s.lastBalls = [];
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    return postFreshOverMsg(env, origin, chatId, s, `🔥  <b>SUPER OVER CHASE!</b>  Target: <b>${s.target}</b> off 6 balls!`, matchKb(s));
  }

  const t1 = s[s.so1.bat], t2 = s[inn.bat];
  if (inn.runs > s.so1.runs) return finalizeMatch(env, origin, chatId, s, t2, t1, `${t2.club} WON IN SUPER OVER #${s.soNum}!`);
  if (s.so1.runs > inn.runs) return finalizeMatch(env, origin, chatId, s, t1, t2, `${t1.club} WON IN SUPER OVER #${s.soNum}!`);

  s.soNum++; s.innNum = 3; s.target = null;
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
    if (act === "ffno") {
    if (uid !== parts[3]) return toast("Only the captain who requested forfeit can tap this!", true);
    await toast("Match continues!");
    try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: cb.message.message_id }); } catch {}
    return;
  }

  if (act === "ffok") {
    if (uid !== parts[3]) return toast("Only the forfeiting captain can confirm!", true);
    if (s.phase !== "live" && s.phase !== "innings_break") return toast("Match is no longer live!", true);
    const del = await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ? AND match_id = ?").bind(chatId, mid).run();
    if (!del.meta?.changes) return toast("Match already ended!");

    const fine = FORFEIT_FINES[s.overs] || 100;
    const quitter = uid === s.home.uid ? s.home : s.away;
    const winner = uid === s.home.uid ? s.away : s.home;

    try {
      await env.DB.batch([
        env.DB.prepare("UPDATE club_users SET losses = losses + 1, coins = MAX(0, coins - ?) WHERE user_id = ?").bind(fine, quitter.uid),
        env.DB.prepare("UPDATE club_users SET wins = wins + 1, coins = coins + ? WHERE user_id = ?").bind(fine, winner.uid)
      ]);
    } catch {}

    await delMsg(env, chatId, s.msgId);
    await toast(`Forfeited (-${fine} Coins)`);
    return tg(env, "editMessageText", {
      chat_id: chatId, message_id: cb.message.message_id, parse_mode: "HTML",
      text:
        `🏳️  <b>MATCH FORFEITED  ·  ${s.overs} OVERS</b>\n\n` +
        `<b>${esc(quitter.name)}</b> (<i>${esc(quitter.club)}</i>) conceded the match.\n\n` +
        `🏆  <b>${esc(winner.name)}:</b>  <b>+${fine} 🪙</b>  <i>(+1 Win)</i>\n` +
        `💸  <b>${esc(quitter.name)}:</b>  <b>-${fine} 🪙 Fine</b>  <i>(+1 Loss)</i>\n\n` +
        `<i>Note: Forfeit wins do not count toward Target Contracts.</i>`
    });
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

  if (act === "nextinn") {
    if (s.phase !== "innings_break") return toast("2nd Innings already started!");
    if (uid !== s.home.uid && uid !== s.away.uid) return toast("Only match captains can start 2nd innings!", true);
    try { await tg(env, "editMessageReplyMarkup", { chat_id: chatId, message_id: s.msgId, reply_markup: { inline_keyboard: [] } }); } catch {}
    s.phase = "live";
    s.innNum = 2;
    s.breakInfo = null;
    s.inn = makeInnings(s.inn1.bwl, s.inn1.bat, false);
    s.lastBalls = [];
    s.msgId = null;
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("2nd Innings underway!");
    return postFreshOverMsg(env, origin, chatId, s, `🎯  <b>CHASE BEGINS!</b>  Target: <b>${s.target}</b> runs`, matchKb(s), true);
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
      inn.batPick = null; inn.bwlPick = null; inn.step = "w_tac";
      const done = inn.ballInOver >= 6 || inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target);
      await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
      if (done) return handleInningsEnd(env, origin, chatId, s);
      return postFreshOverMsg(env, origin, chatId, s, "", matchKb(s));
    }

    if (s.innNum === 2 && inn.over === s.overs - 1) {
      const allMiles = [];
      const ballsRec = [];
      let ovRuns = 0, ovWkts = 0;
      inn.lastComm = [];
      await postFreshOverMsg(env, origin, chatId, s, `🔥  <b>FINAL OVER LIVE...</b>`, { inline_keyboard: [] });
      for (let b = 0; b < 6; b++) {
        if (inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target)) break;
        const res = simSingleBall(s, inn, batT, bwlT);
        ballsRec.push(res.outcome);
        ovRuns += res.rScored; if (res.isWkt) ovWkts++;
        allMiles.push(...res.miles);
        await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
        const tag = res.outcome === "W" ? "💥 WICKET!" : res.outcome === "6" ? "🚀 MASSIVE SIX!" : res.outcome === "4" ? "⚡ CRACKING FOUR!" : `🏏 ${res.outcome} Run(s)`;
        await editLiveMsg(env, chatId, s, `🔥  <b>FINAL OVER  ·  BALL ${b + 1}:</b>  ${tag}`, { inline_keyboard: [] });
        if (inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target)) break;
        await sleep(1400);
      }
      s.tacLog.push({ tag: `I2 Ov${s.overs}`, batT, bwlT, adv: MATRIX[batT][bwlT], balls: ballsRec.join(" ") });
      s.overLog.push({ inn: 2, ov: s.overs, runs: ovRuns, wkts: ovWkts });
      await fireMilestones(env, origin, chatId, allMiles);
      finishOver(inn);
      return handleInningsEnd(env, origin, chatId, s);
    }

    const allMiles = [];
    const ballsRec = [];
    let ovRuns = 0, ovWkts = 0;
    inn.lastComm = [];
    for (let b = 0; b < 6; b++) {
      if (inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target)) break;
      const res = simSingleBall(s, inn, batT, bwlT);
      ballsRec.push(res.outcome);
      ovRuns += res.rScored; if (res.isWkt) ovWkts++;
      allMiles.push(...res.miles);
    }
    s.tacLog.push({ tag: `I${s.innNum} Ov${inn.over + 1}`, batT, bwlT, adv: MATRIX[batT][bwlT], balls: ballsRec.join(" ") });
    s.overLog.push({ inn: s.innNum, ov: inn.over + 1, runs: ovRuns, wkts: ovWkts });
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
      inn.bwlPick = pick; inn.step = "b_tac";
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
  if (!row) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440"><rect width="800" height="440" fill="#08090D"/></svg>`;
  const s = JSON.parse(row.state_json);
  const pitchName = (PITCHES[s.pitch]?.name || "Sporting Pitch").toUpperCase();

  if (s.ft) {
    const f = s.ft, r = f.rew;
    const loseSub = r.loseBonus ? `${r.loseBase} BASE + ${r.loseBonus} ${r.loseLabel.toUpperCase()}` : `${r.loseBase} PARTICIPATION`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="440" viewBox="0 0 800 440">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="18%" r="68%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.24"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="440" fill="url(#bg)"/><rect width="800" height="440" fill="url(#gl)"/>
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

  if (s.breakInfo) {
    const b = s.breakInfo;
    const bubbles = (b.lastBalls || []).slice(-6).map((x, i) => {
      const cx = 480 + i * 48;
      const fill = x === "W" ? "#E11D48" : x === "6" ? "#D4AF37" : x === "4" ? "#0284C7" : "#1E2230";
      const tCol = x === "6" ? "#08090D" : "#FFFFFF";
      return `<circle cx="${cx}" cy="404" r="17" fill="${fill}" stroke="#D4AF37" stroke-opacity="0.45"/><text x="${cx}" y="410" fill="${tCol}" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" text-anchor="middle">${esc(x)}</text>`;
    }).join("");

    const batRows = b.topBats.slice(0, 3).map((p, i) => {
      const y = 248 + i * 32;
      const sr = p.balls ? Math.round((p.runs / p.balls) * 100) : 0;
      return `<text x="56" y="${y}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800">${esc(shortName(p.name, 14))}</text>` +
             `<text x="366" y="${y}" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${p.runs}${p.out ? "" : "*"}(${p.balls})  ·  SR ${sr}</text>`;
    }).join("");

    const bwlRows = b.topBwls.slice(0, 3).map((p, i) => {
      const y = 248 + i * 32;
      return `<text x="434" y="${y}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800">${esc(shortName(p.name, 14))}</text>` +
             `<text x="744" y="${y}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${p.wkts}/${p.conc}  (${fmtOv(p.bBalls)})</text>`;
    }).join("");

    return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="15%" r="70%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.2"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="460" fill="url(#bg)"/><rect width="800" height="460" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="428" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.5" stroke-width="1.8"/>
  <text x="42" y="54" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="3">INNINGS BREAK  ·  1ST INNINGS COMPLETE</text>
  <text x="758" y="54" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="2" text-anchor="end">${esc(pitchName)}  ·  ${b.fours}x4 / ${b.sixes}x6</text>
  <line x1="42" y1="70" x2="758" y2="70" stroke="#D4AF37" stroke-opacity="0.25"/>
  <text x="42" y="108" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="2">${esc(b.batClub.toUpperCase())}</text>
  <text x="42" y="168" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="62" font-weight="900">${esc(b.score)}</text>
  <text x="260" y="166" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="800">(${esc(b.ov)} OV)</text>
  <rect x="466" y="88" width="292" height="84" rx="14" fill="#131724" stroke="#D4AF37" stroke-opacity="0.6"/>
  <text x="612" y="120" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="middle">${esc(b.bwlClub.slice(0, 16).toUpperCase())} TARGET</text>
  <text x="612" y="158" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="30" font-weight="900" text-anchor="middle">${b.target} RUNS</text>
  <rect x="42" y="196" width="342" height="148" rx="12" fill="#11131C" stroke="#38BDF8" stroke-opacity="0.35"/>
  <text x="56" y="220" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2">TOP BATTERS</text>
  ${batRows}
  <rect x="416" y="196" width="342" height="148" rx="12" fill="#11131C" stroke="#34D399" stroke-opacity="0.35"/>
  <text x="434" y="220" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2">TOP BOWLERS</text>
  ${bwlRows}
  <text x="42" y="409" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2">FINAL OVER OF 1ST INNINGS</text>
  ${bubbles}
</svg>`;
  }

  const inn = s.inn;
  const batT = s[inn.bat], bwlT = s[inn.bwl];
  const p1 = batT.xi[inn.striker] || batT.xi[0];
  const p2 = batT.xi[inn.nonStriker] || batT.xi[1];
  const ovLimit = s.isSuperOver ? 1 : s.overs;
  const ballsBowled = inn.over * 6 + inn.ballInOver;
  const ballsLeft = Math.max(0, ovLimit * 6 - ballsBowled);
  const crr = ballsBowled > 0 ? ((inn.runs / ballsBowled) * 6).toFixed(2) : "0.00";
  const proj = ballsBowled > 0 ? Math.round((inn.runs / ballsBowled) * ovLimit * 6) : "—";
  const rrr = s.target && ballsLeft > 0 ? (((Math.max(0, s.target - inn.runs)) / ballsLeft) * 6).toFixed(2) : "—";

  const sr1 = p1.balls ? Math.round((p1.runs / p1.balls) * 100) : 0;
  const sr2 = p2.balls ? Math.round((p2.runs / p2.balls) * 100) : 0;

  const bowled = bwlT.xi.map((p, i) => ({ p, i })).filter((x) => x.p.bBalls > 0 || x.i === inn.bowlerIdx).slice(-2);
  const bwlSvg = bowled.length
    ? bowled.map((x, idx) => {
        const y = 374 + idx * 30;
        const ec = x.p.bBalls ? ((x.p.conc / x.p.bBalls) * 6).toFixed(2) : "0.00";
        const col = x.i === inn.bowlerIdx ? "#F5B841" : "#E2E8F0";
        return `<text x="58" y="${y}" fill="${col}" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800">${x.i === inn.bowlerIdx ? "▸ " : ""}${esc(shortName(x.p.name, 16))}</text>` +
               `<text x="440" y="${y}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="end">${fmtOv(x.p.bBalls)}</text>` +
               `<text x="545" y="${y}" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="end">${x.p.conc}</text>` +
               `<text x="640" y="${y}" fill="#34D399" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="end">${x.p.wkts}</text>` +
               `<text x="744" y="${y}" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="end">${ec}</text>`;
      }).join("")
    : `<text x="58" y="378" fill="#64748B" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="700">Waiting for bowling captain to select bowler...</text>`;

  const bubbles = (s.lastBalls || []).slice(-6).map((b, i) => {
    const cx = 448 + i * 52;
    const fill = b === "W" ? "#E11D48" : b === "6" ? "#D4AF37" : b === "4" ? "#0284C7" : b === "0" ? "#1E2230" : "#334155";
    const tCol = b === "6" ? "#08090D" : "#FFFFFF";
    return `<circle cx="${cx}" cy="466" r="19" fill="${fill}" stroke="#D4AF37" stroke-opacity="0.45"/><text x="${cx}" y="472" fill="${tCol}" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="900" text-anchor="middle">${esc(b)}</text>`;
  }).join("");

  const rightPill = s.target
    ? `<rect x="466" y="84" width="292" height="84" rx="14" fill="#131724" stroke="#D4AF37" stroke-opacity="0.6"/>
       <text x="612" y="114" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2" text-anchor="middle">TARGET ${s.target}  ·  RRR ${rrr}</text>
       <text x="612" y="152" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">NEED ${Math.max(0, s.target - inn.runs)} OFF ${ballsLeft}B</text>`
    : `<rect x="466" y="84" width="292" height="84" rx="14" fill="#131724" stroke="#D4AF37" stroke-opacity="0.38"/>
       <text x="612" y="114" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="2" text-anchor="middle">CRR ${crr}  ·  STAND ${inn.part.runs}(${inn.part.balls})</text>
       <text x="612" y="152" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">PROJECTED  ${proj}</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="520" viewBox="0 0 800 520">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="14%" r="72%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.18"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="520" fill="url(#bg)"/><rect width="800" height="520" fill="url(#gl)"/>
  <rect x="16" y="16" width="768" height="488" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.45" stroke-width="1.6"/>

  <text x="42" y="52" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="2">${esc(s.home.club.toUpperCase())}  VS  ${esc(s.away.club.toUpperCase())}</text>
  <text x="758" y="52" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" letter-spacing="2" text-anchor="end">${esc(pitchName)}  ·  ${esc(phaseName(s, inn).toUpperCase())}</text>
  <line x1="42" y1="68" x2="758" y2="68" stroke="#D4AF37" stroke-opacity="0.25"/>

  <text x="42" y="102" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="2">${esc(batT.club.toUpperCase())}</text>
  <text x="42" y="166" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="68" font-weight="900">${inn.runs}/${inn.wkts}</text>
  <text x="274" y="164" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="800">(${inn.over}.${inn.ballInOver}/${ovLimit})</text>
  ${rightPill}

  <rect x="42" y="186" width="716" height="114" rx="12" fill="#10131D" stroke="#38BDF8" stroke-opacity="0.35"/>
  <text x="58" y="212" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2">BATTER</text>
  <text x="440" y="212" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">R</text>
  <text x="515" y="212" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">B</text>
  <text x="590" y="212" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">4s</text>
  <text x="660" y="212" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">6s</text>
  <text x="744" y="212" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">SR</text>
  <line x1="56" y1="224" x2="744" y2="224" stroke="#FFFFFF" stroke-opacity="0.08"/>
  <text x="58" y="252" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900">▸ ${esc(shortName(p1.name, 16))}</text>
  <text x="440" y="252" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="17" font-weight="900" text-anchor="end">${p1.runs}</text>
  <text x="515" y="252" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700" text-anchor="end">${p1.balls}</text>
  <text x="590" y="252" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="end">${p1.fours}</text>
  <text x="660" y="252" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="end">${p1.sixes}</text>
  <text x="744" y="252" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="end">${sr1}</text>
  <text x="58" y="284" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700">  ${esc(shortName(p2.name, 16))}</text>
  <text x="440" y="284" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" text-anchor="end">${p2.runs}</text>
  <text x="515" y="284" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700" text-anchor="end">${p2.balls}</text>
  <text x="590" y="284" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700" text-anchor="end">${p2.fours}</text>
  <text x="660" y="284" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700" text-anchor="end">${p2.sixes}</text>
  <text x="744" y="284" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="700" text-anchor="end">${sr2}</text>

  <rect x="42" y="314" width="716" height="106" rx="12" fill="#10131D" stroke="#F5B841" stroke-opacity="0.35"/>
  <text x="58" y="340" fill="#F5B841" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" letter-spacing="2">BOWLER</text>
  <text x="440" y="340" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">O</text>
  <text x="545" y="340" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">R</text>
  <text x="640" y="340" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">W</text>
  <text x="744" y="340" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="900" text-anchor="end">ECON</text>
  <line x1="56" y1="350" x2="744" y2="350" stroke="#FFFFFF" stroke-opacity="0.08"/>
  ${bwlSvg}

  <text x="42" y="472" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="900" letter-spacing="2">PARTNERSHIP ${inn.part.runs}(${inn.part.balls})  ·  LAST OVER</text>
  ${bubbles || `<text x="580" y="472" fill="#64748B" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="700" text-anchor="middle">Waiting for first delivery...</text>`}
</svg>`;
}

export function renderMilestoneSvg(title, player, stat, club, color = "#F5B841") {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="360" viewBox="0 0 800 360">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="40%" r="60%"><stop offset="0%" stop-color="${color}" stop-opacity="0.28"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="360" fill="url(#bg)"/><rect width="800" height="360" fill="url(#gl)"/>
  <rect x="20" y="20" width="760" height="320" rx="18" fill="none" stroke="${color}" stroke-opacity="0.55" stroke-width="2"/>
  <text x="400" y="88" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="22" font-weight="900" letter-spacing="6" text-anchor="middle">✨ ${esc(title.toUpperCase())} ✨</text>
  <text x="400" y="176" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="48" font-weight="900" text-anchor="middle">${esc(player.toUpperCase())}</text>
  <text x="400" y="246" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${esc(stat)}</text>
  <text x="400" y="302" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="4" text-anchor="middle">
  </svg>`;
}

// =========================================================================
// WORLDWIDE OPTION B SANITIZER (Strictly 1 Edition Per Player Name in XI)
// =========================================================================
export async function sanitizeUserXi(env, userId) {
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(String(userId)).all();
  const rows = (res.results || [])
    .map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade || 0) }))
    .filter((x) => x.card);

  const xi = rows.filter((r) => r.xi_slot >= 1 && r.xi_slot <= 11).sort((a, b) => a.xi_slot - b.xi_slot);
  const bench = rows.filter((r) => r.xi_slot === 0);

  const byName = new Map();
  for (const r of xi) {
    const k = normName(r.card.name);
    if (!byName.has(k)) byName.set(k, []);
    byName.get(k).push(r);
  }

  const statSum = (c) => (c.bat || 0) + (c.bwl || 0) + (c.clutch || 0);
  const demote = [];
  const keptNames = new Set();

  for (const [k, group] of byName.entries()) {
    keptNames.add(k);
    if (group.length > 1) {
      group.sort((a, b) =>
        b.card.ovr - a.card.ovr ||
        statSum(b.card) - statSum(a.card) ||
        a.xi_slot - b.xi_slot
      );
      for (let i = 1; i < group.length; i++) demote.push(group[i]);
    }
  }

  if (!demote.length) return 0;

  const stmts = [];
  const freedSlots = [];
  for (const d of demote) {
    freedSlots.push(d.xi_slot);
    stmts.push(env.DB.prepare("UPDATE club_cards SET xi_slot = 0 WHERE uid = ?").bind(d.uid));
  }

  // Auto-fill freed slots from highest-OVR non-duplicate Bench players
  bench.sort((a, b) => b.card.ovr - a.card.ovr || statSum(b.card) - statSum(a.card));
  const usedBench = new Set();
  for (const slot of freedSlots) {
    const rep = bench.find((b) => !usedBench.has(b.uid) && !keptNames.has(normName(b.card.name)));
    if (rep) {
      usedBench.add(rep.uid);
      keptNames.add(normName(rep.card.name));
      stmts.push(env.DB.prepare("UPDATE club_cards SET xi_slot = ? WHERE uid = ?").bind(slot, rep.uid));
    }
  }

  if (stmts.length) await env.DB.batch(stmts);
  return demote.length;
}

export async function sanitizeAllClubsXi(env) {
  const res = await env.DB.prepare("SELECT DISTINCT user_id FROM club_cards WHERE xi_slot > 0").all();
  let fixedClubs = 0, movedCards = 0;
  for (const r of res.results || []) {
    const moved = await sanitizeUserXi(env, r.user_id);
    if (moved > 0) { fixedClubs++; movedCards += moved; }
  }
  return { fixedClubs, movedCards };
}
