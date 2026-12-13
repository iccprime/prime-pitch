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

const MATRIX = [
  [ 1,  2, -2,  1, -1],
  [ 1,  1, -2,  2,  0],
  [ 2, -2,  1, -1,  2],
  [-1, -2,  2, -2,  3],
  [-2,  2,  1,  2, -2]
];

const PITCHES = {
  green: { name: "Green Seam", ico: "🟢", pace: 6, spin: -2, bat: -2 },
  dry:   { name: "Dry Turn", ico: "🟤", pace: -2, spin: 6, bat: -2 },
  flat:  { name: "Flat Belter", ico: "🟡", pace: -3, spin: -3, bat: 6 }
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function loadXi(env, userId) {
  const res = await env.DB.prepare(
    "SELECT * FROM club_cards WHERE user_id = ? AND xi_slot > 0 ORDER BY xi_slot ASC"
  ).bind(userId).all();
  return (res.results || []).map((r) => {
    const c = getCardById(r.card_id, r.upgrade);
    return c ? {
      uid: r.uid, ...c,
      runs: 0, balls: 0, fours: 0, sixes: 0, out: false,
      overs: 0, wkts: 0, conc: 0,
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
    curBalls: [], streakW: 0
  };
}

function getBowlers(team) {
  return team.xi.map((p, i) => ({ p, i })).sort((a, b) => b.p.bwl - a.p.bwl).slice(0, 6);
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
  const aggr = batT >= 3 ? 8 : batT === 2 ? 4 : 0;

  const wktProb = Math.max(0.03, Math.min(0.32, 0.095 - diff * 0.0025 + aggr * 0.006));
  const miles = [];
  let outcome = "0";

  batter.balls++;
  inn.ballInOver++;

  if (Math.random() < wktProb) {
    inn.wkts++;
    batter.out = true;
    bowler.wkts++;
    inn.streakW++;
    outcome = "W";

    if (!s.isSuperOver) {
      if (inn.streakW === 3) miles.push({ title: "HAT-TRICK!", player: bowler.name, stat: `${bowler.wkts}/${bowler.conc}`, club: bwlTeam.club, color: "#FF4D6D" });
      if (bowler.wkts === 3 && !bowler.m3w) { bowler.m3w = true; miles.push({ title: "3-WICKET HAUL", player: bowler.name, stat: `3/${bowler.conc}`, club: bwlTeam.club, color: "#34D399" }); }
      if (bowler.wkts === 5 && !bowler.m5w) { bowler.m5w = true; miles.push({ title: "5-WICKET HAUL", player: bowler.name, stat: `5/${bowler.conc}`, club: bwlTeam.club, color: "#F5B841" }); }
    }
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
    if (r === 4) batter.fours++;
    if (r === 6) batter.sixes++;
    outcome = String(r);

    if (!s.isSuperOver) {
      if (batter.runs >= 50 && !batter.m50) { batter.m50 = true; miles.push({ title: "HALF-CENTURY!", player: batter.name, stat: `${batter.runs} (${batter.balls})`, club: batTeam.club, color: "#38BDF8" }); }
      if (batter.runs >= 100 && !batter.m100) { batter.m100 = true; miles.push({ title: "CENTURY!", player: batter.name, stat: `${batter.runs} (${batter.balls})`, club: batTeam.club, color: "#F5B841" }); }
    }
    if (r % 2 === 1) [inn.striker, inn.nonStriker] = [inn.nonStriker, inn.striker];
  }

  inn.curBalls.push(outcome);
  s.lastBalls = [...inn.curBalls];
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

function matchCaption(s, banner = "") {
  const inn = s.inn;
  const batT = s[inn.bat];
  const bwlT = s[inn.bwl];
  const ovLimit = s.isSuperOver ? 1 : s.overs;
  const ovStr = `${inn.over}.${inn.ballInOver}/${ovLimit}`;
  const ballsLeft = Math.max(0, ovLimit * 6 - (inn.over * 6 + inn.ballInOver));
  const tgt = s.target ? `\n🎯  <b>Target:</b> ${s.target}  ·  Need <b>${Math.max(0, s.target - inn.runs)}</b> off <b>${ballsLeft}</b> balls` : "";
  const soTag = s.isSuperOver ? `🔥  <b>SUPER OVER #${s.soNum}</b>  (Ball-by-Ball)\n\n` : "";
  const lastRow = s.lastBalls?.length ? `\n📝  <b>Over Balls:</b>  ${s.lastBalls.join("  •  ")}` : "";

  let prompt = "";
  if (banner) {
    prompt = `\n\n${banner}`;
  } else if (inn.step === "bwl") {
    prompt = `\n\n⚾  <b>${esc(bwlT.club)}</b> — Select your bowler for Over ${inn.over + 1}:`;
  } else if (inn.step === "w_tac") {
    const bwl = bwlT.xi[inn.bowlerIdx];
    const ballTxt = s.isSuperOver ? `Ball ${inn.ballInOver + 1}/6` : `Over ${inn.over + 1}`;
    prompt = `\n\n⚾  <b>${esc(bwl.name)}</b> ready (${ballTxt})\n🔒  <b>${esc(bwlT.club)}</b> — Select Bowling Style (Hidden):`;
  } else if (inn.step === "b_tac") {
    const ballTxt = s.isSuperOver ? `Ball ${inn.ballInOver + 1}/6` : `Over ${inn.over + 1}`;
    prompt = `\n\n🔒  Bowling Style Locked (${ballTxt})\n🏏  <b>${esc(batT.club)}</b> — Select Batting Style (Hidden):`;
  }

  return (
    `${soTag}🏟️  <b>${esc(s.home.club)}  vs  ${esc(s.away.club)}</b>\n\n` +
    `📊  <b>${esc(batT.club)}</b>  —  <b>${inn.runs}/${inn.wkts}</b>  (${ovStr} ov)${tgt}${lastRow}${prompt}`
  );
}

function matchKb(s) {
  const inn = s.inn;
  const rows = [];
  if (inn.step === "bwl") {
    const bwls = getBowlers(s[inn.bwl]).filter((x) => s.isSuperOver || x.i !== inn.lastBowler);
    for (let i = 0; i < bwls.length; i += 2) {
      const r = [{ text: `⚾ ${bwls[i].p.name.split(" ").pop()} (${bwls[i].p.bwl})`, callback_data: `cm:bwl:${s.id}:${bwls[i].i}` }];
      if (bwls[i + 1]) r.push({ text: `⚾ ${bwls[i + 1].p.name.split(" ").pop()} (${bwls[i + 1].p.bwl})`, callback_data: `cm:bwl:${s.id}:${bwls[i + 1].i}` });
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

async function refreshHudPhoto(env, origin, chatId, s, banner = "", kb = null) {
  const png = cardPngUrl(origin, `/img/clubmatch?chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
  return tg(env, "editMessageMedia", {
    chat_id: chatId,
    message_id: s.msgId,
    media: { type: "photo", media: png, caption: matchCaption(s, banner), parse_mode: "HTML" },
    reply_markup: kb
  });
}

export async function startClubMatch(env, chatId, userId, firstName, overs = 5, replyToId = null) {
  const ex = await env.DB.prepare("SELECT * FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (ex && Date.now() - ex.updated_at < 15 * 60 * 1000) {
    return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ A Cricket Club match is already active! Use /resume or /forfeit." });
  }
  if (ex) await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();

  const { user } = await ensureClubUser(env, userId, firstName);
  const xi = await loadXi(env, userId);
  if (xi.length < 11) return tg(env, "sendMessage", { chat_id: chatId, reply_to_message_id: replyToId, text: "⚠️ Run /autoset first to fill all 11 XI slots!" });

  const id = randId();
  const state = {
    id, phase: "lobby", overs, pitch: "flat",
    home: { uid: userId, name: firstName, club: user.club_name, xi },
    away: null, innNum: 1, isSuperOver: false, soNum: 0,
    target: null, inn1: null, inn2: null, inn: null,
    lastBalls: [], tacLog: [], msgId: null
  };

  const sent = await tg(env, "sendMessage", {
    chat_id: chatId, reply_to_message_id: replyToId, parse_mode: "HTML",
    text:
      `🏟️  <b>CRICKET CLUB  ·  1v1 CHALLENGE</b>\n\n` +
      `👑  <b>Host (Home):</b> ${esc(user.club_name)}\n` +
      `🔒  <b>Hidden 5×5 Tactics</b>  ·  Revealed only in Post-Match PDF\n` +
      `🔥  <b>Final Over Ball-by-Ball</b>  ·  <b>Super Over</b> on Tie\n\n` +
      `<i>Tap a format below to accept the challenge:</i>`,
    reply_markup: {
      inline_keyboard: [
        [{ text: "⚡ 2 Ov (Blitz)", callback_data: `cm:join:${id}:2` }, { text: "🏏 5 Ov (Quick)", callback_data: `cm:join:${id}:5` }],
        [{ text: "🔥 10 Ov (T10)", callback_data: `cm:join:${id}:10` }, { text: "🏟️ 20 Ov (T20)", callback_data: `cm:join:${id}:20` }],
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
  const png = cardPngUrl(origin, `/img/clubmatch?chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
  const sent = await sendCardPhoto(env, chatId, png, matchCaption(s), matchKb(s), matchCaption(s));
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

// Pure-JS Native PDF 1.4 Generator (Zero dependencies, opens directly inside Telegram)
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

  line(p1, "PRIME PITCH - CRICKET CLUB TACTICAL REPORT", 15, true);
  line(p1, `${s.home.club.toUpperCase()}  vs  ${s.away.club.toUpperCase()}  (${s.overs} Overs · ${(PITCHES[s.pitch]?.name || "Flat")})`, 11, false);
  y -= 6;
  line(p1, `WINNER: ${winnerClub.toUpperCase()}   |   POTM: ${potm.name} (${potm.runs}r, ${potm.wkts}w)`, 11, true);
  y -= 10;

  const dumpTeam = (team) => {
    line(p1, `${team.club.toUpperCase()} SCORECARD`, 12, true);
    line(p1, "PLAYER                     BAT (BALLS)   4s/6s    BOWL (OV)", 9, true);
    for (const p of team.xi) {
      if (p.balls > 0 || p.overs > 0) {
        const nm = p.name.slice(0, 24).padEnd(26, " ");
        const bt = `${p.runs}(${p.balls})`.padEnd(13, " ");
        const bd = `${p.fours}/${p.sixes}`.padEnd(9, " ");
        const bw = `${p.wkts}/${p.conc} (${p.overs})`;
        line(p1, `${nm}${bt}${bd}${bw}`, 9, false);
      }
    }
    y -= 10;
  };
  dumpTeam(s.home);
  dumpTeam(s.away);
  pages.push(p1.join("\n"));

  // Page 2: Secret Tactics Revealed
  const p2 = [];
  y = 785;
  line(p2, "SECRET TACTICS REVEALED (OVER-BY-OVER LOG)", 14, true);
  line(p2, "INN / OV      BAT TACTIC       BWL TACTIC        EDGE         BALLS", 9, true);
  for (const t of (s.tacLog || []).slice(0, 46)) {
    const tag = String(t.tag).padEnd(14, " ");
    const bt = String(BAT_TACTICS[t.batT]?.name || "").padEnd(17, " ");
    const wt = String(BWL_TACTICS[t.bwlT]?.name || "").padEnd(18, " ");
    const ed = (t.adv > 0 ? "BATTER +" + t.adv : t.adv < 0 ? "BOWLER " + t.adv : "EVEN").padEnd(13, " ");
    line(p2, `${tag}${bt}${wt}${ed}${t.balls}`, 9, false);
  }
  pages.push(p2.join("\n"));

  // Assemble PDF binary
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
  for (const o of objs) {
    offsets.push(pdf.length);
    pdf += o + "\n";
  }
  const xrefPos = pdf.length;
  pdf += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i++) {
    pdf += String(offsets[i]).padStart(10, "0") + " 00000 n \n";
  }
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
  await env.DB.prepare("DELETE FROM club_matches WHERE chat_id = ?").bind(chatId).run();

  const allP = [...s.home.xi.map((p) => ({ ...p, club: s.home.club })), ...s.away.xi.map((p) => ({ ...p, club: s.away.club }))];
  allP.sort((a, b) => (b.runs + b.wkts * 25) - (a.runs + a.wkts * 25));
  const potm = allP[0];

  const stmts = [
    env.DB.prepare("UPDATE club_users SET wins = wins + 1, coins = coins + 120 WHERE user_id = ?").bind(winnerTeam.uid),
    env.DB.prepare("UPDATE club_users SET losses = losses + 1, coins = coins + 40 WHERE user_id = ?").bind(loserTeam.uid)
  ];
  for (const p of allP) {
    if (p.balls > 0 || p.overs > 0) {
      stmts.push(env.DB.prepare("UPDATE club_cards SET runs = runs + ?, wickets = wickets + ?, matches = matches + 1, potm = potm + ? WHERE uid = ?")
        .bind(p.runs, p.wkts, p.uid === potm.uid ? 1 : 0, p.uid));
    }
  }
  await env.DB.batch(stmts);

  const i1 = s.inn1, i2 = s.inn2 || s.inn;
  const t1 = s[i1.bat], t2 = s[i2.bat];
  const fullCap =
    `🏁  <b>FULL-TIME  ·  CRICKET CLUB</b>\n\n` +
    `🏆  <b>${esc(marginText)}</b>  (+120 🪙)\n\n` +
    `🏏  <b>${esc(t1.club)}:</b>  ${i1.runs}/${i1.wkts}  (${i1.over}.${i1.ballInOver} ov)\n` +
    `🏏  <b>${esc(t2.club)}:</b>  ${i2.runs}/${i2.wkts}  (${i2.over}.${i2.ballInOver} ov)\n` +
    `🏅  <b>POTM:</b>  ${esc(potm.name)}  (${potm.runs}r · ${potm.wkts}w)`;

  await tg(env, "editMessageCaption", { chat_id: chatId, message_id: s.msgId, caption: fullCap, parse_mode: "HTML", reply_markup: { inline_keyboard: [] } });

  const pdfBytes = buildMatchPdfBytes(s, winnerTeam.club, potm);
  const fname = `PrimePitch_${s.home.club.replace(/\W+/g, "")}_vs_${s.away.club.replace(/\W+/g, "")}.pdf`;
  return sendPdfDocument(env, chatId, fname, pdfBytes, `📄  <b>Official Match &amp; Secret Tactics Report</b>\n<i>Tap to view full scorecard &amp; hidden mind-game log.</i>`);
}

async function handleInningsEnd(env, origin, chatId, s) {
  const inn = s.inn;

  // Regular Innings 1 -> Regular Innings 2
  if (s.innNum === 1) {
    s.inn1 = inn;
    s.target = inn.runs + 1;
    s.innNum = 2;
    s.inn = makeInnings(inn.bwl, inn.bat, false);
    s.lastBalls = [];
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    return refreshHudPhoto(env, origin, chatId, s, `🔔  <b>INNINGS BREAK!</b>  ${esc(s[s.inn1.bat].club)} set <b>${s.target}</b> to win!`, matchKb(s));
  }

  // Regular Innings 2 -> Win or SUPER OVER!
  if (s.innNum === 2) {
    s.inn2 = inn;
    const t1 = s[s.inn1.bat], t2 = s[inn.bat];
    if (inn.runs > s.inn1.runs) return finalizeMatch(env, origin, chatId, s, t2, t1, `${t2.club} WON BY ${10 - inn.wkts} WICKETS!`);
    if (s.inn1.runs > inn.runs) return finalizeMatch(env, origin, chatId, s, t1, t2, `${t1.club} WON BY ${s.inn1.runs - inn.runs} RUNS!`);

    // TIE -> TRIGGER SUPER OVER!
    s.isSuperOver = true;
    s.soNum = 1;
    s.innNum = 3;
    s.target = null;
    s.inn = makeInnings(inn.bat, inn.bwl, true); // Chasing team bats first in SO
    s.lastBalls = [];
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    return refreshHudPhoto(env, origin, chatId, s, `🔥  <b>MATCH TIED! SUPER OVER #1 BEGINS!</b>\n<i>Ball-by-ball tactical picks · 2 wickets = All Out!</i>`, matchKb(s));
  }

  // Super Over Innings 1 -> Super Over Innings 2
  if (s.innNum === 3) {
    s.so1 = inn;
    s.target = inn.runs + 1;
    s.innNum = 4;
    s.inn = makeInnings(inn.bwl, inn.bat, true);
    s.lastBalls = [];
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
        return refreshHudPhoto(env, origin, chatId, s, `🔥  <b>SUPER OVER CHASE!</b>  Target: <b>${s.target}</b> off 6 balls!`, matchKb(s));
  }

  // Super Over Innings 2 -> Winner or ANOTHER Super Over!
  const t1 = s[s.so1.bat], t2 = s[inn.bat];
  if (inn.runs > s.so1.runs) return finalizeMatch(env, origin, chatId, s, t2, t1, `${t2.club} WON IN SUPER OVER #${s.soNum}!`);
  if (s.so1.runs > inn.runs) return finalizeMatch(env, origin, chatId, s, t1, t2, `${t1.club} WON IN SUPER OVER #${s.soNum}!`);

  s.soNum++;
  s.innNum = 3;
  s.target = null;
  s.inn = makeInnings(inn.bat, inn.bwl, true);
  s.lastBalls = [];
  await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
  return refreshHudPhoto(env, origin, chatId, s, `🤯  <b>SUPER OVER TIED! SUPER OVER #${s.soNum} BEGINS!</b>`, matchKb(s));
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
    return tg(env, "deleteMessage", { chat_id: chatId, message_id: s.msgId });
  }

  if (act === "join") {
    if (s.phase !== "lobby") return toast("Already started!", true);
    if (uid === s.home.uid) return toast("Wait for an opponent to accept!", true);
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
      text: `🏟️  <b>${esc(s.home.club)}  vs  ${esc(s.away.club)}</b>  (${s.overs} Overs)\n\n👑  <b>${esc(s.home.club)} (Home)</b> — Select the Pitch Surface:`,
      reply_markup: { inline_keyboard: [
        [{ text: "🟢 Green Seam", callback_data: `cm:pitch:${mid}:green` }, { text: "🟤 Dry Turn", callback_data: `cm:pitch:${mid}:dry` }],
        [{ text: "🟡 Flat Belter", callback_data: `cm:pitch:${mid}:flat` }]
      ] }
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
      text: `🪙  <b>TOSS TIME!</b>  (${PITCHES[s.pitch].ico} ${PITCHES[s.pitch].name})\n\n✈️  <b>${esc(s.away.club)} (Away)</b> wins the toss! Choose:`,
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
    s.inn = makeInnings(batFirst, bwlFirst, false);
    await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    await toast("Match Live!");

    try { await tg(env, "deleteMessage", { chat_id: chatId, message_id: s.msgId }); } catch {}
    const png = cardPngUrl(origin, `/img/clubmatch?chat=${encodeURIComponent(chatId)}&t=${Date.now()}`);
    const sent = await sendCardPhoto(env, chatId, png, matchCaption(s), matchKb(s), matchCaption(s));
    if (sent?.result?.message_id) {
      s.msgId = sent.result.message_id;
      await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
    }
    return;
  }

  if (s.phase !== "live") return toast("Not live!", true);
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
    return tg(env, "editMessageCaption", { chat_id: chatId, message_id: s.msgId, caption: matchCaption(s), parse_mode: "HTML", reply_markup: matchKb(s) });
  }

  const executePlay = async () => {
    const batT = inn.batPick, bwlT = inn.bwlPick;

    // MODE A: SUPER OVER (1 Ball at a Time with Tactical Picks)
    if (s.isSuperOver) {
      const res = simSingleBall(s, inn, batT, bwlT);
      s.tacLog.push({ tag: `SO${s.soNum}.${inn.ballInOver}`, batT, bwlT, adv: res.adv, balls: res.outcome });
      inn.batPick = null;
      inn.bwlPick = null;
      inn.step = "w_tac";

      const done = inn.ballInOver >= 6 || inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target);
      await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
      if (done) return handleInningsEnd(env, origin, chatId, s);
      return refreshHudPhoto(env, origin, chatId, s, "", matchKb(s));
    }

    // MODE B: 2ND INNINGS FINAL OVER — LIVE BALL-BY-BALL THRILLER!
    if (s.innNum === 2 && inn.over === s.overs - 1) {
      const allMiles = [];
      const ballsRec = [];
      for (let b = 0; b < 6; b++) {
        if (inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target)) break;
        const res = simSingleBall(s, inn, batT, bwlT);
        ballsRec.push(res.outcome);
        allMiles.push(...res.miles);
        await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
        const tag = res.outcome === "W" ? "💥 WICKET!" : res.outcome === "6" ? "🚀 MASSIVE SIX!" : res.outcome === "4" ? "⚡ CRACKING FOUR!" : `🏏 ${res.outcome} Run(s)`;
        await refreshHudPhoto(env, origin, chatId, s, `🔥  <b>FINAL OVER LIVE  ·  BALL ${b + 1}:</b>  ${tag}`, { inline_keyboard: [] });
        if (inn.wkts >= inn.maxWkts || (s.target && inn.runs >= s.target)) break;
        await sleep(1700);
      }
      s.tacLog.push({ tag: `I2 Ov${s.overs}`, batT, bwlT, adv: MATRIX[batT][bwlT], balls: ballsRec.join(" ") });
      await fireMilestones(env, origin, chatId, allMiles);
      finishOver(inn);
      return handleInningsEnd(env, origin, chatId, s);
    }

    // MODE C: STANDARD FULL OVER SIM (Hidden Tactics)
    const allMiles = [];
    const ballsRec = [];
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
    return refreshHudPhoto(env, origin, chatId, s, "", matchKb(s));
  };

  if (act === "afk") {
    const wait = 45000 - (Date.now() - row.updated_at);
    if (wait > 0) return toast(`⏳ Auto-Play unlocks in ${Math.ceil(wait / 1000)}s`, true);
    if (inn.bowlerIdx < 0) inn.bowlerIdx = getBowlers(s[inn.bwl]).find((x) => s.isSuperOver || x.i !== inn.lastBowler).i;
    if (inn.bwlPick === null) inn.bwlPick = Math.floor(Math.random() * 5);
    if (inn.batPick === null) inn.batPick = Math.floor(Math.random() * 5);
    await toast("⏱️ Auto-played AFK turn!");
    return executePlay();
  }

  if (act === "tac") {
    const side = parts[3], pick = parseInt(parts[4], 10);
    if (side === "w") {
      if (uid !== bwlUid) return toast("Only the bowling captain picks Bowling Style!", true);
      if (inn.step !== "w_tac") return toast("Already locked!");
      inn.bwlPick = pick;
      inn.step = "b_tac";
      await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ?").bind(JSON.stringify(s), Date.now(), chatId).run();
      await toast("🔒 Bowling Style locked!");
      return tg(env, "editMessageCaption", { chat_id: chatId, message_id: s.msgId, caption: matchCaption(s), parse_mode: "HTML", reply_markup: matchKb(s) });
    }
    if (side === "b") {
      if (uid !== batUid) return toast("Only the batting captain picks Batting Style!", true);
      if (inn.step !== "b_tac") return toast("Wait for bowling captain!");
      inn.batPick = pick;
      const lock = await env.DB.prepare("UPDATE club_matches SET state_json = ?, updated_at = ? WHERE chat_id = ? AND updated_at = ?")
        .bind(JSON.stringify(s), Date.now(), chatId, row.updated_at).run();
      if (!lock.meta?.changes) return toast("Simulating...");
      await toast("🔒 Batting Style locked! Simming...");
      return executePlay();
    }
  }
}

export async function renderMatchHudSvg(env, chatId) {
  const row = await env.DB.prepare("SELECT state_json FROM club_matches WHERE chat_id = ?").bind(chatId).first();
  if (!row) return `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460"><rect width="800" height="460" fill="#08090D"/></svg>`;
  const s = JSON.parse(row.state_json);
  const inn = s.inn;
  const batT = s[inn.bat], bwlT = s[inn.bwl];
  const p1 = batT.xi[inn.striker] || batT.xi[0];
  const bwl = inn.bowlerIdx >= 0 ? bwlT.xi[inn.bowlerIdx] : bwlT.xi[inn.lastBowler >= 0 ? inn.lastBowler : 0];
  const pitch = PITCHES[s.pitch] || PITCHES.flat;
  const ovLimit = s.isSuperOver ? 1 : s.overs;
  const ballsBowled = inn.over * 6 + inn.ballInOver;
  const crr = ballsBowled > 0 ? ((inn.runs / ballsBowled) * 6).toFixed(1) : "0.0";
  const ballsLeft = Math.max(0, ovLimit * 6 - ballsBowled);

  const bubbles = (s.lastBalls || []).slice(-6).map((b, i) => {
    const cx = 250 + i * 60;
    const fill = b === "W" ? "#E11D48" : b === "6" ? "#D4AF37" : b === "4" ? "#0284C7" : b === "0" ? "#1E2230" : "#334155";
    const tCol = b === "6" ? "#08090D" : "#FFFFFF";
    return `<circle cx="${cx}" cy="388" r="21" fill="${fill}" stroke="#D4AF37" stroke-opacity="0.35"/><text x="${cx}" y="395" fill="${tCol}" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" text-anchor="middle">${esc(b)}</text>`;
  }).join("");

  const badge = s.isSuperOver ? `SUPER OVER #${s.soNum}` : `${s.overs} OVERS · ${pitch.name.toUpperCase()}`;
  const tgtBox = s.target
    ? `<rect x="470" y="102" width="286" height="92" rx="14" fill="#141824" stroke="#D4AF37" stroke-opacity="0.5"/>
       <text x="613" y="136" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="2" text-anchor="middle">TARGET ${s.target}</text>
       <text x="613" y="174" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">NEED ${Math.max(0, s.target - inn.runs)} OFF ${ballsLeft}B</text>`
    : `<rect x="470" y="102" width="286" height="92" rx="14" fill="#141824" stroke="#D4AF37" stroke-opacity="0.3"/>
       <text x="613" y="136" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" letter-spacing="2" text-anchor="middle">1ST INNINGS</text>
       <text x="613" y="174" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900" text-anchor="middle">CRR ${crr}</text>`;

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="460" viewBox="0 0 800 460">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#141722"/><stop offset="100%" stop-color="#07080C"/></linearGradient>
    <radialGradient id="gl" cx="50%" cy="20%" r="70%"><stop offset="0%" stop-color="#D4AF37" stop-opacity="0.16"/><stop offset="100%" stop-color="#07080C" stop-opacity="0"/></radialGradient>
  </defs>
  <rect width="800" height="460" fill="url(#bg)"/>
  <rect width="800" height="460" fill="url(#gl)"/>
  <rect x="18" y="18" width="764" height="424" rx="18" fill="none" stroke="#D4AF37" stroke-opacity="0.4" stroke-width="1.5"/>

  <text x="44" y="60" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="900" letter-spacing="3">${esc(s.home.club.toUpperCase())}  VS  ${esc(s.away.club.toUpperCase())}</text>
  <text x="756" y="60" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="2" text-anchor="end">${esc(badge)}</text>
  <line x1="44" y1="78" x2="756" y2="78" stroke="#D4AF37" stroke-opacity="0.25"/>

  <text x="44" y="120" fill="#CBD5E1" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="800" letter-spacing="2">${esc(batT.club.toUpperCase())}</text>
  <text x="44" y="192" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="76" font-weight="900">${inn.runs}/${inn.wkts}</text>
  <text x="275" y="190" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="800">(${inn.over}.${inn.ballInOver}/${ovLimit})</text>

  ${tgtBox}

  <line x1="44" y1="224" x2="756" y2="224" stroke="#D4AF37" stroke-opacity="0.2"/>

  <rect x="44" y="246" width="320" height="86" rx="12" fill="#11131C" stroke="#38BDF8" stroke-opacity="0.35"/>
  <text x="64" y="274" fill="#38BDF8" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" letter-spacing="2">STRIKER  ·  BAT ${p1.bat}</text>
  <text x="64" y="312" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900">${esc(p1.name.slice(0, 15))}  ${p1.runs}*(${p1.balls})</text>

  <text x="400" y="298" fill="#D4AF37" font-family="Arial,Helvetica,sans-serif" font-size="20" font-weight="900" text-anchor="middle">VS</text>

  <rect x="436" y="246" width="320" height="86" rx="12" fill="#11131C" stroke="#F5B841" stroke-opacity="0.35"/>
  <text x="456" y="274" fill="#F5B841" font-family="Arial,Helvetica,sans-serif" font-size="12" font-weight="800" letter-spacing="2">BOWLER  ·  BWL ${bwl.bwl}</text>
  <text x="456" y="312" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="24" font-weight="900">${esc(bwl.name.slice(0, 15))}  ${bwl.wkts}/${bwl.conc}</text>

  <text x="44" y="394" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="800" letter-spacing="3">OVER TIMELINE</text>
  ${bubbles || `<text x="400" y="394" fill="#64748B" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="700" text-anchor="middle">Waiting for first delivery...</text>`}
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
  <text x="400" y="176" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="50" font-weight="900" text-anchor="middle">${esc(player.toUpperCase())}</text>
  <text x="400" y="246" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${esc(stat)}</text>
  <text x="400" y="302" fill="#94A3B8" font-family="Arial,Helvetica,sans-serif" font-size="16" font-weight="800" letter-spacing="4" text-anchor="middle">${esc(club.toUpperCase())}  ·  CRICKET CLUB</text>
</svg>`;
                                                                                                          }
         
