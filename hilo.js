import { esc, randId, tg, cardPngUrl, sendCardPhoto, recordWin } from "./data.js";
import { HILO_PLAYERS_2 } from "./hilo2.js";

const REVEAL_MS = 15000;

export const PHOTO_SQLS = [
  `CREATE TABLE IF NOT EXISTS club_player_photos (
    name_key TEXT PRIMARY KEY,
    data_uri TEXT NOT NULL,
    updated_at INTEGER
  )`
];

let _photoEnv = null;
export function bindPhotoEnv(env) { _photoEnv = env; }

export async function saveCustomPhoto(env, playerName, dataUri) {
  const key = String(playerName || "").trim().toLowerCase();
  if (!key || !dataUri) return false;
  try { await env.DB.prepare(PHOTO_SQLS[0]).run(); } catch {}
  await env.DB.prepare(
    "INSERT OR REPLACE INTO club_player_photos (name_key, data_uri, updated_at) VALUES (?, ?, ?)"
  ).bind(key, dataUri, Date.now()).run();
  return true;
}

export async function deleteCustomPhoto(env, playerName) {
  const key = String(playerName || "").trim().toLowerCase();
  try {
    await env.DB.prepare("DELETE FROM club_player_photos WHERE name_key = ?").bind(key).run();
    return true;
  } catch { return false; }
}

export const HILO_TABLE_SQL = `CREATE TABLE IF NOT EXISTS hilo_games (
  chat_id TEXT PRIMARY KEY, round_id TEXT, p1_idx INTEGER, p2_idx INTEGER,
  cat_id TEXT, rarity TEXT, votes_json TEXT DEFAULT '{}', started_at INTEGER
)`;

export const CATS = [
  { id: "ipl_r", label: "IPL CAREER RUNS", type: "IPL" },
  { id: "ipl_6", label: "IPL CAREER SIXES", type: "IPL" },
  { id: "ipl_w", label: "IPL CAREER WICKETS", type: "IPL" },
  { id: "odi_r", label: "ODI CAREER RUNS", type: "INTL" },
  { id: "odi_w", label: "ODI CAREER WICKETS", type: "INTL" },
  { id: "odi_100", label: "ODI CENTURIES", type: "INTL" },
  { id: "test_r", label: "TEST CAREER RUNS", type: "INTL" },
  { id: "test_w", label: "TEST CAREER WICKETS", type: "INTL" },
  { id: "test_100", label: "TEST CENTURIES", type: "INTL" },
  { id: "t20i_r", label: "T20I CAREER RUNS", type: "INTL" },
  { id: "t20i_w", label: "T20I CAREER WICKETS", type: "INTL" }
];

const WIKI_MAP = {
  "R Ashwin": "Ravichandran Ashwin",
  "KL Rahul": "KL Rahul",
  "MS Dhoni": "MS Dhoni",
  "AB de Villiers": "AB de Villiers"
};

