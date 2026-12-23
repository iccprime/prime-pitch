import { esc, tg, cardPngUrl, sendCardPhoto } from "./data.js";
import { getCardById } from "./club_pool.js";
import { ensureClubUser } from "./club.js";
import { renderCard2Svg, getCardPlayStyles } from "./club_styles.js";
import { fetchPlayerPhoto } from "./hilo.js";

export const CLUB_EVO_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_evo_lab (
    user_id TEXT PRIMARY KEY,
    card_uid INTEGER,
    card_id TEXT,
    stage INTEGER DEFAULT 0,
    prog INTEGER DEFAULT 0,
    completed_count INTEGER DEFAULT 0,
    updated_at INTEGER
  )`
];

let _evoMigrated = false;
async function ensureEvoSchema(env) {
  if (_evoMigrated) return;
  for (const q of CLUB_EVO_SQLS) {
    try { await env.DB.prepare(q).run(); } catch {}
  }
  _evoMigrated = true;
}

const EVO_STAGES = {
  1: { goal: 1, boost: 2, drillCost: 250, label: "STAGE 1 (+2 OVR)", task: "Win 1 /play match OR run Training Drill" },
  2: { goal: 2, boost: 3, drillCost: 450, label: "STAGE 2 (+3 OVR)", task: "Win 2 /play matches OR run Elite Drill" }
};

async function getEvoRow(env, userId) {
  await ensureEvoSchema(env);
  let row = await env.DB.prepare("SELECT * FROM club_evo_lab WHERE user_id = ?").bind(String(userId)).first();
  if (!row) {
    await env.DB.prepare(
      "INSERT OR IGNORE INTO club_evo_lab (user_id, card_uid, card_id, stage, prog, completed_count, updated_at) VALUES (?, 0, '', 0, 0, 0, ?)"
    ).bind(String(userId), Date.now()).run();
    row = { user_id: String(userId), card_uid: 0, card_id: "", stage: 0, prog: 0, completed_count: 0 };
  }
  return row;
}

// Call from club_match.js on PvP win to auto-advance active EVO
export async function trackEvoWin(env, userId) {
  await ensureEvoSchema(env);
  const row = await env.DB.prepare("SELECT * FROM club_evo_lab WHERE user_id = ? AND stage IN (1, 2)").bind(String(userId)).first();
  if (!row) return null;
  const st = EVO_STAGES[row.stage];
  if (!st || row.prog >= st.goal) return null;
  const nextProg = Math.min(st.goal, (row.prog || 0) + 1);
  await env.DB.prepare("UPDATE club_evo_lab SET prog = ?, updated_at = ? WHERE user_id = ?")
    .bind(nextProg, Date.now(), String(userId)).run();
  const c = getCardById(row.card_id, 0);
  if (nextProg >= st.goal) return `🧬 <b>EVO READY!</b> ${esc(c?.name || "Player")} Stage ${row.stage} ready to claim in /clubevo!`;
  return `🧬 <b>EVO Progress:</b> ${esc(c?.name || "Player")} (${nextProg}/${st.goal} wins)`;
}

async function getEligibleCards(env, userId) {
  const res = await env.DB.prepare(
    "SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE user_id = ? AND xi_slot >= 0 AND upgrade = 0"
  ).bind(String(userId)).all();
  return (res.results || [])
    .map((r) => ({ ...r, card: getCardById(r.card_id, r.upgrade || 0) }))
    .filter((x) => x.card && x.card.ovr >= 75 && x.card.ovr <= 84)
    .sort((a, b) => b.card.ovr - a.card.ovr);
}

function buildEvoView(user, evo, cardRow, eligible) {
  const uid = user.user_id;

  // Active Evolution in progress
  if (evo.stage >= 1 && evo.stage <= 2 && cardRow) {
    const c = getCardById(cardRow.card_id, cardRow.upgrade || 0);
    const st = EVO_STAGES[evo.stage];
    const ready = (evo.prog || 0) >= st.goal;
    const targetOvr = Math.min(99, c.ovr + st.boost);
    const rows = [];

    if (ready) {
      rows.push([{ text: `🧬 CLAIM ${st.label} → ${targetOvr} OVR`, callback_data: `ev:claim:${uid}` }]);
    } else {
      rows.push([{ text: `⚡ Instant Training Drill (-${st.drillCost} 🪙)`, callback_data: `ev:drill:${uid}` }]);
    }
    rows.push([
      { text: "🔄 Refresh", callback_data: `ev:hub:${uid}` },
      { text: "❌ Cancel EVO", callback_data: `ev:can:${uid}` }
    ]);

    const cap =
      `🧬 <b>EVOLUTION LAB · ACTIVE PROJECT</b>\n` +
      `⭐ <b>${esc(c.name)}</b> (${c.ovr} → <b>${targetOvr} OVR</b> · ${c.role})\n` +
      `📊 <b>${st.label}:</b> <code>${evo.prog || 0} / ${st.goal}</code> Wins\n` +
      `🪙 Wallet: <code>${(user.coins || 0).toLocaleString()}</code>  ·  Completed EVOs: <b>${evo.completed_count || 0}</b>\n\n` +
      `<i>${ready ? "Milestone complete! Tap Claim below to evolve your card." : st.task}</i>`;

    return { cap, kb: { inline_keyboard: rows }, view: "active" };
  }

  // No active Evolution -> Show eligible 75-84 OVR picker
  const rows = [];
  const top = eligible.slice(0, 6);
  for (let i = 0; i < top.length; i += 2) {
    const r = [];
    for (const x of top.slice(i, i + 2)) {
      const tag = x.xi_slot > 0 ? "XI" : "BN";
      r.push({
        text: `🧬 ${x.card.name.split(" ").pop()} (${x.card.ovr} ${tag})`,
        callback_data: `ev:pick:${uid}:${x.uid}`
      });
    }
    rows.push(r);
  }
  rows.push([{ text: "🔄 Refresh Lab", callback_data: `ev:hub:${uid}` }]);

  const cap =
    `🧬 <b>PLAYER EVOLUTION LAB</b>\n` +
    `🏟️ <b>${esc(user.club_name)}</b>  ·  Completed EVOs: <b>${evo.completed_count || 0}</b>  ·  🪙 <code>${(user.coins || 0).toLocaleString()}</code>\n\n` +
    (top.length
      ? `<i>Pick any un-upgraded <b>75–84 OVR</b> player below to evolve them <b>+5 OVR</b> across 2 stages!</i>`
      : `<i>No eligible 75–84 OVR (+0) players found. Use /scout or packs to find a candidate!</i>`);

  return { cap, kb: { inline_keyboard: rows }, view: "hub" };
}

export async function showClubEvo(env, origin, chatId, userId, firstName, replyToId = null) {
  const { user } = await ensureClubUser(env, userId, firstName);
  const evo = await getEvoRow(env, userId);
  const cardRow = evo.card_uid
    ? await env.DB.prepare("SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE uid = ? AND user_id = ?").bind(evo.card_uid, String(userId)).first()
    : null;
  const eligible = evo.stage ? [] : await getEligibleCards(env, userId);
  const v = buildEvoView(user, evo, cardRow, eligible);
  const png = cardPngUrl(origin, `/img/clubevo?v=${v.view}&user=${encodeURIComponent(userId)}&t=${Date.now()}`);
  return sendCardPhoto(env, chatId, png, v.cap, v.kb, v.cap, replyToId);
}

export async function handleClubEvoCallback(env, origin, cb) {
  await ensureEvoSchema(env);
  const parts = (cb.data || "").split(":");
  const act = parts[1];
  const ownerId = parts[2];
  const uid = String(cb.from.id);
  const name = cb.from.first_name || "Manager";
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;

  const toast = (text, alert = false) =>
    tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (uid !== ownerId) return toast("Type /clubevo to open your own Evolution Lab!", true);

  const swapMedia = (path, caption, reply_markup) =>
    tg(env, "editMessageMedia", {
      chat_id: chatId,
      message_id: msgId,
      media: { type: "photo", media: cardPngUrl(origin, path), caption, parse_mode: "HTML" },
      reply_markup
    });

  const { user } = await ensureClubUser(env, uid, name);
  let evo = await getEvoRow(env, uid);

  if (act === "pick") {
    if (evo.stage >= 1 && evo.stage <= 2) return toast("Finish or cancel your active EVO first!", true);
    const cuid = parseInt(parts[3] || "0", 10);
    const row = await env.DB.prepare("SELECT uid, card_id, upgrade FROM club_cards WHERE uid = ? AND user_id = ? AND xi_slot >= 0").bind(cuid, uid).first();
    if (!row || row.upgrade > 0) return toast("Player is no longer eligible!", true);
    const c = getCardById(row.card_id, 0);
    if (!c || c.ovr < 75 || c.ovr > 84) return toast("Only 75–84 OVR players can enter EVO Lab!", true);

    await env.DB.prepare("UPDATE club_evo_lab SET card_uid = ?, card_id = ?, stage = 1, prog = 0, updated_at = ? WHERE user_id = ?")
      .bind(row.uid, row.card_id, Date.now(), uid).run();
    evo = await getEvoRow(env, uid);
    await toast(`🧬 ${c.name} entered Evolution Lab!`);
    const v = buildEvoView(user, evo, row, []);
    return swapMedia(`/img/clubevo?v=active&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "can") {
    await env.DB.prepare("UPDATE club_evo_lab SET card_uid = 0, card_id = '', stage = 0, prog = 0, updated_at = ? WHERE user_id = ?")
      .bind(Date.now(), uid).run();
    evo = await getEvoRow(env, uid);
    const eligible = await getEligibleCards(env, uid);
    await toast("Evolution project cancelled.");
    const v = buildEvoView(user, evo, null, eligible);
    return swapMedia(`/img/clubevo?v=hub&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "drill") {
    if (evo.stage !== 1 && evo.stage !== 2) return toast("No active EVO!", true);
    const st = EVO_STAGES[evo.stage];
    const pay = await env.DB.prepare("UPDATE club_users SET coins = coins - ? WHERE user_id = ? AND coins >= ?")
      .bind(st.drillCost, uid, st.drillCost).run();
    if (!pay.meta?.changes) return toast(`Need ${st.drillCost} Pitch Coins for Training Drill!`, true);
    await env.DB.prepare("UPDATE club_evo_lab SET prog = ?, updated_at = ? WHERE user_id = ?")
      .bind(st.goal, Date.now(), uid).run();
    evo = await getEvoRow(env, uid);
    const freshUser = (await ensureClubUser(env, uid, name)).user;
    const cardRow = await env.DB.prepare("SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE uid = ? AND user_id = ?").bind(evo.card_uid, uid).first();
    await toast("⚡ Training Drill complete! Tap Claim!");
    const v = buildEvoView(freshUser, evo, cardRow, []);
    return swapMedia(`/img/clubevo?v=active&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
  }

  if (act === "claim") {
    if (evo.stage !== 1 && evo.stage !== 2) return toast("No active EVO!", true);
    const st = EVO_STAGES[evo.stage];
    if ((evo.prog || 0) < st.goal) return toast("Complete the milestone first!", true);

    const cardRow = await env.DB.prepare("SELECT uid, card_id, upgrade FROM club_cards WHERE uid = ? AND user_id = ?").bind(evo.card_uid, uid).first();
    if (!cardRow) return toast("Card not found in club!", true);

    const nextUpg = Math.min(5, (cardRow.upgrade || 0) + st.boost);
    await env.DB.prepare("UPDATE club_cards SET upgrade = ? WHERE uid = ?").bind(nextUpg, cardRow.uid).run();

    const evolved = getCardById(cardRow.card_id, nextUpg);
    const styles = getCardPlayStyles(evolved);
    const psLine = styles.length ? `\n✨ <b>Unlocked PlayStyle:</b> ${styles.map((p) => `${p.emoji} ${p.name}`).join(" · ")}` : "";

    if (evo.stage === 1) {
      await env.DB.prepare("UPDATE club_evo_lab SET stage = 2, prog = 0, updated_at = ? WHERE user_id = ?")
        .bind(Date.now(), uid).run();
      await toast(`🧬 Stage 1 Complete! ${evolved.name} is now ${evolved.ovr} OVR!`);
      evo = await getEvoRow(env, uid);
      const v = buildEvoView(user, evo, { ...cardRow, upgrade: nextUpg }, []);
      return swapMedia(`/img/clubevo?v=active&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
    }

    // Stage 2 complete -> Full Emerald-Neon EVO Card Reveal!
    await env.DB.prepare(
      "UPDATE club_evo_lab SET card_uid = 0, card_id = '', stage = 0, prog = 0, completed_count = completed_count + 1, updated_at = ? WHERE user_id = ?"
    ).bind(Date.now(), uid).run();

    await toast(`🧬 EVOLUTION COMPLETE! ${evolved.name} → ${evolved.ovr} OVR!`);
    const cap =
      `🧬 <b>EVOLUTION COMPLETE!</b>\n` +
      `⭐ <b>${esc(evolved.name)}</b> evolved to <b>${evolved.ovr} OVR (+${nextUpg})</b>${psLine}\n` +
      `<i>Your Emerald-Neon EVO star is ready for /xi and /play!</i>`;
    const kb = {
      inline_keyboard: [[
        { text: "🧬 Start Next EVO", callback_data: `ev:hub:${uid}` },
        { text: "📋 Playing XI", callback_data: `cb:xi:${uid}` }
      ]]
    };
    return swapMedia(`/img/clubevo?v=done&cid=${encodeURIComponent(cardRow.card_id)}&upg=${nextUpg}&t=${Date.now()}`, cap, kb);
  }

  // Default: hub refresh
  const cardRow = evo.card_uid
    ? await env.DB.prepare("SELECT uid, card_id, xi_slot, upgrade FROM club_cards WHERE uid = ? AND user_id = ?").bind(evo.card_uid, uid).first()
    : null;
  const eligible = evo.stage ? [] : await getEligibleCards(env, uid);
  await toast("Refreshed Evolution Lab");
  const v = buildEvoView(user, evo, cardRow, eligible);
  return swapMedia(`/img/clubevo?v=${v.view}&user=${encodeURIComponent(uid)}&t=${Date.now()}`, v.cap, v.kb);
}

// =========================================================================
// SVG RENDERER (EMERALD-NEON EVO CARD + LAB DASHBOARD)
// =========================================================================
export async function renderClubEvoSvg(env, sp) {
  await ensureEvoSchema(env);
  const v = sp.get("v") || "hub";
  const FONT = "system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";

  if (v === "done") {
    const cid = sp.get("cid") || "";
    const upg = parseInt(sp.get("upg") || "5", 10);
    const card = getCardById(cid, upg);
    if (card) {
      let photo = null;
      try { photo = await fetchPlayerPhoto(card.name); } catch {}
      return renderCard2Svg(card, photo, { isEvo: true, upgrade: upg });
    }
  }

  const userId = String(sp.get("user") || "");
  const user = await env.DB.prepare("SELECT club_name, coins FROM club_users WHERE user_id = ?").bind(userId).first()
    || { club_name: "MY CLUB", coins: 0 };
  const evo = await getEvoRow(env, userId);

  if (v === "active" && evo.card_id) {
    const row = await env.DB.prepare("SELECT upgrade FROM club_cards WHERE uid = ?").bind(evo.card_uid).first();
    const upg = row?.upgrade || 0;
    const c = getCardById(evo.card_id, upg);
    const st = EVO_STAGES[evo.stage] || EVO_STAGES[1];
    const pct = Math.min(1, (evo.prog || 0) / st.goal);
    const barW = Math.round(pct * 760);

    return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="480" viewBox="0 0 900 480">
      <rect width="900" height="480" fill="#030B09"/>
      <rect x="20" y="20" width="860" height="440" rx="22" fill="#061712" stroke="#10B981" stroke-width="2"/>
      <text x="50" y="64" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="3" fill="#34D399">PRIME PITCH 2.0 · EVOLUTION LAB</text>
      <text x="50" y="114" font-family="${FONT}" font-size="38" font-weight="900" fill="#FFFFFF">${esc(c.name.toUpperCase())}</text>
      <text x="50" y="144" font-family="${FONT}" font-size="15" font-weight="800" fill="#6EE7B7">${c.role} · ${c.nat} · ${st.label}</text>

      <rect x="640" y="46" width="210" height="96" rx="16" fill="#03120E" stroke="#34D399" stroke-width="1.6"/>
      <text x="745" y="74" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">EVOLUTION BOOST</text>
      <text x="745" y="120" text-anchor="middle" font-family="${FONT}" font-size="34" font-weight="900" fill="#34D399">${c.ovr} → ${Math.min(99, c.ovr + st.boost)}</text>

      <rect x="50" y="188" width="800" height="122" rx="16" fill="#04100D" stroke="#059669" stroke-width="1.4"/>
      <text x="70" y="222" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="1.5" fill="#6EE7B7">MILESTONE PROGRESS</text>
      <text x="830" y="222" text-anchor="end" font-family="${FONT}" font-size="16" font-weight="900" fill="#FFFFFF">${evo.prog || 0} / ${st.goal} WINS</text>
      <rect x="70" y="242" width="760" height="18" rx="9" fill="#0F2922"/>
      <rect x="70" y="242" width="${Math.max(18, barW)}" height="18" rx="9" fill="#34D399"/>
      <text x="70" y="288" font-family="${FONT}" font-size="13" font-weight="700" fill="#94A3B8">${esc(st.task.toUpperCase())}</text>

      <rect x="50" y="336" width="250" height="86" rx="14" fill="#04100D" stroke="#1E3A32"/>
      <text x="175" y="366" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">BAT</text>
      <text x="175" y="404" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FFFFFF">${c.bat} → ${Math.min(99, c.bat + st.boost)}</text>

      <rect x="325" y="336" width="250" height="86" rx="14" fill="#04100D" stroke="#1E3A32"/>
      <text x="450" y="366" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">BWL</text>
      <text x="450" y="404" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#FFFFFF">${c.bwl} → ${Math.min(99, c.bwl + st.boost)}</text>

      <rect x="600" y="336" width="250" height="86" rx="14" fill="#04100D" stroke="#1E3A32"/>
      <text x="725" y="366" text-anchor="middle" font-family="${FONT}" font-size="11" font-weight="800" fill="#94A3B8">CLUTCH</text>
      <text x="725" y="404" text-anchor="middle" font-family="${FONT}" font-size="28" font-weight="900" fill="#34D399">${c.clutch} → ${Math.min(99, c.clutch + st.boost)}</text>
    </svg>`;
  }

  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="440" viewBox="0 0 900 440">
    <rect width="900" height="440" fill="#030B09"/>
    <rect x="20" y="20" width="860" height="400" rx="22" fill="#061712" stroke="#10B981" stroke-width="1.8"/>
    <text x="50" y="68" font-family="${FONT}" font-size="13" font-weight="800" letter-spacing="3" fill="#34D399">PRIME PITCH 2.0 · EMERALD LAB</text>
    <text x="50" y="118" font-family="${FONT}" font-size="40" font-weight="900" fill="#FFFFFF">PLAYER EVOLUTION LAB</text>
    <text x="50" y="154" font-family="${FONT}" font-size="15" font-weight="700" fill="#94A3B8">TRANSFORM ANY 75–84 OVR CARD BY +5 OVR INTO AN EMERALD EVO STAR</text>

    <rect x="50" y="194" width="380" height="100" rx="16" fill="#04100D" stroke="#34D399" stroke-opacity="0.6"/>
    <text x="76" y="228" font-family="${FONT}" font-size="12" font-weight="900" fill="#34D399">STAGE 1 · +2 OVR</text>
    <text x="76" y="264" font-family="${FONT}" font-size="15" font-weight="700" fill="#FFFFFF">1 /play Win OR 250 Coin Drill</text>

    <rect x="470" y="194" width="380" height="100" rx="16" fill="#04100D" stroke="#34D399" stroke-opacity="0.6"/>
    <text x="496" y="228" font-family="${FONT}" font-size="12" font-weight="900" fill="#34D399">STAGE 2 · +3 OVR + EMERALD CARD</text>
    <text x="496" y="264" font-family="${FONT}" font-size="15" font-weight="700" fill="#FFFFFF">2 /play Wins OR 450 Coin Drill</text>

    <rect x="50" y="324" width="800" height="62" rx="14" fill="#04100D" stroke="#1E3A32"/>
    <text x="450" y="362" text-anchor="middle" font-family="${FONT}" font-size="15" font-weight="800" fill="#6EE7B7">${esc(user.club_name.toUpperCase())}  ·  COMPLETED EVOS: ${evo.completed_count || 0}  ·  TAP A PLAYER BELOW TO BEGIN</text>
  </svg>`;
}
