// Format: [id, name, nat, role(BAT/WK/AR/BWL), style, bat, bwl, clutch, rarity(C/R/E/I/M), edition]
import { POOL_LEGENDS } from "./pool_legends.js";
import { POOL_IPL_HEROES } from "./pool_ipl_heroes.js";
import { POOL_IND_DOMESTIC } from "./pool_ind_domestic.js";
import { POOL_AUS_ENG } from "./pool_aus_eng.js";
import { POOL_SA_NZ } from "./pool_sa_nz.js";
import { POOL_ASIA } from "./pool_asia.js";
import { POOL_WI_ASSOC } from "./pool_wi_assoc.js";
import { POOL_WOMEN } from "./pool_women.js";
import { POOL_PRIMES } from "./pool_primes.js";
import { POOL_RISING } from "./pool_rising.js";
import { getTitaniumCard } from "./club_auction.js";

export const RARITY_META = {
  C: { name: "COMMON", color: "#94A3B8", sell: 25, weight: 58 },
  R: { name: "RARE", color: "#38BDF8", sell: 65, weight: 27 },
  E: { name: "EPIC", color: "#34D399", sell: 160, weight: 10 },
  I: { name: "ICON", color: "#F5B841", sell: 400, weight: 4 },
  M: { name: "MYTHIC", color: "#FF4D6D", sell: 900, weight: 1 },
    T: { name: "TITANIUM ZERO", color: "#38BDF8", sell: 1500, weight: 0 },
};