export const HILO_PLAYERS = [
  { n: "Virat Kohli", c: "IND", s: { ipl_r: 9336, ipl_6: 316, odi_r: 14255, odi_100: 51, test_r: 9230, test_100: 30, t20i_r: 4188 } },
  { n: "Rohit Sharma", c: "IND", s: { ipl_r: 7210, ipl_6: 323, odi_r: 11168, odi_100: 32, test_r: 4301, test_100: 12, t20i_r: 4231 } },
  { n: "Shikhar Dhawan", c: "IND", s: { ipl_r: 6769, ipl_6: 152, odi_r: 6793, odi_100: 17, test_r: 2315, test_100: 7, t20i_r: 1759 } },
  { n: "David Warner", c: "AUS", s: { ipl_r: 6565, ipl_6: 236, odi_r: 6932, odi_100: 22, test_r: 8786, test_100: 26, t20i_r: 3277 } },
  { n: "KL Rahul", c: "IND", s: { ipl_r: 5815, ipl_6: 228, odi_r: 3043, odi_100: 7, test_r: 3257, test_100: 8, t20i_r: 2265 } },
  { n: "Suresh Raina", c: "IND", s: { ipl_r: 5528, ipl_6: 203, odi_r: 5615, odi_100: 5, t20i_r: 1605 } },
  { n: "MS Dhoni", c: "IND", s: { ipl_r: 5439, ipl_6: 264, odi_r: 10773, odi_100: 10, test_r: 4876, test_100: 6, t20i_r: 1617 } },
  { n: "Sanju Samson", c: "IND", s: { ipl_r: 5181, ipl_6: 232, t20i_r: 1045 } },
  { n: "AB de Villiers", c: "SA", s: { ipl_r: 5162, ipl_6: 251, odi_r: 9577, odi_100: 25, test_r: 8765, test_100: 22, t20i_r: 1672 } },
  { n: "Chris Gayle", c: "WI", s: { ipl_r: 4965, ipl_6: 357, odi_r: 10480, odi_100: 25, test_r: 7214, test_100: 15, t20i_r: 1899 } },
  { n: "Robin Uthappa", c: "IND", s: { ipl_r: 4952, ipl_6: 182, odi_r: 934 } },
  { n: "Dinesh Karthik", c: "IND", s: { ipl_r: 4842, ipl_6: 161, odi_r: 1752, test_r: 1025 } },
  { n: "Ajinkya Rahane", c: "IND", s: { ipl_r: 4780, ipl_6: 108, odi_r: 2962, odi_100: 3, test_r: 5077, test_100: 12 } },
  { n: "Faf du Plessis", c: "SA", s: { ipl_r: 4773, ipl_6: 174, odi_r: 5507, odi_100: 12, test_r: 4163, test_100: 10, t20i_r: 1528 } },
  { n: "Suryakumar Yadav", c: "IND", s: { ipl_r: 4480, ipl_6: 172, t20i_r: 2810 } },
  { n: "Jos Buttler", c: "ENG", s: { ipl_r: 4420, ipl_6: 196, odi_r: 5196, odi_100: 11, test_r: 2907, t20i_r: 3690 } },
  { n: "Ambati Rayudu", c: "IND", s: { ipl_r: 4348, ipl_6: 173, odi_r: 1694, odi_100: 3 } },
  { n: "Gautam Gambhir", c: "IND", s: { ipl_r: 4217, ipl_6: 59, odi_r: 5238, odi_100: 11, test_r: 4154, test_100: 9, t20i_r: 932 } },
  { n: "Shubman Gill", c: "IND", s: { ipl_r: 4180, ipl_6: 124, odi_r: 2775, odi_100: 8, test_r: 2210, test_100: 6, t20i_r: 760 } },
  { n: "Shane Watson", c: "AUS", s: { ipl_r: 3874, ipl_6: 190, ipl_w: 92, odi_r: 5757, odi_w: 168, odi_100: 9, test_r: 3731, test_w: 75, t20i_r: 1462 } },
  { n: "Manish Pandey", c: "IND", s: { ipl_r: 3850, ipl_6: 110, odi_r: 566, t20i_r: 709 } },
  { n: "Rishabh Pant", c: "IND", s: { ipl_r: 3790, ipl_6: 176, odi_r: 871, test_r: 2948, test_100: 6, t20i_r: 1209 } },
  { n: "Shreyas Iyer", c: "IND", s: { ipl_r: 3740, ipl_6: 142, odi_r: 2845, odi_100: 5, test_r: 811, t20i_r: 1104 } },
  { n: "Quinton de Kock", c: "SA", s: { ipl_r: 3560, ipl_6: 140, odi_r: 6770, odi_100: 21, test_r: 3300, test_100: 6, t20i_r: 2584 } },
  { n: "Kieron Pollard", c: "WI", s: { ipl_r: 3412, ipl_6: 223, ipl_w: 69, odi_r: 2706, odi_w: 55, t20i_r: 1569 } },
  { n: "Ravindra Jadeja", c: "IND", s: { ipl_r: 3310, ipl_6: 118, ipl_w: 180, odi_r: 2806, odi_w: 231, test_r: 3370, test_w: 323, t20i_w: 54 } },
  { n: "Yusuf Pathan", c: "IND", s: { ipl_r: 3204, ipl_6: 158, ipl_w: 42, odi_r: 810 } },
  { n: "David Miller", c: "SA", s: { ipl_r: 3180, ipl_6: 145, odi_r: 4611, odi_100: 7, t20i_r: 2591 } },
  { n: "Hardik Pandya", c: "IND", s: { ipl_r: 2990, ipl_6: 158, ipl_w: 84, odi_r: 1904, odi_w: 91, t20i_r: 1812, t20i_w: 94 } },
  { n: "Glenn Maxwell", c: "AUS", s: { ipl_r: 2940, ipl_6: 168, ipl_w: 39, odi_r: 3990, odi_w: 77, odi_100: 4, t20i_r: 2664, t20i_w: 43 } },
  { n: "Ruturaj Gaikwad", c: "IND", s: { ipl_r: 2910, ipl_6: 112, t20i_r: 633 } },
  { n: "Ishan Kishan", c: "IND", s: { ipl_r: 2890, ipl_6: 132, odi_r: 933, t20i_r: 796 } },
  { n: "Brendon McCullum", c: "NZ", s: { ipl_r: 2880, ipl_6: 130, odi_r: 6083, odi_100: 5, test_r: 6453, test_100: 12, t20i_r: 2140 } },
  { n: "Parthiv Patel", c: "IND", s: { ipl_r: 2848, ipl_6: 49, odi_r: 736, test_r: 934 } },
  { n: "Nitish Rana", c: "IND", s: { ipl_r: 2830, ipl_6: 139 } },
  { n: "Mayank Agarwal", c: "IND", s: { ipl_r: 2760, ipl_6: 102, test_r: 1488, test_100: 4 } },
  { n: "Yuvraj Singh", c: "IND", s: { ipl_r: 2750, ipl_6: 149, ipl_w: 36, odi_r: 8701, odi_w: 111, odi_100: 14, test_r: 1900, t20i_r: 1177 } },
  { n: "Virender Sehwag", c: "IND", s: { ipl_r: 2728, ipl_6: 106, odi_r: 8273, odi_100: 15, test_r: 8586, test_100: 23 } },
  { n: "Andre Russell", c: "WI", s: { ipl_r: 2680, ipl_6: 226, ipl_w: 124, odi_r: 1034, odi_w: 70, t20i_r: 1078, t20i_w: 61 } },
  { n: "Murali Vijay", c: "IND", s: { ipl_r: 2619, ipl_6: 91, test_r: 3982, test_100: 12 } },
  { n: "Steve Smith", c: "AUS", s: { ipl_r: 2485, ipl_6: 60, odi_r: 5800, odi_100: 12, test_r: 10271, test_100: 36, t20i_r: 1094 } },
  { n: "Shaun Marsh", c: "AUS", s: { ipl_r: 2477, ipl_6: 78, odi_r: 2773, odi_100: 7, test_r: 2265, test_100: 6 } },
  { n: "Jacques Kallis", c: "SA", s: { ipl_r: 2427, ipl_w: 65, odi_r: 11579, odi_w: 273, odi_100: 17, test_r: 13289, test_w: 292, test_100: 45 } },
  { n: "Yashasvi Jaiswal", c: "IND", s: { ipl_r: 2380, ipl_6: 105, test_r: 2040, test_100: 5, t20i_r: 723 } },
  { n: "Sachin Tendulkar", c: "IND", s: { ipl_r: 2334, odi_r: 18426, odi_w: 154, odi_100: 49, test_r: 15921, test_100: 51 } },
  { n: "Rahul Dravid", c: "IND", s: { ipl_r: 2174, odi_r: 10889, odi_100: 12, test_r: 13288, test_100: 36 } },
  { n: "Kane Williamson", c: "NZ", s: { ipl_r: 2128, odi_r: 7235, odi_100: 15, test_r: 9276, test_100: 33, t20i_r: 2575 } },
  { n: "Nicholas Pooran", c: "WI", s: { ipl_r: 2290, ipl_6: 162, odi_r: 1983, t20i_r: 2275 } },
  { n: "Adam Gilchrist", c: "AUS", s: { ipl_r: 2069, ipl_6: 92, odi_r: 9619, odi_100: 16, test_r: 5570, test_100: 17 } },
  { n: "Michael Hussey", c: "AUS", s: { ipl_r: 1977, odi_r: 5442, odi_100: 3, test_r: 6235, test_100: 19 } },
  { n: "Yuzvendra Chahal", c: "IND", s: { ipl_w: 233, odi_w: 121, t20i_w: 96 } },
  { n: "Bhuvneshwar Kumar", c: "IND", s: { ipl_w: 226, odi_w: 141, test_w: 63, t20i_w: 90 } },
  { n: "Piyush Chawla", c: "IND", s: { ipl_w: 192, odi_w: 32 } },
  { n: "Sunil Narine", c: "WI", s: { ipl_r: 1840, ipl_6: 112, ipl_w: 204, odi_w: 92, t20i_w: 52 } },
  { n: "Jasprit Bumrah", c: "IND", s: { ipl_w: 187, odi_w: 149, test_w: 205, t20i_w: 89 } },
  { n: "R Ashwin", c: "IND", s: { ipl_w: 187, odi_w: 156, test_r: 3503, test_w: 537, t20i_w: 72 } },
  { n: "Dwayne Bravo", c: "WI", s: { ipl_r: 1560, ipl_w: 183, odi_r: 2968, odi_w: 199, t20i_w: 78 } },
  { n: "Rashid Khan", c: "AFG", s: { ipl_w: 179, odi_w: 198, t20i_w: 161 } },
  { n: "Amit Mishra", c: "IND", s: { ipl_w: 174, odi_w: 64, test_w: 76 } },
  { n: "Lasith Malinga", c: "SL", s: { ipl_w: 170, odi_w: 338, test_w: 101, t20i_w: 107 } },
  { n: "Harbhajan Singh", c: "IND", s: { ipl_w: 150, odi_w: 269, test_w: 417 } },
  { n: "Sandeep Sharma", c: "IND", s: { ipl_w: 154 } },
  { n: "Mohammed Shami", c: "IND", s: { ipl_w: 148, odi_w: 206, test_w: 229 } },
  { n: "Umesh Yadav", c: "IND", s: { ipl_w: 144, odi_w: 106, test_w: 170 } },
  { n: "Trent Boult", c: "NZ", s: { ipl_w: 143, odi_w: 211, test_w: 317, t20i_w: 83 } },
  { n: "Axar Patel", c: "IND", s: { ipl_r: 1820, ipl_w: 138, odi_w: 71, test_w: 55, t20i_w: 71 } },
  { n: "Harshal Patel", c: "IND", s: { ipl_w: 152 } },
  { n: "Kagiso Rabada", c: "SA", s: { ipl_w: 132, odi_w: 168, test_w: 327, t20i_w: 71 } },
  { n: "Mohit Sharma", c: "IND", s: { ipl_w: 138, odi_w: 31 } },
  { n: "Mohammed Siraj", c: "IND", s: { ipl_w: 118, odi_w: 71, test_w: 100 } },
  { n: "Kuldeep Yadav", c: "IND", s: { ipl_w: 109, odi_w: 179, test_w: 56, t20i_w: 69 } },
  { n: "Arshdeep Singh", c: "IND", s: { ipl_w: 104, t20i_w: 99 } },
  { n: "Zaheer Khan", c: "IND", s: { ipl_w: 102, odi_w: 282, test_w: 311 } },
  { n: "Ashish Nehra", c: "IND", s: { ipl_w: 106, odi_w: 157, test_w: 44 } },
  { n: "Dale Steyn", c: "SA", s: { ipl_w: 97, odi_w: 196, test_w: 439, t20i_w: 64 } },
  { n: "Ishant Sharma", c: "IND", s: { ipl_w: 96, odi_w: 115, test_w: 311 } },
  { n: "Shardul Thakur", c: "IND", s: { ipl_w: 108, odi_w: 65, test_w: 31 } },
  { n: "Deepak Chahar", c: "IND", s: { ipl_w: 94 } },
  { n: "Pat Cummins", c: "AUS", s: { ipl_w: 84, odi_w: 143, test_w: 294, t20i_w: 66 } },
  { n: "Mitchell Starc", c: "AUS", s: { ipl_w: 72, odi_w: 244, test_w: 382, t20i_w: 79 } },
  { n: "Josh Hazlewood", c: "AUS", s: { ipl_w: 56, odi_w: 138, test_w: 279, t20i_w: 67 } },
  { n: "Ricky Ponting", c: "AUS", s: { odi_r: 13704, odi_100: 30, test_r: 13378, test_100: 41 } },
  { n: "Kumar Sangakkara", c: "SL", s: { ipl_r: 1687, odi_r: 14234, odi_100: 25, test_r: 12400, test_100: 38 } },
  { n: "Mahela Jayawardene", c: "SL", s: { ipl_r: 1802, odi_r: 12650, odi_100: 19, test_r: 11814, test_100: 34 } },
  { n: "Sanath Jayasuriya", c: "SL", s: { odi_r: 13430, odi_w: 323, odi_100: 28, test_r: 6973, test_100: 14 } },
  { n: "Sourav Ganguly", c: "IND", s: { ipl_r: 1349, odi_r: 11363, odi_w: 100, odi_100: 22, test_r: 7212, test_100: 16 } },
  { n: "Brian Lara", c: "WI", s: { odi_r: 10405, odi_100: 19, test_r: 11953, test_100: 34 } },
  { n: "Joe Root", c: "ENG", s: { odi_r: 6856, odi_100: 17, test_r: 13150, test_100: 37 } },
  { n: "Alastair Cook", c: "ENG", s: { odi_r: 3204, odi_100: 5, test_r: 12472, test_100: 33 } },
  { n: "Babar Azam", c: "PAK", s: { odi_r: 6235, odi_100: 19, test_r: 4235, test_100: 9, t20i_r: 4223 } },
  { n: "Mohammad Rizwan", c: "PAK", s: { odi_r: 2590, test_r: 2150, t20i_r: 3414 } },
  { n: "Hashim Amla", c: "SA", s: { odi_r: 8113, odi_100: 27, test_r: 9282, test_100: 28 } },
  { n: "Ross Taylor", c: "NZ", s: { odi_r: 8607, odi_100: 21, test_r: 7683, test_100: 19, t20i_r: 1909 } },
  { n: "Martin Guptill", c: "NZ", s: { odi_r: 7346, odi_100: 18, t20i_r: 3531 } },
  { n: "Muttiah Muralitharan", c: "SL", s: { odi_w: 534, test_w: 800 } },
  { n: "Shane Warne", c: "AUS", s: { ipl_w: 57, odi_w: 293, test_w: 708 } },
  { n: "James Anderson", c: "ENG", s: { odi_w: 269, test_w: 704 } },
  { n: "Stuart Broad", c: "ENG", s: { odi_w: 178, test_w: 604 } },
  { n: "Anil Kumble", c: "IND", s: { odi_w: 337, test_w: 619 } },
  { n: "Glenn McGrath", c: "AUS", s: { odi_w: 381, test_w: 563 } },
  { n: "Nathan Lyon", c: "AUS", s: { test_w: 553 } },
  { n: "Wasim Akram", c: "PAK", s: { odi_w: 502, test_w: 414 } },
  { n: "Brett Lee", c: "AUS", s: { odi_w: 380, test_w: 310 } },
  { n: "Tim Southee", c: "NZ", s: { odi_w: 221, test_w: 391, t20i_w: 164 } },
  { n: "Shakib Al Hasan", c: "BAN", s: { ipl_w: 63, odi_r: 7570, odi_w: 317, odi_100: 9, test_r: 4609, test_w: 246, t20i_r: 2551, t20i_w: 149 } }
];
HILO_PLAYERS.push(...HILO_PLAYERS_2);

