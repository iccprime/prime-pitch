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
import {
  recordMatchStatsAndHistory,
  sendMilestoneBroadcast
} from "./club_tour_global.js";

// =========================================================================
// 1. SCHEMA & CORE HELPERS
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
  if (p.length >= 3 && p[1].length <= 3) return `${p[0]} ${p.slice(1).join(" ")}`;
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
  "chahar", "hasaranga", "santner", "lyon", "swann", "maharaj", "shamsi", "bishnoi",
  "ecclestone", "kerr", "gardner", "deepti", "sneh", "radha"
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
  let match = null, pendingPick = null;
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
// 3. MATCH INITIALIZER, PRESTIGE SCALING & SMART AI CAPTAINCY
// =========================================================================
function scaleAiSquad(team, userOvr, prestigeLvl = 0) {
  const diff = Math.max(0, userOvr - team.ovr);
  const pBoost = Math.min(8, Number(prestigeLvl || 0) * 2);
  const adaptBoost = team.ovr >= 99 ? 0 : Math.min(7, Math.round(diff * 0.55));
  const boost = team.ovr >= 99 ? 0 : Math.min(10, adaptBoost + pBoost);
  const effOvr = Math.min(99, team.ovr + boost);

  const xi = team.xi.map((p) => ({
    ...p,
    bat: clamp(p.bat + (p.bat >= 62 ? boost : Math.floor(boost / 2)), 38, 99),
    bwl: clamp(p.bwl + (p.bwl >= 62 ? boost : Math.floor(boost / 2)), 28, 99),
    clt: clamp(p.clt + boost, 52, 99),
    ps: ""
  }));
  return { xi, effOvr, boost };
}

function createInningsState(batSide, bowlSide, squadBat, squadBowl, maxOvers, target = null) {
  return {
    batSide, bowlSide, runs: 0, wkts: 0, balls: 0, maxOvers, target,
    declared: false, allOut: false, striker: 0, nonStriker: 1, nextBat: 2,
    curBowler: -1, lastBowler: -1, ballAge: 0, newBallsTaken: 0,
    pRuns: 0, pBalls: 0, recentBalls: [], overRunsThis: 0,
    hatBowler: -1, hatCount: 0,
    batCard: squadBat.map((p) => ({
      name: p.name, role: p.role, r: 0, b: 0, f4: 0, f6: 0, out: false, how: "", m50: false, m100: false
    })),
    bowlCard: squadBowl.map((p) => ({
      name: p.name, role: p.role, style: p.style, b: 0, m: 0, r: 0, w: 0, stamina: 100, m3w: false, m5w: false
    }))
  };
}

function initNewMatch(user, squad, team, prestigeLvl = 0) {
  const aiScaled = scaleAiSquad(team, squad.ovr, prestigeLvl);
  const weatherPool = team.fmt === "test"
    ? [team.weather, "Overcast", "Sunny", "Humid"]
    : [team.weather, "Clear Night", "Humid", "Overcast"];
  const weather = Math.random() < 0.65 ? team.weather : weatherPool[Math.floor(Math.random() * weatherPool.length)];

  return {
    id: `${team.id}_${Date.now()}`,
    fmt: team.fmt,
    teamId: team.id,
    stage: team.stage,
    prestigeLvl: Number(prestigeLvl || 0),
    userClub: user.club_name || "MY CLUB",
    userOvr: squad.ovr,
    userChem: squad.chem,
    userXi: squad.xi,
    aiName: team.name,
    aiShort: team.short,
    aiOvr: aiScaled.effOvr,
    aiBaseOvr: team.ovr,
    aiXi: aiScaled.xi,
    venue: team.venue,
    perk: team.perk,
    pitch: { ...team.pitch },
    weather,
    phase: "toss",
    tossWinner: null, tossCall: null, tossDecision: null,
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
    let score = p.bwl * 1.15 + bc.stamina * 0.45;
    if (isNewBall && p.style === "pace") score += 14;
    if (isDeath && p.style === "pace") score += 12 + p.clt * 0.2;
    if (!isNewBall && p.style === "spin" && spinBonus >= 72) score += 16;
    if (bc.stamina < 45) score -= 24;
    score += Math.random() * 5;
    if (score > bestScore) { bestScore = score; bestIdx = i; }
  }
  return bestIdx;
}

function chooseAiBattingAgg(m, inn) {
  const ov = inn.balls / 6;
  const wLeft = 10 - inn.wkts;
  const striker = inn.batCard[inn.striker];
  const isCold = striker.b < 6;

  if (m.fmt === "test") {
    const lead = getTestLead(m, inn.batSide);
    if (inn.target) {
      const remOv = Math.max(1, (450 * 6 - m.totalTestBalls) / 6);
      const rrr = (inn.target - inn.runs) / remOv;
      if (wLeft <= 3) return 0;
      if (rrr > 5.0 && !isCold && wLeft >= 5) return 3;
      return isCold ? 1 : 2;
    }
    if (m.innIdx === 2 && m.day >= 4 && lead > 160 && wLeft >= 4 && !isCold) return 3;
    if (inn.ballAge < 15 || wLeft <= 3 || isCold) return 1;
    return 2;
  }

  const remOv = Math.max(0.5, (inn.maxOvers * 6 - inn.balls) / 6);
  const isDeath = remOv <= (m.fmt === "t20" ? 4 : 8);

  if (inn.target) {
    const rrr = (inn.target - inn.runs) / remOv;
    // Smart survival: never throw wickets away early even on big targets
    if (!isDeath && (wLeft <= 5 || isCold)) return rrr > 9.5 ? 2 : 1;
    if (isDeath && rrr >= 10.5 && wLeft >= 3) return 4;
    if (rrr >= 8.5 && wLeft >= 4) return 3;
    if (rrr <= 5.0 && wLeft <= 5) return 1;
    return 2;
  }

  if (m.fmt === "t20") {
    if (wLeft <= 4 && !isDeath) return 1;
    if (isDeath) return wLeft >= 4 ? 4 : 3;
    if (ov < 6) return (wLeft >= 8 && !isCold) ? 3 : 2;
    return (wLeft >= 6 && !isCold) ? 3 : 2;
  }
  if (ov >= 42) return wLeft >= 4 ? 4 : 3;
  if (ov >= 34) return wLeft >= 5 ? 3 : 2;
  if ((inn.wkts >= 3 && ov < 22) || isCold) return 1;
  return 2;
}

function chooseAiBowlingTactics(m, inn, bIdx) {
  const striker = inn.batCard[inn.striker];
  const bowler = (inn.bowlSide === "ai" ? m.aiXi : m.userXi)[bIdx];
  const ov = Math.floor(inn.balls / 6);
  const isDeath = (m.fmt === "t20" && ov >= 15) || (m.fmt === "odi" && ov >= 40);

  if (m.fmt === "test") {
    return {
      field: striker.b < 15 || inn.ballAge < 18 ? 0 : 1,
      plan: bowler.style === "spin" ? 3 : (inn.ballAge < 22 ? 0 : (Math.random() < 0.3 ? 2 : 0))
    };
  }
  if (isDeath) return { field: 2, plan: bowler.style === "spin" ? 3 : (Math.random() < 0.65 ? 1 : 3) };
  if (striker.b < 8) return { field: 0, plan: bowler.style === "spin" ? 3 : 0 };
  return { field: 1, plan: bowler.style === "spin" ? 3 : (Math.random() < 0.28 ? 2 : 0) };
}
// =========================================================================
// 4. CALIBRATED BALL-BY-BALL PHYSICS ENGINE & MILESTONE DETECTOR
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
  if (ballsFaced <= 7) return { label: "COLD", batMod: -3, wktMod: 1.16, col: "#38BDF8" };
  if (ballsFaced <= 18) return { label: "EYE IN", batMod: 1, wktMod: 1.0, col: "#CBD5E1" };
  if (ballsFaced <= 45) return { label: "SET", batMod: 4, wktMod: 0.85, col: "#34D399" };
  return { label: "DOMINANT", batMod: 7, wktMod: 0.76, col: "#FDE047" };
}

function checkTargetHit(inn) {
  return inn.target !== null && inn.runs >= inn.target;
}

function triggerRainIfDue(m, inn) {
  if (m.rainEvents >= (m.fmt === "test" ? 2 : 1)) return null;
  const baseChance = m.weather === "Overcast" ? 0.032 : 0.011;
  const ov = Math.floor(inn.balls / 6);
  if (m.fmt !== "test" && (ov < 4 || ov >= inn.maxOvers - 2)) return null;
  if (m.fmt === "test" && m.day === 1 && m.dayBalls < 120) return null;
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
    return `🌧️ RAIN DELAY! ${Math.floor(lostBalls / 6)} overs washed out — Day ${m.day} tightens!`;
  }

  const maxLoss = m.fmt === "t20" ? 4 : 10;
  const minLoss = m.fmt === "t20" ? 2 : 5;
  const remOv = Math.floor((inn.maxOvers * 6 - inn.balls) / 6);
  const lostOv = Math.min(Math.max(1, remOv - 2), minLoss + Math.floor(Math.random() * (maxLoss - minLoss + 1)));
  if (lostOv <= 0) return null;

  inn.maxOvers -= lostOv;
  m.dlsApplied = true;
  if (inn.target !== null) {
    const origOvers = TOUR_FORMATS[m.fmt].overs;
    const ratio = inn.maxOvers / origOvers;
    const wktFactor = 1 - inn.wkts * 0.018;
    const origTarget = m.innings[0].runs + 1;
    const revised = Math.max(inn.runs + 6, Math.round(origTarget * (0.38 + 0.62 * ratio) * Math.max(0.86, wktFactor)));
    inn.target = Math.min(origTarget, revised);
    return `🌧️ RAIN & DLS! Cut to ${inn.maxOvers} ov · Revised Target: ${inn.target}!`;
  }
  return `🌧️ RAIN SHOWER! Innings trimmed to ${inn.maxOvers} overs!`;
}

