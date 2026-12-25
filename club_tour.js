import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { CLUB_POOL, RARITY_META, getCardById, unpackCard } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { renderCard2Svg, getCardTheme, getCardPlayStyles, formatPlayStylesHtml } from "./club_styles.js";
import { fetchPlayerPhoto } from "./hilo.js";
import {
  fetchGitHubAsset,
  CLUB_TOUR_PROGRESS_SQLS,
  ensureTourProgressSchema,
  getTourProgress
} from "./club_hq.js";
import {
  TOUR_FORMATS,
  TRIPLE_CROWN_REWARD,
  getTeamsByFormat,
  getTourTeamById
} from "./club_tour_data.js";

// =========================================================================
// 1. SCHEMA (1 ROW PER USER FOR PAUSE/RESUME + PENDING VAULT PICKS)
// =========================================================================
export const CLUB_TOUR_SQLS = [
  ...CLUB_TOUR_PROGRESS_SQLS,
  `CREATE TABLE IF NOT EXISTS club_tour_matches (
    user_id TEXT PRIMARY KEY,
    match_json TEXT DEFAULT '',
    pending_pick_json TEXT DEFAULT '',
    updated_at INTEGER DEFAULT 0
  )`
];

let _tourMigrated = false;
async function ensureTourSchema(env) {
  if (_tourMigrated) return;
  await ensureTourProgressSchema(env);
  for (const q of CLUB_TOUR_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _tourMigrated = true;
}

const normName = (n) => String(n || "").trim().toLowerCase();
const shortName = (n) => {
  const p = String(n || "Player").trim().split(/\s+/);
  return p.length > 1 ? `${p[0][0]}. ${p[p.length - 1]}` : p[0];
};
const initialsOf = (n) =>
  String(n || "PP").trim().split(/\s+/).map((x) => x[0] || "").join("").slice(0, 2).toUpperCase();
const fmtOvers = (balls) => `${Math.floor(balls / 6)}.${balls % 6}`;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

const SPIN_HINTS = [
  "warne", "murali", "ashwin", "jadeja", "rashid", "narine", "chahal", "kuldeep",
  "varun", "zampa", "vettori", "harbhajan", "kumble", "tahir", "badree", "saqlain",
  "shakib", "axar", "moeen", "livingstone", "maxwell", "yuvraj", "hogg", "kishore",
  "chahar", "hasaranga", "santner", "lyon", "swann", "maharaj", "shamsi", "bishnoi"
];

function inferStyle(card) {
  if (!card) return "bat";
  const nm = normName(card.name);
  if (SPIN_HINTS.some((h) => nm.includes(h))) return "spin";
  const ps = getCardPlayStyles(card);
  if (ps.some((p) => /spin|mystery|web|turn/i.test(`${p.short} ${p.name || ""}`))) return "spin";
  if (card.role === "BWL" || card.role === "AR") return "pace";
  return "bat";
}

// =========================================================================
// 2. DB STATE LOADERS & SAVERS (1-ROW PERSISTENCE)
// =========================================================================
async function getMatchRow(env, userId) {
  await ensureTourSchema(env);
  const uid = String(userId);
  const row = await env.DB.prepare("SELECT * FROM club_tour_matches WHERE user_id = ?").bind(uid).first();
  if (!row) return { match: null, pendingPick: null };
  let match = null;
  let pendingPick = null;
  try { match = row.match_json ? JSON.parse(row.match_json) : null; } catch {}
  try { pendingPick = row.pending_pick_json ? JSON.parse(row.pending_pick_json) : null; } catch {}
  return { match, pendingPick };
}

async function saveMatchState(env, userId, match) {
  await ensureTourSchema(env);
  const uid = String(userId);
  const json = match ? JSON.stringify(match) : "";
  await env.DB.prepare(
    `INSERT INTO club_tour_matches (user_id, match_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET match_json = excluded.match_json, updated_at = excluded.updated_at`
  ).bind(uid, json, Date.now()).run();
}

async function savePendingPick(env, userId, pickObj) {
  await ensureTourSchema(env);
  const uid = String(userId);
  const json = pickObj ? JSON.stringify(pickObj) : "";
  await env.DB.prepare(
    `INSERT INTO club_tour_matches (user_id, pending_pick_json, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET pending_pick_json = excluded.pending_pick_json, updated_at = excluded.updated_at`
  ).bind(uid, json, Date.now()).run();
}

async function getUserXiSquad(env, userId) {
  const uid = String(userId);
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot BETWEEN 1 AND 11 ORDER BY xi_slot ASC"
  ).bind(uid).all();
  const rows = (res.results || [])
    .map((r) => ({
      uid: Number(r.uid),
      slot: Number(r.xi_slot),
      upgrade: Number(r.upgrade || 0),
      card: getCardById(r.card_id, r.upgrade || 0)
    }))
    .filter((x) => x.card);

  if (rows.length < 11) return { ok: false, count: rows.length, xi: [], ovr: 0, chem: 0 };

  const ovr = Math.round(rows.reduce((s, x) => s + x.card.ovr, 0) / 11);
  const roles = { WK: 0, BAT: 0, AR: 0, BWL: 0 };
  const nats = {};
  for (const x of rows) {
    roles[x.card.role] = (roles[x.card.role] || 0) + 1;
    const nat = String(x.card.nat || "INT").toUpperCase();
    nats[nat] = (nats[nat] || 0) + 1;
  }
  const bal = (roles.WK >= 1 ? 12 : 0) + (roles.BAT >= 3 ? 10 : roles.BAT * 3) + (roles.BWL >= 3 ? 10 : roles.BWL * 3) + (roles.AR >= 1 ? 6 : 0);
  const links = Object.values(nats).reduce((s, n) => s + (n >= 2 ? (n - 1) * 4 : 0), 0);
  const chem = Math.min(100, 52 + bal + Math.min(20, links));

  const xi = rows.map((x) => {
    const ps = getCardPlayStyles(x.card);
    return {
      name: x.card.name,
      role: x.card.role,
      bat: Number(x.card.bat || 75),
      bwl: Number(x.card.bwl || 45),
      clt: Number(x.card.clutch || 78),
      ovr: Number(x.card.ovr || 80),
      style: inferStyle(x.card),
      ps: ps.length ? `${ps[0].short}${ps[0].suffix}` : ""
    };
  });

  return { ok: true, count: 11, xi, ovr, chem };
}

// =========================================================================
// 3. MATCH INITIALIZER, ADAPTIVE AI SCALING & INNINGS ENGINE
// =========================================================================
function scaleAiSquad(team, userOvr) {
  const diff = Math.max(0, userOvr - team.ovr);
  const boost = team.ovr >= 99 ? 0 : Math.min(6, Math.round(diff * 0.45));
  const effOvr = Math.min(99, team.ovr + boost);
  const xi = team.xi.map((p) => ({
    ...p,
    bat: clamp(p.bat + (p.bat >= 65 ? boost : Math.floor(boost / 2)), 35, 99),
    bwl: clamp(p.bwl + (p.bwl >= 65 ? boost : Math.floor(boost / 2)), 25, 99),
    clt: clamp(p.clt + boost, 50, 99),
    ps: ""
  }));
  return { xi, effOvr, boost };
}

function createInningsState(batSide, bowlSide, squadBat, squadBowl, maxOvers, target = null) {
  return {
    batSide, bowlSide, runs: 0, wkts: 0, balls: 0, maxOvers, target,
    declared: false, allOut: false,
    striker: 0, nonStriker: 1, nextBat: 2,
    curBowler: -1, lastBowler: -1,
    ballAge: 0, newBallsTaken: 0,
    pRuns: 0, pBalls: 0, recentBalls: [], overRunsThis: 0,
    batCard: squadBat.map((p) => ({ name: p.name, role: p.role, r: 0, b: 0, f4: 0, f6: 0, out: false, how: "" })),
    bowlCard: squadBowl.map((p) => ({ name: p.name, role: p.role, style: p.style, b: 0, m: 0, r: 0, w: 0, stamina: 100 }))
  };
}

function initNewMatch(user, squad, team) {
  const aiScaled = scaleAiSquad(team, squad.ovr);
  const weatherPool = team.fmt === "test"
    ? [team.weather, "Overcast", "Sunny", "Humid"]
    : [team.weather, "Clear Night", "Humid", "Overcast"];
  const weather = Math.random() < 0.65 ? team.weather : weatherPool[Math.floor(Math.random() * weatherPool.length)];

  return {
    id: `${team.id}_${Date.now()}`,
    fmt: team.fmt, teamId: team.id, stage: team.stage,
    userClub: user.club_name || "MY CLUB", userOvr: squad.ovr, userChem: squad.chem, userXi: squad.xi,
    aiName: team.name, aiShort: team.short, aiOvr: aiScaled.effOvr, aiBaseOvr: team.ovr, aiXi: aiScaled.xi,
    venue: team.venue, perk: team.perk, pitch: { ...team.pitch }, weather,
    phase: "toss", tossWinner: null, tossCall: null, tossDecision: null, tossNote: "",
    day: 1, dayBalls: 0, totalTestBalls: 0,
    rainEvents: 0, dlsApplied: false, rainFlash: false,
    innings: [], innIdx: 0,
    batAgg: 2, bowlField: 1, bowlPlan: 0, selBowler: -1,
    log: [], pauseReason: "", result: null
  };
}

function getEligibleBowlers(m, inn, side) {
  const squad = side === "user" ? m.userXi : m.aiXi;
  const maxBalls = TOUR_FORMATS[m.fmt].maxBowlOvers * 6;
  const primary = [], allIndices = [];
  for (let i = 0; i < squad.length; i++) {
    const bc = inn.bowlCard[i];
    if (bc.b >= maxBalls || i === inn.lastBowler) continue;
    allIndices.push(i);
    if (squad[i].role === "BWL" || squad[i].role === "AR" || squad[i].bwl >= 65) primary.push(i);
  }
  const pool = primary.length >= 2 ? primary : allIndices;
  return pool.sort((a, b) => (squad[b].bwl + inn.bowlCard[b].stamina * 0.25) - (squad[a].bwl + inn.bowlCard[a].stamina * 0.25));
}

function chooseAiBowler(m, inn, side) {
  const opts = getEligibleBowlers(m, inn, side);
  if (!opts.length) return 0;
  const squad = side === "user" ? m.userXi : m.aiXi;
  const ov = Math.floor(inn.balls / 6);
  const isDeath = (m.fmt === "t20" && ov >= 15) || (m.fmt === "odi" && ov >= 40);
  const isNewBall = inn.ballAge < 12;
  const spinBonus = m.pitch.spin + (m.fmt === "test" ? (m.day - 1) * 7 : 0);

  let bestIdx = opts[0], bestScore = -999;
  for (const i of opts) {
    const p = squad[i], bc = inn.bowlCard[i];
    let score = p.bwl * 1.1 + bc.stamina * 0.45 + Math.random() * 6;
    if (isNewBall && p.style === "pace") score += 14;
    if (isDeath && p.style === "pace") score += 10 + p.clt * 0.2;
    if (!isNewBall && p.style === "spin" && spinBonus >= 72) score += 15;
    if (bc.stamina < 45) score -= 22;
    if (score > bestScore) { bestScore = score; bestIdx = i; }
  }
  return bestIdx;
}

function chooseAiBattingAgg(m, inn) {
  const ov = inn.balls / 6, wLeft = 10 - inn.wkts;
  if (m.fmt === "test") {
    const lead = getTestLead(m, inn.batSide);
    if (inn.target) {
      const rrr = (inn.target - inn.runs) / Math.max(1, (450 * 6 - m.totalTestBalls) / 6);
      if (rrr > 4.8 && wLeft >= 4) return 3;
      return wLeft <= 3 ? 0 : 2;
    }
    if (m.innIdx === 2 && m.day >= 4 && lead > 160 && wLeft >= 4) return 3;
    return (inn.ballAge < 15 || wLeft <= 3) ? 1 : 2;
  }
  const remOv = Math.max(0.5, (inn.maxOvers * 6 - inn.balls) / 6);
  if (inn.target) {
    const rrr = (inn.target - inn.runs) / remOv;
    if (rrr >= 11) return 4;
    if (rrr >= 8.2) return wLeft >= 3 ? 3 : 2;
    return (rrr <= 4.5 && wLeft <= 4) ? 1 : 2;
  }
  if (m.fmt === "t20") return ov >= 16 ? (wLeft >= 3 ? 4 : 3) : (ov < 6 ? (wLeft >= 8 ? 3 : 2) : (wLeft >= 6 ? 3 : 2));
  if (ov >= 42) return wLeft >= 4 ? 4 : 3;
  if (ov >= 34) return wLeft >= 5 ? 3 : 2;
  return (inn.wkts >= 3 && ov < 20) ? 1 : 2;
}

function chooseAiBowlingTactics(m, inn, bIdx) {
  const striker = inn.batCard[inn.striker];
  const bowler = (inn.bowlSide === "ai" ? m.aiXi : m.userXi)[bIdx];
  const ov = Math.floor(inn.balls / 6);
  const isDeath = (m.fmt === "t20" && ov >= 15) || (m.fmt === "odi" && ov >= 40);
  if (m.fmt === "test") {
    return {
      field: (striker.b < 15 || inn.ballAge < 18) ? 0 : 1,
      plan: bowler.style === "spin" ? 3 : (inn.ballAge < 22 ? 0 : (Math.random() < 0.35 ? 2 : 0))
    };
  }
  if (isDeath) return { field: 2, plan: bowler.style === "spin" ? 3 : (Math.random() < 0.65 ? 1 : 3) };
  if (striker.b < 10) return { field: 0, plan: bowler.style === "spin" ? 3 : 0 };
  return { field: 1, plan: bowler.style === "spin" ? 3 : (Math.random() < 0.3 ? 2 : 0) };
}
// =========================================================================
// 4. BALL-BY-BALL PHYSICS ENGINE (PITCH · SET-NESS · STAMINA · PLAYSTYLES)
// =========================================================================
function getTestTotals(m) {
  let userRuns = 0, aiRuns = 0;
  for (const inn of m.innings) {
    if (inn.batSide === "user") userRuns += inn.runs;
    else aiRuns += inn.runs;
  }
  return { userRuns, aiRuns };
}

function getTestLead(m, side) {
  const { userRuns, aiRuns } = getTestTotals(m);
  return side === "user" ? userRuns - aiRuns : aiRuns - userRuns;
}

function getBatterConfidence(ballsFaced) {
  if (ballsFaced <= 8) return { label: "COLD", batMod: -4, wktMod: 1.24, col: "#38BDF8" };
  if (ballsFaced <= 20) return { label: "EYE IN", batMod: 1, wktMod: 1.0, col: "#CBD5E1" };
  if (ballsFaced <= 49) return { label: "SET", batMod: 5, wktMod: 0.82, col: "#34D399" };
  return { label: "DOMINANT", batMod: 9, wktMod: 0.72, col: "#FDE047" };
}

function checkTestTargetHit(m, inn) {
  return inn.target !== null && inn.runs >= inn.target;
}

function triggerRainIfDue(m, inn) {
  if (m.rainEvents >= (m.fmt === "test" ? 2 : 1)) return null;
  const baseChance = m.weather === "Overcast" ? 0.032 : 0.011;
  const ov = Math.floor(inn.balls / 6);
  if (m.fmt !== "test" && (ov < 4 || ov >= inn.maxOvers - 2)) return null;
  if (m.fmt === "test" && (m.day === 1 && m.dayBalls < 120)) return null;
  if (Math.random() > baseChance) return null;

  m.rainEvents += 1;
  m.rainFlash = true;

  if (m.fmt === "test") {
    const lostOv = 10 + Math.floor(Math.random() * 14);
    const lostBalls = Math.min(90 * 6 - m.dayBalls, lostOv * 6);
    m.dayBalls += lostBalls;
    m.totalTestBalls += lostBalls;
    if (m.dayBalls >= 90 * 6 && m.day < 5) {
      m.day += 1;
      m.dayBalls = 0;
    }
    return `🌧️ RAIN DELAY! ${Math.floor(lostBalls / 6)} overs washed out — clock tightens on Day ${m.day}!`;
  }

  const maxLoss = m.fmt === "t20" ? 4 : 10;
  const minLoss = m.fmt === "t20" ? 2 : 5;
  const remOv = Math.floor((inn.maxOvers * 6 - inn.balls) / 6);
  const lostOv = Math.min(Math.max(1, remOv - 2), minLoss + Math.floor(Math.random() * (maxLoss - minLoss + 1)));
  if (lostOv <= 0) return null;

  inn.maxOvers -= lostOv;
  m.dlsApplied = true;
  if (inn.target !== null) {
    const oldOrig = TOUR_FORMATS[m.fmt].overs;
    const ratio = inn.maxOvers / oldOrig;
    const wktFactor = 1 - inn.wkts * 0.018;
    const origTarget = m.innings[0].runs + 1;
    const revised = Math.max(inn.runs + 6, Math.round(origTarget * (0.38 + 0.62 * ratio) * Math.max(0.86, wktFactor)));
    inn.target = Math.min(origTarget, revised);
    return `🌧️ RAIN & DLS! Match cut to ${inn.maxOvers} ov · Revised Target: ${inn.target} runs!`;
  }
  return `🌧️ RAIN SHOWER! Innings trimmed to ${inn.maxOvers} overs — adjust tempo now!`;
}