function getPts(rarity) {
  if (rarity === "EPIC") return { fast: 40, base: 25, color: "#FF4D6D" };
  if (rarity === "RARE") return { fast: 25, base: 15, color: "#F5B841" };
  return { fast: 15, base: 10, color: "#34D399" };
}

async function urlToDataUri(imgUrl) {
  try {
    const res = await fetch(imgUrl, {
      headers: { "User-Agent": "PrimePitchBot/1.0" },
      cf: { cacheTtl: 86400 }
    });
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") || "image/jpeg";
    const buf = new Uint8Array(await res.arrayBuffer());
    let bin = "";
    for (let i = 0; i < buf.length; i++) bin += String.fromCharCode(buf[i]);
    return `data:${ct};base64,${btoa(bin)}`;
  } catch { return null; }
}

export async function fetchPlayerPhoto(name) {
  const fullName = WIKI_MAP[name] || name;
  const _k = String(name || "").trim().toLowerCase();
  if (_photoEnv?.DB && _k) {
    try {
      const row = await _photoEnv.DB.prepare(
        "SELECT data_uri FROM club_player_photos WHERE name_key = ?"
      ).bind(_k).first();
      if (row?.data_uri) return row.data_uri;
    } catch {}
  }
  // 1. Primary: TheSportsDB (Official Cricket Cutouts & Portraits)
  try {
    const res = await fetch(
      `https://www.thesportsdb.com/api/v1/json/123/searchplayers.php?p=${encodeURIComponent(fullName)}`,
      { cf: { cacheTtl: 86400 } }
    );
    if (res.ok) {
      const data = await res.json();
      const match = (data?.player || []).find((p) => p.strSport === "Cricket" && (p.strCutout || p.strThumb));
      const imgUrl = match?.strCutout || match?.strThumb;
      if (imgUrl) {
        const uri = await urlToDataUri(imgUrl);
        if (uri) return uri;
      }
    }
  } catch {}

  // 2. Fallback: Cricketer-verified Wikipedia (checks "(cricketer)" first)
  const titles = [`${fullName} (cricketer)`, fullName];
  for (const t of titles) {
    try {
      const res = await fetch(
        `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(t.replace(/ /g, "_"))}`,
        { headers: { "User-Agent": "PrimePitchBot/1.0" }, cf: { cacheTtl: 86400 } }
      );
      if (!res.ok) continue;
      const data = await res.json();
      const desc = `${data.description || ""} ${data.extract || ""}`.toLowerCase();
      if (data.type === "disambiguation" || !desc.includes("cricket")) continue;
      if (data?.thumbnail?.source) {
        const uri = await urlToDataUri(data.thumbnail.source);
        if (uri) return uri;
      }
    } catch {}
  }
  return null;
}

