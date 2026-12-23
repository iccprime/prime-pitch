import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { CLUB_POOL, RARITY_META, getCardById, unpackCard } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { getCardPlayStyles, calcSquadChem } from "./club_styles.js";

export const CLUB_TOUR_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_tour_prog (
    user_id TEXT PRIMARY KEY,
    cleared_stage INTEGER DEFAULT 0,
    tour_wins INTEGER DEFAULT 0,
    active_json TEXT,
    updated_at INTEGER
  )`
];

let _tourMigrated = false;
async function ensureTourSchema(env) {
  if (_tourMigrated) return;
  for (const q of CLUB_TOUR_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _tourMigrated = true;
}

// =========================================================================
// LIVE PITCH CONDITIONS
// =========================================================================
export const TOUR_PITCHES = {
  seamer:   { key: "seamer",   name: "GREEN SEAMER", emoji: "🌿", color: "#34D399", batMod: -3, paceWkt: 0.025, spinWkt: -0.005, tip: "Pace bowlers get extra seam & bounce" },
  dust:     { key: "dust",     name: "DUST BOWL",    emoji: "🏜️", color: "#F59E0B", batMod: -2, paceWkt: -0.005, spinWkt: 0.030, tip: "Spinners grip sharply in middle overs" },
  flat:     { key: "flat",     name: "FLAT DECK",    emoji: "🛣️", color: "#38BDF8", batMod: 4,  paceWkt: -0.015, spinWkt: -0.015, tip: "True bounce — batting paradise" },
  balanced: { key: "balanced", name: "BALANCED",     emoji: "⚖️", color: "#A78BFA", batMod: 0,  paceWkt: 0.005, spinWkt: 0.005,  tip: "Fair contest between bat & ball" }
};

const SPIN_RE = /warne|murali|rashid|narine|kumble|ashwin|kuldeep|chahal|zampa|jadeja|shakib|vettori|swann|bishnoi|hasaranga|tahir|saqlain|mushtaq|harbhajan|bedi|herath|lyon|maharaj|santner|axar|varun|theekshana|noor|shamsi|adil|moeen|afridi|hogg/i;
const isSpinner = (name) => SPIN_RE.test(String(name || ""));
const shortNm = (name) => {
  const p = String(name || "Player").trim().split(/\s+/);
  return p.length > 1 ? `${p[0][0]}. ${p[p.length - 1]}` : p[0];
};

// =========================================================================
// 5 ICONIC WORLD XI TOUR STAGES
// =========================================================================
const mk = (name, role, nat, ovr, bat, bwl, clutch) => ({
  id: `ai_${name.toLowerCase().replace(/[^a-z0-9]/g, "")}`,
  name, role, nat, ovr, bat, bwl, clutch, edition: "TOUR AI"
});

export const TOUR_STAGES = [
  {
    id: 1, title: "1999 PAKISTAN", subtitle: "SULTANS OF SWING", ovr: 84, pitch: "seamer",
    coins: 180, packMin: 76, packMax: 84, packName: "Tour Spark (76-84)",
    xi: [
      mk("Saeed Anwar", "BAT", "PAK", 87, 89, 15, 86),
      mk("Shahid Afridi", "AR", "PAK", 84, 83, 81, 85),
      mk("Ijaz Ahmed", "BAT", "PAK", 81, 82, 22, 80),
      mk("Inzamam-ul-Haq", "BAT", "PAK", 86, 88, 14, 87),
      mk("Yousuf Youhana", "BAT", "PAK", 84, 86, 15, 83),
      mk("Moin Khan", "WK", "PAK", 82, 81, 12, 85),
      mk("Abdul Razzaq", "AR", "PAK", 83, 81, 82, 84),
      mk("Azhar Mahmood", "AR", "PAK", 80, 76, 81, 79),
      mk("Wasim Akram", "BWL", "PAK", 90, 62, 92, 91),
      mk("Saqlain Mushtaq", "BWL", "PAK", 87, 32, 89, 86),
      mk("Shoaib Akhtar", "BWL", "PAK", 88, 28, 90, 86)
    ]
  },
  {
    id: 2, title: "2003 AUSTRALIA", subtitle: "THE INVINCIBLES", ovr: 88, pitch: "balanced",
    coins: 260, packMin: 79, packMax: 86, packName: "Tour Premier (79-86)",
    xi: [
      mk("Adam Gilchrist", "WK", "AUS", 92, 93, 12, 92),
      mk("Matthew Hayden", "BAT", "AUS", 90, 91, 16, 89),
      mk("Ricky Ponting", "BAT", "AUS", 93, 94, 24, 94),
      mk("Damien Martyn", "BAT", "AUS", 86, 87, 25, 86),
      mk("Darren Lehmann", "BAT", "AUS", 84, 85, 58, 84),
      mk("Andrew Symonds", "AR", "AUS", 88, 87, 81, 90),
      mk("Michael Bevan", "BAT", "AUS", 89, 90, 48, 94),
      mk("Brad Hogg", "BWL", "AUS", 84, 46, 86, 83),
      mk("Andy Bichel", "BWL", "AUS", 84, 52, 85, 87),
      mk("Brett Lee", "BWL", "AUS", 90, 42, 92, 88),
      mk("Glenn McGrath", "BWL", "AUS", 93, 22, 95, 93)
    ]
  },
  {
    id: 3, title: "2011 INDIA", subtitle: "WANKHEDE CHAMPIONS", ovr: 91, pitch: "dust",
    coins: 360, packMin: 82, packMax: 88, packName: "Tour Epic (82-88)",
    xi: [
      mk("Virender Sehwag", "BAT", "IND", 92, 93, 55, 90),
      mk("Sachin Tendulkar", "BAT", "IND", 95, 96, 52, 94),
      mk("Gautam Gambhir", "BAT", "IND", 90, 91, 15, 93),
      mk("Virat Kohli", "BAT", "IND", 91, 92, 32, 92),
      mk("Yuvraj Singh", "AR", "IND", 93, 92, 85, 95),
      mk("MS Dhoni", "WK", "IND", 94, 92, 22, 97),
      mk("Suresh Raina", "BAT", "IND", 87, 88, 56, 89),
      mk("Harbhajan Singh", "BWL", "IND", 89, 58, 90, 88),
      mk("Zaheer Khan", "BWL", "IND", 92, 38, 93, 92),
      mk("Munaf Patel", "BWL", "IND", 86, 22, 87, 85),
      mk("S. Sreesanth", "BWL", "IND", 85, 25, 86, 84)
    ]
  },
  {
    id: 4, title: "2019 ENGLAND", subtitle: "BAREST OF MARGINS", ovr: 94, pitch: "flat",
    coins: 500, packMin: 84, packMax: 90, packName: "Tour Elite (84-90)",
    xi: [
      mk("Jason Roy", "BAT", "ENG", 92, 93, 18, 90),
      mk("Jonny Bairstow", "BAT", "ENG", 92, 93, 16, 91),
      mk("Joe Root", "BAT", "ENG", 94, 95, 65, 93),
      mk("Eoin Morgan", "BAT", "ENG", 92, 92, 20, 94),
      mk("Ben Stokes", "AR", "ENG", 96, 94, 90, 98),
      mk("Jos Buttler", "WK", "ENG", 95, 95, 14, 96),
      mk("Chris Woakes", "AR", "ENG", 91, 78, 91, 90),
      mk("Liam Plunkett", "BWL", "ENG", 89, 55, 90, 89),
      mk("Jofra Archer", "BWL", "ENG", 95, 45, 96, 95),
      mk("Adil Rashid", "BWL", "ENG", 92, 48, 93, 91),
      mk("Mark Wood", "BWL", "ENG", 92, 30, 93, 90)
    ]
  },
  {
    id: 5, title: "ALL-TIME WORLD XI", subtitle: "IMMORTAL LEGENDS", ovr: 98, pitch: "random",
    coins: 850, packMin: 88, packMax: 94, packName: "Tour Champion (88-94)",
    xi: [
      mk("Sachin Tendulkar", "BAT", "IND", 99, 99, 55, 98),
      mk("Adam Gilchrist", "WK", "AUS", 97, 97, 15, 97),
      mk("Virat Kohli", "BAT", "IND", 99, 99, 30, 99),
      mk("Viv Richards", "BAT", "WI", 98, 99, 58, 98),
      mk("AB de Villiers", "BAT", "SA", 98, 99, 25, 98),
      mk("Jacques Kallis", "AR", "SA", 98, 97, 92, 97),
      mk("Garry Sobers", "AR", "WI", 98, 98, 91, 97),
      mk("Wasim Akram", "BWL", "PAK", 98, 66, 99, 98),
      mk("Shane Warne", "BWL", "AUS", 98, 55, 99, 98),
      mk("Malcolm Marshall", "BWL", "WI", 98, 48, 99, 97),
      mk("Jasprit Bumrah", "BWL", "IND", 99, 24, 99, 99)
    ]
  }
];

function getStage(id) {
  return TOUR_STAGES.find((s) => s.id === Number(id)) || TOUR_STAGES[0];
}

// =========================================================================
// DB HELPERS & CAPPED PACK GRANT
// =========================================================================
async function getTourProg(env, userId) {
  await ensureTourSchema(env);
  let row = await env.DB.prepare("SELECT * FROM club_tour_prog WHERE user_id = ?").bind(String(userId)).first();
  if (!row) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO club_tour_prog (user_id, cleared_stage, tour_wins, active_json, updated_at) VALUES (?, 0, 0, NULL, ?)"
    ).bind(String(userId), Date.now()).run();
    row = { user_id: String(userId), cleared_stage: 0, tour_wins: 0, active_json: null };
  }
  return row;
}

async function getUserXi(env, userId) {
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 1 AND xi_slot <= 11 ORDER BY xi_slot ASC"
  ).bind(String(userId)).all();
  return (res.results || [])
    .map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade || 0) }))
    .filter((x) => x.card);
}

async function grantCappedTourPack(env, userId, minOvr, maxOvr) {
  const ownedRes = await env.DB.prepare(
    "SELECT uid, card_id, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0"
  ).bind(String(userId)).all();

  const ownedByName = new Map();
  const maxedNames = new Set();
  for (const r of ownedRes.results || []) {
    const c = getCardById(r.card_id, r.upgrade || 0);
    if (!c) continue;
    const k = c.name.trim().toLowerCase();
    if (c.ovr >= 99 || (r.upgrade || 0) >= 5) maxedNames.add(k);
    const prev = ownedByName.get(k);
    if (!prev || c.ovr > prev.card.ovr) ownedByName.set(k, { ...r, card: c });
  }

  const all = CLUB_POOL.map((row) => unpackCard(row, 0));
  let pool = all.filter((c) => c.ovr >= minOvr && c.ovr <= maxOvr && !maxedNames.has(c.name.trim().toLowerCase()));
  if (!pool.length) pool = all.filter((c) => c.ovr >= minOvr && c.ovr <= maxOvr);
  if (!pool.length) pool = all.filter((c) => c.ovr <= maxOvr);

  const picked = pool[Math.floor(Math.random() * pool.length)] || all[0];
  const dup = ownedByName.get(picked.name.trim().toLowerCase());

  if (dup) {
    if (picked.ovr > dup.card.ovr) {
      const nextUpg = picked.ovr >= 99 ? 0 : Math.min(5, dup.upgrade || 0);
      await env.DB.prepare("UPDATE club_cards SET card_id = ?, upgrade = ? WHERE uid = ?")
        .bind(picked.id, nextUpg, dup.uid).run();
      return { status: "promoted", card: getCardById(picked.id, nextUpg) };
    }
    if (dup.card.ovr < 99 && (dup.upgrade || 0) < 5) {
      const nextUpg = (dup.upgrade || 0) + 1;
      await env.DB.prepare("UPDATE club_cards SET upgrade = ? WHERE uid = ?").bind(nextUpg, dup.uid).run();
      return { status: "upgraded", card: getCardById(dup.card_id, nextUpg), newUpg: nextUpg };
    }
    const sell = RARITY_META[picked.rarity]?.sell || 75;
    await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(sell, String(userId)).run();
    return { status: "coins", card: picked, refund: sell };
  }

  await env.DB.prepare(
    "INSERT INTO club_cards (user_id, card_id, xi_slot, upgrade, untradeable) VALUES (?, ?, 0, 0, 0)"
  ).bind(String(userId), picked.id).run();
  return { status: "signed", card: picked };
}

// =========================================================================
// REBALANCED MATCH ENGINE 2.0 (REAL CRICKET + 2 BATTERS + COMMENTARY)
// =========================================================================
function addPerf(perf, team, name, runs = 0, balls = 0, wkts = 0, conc = 0, overs = 0) {
  const key = `${team}:${name}`;
  if (!perf[key]) perf[key] = { team, name, runs: 0, balls: 0, wkts: 0, conc: 0, overs: 0 };
  perf[key].runs += runs;
  perf[key].balls += balls;
  perf[key].wkts += wkts;
  perf[key].conc += conc;
  perf[key].overs += overs;
}

function getBatLine(perf, team, name) {
  const p = perf?.[`${team}:${name}`] || { runs: 0, balls: 0 };
  return `${shortNm(name)} ${p.runs}*(${p.balls})`;
}

function getBwlLine(perf, team, name) {
  const p = perf?.[`${team}:${name}`] || { overs: 0, conc: 0, wkts: 0 };
  return `${shortNm(name)} ${p.overs}-${p.conc}-${p.wkts}`;
}

function pickAiBowler(aiXi, usedOvers, lastIdx, overNum) {
  const cands = aiXi
    .map((c, idx) => ({ c, idx }))
    .filter((x) => (x.c.role === "BWL" || x.c.role === "AR") && (usedOvers[x.idx] || 0) < 2 && x.idx !== lastIdx)
    .sort((a, b) => b.c.bwl - a.c.bwl);
  if (!cands.length) return aiXi.length - 1;
  if (overNum >= 4) return cands[0].idx;
  return cands[Math.min(cands.length - 1, overNum % Math.min(3, cands.length))].idx;
}

function simTacticalOver(st, battingSide, userXi, aiXi, bowlerIdx, tactic) {
  const pitch = TOUR_PITCHES[st.pitchKey] || TOUR_PITCHES.balanced;
  const isUserBat = battingSide === "user";
  const batXi = isUserBat ? userXi : aiXi;
  const bwlXi = isUserBat ? aiXi : userXi;
  const overNum = st.over + 1;

  const bowler = bwlXi[bowlerIdx] || bwlXi[bwlXi.length - 1];
  const bowlerIsSpin = isSpinner(bowler.name);
  const bwlStyles = getCardPlayStyles(bowler);

  // Track consecutive All-Out spam
  if (isUserBat) {
    st.allOutStreak = tactic === "x" ? (st.allOutStreak || 0) + 1 : 0;
  }

  // Balanced Base Probabilities (per ball)
  let baseWkt = 0.068;
  let bndMult = 1.0;

  if (isUserBat) {
    if (tactic === "s") { baseWkt = 0.032; bndMult = 0.68; }       // Steady: safe, ~6-8 RPO
    else if (tactic === "x") {                                      // All-Out: real high-risk slog!
      baseWkt = 0.175 + Math.min(0.10, ((st.allOutStreak || 1) - 1) * 0.055);
      bndMult = 1.38;
    } else { baseWkt = 0.075; bndMult = 1.02; }                     // Attack: ~9-11 RPO
  } else {
    // User bowling tactic vs AI batter
    if (tactic === "t") { baseWkt = 0.062; bndMult = 0.72; }        // Yorker / Tight
    else if (tactic === "f") { baseWkt = 0.105; bndMult = 1.15; }   // Aggressive / Bouncer
    else { baseWkt = 0.082; bndMult = 0.88; }                       // Slower / Variation
  }

  let curScore = isUserBat ? st.uRuns : st.aRuns;
  let curWkts  = isUserBat ? st.uWkts : st.aWkts;
  let strIdx   = isUserBat ? st.uStr : st.aStr;
  let nonIdx   = isUserBat ? st.uNon : st.aNon;
  let nextIdx  = isUserBat ? st.uNext : st.aNext;

  let runs = 0, wkts = 0;
  const balls = [];
  const psFired = [];
  const comms = [];
  const pushPs = (txt) => { if (!psFired.includes(txt) && psFired.length < 2) psFired.push(txt); };

  const batTeam = isUserBat ? "user" : "ai";
  const bwlTeam = isUserBat ? "ai" : "user";

  for (let b = 0; b < 6; b++) {
    if (curWkts >= 10) break;
    if (st.inn === 2 && curScore > st.target) break;

    const batter = batXi[Math.min(strIdx, batXi.length - 1)];
    const batStyles = getCardPlayStyles(batter);

    const chemMod = isUserBat ? (st.userChem - 75) * 0.08 : -(st.userChem - 75) * 0.08;
    let batPow = (batter.bat || 60) + pitch.batMod + chemMod;
    let bwlPow = (bowler.bwl || 60);
    let wktChance = baseWkt + (bowlerIsSpin ? pitch.spinWkt : pitch.paceWkt);
    let curBndMult = bndMult;

    // Batter PlayStyles
    for (const ps of batStyles) {
      if (ps.id === "pp" && overNum <= 2) {
        curBndMult += 0.08 * ps.tier;
        if (b === 0) pushPs(`⚡ ${ps.short}${ps.suffix} (${shortNm(batter.name)})`);
      } else if (ps.id === "fin" && overNum >= 4) {
        curBndMult += 0.10 * ps.tier;
        if (b === 0) pushPs(`🧊 ${ps.short}${ps.suffix} (${shortNm(batter.name)})`);
      } else if (ps.id === "wall" && curWkts >= 2) {
        wktChance -= 0.018 * ps.tier;
        if (b === 0) pushPs(`🧱 ${ps.short}${ps.suffix} (${shortNm(batter.name)})`);
      } else if (ps.id === "big" && (st.stage >= 4 || st.inn === 2)) {
        batPow += 2 * ps.tier;
        if (b === 0) pushPs(`🔥 ${ps.short}${ps.suffix} (${shortNm(batter.name)})`);
      }
    }

    // Bowler PlayStyles (Actually chokes boundaries!)
    for (const ps of bwlStyles) {
      if (ps.id === "york" && overNum >= 4) {
        curBndMult *= (1 - 0.14 * ps.tier);
        wktChance += 0.022 * ps.tier;
        if (b === 0) pushPs(`🎯 ${ps.short}${ps.suffix} (${shortNm(bowler.name)})`);
      } else if (ps.id === "spin" && overNum >= 2 && overNum <= 4) {
        curBndMult *= (1 - 0.11 * ps.tier);
        wktChance += 0.018 * ps.tier;
        if (b === 0) pushPs(`🌪️ ${ps.short}${ps.suffix} (${shortNm(bowler.name)})`);
      } else if (ps.id === "big" && (st.stage >= 4 || st.inn === 2)) {
        bwlPow += 2 * ps.tier;
        if (b === 0) pushPs(`🔥 ${ps.short}${ps.suffix} (${shortNm(bowler.name)})`);
      }
    }

    // Clamp rating diff so matches stay tight & realistic
    const diff = Math.max(-18, Math.min(18, batPow - bwlPow));
    wktChance = Math.max(0.022, Math.min(0.32, wktChance - diff * 0.0014));
    const pSix  = Math.max(0.015, Math.min(0.20, (0.068 + diff * 0.0018) * curBndMult));
    const pFour = Math.max(0.04,  Math.min(0.24, (0.125 + diff * 0.0022) * curBndMult));
    const pTwo  = 0.12;
    const pOne  = 0.34;

    const r = Math.random();
    if (r < wktChance) {
      balls.push("W");
      wkts++; curWkts++;
      addPerf(st.perf, batTeam, batter.name, 0, 1, 0, 0);
      addPerf(st.perf, bwlTeam, bowler.name, 0, 0, 1, 0);
      const outRuns = st.perf[`${batTeam}:${batter.name}`]?.runs || 0;
      if (comms.length < 2) comms.push(`🔴 OUT! ${shortNm(batter.name)} (${outRuns}) b ${shortNm(bowler.name)}`);
      strIdx = nextIdx;
      nextIdx = Math.min(batXi.length - 1, nextIdx + 1);
    } else if (r < wktChance + pSix) {
      balls.push("6"); runs += 6; curScore += 6;
      addPerf(st.perf, batTeam, batter.name, 6, 1, 0, 0);
      addPerf(st.perf, bwlTeam, bowler.name, 0, 0, 0, 6);
      if (comms.length < 2) comms.push(`💥 SIX! ${shortNm(batter.name)} launches ${shortNm(bowler.name)}!`);
    } else if (r < wktChance + pSix + pFour) {
      balls.push("4"); runs += 4; curScore += 4;
      addPerf(st.perf, batTeam, batter.name, 4, 1, 0, 0);
      addPerf(st.perf, bwlTeam, bowler.name, 0, 0, 0, 4);
    } else if (r < wktChance + pSix + pFour + pTwo) {
      balls.push("2"); runs += 2; curScore += 2;
      addPerf(st.perf, batTeam, batter.name, 2, 1, 0, 0);
      addPerf(st.perf, bwlTeam, bowler.name, 0, 0, 0, 2);
    } else if (r < wktChance + pSix + pFour + pTwo + pOne) {
      balls.push("1"); runs += 1; curScore += 1;
      addPerf(st.perf, batTeam, batter.name, 1, 1, 0, 0);
      addPerf(st.perf, bwlTeam, bowler.name, 0, 0, 0, 1);
      [strIdx, nonIdx] = [nonIdx, strIdx]; // Rotate strike
    } else {
      balls.push("0");
      addPerf(st.perf, batTeam, batter.name, 0, 1, 0, 0);
      addPerf(st.perf, bwlTeam, bowler.name, 0, 0, 0, 0);
    }
  }

  // End of over strike swap & bowler over count
  [strIdx, nonIdx] = [nonIdx, strIdx];
  addPerf(st.perf, bwlTeam, bowler.name, 0, 0, 0, 0, 1);

  if (isUserBat) {
    st.uRuns = curScore; st.uWkts = curWkts; st.uStr = strIdx; st.uNon = nonIdx; st.uNext = nextIdx;
    st.aiBwlOvers[bowlerIdx] = (st.aiBwlOvers[bowlerIdx] || 0) + 1;
    st.lastAiBwl = bowlerIdx;
  } else {
    st.aRuns = curScore; st.aWkts = curWkts; st.aStr = strIdx; st.aNon = nonIdx; st.aNext = nextIdx;
    st.uBwlOvers[bowlerIdx] = (st.uBwlOvers[bowlerIdx] || 0) + 1;
    st.lastUBwl = bowlerIdx;
  }

  st.over += 1;
  st.pickBwl = null;
  st.lastBalls = balls;
  st.lastBowler = bowler.name;
  st.lastRuns = runs;
  st.lastWkts = wkts;
  st.psCalls = psFired;
  st.comms = comms.length ? comms : [`🏏 ${shortNm(bowler.name)} concedes ${runs} runs in Over ${st.over}.`];

  // Check innings / match end
  const innDone = st.over >= 5 || curWkts >= 10 || (st.inn === 2 && curScore > st.target);
  if (innDone) {
    if (st.inn === 1) {
      st.target = curScore;
      st.inn = 2;
      st.over = 0;
      st.allOutStreak = 0;
      st.phase = isUserBat ? "bowl" : "bat";
    } else {
      st.phase = "done";
      if (st.uRuns > st.aRuns) st.winner = "user";
      else if (st.aRuns > st.uRuns) st.winner = "ai";
      else st.winner = st.uWkts <= st.aWkts ? "user" : "ai";

      const list = Object.values(st.perf || {});
      list.sort((a, b) => (b.runs + b.wkts * 24 - b.conc * 0.4) - (a.runs + a.wkts * 24 - a.conc * 0.4));
      st.mvp = list[0] || { name: "Squad Star", team: st.winner, runs: 0, balls: 0, wkts: 0, conc: 0 };
    }
  }
  return st;
}

// =========================================================================
// KEYBOARD & CAPTION BUILDERS
// =========================================================================
function hubView(user, prog) {
  const cleared = prog.cleared_stage || 0;
  const nextStage = Math.min(5, cleared + 1);
  const rows = [];
  if (prog.active_json) {
    const st = JSON.parse(prog.active_json);
    if (st && st.phase !== "done") {
      rows.push([{ text: `▶️ Resume Stage ${st.stage}: ${getStage(st.stage).title}`, callback_data: `tr:res:${user.user_id}` }]);
    }
  }
  const sNext = getStage(nextStage);
  rows.push([{
    text: cleared >= 5 ? `🏆 Replay Stage 5: ${sNext.title}` : `⚔️ Play Stage ${nextStage}: ${sNext.title} (${sNext.ovr} OVR)`,
    callback_data: `tr:go:${user.user_id}:${nextStage}`
  }]);

  if (cleared >= 1) {
    const replayRow = [];
    for (let i = 1; i <= Math.min(4, cleared); i++) {
      replayRow.push({ text: `🔁 S${i}`, callback_data: `tr:go:${user.user_id}:${i}` });
    }
        if (replayRow.length) rows.push(replayRow);
  }
  rows.push([
    { text: "📋 Playing XI", callback_data: `cb:xi:${user.user_id}` },
    { text: "🔄 Refresh", callback_data: `tr:hub:${user.user_id}` }
  ]);

  const badge = cleared >= 5 ? "  ·  🏆 <b>WORLD TOUR CHAMPION</b>" : "";
  const cap =
    `🌍 <b>WORLD XI TOUR · SOLO LADDER</b>${badge}\n` +
    `🏟️ <b>${esc(user.club_name)}</b>  ·  Cleared: <b>${cleared}/5</b>  ·  🪙 <code>${(user.coins || 0).toLocaleString()}</code>\n\n` +
    `<i>Beat 5 iconic AI squads in tactical 5-Over matches to earn Coins + Card 2.0 Reward Packs!</i>`;

  return { cap, kb: { inline_keyboard: rows } };
}

function matchView(user, st, userXi) {
  const stage = getStage(st.stage);
  const pitch = TOUR_PITCHES[st.pitchKey] || TOUR_PITCHES.balanced;
  const uid = user.user_id;

  if (st.phase === "toss") {
    const cap =
      `🌍 <b>WORLD TOUR · STAGE ${stage.id}: ${stage.title}</b> (${stage.ovr} OVR)\n` +
      `${pitch.emoji} <b>Pitch:</b> ${pitch.name} — <i>${pitch.tip}</i>\n` +
      `🔗 <b>${esc(user.club_name)}</b> Chem: <b>${st.userChem}/100</b>  ·  👑 Capt: <b>${esc(shortNm(st.capName))}</b>\n\n` +
      `🪙 <b>You won the toss!</b> Choose how to open this 5-Over match:`;
    const kb = {
      inline_keyboard: [
        [
          { text: "🏏 Bat First", callback_data: `tr:toss:${uid}:1` },
          { text: "⚾ Bowl First", callback_data: `tr:toss:${uid}:0` }
        ],
        [{ text: "🏳️ Exit to Tour Hub", callback_data: `tr:quit:${uid}` }]
      ]
    };
    return { cap, kb };
  }

  const commText = (st.comms || []).length ? `\n${st.comms.join("\n")}` : "";
  const psText = (st.psCalls || []).length ? `\n✨ <b>PlayStyle:</b> ${st.psCalls.join(" · ")}` : "";
  const ballStr = (st.lastBalls || []).length ? `\n🎾 Last Over (${shortNm(st.lastBowler)} · ${st.lastRuns}/${st.lastWkts}): <code>${st.lastBalls.join(" ")}</code>` : "";
  const chaseLine = st.inn === 2
    ? `  ·  🎯 Need <b>${Math.max(0, st.target + 1 - (st.phase === "bat" ? st.uRuns : st.aRuns))}</b> off <b>${(5 - st.over) * 6}</b>b`
    : "";

  if (st.phase === "bat") {
    const b1 = userXi[Math.min(st.uStr, userXi.length - 1)];
    const b2 = userXi[Math.min(st.uNon, userXi.length - 1)];
    const nextAiBwl = stage.xi[pickAiBowler(stage.xi, st.aiBwlOvers, st.lastAiBwl, st.over + 1)];
    const warn = (st.allOutStreak || 0) >= 1 ? "!" : "";
    const cap =
      `🏏 <b>YOU ARE BATTING · OVER ${st.over + 1}/5</b> (${pitch.emoji} ${pitch.name})\n` +
      `<b>${esc(user.club_name)}:</b> <code>${st.uRuns}/${st.uWkts}</code>${chaseLine}\n` +
      `👥 Crease: <b>${esc(getBatLine(st.perf, "user", b1.name))}</b>  ·  ${esc(getBatLine(st.perf, "user", b2.name))}\n` +
      `⚾ Bowling Next: <b>${esc(shortNm(nextAiBwl.name))}</b> (${nextAiBwl.bwl} BWL)${ballStr}${commText}${psText}\n\n` +
      `<i>Choose batting plan for Over ${st.over + 1}:</i>`;
    const kb = {
      inline_keyboard: [
        [
          { text: "🛡️ Steady", callback_data: `tr:bat:${uid}:s` },
          { text: "⚡ Attack", callback_data: `tr:bat:${uid}:a` },
          { text: `🔥 All-Out${warn}`, callback_data: `tr:bat:${uid}:x` }
        ],
        [{ text: "🏳️ Forfeit Stage", callback_data: `tr:quit:${uid}` }]
      ]
    };
    return { cap, kb };
  }

  const a1 = stage.xi[Math.min(st.aStr, stage.xi.length - 1)];
  const a2 = stage.xi[Math.min(st.aNon, stage.xi.length - 1)];

  if (st.pickBwl !== null && st.pickBwl !== undefined) {
    const chosen = userXi[st.pickBwl] || userXi[0];
    const cap =
      `⚾ <b>BOWLING PLAN · OVER ${st.over + 1}/5</b> (${pitch.emoji} ${pitch.name})\n` +
      `<b>${stage.title}:</b> <code>${st.aRuns}/${st.aWkts}</code>${chaseLine}\n` +
      `👥 Crease: <b>${esc(getBatLine(st.perf, "ai", a1.name))}</b>  ·  ${esc(getBatLine(st.perf, "ai", a2.name))}\n` +
      `🎯 Bowler Locked: <b>${esc(getBwlLine(st.perf, "user", chosen.name))}</b> (${chosen.bwl} BWL)\n\n` +
      `<i>Select your delivery plan for this over:</i>`;
    const kb = {
      inline_keyboard: [
        [
          { text: "🎯 Yorker / Tight", callback_data: `tr:bwl:${uid}:${st.pickBwl}:t` },
          { text: "🌪️ Variation", callback_data: `tr:bwl:${uid}:${st.pickBwl}:v` },
          { text: "🔥 Aggressive", callback_data: `tr:bwl:${uid}:${st.pickBwl}:f` }
        ],
        [{ text: "⬅️ Change Bowler", callback_data: `tr:bclr:${uid}` }]
      ]
    };
    return { cap, kb };
  }

  const bowlers = userXi
    .map((c, idx) => ({ c, idx, used: st.uBwlOvers[idx] || 0 }))
    .filter((x) => x.used < 2 && x.idx !== st.lastUBwl)
    .sort((a, b) => b.c.bwl - a.c.bwl)
    .slice(0, 4);

  const bRows = [];
  for (let i = 0; i < bowlers.length; i += 2) {
    const r = [];
    for (const x of bowlers.slice(i, i + 2)) {
      const pss = getCardPlayStyles(x.c);
      const em = pss[0]?.emoji || "⚾";
      r.push({
        text: `${em} ${shortNm(x.c.name)} (${x.c.bwl}) [${x.used}/2]`,
        callback_data: `tr:bpick:${uid}:${x.idx}`
      });
    }
    bRows.push(r);
  }
  bRows.push([{ text: "🏳️ Forfeit Stage", callback_data: `tr:quit:${uid}` }]);

  const cap =
    `⚾ <b>YOU ARE BOWLING · OVER ${st.over + 1}/5</b> (${pitch.emoji} ${pitch.name})\n` +
    `<b>${stage.title}:</b> <code>${st.aRuns}/${st.aWkts}</code>${chaseLine}\n` +
    `👥 Crease: <b>${esc(getBatLine(st.perf, "ai", a1.name))}</b>  ·  ${esc(getBatLine(st.perf, "ai", a2.name))}${ballStr}${commText}${psText}\n\n` +
    `<i>Pick your bowler for Over ${st.over + 1} (no back-to-back overs):</i>`;

  return { cap, kb: { inline_keyboard: bRows } };
}

export async function showClubTour(env, origin, chatId, userId, firstName, replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const prog = await getTourProg(env, userId);
  const { cap, kb } = hubView(user, prog);
  const png = cardPngUrl(origin, `/img/clubtour?v=hub&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, cap, kb, cap, replyToId);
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

  if (uid !== ownerId) return toast("Type /clubtour to launch your own World XI Tour!", true);

  const swapMedia = (path, caption, reply_markup) =>
    tg(env, "editMessageMedia", {
      chat_id: chatId,
      message_id: msgId,
      media: { type: "photo", media: cardPngUrl(origin, path), caption, parse_mode: "HTML" },
      reply_markup
    });

  const { user } = await ensureClubUser(env, uid, name);
  const prog = await getTourProg(env, uid);

  if (act === "hub" || act === "quit") {
    if (act === "quit") {
      await env.DB.prepare("UPDATE club_tour_prog SET active_json = NULL, updated_at = ? WHERE user_id = ?")
        .bind(Date.now(), uid).run();
      prog.active_json = null;
      await toast("Returned to World XI Tour Hub");
    } else {
      await toast("Refreshing Tour...");
    }
    const { cap, kb } = hubView(user, prog);
    return swapMedia(`/img/clubtour?v=hub&user=${encodeURIComponent(uid)}&t=${Date.now()}`, cap, kb);
  }

  if (act === "pack") {
    const cid = parts[3];
    const card = getCardById(cid, 0);
    if (!card) return toast("Reward already opened!", true);
    await toast(`🎁 Unlocked ${card.name} (${card.ovr} OVR)!`);
    const cap =
      `🎁 <b>WORLD TOUR REWARD UNLOCKED!</b>\n` +
      `⭐ <b>${esc(card.name)}</b> (${card.ovr} OVR · ${card.role} · ${card.nat})\n` +
      `<i>Added to your Club Bench (or auto-upgraded if duplicate).</i>`;
    const kb = {
      inline_keyboard: [[
        { text: "🌍 Back to World Tour", callback_data: `tr:hub:${uid}` },
        { text: "📋 Playing XI", callback_data: `cb:xi:${uid}` }
      ]]
    };
    return swapMedia(`/img/clubcard?cid=${encodeURIComponent(cid)}&t=${Date.now()}`, cap, kb);
  }

  const xiRows = await getUserXi(env, uid);
  if (xiRows.length < 11) {
    return toast("Fill all 11 Playing XI slots first! Use /autoset.", true);
  }
  const userXi = xiRows.map((r) => r.card);

  if (act === "go") {
    const stageId = parseInt(parts[3] || "1", 10);
    if (stageId > (prog.cleared_stage || 0) + 1) {
      return toast(`Clear Stage ${stageId - 1} first to unlock this stage!`, true);
    }
    const stage = getStage(stageId);
    const pitchKeys = ["seamer", "dust", "flat", "balanced"];
    const pitchKey = stage.pitch === "random" ? pitchKeys[Math.floor(Math.random() * pitchKeys.length)] : stage.pitch;
    const chem = calcSquadChem(xiRows, user.captain_uid || 0);

    const st = {
      stage: stage.id, pitchKey, inn: 1, over: 0, phase: "toss", target: 0,
      uRuns: 0, uWkts: 0, uStr: 0, uNon: 1, uNext: 2, uBwlOvers: {}, lastUBwl: -1,
      aRuns: 0, aWkts: 0, aStr: 0, aNon: 1, aNext: 2, aiBwlOvers: {}, lastAiBwl: -1,
      pickBwl: null, allOutStreak: 0,
      userChem: chem.chem, capName: chem.captainName,
      lastBalls: [], lastBowler: "", lastRuns: 0, lastWkts: 0, psCalls: [], comms: [],
      perf: {}, winner: null, mvp: null, rewardText: "", rewardCid: null
    };

    await env.DB.prepare("UPDATE club_tour_prog SET active_json = ?, updated_at = ? WHERE user_id = ?")
      .bind(JSON.stringify(st), Date.now(), uid).run();
    await toast(`Stage ${stage.id}: ${stage.title}!`);
    const { cap, kb } = matchView(user, st, userXi);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, cap, kb);
  }

  if (!prog.active_json) return toast("No active Tour match. Start a stage!", true);
  let st = JSON.parse(prog.active_json);
  const stage = getStage(st.stage);

  if (act === "res") {
    await toast("Resuming match...");
    const { cap, kb } = matchView(user, st, userXi);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, cap, kb);
  }

  if (act === "toss") {
    const batFirst = parts[3] === "1";
    st.phase = batFirst ? "bat" : "bowl";
    await env.DB.prepare("UPDATE club_tour_prog SET active_json = ?, updated_at = ? WHERE user_id = ?")
      .bind(JSON.stringify(st), Date.now(), uid).run();
    await toast(batFirst ? "You chose to Bat First!" : "You chose to Bowl First!");
    const { cap, kb } = matchView(user, st, userXi);
    return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, cap, kb);
  }

  if (act === "bpick" && st.phase === "bowl") {
    const bIdx = parseInt(parts[3] || "0", 10);
    if ((st.uBwlOvers[bIdx] || 0) >= 2) return toast("Bowler finished 2-over quota!", true);
    if (bIdx === st.lastUBwl) return toast("Cannot bowl consecutive overs!", true);
    st.pickBwl = bIdx;
    await env.DB.prepare("UPDATE club_tour_prog SET active_json = ?, updated_at = ? WHERE user_id = ?")
      .bind(JSON.stringify(st), Date.now(), uid).run();
    await toast(`Selected ${shortNm(userXi[bIdx]?.name)}`);
    const { cap, kb } = matchView(user, st, userXi);
    return tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption: cap, parse_mode: "HTML", reply_markup: kb });
  }

  if (act === "bclr" && st.phase === "bowl") {
    st.pickBwl = null;
    await env.DB.prepare("UPDATE club_tour_prog SET active_json = ?, updated_at = ? WHERE user_id = ?")
      .bind(JSON.stringify(st), Date.now(), uid).run();
    await toast("Pick another bowler");
    const { cap, kb } = matchView(user, st, userXi);
    return tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption: cap, parse_mode: "HTML", reply_markup: kb });
  }

  if (act === "bat" && st.phase === "bat") {
    const tac = parts[3] || "a";
    const aiBwlIdx = pickAiBowler(stage.xi, st.aiBwlOvers, st.lastAiBwl, st.over + 1);
    st = simTacticalOver(st, "user", userXi, stage.xi, aiBwlIdx, tac);
  } else if (act === "bwl" && st.phase === "bowl") {
    const bIdx = parseInt(parts[3] || "0", 10);
    if ((st.uBwlOvers[bIdx] || 0) >= 2) return toast("Bowler finished 2-over quota!", true);
    if (bIdx === st.lastUBwl) return toast("Cannot bowl consecutive overs!", true);
    const tac = parts[4] || "v";
    st = simTacticalOver(st, "ai", userXi, stage.xi, bIdx, tac);
  } else {
    return toast("Action expired — tap Refresh!", true);
  }

  if (st.phase === "done") {
    const won = st.winner === "user";
    let rewardLine = "";
    if (won) {
      const firstClear = stage.id > (prog.cleared_stage || 0);
      if (firstClear) {
        const packRes = await grantCappedTourPack(env, uid, stage.packMin, stage.packMax);
        await env.DB.prepare("UPDATE club_users SET coins = coins + ? WHERE user_id = ?").bind(stage.coins, uid).run();
        await env.DB.prepare("UPDATE club_tour_prog SET cleared_stage = ?, tour_wins = tour_wins + 1, active_json = ?, updated_at = ? WHERE user_id = ?")
          .bind(stage.id, JSON.stringify(st), Date.now(), uid).run();
        st.rewardCid = packRes.card?.id || null;
        rewardLine = `+${stage.coins} Coins & ${stage.packName} Pack`;
        st.rewardText = rewardLine;
      } else {
        await env.DB.prepare("UPDATE club_users SET coins = coins + 50 WHERE user_id = ?").bind(uid).run();
        await env.DB.prepare("UPDATE club_tour_prog SET tour_wins = tour_wins + 1, active_json = ?, updated_at = ? WHERE user_id = ?")
          .bind(JSON.stringify(st), Date.now(), uid).run();
        rewardLine = "+50 Replay Bonus Coins";
        st.rewardText = rewardLine;
      }
      await env.DB.prepare("UPDATE club_tour_prog SET active_json = ?, updated_at = ? WHERE user_id = ?")
        .bind(JSON.stringify(st), Date.now(), uid).run();
    } else {
      st.rewardText = "No Coins — Adjust XI or tactics & retry!";
      await env.DB.prepare("UPDATE club_tour_prog SET active_json = ?, updated_at = ? WHERE user_id = ?")
        .bind(JSON.stringify(st), Date.now(), uid).run();
    }

    await toast(won ? `🏆 Beat ${stage.title}!` : `${stage.title} won!`);
    const mvp = st.mvp || { name: "Star", runs: 0, wkts: 0 };
    const cap =
      `${won ? "🏆 <b>WORLD TOUR VICTORY!</b>" : "💥 <b>TOUR STAGE DEFEAT</b>"}  ·  Stage ${stage.id}: ${stage.title}\n` +
      `📊 <b>${esc(user.club_name)}:</b> <code>${st.uRuns}/${st.uWkts}</code>  vs  <b>${stage.title}:</b> <code>${st.aRuns}/${st.aWkts}</code>\n` +
      `⭐ <b>Match MVP:</b> ${esc(mvp.name)} (${mvp.runs} runs · ${mvp.wkts} wkts)\n` +
      `${won ? `🎁 <b>Reward:</b> ${esc(rewardLine)}` : "<i>Regroup and challenge this stage again!</i>"}`;

    const nextId = won && stage.id < 5 ? stage.id + 1 : stage.id;
    const kbRows = [];
    if (st.rewardCid) {
      kbRows.push([{ text: "🎁 Open Stage Reward Pack (Card 2.0)", callback_data: `tr:pack:${uid}:${st.rewardCid}` }]);
    }
    kbRows.push([{ text: won && stage.id < 5 ? `⚔️ Next: Stage ${nextId}` : `🔁 Rematch Stage ${stage.id}`, callback_data: `tr:go:${uid}:${nextId}` }]);
    kbRows.push([{ text: "🌍 World Tour Hub", callback_data: `tr:hub:${uid}` }]);
    return swapMedia(`/img/clubtour?v=mvp&user=${encodeURIComponent(uid)}&t=${Date.now()}`, cap, { inline_keyboard: kbRows });
  }

  await env.DB.prepare("UPDATE club_tour_prog SET active_json = ?, updated_at = ? WHERE user_id = ?")
    .bind(JSON.stringify(st), Date.now(), uid).run();
  await toast(`Over ${st.over}: ${st.lastRuns}/${st.lastWkts}`);
  const { cap, kb } = matchView(user, st, userXi);
  return swapMedia(`/img/clubtour?v=live&user=${encodeURIComponent(uid)}&t=${Date.now()}`, cap, kb);
}