function simulateOver(m, agg, field, plan, bowlerIdx, isManual = true) {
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
  const milestones = [];
    let stopEarly = "";
  let wktsThisOver = 0;
  const dayWear = m.fmt === "test" ? (m.day - 1) * 14 : (m.innIdx === 1 ? 10 : 0);
  const paceFactor = (m.pitch.pace + (inn.ballAge < 15 ? 11 : 0) + (m.weather === "Overcast" ? 7 : 0)) / 100;
  const spinFactor = (m.pitch.spin + dayWear) / 100;
  const batPitch = (m.pitch.bat - dayWear * 0.45) / 100;
  const userChemMod = (m.userChem - 70) * 0.07;

  // Calibrated Aggression Curves: [runMult, wktMult, fourMult, sixMult]
  const AGG_CFG = [
    [0.58, 0.56, 0.40, 0.15], // 0 Survive
    [0.82, 0.78, 0.74, 0.42], // 1 Consolidate
    [1.00, 1.00, 1.00, 0.92], // 2 Balanced
    [1.18, 1.28, 1.20, 1.32], // 3 Attack
    [1.34, 1.65, 1.32, 1.82]  // 4 Launch
  ][clamp(agg, 0, 4)];

  const FLD_CFG = [
    [1.10, 1.20], // 0 Attacking Slips
    [1.00, 1.00], // 1 Balanced Ring
    [0.88, 0.82]  // 2 Spread
  ][clamp(field, 0, 2)];

  for (let ball = 0; ball < 6; ball++) {
    if (inn.wkts >= 10 || inn.allOut || checkTargetHit(inn)) break;
        if (m.fmt !== "test" && inn.balls >= inn.maxOvers * 6) break;
    if (m.fmt === "test" && (m.dayBalls >= 90 * 6 || m.totalTestBalls >= 450 * 6)) break;
    
    const sIdx = inn.striker;
    const sPlayer = batSquad[sIdx];
    const sCard = inn.batCard[sIdx];
    const conf = getBatterConfidence(sCard.b);

    // Tactical matchups (manual 1-over control unlocks full tactical edge; blind skipping runs neutral)
    let planRunMod = 1.0, planWktMod = 1.0;
    const tacScale = isManual ? 1.0 : 0.45;
    if (plan === 0) {
      if (inn.ballAge < 20 || paceFactor > 0.82) planWktMod *= (1 + 0.16 * tacScale);
      if (agg <= 1) planRunMod *= (1 - 0.10 * tacScale);
    } else if (plan === 1) {
      if (agg >= 3) { planRunMod *= (1 - 0.18 * tacScale); planWktMod *= (1 + 0.18 * tacScale); }
      else planRunMod *= (1 - 0.08 * tacScale);
    } else if (plan === 2) {
      if (sCard.b < 10 || sPlayer.role === "BWL") planWktMod *= (1 + 0.20 * tacScale);
      else if (batPitch > 0.82) planRunMod *= 1.12;
    } else if (plan === 3) {
      if (bPlayer.style === "spin") planWktMod *= (1 + (spinFactor - 0.65) * 0.45 * tacScale);
      if (agg === 4) planWktMod *= (1 + 0.20 * tacScale);
    }

    const stamPenalty = bCard.stamina < 45 ? (45 - bCard.stamina) * 0.25 : 0;
    let effBat = sPlayer.bat + conf.batMod + (inn.batSide === "user" ? userChemMod : 0);
    let effBwl = bPlayer.bwl - stamPenalty + (inn.bowlSide === "user" ? userChemMod : 0);

    // Auto-pilot tax: blind skipping slightly dulls user edge
    if (!isManual) {
      if (inn.batSide === "user") effBat -= 2.5;
      else effBwl -= 2.5;
    }

    if (bPlayer.style === "pace") effBwl += (paceFactor - 0.74) * 14;
    if (bPlayer.style === "spin") effBwl += (spinFactor - 0.74) * 15;
    effBat += (batPitch - 0.76) * 12;

    const isClutch = (m.fmt !== "test" && inn.balls >= (inn.maxOvers - 4) * 6) || (inn.target && inn.target - inn.runs <= 30);
    if (isClutch) {
      effBat += (sPlayer.clt - 82) * 0.16;
      effBwl += (bPlayer.clt - 82) * 0.16;
    }

        const delta = clamp((effBat - effBwl) / 22, -0.95, 0.85);
    const tailMod = sPlayer.bat < 55 ? 2.1 : 1.0;
    const fmtBaseWkt = m.fmt === "test" ? 0.015 : (m.fmt === "odi" ? 0.021 : 0.038);
    const wktProb = clamp(
      fmtBaseWkt * AGG_CFG[1] * FLD_CFG[1] * conf.wktMod * planWktMod * tailMod * (1 - delta * 0.62),
      0.004,
      0.13
    );

    inn.balls += 1;
    bCard.b += 1;
    sCard.b += 1;
    inn.pBalls += 1;
    if (m.fmt === "test") {
      m.dayBalls += 1;
      m.totalTestBalls += 1;
    }

        if (wktsThisOver < 2 && Math.random() < wktProb) {
      wktsThisOver += 1;
      // WICKET & HAT-TRICK TRACKING
      inn.wkts += 1;
      bCard.w += 1;
      sCard.out = true;
      const modes = bPlayer.style === "spin"
        ? [`b ${shortName(bPlayer.name)}`, `st WK b ${shortName(bPlayer.name)}`, `lbw b ${shortName(bPlayer.name)}`, `c slip b ${shortName(bPlayer.name)}`]
        : [`b ${shortName(bPlayer.name)}`, `c WK b ${shortName(bPlayer.name)}`, `lbw b ${shortName(bPlayer.name)}`, `c deep b ${shortName(bPlayer.name)}`];
      sCard.how = modes[Math.floor(Math.random() * modes.length)];
      inn.recentBalls.push("W");
      events.push(`💥 OUT! ${shortName(sPlayer.name)} ${sCard.r}(${sCard.b}) ${sCard.how}`);

      if (inn.hatBowler === bowlerIdx) inn.hatCount += 1;
      else { inn.hatBowler = bowlerIdx; inn.hatCount = 1; }

      const bowlClub = inn.bowlSide === "user" ? m.userClub : m.aiName;
      const bowlOpp = inn.bowlSide === "user" ? m.aiName : m.userClub;
      const econ = ((bCard.r / bCard.b) * 6).toFixed(2);
      const figMain = `${bCard.w}/${bCard.r} (${fmtOvers(bCard.b)} ov)`;
      const figSub = `Maidens: ${bCard.m}  ·  Econ: ${econ}`;

      if (inn.hatCount === 3) {
        events.push(`⚡ HAT-TRICK! ${bPlayer.name} (${figMain})!`);
        milestones.push({ type: "bowl", title: "HAT-TRICK!", name: bPlayer.name, main: figMain, sub: figSub, opp: bowlOpp, fmt: m.fmt.toUpperCase(), club: bowlClub });
        inn.hatCount = 0;
      } else if (bCard.w === 5 && !bCard.m5w) {
        bCard.m5w = true;
        events.push(`🔥 5-WICKET HAUL! ${bPlayer.name} (${figMain})`);
        milestones.push({ type: "bowl", title: "5-WICKET HAUL", name: bPlayer.name, main: figMain, sub: figSub, opp: bowlOpp, fmt: m.fmt.toUpperCase(), club: bowlClub });
      } else if (bCard.w === 3 && !bCard.m3w && m.fmt !== "test" && inn.bowlSide === "user") {
        bCard.m3w = true;
        events.push(`🔥 3-WICKET HAUL! ${bPlayer.name} (${figMain})`);
        milestones.push({ type: "bowl", title: "3-WICKET HAUL", name: bPlayer.name, main: figMain, sub: figSub, opp: bowlOpp, fmt: m.fmt.toUpperCase(), club: bowlClub });
      }

      inn.pRuns = 0;
      inn.pBalls = 0;
      if (inn.wkts >= 10) {
        inn.allOut = true;
        stopEarly = "ALL OUT!";
        break;
      } else {
        inn.striker = inn.nextBat;
        inn.nextBat += 1;
        stopEarly = `Wicket fell (${shortName(sPlayer.name)})`;
      }
    } else {
      // Reset hat-trick streak on non-wicket ball
      if (inn.hatBowler === bowlerIdx) inn.hatCount = 0;

      const pSix = clamp((m.fmt === "test" ? 0.008 : m.fmt === "odi" ? 0.020 : 0.046) * AGG_CFG[3] * (1 + delta * 0.38) * (field === 2 ? 0.76 : 1), 0.002, 0.16);
      const pFour = clamp((m.fmt === "test" ? 0.068 : m.fmt === "odi" ? 0.088 : 0.115) * AGG_CFG[2] * (1 + delta * 0.30) * (field === 2 ? 0.84 : field === 0 ? 1.12 : 1), 0.02, 0.24);
      const pTwo = clamp((m.fmt === "test" ? 0.045 : m.fmt === "odi" ? 0.065 : 0.072) * AGG_CFG[0] * FLD_CFG[0] * planRunMod, 0.02, 0.14);
      const pOne = clamp((m.fmt === "test" ? 0.21 : m.fmt === "odi" ? 0.32 : 0.34) * AGG_CFG[0] * FLD_CFG[0] * planRunMod, 0.12, 0.44);

      const r2 = Math.random();
      let runs = 0;
      if (r2 < pSix) runs = 6;
      else if (r2 < pSix + pFour) runs = 4;
      else if (r2 < pSix + pFour + pTwo) runs = 2;
      else if (r2 < pSix + pFour + pTwo + pOne) runs = 1;

      inn.runs += runs;
      sCard.r += runs;
      bCard.r += runs;
      inn.pRuns += runs;
      inn.overRunsThis += runs;
      if (runs === 4) sCard.f4 += 1;
      if (runs === 6) sCard.f6 += 1;
      inn.recentBalls.push(String(runs));

      if (runs === 6 && events.length < 3) {
        events.push(`🚀 SIX! ${shortName(sPlayer.name)} launches ${shortName(bPlayer.name)}!`);
      }

      const batClub = inn.batSide === "user" ? m.userClub : m.aiName;
      const batOpp = inn.batSide === "user" ? m.aiName : m.userClub;
      const sr = ((sCard.r / sCard.b) * 100).toFixed(1);

      if (sCard.r >= 100 && !sCard.m100) {
        sCard.m100 = true;
        sCard.m50 = true;
        events.push(`💯 CENTURY! ${sPlayer.name} ${sCard.r}*(${sCard.b})`);
        milestones.push({
          type: "bat", title: "CENTURY!", name: sPlayer.name,
          main: `${sCard.r}*(${sCard.b})`, sub: `${sCard.f4}x4  ·  ${sCard.f6}x6  ·  SR ${sr}`,
          opp: batOpp, fmt: m.fmt.toUpperCase(), club: batClub
        });
        stopEarly = `${shortName(sPlayer.name)} hits 100!`;
      } else if (sCard.r >= 50 && !sCard.m50) {
        sCard.m50 = true;
        events.push(`🏏 FIFTY! ${sPlayer.name} ${sCard.r}*(${sCard.b})`);
        if (m.fmt === "t20" && inn.batSide === "user") {
          milestones.push({
            type: "bat", title: "HALF-CENTURY", name: sPlayer.name,
            main: `${sCard.r}*(${sCard.b})`, sub: `${sCard.f4}x4  ·  ${sCard.f6}x6  ·  SR ${sr}`,
            opp: batOpp, fmt: m.fmt.toUpperCase(), club: batClub
          });
        }
        stopEarly = `${shortName(sPlayer.name)} hits 50!`;
      }

      if (runs % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
      if (checkTargetHit(inn)) { stopEarly = "TARGET CHASED!"; break; }
    }
  }

  // End-of-over accounting
  if (inn.balls % 6 === 0 && inn.recentBalls.length === 6) {
    if (inn.overRunsThis === 0) bCard.m += 1;
    inn.ballAge += 1;
    inn.lastBowler = bowlerIdx;
    [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
        const drain = m.fmt === "test" ? (bPlayer.style === "pace" ? 9 : 6) : (bPlayer.style === "pace" ? 8 : 5);
    bCard.stamina = Math.max(15, bCard.stamina - drain);
    for (let i = 0; i < inn.bowlCard.length; i++) {
      if (i !== bowlerIdx) inn.bowlCard[i].stamina = Math.min(100, inn.bowlCard[i].stamina + (m.fmt === "test" ? 3 : 2));
    }
  }

  if (m.fmt === "test" && m.dayBalls >= 90 * 6 && m.totalTestBalls < 450 * 6) {
    events.push(`🌇 STUMPS DAY ${m.day}! Bowlers recover stamina overnight.`);
    m.day += 1;
    m.dayBalls = 0;
    for (const bc of inn.bowlCard) bc.stamina = Math.min(100, bc.stamina + 38);
    stopEarly = `Stumps Day ${m.day - 1}`;
  }

  if (!inn.allOut && !checkTargetHit(inn)) {
    const rainMsg = triggerRainIfDue(m, inn);
    if (rainMsg) { events.unshift(rainMsg); stopEarly = "Rain / DLS update!"; }
  }

  if (events.length) {
    m.log = [...events.slice(0, 3), ...m.log].slice(0, 8);
  } else {
    m.log = [`${fmtOvers(inn.balls)} ov: ${inn.overRunsThis} runs (${inn.recentBalls.join(" ")}) · ${shortName(bPlayer.name)}`, ...m.log].slice(0, 8);
  }

  return { stopEarly, milestones };
}

// =========================================================================
// 5. INNINGS TRANSITIONS, DECLARATIONS, FOLLOW-ON & FINALIZER
// =========================================================================
function shouldAiDeclare(m, inn) {
  if (m.fmt !== "test" || inn.batSide !== "ai" || inn.declared || inn.allOut) return false;
  if (m.innIdx === 0) return (inn.runs >= 450 && inn.wkts >= 6) || inn.runs >= 520 || (m.day >= 3 && inn.runs >= 380);
  if (m.innIdx === 1) return getTestLead(m, "ai") >= 240 && m.day >= 3;
  if (m.innIdx === 2) {
    const lead = getTestLead(m, "ai");
    const remOv = Math.floor((450 * 6 - m.totalTestBalls) / 6);
    if (lead >= 330 && remOv >= 55) return true;
    if (lead >= 250 && m.day === 5 && remOv <= 75 && remOv >= 38) return true;
  }
  return false;
}

function startTestInnings3(m, followOn) {
  const firstBat = m.innings[0].batSide, secondBat = m.innings[1].batSide;
  const nextBat = followOn ? secondBat : firstBat;
  const nextBowl = followOn ? firstBat : secondBat;
  m.innings.push(createInningsState(
    nextBat, nextBowl,
    nextBat === "user" ? m.userXi : m.aiXi,
    nextBowl === "user" ? m.userXi : m.aiXi,
    450, null
  ));
  m.innIdx = 2;
  m.phase = "live";
  m.selBowler = -1;
  m.log.unshift(followOn ? `🔥 FOLLOW-ON ENFORCED!` : `🔄 3RD INNINGS BEGINS!`);
}

function computeMvp(m) {
  const scores = new Map();
  const add = (name, side, pts, r, w) => {
    const k = `${side}:${name}`;
    const p = scores.get(k) || { name, side, pts: 0, runs: 0, wkts: 0 };
    p.pts += pts; p.runs += r; p.wkts += w;
    scores.set(k, p);
  };
  for (const inn of m.innings) {
    for (const b of inn.batCard) if (b.r > 0) add(b.name, inn.batSide, b.r * 1.15 + b.f6 * 3, b.r, 0);
    for (const bw of inn.bowlCard) if (bw.w > 0) add(bw.name, inn.bowlSide, bw.w * 26 + bw.m * 4, 0, bw.w);
  }
  const all = [...scores.values()].sort((a, b) => b.pts - a.pts);
  const top = all.find((x) => x.side === m.result?.winner) || all[0] || { name: m.userXi[0]?.name || "Captain", runs: 0, wkts: 0 };
  const parts = [];
  if (top.runs > 0) parts.push(`${top.runs} runs`);
  if (top.wkts > 0) parts.push(`${top.wkts} wkts`);
  return { name: top.name, summary: parts.join(" & ") || "Match Winner" };
}

function finalizeMatch(m, winner, margin, inningsWin = false) {
  m.phase = "finished";
  m.result = { winner, margin, inningsWin, mvp: null, coins: 0, trp: 0, bonuses: [], vaults: [], brokenRecs: [] };
  m.result.mvp = computeMvp(m);
}

function advanceInningsOrFinish(m) {
  const inn = m.innings[m.innIdx];
  const isInnOver = inn.allOut || inn.declared || checkTargetHit(inn) || (m.fmt !== "test" && inn.balls >= inn.maxOvers * 6);

  if (m.fmt === "test" && m.totalTestBalls >= 450 * 6 && !checkTargetHit(inn) && !(m.innIdx === 3 && inn.allOut)) {
    finalizeMatch(m, "draw", "Match Drawn after 5 gripping days");
    return true;
  }
  if (!isInnOver) return false;

  if (m.fmt !== "test") {
    if (m.innIdx === 0) {
            const nb = inn.bowlSide, nbl = inn.batSide, nextOv = inn.maxOvers;
                  m.innings.push(createInningsState(nb, nbl, nb === "user" ? m.userXi : m.aiXi, nbl === "user" ? m.userXi : m.aiXi, nextOv, inn.runs + 1));

      m.innIdx = 1; m.selBowler = -1;
      m.log.unshift(`🔄 INNINGS BREAK! Target: ${inn.runs + 1} in ${nextOv} ov.`);
      return true;
    }
    const target = inn.target, dls = m.dlsApplied ? " (DLS)" : "";
    if (inn.runs >= target) {
      const wl = 10 - inn.wkts;
      finalizeMatch(m, inn.batSide, `Won by ${wl} wicket${wl === 1 ? "" : "s"}${dls}`);
    } else if (inn.runs === target - 1) {
      const uClt = m.userXi.reduce((s, p) => s + p.clt, 0) / 11;
      const aClt = m.aiXi.reduce((s, p) => s + p.clt, 0) / 11;
      const uWin = Math.random() < clamp(0.5 + (uClt - aClt) * 0.015, 0.25, 0.75);
      finalizeMatch(m, uWin ? "user" : "ai", m.fmt === "t20" ? "Won via Super Over!" : "Won via Tiebreaker!");
    } else {
      const margin = (target - 1) - inn.runs;
      finalizeMatch(m, inn.bowlSide, `Won by ${margin} run${margin === 1 ? "" : "s"}${dls}`);
    }
    return true;
  }

  const { userRuns, aiRuns } = getTestTotals(m);
  if (m.innIdx === 0) {
    const nb = inn.bowlSide, nbl = inn.batSide;
    m.innings.push(createInningsState(nb, nbl, nb === "user" ? m.userXi : m.aiXi, nbl === "user" ? m.userXi : m.aiXi, 450, null));
    m.innIdx = 1; m.selBowler = -1;
    m.log.unshift(`🔄 INNINGS 2 BEGINS! Trail by ${inn.runs}.`);
    return true;
  }
  if (m.innIdx === 1) {
    const fb = m.innings[0].batSide;
    const lead = fb === "user" ? (userRuns - aiRuns) : (aiRuns - userRuns);
    if (lead >= 200) {
      if (fb === "user") { m.phase = "follow_on"; m.pauseReason = `Lead by ${lead}! Enforce Follow-On?`; return true; }
      startTestInnings3(m, lead >= 230);
      return true;
    }
    startTestInnings3(m, false);
    return true;
  }
  if (m.innIdx === 2) {
    const bat3 = inn.batSide, bowl3 = inn.bowlSide;
    const tBat = bat3 === "user" ? userRuns : aiRuns, tBwl = bowl3 === "user" ? userRuns : aiRuns;
    if (tBat < tBwl) { finalizeMatch(m, bowl3, `Won by an Innings & ${tBwl - tBat} runs`, true); return true; }
    const target = (tBat - tBwl) + 1;
    m.innings.push(createInningsState(bowl3, bat3, bowl3 === "user" ? m.userXi : m.aiXi, bat3 === "user" ? m.userXi : m.aiXi, 450, target));
    m.innIdx = 3; m.selBowler = -1;
    m.log.unshift(`🔥 4TH INNINGS CHASE! Target: ${target} (Day ${m.day}).`);
    return true;
  }
  if (inn.runs >= inn.target) {
    const wl = 10 - inn.wkts;
    finalizeMatch(m, inn.batSide, `Won by ${wl} wicket${wl === 1 ? "" : "s"}`);
  } else if (inn.runs === inn.target - 1) {
    finalizeMatch(m, "draw", "Historic Tied Test Match!");
  } else {
    finalizeMatch(m, inn.bowlSide, `Won by ${(inn.target - 1) - inn.runs} runs`);
  }
  return true;
}

// =========================================================================
// 6. REWARDS, PRESTIGE TITLE DEFENSE VAULTS & CAREER SETTLEMENT
// =========================================================================
function rollVaultCards(minOvr, maxOvr, countNeeded, ownedMaxed) {
  const all = CLUB_POOL.map((r) => unpackCard(r, 0)).filter(Boolean);
  const picks = [], used = new Set();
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
  const prestigeLvl = Number(prog.prestige?.[m.fmt] || 0);
  const isFirstClear = team.stage > curStage;

  let coins = 0, newStage = curStage, newTrophies = prog[trophyCol], newTriple = prog.triple_crown;
  const bonuses = [], vaults = [], claimed = { ...(prog.claimed || {}) };
  let pendingPick = null;

  if (winner === "draw" && m.fmt === "test") {
    coins = fmtCfg.drawCoins;
    bonuses.push(`Test Draw (+${fmtCfg.drawCoins} 🪙)`);
  } else if (winner === "user") {
          const clearCoins = prestigeLvl > 0 ? Math.round(team.coins * 0.5) : team.coins;
      const baseCoins = isFirstClear ? clearCoins : fmtCfg.repeatCoins;
    coins += baseCoins;
    bonuses.push(`${isFirstClear ? (prestigeLvl > 0 ? `S${prestigeLvl + 1} Clear` : "First-Clear") : "Repeat"} (+${baseCoins} 🪙)`);

    let has100 = false, has5W = false;
    for (const inn of m.innings) {
      if (inn.batSide === "user" && inn.batCard.some((b) => b.r >= 100)) has100 = true;
      if (inn.bowlSide === "user" && inn.bowlCard.some((b) => b.w >= 5)) has5W = true;
    }
    if (has100) { coins += fmtCfg.centuryBonus; bonuses.push(`Century (+${fmtCfg.centuryBonus} 🪙)`); }
    if (has5W) { coins += fmtCfg.fiveWktBonus; bonuses.push(`5-Wkt (+${fmtCfg.fiveWktBonus} 🪙)`); }
    if (m.dlsApplied && fmtCfg.dlsBonus) { coins += fmtCfg.dlsBonus; bonuses.push(`DLS Win (+${fmtCfg.dlsBonus} 🪙)`); }
    if (m.result.inningsWin && fmtCfg.inningsWinBonus) { coins += fmtCfg.inningsWinBonus; bonuses.push(`Innings Win (+${fmtCfg.inningsWinBonus} 🪙)`); }

    if (isFirstClear) newStage = Math.max(curStage, team.stage);
    if (isFirstClear && team.stage === fmtCfg.totalStages) newTrophies += 1;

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
        pendingPick = { title: `${fmtCfg.short} HALFWAY VAULT (${rw.minOvr}–${rw.maxOvr})`, cards: rollVaultCards(rw.minOvr, rw.maxOvr, 3, ownedMaxed) };
        vaults.push(`🎁 UNLOCKED: ${rw.label}`);
      } else {
        const hit = rollVaultCards(rw.minOvr, rw.maxOvr, 1, ownedMaxed)[0];
        const g = await grantTradeableCard(env, uid, hit.id);
        vaults.push(`🎁 HALFWAY PACK: Signed ${g.card.name} (${g.card.ovr} · Tradeable) + ${rw.coins} 🪙`);
      }
    }

    const finalKey = `${m.fmt}_final_s${prestigeLvl}`;
    if (isFirstClear && newStage >= fmtCfg.totalStages && !claimed[finalKey]) {
      claimed[finalKey] = true;
      const rw = fmtCfg.finalReward;
      const defMin = m.fmt === "t20" ? 88 : m.fmt === "odi" ? 90 : 92;
      const defMax = m.fmt === "t20" ? 94 : m.fmt === "odi" ? 95 : 97;
      const minO = prestigeLvl > 0 ? defMin : rw.minOvr;
      const maxO = prestigeLvl > 0 ? defMax : rw.maxOvr;
            const finalCoins = prestigeLvl > 0 ? Math.round(rw.coins * 0.5) : rw.coins;
      coins += finalCoins;
      pendingPick = {
        title: prestigeLvl > 0
          ? `${fmtCfg.short} TITLE DEFENSE S${prestigeLvl + 1} (${minO}–${maxO})`
          : `${fmtCfg.trophyName.toUpperCase()} CHAMPION (${minO}–${maxO})`,
        cards: rollVaultCards(minO, maxO, 3, ownedMaxed)
      };
      vaults.push(`🏆 ${prestigeLvl > 0 ? `TITLE DEFENDED (×${newTrophies})` : `TROPHY WON: ${fmtCfg.trophyName}`}! (${minO}–${maxO} 1-of-3 Tradeable Pick + ${rw.coins} 🪙)`);
    }

    const t20Done = (m.fmt === "t20" ? newTrophies : prog.t20_trophies) >= 1;
    const odiDone = (m.fmt === "odi" ? newTrophies : prog.odi_trophies) >= 1;
    const testDone = (m.fmt === "test" ? newTrophies : prog.test_trophies) >= 1;
    if (t20Done && odiDone && testDone && !claimed.triple_crown) {
      claimed.triple_crown = true;
      newTriple = 1;
      coins += TRIPLE_CROWN_REWARD.coins;
      pendingPick = { title: "👑 TRIPLE CROWN · 99 OVR GOAT PICK", cards: rollVaultCards(99, 99, 3, ownedMaxed) };
      vaults.push(`👑 TRIPLE CROWN IMMORTAL! Guaranteed Tradeable 99 OVR GOAT Pick + 5,000 🪙!`);
    }

    try { await env.DB.prepare("UPDATE club_evo_lab SET wins = wins + 1 WHERE user_id = ? AND stage IN (1, 2)").bind(uid).run(); } catch {}
  }

  const { stats, history, trpGain, brokenRecs } = await recordMatchStatsAndHistory(
    env, uid, m.userClub, prog, m, isFirstClear, prestigeLvl
  );

  if (coins > 0) {
    await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(coins, uid).run();
  }

  const nextT20 = m.fmt === "t20" ? newStage : prog.t20_stage;
  const nextOdi = m.fmt === "odi" ? newStage : prog.odi_stage;
  const nextTest = m.fmt === "test" ? newStage : prog.test_stage;
  const nextT20T = m.fmt === "t20" ? newTrophies : prog.t20_trophies;
  const nextOdiT = m.fmt === "odi" ? newTrophies : prog.odi_trophies;
  const nextTestT = m.fmt === "test" ? newTrophies : prog.test_trophies;

  await env.DB.prepare(
    `INSERT INTO club_tour_progress (
      user_id, t20_stage, odi_stage, test_stage, t20_trophies, odi_trophies, test_trophies,
      triple_crown, total_wins, total_matches, tour_points, claimed_json, stats_json, history_json, prestige_json, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      t20_stage = excluded.t20_stage, odi_stage = excluded.odi_stage, test_stage = excluded.test_stage,
      t20_trophies = excluded.t20_trophies, odi_trophies = excluded.odi_trophies, test_trophies = excluded.test_trophies,
      triple_crown = excluded.triple_crown, total_wins = excluded.total_wins, total_matches = excluded.total_matches,
      tour_points = excluded.tour_points, claimed_json = excluded.claimed_json, stats_json = excluded.stats_json,
      history_json = excluded.history_json, prestige_json = excluded.prestige_json, updated_at = excluded.updated_at`
  ).bind(
    uid, nextT20, nextOdi, nextTest, nextT20T, nextOdiT, nextTestT,
    newTriple, prog.total_wins + (winner === "user" ? 1 : 0), prog.total_matches + 1,
    prog.tour_points + trpGain, JSON.stringify(claimed), JSON.stringify(stats),
    JSON.stringify(history), JSON.stringify(prog.prestige || {}), Date.now()
  ).run();

  m.result.coins = coins;
  m.result.trp = trpGain;
  m.result.bonuses = bonuses;
  m.result.vaults = vaults;
  m.result.brokenRecs = brokenRecs;

  if (pendingPick) await savePendingPick(env, uid, pendingPick);
  await saveMatchState(env, uid, m);
  return { pendingPick };
}
// =========================================================================
// 7. VIEW BUILDERS (HUB · LADDER · PRESTIGE · PRE-MATCH · TOSS · LIVE)
// =========================================================================
function buildHubView(user, prog, activeMatch, pendingPick) {
  const uid = user.user_id;
  const totalBosses = Math.min(23, prog.t20_stage + prog.odi_stage + prog.test_stage);
  const rows = [];

  if (pendingPick?.cards?.length) {
    rows.push([{ text: "🎁 CLAIM 1-OF-3 TRADEABLE VAULT PICK!", callback_data: `tr:claim:${uid}` }]);
  }
  if (activeMatch && activeMatch.phase !== "finished") {
    const inn = activeMatch.innings[activeMatch.innIdx];
    const scoreTxt = inn ? `${inn.runs}/${inn.wkts} (${fmtOvers(inn.balls)})` : "Coin Toss";
    rows.push([{ text: `▶️ Resume ${activeMatch.fmt.toUpperCase()} vs ${activeMatch.aiShort} (${scoreTxt})`, callback_data: `tr:res:${uid}` }]);
    rows.push([{ text: "🏳️ Abandon Saved Match", callback_data: `tr:forf:${uid}` }]);
  }
  rows.push([
    { text: `⚡ T20 (${prog.t20_stage}/10)`, callback_data: `tr:fmt:${uid}:t20` },
    { text: `🌅 ODI (${prog.odi_stage}/8)`, callback_data: `tr:fmt:${uid}:odi` }
  ]);
  rows.push([{ text: `🏏 5-Day Test Championship (${prog.test_stage}/5)`, callback_data: `tr:fmt:${uid}:test` }]);
  rows.push([
    { text: "🌍 Global Top 10", callback_data: `tgb:glob:${uid}` },
    { text: "📈 Stats", callback_data: `tgb:stats:${uid}` },
    { text: "📜 History", callback_data: `tgb:hist:${uid}` }
  ]);

  const activeBanner = activeMatch && activeMatch.phase !== "finished"
    ? `⏸️ <b>SAVED MATCH:</b> <code>${activeMatch.fmt.toUpperCase()} vs ${esc(activeMatch.aiName)}</code>\n\n` : "";

  const cap =
    `🌍 <b>PRIME PITCH · PRO MANAGER WORLD TOUR</b>\n` +
    `🏟️ <b>${esc(user.club_name)}</b>  ·  🏅 <code>${prog.tour_points.toLocaleString()} TRP</code>  ·  🪙 <code>${Number(user.coins || 0).toLocaleString()}</code>\n\n` +
    `${activeBanner}` +
    `⚡ <b>T20 Tour:</b> <code>${prog.t20_stage}/10</code>${prog.t20_trophies ? ` 🏆 ×${prog.t20_trophies}` : ""}\n` +
    `🌅 <b>ODI Cup:</b> <code>${prog.odi_stage}/8</code>${prog.odi_trophies ? ` 🏆 ×${prog.odi_trophies}` : ""}\n` +
    `🏏 <b>Test Mace:</b> <code>${prog.test_stage}/5</code>${prog.test_trophies ? ` 🏏 ×${prog.test_trophies}` : ""}\n\n` +
    `👑 <b>Triple Crown (${totalBosses}/23):</b> ${prog.triple_crown ? "<b>UNLOCKED!</b>" : "Win all 3 Cups → <b>99 OVR GOAT Pick</b> + 5,000 🪙"}`;

  return { cap, kb: { inline_keyboard: rows } };
}