function pickMatchup() {
  const wantType = Math.random() < 0.5 ? "IPL" : "INTL";
  const rRoll = Math.random();
  const targetRarity = rRoll < 0.30 ? "EPIC" : rRoll < 0.80 ? "RARE" : "COMMON";
  const band = targetRarity === "EPIC" ? [0.005, 0.10] : targetRarity === "RARE" ? [0.10, 0.20] : [0.20, 0.35];

  const typeCats = CATS.filter((c) => c.type === wantType).sort(() => Math.random() - 0.5);
  const allCats = [...typeCats, ...CATS.filter((c) => c.type !== wantType)];

  for (const cat of allCats) {
    const valid = HILO_PLAYERS.map((p, i) => ({ i, v: p.s[cat.id] })).filter((x) => x.v > 0);
    const pairs = [];
    for (let a = 0; a < valid.length; a++) {
      for (let b = a + 1; b < valid.length; b++) {
        const v1 = valid[a].v, v2 = valid[b].v;
        if (v1 === v2) continue;
        const pct = Math.abs(v1 - v2) / Math.max(v1, v2);
        if (pct >= band[0] && pct <= band[1]) pairs.push([valid[a].i, valid[b].i]);
      }
    }
    if (pairs.length) {
      const [i1, i2] = pairs[Math.floor(Math.random() * pairs.length)];
      return Math.random() < 0.5
        ? { p1: i1, p2: i2, cat: cat.id, rarity: targetRarity }
        : { p1: i2, p2: i1, cat: cat.id, rarity: targetRarity };
    }
  }
  return { p1: 0, p2: 1, cat: "ipl_6", rarity: "EPIC" };
}

