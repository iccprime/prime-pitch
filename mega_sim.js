import { MP1 } from "./mp1.js";
import { MP2 } from "./mp2.js";

export const MEGA_POOL = [...MP1, ...MP2];
export const POOL_MAP = Object.fromEntries(MEGA_POOL.map((p) => [p.id, p]));

export const FRANCHISES = ["MI", "CSK", "RCB", "KKR", "SRH", "RR", "DC", "PBKS", "GT", "LSG"];

export function countRoles(squadIds) {
  const c = { BAT: 0, AR: 0, WK: 0, FAST: 0, SPIN: 0, OS: 0 };
  for (const id of squadIds) {
    const p = POOL_MAP[id];
    if (!p) continue;
    c[p.role] = (c[p.role] || 0) + 1;
    if (p.os) c.OS++;
  }
  return c;
}

export function getCoachTip(squadIds) {
  const c = countRoles(squadIds);
  const need = Math.max(0, 18 - squadIds.length);
  const gaps = [];
  if (c.WK < 1) gaps.push("1 WK");
  if (c.BAT < 4) gaps.push(`${4 - c.BAT} BAT`);
  if (c.AR < 3) gaps.push(`${3 - c.AR} AR`);
  if (c.FAST < 3) gaps.push(`${3 - c.FAST} FAST`);
  if (c.SPIN < 2) gaps.push(`${2 - c.SPIN} SPIN`);

  if (need === 0 && !gaps.length) return "Balanced core! Add backup depth up to 24.";
  const prefix = need > 0 ? `Need ${need} more` : "Min 18 met";
  return gaps.length ? `${prefix} • Missing: ${gaps.slice(0, 3).join(", ")}` : `${prefix} • Good balance!`;
}

export function maxSafeBid(purse, squadLen) {
  const neededAfterThis = Math.max(0, 18 - squadLen - 1);
  return Math.max(0, Number((purse - neededAfterThis * 0.5).toFixed(2)));
}

export function pickDynamicXI(squadIds, pitch, formMap) {
  const players = squadIds.map((id) => POOL_MAP[id]).filter(Boolean);
  const scorePlayer = (p) => {
    const form = formMap[p.id] || 0;
    let base = p.role === "BAT" || p.role === "WK"
      ? p.bat * 0.75 + p.clutch * 0.25
      : p.role === "AR"
      ? (p.bat + p.bowl) * 0.45 + p.clutch * 0.15
      : p.bowl * 0.75 + p.clutch * 0.25;

    if (pitch.includes("BATTING") && (p.role === "BAT" || p.role === "WK")) base += 6;
    if (pitch.includes("PACE") && p.role === "FAST") base += 8;
    if (pitch.includes("SPIN") && p.role === "SPIN") base += 8;
    return base + form;
  };

  const ranked = [...players].sort((a, b) => scorePlayer(b) - scorePlayer(a));
  const xi = [];
  const used = new Set();
  let osCount = 0;

  const canAdd = (p) => !used.has(p.id) && (!p.os || osCount < 4) && xi.length < 11;
  const add = (p) => { xi.push(p); used.add(p.id); if (p.os) osCount++; };

  // 1. At least 1 WK
  const wk = ranked.find((p) => p.role === "WK" && canAdd(p));
  if (wk) add(wk);

  // 2. At least 5 bowling options (FAST, SPIN, AR)
  let bowlers = xi.filter((p) => ["FAST", "SPIN", "AR"].includes(p.role)).length;
  for (const p of ranked) {
    if (bowlers >= 5) break;
    if (["FAST", "SPIN", "AR"].includes(p.role) && canAdd(p)) { add(p); bowlers++; }
  }

  // 3. Fill remaining slots with highest pitch+form rated players
  for (const p of ranked) {
    if (xi.length >= 11) break;
    if (canAdd(p)) add(p);
  }

  // Fallback if squad has unusual OS ratio
  for (const p of ranked) {
    if (xi.length >= 11) break;
    if (!used.has(p.id)) { xi.push(p); used.add(p.id); }
  }

  const droppedCold = players.filter((p) => !used.has(p.id) && (formMap[p.id] || 0) < 0).slice(0, 2);
  return { xi, droppedCold };
}