function buildFormatLadderView(user, prog, fmt) {
  const uid = user.user_id;
  const cfg = TOUR_FORMATS[fmt];
  const teams = getTeamsByFormat(fmt);
  const cleared = prog[`${fmt}_stage`] || 0;
  const pLvl = Number(prog.prestige?.[fmt] || 0);
  const rows = [];

  if (cleared >= cfg.totalStages) {
    rows.push([{ text: `🔄 Defend ${cfg.short} Title (Season ${pLvl + 2} · +2 OVR AI)`, callback_data: `tr:def:${uid}:${fmt}` }]);
  }
  for (let i = 0; i < teams.length; i += 2) {
    const r = [];
    for (const t of teams.slice(i, i + 2)) {
      const unlocked = t.stage <= cleared + 1;
      const done = t.stage <= cleared;
      const icon = done ? "✅" : (unlocked ? "🔥" : "🔒");
      const effOvr = Math.min(99, t.ovr + pLvl * 2);
      r.push({
        text: `${icon} #${t.stage} ${t.name} (${effOvr})`,
        callback_data: unlocked ? `tr:pre:${uid}:${t.id}` : `tr:lock:${uid}:${t.stage}`
      });
    }
    rows.push(r);
  }
  rows.push([{ text: "⬅️ Back to World Tour Hub", callback_data: `tr:hub:${uid}` }]);

  const cap =
    `${fmt === "t20" ? "⚡" : fmt === "odi" ? "🌅" : "🏏"} <b>${cfg.name}</b>  ·  <i>Season ${pLvl + 1}</i>\n` +
    `🏟️ <b>${esc(user.club_name)}</b>  ·  Progress: <b>${cleared}/${cfg.totalStages}</b>  ·  Trophies: <b>×${prog[`${fmt}_trophies`] || 0}</b>\n\n` +
    `🎁 <b>Halfway (${cfg.halfStage}/${cfg.totalStages}):</b> ${cfg.halfReward.label}\n` +
    `🏆 <b>Champion (${cfg.totalStages}/${cfg.totalStages}):</b> ${cfg.finalReward.label}\n\n` +
    `<i>${cleared >= cfg.totalStages ? "Cup won! Start a Title Defense Season for fresh TRP &amp; +2 OVR tougher bosses!" : "Infinite free retries on defeat · Pause &amp; resume anytime!"}</i>`;

  return { cap, kb: { inline_keyboard: rows } };
}