export const CLUB_POOL = [
    ...POOL_LEGENDS,
  ...POOL_IPL_HEROES,
  ...POOL_IND_DOMESTIC,
  ...POOL_AUS_ENG,
  ...POOL_SA_NZ,
  ...POOL_ASIA,
  ...POOL_WI_ASSOC,
  ...POOL_WOMEN,
  ...POOL_PRIMES,
  ...POOL_RISING,
  // MYTHIC (95-99)
  ["m_vk16", "Virat Kohli", "IND", "BAT", "RHB", 99, 25, 98, "M", "2016 IPL PRIME"],
  ["m_jb24", "Jasprit Bumrah", "IND", "BWL", "PACE", 22, 99, 98, "M", "2024 WC ICON"],
  ["m_msd11", "MS Dhoni", "IND", "WK", "RHB", 93, 18, 99, "M", "2011 WC CAPTAIN"],
  ["m_abd15", "AB de Villiers", "SA", "BAT", "RHB", 98, 20, 97, "M", "MR. 360 PRIME"],
  ["m_cg13", "Chris Gayle", "WI", "BAT", "LHB", 98, 45, 92, "M", "UNIVERSE BOSS"],
  ["m_lm14", "Lasith Malinga", "SL", "BWL", "PACE", 20, 98, 97, "M", "YORKER KING"],
  ["m_st98", "Sachin Tendulkar", "IND", "BAT", "RHB", 99, 48, 96, "M", "MASTER BLASTER"],
  ["m_rk23", "Rashid Khan", "AFG", "BWL", "SPIN", 64, 97, 96, "M", "T20 WIZARD"],

  // ICON (90-94)
  ["i_rs24", "Rohit Sharma", "IND", "BAT", "RHB", 94, 30, 93, "I", "HITMAN ICON"],
  ["i_sky23", "Suryakumar Yadav", "IND", "BAT", "RHB", 94, 15, 91, "I", "T20 NO.1"],
  ["i_hp24", "Hardik Pandya", "IND", "AR", "PACE", 88, 86, 94, "I", "CLUTCH FINISHER"],
  ["i_rj23", "Ravindra Jadeja", "IND", "AR", "SPIN", 84, 88, 93, "I", "SIR JADEJA"],
  ["i_sn24", "Sunil Narine", "WI", "AR", "SPIN", 85, 93, 91, "I", "MYSTERY ICON"],
  ["i_ar19", "Andre Russell", "WI", "AR", "PACE", 93, 82, 92, "I", "DRE RUSS"],
  ["i_jb22", "Jos Buttler", "ENG", "WK", "RHB", 93, 15, 91, "I", "2022 ORANGE CAP"],
  ["i_dw16", "David Warner", "AUS", "BAT", "LHB", 93, 20, 90, "I", "IPL LEGEND"],
  ["i_th23", "Travis Head", "AUS", "BAT", "LHB", 93, 42, 94, "I", "BIG MATCH"],
  ["i_pc23", "Pat Cummins", "AUS", "BWL", "PACE", 62, 93, 94, "I", "WC CAPTAIN"],
  ["i_ms15", "Mitchell Starc", "AUS", "BWL", "PACE", 40, 94, 92, "I", "LEFT-ARM FIRE"],
  ["i_bs19", "Ben Stokes", "ENG", "AR", "PACE", 89, 85, 96, "I", "2019 HERO"],
  ["i_tb20", "Trent Boult", "NZ", "BWL", "PACE", 28, 92, 90, "I", "POWERPLAY KING"],
  ["i_hk24", "Heinrich Klaasen", "SA", "WK", "RHB", 93, 15, 91, "I", "SPIN DESTROYER"],
  ["i_np24", "Nicholas Pooran", "WI", "WK", "LHB", 92, 15, 90, "I", "SIX MACHINE"],
  ["i_yc22", "Yuzvendra Chahal", "IND", "BWL", "SPIN", 18, 92, 90, "I", "IPL TOP WKT"],
  ["i_ms23", "Mohammed Shami", "IND", "BWL", "PACE", 24, 93, 91, "I", "SEAM MASTER"],
  ["i_kr23", "Kagiso Rabada", "SA", "BWL", "PACE", 32, 92, 89, "I", "PACE SPEARHEAD"],

  // EPIC (83-89)
  ["e_sg", "Shubman Gill", "IND", "BAT", "RHB", 88, 15, 85, "E", "BASE"],
  ["e_yj", "Yashasvi Jaiswal", "IND", "BAT", "LHB", 88, 18, 86, "E", "BASE"],
  ["e_rp", "Rishabh Pant", "IND", "WK", "LHB", 87, 15, 89, "E", "BASE"],
  ["e_kl", "KL Rahul", "IND", "WK", "RHB", 86, 15, 83, "E", "BASE"],
  ["e_ss", "Sanju Samson", "IND", "WK", "RHB", 86, 15, 84, "E", "BASE"],
  ["e_si", "Shreyas Iyer", "IND", "BAT", "RHB", 86, 20, 86, "E", "BASE"],
  ["e_rg", "Ruturaj Gaikwad", "IND", "BAT", "RHB", 86, 15, 84, "E", "BASE"],
  ["e_as", "Arshdeep Singh", "IND", "BWL", "PACE", 20, 88, 88, "E", "BASE"],
  ["e_ky", "Kuldeep Yadav", "IND", "BWL", "SPIN", 28, 89, 86, "E", "BASE"],
  ["e_ap", "Axar Patel", "IND", "AR", "SPIN", 80, 86, 87, "E", "BASE"],
  ["e_vc", "Varun Chakravarthy", "IND", "BWL", "SPIN", 15, 88, 85, "E", "BASE"],
  ["e_msir", "Mohammed Siraj", "IND", "BWL", "PACE", 20, 86, 84, "E", "BASE"],
  ["e_rk", "Rinku Singh", "IND", "BAT", "LHB", 85, 15, 91, "E", "FINISHER"],
  ["e_ab", "Abhishek Sharma", "IND", "AR", "SPIN", 87, 68, 84, "E", "BASE"],
  ["e_tv", "Tilak Varma", "IND", "BAT", "LHB", 85, 35, 86, "E", "BASE"],
  ["e_ps", "Phil Salt", "ENG", "WK", "RHB", 87, 15, 84, "E", "BASE"],
  ["e_ja", "Jofra Archer", "ENG", "BWL", "PACE", 45, 88, 85, "E", "BASE"],
  ["e_jh", "Josh Hazlewood", "AUS", "BWL", "PACE", 22, 89, 87, "E", "BASE"],
  ["e_gm", "Glenn Maxwell", "AUS", "AR", "SPIN", 86, 76, 88, "E", "BIG SHOW"],
  ["e_mp", "Matheesha Pathirana", "SL", "BWL", "PACE", 15, 88, 89, "E", "SLINGA"],
  ["e_wh", "Wanindu Hasaranga", "SL", "AR", "SPIN", 72, 88, 85, "E", "BASE"],
  ["e_sa", "Shaheen Afridi", "PAK", "BWL", "PACE", 42, 89, 87, "E", "BASE"],
  ["e_ba", "Babar Azam", "PAK", "BAT", "RHB", 87, 15, 83, "E", "BASE"],
  ["e_dm", "David Miller", "SA", "BAT", "LHB", 86, 15, 89, "E", "KILLER MILLER"],
  ["e_qdk", "Quinton de Kock", "SA", "WK", "LHB", 87, 15, 84, "E", "BASE"],
  ["e_am", "Aiden Markram", "SA", "AR", "SPIN", 84, 72, 85, "E", "BASE"],
  ["e_rr", "Rachin Ravindra", "NZ", "AR", "SPIN", 85, 74, 84, "E", "BASE"],
  ["e_msant", "Mitchell Santner", "NZ", "AR", "SPIN", 72, 86, 86, "E", "BASE"],
  ["e_ichap", "Ian Chappell", "AUS", "BAT", "RHB", 89, 38, 90, "E", "CAPTAIN"],

  // RARE (75-82)
  ["r_sd", "Shivam Dube", "IND", "AR", "PACE", 82, 65, 81, "R", "BASE"],
  ["r_ik", "Ishan Kishan", "IND", "WK", "LHB", 81, 15, 78, "R", "BASE"],
  ["r_ssu", "Sai Sudharsan", "IND", "BAT", "LHB", 82, 15, 80, "R", "BASE"],
  ["r_rp2", "Rajat Patidar", "IND", "BAT", "RHB", 82, 15, 81, "R", "BASE"],
  ["r_vi", "Venkatesh Iyer", "IND", "AR", "PACE", 80, 68, 79, "R", "BASE"],
  ["r_dp", "Devdutt Padikkal", "IND", "BAT", "LHB", 78, 15, 75, "R", "BASE"],
  ["r_rt", "Rahul Tewatia", "IND", "AR", "SPIN", 79, 70, 86, "R", "BASE"],
  ["r_rpa", "Riyan Parag", "IND", "AR", "SPIN", 81, 66, 80, "R", "BASE"],
  ["r_dj", "Dhruv Jurel", "IND", "WK", "RHB", 79, 15, 82, "R", "BASE"],
  ["r_nr", "Nitish Kumar Reddy", "IND", "AR", "PACE", 80, 74, 81, "R", "BASE"],
  ["r_rb", "Ravi Bishnoi", "IND", "BWL", "SPIN", 20, 82, 80, "R", "BASE"],
  ["r_dc", "Deepak Chahar", "IND", "BWL", "PACE", 45, 81, 79, "R", "BASE"],
  ["r_bk", "Bhuvneshwar Kumar", "IND", "BWL", "PACE", 42, 82, 82, "R", "BASE"],
  ["r_hr", "Harshit Rana", "IND", "BWL", "PACE", 30, 81, 80, "R", "BASE"],
  ["r_tn", "T Natarajan", "IND", "BWL", "PACE", 15, 81, 82, "R", "BASE"],
  ["r_hp2", "Harshal Patel", "IND", "BWL", "PACE", 44, 82, 80, "R", "BASE"],
  ["r_pk", "Prasidh Krishna", "IND", "BWL", "PACE", 18, 80, 78, "R", "BASE"],
  ["r_ws", "Washington Sundar", "IND", "AR", "SPIN", 76, 80, 79, "R", "BASE"],
  ["r_kp", "Krunal Pandya", "IND", "AR", "SPIN", 75, 80, 80, "R", "BASE"],
  ["r_ts", "Tristan Stubbs", "SA", "BAT", "RHB", 82, 30, 83, "R", "BASE"],
  ["r_mj", "Marco Jansen", "SA", "AR", "PACE", 72, 82, 79, "R", "BASE"],
  ["r_ll", "Liam Livingstone", "ENG", "AR", "SPIN", 81, 74, 80, "R", "BASE"],
  ["r_sc", "Sam Curran", "ENG", "AR", "PACE", 76, 81, 82, "R", "BASE"],
  ["r_ms2", "Marcus Stoinis", "AUS", "AR", "PACE", 81, 76, 81, "R", "BASE"],
  ["r_td", "Tim David", "AUS", "BAT", "RHB", 81, 20, 84, "R", "BASE"],
  ["r_gp", "Glenn Phillips", "NZ", "AR", "SPIN", 81, 72, 82, "R", "BASE"],
  ["r_na", "Noor Ahmad", "AFG", "BWL", "SPIN", 22, 82, 80, "R", "BASE"],
  ["r_mr", "Mustafizur Rahman", "BAN", "BWL", "PACE", 20, 81, 80, "R", "BASE"],

  // COMMON (65-74) — Great for Starter XI & Scouting
  ["c_ps", "Prabhsimran Singh", "IND", "WK", "RHB", 74, 15, 72, "C", "BASE"],
  ["c_js", "Jitesh Sharma", "IND", "WK", "RHB", 74, 15, 75, "C", "BASE"],
  ["c_ab2", "Abishek Porel", "IND", "WK", "LHB", 73, 15, 71, "C", "BASE"],
  ["c_ar", "Anuj Rawat", "IND", "WK", "LHB", 71, 15, 70, "C", "BASE"],
  ["c_ss2", "Shashank Singh", "IND", "BAT", "RHB", 74, 25, 78, "C", "BASE"],
  ["c_as2", "Ashutosh Sharma", "IND", "BAT", "RHB", 73, 15, 79, "C", "BASE"],
  ["c_nw", "Nehal Wadhera", "IND", "BAT", "LHB", 73, 20, 72, "C", "BASE"],
  ["c_nd", "Naman Dhir", "IND", "AR", "SPIN", 73, 64, 72, "C", "BASE"],
  ["c_ar2", "Angkrish Raghuvanshi", "IND", "BAT", "RHB", 72, 15, 70, "C", "BASE"],
  ["c_sr", "Sameer Rizvi", "IND", "BAT", "RHB", 71, 20, 72, "C", "BASE"],
  ["c_as3", "Abdul Samad", "IND", "BAT", "RHB", 73, 25, 74, "C", "BASE"],
  ["c_sa", "Shahbaz Ahmed", "IND", "AR", "SPIN", 70, 73, 72, "C", "BASE"],
  ["c_rk2", "Ramandeep Singh", "IND", "AR", "PACE", 73, 68, 75, "C", "BASE"],
  ["c_vs", "Vijay Shankar", "IND", "AR", "PACE", 72, 66, 70, "C", "BASE"],
  ["c_ml", "Mahipal Lomror", "IND", "AR", "SPIN", 72, 62, 73, "C", "BASE"],
  ["c_sk", "Sai Kishore", "IND", "BWL", "SPIN", 32, 74, 73, "C", "BASE"],
  ["c_yd", "Yash Dayal", "IND", "BWL", "PACE", 18, 74, 75, "C", "BASE"],
  ["c_ka", "Khaleel Ahmed", "IND", "BWL", "PACE", 16, 74, 72, "C", "BASE"],
  ["c_mk", "Mukesh Kumar", "IND", "BWL", "PACE", 18, 74, 73, "C", "BASE"],
  ["c_ak", "Avesh Khan", "IND", "BWL", "PACE", 22, 74, 73, "C", "BASE"],
  ["c_va", "Vaibhav Arora", "IND", "BWL", "PACE", 20, 73, 71, "C", "BASE"],
  ["c_td2", "Tushar Deshpande", "IND", "BWL", "PACE", 22, 73, 72, "C", "BASE"],
  ["c_ss3", "Suyash Sharma", "IND", "BWL", "SPIN", 15, 73, 71, "C", "BASE"],
  ["c_mm", "Mayank Markande", "IND", "BWL", "SPIN", 24, 72, 70, "C", "BASE"],
  ["c_ss4", "Sandeep Sharma", "IND", "BWL", "PACE", 24, 74, 76, "C", "BASE"],
  ["c_ms3", "Mohit Sharma", "IND", "BWL", "PACE", 20, 74, 75, "C", "BASE"]
];