function simulateOver(m, agg, field, plan, bowlerIdx) {
  const inn = m.innings[m.innIdx];
  const batSquad = inn.batSide === "user" ? m.userXi : m.aiXi;
  const bowlSquad = inn.bowlSide === "user" ? m.userXi : m.aiXi;
  const bPlayer = bowlSquad[bowlerIdx];
  const bCard = inn.bowlCard[bowlerIdx];

  inn.curBowler = bowlerIdx;
  inn.recentBalls = [];
  inn.overRunsThis = 0;
  m.rainFlash = false;

  const events = [];
  let stopEarly = "";

  const dayWear = m.fmt === "test" ? (m.day - 1) * 14 : (m.innIdx === 1 ? 10 : 0);
  const paceFactor = (m.pitch.pace + (inn.ballAge < 15 ? 12 : 0) + (m.weather === "Overcast" ? 8 : 0)) / 100;
  const spinFactor = (m.pitch.spin + dayWear) / 100;
  const batPitch = (m.pitch.bat - dayWear * 0.45) / 100;
  const userChemMod = (m.userChem - 70) * 0.08;

  const AGG_CFG = [
    [0.52, 0.52, 0.35, 0.12],
    [0.78, 0.72, 0.68, 0.32],
    [1.00, 1.00, 1.00, 0.85],
    [1.26, 1.38, 1.35, 1.55],
    [1.50, 2.05, 1.55, 2.45]
  ][clamp(agg, 0, 4)];

  const FLD_CFG = [
    [1.14, 1.24],
    [1.00, 1.00],
    [0.84, 0.78]
  ][clamp(field, 0, 2)];

  for (let ball = 0; ball < 6; ball++) {
    if (inn.wkts >= 10 || inn.allOut || checkTestTargetHit(m, inn)) break;
    if (m.fmt !== "test" && inn.balls >= inn.maxOvers * 6) break;
    if (m.fmt === "test" && m.totalTestBalls >= 450 * 6) break;

    const sIdx = inn.striker;
    const sPlayer = batSquad[sIdx];
    const sCard = inn.batCard[sIdx];
    const conf = getBatterConfidence(sCard.b);

    let planRunMod = 1.0, planWktMod = 1.0;
    if (plan === 0) {
      if (inn.ballAge < 20 || paceFactor > 0.82) planWktMod *= 1.18;
      if (agg <= 1) planRunMod *= 0.88;
    } else if (plan === 1) {
      if (agg >= 3) { planRunMod *= 0.80; planWktMod *= 1.22; }
      else planRunMod *= 0.90;
    } else if (plan === 2) {
      if (sCard.b < 10 || sPlayer.role === "BWL") planWktMod *= 1.25;
      else if (batPitch > 0.82) planRunMod *= 1.18;
    } else if (plan === 3) {
      if (bPlayer.style === "spin") planWktMod *= (0.9 + spinFactor * 0.35);
      if (agg === 4) planWktMod *= 1.25;
      if (agg <= 1) planRunMod *= 0.92;
    }

    const stamPenalty = bCard.stamina < 45 ? (45 - bCard.stamina) * 0.25 : 0;
    let effBat = sPlayer.bat + conf.batMod + (inn.batSide === "user" ? userChemMod : 0);
    let effBwl = bPlayer.bwl - stamPenalty + (inn.bowlSide === "user" ? userChemMod : 0);
    if (bPlayer.style === "pace") effBwl += (paceFactor - 0.72) * 16;
    if (bPlayer.style === "spin") effBwl += (spinFactor - 0.72) * 18;
    effBat += (batPitch - 0.75) * 14;

    const isClutch = (m.fmt !== "test" && inn.balls >= (inn.maxOvers - 4) * 6) || (inn.target && inn.target - inn.runs <= 30);
    if (isClutch) {
      effBat += (sPlayer.clt - 82) * 0.18;
      effBwl += (bPlayer.clt - 82) * 0.18;
    }

    const delta = clamp((effBat - effBwl) / 28, -0.75, 0.75);
    const fmtBaseWkt = m.fmt === "test" ? 0.0175 : (m.fmt === "odi" ? 0.024 : 0.044);
    const fmtBaseRun = m.fmt === "test" ? 0.56 : (m.fmt === "odi" ? 0.92 : 1.32);

    const wktProb = clamp(
      fmtBaseWkt * AGG_CFG[1] * FLD_CFG[1] * conf.wktMod * planWktMod * (1 - delta * 0.42),
      0.004, 0.24
    );

    inn.balls += 1;
    bCard.b += 1;
    sCard.b += 1;
    inn.pBalls += 1;
    if (m.fmt === "test") { m.dayBalls += 1; m.totalTestBalls += 1; }

    if (Math.random() < wktProb) {
      inn.wkts += 1;
      bCard.w += 1;
      sCard.out = true;
      const modes = bPlayer.style === "spin"
        ? [`b ${shortName(bPlayer.name)}`, `st WK b ${shortName(bPlayer.name)}`, `lbw b ${shortName(bPlayer.name)}`, `c slip b ${shortName(bPlayer.name)}`]
        : [`b ${shortName(bPlayer.name)}`, `c WK b ${shortName(bPlayer.name)}`, `lbw b ${shortName(bPlayer.name)}`, `c deep b ${shortName(bPlayer.name)}`];
      sCard.how = modes[Math.floor(Math.random() * modes.length)];
      inn.recentBalls.push("W");
      events.push(`💥 OUT! ${shortName(sPlayer.name)} ${sCard.r}(${sCard.b}) ${sCard.how}`);
      if (bCard.w === 5) events.push(`🔥 5-WICKET HAUL! ${bPlayer.name} (${fmtOvers(bCard.b)}-${bCard.m}-${bCard.r}-${bCard.w})`);

      inn.pRuns = 0;
      inn.pBalls = 0;
      if (inn.wkts >= 10) { inn.allOut = true; stopEarly = "ALL OUT!"; break; }
      inn.striker = inn.nextBat;
      inn.nextBat += 1;
      stopEarly = `Wicket fell (${shortName(sPlayer.name)})`;
    } else {
      const scoreDrive = fmtBaseRun * AGG_CFG[0] * FLD_CFG[0] * planRunMod * (1 + delta * 0.45);
      const pSix = clamp((m.fmt === "test" ? 0.012 : m.fmt === "odi" ? 0.032 : 0.072) * AGG_CFG[3] * (1 + delta * 0.45) * (field === 2 ? 0.72 : 1), 0.002, 0.24);
      const pFour = clamp((m.fmt === "test" ? 0.075 : m.fmt === "odi" ? 0.098 : 0.135) * AGG_CFG[2] * (1 + delta * 0.35) * (field === 2 ? 0.80 : field === 0 ? 1.18 : 1), 0.02, 0.32);
      const pTwo = clamp(0.08 * scoreDrive, 0.03, 0.16);
      const pOne = clamp((m.fmt === "test" ? 0.24 : 0.34) * scoreDrive, 0.12, 0.46);

      const r2 = Math.random();
      let runs = 0;
      if (r2 < pSix) runs = 6;
      else if (r2 < pSix + pFour) runs = 4;
      else if (r2 < pSix + pFour + pTwo) runs = 2;
      else if (r2 < pSix + pFour + pTwo + pOne) runs = 1;

      const prevR = sCard.r;
      inn.runs += runs;
      sCard.r += runs;
      bCard.r += runs;
      inn.pRuns += runs;
      inn.overRunsThis += runs;
      if (runs === 4) sCard.f4 += 1;
      if (runs === 6) sCard.f6 += 1;
      inn.recentBalls.push(String(runs));

      if (runs === 6 && events.length < 3) events.push(`🚀 SIX! ${shortName(sPlayer.name)} launches ${shortName(bPlayer.name)}!`);
      if (prevR < 50 && sCard.r >= 50) { events.push(`🏏 FIFTY! ${sPlayer.name} reaches ${sCard.r}*(${sCard.b})`); stopEarly = `${shortName(sPlayer.name)} hits 50!`; }
      else if (prevR < 100 && sCard.r >= 100) { events.push(`💯 CENTURY! ${sPlayer.name} brings up ${sCard.r}*(${sCard.b})!`); stopEarly = `${shortName(sPlayer.name)} hits 100!`; }

      if (runs % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
      if (checkTestTargetHit(m, inn)) { stopEarly = "TARGET CHASED!"; break; }
    }
  }

  if (inn.balls % 6 === 0 && inn.recentBalls.length === 6) {
    if (inn.overRunsThis === 0) bCard.m += 1;
    inn.ballAge += 1;
    inn.lastBowler = bowlerIdx;
    [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
    const drain = m.fmt === "test" ? (bPlayer.style === "pace" ? 13 : 8) : (bPlayer.style === "pace" ? 11 : 7);
    bCard.stamina = Math.max(15, bCard.stamina - drain);
    for (let i = 0; i < inn.bowlCard.length; i++) {
      if (i !== bowlerIdx) inn.bowlCard[i].stamina = Math.min(100, inn.bowlCard[i].stamina + (m.fmt === "test" ? 6 : 5));
    }
  }

  if (m.fmt === "test" && m.dayBalls >= 90 * 6 && m.totalTestBalls < 450 * 6) {
    events.push(`🌇 STUMPS DAY ${m.day}! Bowlers recover stamina overnight.`);
    m.day += 1;
    m.dayBalls = 0;
    for (const bc of inn.bowlCard) bc.stamina = Math.min(100, bc.stamina + 38);
    stopEarly = `Stumps Day ${m.day - 1}`;
  }

  if (!inn.allOut && !checkTestTargetHit(m, inn)) {
    const rainMsg = triggerRainIfDue(m, inn);
    if (rainMsg) { events.unshift(rainMsg); stopEarly = "Rain / DLS update!"; }
  }

  m.log = events.length
    ? [...events.slice(0, 3), ...m.log].slice(0, 8)
    : [`${fmtOvers(inn.balls)} ov: ${inn.overRunsThis} runs (${inn.recentBalls.join(" ")}) · ${shortName(bPlayer.name)}`, ...m.log].slice(0, 8);

  return { stopEarly, events };
}

// =========================================================================
// 5. INNINGS TRANSITIONS, AI DECLARATIONS, FOLLOW-ON & MATCH FINALIZER
// =========================================================================
function shouldAiDeclare(m, inn) {
  if (m.fmt !== "test" || inn.batSide !== "ai" || inn.declared || inn.allOut) return false;
  if (m.innIdx === 0) return (inn.runs >= 460 && inn.wkts >= 6) || inn.runs >= 530 || (m.day >= 3 && inn.runs >= 380);
  if (m.innIdx === 1) return getTestLead(m, "ai") >= 240 && m.day >= 3;
  if (m.innIdx === 2) {
    const lead = getTestLead(m, "ai");
    const remOv = Math.floor((450 * 6 - m.totalTestBalls) / 6);
    return (lead >= 340 && remOv >= 55) || (lead >= 260 && m.day === 5 && remOv <= 75 && remOv >= 38);
  }
  return false;
}

function advanceInningsOrFinish(m) {
  const inn = m.innings[m.innIdx];
  const isInnOver = inn.allOut || inn.declared || checkTestTargetHit(m, inn) || (m.fmt !== "test" && inn.balls >= inn.maxOvers * 6);

  if (m.fmt === "test" && m.totalTestBalls >= 450 * 6 && !checkTestTargetHit(m, inn) && !(m.innIdx === 3 && inn.allOut)) {
    finalizeMatch(m, "draw", "Match Drawn after 5 gripping days of Test cricket");
    return true;
  }
  if (!isInnOver) return false;

  if (m.fmt !== "test") {
    if (m.innIdx === 0) {
      const nextBat = inn.bowlSide, nextBowl = inn.batSide, fmtCfg = TOUR_FORMATS[m.fmt];
      m.innings.push(createInningsState(
        nextBat, nextBowl, nextBat === "user" ? m.userXi : m.aiXi, nextBowl === "user" ? m.userXi : m.aiXi, fmtCfg.overs, inn.runs + 1
      ));
      m.innIdx = 1;
      m.selBowler = -1;
      m.log.unshift(`🔄 INNINGS BREAK! Target: ${inn.runs + 1} runs in ${fmtCfg.overs} overs.`);
      return true;
    }
    const target = inn.target, dlsTxt = m.dlsApplied ? " (DLS)" : "";
    if (inn.runs >= target) {
      const wLeft = 10 - inn.wkts;
      finalizeMatch(m, inn.batSide, `Won by ${wLeft} wicket${wLeft === 1 ? "" : "s"}${dlsTxt}`);
    } else if (inn.runs === target - 1) {
      const uClt = m.userXi.reduce((s, p) => s + p.clt, 0) / 11;
      const aClt = m.aiXi.reduce((s, p) => s + p.clt, 0) / 11;
      const uWin = Math.random() < clamp(0.5 + (uClt - aClt) * 0.015, 0.25, 0.75);
      finalizeMatch(m, uWin ? "user" : "ai", m.fmt === "t20" ? "Won via Super Over Thriller!" : "Won via Tiebreaker Thriller!");
    } else {
      const margin = (target - 1) - inn.runs;
      finalizeMatch(m, inn.bowlSide, `Won by ${margin} run${margin === 1 ? "" : "s"}${dlsTxt}`);
    }
    return true;
  }

  const { userRuns, aiRuns } = getTestTotals(m);
  if (m.innIdx === 0) {
    const nextBat = inn.bowlSide, nextBowl = inn.batSide;
    m.innings.push(createInningsState(
      nextBat, nextBowl, nextBat === "user" ? m.userXi : m.aiXi, nextBowl === "user" ? m.userXi : m.aiXi, 450, null
    ));
    m.innIdx = 1;
    m.selBowler = -1;
    m.log.unshift(`🔄 INNINGS 2 BEGINS! ${nextBat === "user" ? m.userClub : m.aiName} trail by ${inn.runs}.`);
    return true;
  }
  if (m.innIdx === 1) {
    const firstBat = m.innings[0].batSide;
    const lead = firstBat === "user" ? (userRuns - aiRuns) : (aiRuns - userRuns);
    if (lead >= 200) {
      if (firstBat === "user") { m.phase = "follow_on"; m.pauseReason = `You lead by ${lead} runs! Enforce Follow-On?`; return true; }
      startTestInnings3(m, lead >= 230);
      return true;
    }
    startTestInnings3(m, false);
    return true;
  }
  if (m.innIdx === 2) {
    const bat3 = inn.batSide, bowl3 = inn.bowlSide;
    const bat3Total = bat3 === "user" ? userRuns : aiRuns;
    const bowl3Total = bowl3 === "user" ? userRuns : aiRuns;
    if (bat3Total < bowl3Total) {
      finalizeMatch(m, bowl3, `Won by an Innings & ${bowl3Total - bat3Total} runs`, true);
      return true;
    }
    const target = (bat3Total - bowl3Total) + 1;
    m.innings.push(createInningsState(
      bowl3, bat3, bowl3 === "user" ? m.userXi : m.aiXi, bat3 === "user" ? m.userXi : m.aiXi, 450, target
    ));
    m.innIdx = 3;
    m.selBowler = -1;
    m.log.unshift(`🔥 4TH INNINGS CHASE! Target: ${target} runs (Day ${m.day}).`);
    return true;
  }
  if (inn.runs >= inn.target) {
    const wLeft = 10 - inn.wkts;
    finalizeMatch(m, inn.batSide, `Won by ${wLeft} wicket${wLeft === 1 ? "" : "s"}`);
  } else if (inn.runs === inn.target - 1) {
    finalizeMatch(m, "draw", "Historic Tied Test Match!");
  } else {
    finalizeMatch(m, inn.bowlSide, `Won by ${(inn.target - 1) - inn.runs} runs`);
  }
  return true;
}

function startTestInnings3(m, followOn) {
  const firstBat = m.innings[0].batSide, secondBat = m.innings[1].batSide;
  const nextBat = followOn ? secondBat : firstBat;
  const nextBowl = followOn ? firstBat : secondBat;
  m.innings.push(createInningsState(
    nextBat, nextBowl, nextBat === "user" ? m.userXi : m.aiXi, nextBowl === "user" ? m.userXi : m.aiXi, 450, null
  ));
  m.innIdx = 2;
  m.phase = "live";
  m.selBowler = -1;
  m.log.unshift(followOn
    ? `🔥 FOLLOW-ON ENFORCED! ${nextBat === "user" ? m.userClub : m.aiName} must bat again!`
    : `🔄 3RD INNINGS BEGINS! ${nextBat === "user" ? m.userClub : m.aiName} take guard.`);
}

function computeMvp(m) {
  const scores = new Map();
  const add = (name, side, pts, stat) => {
    const k = `${side}:${name}`;
    const prev = scores.get(k) || { name, side, pts: 0, runs: 0, wkts: 0 };
    prev.pts += pts;
    if (stat.runs) prev.runs += stat.runs;
    if (stat.wkts) prev.wkts += stat.wkts;
    scores.set(k, prev);
  };
  for (const inn of m.innings) {
    for (const b of inn.batCard) if (b.r > 0) add(b.name, inn.batSide, b.r * 1.15 + b.f6 * 3, { runs: b.r });
    for (const bw of inn.bowlCard) if (bw.w > 0) add(bw.name, inn.bowlSide, bw.w * 26 + bw.m * 4, { wkts: bw.w });
  }
  const all = [...scores.values()].sort((a, b) => b.pts - a.pts);
  const top = all.find((x) => x.side === m.result?.winner) || all[0] || { name: m.userXi[0]?.name || "Captain", side: "user", runs: 0, wkts: 0 };
  const parts = [];
  if (top.runs > 0) parts.push(`${top.runs} runs`);
  if (top.wkts > 0) parts.push(`${top.wkts} wkts`);
  return { name: top.name, side: top.side, summary: parts.join(" & ") || "Match Winner" };
}

function finalizeMatch(m, winner, margin, inningsWin = false) {
  m.phase = "finished";
  m.result = { winner, margin, inningsWin, mvp: null, coins: 0, bonuses: [], vaults: [] };
  m.result.mvp = computeMvp(m);
}
// =========================================================================
// 6. REWARDS, TROPHIES & TRADEABLE 1-OF-3 VAULT PICK SYSTEM
// =========================================================================
function rollVaultCards(minOvr, maxOvr, countNeeded, ownedMaxed) {
  const all = CLUB_POOL.map((r) => unpackCard(r, 0)).filter(Boolean);
  const picks = [];
  const used = new Set();
  for (let i = 0; i < countNeeded; i++) {
    let pool = all.filter((c) => c.ovr >= minOvr && c.ovr <= maxOvr && !used.has(normName(c.name)) && !ownedMaxed.has(normName(c.name)));
    if (!pool.length) pool = all.filter((c) => c.ovr >= minOvr && c.ovr <= maxOvr && !used.has(normName(c.name)));
    if (!pool.length) pool = all.filter((c) => c.ovr >= Math.max(80, minOvr - 2) && c.ovr <= maxOvr && !used.has(normName(c.name)));
    if (!pool.length) pool = all.filter((c) => c.ovr <= maxOvr);
    const chosen = pool[Math.floor(Math.random() * pool.length)] || all[0];
    picks.push({ id: chosen.id, ovr: chosen.ovr });
    used.add(normName(chosen.name));
  }
  return picks;
}

async function grantTradeableCard(env, userId, cardId) {
  const uid = String(userId);
  const incoming = getCardById(cardId, 0);
  const res = await env.DB.prepare("SELECT uid, card_id, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0").bind(uid).all();
  let dup = null;
  for (const r of res.results || []) {
    const c = getCardById(r.card_id, r.upgrade || 0);
    if (c && normName(c.name) === normName(incoming.name)) {
      if (!dup || c.ovr > dup.card.ovr) dup = { uid: Number(r.uid), upgrade: Number(r.upgrade || 0), card: c };
    }
  }
  if (dup) {
    if (incoming.ovr > dup.card.ovr) {
      const nextUpg = incoming.ovr >= 99 ? 0 : Math.min(5, dup.upgrade);
      await env.DB.prepare("UPDATE club_cards SET card_id = ?, upgrade = ?, untradeable = 0 WHERE uid = ?").bind(cardId, nextUpg, dup.uid).run();
      return { status: "promoted", card: getCardById(cardId, nextUpg), upg: nextUpg };
    }
    if (dup.card.ovr < 99 && dup.upgrade < 5) {
      const nextUpg = dup.upgrade + 1;
      await env.DB.prepare("UPDATE club_cards SET upgrade = ? WHERE uid = ?").bind(nextUpg, dup.uid).run();
      return { status: "upgraded", card: getCardById(dup.card.id, nextUpg), upg: nextUpg };
    }
    const refund = RARITY_META[incoming.rarity]?.sell || 250;
    await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(refund, uid).run();
    return { status: "maxed", card: incoming, upg: 0, refund };
  }
  await env.DB.prepare("INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, 0, 0)").bind(uid, cardId).run();
  return { status: "signed", card: incoming, upg: 0 };
}

async function settleCompletedMatch(env, userId, m) {
  const uid = String(userId);
  const prog = await getTourProgress(env, uid);
  const team = getTourTeamById(m.teamId);
  const fmtCfg = TOUR_FORMATS[m.fmt];
  const winner = m.result.winner;
  const stageCol = `${m.fmt}_stage`;
  const trophyCol = `${m.fmt}_trophies`;
  const curStage = prog[stageCol];

  let coins = 0;
  const bonuses = [], vaults = [];
  let newStage = curStage, newTrophies = prog[trophyCol], newTriple = prog.triple_crown;
  const claimed = { ...(prog.claimed || {}) };
  let pendingPick = null;

  if (winner === "draw" && m.fmt === "test") {
    coins = fmtCfg.drawCoins;
    bonuses.push(`Test Draw Consolation (+${fmtCfg.drawCoins} 🪙)`);
  } else if (winner === "user") {
    const isFirstClear = team.stage > curStage;
    const baseCoins = isFirstClear ? team.coins : fmtCfg.repeatCoins;
    coins += baseCoins;
    bonuses.push(`${isFirstClear ? "First-Clear" : "Repeat Win"} (+${baseCoins} 🪙)`);

    let hasCentury = false, hasFiveWkt = false;
    for (const inn of m.innings) {
      if (inn.batSide === "user" && inn.batCard.some((b) => b.r >= 100)) hasCentury = true;
      if (inn.bowlSide === "user" && inn.bowlCard.some((b) => b.w >= 5)) hasFiveWkt = true;
    }
    if (hasCentury) { coins += fmtCfg.centuryBonus; bonuses.push(`Century (+${fmtCfg.centuryBonus} 🪙)`); }
    if (hasFiveWkt) { coins += fmtCfg.fiveWktBonus; bonuses.push(`5-Wkt Haul (+${fmtCfg.fiveWktBonus} 🪙)`); }
    if (m.dlsApplied && fmtCfg.dlsBonus) { coins += fmtCfg.dlsBonus; bonuses.push(`DLS Victory (+${fmtCfg.dlsBonus} 🪙)`); }
    if (m.result.inningsWin && fmtCfg.inningsWinBonus) { coins += fmtCfg.inningsWinBonus; bonuses.push(`Innings Win (+${fmtCfg.inningsWinBonus} 🪙)`); }

    if (isFirstClear) newStage = Math.max(curStage, team.stage);
    if (team.stage === fmtCfg.totalStages) newTrophies += 1;

    const ownRes = await env.DB.prepare("SELECT card_id, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0").bind(uid).all();
    const ownedMaxed = new Set();
    for (const r of ownRes.results || []) {
      const c = getCardById(r.card_id, r.upgrade || 0);
      if (c && (c.ovr >= 99 || Number(r.upgrade || 0) >= 5)) ownedMaxed.add(normName(c.name));
    }

    const halfKey = `${m.fmt}_half`;
    if (newStage >= fmtCfg.halfStage && !claimed[halfKey]) {
      claimed[halfKey] = true;
      const rw = fmtCfg.halfReward;
      coins += rw.coins;
      if (rw.pick3) {
        pendingPick = { title: `${fmtCfg.short} HALFWAY VAULT (${rw.minOvr}–${rw.maxOvr} OVR)`, cards: rollVaultCards(rw.minOvr, rw.maxOvr, 3, ownedMaxed) };
        vaults.push(`🎁 UNLOCKED: ${rw.label}`);
      } else {
        const hit = rollVaultCards(rw.minOvr, rw.maxOvr, 1, ownedMaxed)[0];
        const g = await grantTradeableCard(env, uid, hit.id);
        vaults.push(`🎁 HALFWAY PACK: Signed ${g.card.name} (${g.card.ovr} OVR · Tradeable) + ${rw.coins} 🪙`);
      }
    }

    const finalKey = `${m.fmt}_final`;
    if (newStage >= fmtCfg.totalStages && !claimed[finalKey]) {
      claimed[finalKey] = true;
      const rw = fmtCfg.finalReward;
      coins += rw.coins;
      pendingPick = { title: `${fmtCfg.trophyName.toUpperCase()} CHAMPION PICK (${rw.minOvr}–${rw.maxOvr} OVR)`, cards: rollVaultCards(rw.minOvr, rw.maxOvr, 3, ownedMaxed) };
      vaults.push(`🏆 TROPHY UNLOCKED: ${fmtCfg.trophyName}! (${rw.label})`);
    }

    const nextT20 = m.fmt === "t20" ? newStage : prog.t20_stage;
    const nextOdi = m.fmt === "odi" ? newStage : prog.odi_stage;
    const nextTest = m.fmt === "test" ? newStage : prog.test_stage;
    if (nextT20 >= 10 && nextOdi >= 8 && nextTest >= 5 && !claimed.triple_crown) {
      claimed.triple_crown = true;
      newTriple = 1;
      coins += TRIPLE_CROWN_REWARD.coins;
      pendingPick = { title: "👑 TRIPLE CROWN · 99 OVR GOAT PICK", cards: rollVaultCards(99, 99, 3, ownedMaxed) };
      vaults.push(`👑 TRIPLE CROWN IMMORTAL! Guaranteed Tradeable 99 OVR GOAT Pick + 5,000 🪙!`);
    }

    try { await env.DB.prepare("UPDATE club_evo_lab SET wins = wins + 1 WHERE user_id = ? AND stage IN (1, 2)").bind(uid).run(); } catch {}
  }

  if (coins > 0) await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(coins, uid).run();

  const nextT20 = m.fmt === "t20" ? newStage : prog.t20_stage;
  const nextOdi = m.fmt === "odi" ? newStage : prog.odi_stage;
  const nextTest = m.fmt === "test" ? newStage : prog.test_stage;
  const nextT20T = m.fmt === "t20" ? newTrophies : prog.t20_trophies;
  const nextOdiT = m.fmt === "odi" ? newTrophies : prog.odi_trophies;
  const nextTestT = m.fmt === "test" ? newTrophies : prog.test_trophies;

  await env.DB.prepare(
    `INSERT INTO club_tour_progress (
      user_id, t20_stage, odi_stage, test_stage, t20_trophies, odi_trophies, test_trophies,
      triple_crown, total_wins, total_matches, claimed_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      t20_stage = excluded.t20_stage, odi_stage = excluded.odi_stage, test_stage = excluded.test_stage,
      t20_trophies = excluded.t20_trophies, odi_trophies = excluded.odi_trophies, test_trophies = excluded.test_trophies,
      triple_crown = excluded.triple_crown, total_wins = excluded.total_wins, total_matches = excluded.total_matches,
      claimed_json = excluded.claimed_json, updated_at = excluded.updated_at`
  ).bind(
    uid, nextT20, nextOdi, nextTest, nextT20T, nextOdiT, nextTestT,
    newTriple, prog.total_wins + (winner === "user" ? 1 : 0), prog.total_matches + 1,
    JSON.stringify(claimed), Date.now()
  ).run();

  m.result.coins = coins;
  m.result.bonuses = bonuses;
  m.result.vaults = vaults;

  if (pendingPick) await savePendingPick(env, uid, pendingPick);
  await saveMatchState(env, uid, m);
  return { pendingPick };
}

// =========================================================================
// 7. VIEW BUILDERS (HUB · FORMAT LADDER · PRE-MATCH · TOSS · LIVE · END)
// =========================================================================
function buildHubView(user, prog, activeMatch, pendingPick) {
  const uid = user.user_id;
  const totalBosses = Math.min(23, prog.t20_stage + prog.odi_stage + prog.test_stage);
  const rows = [];
  if (pendingPick?.cards?.length) rows.push([{ text: `🎁 CLAIM PENDING 1-OF-3 VAULT PICK!`, callback_data: `tr:claim:${uid}` }]);
  if (activeMatch && activeMatch.phase !== "finished") {
    const inn = activeMatch.innings[activeMatch.innIdx];
    const scoreTxt = inn ? `${inn.runs}/${inn.wkts} (${fmtOvers(inn.balls)})` : "Coin Toss";
    rows.push([{ text: `▶️ Resume ${activeMatch.fmt.toUpperCase()} vs ${activeMatch.aiShort} (${scoreTxt})`, callback_data: `tr:res:${uid}` }]);
    rows.push([{ text: "🏳️ Abandon Saved Match", callback_data: `tr:forf:${uid}` }]);
  }
  rows.push([
    { text: `⚡ T20 Tour (${prog.t20_stage}/10)`, callback_data: `tr:fmt:${uid}:t20` },
    { text: `🌅 ODI Tour (${prog.odi_stage}/8)`, callback_data: `tr:fmt:${uid}:odi` }
  ]);
  rows.push([{ text: `🏏 5-Day Test Championship (${prog.test_stage}/5)`, callback_data: `tr:fmt:${uid}:test` }]);

  const activeBanner = activeMatch && activeMatch.phase !== "finished"
    ? `⏸️ <b>SAVED MATCH PAUSED:</b> <code>${activeMatch.fmt.toUpperCase()} vs ${esc(activeMatch.aiName)}</code> — Resume anytime!\n\n` : "";

  const cap =
    `🌍 <b>PRIME PITCH · PRO MANAGER WORLD TOUR</b>\n` +
    `🏟️ <b>${esc(user.club_name)}</b>  ·  🪙 <code>${Number(user.coins || 0).toLocaleString()}</code>  ·  Bosses: <b>${totalBosses}/23</b>\n\n` +
    `${activeBanner}` +
    `⚡ <b>T20 Tour:</b> <code>${prog.t20_stage}/10</code>${prog.t20_trophies ? ` 🏆 ×${prog.t20_trophies}` : ""}\n` +
    `🌅 <b>ODI World Cup:</b> <code>${prog.odi_stage}/8</code>${prog.odi_trophies ? ` 🏆 ×${prog.odi_trophies}` : ""}\n` +
    `🏏 <b>Test Mace (5 Days):</b> <code>${prog.test_stage}/5</code>${prog.test_trophies ? ` 🏏 ×${prog.test_trophies}` : ""}\n\n` +
    `👑 <b>Triple Crown (23/23):</b> ${prog.triple_crown ? "<b>UNLOCKED!</b>" : "Guaranteed Tradeable <b>99 OVR GOAT Pick</b> + 5,000 🪙"}`;

  return { cap, kb: { inline_keyboard: rows } };
}

function buildFormatLadderView(user, prog, fmt) {
  const uid = user.user_id, cfg = TOUR_FORMATS[fmt], teams = getTeamsByFormat(fmt), cleared = prog[`${fmt}_stage`] || 0;
  const rows = [];
  for (let i = 0; i < teams.length; i += 2) {
    rows.push(teams.slice(i, i + 2).map((t) => {
      const unlocked = t.stage <= cleared + 1, done = t.stage <= cleared;
      return {
        text: `${done ? "✅" : unlocked ? "🔥" : "🔒"} #${t.stage} ${t.name} (${t.ovr})`,
        callback_data: unlocked ? `tr:pre:${uid}:${t.id}` : `tr:lock:${uid}:${t.stage}`
      };
    }));
  }
  rows.push([{ text: "⬅️ Back to World Tour Hub", callback_data: `tr:hub:${uid}` }]);
  const cap =
    `${fmt === "t20" ? "⚡" : fmt === "odi" ? "🌅" : "🏏"} <b>${cfg.name}</b>\n` +
    `🏟️ <b>${esc(user.club_name)}</b>  ·  Progress: <b>${cleared}/${cfg.totalStages}</b>  ·  Format: <b>${fmt === "test" ? "5-Day Test (90 ov/day)" : `${cfg.overs} Overs`}</b>\n\n` +
    `🎁 <b>Halfway (${cfg.halfStage}/${cfg.totalStages}):</b> ${cfg.halfReward.label}\n` +
    `🏆 <b>Champion (${cfg.totalStages}/${cfg.totalStages}):</b> ${cfg.finalReward.label}\n\n` +
    `<i>Infinite stage retries on defeat · Pause &amp; resume anytime!</i>`;
  return { cap, kb: { inline_keyboard: rows } };
}

function buildPreMatchView(user, squad, team, prog) {
  const uid = user.user_id, cfg = TOUR_FORMATS[team.fmt], isFirst = team.stage > (prog[`${team.fmt}_stage`] || 0);
  const aiScaled = scaleAiSquad(team, squad.ovr);
  const cap =
    `⚔️ <b>MATCHDAY SCOUTING · ${cfg.short} STAGE #${team.stage}</b>\n` +
    `<b>${esc(user.club_name)}</b> (${squad.ovr} OVR · ${squad.chem} Chem)  <b>VS</b>  <b>${esc(team.name)}</b> (${aiScaled.effOvr} OVR)\n\n` +
    `🏟️ <b>Venue:</b> ${esc(team.venue)}\n` +
    `🌱 <b>Pitch:</b> ${esc(team.pitch.label)}  (Pace ${team.pitch.pace} · Spin ${team.pitch.spin} · Bat ${team.pitch.bat})\n` +
    `⚡ <b>Boss Perk:</b> <i>${esc(team.perk)}</i>\n` +
    `🪙 <b>Win Payout:</b> <b>${isFirst ? team.coins : cfg.repeatCoins} Coins</b>${isFirst ? " (First-Clear Bonus)" : " (Repeat)"} + Performance Bonuses`;
  return {
    cap,
    kb: {
      inline_keyboard: [
        [{ text: "🪙 Walk Out for Coin Toss", callback_data: `tr:start:${uid}:${team.id}` }],
        [{ text: `⬅️ Back to ${cfg.short} Ladder`, callback_data: `tr:fmt:${uid}:${team.fmt}` }]
      ]
    }
  };
}

function buildTossView(uid, m) {
  if (m.phase === "toss") {
    return {
      cap:
        `🪙 <b>OFFICIAL COIN TOSS · ${m.fmt.toUpperCase()}</b>\n` +
        `🏟️ <b>${esc(m.venue)}</b>  ·  Weather: <b>${esc(m.weather)}</b>\n` +
        `🌱 <b>Pitch Report:</b> ${esc(m.pitch.label)} (Pace ${m.pitch.pace} · Spin ${m.pitch.spin} · Bat ${m.pitch.bat})\n\n` +
        `<i>The referee tosses the gold coin in the air — make your call:</i>`,
      kb: {
        inline_keyboard: [
          [{ text: "🪙 Call HEADS", callback_data: `tr:toss:${uid}:H` }, { text: "🪙 Call TAILS", callback_data: `tr:toss:${uid}:T` }],
          [{ text: "⏸️ Pause & Exit", callback_data: `tr:pau:${uid}` }]
        ]
      }
    };
  }
  return {
    cap:
      `🎉 <b>YOU WON THE TOSS!</b> (Called ${m.tossCall === "H" ? "Heads" : "Tails"})\n` +
      `🏟️ <b>${esc(m.venue)}</b> · ${esc(m.weather)} · <b>${esc(m.pitch.label)}</b>\n` +
      `📊 Pace: <code>${m.pitch.pace}</code> · Spin: <code>${m.pitch.spin}</code> · Batting: <code>${m.pitch.bat}</code>\n\n` +
      `<i>Captain's Decision — will ${esc(m.userClub)} bat first or bowl first?</i>`,
    kb: {
      inline_keyboard: [[
        { text: "🏏 Elect to BAT First", callback_data: `tr:elec:${uid}:bat` },
        { text: "⚾ Elect to BOWL First", callback_data: `tr:elec:${uid}:bowl` }
      ]]
    }
  };
}

function buildLiveView(uid, m) {
  if (m.phase === "follow_on") {
    const lead = getTestLead(m, "user");
    return {
      cap: `🔥 <b>FOLLOW-ON AVAILABLE!</b>\n<b>${esc(m.userClub)}</b> hold a commanding <b>${lead}-run lead</b> on Day ${m.day}!\n\n<i>Force ${esc(m.aiName)} to bat again, or bat 3rd to rest your bowlers?</i>`,
      kb: {
        inline_keyboard: [
          [{ text: "🔥 Enforce Follow-On (Bowl Again)", callback_data: `tr:foll:${uid}:1` }],
          [{ text: "🏏 Bat 3rd Innings (Rest Bowlers)", callback_data: `tr:foll:${uid}:0` }]
        ]
      }
    };
  }
  const inn = m.innings[m.innIdx], userBatting = inn.batSide === "user";
  const bowlSquad = userBatting ? m.aiXi : m.userXi;
  const striker = inn.batCard[inn.striker], nonStriker = inn.batCard[inn.nonStriker];
  const conf = getBatterConfidence(striker.b);
  const curBIdx = inn.curBowler >= 0 ? inn.curBowler : chooseAiBowler(m, inn, inn.bowlSide);
  const curBowler = inn.bowlCard[curBIdx];
  const crr = inn.balls > 0 ? ((inn.runs / inn.balls) * 6).toFixed(2) : "0.00";

  let statusStr = `📊 CRR <code>${crr}</code> · Ball Age: ${inn.ballAge} ov${m.dlsApplied ? " · DLS" : ""}`;
  if (m.fmt === "test") {
    const sess = m.dayBalls < 180 ? "Morning" : (m.dayBalls < 360 ? "Afternoon" : "Evening");
    const lead = getTestLead(m, inn.batSide);
    const leadTxt = inn.target ? `Need <b>${Math.max(0, inn.target - inn.runs)}</b> to win` : (m.innIdx === 0 ? "1st Innings" : (lead >= 0 ? `Lead by <b>${lead}</b>` : `Trail by <b>${-lead}</b>`));
    statusStr = `📅 <b>Day ${m.day} · ${sess}</b> (${fmtOvers(m.dayBalls)}/90 ov) · ${leadTxt}`;
  } else if (inn.target !== null) {
    const need = Math.max(0, inn.target - inn.runs), remB = Math.max(1, inn.maxOvers * 6 - inn.balls);
    statusStr = `🎯 Need <b>${need}</b> off <b>${remB}</b> balls (RRR <code>${((need / remB) * 6).toFixed(2)}</code>${m.dlsApplied ? " · DLS" : ""})`;
  }

  const rows = [];
  if (userBatting) {
    const AGG_NAMES = ["🧱 Survive", "🛡️ Solid", "⚖️ Bal", "⚡ Attack", "🔥 Launch"];
    rows.push([0, 1, 2].map((i) => ({ text: `${m.batAgg === i ? "✅ " : ""}${AGG_NAMES[i]}`, callback_data: `tr:agg:${uid}:${i}` })));
    rows.push([3, 4].map((i) => ({ text: `${m.batAgg === i ? "✅ " : ""}${AGG_NAMES[i]}`, callback_data: `tr:agg:${uid}:${i}` })));
    rows.push([
      { text: "▶️ Play 1 Ov", callback_data: `tr:play:${uid}:1` },
      { text: "⏩ Play 5 Ov", callback_data: `tr:play:${uid}:5` },
      { text: m.fmt === "test" ? "⏭️ Full Session" : "⏭️ Next Phase", callback_data: `tr:play:${uid}:99` }
    ]);
    if (m.fmt === "test" && m.innIdx < 3 && (inn.balls >= 60 || inn.runs >= 100)) {
      rows.push([{ text: "📣 Declare Innings", callback_data: `tr:decl:${uid}` }]);
    }
  } else {
    const elig = getEligibleBowlers(m, inn, "user");
    if (m.selBowler < 0 || !elig.includes(m.selBowler)) m.selBowler = elig[0] ?? 0;
    const top = elig.slice(0, 4);
    if (top.length) rows.push(top.slice(0, 2).map((bi) => ({ text: `${m.selBowler === bi ? "🔥 " : ""}${shortName(bowlSquad[bi].name)} (${inn.bowlCard[bi].stamina}%)`, callback_data: `tr:bwl:${uid}:${bi}` })));
    if (top.length > 2) rows.push(top.slice(2, 4).map((bi) => ({ text: `${m.selBowler === bi ? "🔥 " : ""}${shortName(bowlSquad[bi].name)} (${inn.bowlCard[bi].stamina}%)`, callback_data: `tr:bwl:${uid}:${bi}` })));
    const FLD = ["🦅 Attack", "⚖️ Ring", "🛡️ Spread"], PLN = ["🎯 Channel", "⚡ Yorker", "🔥 Short", "🌪️ Spin/Slow"];
    rows.push([
      { text: `Field: ${FLD[m.bowlField]}`, callback_data: `tr:fld:${uid}:${(m.bowlField + 1) % 3}` },
      { text: `Plan: ${PLN[m.bowlPlan]}`, callback_data: `tr:pln:${uid}:${(m.bowlPlan + 1) % 4}` }
    ]);
    rows.push([
      { text: "▶️ Bowl 1 Ov", callback_data: `tr:play:${uid}:1` },
      { text: "⏩ Bowl 5 Ov", callback_data: `tr:play:${uid}:5` },
      { text: m.fmt === "test" ? "⏭️ Full Session" : "⏭️ Next Phase", callback_data: `tr:play:${uid}:99` }
    ]);
    if (m.fmt === "test" && inn.ballAge >= 80) rows.push([{ text: "🔴 Take 2nd New Ball (Fresh Swing!)", callback_data: `tr:nb:${uid}` }]);
  }
  rows.push([{ text: "📊 Scorecard", callback_data: `tr:sc:${uid}:${m.innIdx}` }, { text: "⏸️ Pause & Save", callback_data: `tr:pau:${uid}` }]);

  const lastLog = m.log.slice(0, 2).map((l) => `• ${esc(l)}`).join("\n");
  const cap =
    `${m.fmt === "t20" ? "⚡" : m.fmt === "odi" ? "🌅" : "🏏"} <b>${esc(userBatting ? m.userClub : m.aiName)}: ${inn.runs}/${inn.wkts}</b> (${fmtOvers(inn.balls)}${m.fmt !== "test" ? `/${inn.maxOvers}` : ""} ov) vs <b>${esc(userBatting ? m.aiName : m.userClub)}</b>\n` +
    `${statusStr}\n` +
    `🏏 <b>${esc(striker.name)}</b> ${striker.r}*(${striker.b}) [${conf.label}]  ·  ${esc(shortName(nonStriker.name))} ${nonStriker.r}*(${nonStriker.b})\n` +
    `⚾ <b>${esc(curBowler.name)}</b> ${fmtOvers(curBowler.b)}-${curBowler.m}-${curBowler.r}-${curBowler.w} (${curBowler.stamina}% Stam)\n` +
    `${m.pauseReason ? `⚡ <b>${esc(m.pauseReason)}</b>\n` : ""}${lastLog ? `<blockquote>${lastLog}</blockquote>` : ""}`;
  return { cap, kb: { inline_keyboard: rows } };
}

 function buildScorecardView(uid, m, innIdx) {
  const idx = clamp(innIdx, 0, m.innings.length - 1), inn = m.innings[idx];
  const batLines = inn.batCard.filter((b, i) => b.b > 0 || b.out || i === inn.striker || i === inn.nonStriker).map((b, i) => {
    const star = !b.out && (i === inn.striker || i === inn.nonStriker) ? "*" : "";
    return `${esc(shortName(b.name))}: <b>${b.r}${star}</b>(${b.b}) · ${b.f4}×4 ${b.f6}×6 · SR ${b.b > 0 ? Math.round((b.r / b.b) * 100) : 0} <i>(${esc(b.out ? b.how : "not out")})</i>`;
  }).join("\n");
  const bwlLines = inn.bowlCard.filter((b) => b.b > 0).map((b) =>
    `${esc(shortName(b.name))}: <b>${fmtOvers(b.b)}-${b.m}-${b.r}-${b.w}</b> (Econ ${((b.r / b.b) * 6).toFixed(1)} · ${b.stamina}%)`
  ).join("\n") || "<i>No overs bowled yet</i>";

  const tabs = m.innings.map((x, i) => ({ text: `${i === idx ? "• " : ""}Inn ${i + 1} (${x.runs}/${x.wkts})`, callback_data: `tr:sc:${uid}:${i}` }));
  const rows = [];
  if (tabs.length > 1) rows.push(tabs.slice(0, 2));
  if (tabs.length > 2) rows.push(tabs.slice(2, 4));
  rows.push([{ text: "⬅️ Back to Live Pitch", callback_data: `tr:back:${uid}` }]);
  return {
    cap: `📊 <b>FULL SCORECARD · INNINGS ${idx + 1}</b>\n<b>${esc(inn.batSide === "user" ? m.userClub : m.aiName)} ${inn.runs}/${inn.wkts}</b> (${fmtOvers(inn.balls)} ov${inn.declared ? " dec" : ""})\n\n<b>🏏 Batting</b>\n<blockquote>${batLines || "Yet to bat"}</blockquote>\n<b>⚾ ${esc(inn.bowlSide === "user" ? m.userClub : m.aiName)} Bowling</b>\n<blockquote>${bwlLines}</blockquote>`,
    kb: { inline_keyboard: rows }
  };
}

function buildEndView(uid, m, hasPendingPick) {
  const res = m.result;
  const winTxt = res.winner === "user" ? `🏆 <b>VICTORY! ${esc(m.userClub)} BEAT ${esc(m.aiName.toUpperCase())}!</b>` : res.winner === "draw" ? `🤝 <b>TEST MATCH DRAWN!</b>` : `💔 <b>DEFEAT · ${esc(m.aiName.toUpperCase())} WIN</b>`;
  const innSummary = m.innings.map((inn, i) => `Inn ${i + 1}: <b>${esc(inn.batSide === "user" ? m.userClub : m.aiShort)}</b> ${inn.runs}/${inn.wkts} (${fmtOvers(inn.balls)}${inn.declared ? "d" : ""})`).join("\n");
  const rows = [];
  if (hasPendingPick) rows.push([{ text: "🎁 OPEN 1-OF-3 TRADEABLE VAULT PICK!", callback_data: `tr:claim:${uid}` }]);
  if (res.winner !== "user") rows.push([{ text: `🔁 Retry ${m.aiName} (Free)`, callback_data: `tr:pre:${uid}:${m.teamId}` }]);
  rows.push([{ text: `📋 ${m.fmt.toUpperCase()} Ladder`, callback_data: `tr:fmt:${uid}:${m.fmt}` }, { text: "🌍 World Tour Hub", callback_data: `tr:hub:${uid}` }]);
  return {
    cap: `${winTxt}\n📣 <b>Result:</b> ${esc(res.margin)}\n⭐ <b>Player of the Match:</b> <b>${esc(res.mvp?.name || "Captain")}</b> (${esc(res.mvp?.summary || "")})\n\n<blockquote>${innSummary}</blockquote>${res.bonuses?.length ? `\n🪙 <b>Earnings (${res.coins.toLocaleString()} 🪙):</b> ${res.bonuses.join(" · ")}` : ""}${res.vaults?.length ? `\n\n${res.vaults.join("\n")}` : ""}`,
    kb: { inline_keyboard: rows }
  };
}

function buildPick3View(uid, clubName, pickObj) {
  const cards = (pickObj.cards || []).map((p) => ({ ...p, card: getCardById(p.id, 0) })).filter((x) => x.card);
  const lines = cards.map((x, i) => {
    const ps = getCardPlayStyles(x.card);
    return `<b>${i + 1}. ${esc(x.card.name)}</b> — <b>${x.card.ovr} OVR</b> (${x.card.role} · ${x.card.nat})${ps.length ? ` · ${ps[0].emoji} ${ps[0].short}${ps[0].suffix}` : ""}`;
  }).join("\n");
  return {
    cap: `🏆 <b>${esc(pickObj.title || "WORLD TOUR VAULT PICK")}</b>\n🏟️ <b>${esc(clubName)}</b> — Choose <b>1 Tradeable Star</b> to sign:\n\n${lines}\n\n<i>Tap your choice below to reveal their Card 2.0 Shield!</i>`,
    kb: { inline_keyboard: cards.map((x, i) => [{ text: `✅ Claim #${i + 1}: ${x.card.name} (${x.card.ovr} ${x.card.role})`, callback_data: `tr:pick:${uid}:${i}` }]) }
  };
}
// =========================================================================
// 8. PUBLIC COMMAND & CALLBACK HANDLERS
// =========================================================================
export async function showClubTour(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureTourSchema(env);
  const { user } = await ensureClubUser(env, userId, firstName);
  const [prog, row] = await Promise.all([
    getTourProgress(env, userId),
    getMatchRow(env, userId)
  ]);

  if (row.pendingPick?.cards?.length) {
    const v = buildPick3View(userId, user.club_name, row.pendingPick);
    const png = cardPngUrl(origin, `/img/clubtour?v=pick&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
    return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
  }

  const v = buildHubView(user, prog, row.match, row.pendingPick);
  const png = cardPngUrl(origin, `/img/clubtour?v=hub&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function handleClubTourCallback(env, origin, cb) {
  await ensureTourSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const ownerId = parts[2];
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;

  const toast = (text, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (uid !== ownerId) return toast("Type /clubtour to start your own World Tour!", true);

  const swapMedia = (path, caption, reply_markup) =>
    tg(env, "editMessageMedia", {
      chat_id: chatId,
      message_id: msgId,
      media: { type: "photo", media: cardPngUrl(origin, path), caption, parse_mode: "HTML" },
      reply_markup
    });

  const editCap = (caption, reply_markup) =>
    tg(env, "editMessageCaption", {
      chat_id: chatId, message_id: msgId, caption, parse_mode: "HTML", reply_markup
    });

  const { user } = await ensureClubUser(env, uid, name);

  if (act === "claim") {
    const { pendingPick } = await getMatchRow(env, uid);
    if (!pendingPick?.cards?.length) return toast("No pending vault pick!", true);
    await toast("Opening Vault Pick!");
    const v = buildPick3View(uid, user.club_name, pendingPick);
    return swapMedia(`/img/clubtour?v=pick&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "pick") {
    const idx = parseInt(parts[3] || "0", 10);
    const { pendingPick } = await getMatchRow(env, uid);
    if (!pendingPick?.cards?.[idx]) return toast("Pick already claimed!", true);
    const chosen = pendingPick.cards[idx];
    const lock = await env.DB.prepare(
      "UPDATE club_tour_matches SET pending_pick_json = '', updated_at = ? WHERE user_id = ? AND pending_pick_json != ''"
    ).bind(Date.now(), uid).run();
    if (!lock.meta?.changes) return toast("Already claimed!", true);

    const g = await grantTradeableCard(env, uid, chosen.id);
    const c = g.card;
    const psHtml = formatPlayStylesHtml(c);
    const stLine = g.status === "promoted"
      ? `⬆️ <b>PROMOTED</b> your existing copy to <b>${c.ovr} OVR</b> (Tradeable)!`
      : g.status === "upgraded"
        ? `⚡ <b>UPGRADED</b> to <b>+${g.upg} (${c.ovr} OVR)</b>!`
        : g.status === "maxed"
          ? `🪙 Already maxed — refunded <b>+${g.refund} Pitch Coins</b>!`
          : `✅ <b>SIGNED TO BENCH</b> (Tradeable on /clubmarket)!`;

    await toast(`🏆 Claimed ${c.name} (${c.ovr} OVR)!`);
    const cap = `🏆 <b>WORLD TOUR VAULT CLAIMED!</b>\n⭐ <b>${esc(c.name)}</b> (${c.ovr} OVR · ${c.role} · ${c.nat})\n${psHtml ? `${psHtml}\n` : ""}${stLine}`;
    const kb = { inline_keyboard: [[{ text: "🌍 World Tour Hub", callback_data: `tr:hub:${uid}` }, { text: "🏟️ Franchise HQ", callback_data: `hq:hub:${uid}` }]] };
    return swapMedia(`/img/clubtour?v=reveal&cid=${encodeURIComponent(c.id)}&upg=${g.upg || 0}&t=${Date.now()}`, cap, kb);
  }

  if (act === "hub") {
    const [prog, row] = await Promise.all([getTourProgress(env, uid), getMatchRow(env, uid)]);
    await toast("🌍 World Tour Hub");
    const v = buildHubView(user, prog, row.match, row.pendingPick);
    return swapMedia(`/img/clubtour?v=hub&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "lock") return toast(`Beat Stage #${Number(parts[3] || 2) - 1} first to unlock this team!`, true);

  if (act === "fmt") {
    const fmt = parts[3] || "t20";
    if (!TOUR_FORMATS[fmt]) return toast("Unknown format", true);
    const prog = await getTourProgress(env, uid);
    await toast(`${TOUR_FORMATS[fmt].short} World Tour`);
    const v = buildFormatLadderView(user, prog, fmt);
    return swapMedia(`/img/clubtour?v=fmt&fmt=${fmt}&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "pre") {
    const tid = parts[3] || "", team = getTourTeamById(tid);
    if (!team) return toast("Team not found!", true);
    const [prog, row, squad] = await Promise.all([getTourProgress(env, uid), getMatchRow(env, uid), getUserXiSquad(env, uid)]);
    if (row.match && row.match.phase !== "finished") {
      return toast(`You have a paused ${row.match.fmt.toUpperCase()} match vs ${row.match.aiShort}! Resume or abandon it first.`, true);
    }
    if (!squad.ok) return toast(`Your Playing XI has only ${squad.count}/11 players! Use /club → Auto-Best XI first.`, true);
    if (team.stage > (prog[`${team.fmt}_stage`] || 0) + 1) return toast("Unlock previous stage first!", true);
    await toast(`Scouting ${team.name}...`);
    const v = buildPreMatchView(user, squad, team, prog);
    return swapMedia(`/img/clubtour?v=pre&tid=${encodeURIComponent(tid)}&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "start") {
    const tid = parts[3] || "", team = getTourTeamById(tid);
    if (!team) return toast("Team not found!", true);
    const [row, squad] = await Promise.all([getMatchRow(env, uid), getUserXiSquad(env, uid)]);
    if (row.match && row.match.phase !== "finished") return toast("Finish or abandon your paused match first!", true);
    if (!squad.ok) return toast(`Need 11 players in Playing XI! (${squad.count}/11)`, true);
    const m = initNewMatch(user, squad, team);
    await saveMatchState(env, uid, m);
    await toast("🪙 Walking out for the Coin Toss!");
    const v = buildTossView(uid, m);
    return swapMedia(`/img/clubtour?v=toss&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "forf") {
    await toast("Confirm abandon?");
    return editCap(
      `⚠️ <b>ABANDON PAUSED MATCH?</b>\n<i>Your current live match progress will be erased (your Tour stage clears &amp; coins stay safe).</i>`,
      { inline_keyboard: [[{ text: "🏳️ Yes, Abandon Match", callback_data: `tr:forfok:${uid}` }], [{ text: "⬅️ Keep Saved Match", callback_data: `tr:hub:${uid}` }]] }
    );
  }

  if (act === "forfok") {
    await saveMatchState(env, uid, null);
    const [prog, row] = await Promise.all([getTourProgress(env, uid), getMatchRow(env, uid)]);
    await toast("Match abandoned");
    const v = buildHubView(user, prog, null, row.pendingPick);
    return swapMedia(`/img/clubtour?v=hub&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }
    const { match: m, pendingPick } = await getMatchRow(env, uid);
  if (!m) return toast("No active match found — open /clubtour!", true);

  if (act === "pau") {
    await saveMatchState(env, uid, m);
    const prog = await getTourProgress(env, uid);
    await toast("⏸️ Match saved! Resume anytime via /clubtour.");
    const v = buildHubView(user, prog, m, pendingPick);
    return swapMedia(`/img/clubtour?v=hub&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "res") {
    await toast("▶️ Resuming Match!");
    if (m.phase === "toss" || m.phase === "toss_won") {
      const v = buildTossView(uid, m);
      return swapMedia(`/img/clubtour?v=toss&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
    }
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "toss") {
    if (m.phase !== "toss") return toast("Toss already completed!", true);
    const call = parts[3] === "T" ? "T" : "H";
    const coin = Math.random() < 0.5 ? "H" : "T";
    m.tossCall = call;
    if (call === coin) {
      m.tossWinner = "user";
      m.phase = "toss_won";
      await saveMatchState(env, uid, m);
      await toast("🎉 You won the toss!");
      const v = buildTossView(uid, m);
      return swapMedia(`/img/clubtour?v=toss&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
    }

    m.tossWinner = "ai";
    let aiBatFirst = true;
    if (m.fmt === "test") aiBatFirst = !(m.pitch.pace >= 90 && m.weather === "Overcast");
    else if (m.fmt === "t20") aiBatFirst = m.pitch.spin >= 84 || Math.random() < 0.35;
    else aiBatFirst = !(m.weather === "Overcast" && m.pitch.pace >= 85) && Math.random() < 0.62;

    m.tossDecision = aiBatFirst ? "bat" : "bowl";
    const fmtCfg = TOUR_FORMATS[m.fmt];
    const batSide = aiBatFirst ? "ai" : "user", bowlSide = aiBatFirst ? "user" : "ai";
    m.innings = [createInningsState(batSide, bowlSide, batSide === "user" ? m.userXi : m.aiXi, bowlSide === "user" ? m.userXi : m.aiXi, fmtCfg.overs, null)];
    m.innIdx = 0;
    m.phase = "live";
    m.log = [`🪙 ${m.aiName} won the toss & elected to ${aiBatFirst ? "BAT" : "BOWL"} first (${m.weather}, ${m.pitch.label}).`];
    await saveMatchState(env, uid, m);
    await toast(`${m.aiShort} won toss & chose to ${aiBatFirst ? "BAT" : "BOWL"}!`);
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "elec") {
    if (m.phase !== "toss_won") return toast("Already started!", true);
    const userBat = parts[3] === "bat", fmtCfg = TOUR_FORMATS[m.fmt];
    const batSide = userBat ? "user" : "ai", bowlSide = userBat ? "ai" : "user";
    m.tossDecision = userBat ? "bat" : "bowl";
    m.innings = [createInningsState(batSide, bowlSide, batSide === "user" ? m.userXi : m.aiXi, bowlSide === "user" ? m.userXi : m.aiXi, fmtCfg.overs, null)];
    m.innIdx = 0;
    m.phase = "live";
    m.log = [`🪙 ${m.userClub} won the toss & elected to ${userBat ? "BAT" : "BOWL"} first!`];
    await saveMatchState(env, uid, m);
    await toast(`🏏 Match Live! You chose to ${userBat ? "BAT" : "BOWL"}.`);
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "agg") { m.batAgg = clamp(parseInt(parts[3] || "2", 10), 0, 4); m.pauseReason = ""; await saveMatchState(env, uid, m); await toast("Batting gear updated"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }
  if (act === "bwl") { m.selBowler = parseInt(parts[3] || "0", 10); m.pauseReason = ""; await saveMatchState(env, uid, m); await toast("Bowler selected"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }
  if (act === "fld") { m.bowlField = clamp(parseInt(parts[3] || "1", 10), 0, 2); await saveMatchState(env, uid, m); await toast("Field setting updated"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }
  if (act === "pln") { m.bowlPlan = clamp(parseInt(parts[3] || "0", 10), 0, 3); await saveMatchState(env, uid, m); await toast("Delivery plan updated"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }
  if (act === "sc") { await toast("Full Scorecard"); const v = buildScorecardView(uid, m, parseInt(parts[3] || "0", 10)); return editCap(v.cap, v.kb); }
  if (act === "back") { await toast("Back to live match"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }

  if (act === "nb") {
    const inn = m.innings[m.innIdx];
    if (m.fmt === "test" && inn && inn.ballAge >= 80) {
      inn.ballAge = 0; inn.newBallsTaken += 1;
      m.log.unshift(`🔴 NEW BALL TAKEN! Fresh lacquer & seam movement restored.`);
      await saveMatchState(env, uid, m);
      await toast("🔴 2nd New Ball taken!");
      const v = buildLiveView(uid, m);
      return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
    }
    return toast("New ball available after 80 overs!", true);
  }

  if (act === "decl") {
    const inn = m.innings[m.innIdx];
    if (m.fmt !== "test" || !inn || inn.batSide !== "user" || m.innIdx >= 3) return toast("Cannot declare right now!", true);
    inn.declared = true;
    m.log.unshift(`📣 ${m.userClub} DECLARED at ${inn.runs}/${inn.wkts} (${fmtOvers(inn.balls)} ov)!`);
    advanceInningsOrFinish(m);
    if (m.phase === "finished") {
      const { pendingPick: np } = await settleCompletedMatch(env, uid, m);
      const v = buildEndView(uid, m, Boolean(np));
      return swapMedia(`/img/clubtour?v=end&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
    }
    await saveMatchState(env, uid, m);
    await toast("📣 Innings Declared!");
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "foll") {
    if (m.phase !== "follow_on") return toast("Not at follow-on decision!", true);
    const enforce = parts[3] === "1";
    startTestInnings3(m, enforce);
    await saveMatchState(env, uid, m);
    await toast(enforce ? "🔥 Follow-on enforced!" : "🏏 Batting 3rd innings!");
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "play") {
    if (m.phase !== "live") return toast("Match is not live!", true);
    const paceReq = parseInt(parts[3] || "1", 10), inn = m.innings[m.innIdx];
    let oversToRun = paceReq;
    if (paceReq >= 99) {
      if (m.fmt === "test") oversToRun = Math.max(1, Math.ceil(((m.dayBalls < 180 ? 180 : m.dayBalls < 360 ? 360 : 540) - m.dayBalls) / 6));
      else if (m.fmt === "t20") { const ov = Math.floor(inn.balls / 6); oversToRun = Math.max(1, (ov < 6 ? 6 : ov < 15 ? 15 : inn.maxOvers) - ov); }
      else { const ov = Math.floor(inn.balls / 6); oversToRun = Math.max(1, (ov < 10 ? 10 : ov < 40 ? 40 : inn.maxOvers) - ov); }
    }

    m.pauseReason = "";
    let wktsInBurst = 0;
    for (let step = 0; step < oversToRun; step++) {
      const curInn = m.innings[m.innIdx], userBatting = curInn.batSide === "user";
      if (shouldAiDeclare(m, curInn)) {
        curInn.declared = true;
        m.log.unshift(`📣 ${m.aiName} DECLARED at ${curInn.runs}/${curInn.wkts} (${fmtOvers(curInn.balls)} ov)!`);
        advanceInningsOrFinish(m);
        m.pauseReason = `${m.aiShort} declared!`;
        break;
      }
      let agg, field, plan, bIdx;
      if (userBatting) {
        agg = m.batAgg; bIdx = chooseAiBowler(m, curInn, "ai");
        const aiTac = chooseAiBowlingTactics(m, curInn, bIdx); field = aiTac.field; plan = aiTac.plan;
      } else {
        agg = chooseAiBattingAgg(m, curInn);
        const elig = getEligibleBowlers(m, curInn, "user");
        bIdx = (step === 0 && elig.includes(m.selBowler)) ? m.selBowler : chooseAiBowler(m, curInn, "user");
        field = m.bowlField; plan = m.bowlPlan;
      }
      const wBefore = curInn.wkts;
      const { stopEarly } = simulateOver(m, agg, field, plan, bIdx);
      wktsInBurst += (curInn.wkts - wBefore);
      if (advanceInningsOrFinish(m)) { if (m.phase === "live") m.pauseReason = "Innings Break!"; break; }
      if (oversToRun > 1 && stopEarly) {
        const isClutchEnd = m.fmt !== "test" && curInn.target !== null && (curInn.maxOvers * 6 - curInn.balls) <= 12;
        if (wktsInBurst >= 2 || /Rain|50|100|Stumps|TARGET|ALL OUT/i.test(stopEarly) || isClutchEnd || (oversToRun <= 5 && curInn.wkts > wBefore)) {
          m.pauseReason = isClutchEnd ? "Final 2 Overs — Thriller!" : stopEarly;
          break;
        }
      }
    }

    if (m.phase === "live") {
      const nextInn = m.innings[m.innIdx];
      if (nextInn.bowlSide === "user") {
        const elig = getEligibleBowlers(m, nextInn, "user");
        if (!elig.includes(m.selBowler)) m.selBowler = elig[0] ?? 0;
      }
    }
    if (m.phase === "finished") {
      const { pendingPick: np } = await settleCompletedMatch(env, uid, m);
      await toast(m.result.winner === "user" ? "🏆 VICTORY!" : m.result.winner === "draw" ? "🤝 TEST DRAWN!" : "💔 FULL TIME");
      const v = buildEndView(uid, m, Boolean(np));
      return swapMedia(`/img/clubtour?v=end&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
    }
    await saveMatchState(env, uid, m);
    await toast(m.pauseReason || `Simulated ${oversToRun > 1 ? "spell" : "over"}!`);
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }
  return toast("Done");
}
// =========================================================================
// 9. AAA BROADCAST SVG RENDERER (1280 x 720 · GITHUB BACKDROPS + PORTRAITS)
// =========================================================================
function selectLiveBackdropPath(m, inn) {
  if (m.rainFlash) return "assets/tour/live_rain_storm.jpg";
  const isThriller =
    (m.fmt !== "test" && inn.target !== null && (inn.maxOvers * 6 - inn.balls) <= 18) ||
    (m.fmt === "test" && m.day === 5 && m.innIdx === 3);
  if (isThriller) return "assets/tour/live_thriller.jpg";
  if (m.pitch.type === "dust" || (m.fmt === "test" && m.day >= 4)) return "assets/tour/live_dust_bowl.jpg";
  if (m.fmt === "test") return "assets/tour/live_test_green.jpg";
  if (m.fmt === "odi") return "assets/tour/live_odi_twilight.jpg";
  return "assets/tour/live_t20_night.jpg";
}

function estimateWinProb(m, inn) {
  if (m.fmt !== "test") {
    if (inn.target === null) {
      const par = m.fmt === "t20" ? 8.4 : 5.6;
      const crr = inn.balls > 0 ? (inn.runs / inn.balls) * 6 : par;
      const batAdv = clamp(50 + (crr - par) * 4 - inn.wkts * 3.8, 15, 85);
      return Math.round(inn.batSide === "user" ? batAdv : 100 - batAdv);
    }
    const need = Math.max(0, inn.target - inn.runs);
    const remOv = Math.max(0.5, (inn.maxOvers * 6 - inn.balls) / 6);
    const par = m.fmt === "t20" ? 8.8 : 5.8;
    const batAdv = clamp(55 + (par - need / remOv) * 6.5 - inn.wkts * 4.5, 5, 95);
    return Math.round(inn.batSide === "user" ? batAdv : 100 - batAdv);
  }
  return Math.round(clamp(50 + getTestLead(m, "user") * 0.14, 12, 88));
}

export async function renderClubTourSvg(env, sp) {
  await ensureTourSchema(env);
  const v = sp.get("v") || "hub";
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  if (v === "reveal") {
    const cid = sp.get("cid") || "", upg = parseInt(sp.get("upg") || "0", 10);
    const card = getCardById(cid, upg);
    if (card) {
      const photo = await fetchPlayerPhoto(card.name).catch(() => null);
      return renderCard2Svg(card, photo, { upgrade: upg });
    }
  }

  const userId = String(sp.get("user") || "");
  const [userRow, prog, row] = await Promise.all([
    env.DB.prepare("SELECT club_name, coins FROM club_users WHERE user_id = ?").bind(userId).first(),
    getTourProgress(env, userId),
    getMatchRow(env, userId)
  ]);
  const clubName = String(userRow?.club_name || "MY CLUB").toUpperCase().slice(0, 20);

  if (v === "pick" && row.pendingPick?.cards?.length) {
    const items = row.pendingPick.cards.slice(0, 3).map((p) => getCardById(p.id, 0)).filter(Boolean);
    const photos = await Promise.all(items.map((c) => fetchPlayerPhoto(c.name).catch(() => null)));
    let defs = "", cardsSvg = "";
    const cw = 278, ch = 390;

    items.forEach((c, i) => {
      const t = getCardTheme(c.ovr, false), pss = getCardPlayStyles(c);
      const x = 36 + i * (cw + 27), y = 132;
      defs += `<clipPath id="tp${i}"><rect x="0" y="0" width="${cw}" height="${ch}" rx="18"/></clipPath>`;
      const imgEl = photos[i]
        ? `<image href="${photos[i]}" x="0" y="0" width="${cw}" height="268" preserveAspectRatio="xMidYMin slice"/>`
        : `<rect width="${cw}" height="268" fill="${t.bg2}"/><text x="${cw / 2}" y="152" text-anchor="middle" font-family="${FONT}" font-size="46" font-weight="900" fill="${t.accent}">${esc(initialsOf(c.name))}</text>`;

      cardsSvg += `<g transform="translate(${x},${y})">
        <rect width="${cw}" height="${ch}" rx="18" fill="${t.bg1}" stroke="${c.ovr >= 99 ? "#FDE047" : t.border1}" stroke-width="${c.ovr >= 99 ? 3.5 : 2.2}"/>
        <g clip-path="url(#tp${i})">${imgEl}<rect x="0" y="156" width="${cw}" height="${ch - 156}" fill="url(#tpFade)"/></g>
        <rect x="14" y="14" width="64" height="90" rx="12" fill="${t.pillBg}" fill-opacity="0.92" stroke="${t.border1}" stroke-width="1.4"/>
        <text x="46" y="52" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="${t.accent}">${c.ovr}</text>
        <text x="46" y="76" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="#FFFFFF">${esc(c.role)}</text>
        <text x="46" y="94" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">${esc(String(c.nat || "INT").toUpperCase())}</text>
        <rect x="${cw - 94}" y="14" width="80" height="26" rx="13" fill="#0B1324" stroke="#FDE047" stroke-width="1.2"/>
        <text x="${cw - 54}" y="31" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="900" fill="#FDE047">PICK #${i + 1}</text>
        <text x="${cw / 2}" y="274" text-anchor="middle" font-family="${FONT}" font-size="${c.name.length > 15 ? 18 : 21}" font-weight="900" fill="#FFFFFF">${esc(c.name.toUpperCase().slice(0, 18))}</text>
        <rect x="18" y="290" width="${cw - 36}" height="46" rx="10" fill="#070A12" fill-opacity="0.92" stroke="${t.border2}" stroke-opacity="0.5"/>
        <text x="58" y="307" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#94A3B8">BAT</text>
        <text x="58" y="327" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="#FFFFFF">${c.bat}</text>
        <text x="${cw / 2}" y="307" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#94A3B8">BWL</text>
        <text x="${cw / 2}" y="327" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="#FFFFFF">${c.bwl}</text>
        <text x="${cw - 58}" y="307" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#94A3B8">CLT</text>
        <text x="${cw - 58}" y="327" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="${t.accent}">${c.clutch}</text>
        <text x="${cw / 2}" y="366" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" letter-spacing="1.4" fill="${pss.length ? pss[0].color : "#34D399"}">${pss.length ? `${esc(pss[0].short)}${pss[0].suffix} · TRADEABLE` : "TRADEABLE VAULT STAR"}</text>
      </g>`;
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" width="960" height="560" viewBox="0 0 960 560">
      <defs>
        <linearGradient id="tpBg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#141A2E"/><stop offset="100%" stop-color="#05070D"/></linearGradient>
        <linearGradient id="tpFade" x1="0%" y1="0%" x2="0%" y2="100%"><stop offset="0%" stop-color="#070A12" stop-opacity="0"/><stop offset="50%" stop-color="#070A12" stop-opacity="0.88"/><stop offset="100%" stop-color="#070A12" stop-opacity="0.99"/></linearGradient>
        ${defs}
      </defs>
      <rect width="960" height="560" fill="url(#tpBg)"/>
      <rect x="18" y="18" width="924" height="524" rx="22" fill="none" stroke="#FDE047" stroke-opacity="0.6" stroke-width="2"/>
      <text x="480" y="58" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="3.2" fill="#FDE047">WORLD TOUR CHAMPIONSHIP VAULT</text>
      <text x="480" y="102" text-anchor="middle" font-family="${FONT}" font-size="32" font-weight="900" fill="#FFFFFF">${esc(row.pendingPick.title || "CHOOSE 1 OF 3 TRADEABLE STARS")}</text>
      ${cardsSvg}
    </svg>`;
  }

  if (v === "hub") {
    const bgUri = await fetchGitHubAsset("assets/tour/hub_main.jpg");
    const totalBosses = Math.min(23, prog.t20_stage + prog.odi_stage + prog.test_stage);
    const active = row.match && row.match.phase !== "finished" ? row.match : null;
    const cards = [
      { k: "T20 WORLD TOUR", sub: "20 OVERS · 10 ICONIC TEAMS", st: prog.t20_stage, mx: 10, tr: prog.t20_trophies, col: "#38BDF8", boss: "ALL-TIME T20 XI (99)" },
      { k: "ODI WORLD CUP", sub: "50 OVERS · 8 CHAMPION TEAMS", st: prog.odi_stage, mx: 8, tr: prog.odi_trophies, col: "#FBBF24", boss: "ALL-TIME ODI XI (99)" },
      { k: "TEST CHAMPIONSHIP", sub: "5-DAY REALISTIC · 5 LEGENDS", st: prog.test_stage, mx: 5, tr: prog.test_trophies, col: "#34D399", boss: "TEST GOAT XI (99)" }
    ];
    const fmtCardsSvg = cards.map((c, i) => {
      const x = 52 + i * 398, fillW = Math.round((332 * Math.min(c.st, c.mx)) / c.mx);
      return `<g>
        <rect x="${x}" y="220" width="380" height="330" rx="22" fill="#070B14" fill-opacity="0.88" stroke="${c.col}" stroke-opacity="${c.tr ? 0.9 : 0.45}" stroke-width="${c.tr ? 2.4 : 1.6}"/>
        <rect x="${x + 1}" y="221" width="378" height="6" rx="3" fill="${c.col}"/>
        <text x="${x + 24}" y="264" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="2" fill="${c.col}">${c.sub}</text>
        <text x="${x + 24}" y="308" font-family="${FONT}" font-size="28" font-weight="900" fill="#FFFFFF">${c.k}</text>
        <rect x="${x + 24}" y="330" width="332" height="74" rx="14" fill="#0D1424" stroke="#1E293B"/>
        <text x="${x + 42}" y="358" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">FINAL BOSS</text>
        <text x="${x + 42}" y="388" font-family="${FONT}" font-size="18" font-weight="900" fill="#FDE047">${c.boss}</text>
        <text x="${x + 24}" y="446" font-family="${FONT}" font-size="14" font-weight="900" fill="#E2E8F0">PROGRESS: ${c.st}/${c.mx} STAGES</text>
        <rect x="${x + 24}" y="460" width="332" height="12" rx="6" fill="#1E293B"/>
        <rect x="${x + 24}" y="460" width="${fillW}" height="12" rx="6" fill="${c.col}"/>
        <text x="${x + 190}" y="518" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="1.4" fill="${c.tr ? "#FDE047" : c.col}">${c.tr ? `TROPHY WON  ×${c.tr}` : "SELECT FORMAT BELOW"}</text>
      </g>`;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.72"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="#D4AF37" stroke-opacity="0.45" stroke-width="1.8"/>
      <text x="52" y="76" font-family="${FONT}" font-size="13.5" font-weight="900" letter-spacing="3.5" fill="#FDE047">PRIME PITCH  ·  PRO MANAGER SIMULATION</text>
      <text x="52" y="132" font-family="${FONT}" font-size="48" font-weight="900" fill="#FFFFFF">WORLD TOUR CHAMPIONSHIP</text>
      <text x="52" y="168" font-family="${FONT}" font-size="16" font-weight="700" fill="#CBD5E1">${esc(clubName)}  ·  50/50 TOSS  ·  RAIN &amp; DLS  ·  5-DAY TESTS  ·  PAUSE &amp; RESUME ANYTIME</text>
      <rect x="944" y="54" width="284" height="96" rx="18" fill="#0A101D" fill-opacity="0.92" stroke="${active ? "#38BDF8" : "#FDE047"}" stroke-width="1.6"/>
      <text x="1086" y="88" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" letter-spacing="1.6" fill="${active ? "#38BDF8" : "#94A3B8"}">${active ? "MATCH PAUSED IN PROGRESS" : "TRIPLE CROWN TRACKER"}</text>
      <text x="1086" y="128" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="900" fill="#FFFFFF">${active ? `${active.fmt.toUpperCase()} vs ${esc(active.aiShort)}` : `${totalBosses}/23 BOSSES`}</text>
      ${fmtCardsSvg}
      <rect x="52" y="582" width="1176" height="86" rx="18" fill="#080D18" fill-opacity="0.92" stroke="#FDE047" stroke-opacity="0.5"/>
      <text x="640" y="618" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="1.5" fill="#FDE047">${prog.triple_crown ? "TRIPLE CROWN WORLD CHAMPION · ALL 23 ICONIC TEAMS CONQUERED" : `CONQUER ALL 23 TEAMS (${totalBosses}/23) TO UNLOCK GUARANTEED TRADEABLE 99 OVR GOAT PICK + 5,000 COINS`}</text>
      <text x="640" y="648" text-anchor="middle" font-family="${FONT}" font-size="13.5" font-weight="700" fill="#94A3B8">ALL TOUR VAULT CARDS ARE TRADEABLE  ·  INFINITE STAGE RETRIES  ·  ADAPTIVE BOSS AI</text>
    </svg>`;
  }
    if (v === "fmt") {
    const fmt = sp.get("fmt") || "t20";
    const cfg = TOUR_FORMATS[fmt] || TOUR_FORMATS.t20;
    const teams = getTeamsByFormat(fmt);
    const cleared = prog[`${fmt}_stage`] || 0;
    const bgUri = await fetchGitHubAsset(cfg.bg);

    const cols = teams.length <= 5 ? 5 : (teams.length <= 8 ? 4 : 5);
    const cardW = cols === 4 ? 280 : 222, gap = cols === 4 ? 18 : 16;
    const startX = Math.round((1280 - (cols * cardW + (cols - 1) * gap)) / 2);

    const tiles = teams.map((t, i) => {
      const col = i % cols, rIdx = Math.floor(i / cols);
      const x = startX + col * (cardW + gap);
      const y = teams.length <= 5 ? 250 : 196 + rIdx * 212;
      const h = teams.length <= 5 ? 290 : 192;
      const done = t.stage <= cleared, cur = t.stage === cleared + 1;
      const stCol = done ? "#34D399" : (cur ? "#FDE047" : "#334155");
      return `<g opacity="${done || cur ? 1 : 0.62}">
        <rect x="${x}" y="${y}" width="${cardW}" height="${h}" rx="18" fill="#070B14" fill-opacity="0.90" stroke="${stCol}" stroke-width="${cur ? 2.6 : 1.5}"/>
        <rect x="${x + 1}" y="${y + 1}" width="${cardW - 2}" height="5" rx="3" fill="${t.color}"/>
        <text x="${x + 18}" y="${y + 34}" font-family="${FONT}" font-size="12" font-weight="900" fill="${stCol}">STAGE #${t.stage} · ${done ? "CLEARED" : cur ? "NEXT BOSS" : "LOCKED"}</text>
        <text x="${x + 18}" y="${y + 72}" font-family="${FONT}" font-size="${t.name.length > 15 ? 17 : 20}" font-weight="900" fill="#FFFFFF">${esc(t.name.toUpperCase().slice(0, 18))}</text>
        <text x="${x + 18}" y="${y + 102}" font-family="${FONT}" font-size="13" font-weight="800" fill="#94A3B8">${esc(t.pitch.label)}</text>
        <rect x="${x + 18}" y="${y + h - 64}" width="78" height="44" rx="10" fill="#0F172A" stroke="${t.ovr >= 99 ? "#FDE047" : "#334155"}"/>
        <text x="${x + 57}" y="${y + h - 35}" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="${t.ovr >= 99 ? "#FDE047" : "#FFFFFF"}">${t.ovr}</text>
        <text x="${x + 110}" y="${y + h - 46}" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">WIN REWARD</text>
        <text x="${x + 110}" y="${y + h - 26}" font-family="${FONT}" font-size="16" font-weight="900" fill="#FDE047">${t.coins} COINS</text>
      </g>`;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.72"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${cfg.accent}" stroke-opacity="0.5" stroke-width="1.8"/>
      <text x="52" y="72" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="3.2" fill="${cfg.accent}">WORLD TOUR LADDER  ·  ${cfg.short}</text>
      <text x="52" y="124" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">${cfg.name}</text>
      <rect x="960" y="50" width="268" height="82" rx="16" fill="#090F1D" fill-opacity="0.92" stroke="${cfg.accent}" stroke-width="1.5"/>
      <text x="1094" y="80" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" fill="#94A3B8">STAGES CLEARED</text>
      <text x="1094" y="116" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="${cfg.accent}">${cleared}/${cfg.totalStages}</text>
      ${tiles}
      <rect x="52" y="618" width="1176" height="58" rx="14" fill="#080D18" fill-opacity="0.92" stroke="${cfg.accent}" stroke-opacity="0.45"/>
      <text x="640" y="653" text-anchor="middle" font-family="${FONT}" font-size="14.5" font-weight="900" fill="#E2E8F0">HALFWAY (${cfg.halfStage}/${cfg.totalStages}): ${esc(cfg.halfReward.label)}   ·   FINAL: ${esc(cfg.finalReward.label)}</text>
    </svg>`;
  }

  if (v === "pre") {
    const tid = sp.get("tid") || "", team = getTourTeamById(tid) || getTeamsByFormat("t20")[0];
    const cfg = TOUR_FORMATS[team.fmt];
    const [squad, posterUri, fallbackUri] = await Promise.all([
      getUserXiSquad(env, userId), fetchGitHubAsset(team.img), fetchGitHubAsset(cfg.bg)
    ]);
    const bgUri = posterUri || fallbackUri;
    const aiScaled = scaleAiSquad(team, squad.ovr || 85);
    const bar = (y, lbl, val, col) =>
      `<text x="68" y="${y}" font-family="${FONT}" font-size="13" font-weight="900" fill="#CBD5E1">${lbl}</text>` +
      `<text x="530" y="${y}" text-anchor="end" font-family="${FONT}" font-size="14" font-weight="900" fill="${col}">${val}/100</text>` +
      `<rect x="68" y="${y + 10}" width="462" height="10" rx="5" fill="#1E293B"/>` +
      `<rect x="68" y="${y + 10}" width="${Math.round(4.62 * val)}" height="10" rx="5" fill="${col}"/>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <defs><linearGradient id="preScrim" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#050811" stop-opacity="0.96"/><stop offset="48%" stop-color="#050811" stop-opacity="0.86"/><stop offset="72%" stop-color="#050811" stop-opacity="0.25"/><stop offset="100%" stop-color="#050811" stop-opacity="0.08"/></linearGradient></defs>
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="url(#preScrim)"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${team.color}" stroke-opacity="0.65" stroke-width="2"/>
      <text x="68" y="80" font-family="${FONT}" font-size="13.5" font-weight="900" letter-spacing="3.2" fill="${cfg.accent}">${cfg.short} STAGE #${team.stage}  ·  MATCHDAY PREVIEW</text>
      <text x="68" y="138" font-family="${FONT}" font-size="${team.name.length > 16 ? 38 : 46}" font-weight="900" fill="#FFFFFF">${esc(team.name.toUpperCase())}</text>
      <text x="68" y="172" font-family="${FONT}" font-size="16" font-weight="800" fill="#94A3B8">${esc(team.venue)}  ·  ${esc(team.pitch.label)}</text>
      <rect x="68" y="200" width="218" height="106" rx="16" fill="#0B1120" fill-opacity="0.92" stroke="#38BDF8" stroke-width="1.6"/>
      <text x="177" y="232" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="#94A3B8">${esc(clubName.slice(0, 14))}</text>
      <text x="177" y="280" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="#38BDF8">${squad.ovr || 85}</text>
      <text x="299" y="264" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FDE047">VS</text>
      <rect x="312" y="200" width="218" height="106" rx="16" fill="#0B1120" fill-opacity="0.92" stroke="${team.color}" stroke-width="1.8"/>
      <text x="421" y="232" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="#94A3B8">${esc(team.short)} BOSS OVR</text>
      <text x="421" y="280" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="${team.ovr >= 99 ? "#FDE047" : "#FFFFFF"}">${aiScaled.effOvr}</text>
      <text x="68" y="346" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="2.2" fill="#FDE047">PITCH RADAR</text>
      ${bar(376, "PACE &amp; SEAM", team.pitch.pace, "#38BDF8")}
      ${bar(426, "SPIN &amp; GRIP", team.pitch.spin, "#A855F7")}
      ${bar(476, "BATTING TRUE", team.pitch.bat, "#34D399")}
      <rect x="68" y="528" width="462" height="122" rx="16" fill="#0A0F1D" fill-opacity="0.92" stroke="${team.color}" stroke-opacity="0.65"/>
      <text x="90" y="560" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1.8" fill="${team.color}">OPPOSITION BOSS PERK</text>
      <text x="90" y="592" font-family="${FONT}" font-size="15.5" font-weight="800" fill="#FFFFFF">${esc(team.perk.slice(0, 48))}</text>
      <text x="90" y="626" font-family="${FONT}" font-size="14" font-weight="900" fill="#FDE047">FIRST-CLEAR WIN: ${team.coins} COINS + PERFORMANCE BONUSES</text>
    </svg>`;
  }

  const m = row.match;
  if (!m) return renderClubTourSvg(env, new URLSearchParams(`v=hub&user=${userId}`));

  if (v === "toss") {
    const bgUri = await fetchGitHubAsset("assets/tour/mom_toss.jpg"), won = m.phase === "toss_won";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.68"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.6" stroke-width="2"/>
      <text x="640" y="84" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" letter-spacing="4" fill="#FDE047">OFFICIAL MATCH REFEREE · 50/50 COIN TOSS</text>
      <text x="640" y="142" text-anchor="middle" font-family="${FONT}" font-size="48" font-weight="900" fill="#FFFFFF">${won ? "YOU WON THE TOSS!" : "CALL HEADS OR TAILS"}</text>
      <text x="640" y="182" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="800" fill="#CBD5E1">${esc(m.venue)}  ·  ${esc(m.weather)}  ·  ${esc(m.pitch.label)}</text>
      <rect x="64" y="260" width="380" height="230" rx="22" fill="#080D19" fill-opacity="0.90" stroke="#38BDF8" stroke-width="2"/>
      <text x="254" y="314" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="2" fill="#38BDF8">YOUR FRANCHISE</text>
      <text x="254" y="368" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="#FFFFFF">${esc(m.userClub.toUpperCase().slice(0, 16))}</text>
      <text x="254" y="424" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FDE047">${m.userOvr} OVR  ·  ${m.userChem} CHEM</text>
      <text x="254" y="462" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">CAPTAIN: ${esc(m.userXi[0]?.name || "XI")}</text>
      <rect x="836" y="260" width="380" height="230" rx="22" fill="#080D19" fill-opacity="0.90" stroke="#F97316" stroke-width="2"/>
      <text x="1026" y="314" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="2" fill="#FB923C">OPPOSITION BOSS</text>
      <text x="1026" y="368" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FFFFFF">${esc(m.aiName.toUpperCase().slice(0, 18))}</text>
      <text x="1026" y="424" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FDE047">${m.aiOvr} OVR  ·  ${m.fmt.toUpperCase()}</text>
      <text x="1026" y="462" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">STAR: ${esc(m.aiXi[0]?.name || "BOSS")}</text>
      <rect x="190" y="556" width="900" height="96" rx="18" fill="#080D19" fill-opacity="0.92" stroke="#FDE047" stroke-opacity="0.5"/>
      <text x="640" y="596" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FFFFFF">PITCH REPORT: PACE ${m.pitch.pace}  ·  SPIN ${m.pitch.spin}  ·  BATTING ${m.pitch.bat}</text>
      <text x="640" y="628" text-anchor="middle" font-family="${FONT}" font-size="14.5" font-weight="800" fill="#FDE047">${won ? "CHOOSE TO BAT FIRST OR BOWL FIRST BELOW" : "IF OPPOSITION WINS, AI CAPTAIN ANALYZES PITCH &amp; WEATHER"}</text>
    </svg>`;
  }
    if (v === "fmt") {
    const fmt = sp.get("fmt") || "t20";
    const cfg = TOUR_FORMATS[fmt] || TOUR_FORMATS.t20;
    const teams = getTeamsByFormat(fmt);
    const cleared = prog[`${fmt}_stage`] || 0;
    const bgUri = await fetchGitHubAsset(cfg.bg);

    const cols = teams.length <= 5 ? 5 : (teams.length <= 8 ? 4 : 5);
    const cardW = cols === 4 ? 280 : 222, gap = cols === 4 ? 18 : 16;
    const startX = Math.round((1280 - (cols * cardW + (cols - 1) * gap)) / 2);

    const tiles = teams.map((t, i) => {
      const col = i % cols, rIdx = Math.floor(i / cols);
      const x = startX + col * (cardW + gap);
      const y = teams.length <= 5 ? 250 : 196 + rIdx * 212;
      const h = teams.length <= 5 ? 290 : 192;
      const done = t.stage <= cleared, cur = t.stage === cleared + 1;
      const stCol = done ? "#34D399" : (cur ? "#FDE047" : "#334155");
      return `<g opacity="${done || cur ? 1 : 0.62}">
        <rect x="${x}" y="${y}" width="${cardW}" height="${h}" rx="18" fill="#070B14" fill-opacity="0.90" stroke="${stCol}" stroke-width="${cur ? 2.6 : 1.5}"/>
        <rect x="${x + 1}" y="${y + 1}" width="${cardW - 2}" height="5" rx="3" fill="${t.color}"/>
        <text x="${x + 18}" y="${y + 34}" font-family="${FONT}" font-size="12" font-weight="900" fill="${stCol}">STAGE #${t.stage} · ${done ? "CLEARED" : cur ? "NEXT BOSS" : "LOCKED"}</text>
        <text x="${x + 18}" y="${y + 72}" font-family="${FONT}" font-size="${t.name.length > 15 ? 17 : 20}" font-weight="900" fill="#FFFFFF">${esc(t.name.toUpperCase().slice(0, 18))}</text>
        <text x="${x + 18}" y="${y + 102}" font-family="${FONT}" font-size="13" font-weight="800" fill="#94A3B8">${esc(t.pitch.label)}</text>
        <rect x="${x + 18}" y="${y + h - 64}" width="78" height="44" rx="10" fill="#0F172A" stroke="${t.ovr >= 99 ? "#FDE047" : "#334155"}"/>
        <text x="${x + 57}" y="${y + h - 35}" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="${t.ovr >= 99 ? "#FDE047" : "#FFFFFF"}">${t.ovr}</text>
        <text x="${x + 110}" y="${y + h - 46}" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">WIN REWARD</text>
        <text x="${x + 110}" y="${y + h - 26}" font-family="${FONT}" font-size="16" font-weight="900" fill="#FDE047">${t.coins} COINS</text>
      </g>`;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.72"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${cfg.accent}" stroke-opacity="0.5" stroke-width="1.8"/>
      <text x="52" y="72" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="3.2" fill="${cfg.accent}">WORLD TOUR LADDER  ·  ${cfg.short}</text>
      <text x="52" y="124" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">${cfg.name}</text>
      <rect x="960" y="50" width="268" height="82" rx="16" fill="#090F1D" fill-opacity="0.92" stroke="${cfg.accent}" stroke-width="1.5"/>
      <text x="1094" y="80" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" fill="#94A3B8">STAGES CLEARED</text>
      <text x="1094" y="116" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="${cfg.accent}">${cleared}/${cfg.totalStages}</text>
      ${tiles}
      <rect x="52" y="618" width="1176" height="58" rx="14" fill="#080D18" fill-opacity="0.92" stroke="${cfg.accent}" stroke-opacity="0.45"/>
      <text x="640" y="653" text-anchor="middle" font-family="${FONT}" font-size="14.5" font-weight="900" fill="#E2E8F0">HALFWAY (${cfg.halfStage}/${cfg.totalStages}): ${esc(cfg.halfReward.label)}   ·   FINAL: ${esc(cfg.finalReward.label)}</text>
    </svg>`;
  }

  if (v === "pre") {
    const tid = sp.get("tid") || "", team = getTourTeamById(tid) || getTeamsByFormat("t20")[0];
    const cfg = TOUR_FORMATS[team.fmt];
    const [squad, posterUri, fallbackUri] = await Promise.all([
      getUserXiSquad(env, userId), fetchGitHubAsset(team.img), fetchGitHubAsset(cfg.bg)
    ]);
    const bgUri = posterUri || fallbackUri;
    const aiScaled = scaleAiSquad(team, squad.ovr || 85);
    const bar = (y, lbl, val, col) =>
      `<text x="68" y="${y}" font-family="${FONT}" font-size="13" font-weight="900" fill="#CBD5E1">${lbl}</text>` +
      `<text x="530" y="${y}" text-anchor="end" font-family="${FONT}" font-size="14" font-weight="900" fill="${col}">${val}/100</text>` +
      `<rect x="68" y="${y + 10}" width="462" height="10" rx="5" fill="#1E293B"/>` +
      `<rect x="68" y="${y + 10}" width="${Math.round(4.62 * val)}" height="10" rx="5" fill="${col}"/>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <defs><linearGradient id="preScrim" x1="0%" y1="0%" x2="100%" y2="0%"><stop offset="0%" stop-color="#050811" stop-opacity="0.96"/><stop offset="48%" stop-color="#050811" stop-opacity="0.86"/><stop offset="72%" stop-color="#050811" stop-opacity="0.25"/><stop offset="100%" stop-color="#050811" stop-opacity="0.08"/></linearGradient></defs>
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="url(#preScrim)"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${team.color}" stroke-opacity="0.65" stroke-width="2"/>
      <text x="68" y="80" font-family="${FONT}" font-size="13.5" font-weight="900" letter-spacing="3.2" fill="${cfg.accent}">${cfg.short} STAGE #${team.stage}  ·  MATCHDAY PREVIEW</text>
      <text x="68" y="138" font-family="${FONT}" font-size="${team.name.length > 16 ? 38 : 46}" font-weight="900" fill="#FFFFFF">${esc(team.name.toUpperCase())}</text>
      <text x="68" y="172" font-family="${FONT}" font-size="16" font-weight="800" fill="#94A3B8">${esc(team.venue)}  ·  ${esc(team.pitch.label)}</text>
      <rect x="68" y="200" width="218" height="106" rx="16" fill="#0B1120" fill-opacity="0.92" stroke="#38BDF8" stroke-width="1.6"/>
      <text x="177" y="232" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="#94A3B8">${esc(clubName.slice(0, 14))}</text>
      <text x="177" y="280" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="#38BDF8">${squad.ovr || 85}</text>
      <text x="299" y="264" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FDE047">VS</text>
      <rect x="312" y="200" width="218" height="106" rx="16" fill="#0B1120" fill-opacity="0.92" stroke="${team.color}" stroke-width="1.8"/>
      <text x="421" y="232" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="#94A3B8">${esc(team.short)} BOSS OVR</text>
      <text x="421" y="280" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="${team.ovr >= 99 ? "#FDE047" : "#FFFFFF"}">${aiScaled.effOvr}</text>
      <text x="68" y="346" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="2.2" fill="#FDE047">PITCH RADAR</text>
      ${bar(376, "PACE &amp; SEAM", team.pitch.pace, "#38BDF8")}
      ${bar(426, "SPIN &amp; GRIP", team.pitch.spin, "#A855F7")}
      ${bar(476, "BATTING TRUE", team.pitch.bat, "#34D399")}
      <rect x="68" y="528" width="462" height="122" rx="16" fill="#0A0F1D" fill-opacity="0.92" stroke="${team.color}" stroke-opacity="0.65"/>
      <text x="90" y="560" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1.8" fill="${team.color}">OPPOSITION BOSS PERK</text>
      <text x="90" y="592" font-family="${FONT}" font-size="15.5" font-weight="800" fill="#FFFFFF">${esc(team.perk.slice(0, 48))}</text>
      <text x="90" y="626" font-family="${FONT}" font-size="14" font-weight="900" fill="#FDE047">FIRST-CLEAR WIN: ${team.coins} COINS + PERFORMANCE BONUSES</text>
    </svg>`;
  }

  const m = row.match;
  if (!m) return renderClubTourSvg(env, new URLSearchParams(`v=hub&user=${userId}`));

  if (v === "toss") {
    const bgUri = await fetchGitHubAsset("assets/tour/mom_toss.jpg"), won = m.phase === "toss_won";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.68"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.6" stroke-width="2"/>
      <text x="640" y="84" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" letter-spacing="4" fill="#FDE047">OFFICIAL MATCH REFEREE · 50/50 COIN TOSS</text>
      <text x="640" y="142" text-anchor="middle" font-family="${FONT}" font-size="48" font-weight="900" fill="#FFFFFF">${won ? "YOU WON THE TOSS!" : "CALL HEADS OR TAILS"}</text>
      <text x="640" y="182" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="800" fill="#CBD5E1">${esc(m.venue)}  ·  ${esc(m.weather)}  ·  ${esc(m.pitch.label)}</text>
      <rect x="64" y="260" width="380" height="230" rx="22" fill="#080D19" fill-opacity="0.90" stroke="#38BDF8" stroke-width="2"/>
      <text x="254" y="314" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="2" fill="#38BDF8">YOUR FRANCHISE</text>
      <text x="254" y="368" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="#FFFFFF">${esc(m.userClub.toUpperCase().slice(0, 16))}</text>
      <text x="254" y="424" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FDE047">${m.userOvr} OVR  ·  ${m.userChem} CHEM</text>
      <text x="254" y="462" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">CAPTAIN: ${esc(m.userXi[0]?.name || "XI")}</text>
      <rect x="836" y="260" width="380" height="230" rx="22" fill="#080D19" fill-opacity="0.90" stroke="#F97316" stroke-width="2"/>
      <text x="1026" y="314" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="2" fill="#FB923C">OPPOSITION BOSS</text>
      <text x="1026" y="368" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FFFFFF">${esc(m.aiName.toUpperCase().slice(0, 18))}</text>
      <text x="1026" y="424" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FDE047">${m.aiOvr} OVR  ·  ${m.fmt.toUpperCase()}</text>
      <text x="1026" y="462" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">STAR: ${esc(m.aiXi[0]?.name || "BOSS")}</text>
      <rect x="190" y="556" width="900" height="96" rx="18" fill="#080D19" fill-opacity="0.92" stroke="#FDE047" stroke-opacity="0.5"/>
      <text x="640" y="596" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FFFFFF">PITCH REPORT: PACE ${m.pitch.pace}  ·  SPIN ${m.pitch.spin}  ·  BATTING ${m.pitch.bat}</text>
      <text x="640" y="628" text-anchor="middle" font-family="${FONT}" font-size="14.5" font-weight="800" fill="#FDE047">${won ? "CHOOSE TO BAT FIRST OR BOWL FIRST BELOW" : "IF OPPOSITION WINS, AI CAPTAIN ANALYZES PITCH &amp; WEATHER"}</text>
    </svg>`;
  }
    if (v === "end" && m.result) {
    const win = m.result.winner === "user";
    const [bgUri, mvpPhoto] = await Promise.all([
      fetchGitHubAsset(win ? "assets/tour/mom_victory.jpg" : "assets/tour/mom_defeat.jpg"),
      m.result.mvp?.name ? fetchPlayerPhoto(m.result.mvp.name).catch(() => null) : Promise.resolve(null)
    ]);
    const accent = win ? "#FDE047" : (m.result.winner === "draw" ? "#38BDF8" : "#F87171");
    const headline = win ? "CHAMPIONSHIP VICTORY" : (m.result.winner === "draw" ? "5-DAY TEST DRAWN" : "FULL TIME · DEFEAT");

    const innBoxes = m.innings.map((inn, i) => {
      const bx = 56 + i * 294;
      const nm = inn.batSide === "user" ? m.userClub : m.aiShort;
      return `<rect x="${bx}" y="220" width="276" height="96" rx="16" fill="#080D19" fill-opacity="0.92" stroke="${inn.batSide === "user" ? "#38BDF8" : "#F97316"}" stroke-width="1.5"/>` +
        `<text x="${bx + 20}" y="252" font-family="${FONT}" font-size="12" font-weight="900" fill="#94A3B8">INN ${i + 1} · ${esc(nm.toUpperCase().slice(0, 14))}</text>` +
        `<text x="${bx + 20}" y="294" font-family="${FONT}" font-size="28" font-weight="900" fill="#FFFFFF">${inn.runs}/${inn.wkts} <tspan font-size="16" fill="#94A3B8">(${fmtOvers(inn.balls)}${inn.declared ? "d" : ""})</tspan></text>`;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <defs><clipPath id="mvpClip"><rect x="78" y="362" width="180" height="220" rx="16"/></clipPath></defs>
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.72"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${accent}" stroke-width="2.2"/>
      <text x="640" y="78" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="3.5" fill="${accent}">${m.fmt.toUpperCase()} WORLD TOUR  ·  STAGE #${m.stage}</text>
      <text x="640" y="138" text-anchor="middle" font-family="${FONT}" font-size="52" font-weight="900" fill="#FFFFFF">${headline}</text>
      <text x="640" y="182" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="${accent}">${esc(m.result.margin.toUpperCase())}</text>
      ${innBoxes}
      <rect x="56" y="344" width="1168" height="260" rx="22" fill="#070B14" fill-opacity="0.92" stroke="${accent}" stroke-opacity="0.55" stroke-width="1.6"/>
      <g clip-path="url(#mvpClip)">
        ${mvpPhoto
          ? `<image href="${mvpPhoto}" x="78" y="362" width="180" height="220" preserveAspectRatio="xMidYMin slice"/>`
          : `<rect x="78" y="362" width="180" height="220" fill="#0F172A"/><text x="168" y="490" text-anchor="middle" font-family="${FONT}" font-size="54" font-weight="900" fill="${accent}">${esc(initialsOf(m.result.mvp?.name))}</text>`}
      </g>
      <text x="292" y="396" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="2.5" fill="#FDE047">PLAYER OF THE MATCH</text>
      <text x="292" y="446" font-family="${FONT}" font-size="38" font-weight="900" fill="#FFFFFF">${esc((m.result.mvp?.name || "CAPTAIN").toUpperCase().slice(0, 22))}</text>
      <text x="292" y="486" font-family="${FONT}" font-size="22" font-weight="800" fill="#CBD5E1">${esc(m.result.mvp?.summary || "")}</text>
      <rect x="292" y="516" width="896" height="64" rx="14" fill="#0D1424" stroke="${accent}" stroke-opacity="0.45"/>
      <text x="320" y="556" font-family="${FONT}" font-size="20" font-weight="900" fill="${accent}">${m.result.coins > 0 ? `+${m.result.coins.toLocaleString()} PITCH COINS EARNED` : "RETRY STAGE FOR FREE — TWEAK TACTICS &amp; GO AGAIN"}</text>
    </svg>`;
  }

  const inn = m.innings[m.innIdx];
  const bowlSquad = inn.bowlSide === "user" ? m.userXi : m.aiXi;
  const striker = inn.batCard[inn.striker], nonStriker = inn.batCard[inn.nonStriker];
  const conf = getBatterConfidence(striker.b);
  const curBIdx = inn.curBowler >= 0 ? inn.curBowler : chooseAiBowler(m, inn, inn.bowlSide);
  const bowler = inn.bowlCard[curBIdx], bPlayer = bowlSquad[curBIdx];

  const [bgUri, strikerPhoto, bowlerPhoto] = await Promise.all([
    fetchGitHubAsset(selectLiveBackdropPath(m, inn)),
    fetchPlayerPhoto(striker.name).catch(() => null),
    fetchPlayerPhoto(bowler.name).catch(() => null)
  ]);

  const batTeamName = (inn.batSide === "user" ? m.userClub : m.aiName).toUpperCase().slice(0, 16);
  const bowlTeamName = (inn.bowlSide === "user" ? m.userClub : m.aiName).toUpperCase().slice(0, 16);
  const crr = inn.balls > 0 ? ((inn.runs / inn.balls) * 6).toFixed(2) : "0.00";
  const sr = striker.b > 0 ? Math.round((striker.r / striker.b) * 100) : 0;
  const bEcon = bowler.b > 0 ? ((bowler.r / bowler.b) * 6).toFixed(1) : "0.0";
  const winProb = estimateWinProb(m, inn);

  let topRightMain = `CRR ${crr}`, topRightSub = `BALL AGE ${inn.ballAge} OV`;
  if (m.fmt === "test") {
    const sess = m.dayBalls < 180 ? "SESSION 1" : (m.dayBalls < 360 ? "SESSION 2" : "SESSION 3");
    const lead = getTestLead(m, inn.batSide);
    topRightMain = inn.target ? `NEED ${Math.max(0, inn.target - inn.runs)}` : (m.innIdx === 0 ? `DAY ${m.day} · ${sess}` : (lead >= 0 ? `LEAD BY ${lead}` : `TRAIL BY ${-lead}`));
    topRightSub = `DAY ${m.day} · ${fmtOvers(m.dayBalls)}/90 OV`;
  } else if (inn.target !== null) {
    const need = Math.max(0, inn.target - inn.runs), remB = Math.max(1, inn.maxOvers * 6 - inn.balls);
    topRightMain = `NEED ${need} OFF ${remB}`;
    topRightSub = `RRR ${((need / remB) * 6).toFixed(2)}${m.dlsApplied ? " · DLS" : ""}`;
  }

  const ballsSvg = Array.from({ length: 6 }, (_, i) => {
    const val = inn.recentBalls[i] ?? "", bx = 74 + i * 68;
    const fill = val === "W" ? "#DC2626" : val === "6" ? "#D97706" : val === "4" ? "#0284C7" : val ? "#1E293B" : "#0B1120";
    const stroke = val === "W" ? "#FCA5A5" : val === "6" ? "#FDE047" : val === "4" ? "#38BDF8" : "#334155";
    return `<circle cx="${bx}" cy="616" r="24" fill="${fill}" stroke="${stroke}" stroke-width="2"/><text x="${bx}" y="623" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FFFFFF">${esc(val || "·")}</text>`;
  }).join("");

  const tickerText = (m.log[0] || `${batTeamName} taking guard against ${bowlTeamName}`).toUpperCase().slice(0, 62);
  const probFillW = Math.round((460 * winProb) / 100);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <defs>
      <clipPath id="strClip"><rect x="64" y="182" width="176" height="226" rx="16"/></clipPath>
      <clipPath id="bwlClip"><rect x="1040" y="182" width="176" height="226" rx="16"/></clipPath>
    </defs>
    <rect width="1280" height="720" fill="#060911"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="1280" height="720" fill="#04070F" fill-opacity="0.62"/>
    <rect x="34" y="28" width="1212" height="106" rx="20" fill="#070B14" fill-opacity="0.93" stroke="#D4AF37" stroke-opacity="0.65" stroke-width="1.8"/>
    <rect x="52" y="44" width="108" height="32" rx="10" fill="${TOUR_FORMATS[m.fmt].accent}"/>
    <text x="106" y="66" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" fill="#050811">${m.fmt.toUpperCase()} LIVE</text>
    <text x="52" y="112" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">INN ${m.innIdx + 1} · ${esc(m.weather.toUpperCase())}</text>
    <text x="188" y="68" font-family="${FONT}" font-size="15" font-weight="900" letter-spacing="1.5" fill="#94A3B8">${esc(batTeamName)}  VS  ${esc(bowlTeamName)}</text>
    <text x="188" y="116" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">${inn.runs}/${inn.wkts}  <tspan font-size="24" fill="#38BDF8">(${fmtOvers(inn.balls)}${m.fmt !== "test" ? `/${inn.maxOvers}` : ""} OV)</tspan></text>
    <rect x="920" y="44" width="306" height="74" rx="14" fill="#0D1424" stroke="#334155"/>
    <text x="1073" y="78" text-anchor="middle" font-family="${FONT}" font-size="21" font-weight="900" fill="#FDE047">${esc(topRightMain)}</text>
    <text x="1073" y="104" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="800" fill="#94A3B8">${esc(topRightSub)}</text>
    <rect x="44" y="160" width="484" height="364" rx="22" fill="#070B14" fill-opacity="0.90" stroke="#38BDF8" stroke-opacity="0.7" stroke-width="1.8"/>
    <g clip-path="url(#strClip)">
      ${strikerPhoto ? `<image href="${strikerPhoto}" x="64" y="182" width="176" height="226" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="64" y="182" width="176" height="226" fill="#0F172A"/><text x="152" y="314" text-anchor="middle" font-family="${FONT}" font-size="52" font-weight="900" fill="#38BDF8">${esc(initialsOf(striker.name))}</text>`}
    </g>
    <text x="262" y="208" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="2" fill="#38BDF8">ON STRIKE</text>
    <text x="262" y="248" font-family="${FONT}" font-size="${striker.name.length > 14 ? 22 : 26}" font-weight="900" fill="#FFFFFF">${esc(striker.name.toUpperCase().slice(0, 17))}</text>
    <text x="262" y="308" font-family="${FONT}" font-size="46" font-weight="900" fill="#FDE047">${striker.r}* <tspan font-size="22" fill="#CBD5E1">(${striker.b})</tspan></text>
    <text x="262" y="346" font-family="${FONT}" font-size="15" font-weight="800" fill="#94A3B8">4s: ${striker.f4}   ·   6s: ${striker.f6}   ·   SR: ${sr}</text>
    <rect x="262" y="366" width="134" height="32" rx="16" fill="#0E1729" stroke="${conf.col}" stroke-width="1.4"/>
    <text x="329" y="387" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="900" fill="${conf.col}">${conf.label}</text>
    <rect x="64" y="428" width="444" height="74" rx="14" fill="#0B1120" stroke="#1E293B"/>
    <text x="84" y="458" font-family="${FONT}" font-size="12" font-weight="800" fill="#94A3B8">NON-STRIKER</text>
    <text x="84" y="486" font-family="${FONT}" font-size="19" font-weight="900" fill="#FFFFFF">${esc(nonStriker.name.slice(0, 18))}  <tspan fill="#38BDF8">${nonStriker.r}*(${nonStriker.b})</tspan></text>
    <text x="488" y="476" text-anchor="end" font-family="${FONT}" font-size="15" font-weight="900" fill="#34D399">P'SHIP ${inn.pRuns}(${inn.pBalls})</text>
    <circle cx="640" cy="340" r="50" fill="#070B14" fill-opacity="0.94" stroke="#FDE047" stroke-width="2.4"/>
    <text x="640" y="352" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="#FDE047">VS</text>
    <rect x="752" y="160" width="484" height="364" rx="22" fill="#070B14" fill-opacity="0.90" stroke="#F97316" stroke-opacity="0.7" stroke-width="1.8"/>
    <g clip-path="url(#bwlClip)">
      ${bowlerPhoto ? `<image href="${bowlerPhoto}" x="1040" y="182" width="176" height="226" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="1040" y="182" width="176" height="226" fill="#0F172A"/><text x="1128" y="314" text-anchor="middle" font-family="${FONT}" font-size="52" font-weight="900" fill="#FB923C">${esc(initialsOf(bowler.name))}</text>`}
    </g>
    <text x="776" y="208" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="2" fill="#FB923C">BOWLING ATTACK · ${String(bPlayer?.style || "PACE").toUpperCase()}</text>
    <text x="776" y="248" font-family="${FONT}" font-size="${bowler.name.length > 14 ? 22 : 26}" font-weight="900" fill="#FFFFFF">${esc(bowler.name.toUpperCase().slice(0, 17))}</text>
    <text x="776" y="308" font-family="${FONT}" font-size="42" font-weight="900" fill="#FFFFFF">${bowler.w}/${bowler.r} <tspan font-size="22" fill="#94A3B8">(${fmtOvers(bowler.b)})</tspan></text>
    <text x="776" y="346" font-family="${FONT}" font-size="15" font-weight="800" fill="#94A3B8">MDNS: ${bowler.m}   ·   ECON: ${bEcon}   ·   BWL: ${bPlayer?.bwl || 85}</text>
    <text x="776" y="382" font-family="${FONT}" font-size="12" font-weight="900" fill="#CBD5E1">STAMINA ${bowler.stamina}%</text>
    <rect x="776" y="392" width="236" height="10" rx="5" fill="#1E293B"/>
    <rect x="776" y="392" width="${Math.round(2.36 * bowler.stamina)}" height="10" rx="5" fill="${bowler.stamina >= 60 ? "#34D399" : bowler.stamina >= 40 ? "#FBBF24" : "#EF4444"}"/>
    <rect x="772" y="428" width="444" height="74" rx="14" fill="#0B1120" stroke="#1E293B"/>
    <text x="792" y="458" font-family="${FONT}" font-size="12" font-weight="800" fill="#94A3B8">LIVE PITCH CONDITIONS</text>
    <text x="792" y="486" font-family="${FONT}" font-size="17" font-weight="900" fill="#FDE047">${esc(m.pitch.label.toUpperCase())}  ·  PACE ${m.pitch.pace} · SPIN ${m.pitch.spin}</text>
    <rect x="34" y="544" width="1212" height="148" rx="20" fill="#070B14" fill-opacity="0.94" stroke="#334155" stroke-width="1.6"/>
    <text x="52" y="576" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="2" fill="#94A3B8">LAST OVER TRACKER</text>
    ${ballsSvg}
    <text x="500" y="576" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1.8" fill="#94A3B8">LIVE WIN PROBABILITY</text>
    <text x="500" y="608" font-family="${FONT}" font-size="15" font-weight="900" fill="#38BDF8">${esc(m.userClub.slice(0, 12).toUpperCase())} ${winProb}%</text>
    <text x="960" y="608" text-anchor="end" font-family="${FONT}" font-size="15" font-weight="900" fill="#FB923C">${100 - winProb}% ${esc(m.aiShort)}</text>
    <rect x="500" y="620" width="460" height="14" rx="7" fill="#EA580C"/>
    <rect x="500" y="620" width="${probFillW}" height="14" rx="7" fill="#0EA5E9"/>
    <rect x="984" y="564" width="242" height="72" rx="14" fill="#0E1629" stroke="#FDE047" stroke-opacity="0.5"/>
    <text x="1105" y="592" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" fill="#94A3B8">MODE</text>
    <text x="1105" y="622" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FDE047">${inn.batSide === "user" ? "YOU ARE BATTING" : "YOU ARE BOWLING"}</text>
    <text x="52" y="674" font-family="${FONT}" font-size="14.5" font-weight="900" fill="#E2E8F0">LIVE: ${esc(tickerText)}</text>
  </svg>`;
}