function buildPreMatchView(user, squad, team, prog) {
  const uid = user.user_id;
  const cfg = TOUR_FORMATS[team.fmt];
  const pLvl = Number(prog.prestige?.[team.fmt] || 0);
  const isFirst = team.stage > (prog[`${team.fmt}_stage`] || 0);
  const aiScaled = scaleAiSquad(team, squad.ovr, pLvl);

  const cap =
    `⚔️ <b>MATCHDAY SCOUTING · ${cfg.short} STAGE #${team.stage}${pLvl > 0 ? ` (S${pLvl + 1})` : ""}</b>\n` +
    `<b>${esc(user.club_name)}</b> (${squad.ovr} OVR · ${squad.chem} Chem)  <b>VS</b>  <b>${esc(team.name)}</b> (${aiScaled.effOvr} OVR)\n\n` +
    `🏟️ <b>Venue:</b> ${esc(team.venue)}\n` +
    `🌱 <b>Pitch:</b> ${esc(team.pitch.label)}  (Pace ${team.pitch.pace} · Spin ${team.pitch.spin} · Bat ${team.pitch.bat})\n` +
    `⚡ <b>Boss Perk:</b> <i>${esc(team.perk)}</i>\n` +
          `🪙 <b>Win Payout:</b> <b>${isFirst ? (pLvl > 0 ? Math.round(team.coins * 0.5) : team.coins) : cfg.repeatCoins} Coins</b>${isFirst ? (pLvl > 0 ? " (Defense 50%) + TRP" : " + TRP") : " (Repeat)"}`
  const kb = {
    inline_keyboard: [
      [{ text: "🪙 Walk Out for Coin Toss", callback_data: `tr:start:${uid}:${team.id}` }],
      [{ text: `⬅️ Back to ${cfg.short} Ladder`, callback_data: `tr:fmt:${uid}:${team.fmt}` }]
    ]
  };
  return { cap, kb };
}