export function unpackCard(row, upgrade = 0) {
  if (!row) return null;
  const [id, name, nat, role, style, bat, bwl, clutch, rarity, edition] = row;
  const b = Math.min(99, bat + upgrade);
  const w = Math.min(99, bwl + upgrade);
  const c = Math.min(99, clutch + upgrade);
  const ovr = role === "AR"
    ? Math.round((b + w + c) / 3)
    : role === "BWL"
      ? Math.round(w * 0.65 + c * 0.35)
      : Math.round(b * 0.65 + c * 0.35);
  return { id, name, nat, role, style, bat: b, bwl: w, clutch: c, ovr, rarity, edition, upgrade };
}

export function getCardById(id, upgrade = 0) {
    const tz = getTitaniumCard(id);
  if (tz) {
    return {
      id: tz.id,
      name: tz.name,
      nat: tz.nat,
      role: tz.role,
      style: tz.role === "BWL" ? "PACE" : "RHB",
      bat: Math.min(99, tz.bat + (upgrade || 0)),
      bwl: Math.min(99, tz.bwl + (upgrade || 0)),
      clutch: Math.min(99, tz.clutch + (upgrade || 0)),
      ovr: Math.min(99, tz.ovr + (upgrade || 0)),
      rarity: "T",
      edition: "TITANIUM ZERO 1/1",
      upgrade: upgrade || 0,
      playstyles: tz.ps,
      auctionOnly: true,
    };
  }
  const row = CLUB_POOL.find((r) => r[0] === id);
  return unpackCard(row, upgrade);
}

export function pickRandomCard(forcedRarity = null) {
  let r = forcedRarity;
  if (!r) {
    const roll = Math.random() * 100;
    let acc = 0;
    for (const [k, v] of Object.entries(RARITY_META)) {
      acc += v.weight;
      if (roll <= acc) { r = k; break; }
    }
    if (!r) r = "C";
  }
  const pool = CLUB_POOL.filter((x) => x[8] === r);
  const pick = pool[Math.floor(Math.random() * pool.length)] || CLUB_POOL[0];
  return unpackCard(pick);
  }
   