export async function renderClubTourSvg(env, sp) {
  await ensureTourSchema(env);
  const v = sp.get("v") || "hub";
  const userId = String(sp.get("user") || "");
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  const user = await env.DB.prepare("SELECT club_name, coins FROM club_users WHERE user_id = ?").bind(userId).first()
    || { club_name: "MY CLUB", coins: 0 };
  const prog = await getTourProg(env, userId);
  const cleared = prog.cleared_stage || 0;

  if (v === "hub") {
    let rowsSvg = "";
    TOUR_STAGES.forEach((s, idx) => {
      const y = 132 + idx * 92;
      const done = s.id <= cleared;
      const next = s.id === cleared + 1;
      const border = done ? "#34D399" : next ? "#FACC15" : "#1E293B";
      const bg = next ? "#14120B" : done ? "#071812" : "#0A0F1A";
      const pillCol = done ? "#34D399" : next ? "#FACC15" : "#64748B";
      const pillTxt = done ? "CLEARED" : next ? "NEXT UP" : "LOCKED";
      const pitchLbl = s.pitch === "random" ? "RANDOM PITCH" : (TOUR_PITCHES[s.pitch]?.name || "BALANCED");

      rowsSvg += `
        <rect x="32" y="${y}" width="836" height="78" rx="14" fill="${bg}" stroke="${border}" stroke-width="${next ? 2 : 1.3}"/>
        <rect x="48" y="${y + 15}" width="52" height="48" rx="12" fill="#060B12" stroke="${border}" stroke-width="1.2"/>
        <text x="74" y="${y + 36}" text-anchor="middle" font-family="${FONT}" font-size="10" font-weight="800" fill="#94A3B8">OVR</text>
        <text x="74" y="${y + 56}" text-anchor="middle" font-family="${FONT}" font-size="20" font-weight="900" fill="${pillCol}">${s.ovr}</text>
        <text x="118" y="${y + 34}" font-family="${FONT}" font-size="19" font-weight="900" fill="#FFFFFF">STAGE ${s.id} · ${esc(s.title)}</text>
        <text x="118" y="${y + 58}" font-family="${FONT}" font-size="12" font-weight="700" fill="#94A3B8">${esc(s.subtitle)}  ·  PITCH: ${pitchLbl}</text>
        <text x="720" y="${y + 34}" text-anchor="end" font-family="${FONT}" font-size="14" font-weight="900" fill="#FDE047">+${s.coins} COINS</text>
        <text x="720" y="${y + 56}" text-anchor="end" font-family="${FONT}" font-size="11.5" font-weight="700" fill="#38BDF8">${esc(s.packName)}</text>
        <rect x="740" y="${y + 23}" width="110" height="32" rx="16" fill="#060B12" stroke="${pillCol}" stroke-width="1.2"/>
        <text x="795" y="${y + 44}" text-anchor="middle" font-family="${FONT}" font-size="11.5" font-weight="900" letter-spacing="1" fill="${pillCol}">${pillTxt}</text>
      `;
    });

    return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="620" viewBox="0 0 900 620">
      <defs><linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%"><stop offset="0%" stop-color="#0B111E"/><stop offset="100%" stop-color="#04070D"/></linearGradient></defs>
      <rect width="900" height="620" fill="url(#bg)"/>
      <rect x="20" y="18" width="860" height="584" rx="22" fill="none" stroke="#FACC15" stroke-opacity="0.35" stroke-width="1.5"/>
      <text x="44" y="54" font-family="${FONT}" font-size="12" font-weight="800" letter-spacing="3" fill="#FACC15">PRIME PITCH 2.0 · SOLO VS ICONIC AI</text>
      <text x="44" y="94" font-family="${FONT}" font-size="32" font-weight="900" fill="#FFFFFF">WORLD XI TOUR</text>
      <rect x="590" y="34" width="128" height="68" rx="14" fill="#0B1220" stroke="#34D399" stroke-width="1.3"/>
      <text x="654" y="57" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">PROGRESS</text>
      <text x="654" y="88" text-anchor="middle" font-family="${FONT}" font-size="26" font-weight="900" fill="#34D399">${cleared}/5</text>
      <rect x="732" y="34" width="136" height="68" rx="14" fill="#14110A" stroke="#FACC15" stroke-width="1.3"/>
      <text x="800" y="57" text-anchor="middle" font-family="${FONT}" font-size="10.5" font-weight="800" fill="#94A3B8">WALLET</text>
      <text x="800" y="88" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="#FDE047">${(user.coins || 0).toLocaleString()}</text>
      ${rowsSvg}
    </svg>`;
  }

  const st = prog.active_json ? JSON.parse(prog.active_json) : null;
    if (!st) return renderClubTourSvg(env, new URLSearchParams(`v=hub&user=${userId}`));
  const stage = getStage(st.stage);
  const pitch = TOUR_PITCHES[st.pitchKey] || TOUR_PITCHES.balanced;

  if (v === "mvp" || st.phase === "done") {
    const won = st.winner === "user";
    const accent = won ? "#34D399" : "#F43F5E";
    const mvp = st.mvp || { name: "Star Player", team: "user", runs: 0, balls: 0, wkts: 0, conc: 0 };
    const mvpTeam = mvp.team === "user" ? user.club_name : stage.title;

    return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="520" viewBox="0 0 900 520">
      <rect width="900" height="520" fill="#060A13"/>
      <rect x="20" y="20" width="860" height="480" rx="22" fill="#0A101D" stroke="${accent}" stroke-opacity="0.65" stroke-width="2"/>
      <text x="450" y="64" text-anchor="middle" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="3" fill="${accent}">WORLD XI TOUR · STAGE ${stage.id} FULL TIME</text>
      <text x="450" y="110" text-anchor="middle" font-family="${FONT}" font-size="38" font-weight="900" fill="#FFFFFF">${won ? "STAGE CLEARED" : "STAGE DEFEAT"}</text>
      <rect x="64" y="142" width="356" height="96" rx="16" fill="#060B12" stroke="${won ? "#34D399" : "#334155"}" stroke-width="1.5"/>
      <text x="242" y="174" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">${esc(user.club_name.toUpperCase().slice(0, 18))}</text>
      <text x="242" y="220" text-anchor="middle" font-family="${FONT}" font-size="38" font-weight="900" fill="#FFFFFF">${st.uRuns}/${st.uWkts}</text>
      <text x="450" y="198" text-anchor="middle" font-family="${FONT}" font-size="18" font-weight="900" fill="#64748B">VS</text>
      <rect x="480" y="142" width="356" height="96" rx="16" fill="#060B12" stroke="${!won ? "#F43F5E" : "#334155"}" stroke-width="1.5"/>
      <text x="658" y="174" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">${esc(stage.title)}</text>
      <text x="658" y="220" text-anchor="middle" font-family="${FONT}" font-size="38" font-weight="900" fill="#FFFFFF">${st.aRuns}/${st.aWkts}</text>
      <rect x="64" y="264" width="772" height="122" rx="18" fill="#151107" stroke="#FACC15" stroke-width="1.8"/>
      <text x="96" y="298" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="2.5" fill="#FACC15">PLAYER OF THE MATCH · MVP</text>
      <text x="96" y="340" font-family="${FONT}" font-size="30" font-weight="900" fill="#FFFFFF">${esc(mvp.name.toUpperCase())}</text>
      <text x="96" y="368" font-family="${FONT}" font-size="13" font-weight="700" fill="#94A3B8">${esc(mvpTeam.toUpperCase())}</text>
      <rect x="576" y="286" width="112" height="78" rx="12" fill="#060B12" stroke="#FACC15" stroke-opacity="0.5"/>
      <text x="632" y="312" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">RUNS</text>
      <text x="632" y="348" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FDE047">${mvp.runs}</text>
      <rect x="702" y="286" width="112" height="78" rx="12" fill="#060B12" stroke="#38BDF8" stroke-opacity="0.5"/>
      <text x="758" y="312" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">WKTS</text>
      <text x="758" y="348" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#38BDF8">${mvp.wkts}</text>
      <rect x="64" y="410" width="772" height="62" rx="14" fill="#060B12" stroke="${accent}" stroke-opacity="0.5"/>
      <text x="450" y="447" text-anchor="middle" font-family="${FONT}" font-size="17" font-weight="900" fill="${accent}">${esc((st.rewardText || "MATCH COMPLETE").toUpperCase())}</text>
    </svg>`;
  }

  const balls = st.lastBalls || [];
  let ballChips = "";
  for (let i = 0; i < 6; i++) {
    const val = balls[i] || "-";
    const cx = 250 + i * 80;
    const col = val === "W" ? "#F43F5E" : val === "6" ? "#FACC15" : val === "4" ? "#34D399" : val === "-" ? "#1E293B" : "#38BDF8";
    ballChips += `
      <circle cx="${cx}" cy="338" r="26" fill="#060B12" stroke="${col}" stroke-width="2.2"/>
      <text x="${cx}" y="346" text-anchor="middle" font-family="${FONT}" font-size="22" font-weight="900" fill="${col}">${val}</text>`;
  }

  const psBanner = (st.psCalls || []).length
    ? st.psCalls.map((s) => s.replace(/[^\x20-\x7E]/g, "").trim()).join("   |   ")
    : `PITCH: ${pitch.name}  ·  CAPTAIN AURA ACTIVE`;
  const statusText = st.phase === "toss"
    ? "TOSS WON — CHOOSE BAT OR BOWL"
    : `INNINGS ${st.inn}  ·  OVER ${st.over}/5${st.inn === 2 ? `  ·  TARGET ${st.target + 1}` : ""}`;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="520" viewBox="0 0 900 520">
    <rect width="900" height="520" fill="#050911"/>
    <rect x="20" y="20" width="860" height="480" rx="22" fill="#0A101E" stroke="#334155" stroke-width="1.6"/>
    <text x="48" y="60" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="2.5" fill="#FACC15">STAGE ${stage.id} · ${esc(stage.title)} (${stage.ovr} OVR)</text>
    <rect x="650" y="38" width="204" height="32" rx="16" fill="#060B12" stroke="${pitch.color}" stroke-width="1.3"/>
    <text x="752" y="59" text-anchor="middle" font-family="${FONT}" font-size="12" font-weight="900" letter-spacing="1" fill="${pitch.color}">PITCH: ${pitch.name}</text>
    <rect x="48" y="92" width="376" height="122" rx="16" fill="#060B12" stroke="${st.phase === "bat" ? "#FACC15" : "#1E293B"}" stroke-width="${st.phase === "bat" ? 2 : 1.2}"/>
    <text x="236" y="128" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">${esc(user.club_name.toUpperCase().slice(0, 18))}</text>
    <text x="236" y="182" text-anchor="middle" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">${st.uRuns}/${st.uWkts}</text>
    <text x="236" y="204" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" fill="#34D399">${st.phase === "bat" ? "BATTING NOW" : "FIELDING"}</text>
    <rect x="476" y="92" width="376" height="122" rx="16" fill="#060B12" stroke="${st.phase === "bowl" ? "#FACC15" : "#1E293B"}" stroke-width="${st.phase === "bowl" ? 2 : 1.2}"/>
    <text x="664" y="128" text-anchor="middle" font-family="${FONT}" font-size="14" font-weight="800" fill="#94A3B8">${esc(stage.title)}</text>
    <text x="664" y="182" text-anchor="middle" font-family="${FONT}" font-size="44" font-weight="900" fill="#FFFFFF">${st.aRuns}/${st.aWkts}</text>
    <text x="664" y="204" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" fill="#38BDF8">${st.phase === "bowl" ? "BATTING NOW" : "FIELDING"}</text>
    <rect x="190" y="234" width="520" height="36" rx="18" fill="#111827" stroke="#FACC15" stroke-opacity="0.5"/>
    <text x="450" y="257" text-anchor="middle" font-family="${FONT}" font-size="13.5" font-weight="900" letter-spacing="1.5" fill="#FDE047">${statusText}</text>
    <text x="450" y="298" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" letter-spacing="2" fill="#94A3B8">LAST OVER BREAKDOWN</text>
    ${ballChips}
    <rect x="48" y="394" width="804" height="74" rx="16" fill="#140D24" stroke="#C084FC" stroke-opacity="0.7" stroke-width="1.5"/>
    <text x="450" y="422" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="900" letter-spacing="2.5" fill="#C084FC">MATCH ENGINE 2.0 · LIVE TRIGGER</text>
    <text x="450" y="452" text-anchor="middle" font-family="${FONT}" font-size="16" font-weight="900" fill="#FFFFFF">${esc(psBanner.toUpperCase())}</text>
  </svg>`;
}