export function simulateMatch(team1, team2, stage, formMap, pottMap) {
  const pitches = ["🏏 BATTING PARADISE", "⚡ PACE & BOUNCE", "🌀 SPIN TRACK"];
  const pitch = pitches[Math.floor(Math.random() * pitches.length)];

  const { xi: xi1, droppedCold: drop1 } = pickDynamicXI(team1.squad, pitch, formMap);
  const { xi: xi2, droppedCold: drop2 } = pickDynamicXI(team2.squad, pitch, formMap);

  const calcStrength = (xi, oppXi) => {
    const batAvg = xi.reduce((s, p) => s + p.bat + (formMap[p.id] || 0) * 0.5, 0) / Math.max(1, xi.length);
    const oppBowl = oppXi.filter((p) => ["FAST", "SPIN", "AR"].includes(p.role))
      .slice(0, 5).reduce((s, p) => s + p.bowl + (formMap[p.id] || 0) * 0.5, 0) / 5;
    const clutch = xi.reduce((s, p) => s + p.clutch, 0) / Math.max(1, xi.length);
    const pitchMod = pitch.includes("BATTING") ? 18 : pitch.includes("SPIN") ? -10 : -4;
    const purseBonus = Math.min(3, (team1.purse || 0) * 0.05);
    const raw = 158 + (batAvg - oppBowl) * 0.9 + (clutch - 85) * 0.6 + pitchMod + purseBonus + (Math.random() * 34 - 17);
    const runs = Math.max(122, Math.min(238, Math.round(raw)));
    const wkts = Math.max(2, Math.min(10, Math.round(5 + (oppBowl - batAvg) * 0.08 + (Math.random() * 4 - 2))));
    return { runs, wkts };
  };

  const inn1 = calcStrength(xi1, xi2);
  const inn2 = calcStrength(xi2, xi1);
  if (inn1.runs === inn2.runs) inn2.runs += Math.random() > 0.5 ? 4 : -4;

  const t1Won = inn1.runs > inn2.runs;
  const winner = t1Won ? team1.code : team2.code;
  const margin = t1Won ? `${inn1.runs - inn2.runs} RUNS` : `${Math.max(1, 10 - inn2.wkts)} WKTS`;

  const winXi = t1Won ? xi1 : xi2;
  const allXi = [...xi1, ...xi2];

  const topBatP = [...allXi].sort((a, b) => (b.bat + Math.random() * 20) - (a.bat + Math.random() * 20))[0];
  const batRuns = Math.max(38, Math.min(108, Math.round(topBatP.bat * 0.68 + Math.random() * 28)));
  const batBalls = Math.max(22, Math.round(batRuns / (1.35 + Math.random() * 0.45)));

  const bowlers = allXi.filter((p) => ["FAST", "SPIN", "AR"].includes(p.role));
  const topBowlP = [...bowlers].sort((a, b) => (b.bowl + Math.random() * 20) - (a.bowl + Math.random() * 20))[0] || allXi[0];
  const bowlWkts = Math.max(2, Math.min(5, Math.round(2 + Math.random() * 2.4)));
  const bowlRuns = Math.max(14, Math.min(36, Math.round(34 - bowlWkts * 3 + Math.random() * 10)));

  const motmP = [...winXi].sort((a, b) => (Math.max(b.bat, b.bowl) + b.clutch * 0.3 + Math.random() * 18) - (Math.max(a.bat, a.bowl) + a.clutch * 0.3 + Math.random() * 18))[0];
  const isBowlerMotm = ["FAST", "SPIN"].includes(motmP.role);
  const motmStat = isBowlerMotm ? `${bowlWkts}/${bowlRuns} (4.0)` : `${batRuns} (${batBalls})`;

  // Update live form (+8 hot, -8 cold) & POTT points
  formMap[motmP.id] = 8;
  formMap[topBatP.id] = 8;
  formMap[topBowlP.id] = 8;
  const flop = allXi[Math.floor(Math.random() * allXi.length)];
  if (flop && flop.id !== motmP.id) formMap[flop.id] = -8;

  pottMap[motmP.id] = (pottMap[motmP.id] || 0) + 3;
  pottMap[topBatP.id] = (pottMap[topBatP.id] || 0) + 2;
  pottMap[topBowlP.id] = (pottMap[topBowlP.id] || 0) + 2;

  return {
    stage, pitch,
    t1: team1.code, t2: team2.code,
    s1: `${inn1.runs}/${inn1.wkts}`,
    s2: `${inn2.runs}/${inn2.wkts}`,
    winner, margin,
    motm: motmP.name, motmStat,
    topBat: `${topBatP.name} ${batRuns}(${batBalls})`,
    topBowl: `${topBowlP.name} ${bowlWkts}/${bowlRuns}`,
    xi1: xi1.map((p) => `${p.name}${formMap[p.id] > 0 ? "🔥" : ""}`),
    xi2: xi2.map((p) => `${p.name}${formMap[p.id] > 0 ? "🔥" : ""}`),
    dropped: [...drop1, ...drop2].map((p) => p.name)
  };
                          }
      