export async function renderHiloSvg(p1Idx, p2Idx, catId, rarity) {
  const p1 = HILO_PLAYERS[p1Idx] || HILO_PLAYERS[0];
  const p2 = HILO_PLAYERS[p2Idx] || HILO_PLAYERS[1];
  const cat = CATS.find((c) => c.id === catId) || CATS[0];
  const { color } = getPts(rarity);
  const w = 800, h = 440;

  const [img1, img2] = await Promise.all([fetchPlayerPhoto(p1.n), fetchPlayerPhoto(p2.n)]);

  const portrait = (cx, img, name, id) => {
    const initials = name.split(" ").map((x) => x[0]).slice(0, 2).join("").toUpperCase();
    if (img) {
      return `
        <clipPath id="${id}"><circle cx="${cx}" cy="248" r="74"/></clipPath>
        <circle cx="${cx}" cy="248" r="80" fill="url(#spot)"/>
        <image href="${img}" x="${cx - 74}" y="174" width="148" height="148" clip-path="url(#${id})" preserveAspectRatio="xMidYMin slice"/>
        <circle cx="${cx}" cy="248" r="75" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="2"/>`;
    }
    return `
      <circle cx="${cx}" cy="248" r="74" fill="#1A1C26" stroke="#FFFFFF" stroke-opacity="0.12" stroke-width="2"/>
      <text x="${cx}" y="264" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="44" font-weight="900" text-anchor="middle">${esc(initials)}</text>`;
  };

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#12131A"/>
      <stop offset="100%" stop-color="#090A0F"/>
    </linearGradient>
    <radialGradient id="ambient" cx="50%" cy="0%" r="85%">
      <stop offset="0%" stop-color="${color}" stop-opacity="0.16"/>
      <stop offset="100%" stop-color="#090A0F" stop-opacity="0"/>
    </radialGradient>
    <radialGradient id="spot" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0.15"/>
      <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <rect width="${w}" height="${h}" fill="url(#bg)"/>
  <rect width="${w}" height="${h}" fill="url(#ambient)"/>

  <text x="40" y="44" fill="#FFFFFF" fill-opacity="0.85" font-family="Arial,Helvetica,sans-serif" font-size="15" font-weight="800" letter-spacing="3">PRIME PITCH  ·  HIGHER OR LOWER</text>
  <text x="${w - 40}" y="44" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="900" letter-spacing="2.5" text-anchor="end">${rarity}</text>
  <line x1="40" y1="62" x2="${w - 40}" y2="62" stroke="#FFFFFF" stroke-opacity="0.08" stroke-width="1"/>

  <text x="400" y="114" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="25" font-weight="900" letter-spacing="3" text-anchor="middle">${esc(cat.label)}</text>
  <text x="400" y="138" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="13" font-weight="700" letter-spacing="2.5" text-anchor="middle">WHO HAS MORE?</text>

  ${portrait(205, img1, p1.n, "cp1")}
  <text x="205" y="362" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="25" font-weight="900" text-anchor="middle">${esc(p1.n)}</text>
  <text x="205" y="388" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" letter-spacing="2.5" text-anchor="middle">${esc(p1.c)}</text>

  <line x1="400" y1="184" x2="400" y2="335" stroke="#FFFFFF" stroke-opacity="0.1" stroke-width="1"/>
  <text x="400" y="266" fill="${color}" font-family="Arial,Helvetica,sans-serif" font-size="18" font-weight="900" letter-spacing="1.5" text-anchor="middle">VS</text>

  ${portrait(595, img2, p2.n, "cp2")}
  <text x="595" y="362" fill="#FFFFFF" font-family="Arial,Helvetica,sans-serif" font-size="25" font-weight="900" text-anchor="middle">${esc(p2.n)}</text>
  <text x="595" y="388" fill="#8E92A4" font-family="Arial,Helvetica,sans-serif" font-size="14" font-weight="800" letter-spacing="2.5" text-anchor="middle">${esc(p2.c)}</text>
</svg>`;
}

export async function startHilo(env, origin, chatId, isPrivate, replyToId = null) {
  const existing = await env.DB.prepare("SELECT * FROM hilo_games WHERE chat_id = ?").bind(chatId).first();
  if (existing) {
    if (Date.now() - existing.started_at > 5 * 60 * 1000) {
      await env.DB.prepare("DELETE FROM hilo_games WHERE chat_id = ? AND round_id = ?").bind(chatId, existing.round_id).run();
    } else {
      return existing;
    }
  }

  const m = pickMatchup();
  const roundId = randId();
  const p1 = HILO_PLAYERS[m.p1];
  const p2 = HILO_PLAYERS[m.p2];
  const cat = CATS.find((c) => c.id === m.cat);

  const ins = await env.DB.prepare(
    "INSERT OR IGNORE INTO hilo_games (chat_id, round_id, p1_idx, p2_idx, cat_id, rarity, votes_json, started_at) VALUES (?, ?, ?, ?, ?, ?, '{}', ?)"
  ).bind(chatId, roundId, m.p1, m.p2, m.cat, m.rarity, Date.now()).run();
  if (!ins.meta || ins.meta.changes !== 1) return true;

  const png = cardPngUrl(origin, `/img/hilo?p1=${m.p1}&p2=${m.p2}&cat=${m.cat}&r=${m.rarity}&v=3`);
  const rows = [[
    { text: p1.n, callback_data: `hl:v:${roundId}:1` },
    { text: p2.n, callback_data: `hl:v:${roundId}:2` }
  ]];
  if (!isPrivate) rows.push([{ text: "🔓 Reveal Results (15s)", callback_data: `hl:r:${roundId}` }]);

  const pts = getPts(m.rarity);
  const caption =
    `📊 <b>${cat.label}</b>  •  <code>${m.rarity}</code>\n\n` +
    `<b>${esc(p1.n)}</b>  vs  <b>${esc(p2.n)}</b>\n\n` +
    `⚡ Fastest: <b>+${pts.fast}</b>  ·  ✅ Right: <b>+${pts.base}</b>  ·  ❌ Wrong: <b>-5</b>`;

  const fallback =
    `📊 <b>HIGHER OR LOWER</b>  •  <code>${m.rarity}</code>\n` +
    `<i>${cat.label}</i>\n\n` +
    `<b>${esc(p1.n)}</b>  vs  <b>${esc(p2.n)}</b>\n\n` +
    `Tap below to lock your pick!`;

    await sendCardPhoto(env, chatId, png, caption, { inline_keyboard: rows }, fallback, replyToId, true);
  return null;
}

async function deductWrong(env, chatId, userId) {
  await env.DB.batch([
    env.DB.prepare("UPDATE group_stats SET points = MAX(0, points - 5) WHERE chat_id = ? AND user_id = ?").bind(chatId, userId),
    env.DB.prepare("UPDATE global_stats SET points = MAX(0, points - 5) WHERE user_id = ?").bind(userId)
  ]);
}

async function revealHilo(env, chatId, msgId, game) {
  const del = await env.DB.prepare("DELETE FROM hilo_games WHERE chat_id = ? AND round_id = ?").bind(chatId, game.round_id).run();
  if (!del.meta || del.meta.changes !== 1) return;

  const p1 = HILO_PLAYERS[game.p1_idx];
  const p2 = HILO_PLAYERS[game.p2_idx];
  const cat = CATS.find((c) => c.id === game.cat_id);
  const v1 = p1.s[game.cat_id];
  const v2 = p2.s[game.cat_id];
  const winPick = v1 > v2 ? "1" : "2";
  const { fast, base } = getPts(game.rarity);

  let votes = {};
  try { votes = JSON.parse(game.votes_json || "{}"); } catch {}

  const winners = [];
  const losers = [];
  for (const [uid, v] of Object.entries(votes)) {
    if (v.pick === winPick) winners.push({ uid, ...v });
    else losers.push({ uid, ...v });
  }
  winners.sort((a, b) => a.ts - b.ts);

  const lines = [];
  for (let i = 0; i < winners.length; i++) {
    const w = winners[i];
    const pts = i === 0 ? fast : base;
    const ms = Math.max(500, w.ts - game.started_at);
    await recordWin(env, chatId, w.uid, w.name, pts, ms, 1, "hilo");
    lines.push(`${i === 0 ? "⚡" : "✅"} <b>${esc(w.name)}</b>  +${pts} pts`);
  }
  for (const l of losers) {
    await deductWrong(env, chatId, l.uid);
    lines.push(`❌ ${esc(l.name)}  -5 pts`);
  }

  const resBlock = lines.length
    ? `\n\n<blockquote>${lines.slice(0, 10).join("\n")}</blockquote>`
    : `\n\n<i>No votes locked this round.</i>`;

  const row1 = v1 > v2 ? `🏆 <b>${esc(p1.n)}</b>  —  <b>${v1.toLocaleString()}</b>` : `▫️ ${esc(p1.n)}  —  ${v1.toLocaleString()}`;
  const row2 = v2 > v1 ? `🏆 <b>${esc(p2.n)}</b>  —  <b>${v2.toLocaleString()}</b>` : `▫️ ${esc(p2.n)}  —  ${v2.toLocaleString()}`;

  const caption =
    `📊 <b>${cat.label}</b>  •  <code>${game.rarity}</code>\n\n` +
    `${row1}\n${row2}${resBlock}`;

  const kb = { inline_keyboard: [[{ text: "🔄 Next Matchup", callback_data: "hl:n" }]] };
  const edit = await tg(env, "editMessageCaption", { chat_id: chatId, message_id: msgId, caption, parse_mode: "HTML", reply_markup: kb });
  if (!edit || !edit.ok) {
    await tg(env, "editMessageText", { chat_id: chatId, message_id: msgId, text: caption, parse_mode: "HTML", reply_markup: kb });
  }
}

export async function handleHiloCallback(env, origin, cb) {
  const parts = (cb.data || "").split(":");
  const action = parts[1];
  const chatId = String(cb.message.chat.id);
  const msgId = cb.message.message_id;
  const isPrivate = cb.message.chat.type === "private";
  const userId = String(cb.from.id);
  const name = cb.from.first_name || "Player";
  const toast = (text, alert = false) => tg(env, "answerCallbackQuery", { callback_query_id: cb.id, text, show_alert: alert });

  if (action === "n") {
    const active = await startHilo(env, origin, chatId, isPrivate);
    if (active) return toast("⚠️ A Higher or Lower round is already active!", true);
    return toast("Dropping next matchup!");
  }

  const roundId = parts[2];
  const game = await env.DB.prepare("SELECT * FROM hilo_games WHERE chat_id = ? AND round_id = ?").bind(chatId, roundId).first();
  if (!game) return toast("Round already ended!", true);

  if (action === "v") {
    const pick = parts[3];
    let votes = {};
    try { votes = JSON.parse(game.votes_json || "{}"); } catch {}
    if (votes[userId]) return toast("🔒 You already locked your vote!", true);

    votes[userId] = { name, pick, ts: Date.now() };
    const updatedJson = JSON.stringify(votes);
    await env.DB.prepare("UPDATE hilo_games SET votes_json = ? WHERE chat_id = ? AND round_id = ?").bind(updatedJson, chatId, roundId).run();

    if (isPrivate) {
      await toast("Revealing...");
      game.votes_json = updatedJson;
      return revealHilo(env, chatId, msgId, game);
    }
    const picked = pick === "1" ? HILO_PLAYERS[game.p1_idx].n : HILO_PLAYERS[game.p2_idx].n;
    return toast(`🔒 Locked: ${picked}!`);
  }

  if (action === "r") {
    const elapsed = Date.now() - game.started_at;
    if (elapsed < REVEAL_MS) return toast(`⏳ Reveal unlocks in ${Math.ceil((REVEAL_MS - elapsed) / 1000)}s!`, true);
    await toast("Revealing results!");
    return revealHilo(env, chatId, msgId, game);
  }
}

export async function endHilo(env, chatId, name) {
  const game = await env.DB.prepare("SELECT * FROM hilo_games WHERE chat_id = ?").bind(chatId).first();
  if (!game) return tg(env, "sendMessage", { chat_id: chatId, text: "No active Higher or Lower round! Type /hilo to start." });
  await env.DB.prepare("DELETE FROM hilo_games WHERE chat_id = ? AND round_id = ?").bind(chatId, game.round_id).run();
  return tg(env, "sendMessage", {
    chat_id: chatId, parse_mode: "HTML",
    text: `🛑 <b>Higher or Lower closed by ${esc(name)}.</b>`,
    reply_markup: { inline_keyboard: [[{ text: "🔄 Next Matchup", callback_data: "hl:n" }]] }
  });
}