function buildTossView(uid, m) {
  if (m.phase === "toss") {
    return {
      cap:
        `🪙 <b>OFFICIAL COIN TOSS · ${m.fmt.toUpperCase()}</b>\n` +
        `🏟️ <b>${esc(m.venue)}</b>  ·  Weather: <b>${esc(m.weather)}</b>\n` +
        `🌱 <b>Pitch:</b> ${esc(m.pitch.label)} (Pace ${m.pitch.pace} · Spin ${m.pitch.spin} · Bat ${m.pitch.bat})\n\n` +
        `<i>The referee flips the coin — make your call:</i>`,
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
      `📊 Pace <code>${m.pitch.pace}</code> · Spin <code>${m.pitch.spin}</code> · Bat <code>${m.pitch.bat}</code>\n\n` +
      `<i>Captain's Decision — bat first or bowl first?</i>`,
    kb: {
      inline_keyboard: [[
        { text: "🏏 BAT First", callback_data: `tr:elec:${uid}:bat` },
        { text: "⚾ BOWL First", callback_data: `tr:elec:${uid}:bowl` }
      ]]
    }
  };
}
function buildLiveView(uid, m) {
  if (m.phase === "follow_on") {
    const lead = getTestLead(m, "user");
    return {
      cap:
        `🔥 <b>FOLLOW-ON AVAILABLE!</b>\n\n` +
        `<b>${esc(m.userClub)}</b> hold a commanding <b>${lead}-run lead</b> on Day ${m.day}.\n\n` +
        `<i>Enforce the Follow-On or bat 3rd to rest your bowlers?</i>`,
      kb: {
        inline_keyboard: [
          [{ text: "🔥 Enforce Follow-On", callback_data: `tr:foll:${uid}:1` }],
          [{ text: "🏏 Bat 3rd Innings", callback_data: `tr:foll:${uid}:0` }]
        ]
      }
    };
  }

  const inn = m.innings[m.innIdx];
  const userBatting = inn.batSide === "user";
  const bowlSquad = userBatting ? m.aiXi : m.userXi;
  const striker = inn.batCard[inn.striker];
  const nonStriker = inn.batCard[inn.nonStriker];
  const conf = getBatterConfidence(striker.b);
  const curBIdx = inn.curBowler >= 0 ? inn.curBowler : chooseAiBowler(m, inn, inn.bowlSide);
  const curBowler = inn.bowlCard[curBIdx];

  const crr = inn.balls > 0 ? ((inn.runs / inn.balls) * 6).toFixed(2) : "0.00";
  let statusStr = "";
  if (m.fmt === "test") {
    const sess = m.dayBalls < 180 ? "Morning" : (m.dayBalls < 360 ? "Afternoon" : "Evening");
    const lead = getTestLead(m, inn.batSide);
    const leadTxt = inn.target
      ? `Need <b>${Math.max(0, inn.target - inn.runs)}</b>`
      : (m.innIdx === 0 ? "1st Inn" : (lead >= 0 ? `Lead <b>${lead}</b>` : `Trail <b>${-lead}</b>`));
    statusStr = `📅 <b>Day ${m.day} · ${sess}</b> (${fmtOvers(m.dayBalls)}/90) · ${leadTxt}`;
  } else if (inn.target !== null) {
    const need = Math.max(0, inn.target - inn.runs);
    const remB = Math.max(1, inn.maxOvers * 6 - inn.balls);
    statusStr = `🎯 Need <b>${need}</b> off <b>${remB}b</b> · RRR <code>${((need / remB) * 6).toFixed(2)}</code>${m.dlsApplied ? " (DLS)" : ""}`;
  } else {
    statusStr = `📊 CRR <code>${crr}</code> · Ball Age <code>${inn.ballAge} ov</code>${m.dlsApplied ? " (DLS)" : ""}`;
  }

    const lk = `${m.innIdx}:${inn.balls}`;
  const paceRow = m.fmt === "t20"
    ? [
        { text: "▶️ 1 Over", callback_data: `tr:play:${uid}:1:${lk}` },
        { text: "⏩ 3 Overs", callback_data: `tr:play:${uid}:3:${lk}` },
        { text: "⏩ 5 Overs", callback_data: `tr:play:${uid}:5:${lk}` },
      ]
    : [
        { text: "▶️ 1 Over", callback_data: `tr:play:${uid}:1:${lk}` },
        { text: "⏩ 5 Overs", callback_data: `tr:play:${uid}:5:${lk}` },
        { text: m.fmt === "test" ? "⏭ Session" : "⏭ Phase", callback_data: `tr:play:${uid}:99:${lk}` },
      ];

  const rows = [];
  if (userBatting) {
    const AGG = ["🧱 Survive", "🛡️ Solid", "⚖️ Bal", "⚡ Attack", "🔥 Launch"];
    rows.push([0, 1, 2].map((i) => ({ text: `${m.batAgg === i ? "✅ " : ""}${AGG[i]}`, callback_data: `tr:agg:${uid}:${i}` })));
    rows.push([3, 4].map((i) => ({ text: `${m.batAgg === i ? "✅ " : ""}${AGG[i]}`, callback_data: `tr:agg:${uid}:${i}` })));
    rows.push(paceRow);
    if (m.fmt === "test" && m.innIdx < 3 && (inn.balls >= 60 || inn.runs >= 100)) {
      rows.push([{ text: "📣 Declare Innings", callback_data: `tr:decl:${uid}` }]);
    }
  } else {
    const elig = getEligibleBowlers(m, inn, "user");
    if (m.selBowler < 0 || !elig.includes(m.selBowler)) m.selBowler = elig[0] ?? 0;
    const topB = elig.slice(0, 4);
    if (topB.length) {
      rows.push(topB.slice(0, 2).map((bi) => ({ text: `${m.selBowler === bi ? "🔥 " : ""}${shortName(bowlSquad[bi].name)} (${inn.bowlCard[bi].stamina}%)`, callback_data: `tr:bwl:${uid}:${bi}` })));
      if (topB.length > 2) rows.push(topB.slice(2, 4).map((bi) => ({ text: `${m.selBowler === bi ? "🔥 " : ""}${shortName(bowlSquad[bi].name)} (${inn.bowlCard[bi].stamina}%)`, callback_data: `tr:bwl:${uid}:${bi}` })));
    }
    const FLD = ["🦅 Attack", "⚖️ Ring", "🛡️ Spread"];
    const PLN = ["🎯 Channel", "⚡ Yorker", "🔥 Short", "🌪️ Spin"];
    rows.push([
      { text: `Field: ${FLD[m.bowlField]}`, callback_data: `tr:fld:${uid}:${(m.bowlField + 1) % 3}` },
      { text: `Plan: ${PLN[m.bowlPlan]}`, callback_data: `tr:pln:${uid}:${(m.bowlPlan + 1) % 4}` }
    ]);
    rows.push(paceRow);
    if (m.fmt === "test" && inn.ballAge >= 80) rows.push([{ text: "🔴 Take 2nd New Ball", callback_data: `tr:nb:${uid}` }]);
  }

  rows.push([
    { text: "📊 Scorecard", callback_data: `tr:sc:${uid}:${m.innIdx}` },
    { text: "⏸️ Pause & Save", callback_data: `tr:pau:${uid}` }
  ]);

  const batTeam = userBatting ? m.userClub : m.aiName;
  const bowlTeam = userBatting ? m.aiName : m.userClub;
  const icon = m.fmt === "t20" ? "⚡" : m.fmt === "odi" ? "🌅" : "🏏";
  const lastLog = m.log.slice(0, 2).map((l) => `• ${esc(l)}`).join("\n");
  const pauseNote = m.pauseReason ? `\n⚡ <b>${esc(m.pauseReason)}</b>` : "";

  const cap =
    `${icon} <b>${esc(batTeam)}</b>  <code>${inn.runs}/${inn.wkts}</code>  <i>(${fmtOvers(inn.balls)}${m.fmt !== "test" ? `/${inn.maxOvers}` : ""} ov)</i>\n` +
    `vs <b>${esc(bowlTeam)}</b>  ·  ${statusStr}\n\n` +
    `🏏 <b>${esc(striker.name)}</b>  <code>${striker.r}*(${striker.b})</code>  <i>[${conf.label}]</i>\n` +
    `🏃 ${esc(shortName(nonStriker.name))}  <code>${nonStriker.r}*(${nonStriker.b})</code>  ·  P'ship <code>${inn.pRuns}(${inn.pBalls})</code>\n\n` +
    `⚾ <b>${esc(curBowler.name)}</b>  <code>${fmtOvers(curBowler.b)}-${curBowler.m}-${curBowler.r}-${curBowler.w}</code>  ·  🔋 ${curBowler.stamina}%` +
    `${pauseNote}${lastLog ? `\n\n<blockquote>${lastLog}</blockquote>` : ""}`;

  return { cap, kb: { inline_keyboard: rows } };
}

function buildScorecardView(uid, m, innIdx) {
  const idx = clamp(innIdx, 0, m.innings.length - 1);
  const inn = m.innings[idx];
  const batName = inn.batSide === "user" ? m.userClub : m.aiName;
  const bowlName = inn.bowlSide === "user" ? m.userClub : m.aiName;

  const batLines = inn.batCard
    .filter((b, i) => b.b > 0 || b.out || (m.phase !== "finished" && (i === inn.striker || i === inn.nonStriker)))
    .map((b) => {
      const sr = b.b > 0 ? Math.round((b.r / b.b) * 100) : 0;
      const st = b.out ? b.how : "not out";
      return `${esc(shortName(b.name))}: <b>${b.r}${b.out ? "" : "*"}</b>(${b.b}) · ${b.f4}×4 ${b.f6}×6 · SR ${sr} <i>(${esc(st)})</i>`;
    }).join("\n");

  const bwlLines = inn.bowlCard
    .filter((b) => b.b > 0)
    .map((b) => `${esc(shortName(b.name))}: <b>${fmtOvers(b.b)}-${b.m}-${b.r}-${b.w}</b> (Econ ${((b.r / b.b) * 6).toFixed(1)})`)
    .join("\n") || "<i>No overs bowled yet</i>";

  const tabs = m.innings.map((x, i) => ({
    text: `${i === idx ? "• " : ""}Inn ${i + 1} (${x.runs}/${x.wkts})`,
    callback_data: `tr:sc:${uid}:${i}`
  }));
  const rows = [];
  if (tabs.length > 1) rows.push(tabs.slice(0, 2));
  if (tabs.length > 2) rows.push(tabs.slice(2, 4));
  rows.push([{ text: m.phase === "finished" ? "⬅️ Back to Match Result" : "⬅️ Back to Live Pitch", callback_data: `tr:back:${uid}` }]);

  const cap =
    `📊 <b>FULL SCORECARD · INNINGS ${idx + 1}</b>\n` +
    `<b>${esc(batName)} ${inn.runs}/${inn.wkts}</b> (${fmtOvers(inn.balls)} ov${inn.declared ? " dec" : ""})\n\n` +
    `<b>🏏 Batting</b>\n<blockquote>${batLines || "Yet to bat"}</blockquote>\n` +
    `<b>⚾ ${esc(bowlName)} Bowling</b>\n<blockquote>${bwlLines}</blockquote>`;

  return { cap, kb: { inline_keyboard: rows } };
}

function buildEndView(uid, m, hasPendingPick) {
  const res = m.result;
  const winTxt = res.winner === "user"
    ? `🏆 <b>VICTORY! ${esc(m.userClub)} BEAT ${esc(m.aiName.toUpperCase())}!</b>`
    : res.winner === "draw"
      ? `🤝 <b>TEST MATCH DRAWN!</b>`
      : `💔 <b>DEFEAT · ${esc(m.aiName.toUpperCase())} WIN</b>`;

  const innSummary = m.innings.map((inn, i) => {
    const nm = inn.batSide === "user" ? m.userClub : m.aiShort;
    return `Inn ${i + 1}: <b>${esc(nm)}</b> ${inn.runs}/${inn.wkts} (${fmtOvers(inn.balls)}${inn.declared ? "d" : ""})`;
  }).join("\n");

  const trpLine = res.trp > 0 ? `  ·  🏅 <b>+${res.trp} TRP</b>` : "";
  const bonusTxt = res.bonuses?.length ? `\n🪙 <b>Earnings (${res.coins.toLocaleString()} 🪙):</b> ${res.bonuses.join(" · ")}${trpLine}` : (trpLine ? `\n${trpLine.trim()}` : "");
  const vaultTxt = res.vaults?.length ? `\n\n${res.vaults.join("\n")}` : "";
  const recTxt = res.brokenRecs?.length ? `\n\n${res.brokenRecs.join("\n")}` : "";

  const rows = [];
  if (hasPendingPick) rows.push([{ text: "🎁 CLAIM 1-OF-3 TRADEABLE VAULT PICK!", callback_data: `tr:claim:${uid}` }]);
  rows.push([
    { text: "📊 Full Match Scorecard", callback_data: `tr:sc:${uid}:0` },
    { text: "📜 Match History", callback_data: `tgb:hist:${uid}` }
  ]);
  if (res.winner !== "user") rows.push([{ text: `🔁 Retry ${m.aiName} (Free)`, callback_data: `tr:pre:${uid}:${m.teamId}` }]);
  rows.push([
    { text: `📋 ${m.fmt.toUpperCase()} Ladder`, callback_data: `tr:fmt:${uid}:${m.fmt}` },
    { text: "🌍 World Tour Hub", callback_data: `tr:hub:${uid}` }
  ]);

  const cap =
    `${winTxt}\n` +
    `📣 <b>Result:</b> ${esc(res.margin)}\n` +
    `⭐ <b>MVP:</b> <b>${esc(res.mvp?.name || "Captain")}</b> (${esc(res.mvp?.summary || "")})\n\n` +
    `<blockquote>${innSummary}</blockquote>` +
    `${bonusTxt}${vaultTxt}${recTxt}`;

  return { cap, kb: { inline_keyboard: rows } };
}

function buildPick3View(uid, clubName, pickObj) {
  const cards = (pickObj.cards || []).map((p) => ({ ...p, card: getCardById(p.id, 0) })).filter((x) => x.card);
  const lines = cards.map((x, i) => {
    const ps = getCardPlayStyles(x.card);
    return `<b>${i + 1}. ${esc(x.card.name)}</b> — <b>${x.card.ovr} OVR</b> (${x.card.role} · ${x.card.nat})${ps.length ? ` · ${ps[0].emoji} ${ps[0].short}${ps[0].suffix}` : ""}`;
  }).join("\n");

  const kbRows = cards.map((x, i) => [{ text: `✅ Claim #${i + 1}: ${x.card.name} (${x.card.ovr} ${x.card.role})`, callback_data: `tr:pick:${uid}:${i}` }]);
  const cap =
    `🏆 <b>${esc(pickObj.title || "WORLD TOUR VAULT PICK")}</b>\n` +
    `🏟️ <b>${esc(clubName)}</b> — Choose <b>1 Tradeable Star</b>:\n\n` +
    `${lines}\n\n<i>Tap below to reveal their Card 2.0 Shield!</i>`;
  return { cap, kb: { inline_keyboard: kbRows } };
}
// =========================================================================
// 8. PUBLIC COMMAND & CALLBACK HANDLERS
// =========================================================================
export async function showClubTour(env, origin, chatId, userId, firstName, replyToId = null) {
  await ensureTourSchema(env);
  const { user } = await ensureClubUser(env, userId, firstName);
  const [prog, row] = await Promise.all([getTourProgress(env, userId), getMatchRow(env, userId)]);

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
    tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption, parse_mode: "HTML", reply_markup });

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
      ? `⬆️ <b>PROMOTED</b> your copy to <b>${c.ovr} OVR</b> (Tradeable)!`
      : g.status === "upgraded"
        ? `⚡ <b>UPGRADED</b> to <b>+${g.upg} (${c.ovr} OVR)</b>!`
        : g.status === "maxed"
          ? `🪙 Already maxed — refunded <b>+${g.refund} Coins</b>!`
          : `✅ <b>SIGNED TO BENCH</b> (Tradeable on /clubmarket)!`;

    await toast(`🏆 Claimed ${c.name} (${c.ovr} OVR)!`);
    const cap = `🏆 <b>VAULT CLAIMED!</b>\n⭐ <b>${esc(c.name)}</b> (${c.ovr} OVR · ${c.role} · ${c.nat})\n${psHtml ? `${psHtml}\n` : ""}${stLine}`;
    const kb = { inline_keyboard: [[{ text: "🌍 World Tour Hub", callback_data: `tr:hub:${uid}` }, { text: "🏟️ Franchise HQ", callback_data: `hq:hub:${uid}` }]] };
    return swapMedia(`/img/clubtour?v=reveal&cid=${encodeURIComponent(c.id)}&upg=${g.upg || 0}&t=${Date.now()}`, cap, kb);
  }

  if (act === "hub") {
    const [prog, row] = await Promise.all([getTourProgress(env, uid), getMatchRow(env, uid)]);
    await toast("🌍 World Tour Hub");
    const v = buildHubView(user, prog, row.match, row.pendingPick);
    return swapMedia(`/img/clubtour?v=hub&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "lock") return toast(`Beat Stage #${Number(parts[3] || 2) - 1} first!`, true);

  if (act === "fmt") {
    const fmt = parts[3] || "t20";
    if (!TOUR_FORMATS[fmt]) return toast("Unknown format", true);
    const prog = await getTourProgress(env, uid);
    await toast(`${TOUR_FORMATS[fmt].short} World Tour`);
    const v = buildFormatLadderView(user, prog, fmt);
    return swapMedia(`/img/clubtour?v=fmt&fmt=${fmt}&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  // --- TITLE DEFENSE (PRESTIGE SEASON RESET · +2 OVR TOUGHER AI · FRESH TRP) ---
  if (act === "def") {
    const fmt = parts[3] || "t20";
    const cfg = TOUR_FORMATS[fmt];
    if (!cfg) return toast("Invalid format", true);
    const prog = await getTourProgress(env, uid);
    if ((prog[`${fmt}_stage`] || 0) < cfg.totalStages) {
      return toast(`Clear all ${cfg.totalStages} stages first to unlock Title Defense!`, true);
    }
    const nextPrestige = { ...(prog.prestige || {}), [fmt]: Number(prog.prestige?.[fmt] || 0) + 1 };
    const col = `${fmt}_stage`;
    await env.DB.prepare(
      `UPDATE club_tour_progress SET ${col} = 0, prestige_json = ?, updated_at = ? WHERE user_id = ?`
    ).bind(JSON.stringify(nextPrestige), Date.now(), uid).run();
    const updatedProg = { ...prog, [col]: 0, prestige: nextPrestige };
    await toast(`🔄 ${cfg.short} Title Defense Season ${nextPrestige[fmt] + 1} started! (+2 OVR AI)`, true);
    const v = buildFormatLadderView(user, updatedProg, fmt);
    return swapMedia(`/img/clubtour?v=fmt&fmt=${fmt}&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "pre") {
    const tid = parts[3] || "";
    const team = getTourTeamById(tid);
    if (!team) return toast("Team not found!", true);
    const [prog, row, squad] = await Promise.all([getTourProgress(env, uid), getMatchRow(env, uid), getUserXiSquad(env, uid)]);
    if (row.match && row.match.phase !== "finished") return toast(`Finish or abandon your paused ${row.match.fmt.toUpperCase()} match first!`, true);
    if (!squad.ok) return toast(`Playing XI needs 11 players! (${squad.count}/11)`, true);
    if (team.stage > (prog[`${team.fmt}_stage`] || 0) + 1) return toast("Unlock previous stage first!", true);
    await toast(`Scouting ${team.name}...`);
    const v = buildPreMatchView(user, squad, team, prog);
    return swapMedia(`/img/clubtour?v=pre&tid=${encodeURIComponent(tid)}&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "start") {
    const tid = parts[3] || "";
    const team = getTourTeamById(tid);
    if (!team) return toast("Team not found!", true);
    const [prog, row, squad] = await Promise.all([getTourProgress(env, uid), getMatchRow(env, uid), getUserXiSquad(env, uid)]);
    if (row.match && row.match.phase !== "finished") return toast("Finish or abandon your paused match first!", true);
    if (!squad.ok) return toast(`Need 11 players in XI! (${squad.count}/11)`, true);
    const m = initNewMatch(user, squad, team, Number(prog.prestige?.[team.fmt] || 0));
    await saveMatchState(env, uid, m);
    await toast("🪙 Walking out for the Coin Toss!");
    const v = buildTossView(uid, m);
    return swapMedia(`/img/clubtour?v=toss&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "forf") {
    await toast("Confirm abandon?");
    return editCap(
      `⚠️ <b>ABANDON PAUSED MATCH?</b>\n<i>Current live match will be cleared (your Tour clears, Trophies &amp; Coins stay safe).</i>`,
      { inline_keyboard: [[{ text: "🏳️ Yes, Abandon", callback_data: `tr:forfok:${uid}` }], [{ text: "⬅️ Keep Match", callback_data: `tr:hub:${uid}` }]] }
    );
  }

  if (act === "forfok") {
    await saveMatchState(env, uid, null);
    const [prog, row] = await Promise.all([getTourProgress(env, uid), getMatchRow(env, uid)]);
    await toast("Match abandoned");
    const v = buildHubView(user, prog, null, row.pendingPick);
    return swapMedia(`/img/clubtour?v=hub&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }
    // --- LOAD ACTIVE MATCH FOR ALL IN-MATCH ACTIONS ---
  const { match: m, pendingPick } = await getMatchRow(env, uid);
  if (!m) return toast("No active match found — open /clubtour!", true);

  const postPermanentEnd = async () => {
    const { pendingPick: np } = await settleCompletedMatch(env, uid, m);
    await toast(m.result.winner === "user" ? "🏆 VICTORY!" : m.result.winner === "draw" ? "🤝 TEST DRAWN!" : "💔 FULL TIME");
    await tg(env, "editMessageReplyMarkup", {
      chat_id: chatId, message_id: msgId, reply_markup: { inline_keyboard: [] }
    }).catch(() => {});
    const v = buildEndView(uid, m, Boolean(np));
    const png = cardPngUrl(origin, `/img/clubtour?v=end&user=${encodeURIComponent(uid)}&t=${Date.now()}`);
    return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, msgId);
  };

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
    const aiBat = m.fmt === "test"
      ? !(m.pitch.pace >= 90 && m.weather === "Overcast")
      : m.fmt === "t20"
        ? (m.pitch.spin >= 84 || Math.random() < 0.35)
        : (!(m.weather === "Overcast" && m.pitch.pace >= 85) && Math.random() < 0.62);
    m.tossDecision = aiBat ? "bat" : "bowl";
    const batSide = aiBat ? "ai" : "user", bowlSide = aiBat ? "user" : "ai";
    m.innings = [createInningsState(batSide, bowlSide, batSide === "user" ? m.userXi : m.aiXi, bowlSide === "user" ? m.userXi : m.aiXi, TOUR_FORMATS[m.fmt].overs, null)];
    m.innIdx = 0;
    m.phase = "live";
    m.log = [`🪙 ${m.aiName} won toss & chose to ${aiBat ? "BAT" : "BOWL"} first (${m.weather}).`];
    await saveMatchState(env, uid, m);
    await toast(`${m.aiShort} won toss & chose to ${aiBat ? "BAT" : "BOWL"}!`);
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "elec") {
    if (m.phase !== "toss_won") return toast("Already started!", true);
    const userBat = parts[3] === "bat";
    const batSide = userBat ? "user" : "ai", bowlSide = userBat ? "ai" : "user";
    m.tossDecision = userBat ? "bat" : "bowl";
    m.innings = [createInningsState(batSide, bowlSide, batSide === "user" ? m.userXi : m.aiXi, bowlSide === "user" ? m.userXi : m.aiXi, TOUR_FORMATS[m.fmt].overs, null)];
    m.innIdx = 0;
    m.phase = "live";
    m.log = [`🪙 ${m.userClub} won toss & elected to ${userBat ? "BAT" : "BOWL"} first!`];
    await saveMatchState(env, uid, m);
    await toast(`🏏 Match Live! You chose to ${userBat ? "BAT" : "BOWL"}.`);
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "agg") { m.batAgg = clamp(parseInt(parts[3] || "2", 10), 0, 4); m.pauseReason = ""; await saveMatchState(env, uid, m); await toast("Batting gear updated"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }
  if (act === "bwl") { m.selBowler = parseInt(parts[3] || "0", 10); m.pauseReason = ""; await saveMatchState(env, uid, m); await toast("Bowler selected"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }
  if (act === "fld") { m.bowlField = clamp(parseInt(parts[3] || "1", 10), 0, 2); await saveMatchState(env, uid, m); await toast("Field updated"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }
  if (act === "pln") { m.bowlPlan = clamp(parseInt(parts[3] || "0", 10), 0, 3); await saveMatchState(env, uid, m); await toast("Plan updated"); const v = buildLiveView(uid, m); return editCap(v.cap, v.kb); }

  if (act === "sc") {
    await toast("📊 Full Scorecard");
    const v = buildScorecardView(uid, m, parseInt(parts[3] || "0", 10));
    return editCap(v.cap, v.kb);
  }
  if (act === "back") {
    await toast(m.phase === "finished" ? "Match Result" : "Live Pitch");
    const v = m.phase === "finished" ? buildEndView(uid, m, Boolean(pendingPick?.cards?.length)) : buildLiveView(uid, m);
    return editCap(v.cap, v.kb);
  }

  if (act === "nb") {
    const inn = m.innings[m.innIdx];
    if (m.fmt === "test" && inn && inn.ballAge >= 80) {
      inn.ballAge = 0; inn.newBallsTaken += 1;
      m.log.unshift("🔴 NEW BALL TAKEN! Fresh seam movement restored.");
      await saveMatchState(env, uid, m);
      await toast("🔴 2nd New Ball taken!");
      const v = buildLiveView(uid, m);
      return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
    }
    return toast("Available after 80 overs!", true);
  }

  if (act === "decl") {
    const inn = m.innings[m.innIdx];
    if (m.fmt !== "test" || !inn || inn.batSide !== "user" || m.innIdx >= 3) return toast("Cannot declare right now!", true);
    inn.declared = true;
    m.log.unshift(`📣 ${m.userClub} DECLARED at ${inn.runs}/${inn.wkts} (${fmtOvers(inn.balls)} ov)!`);
    advanceInningsOrFinish(m);
    if (m.phase === "finished") return postPermanentEnd();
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

      if (act === "play") { try {
    if (m.phase !== "live") return toast("Match is not live!", true);
    const paceReq = parseInt(parts[3] || "1", 10);
    const inn = m.innings[m.innIdx];
        const expInn = parts[4] !== undefined ? parseInt(parts[4], 10) : null;
    const expBalls = parts[5] !== undefined ? parseInt(parts[5], 10) : null;
    if (expInn !== null && (m.innIdx !== expInn || inn.balls !== expBalls)) {
      return toast("⏳ Already simulated!", false);
    }
    let oversToRun = paceReq;
    if (paceReq >= 99) {
      if (m.fmt === "test") {
        const endB = m.dayBalls < 180 ? 180 : (m.dayBalls < 360 ? 360 : 540);
        oversToRun = Math.max(1, Math.ceil((endB - m.dayBalls) / 6));
      } else {
        const ov = Math.floor(inn.balls / 6);
        const mark = ov < 10 ? 10 : (ov < 40 ? 40 : inn.maxOvers);
        oversToRun = Math.max(1, mark - ov);
      }
    }

    const isManual = oversToRun === 1;
    m.pauseReason = "";
    let wktsInBurst = 0;
    const firedMilestones = [];

    for (let step = 0; step < oversToRun; step++) {
      const curInn = m.innings[m.innIdx];
      if (shouldAiDeclare(m, curInn)) {
        curInn.declared = true;
        m.log.unshift(`📣 ${m.aiName} DECLARED at ${curInn.runs}/${curInn.wkts}!`);
        advanceInningsOrFinish(m);
        m.pauseReason = `${m.aiShort} declared!`;
        break;
      }
      let agg, field, plan, bIdx;
      if (curInn.batSide === "user") {
        agg = m.batAgg;
        bIdx = chooseAiBowler(m, curInn, "ai");
        ({ field, plan } = chooseAiBowlingTactics(m, curInn, bIdx));
      } else {
        agg = chooseAiBattingAgg(m, curInn);
        const elig = getEligibleBowlers(m, curInn, "user");
        bIdx = (step === 0 && elig.includes(m.selBowler)) ? m.selBowler : chooseAiBowler(m, curInn, "user");
        field = m.bowlField;
        plan = m.bowlPlan;
      }

      const wBefore = curInn.wkts;
      const { stopEarly, milestones } = simulateOver(m, agg, field, plan, bIdx, isManual);
      if (milestones?.length) firedMilestones.push(...milestones);
      wktsInBurst += (curInn.wkts - wBefore);

      if (advanceInningsOrFinish(m)) {
        if (m.phase === "live") m.pauseReason = "Innings Break!";
        break;
      }
      if (oversToRun > 1 && (stopEarly || milestones?.length)) {
        const isClutchEnd = m.fmt !== "test" && curInn.target !== null && (curInn.maxOvers * 6 - curInn.balls) <= 18;
        if (milestones?.length || wktsInBurst >= 1 || /Rain|Stumps|TARGET|ALL OUT/i.test(stopEarly) || isClutchEnd) {
          m.pauseReason = milestones?.length ? `${milestones[0].title}: ${milestones[0].name}!` : (isClutchEnd ? "Final 3 Overs — Thriller!" : stopEarly);
          break;
        }
      }
    }

    // Fire separate Milestone Broadcast Photo Cards (mom_milestone.jpg) in chat!
    for (const ml of firedMilestones.slice(0, 2)) {
      await sendMilestoneBroadcast(env, origin, chatId, msgId, ml).catch(() => {});
    }

    if (m.phase === "live") {
      const nextInn = m.innings[m.innIdx];
      if (nextInn.bowlSide === "user") {
        const elig = getEligibleBowlers(m, nextInn, "user");
        if (!elig.includes(m.selBowler)) m.selBowler = elig[0] ?? 0;
      }
    }
    if (m.phase === "finished") return postPermanentEnd();

    await saveMatchState(env, uid, m);
    await toast(m.pauseReason || `Simulated ${oversToRun > 1 ? "spell" : "over"}!`);
    const v = buildLiveView(uid, m);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
      } catch (e) { return toast(String(e.stack || e.message).slice(0, 190), true); }
  }

  return toast("Done");
}
// =========================================================================
// 9. AAA BROADCAST SVG RENDERER (1280 x 720 · MOBILE-FIRST)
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
    const rrr = need / remOv;
    const par = m.fmt === "t20" ? 8.8 : 5.8;
    const batAdv = clamp(55 + (par - rrr) * 6.5 - inn.wkts * 4.5, 5, 95);
    return Math.round(inn.batSide === "user" ? batAdv : 100 - batAdv);
  }
  const lead = getTestLead(m, "user");
  return Math.round(clamp(50 + lead * 0.14, 12, 88));
}

export async function renderClubTourSvg(env, sp) {
  await ensureTourSchema(env);
  const v = sp.get("v") || "hub";
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  // --- 1. DIRECT CARD 2.0 SHIELD REVEAL ---
  if (v === "reveal") {
    const cid = sp.get("cid") || "";
    const upg = parseInt(sp.get("upg") || "0", 10);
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

  // --- 2. 1-OF-3 TRADEABLE VAULT PICK BOARD (960 x 560) ---
  if (v === "pick" && row.pendingPick?.cards?.length) {
    const items = row.pendingPick.cards.slice(0, 3).map((p) => getCardById(p.id, 0)).filter(Boolean);
    const photos = await Promise.all(items.map((c) => fetchPlayerPhoto(c.name).catch(() => null)));
    let defs = "", cardsSvg = "";
    const cw = 278, ch = 390;

    items.forEach((c, i) => {
      const t = getCardTheme(c.ovr, false);
      const pss = getCardPlayStyles(c);
      const x = 36 + i * (cw + 27), y = 132;
      defs += `<clipPath id="tp${i}"><rect x="0" y="0" width="${cw}" height="${ch}" rx="18"/></clipPath>`;
      const imgEl = photos[i]
        ? `<image href="${photos[i]}" x="0" y="0" width="${cw}" height="268" preserveAspectRatio="xMidYMin slice"/>`
        : `<rect width="${cw}" height="268" fill="${t.bg2}"/><text x="${cw / 2}" y="152" text-anchor="middle" font-family="${FONT}" font-size="46" font-weight="900" fill="${t.accent}">${esc(initialsOf(c.name))}</text>`;

      cardsSvg += `
        <g transform="translate(${x},${y})">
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

  // --- 3. WORLD TOUR MAIN HUB (1280 x 720) ---
  if (v === "hub") {
    const bgUri = await fetchGitHubAsset("assets/tour/hub_main.jpg");
    const totalBosses = Math.min(23, prog.t20_stage + prog.odi_stage + prog.test_stage);
    const active = row.match && row.match.phase !== "finished" ? row.match : null;
    const cards = [
      { k: "T20 WORLD TOUR", sub: `SEASON ${(prog.prestige?.t20 || 0) + 1} · 10 TEAMS`, st: prog.t20_stage, mx: 10, tr: prog.t20_trophies, col: "#38BDF8", boss: "ALL-TIME T20 XI (99)" },
      { k: "ODI WORLD CUP", sub: `SEASON ${(prog.prestige?.odi || 0) + 1} · 8 TEAMS`, st: prog.odi_stage, mx: 8, tr: prog.odi_trophies, col: "#FBBF24", boss: "ALL-TIME ODI XI (99)" },
      { k: "TEST CHAMPIONSHIP", sub: `SEASON ${(prog.prestige?.test || 0) + 1} · 5 LEGENDS`, st: prog.test_stage, mx: 5, tr: prog.test_trophies, col: "#34D399", boss: "TEST GOAT XI (99)" }
    ];

    const fmtCardsSvg = cards.map((c, i) => {
      const x = 52 + i * 398, fillW = Math.round((332 * Math.min(c.st, c.mx)) / c.mx);
      return `
        <g>
          <rect x="${x}" y="220" width="380" height="330" rx="22" fill="#070B14" fill-opacity="0.88" stroke="${c.col}" stroke-opacity="${c.tr ? 0.9 : 0.45}" stroke-width="${c.tr ? 2.4 : 1.6}"/>
          <rect x="${x + 1}" y="221" width="378" height="6" rx="3" fill="${c.col}"/>
          <text x="${x + 24}" y="264" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="1.8" fill="${c.col}">${c.sub}</text>
          <text x="${x + 24}" y="308" font-family="${FONT}" font-size="28" font-weight="900" fill="#FFFFFF">${c.k}</text>
          <rect x="${x + 24}" y="330" width="332" height="74" rx="14" fill="#0D1424" stroke="#1E293B"/>
          <text x="${x + 42}" y="358" font-family="${FONT}" font-size="11.5" font-weight="800" fill="#94A3B8">FINAL BOSS</text>
          <text x="${x + 42}" y="388" font-family="${FONT}" font-size="18" font-weight="900" fill="#FDE047">${c.boss}</text>
          <text x="${x + 24}" y="446" font-family="${FONT}" font-size="15" font-weight="900" fill="#E2E8F0">PROGRESS: ${c.st}/${c.mx} STAGES</text>
          <rect x="${x + 24}" y="460" width="332" height="12" rx="6" fill="#1E293B"/>
          <rect x="${x + 24}" y="460" width="${fillW}" height="12" rx="6" fill="${c.col}"/>
          <text x="${x + 190}" y="518" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" letter-spacing="1.4" fill="${c.tr ? "#FDE047" : c.col}">${c.tr ? `TROPHY WON  ×${c.tr}` : "SELECT FORMAT BELOW"}</text>
        </g>`;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.72"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="#D4AF37" stroke-opacity="0.45" stroke-width="1.8"/>
      <text x="52" y="76" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="3.5" fill="#FDE047">PRIME PITCH  ·  GLOBAL WORLD TOUR</text>
      <text x="52" y="132" font-family="${FONT}" font-size="48" font-weight="900" fill="#FFFFFF">WORLD TOUR CHAMPIONSHIP</text>
      <text x="52" y="168" font-family="${FONT}" font-size="17" font-weight="700" fill="#CBD5E1">${esc(clubName)}  ·  ${prog.tour_points.toLocaleString()} TRP  ·  TITLE DEFENSE  ·  GLOBAL BOARD</text>

      <rect x="920" y="54" width="308" height="96" rx="18" fill="#0A101D" fill-opacity="0.92" stroke="${active ? "#38BDF8" : "#FDE047"}" stroke-width="1.8"/>
      <text x="1074" y="88" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="900" letter-spacing="1.6" fill="${active ? "#38BDF8" : "#94A3B8"}">${active ? "MATCH PAUSED IN PROGRESS" : "GLOBAL RATING (TRP)"}</text>
      <text x="1074" y="128" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="900" fill="#FFFFFF">${active ? `${active.fmt.toUpperCase()} vs ${esc(active.aiShort)}` : `${prog.tour_points.toLocaleString()} TRP`}</text>

      ${fmtCardsSvg}

      <rect x="52" y="582" width="1176" height="86" rx="18" fill="#080D18" fill-opacity="0.92" stroke="#FDE047" stroke-opacity="0.5"/>
      <text x="640" y="618" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="1.4" fill="#FDE047">${prog.triple_crown ? "TRIPLE CROWN CHAMPION · DEFEND TITLES TO CLIMB THE GLOBAL TRP BOARD" : `WIN ALL 3 CUPS (${totalBosses}/23) FOR GUARANTEED TRADEABLE 99 OVR GOAT PICK + 5,000 COINS`}</text>
      <text x="640" y="648" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="700" fill="#94A3B8">ALL VAULT CARDS TRADEABLE  ·  INFINITE STAGE RETRIES  ·  PERMANENT CAREER STATS &amp; PROOF</text>
    </svg>`;
  }
    // --- 4. FORMAT LADDER SCREEN (1280 x 720) ---
  if (v === "fmt") {
    const fmt = sp.get("fmt") || "t20";
    const cfg = TOUR_FORMATS[fmt] || TOUR_FORMATS.t20;
    const teams = getTeamsByFormat(fmt);
    const cleared = prog[`${fmt}_stage`] || 0;
    const pLvl = Number(prog.prestige?.[fmt] || 0);
    const bgUri = await fetchGitHubAsset(cfg.bg);

    const cols = teams.length <= 5 ? 5 : (teams.length <= 8 ? 4 : 5);
    const cardW = cols === 4 ? 280 : 222;
    const gap = cols === 4 ? 18 : 16;
    const startX = Math.round((1280 - (cols * cardW + (cols - 1) * gap)) / 2);

    const tiles = teams.map((t, i) => {
      const col = i % cols, rIdx = Math.floor(i / cols);
      const x = startX + col * (cardW + gap);
      const y = teams.length <= 5 ? 250 : 196 + rIdx * 212;
      const h = teams.length <= 5 ? 290 : 192;
      const done = t.stage <= cleared, cur = t.stage === cleared + 1;
      const stCol = done ? "#34D399" : (cur ? "#FDE047" : "#334155");
      const effOvr = Math.min(99, t.ovr + pLvl * 2);
      return `
        <g opacity="${done || cur ? 1 : 0.62}">
          <rect x="${x}" y="${y}" width="${cardW}" height="${h}" rx="18" fill="#070B14" fill-opacity="0.90" stroke="${stCol}" stroke-width="${cur ? 2.6 : 1.5}"/>
          <rect x="${x + 1}" y="${y + 1}" width="${cardW - 2}" height="5" rx="3" fill="${t.color}"/>
          <text x="${x + 18}" y="${y + 34}" font-family="${FONT}" font-size="12.5" font-weight="900" fill="${stCol}">STAGE #${t.stage} · ${done ? "CLEARED" : cur ? "NEXT BOSS" : "LOCKED"}</text>
          <text x="${x + 18}" y="${y + 72}" font-family="${FONT}" font-size="${t.name.length > 15 ? 17 : 20}" font-weight="900" fill="#FFFFFF">${esc(t.name.toUpperCase().slice(0, 18))}</text>
          <text x="${x + 18}" y="${y + 102}" font-family="${FONT}" font-size="13" font-weight="800" fill="#94A3B8">${esc(t.pitch.label)}</text>
          <rect x="${x + 18}" y="${y + h - 64}" width="78" height="44" rx="10" fill="#0F172A" stroke="${effOvr >= 99 ? "#FDE047" : "#334155"}"/>
          <text x="${x + 57}" y="${y + h - 35}" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="${effOvr >= 99 ? "#FDE047" : "#FFFFFF"}">${effOvr}</text>
          <text x="${x + 110}" y="${y + h - 46}" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">WIN REWARD</text>
          <text x="${x + 110}" y="${y + h - 26}" font-family="${FONT}" font-size="16" font-weight="900" fill="#FDE047">${t.coins} COINS</text>
        </g>`;
    }).join("");

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.72"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${cfg.accent}" stroke-opacity="0.5" stroke-width="1.8"/>
      <text x="52" y="72" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="3.2" fill="${cfg.accent}">WORLD TOUR LADDER  ·  SEASON ${pLvl + 1}</text>
      <text x="52" y="124" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">${cfg.name}</text>
      <rect x="960" y="50" width="268" height="82" rx="16" fill="#090F1D" fill-opacity="0.92" stroke="${cfg.accent}" stroke-width="1.5"/>
      <text x="1094" y="80" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" fill="#94A3B8">STAGES CLEARED</text>
      <text x="1094" y="116" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="${cfg.accent}">${cleared}/${cfg.totalStages}</text>
      ${tiles}
      <rect x="52" y="618" width="1176" height="58" rx="14" fill="#080D18" fill-opacity="0.92" stroke="${cfg.accent}" stroke-opacity="0.45"/>
      <text x="640" y="653" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" fill="#E2E8F0">HALFWAY (${cfg.halfStage}/${cfg.totalStages}): ${esc(cfg.halfReward.label)}   ·   FINAL: ${esc(cfg.finalReward.label)}</text>
    </svg>`;
  }

  // --- 5. PRE-MATCH SCOUTING / CUSTOM TEAM POSTER (1280 x 720) ---
  if (v === "pre") {
    const tid = sp.get("tid") || "";
    const team = getTourTeamById(tid) || getTeamsByFormat("t20")[0];
    const cfg = TOUR_FORMATS[team.fmt];
    const pLvl = Number(prog.prestige?.[team.fmt] || 0);
    const [squad, posterUri, fallbackUri] = await Promise.all([
      getUserXiSquad(env, userId),
      fetchGitHubAsset(team.img),
      fetchGitHubAsset(cfg.bg)
    ]);
    const bgUri = posterUri || fallbackUri;
    const aiScaled = scaleAiSquad(team, squad.ovr || 85, pLvl);

    const bar = (y, lbl, val, col) => `
      <text x="68" y="${y}" font-family="${FONT}" font-size="14" font-weight="900" fill="#CBD5E1">${lbl}</text>
      <text x="530" y="${y}" text-anchor="end" font-family="${FONT}" font-size="15" font-weight="900" fill="${col}">${val}/100</text>
      <rect x="68" y="${y + 10}" width="462" height="10" rx="5" fill="#1E293B"/>
      <rect x="68" y="${y + 10}" width="${Math.round(4.62 * val)}" height="10" rx="5" fill="${col}"/>`;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <defs>
        <linearGradient id="preScrim" x1="0%" y1="0%" x2="100%" y2="0%">
          <stop offset="0%" stop-color="#050811" stop-opacity="0.96"/><stop offset="48%" stop-color="#050811" stop-opacity="0.86"/>
          <stop offset="72%" stop-color="#050811" stop-opacity="0.25"/><stop offset="100%" stop-color="#050811" stop-opacity="0.08"/>
        </linearGradient>
      </defs>
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="url(#preScrim)"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${team.color}" stroke-opacity="0.65" stroke-width="2"/>

      <text x="68" y="80" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="3.2" fill="${cfg.accent}">${cfg.short} STAGE #${team.stage}${pLvl > 0 ? ` · S${pLvl + 1}` : ""}  ·  MATCHDAY PREVIEW</text>
      <text x="68" y="138" font-family="${FONT}" font-size="${team.name.length > 16 ? 38 : 46}" font-weight="900" fill="#FFFFFF">${esc(team.name.toUpperCase())}</text>
      <text x="68" y="172" font-family="${FONT}" font-size="16" font-weight="800" fill="#94A3B8">${esc(team.venue)}  ·  ${esc(team.pitch.label)}</text>

      <rect x="68" y="200" width="218" height="106" rx="16" fill="#0B1120" fill-opacity="0.92" stroke="#38BDF8" stroke-width="1.6"/>
      <text x="177" y="232" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="900" fill="#94A3B8">${esc(clubName.slice(0, 14))}</text>
      <text x="177" y="280" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="#38BDF8">${squad.ovr || 85}</text>

      <text x="299" y="264" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#FDE047">VS</text>

      <rect x="312" y="200" width="218" height="106" rx="16" fill="#0B1120" fill-opacity="0.92" stroke="${team.color}" stroke-width="1.8"/>
      <text x="421" y="232" text-anchor="middle" font-family="${FONT}" font-size="12.5" font-weight="900" fill="#94A3B8">${esc(team.short)} BOSS OVR</text>
      <text x="421" y="280" text-anchor="middle" font-family="${FONT}" font-size="40" font-weight="900" fill="${aiScaled.effOvr >= 99 ? "#FDE047" : "#FFFFFF"}">${aiScaled.effOvr}</text>

      <text x="68" y="346" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="2.2" fill="#FDE047">PITCH RADAR</text>
      ${bar(376, "PACE &amp; SEAM", team.pitch.pace, "#38BDF8")}
      ${bar(426, "SPIN &amp; GRIP", team.pitch.spin, "#A855F7")}
      ${bar(476, "BATTING TRUE", team.pitch.bat, "#34D399")}

      <rect x="68" y="528" width="462" height="122" rx="16" fill="#0A0F1D" fill-opacity="0.92" stroke="${team.color}" stroke-opacity="0.65"/>
      <text x="90" y="560" font-family="${FONT}" font-size="13" font-weight="900" letter-spacing="1.8" fill="${team.color}">OPPOSITION BOSS PERK</text>
      <text x="90" y="592" font-family="${FONT}" font-size="16" font-weight="800" fill="#FFFFFF">${esc(team.perk.slice(0, 48))}</text>
      <text x="90" y="626" font-family="${FONT}" font-size="14.5" font-weight="900" fill="#FDE047">WIN: ${pLvl > 0 ? Math.round(team.coins * 0.5) : team.coins} COINS + GLOBAL TRP + BONUSES</text>
    </svg>`;
  }

  const m = row.match;
  if (!m) return renderClubTourSvg(env, new URLSearchParams(`v=hub&user=${userId}`));

  // --- 6. PRE-MATCH COIN TOSS SCREEN (1280 x 720) ---
  if (v === "toss") {
    const bgUri = await fetchGitHubAsset("assets/tour/mom_toss.jpg");
    const won = m.phase === "toss_won";
    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.68"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="#FDE047" stroke-opacity="0.6" stroke-width="2"/>
      <text x="640" y="84" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="4" fill="#FDE047">OFFICIAL MATCH REFEREE · 50/50 COIN TOSS</text>
      <text x="640" y="142" text-anchor="middle" font-family="${FONT}" font-size="48" font-weight="900" fill="#FFFFFF">${won ? "YOU WON THE TOSS!" : "CALL HEADS OR TAILS"}</text>
      <text x="640" y="182" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="800" fill="#CBD5E1">${esc(m.venue)}  ·  ${esc(m.weather)}  ·  ${esc(m.pitch.label)}</text>

      <rect x="64" y="260" width="380" height="230" rx="22" fill="#080D19" fill-opacity="0.90" stroke="#38BDF8" stroke-width="2"/>
      <text x="254" y="314" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="2" fill="#38BDF8">YOUR FRANCHISE</text>
      <text x="254" y="368" text-anchor="middle" font-family="${FONT}" font-size="30" font-weight="900" fill="#FFFFFF">${esc(m.userClub.toUpperCase().slice(0, 16))}</text>
      <text x="254" y="424" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FDE047">${m.userOvr} OVR  ·  ${m.userChem} CHEM</text>
      <text x="254" y="462" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="800" fill="#94A3B8">LEAD: ${esc(m.userXi[0]?.name || "XI")}</text>

      <rect x="836" y="260" width="380" height="230" rx="22" fill="#080D19" fill-opacity="0.90" stroke="#F97316" stroke-width="2"/>
      <text x="1026" y="314" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="900" letter-spacing="2" fill="#FB923C">OPPOSITION BOSS</text>
      <text x="1026" y="368" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FFFFFF">${esc(m.aiName.toUpperCase().slice(0, 18))}</text>
      <text x="1026" y="424" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FDE047">${m.aiOvr} OVR  ·  ${m.fmt.toUpperCase()}</text>
      <text x="1026" y="462" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="800" fill="#94A3B8">STAR: ${esc(m.aiXi[0]?.name || "BOSS")}</text>

      <rect x="190" y="556" width="900" height="96" rx="18" fill="#080D19" fill-opacity="0.92" stroke="#FDE047" stroke-opacity="0.5"/>
      <text x="640" y="596" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="900" fill="#FFFFFF">PITCH REPORT: PACE ${m.pitch.pace}  ·  SPIN ${m.pitch.spin}  ·  BATTING ${m.pitch.bat}</text>
      <text x="640" y="628" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="800" fill="#FDE047">${won ? "CHOOSE TO BAT FIRST OR BOWL FIRST BELOW" : "AI CAPTAIN ANALYZES PITCH &amp; WEATHER IF IT WINS"}</text>
    </svg>`;
  }
    // --- 7. FULL-TIME BROADCAST SCREEN + TOP PERFORMERS (1280 x 720) ---
  if (v === "end" && m.result) {
    const win = m.result.winner === "user";
    const [bgUri, mvpPhoto] = await Promise.all([
      fetchGitHubAsset(win ? "assets/tour/mom_victory.jpg" : "assets/tour/mom_defeat.jpg"),
      m.result.mvp?.name ? fetchPlayerPhoto(m.result.mvp.name).catch(() => null) : Promise.resolve(null)
    ]);
    const accent = win ? "#FDE047" : (m.result.winner === "draw" ? "#38BDF8" : "#F87171");
    const headline = win ? "CHAMPIONSHIP VICTORY" : (m.result.winner === "draw" ? "5-DAY TEST DRAWN" : "FULL TIME · DEFEAT");

    const wide = m.innings.length <= 2;
    const boxW = wide ? 572 : 278;
    const boxGap = wide ? 24 : 18;
    const innBoxes = m.innings.map((inn, i) => {
      const bx = 56 + i * (boxW + boxGap);
      const nm = inn.batSide === "user" ? m.userClub : m.aiShort;
      return `
        <rect x="${bx}" y="206" width="${boxW}" height="92" rx="16" fill="#080D19" fill-opacity="0.92" stroke="${inn.batSide === "user" ? "#38BDF8" : "#F97316"}" stroke-width="1.8"/>
        <text x="${bx + 22}" y="238" font-family="${FONT}" font-size="14" font-weight="900" fill="#94A3B8">INN ${i + 1} · ${esc(nm.toUpperCase().slice(0, 15))}</text>
        <text x="${bx + 22}" y="280" font-family="${FONT}" font-size="32" font-weight="900" fill="#FFFFFF">${inn.runs}/${inn.wkts} <tspan font-size="19" fill="#94A3B8">(${fmtOvers(inn.balls)}${inn.declared ? "d" : ""})</tspan></text>`;
    }).join("");

    const allBat = [], allBwl = [];
    for (const inn of m.innings) {
      for (const b of inn.batCard) if (b.r > 0) allBat.push(b);
      for (const bw of inn.bowlCard) if (bw.w > 0 || bw.b >= 6) allBwl.push(bw);
    }
    const topBat = allBat.sort((a, b) => b.r - a.r || a.b - b.b).slice(0, 2);
    const topBwl = allBwl.sort((a, b) => b.w - a.w || a.r - b.r).slice(0, 2);
    const batRows = topBat.map((b, i) => `<text x="742" y="${418 + i * 38}" font-family="${FONT}" font-size="21" font-weight="900" fill="#FFFFFF">${esc(shortName(b.name))} <tspan fill="#FDE047">${b.r}${b.out ? "" : "*"}(${b.b})</tspan></text>`).join("");
    const bwlRows = topBwl.map((b, i) => `<text x="742" y="${540 + i * 38}" font-family="${FONT}" font-size="21" font-weight="900" fill="#FFFFFF">${esc(shortName(b.name))} <tspan fill="#38BDF8">${b.w}/${b.r} (${fmtOvers(b.b)})</tspan></text>`).join("");
    const payoutTxt = m.result.coins > 0
      ? `+${m.result.coins.toLocaleString()} COINS${m.result.trp ? `  ·  +${m.result.trp} TRP` : ""}`
      : "FREE RETRY — ADJUST TACTICS";

    return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
      <defs><clipPath id="mvpClip"><rect x="78" y="346" width="196" height="248" rx="18"/></clipPath></defs>
      <rect width="1280" height="720" fill="#060911"/>
      ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
      <rect width="1280" height="720" fill="#050811" fill-opacity="0.72"/>
      <rect x="20" y="20" width="1240" height="680" rx="26" fill="none" stroke="${accent}" stroke-width="2.4"/>

      <text x="640" y="72" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="3.5" fill="${accent}">${m.fmt.toUpperCase()} WORLD TOUR  ·  STAGE #${m.stage}</text>
      <text x="640" y="132" text-anchor="middle" font-family="${FONT}" font-size="52" font-weight="900" fill="#FFFFFF">${headline}</text>
      <text x="640" y="176" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="900" fill="${accent}">${esc(m.result.margin.toUpperCase())}</text>

      ${innBoxes}

      <rect x="56" y="324" width="1168" height="334" rx="22" fill="#070B14" fill-opacity="0.93" stroke="${accent}" stroke-opacity="0.6" stroke-width="1.8"/>
      <g clip-path="url(#mvpClip)">
        ${mvpPhoto
          ? `<image href="${mvpPhoto}" x="78" y="346" width="196" height="248" preserveAspectRatio="xMidYMin slice"/>`
          : `<rect x="78" y="346" width="196" height="248" fill="#0F172A"/><text x="176" y="492" text-anchor="middle" font-family="${FONT}" font-size="58" font-weight="900" fill="${accent}">${esc(initialsOf(m.result.mvp?.name))}</text>`}
      </g>
      <text x="304" y="382" font-family="${FONT}" font-size="15" font-weight="900" letter-spacing="2.2" fill="#FDE047">PLAYER OF THE MATCH</text>
      <text x="304" y="434" font-family="${FONT}" font-size="34" font-weight="900" fill="#FFFFFF">${esc((m.result.mvp?.name || "CAPTAIN").toUpperCase().slice(0, 17))}</text>
      <text x="304" y="476" font-family="${FONT}" font-size="24" font-weight="800" fill="#CBD5E1">${esc(m.result.mvp?.summary || "")}</text>
      <rect x="304" y="520" width="386" height="68" rx="14" fill="#0D1424" stroke="${accent}" stroke-opacity="0.5"/>
      <text x="497" y="563" text-anchor="middle" font-family="${FONT}" font-size="21" font-weight="900" fill="${accent}">${esc(payoutTxt)}</text>

      <line x1="714" y1="348" x2="714" y2="634" stroke="#1E293B" stroke-width="2"/>
      <text x="742" y="380" font-family="${FONT}" font-size="15" font-weight="900" letter-spacing="2" fill="#FDE047">TOP BATTERS</text>
      ${batRows}
      <text x="742" y="502" font-family="${FONT}" font-size="15" font-weight="900" letter-spacing="2" fill="#38BDF8">TOP BOWLERS</text>
      ${bwlRows}
    </svg>`;
  }

  // --- 8. LIVE BROADCAST MATCHBOARD (1280 x 720 · MOBILE-FIRST) ---
  const inn = m.innings[m.innIdx];
  const bowlSquad = inn.bowlSide === "user" ? m.userXi : m.aiXi;
  const striker = inn.batCard[inn.striker];
  const nonStriker = inn.batCard[inn.nonStriker];
  const conf = getBatterConfidence(striker.b);
  const curBIdx = inn.curBowler >= 0 ? inn.curBowler : chooseAiBowler(m, inn, inn.bowlSide);
  const bowler = inn.bowlCard[curBIdx];
  const bPlayer = bowlSquad[curBIdx];

  const [bgUri, strikerPhoto, bowlerPhoto] = await Promise.all([
    fetchGitHubAsset(selectLiveBackdropPath(m, inn)),
    fetchPlayerPhoto(striker.name).catch(() => null),
    fetchPlayerPhoto(bowler.name).catch(() => null)
  ]);

  const batTeamName = (inn.batSide === "user" ? m.userClub : m.aiName).toUpperCase().slice(0, 15);
  const bowlTeamName = (inn.bowlSide === "user" ? m.userClub : m.aiName).toUpperCase().slice(0, 15);
  const crr = inn.balls > 0 ? ((inn.runs / inn.balls) * 6).toFixed(2) : "0.00";
  const sr = striker.b > 0 ? Math.round((striker.r / striker.b) * 100) : 0;
  const bEcon = bowler.b > 0 ? ((bowler.r / bowler.b) * 6).toFixed(1) : "0.0";
  const winProb = estimateWinProb(m, inn);

  let topRightMain = `CRR ${crr}`, topRightSub = `BALL AGE ${inn.ballAge} OV`;
  if (m.fmt === "test") {
    const sess = m.dayBalls < 180 ? "SESS 1" : (m.dayBalls < 360 ? "SESS 2" : "SESS 3");
    const lead = getTestLead(m, inn.batSide);
    topRightMain = inn.target ? `NEED ${Math.max(0, inn.target - inn.runs)}` : (m.innIdx === 0 ? `DAY ${m.day} · ${sess}` : (lead >= 0 ? `LEAD BY ${lead}` : `TRAIL BY ${-lead}`));
    topRightSub = `DAY ${m.day} · ${fmtOvers(m.dayBalls)}/90 OV`;
  } else if (inn.target !== null) {
    const need = Math.max(0, inn.target - inn.runs);
    const remB = Math.max(1, inn.maxOvers * 6 - inn.balls);
    topRightMain = `NEED ${need} (${remB}B)`;
    topRightSub = `RRR ${((need / remB) * 6).toFixed(2)}${m.dlsApplied ? " · DLS" : ""}`;
  }

  const ballsSvg = Array.from({ length: 6 }, (_, i) => {
    const val = inn.recentBalls[i] ?? "", bx = 100 + i * 74;
    const fill = val === "W" ? "#DC2626" : val === "6" ? "#D97706" : val === "4" ? "#0284C7" : val ? "#1E293B" : "#0B1120";
    const stroke = val === "W" ? "#FCA5A5" : val === "6" ? "#FDE047" : val === "4" ? "#38BDF8" : "#334155";
    return `<circle cx="${bx}" cy="640" r="28" fill="${fill}" stroke="${stroke}" stroke-width="2.4"/><text x="${bx}" y="649" text-anchor="middle" font-family="${FONT}" font-size="24" font-weight="900" fill="#FFFFFF">${esc(val || "·")}</text>`;
  }).join("");

  const sDisp = striker.name.length > 15 ? shortName(striker.name) : striker.name;
  const bDisp = bowler.name.length > 15 ? shortName(bowler.name) : bowler.name;
  const probFillW = Math.round((644 * winProb) / 100);

  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <defs>
      <clipPath id="strClip"><rect x="64" y="196" width="178" height="222" rx="16"/></clipPath>
      <clipPath id="bwlClip"><rect x="1038" y="196" width="178" height="222" rx="16"/></clipPath>
    </defs>
    <rect width="1280" height="720" fill="#060911"/>
    ${bgUri ? `<image href="${bgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice"/>` : ""}
    <rect width="1280" height="720" fill="#04070F" fill-opacity="0.54"/>

    <rect x="44" y="24" width="1192" height="124" rx="22" fill="#070B14" fill-opacity="0.93" stroke="#D4AF37" stroke-opacity="0.7" stroke-width="2"/>
    <rect x="66" y="42" width="108" height="40" rx="12" fill="${TOUR_FORMATS[m.fmt].accent}"/>
    <text x="120" y="69" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="900" fill="#050811">${m.fmt.toUpperCase()}</text>
    <text x="120" y="118" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="#94A3B8">INN ${m.innIdx + 1}</text>
    <line x1="194" y1="42" x2="194" y2="130" stroke="#1E293B" stroke-width="2"/>
    <text x="218" y="64" font-family="${FONT}" font-size="18" font-weight="900" letter-spacing="1.4" fill="#94A3B8">${esc(batTeamName)}  VS  ${esc(bowlTeamName)}</text>
    <text x="218" y="126" font-family="${FONT}" font-size="54" font-weight="900" fill="#FFFFFF">${inn.runs}/${inn.wkts}  <tspan font-size="28" fill="#38BDF8">(${fmtOvers(inn.balls)}${m.fmt !== "test" ? `/${inn.maxOvers}` : ""})</tspan></text>
    <rect x="866" y="40" width="348" height="92" rx="16" fill="#0E1526" stroke="#334155" stroke-width="1.5"/>
    <text x="1040" y="80" text-anchor="middle" font-family="${FONT}" font-size="27" font-weight="900" fill="#FDE047">${esc(topRightMain)}</text>
    <text x="1040" y="114" text-anchor="middle" font-family="${FONT}" font-size="17" font-weight="800" fill="#CBD5E1">${esc(topRightSub)}</text>

    <rect x="44" y="176" width="546" height="342" rx="22" fill="#070B14" fill-opacity="0.90" stroke="#38BDF8" stroke-opacity="0.75" stroke-width="2"/>
    <g clip-path="url(#strClip)">${strikerPhoto ? `<image href="${strikerPhoto}" x="64" y="196" width="178" height="222" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="64" y="196" width="178" height="222" fill="#0F172A"/><text x="153" y="324" text-anchor="middle" font-family="${FONT}" font-size="54" font-weight="900" fill="#38BDF8">${esc(initialsOf(striker.name))}</text>`}</g>
    <text x="262" y="222" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="1.8" fill="#38BDF8">STRIKER</text>
    <rect x="446" y="198" width="124" height="32" rx="16" fill="#0E1729" stroke="${conf.col}" stroke-width="1.6"/>
    <text x="508" y="220" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="900" fill="${conf.col}">${conf.label}</text>
    <text x="262" y="268" font-family="${FONT}" font-size="${sDisp.length > 13 ? 25 : 29}" font-weight="900" fill="#FFFFFF">${esc(sDisp.toUpperCase())}</text>
    <text x="262" y="346" font-family="${FONT}" font-size="60" font-weight="900" fill="#FDE047">${striker.r}* <tspan font-size="28" fill="#CBD5E1">(${striker.b})</tspan></text>
    <text x="262" y="394" font-family="${FONT}" font-size="20" font-weight="800" fill="#CBD5E1">4s: ${striker.f4}  ·  6s: ${striker.f6}  ·  SR ${sr}</text>
    <rect x="64" y="438" width="506" height="62" rx="14" fill="#0D1424" stroke="#1E293B"/>
    <text x="84" y="476" font-family="${FONT}" font-size="20" font-weight="900" fill="#E2E8F0">${esc(shortName(nonStriker.name))}  <tspan fill="#38BDF8">${nonStriker.r}*(${nonStriker.b})</tspan></text>
    <text x="550" y="476" text-anchor="end" font-family="${FONT}" font-size="19" font-weight="900" fill="#34D399">P'SHIP ${inn.pRuns}(${inn.pBalls})</text>

    <circle cx="640" cy="347" r="36" fill="#070B14" fill-opacity="0.95" stroke="#FDE047" stroke-width="2.6"/>
    <text x="640" y="357" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="900" fill="#FDE047">VS</text>

    <rect x="690" y="176" width="546" height="342" rx="22" fill="#070B14" fill-opacity="0.90" stroke="#F97316" stroke-opacity="0.75" stroke-width="2"/>
    <g clip-path="url(#bwlClip)">${bowlerPhoto ? `<image href="${bowlerPhoto}" x="1038" y="196" width="178" height="222" preserveAspectRatio="xMidYMin slice"/>` : `<rect x="1038" y="196" width="178" height="222" fill="#0F172A"/><text x="1127" y="324" text-anchor="middle" font-family="${FONT}" font-size="54" font-weight="900" fill="#FB923C">${esc(initialsOf(bowler.name))}</text>`}</g>
    <text x="714" y="222" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="1.8" fill="#FB923C">BOWLER · ${String(bPlayer?.style || "PACE").toUpperCase()}</text>
    <text x="714" y="268" font-family="${FONT}" font-size="${bDisp.length > 13 ? 25 : 29}" font-weight="900" fill="#FFFFFF">${esc(bDisp.toUpperCase())}</text>
    <text x="714" y="344" font-family="${FONT}" font-size="56" font-weight="900" fill="#FFFFFF">${bowler.w}/${bowler.r} <tspan font-size="26" fill="#94A3B8">(${fmtOvers(bowler.b)})</tspan></text>
    <text x="714" y="384" font-family="${FONT}" font-size="18" font-weight="800" fill="#CBD5E1">ECON ${bEcon}   ·   STAMINA ${bowler.stamina}%</text>
    <rect x="714" y="398" width="298" height="14" rx="7" fill="#1E293B"/>
    <rect x="714" y="398" width="${Math.round(2.98 * bowler.stamina)}" height="14" rx="7" fill="${bowler.stamina >= 60 ? "#34D399" : bowler.stamina >= 40 ? "#FBBF24" : "#EF4444"}"/>
    <rect x="710" y="438" width="506" height="62" rx="14" fill="#0D1424" stroke="#1E293B"/>
    <text x="963" y="476" text-anchor="middle" font-family="${FONT}" font-size="19" font-weight="900" fill="#FDE047">${esc(m.pitch.label.toUpperCase())}  ·  PACE ${m.pitch.pace} · SPIN ${m.pitch.spin}</text>

    <rect x="44" y="546" width="1192" height="148" rx="22" fill="#070B14" fill-opacity="0.94" stroke="#334155" stroke-width="1.8"/>
    <text x="72" y="586" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="2" fill="#94A3B8">THIS OVER</text>
    ${ballsSvg}
    <line x1="532" y1="568" x2="532" y2="672" stroke="#1E293B" stroke-width="2"/>
    <text x="564" y="584" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="1.8" fill="#94A3B8">LIVE WIN PROBABILITY</text>
    <text x="1208" y="584" text-anchor="end" font-family="${FONT}" font-size="16" font-weight="900" letter-spacing="1.4" fill="#FDE047">${inn.batSide === "user" ? "YOU ARE BATTING" : "YOU ARE BOWLING"}</text>
    <text x="564" y="626" font-family="${FONT}" font-size="22" font-weight="900" fill="#38BDF8">${esc(m.userClub.slice(0, 12).toUpperCase())}  ${winProb}%</text>
    <text x="1208" y="626" text-anchor="end" font-family="${FONT}" font-size="22" font-weight="900" fill="#FB923C">${100 - winProb}%  ${esc(m.aiShort)}</text>
    <rect x="564" y="642" width="644" height="22" rx="11" fill="#EA580C"/>
    <rect x="564" y="642" width="${probFillW}" height="22" rx="11" fill="#0EA5E9"/>
  </svg>`;
}
