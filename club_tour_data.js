// =========================================================================
// CLUB TOUR 2.0 · 23 ICONIC TEAMS (10 T20 · 8 ODI · 5 TEST) & FORMAT RULES
// =========================================================================

export const TOUR_FORMATS = {
  t20: {
    key: "t20",
    name: "T20 WORLD TOUR",
    short: "T20",
    overs: 20,
    maxBowlOvers: 4,
    inningsCount: 2,
    totalStages: 10,
    halfStage: 5,
    accent: "#38BDF8",
    bg: "assets/tour/ch_t20.jpg",
    trophyName: "T20 World Cup",
    halfReward: { coins: 500, minOvr: 84, maxOvr: 90, pick3: false, label: "84–90 OVR Tradeable Pack + 500 🪙" },
    finalReward: { coins: 1500, minOvr: 90, maxOvr: 96, pick3: true, label: "90–96 OVR 1-of-3 Pick + 1,500 🪙 + 🏆 T20 Cup" },
    repeatCoins: 60,
    centuryBonus: 40,
    fiveWktBonus: 40,
    dlsBonus: 40
  },
  odi: {
    key: "odi",
    name: "ODI WORLD CUP TOUR",
    short: "ODI",
    overs: 50,
    maxBowlOvers: 10,
    inningsCount: 2,
    totalStages: 8,
    halfStage: 4,
    accent: "#FBBF24",
    bg: "assets/tour/ch_odi.jpg",
    trophyName: "ODI World Cup",
    halfReward: { coins: 750, minOvr: 86, maxOvr: 92, pick3: false, label: "86–92 OVR Tradeable Pack + 750 🪙" },
    finalReward: { coins: 2500, minOvr: 92, maxOvr: 97, pick3: true, label: "92–97 OVR 1-of-3 Pick + 2,500 🪙 + 🏆 ODI Cup" },
    repeatCoins: 100,
    centuryBonus: 60,
    fiveWktBonus: 60,
    dlsBonus: 75
  },
  test: {
    key: "test",
    name: "TEST CHAMPIONSHIP",
    short: "TEST",
    overs: 450,
    oversPerDay: 90,
    maxDays: 5,
    maxBowlOvers: 999,
    inningsCount: 4,
    totalStages: 5,
    halfStage: 3,
    accent: "#34D399",
    bg: "assets/tour/ch_test.jpg",
    trophyName: "Test Mace",
    halfReward: { coins: 1000, minOvr: 88, maxOvr: 94, pick3: true, label: "88–94 OVR 1-of-3 Pick + 1,000 🪙" },
    finalReward: { coins: 4000, minOvr: 94, maxOvr: 98, pick3: true, label: "94–98 OVR 1-of-3 Pick + 4,000 🪙 + 🏏 Test Mace" },
    repeatCoins: 200,
    centuryBonus: 100,
    fiveWktBonus: 100,
    inningsWinBonus: 150,
    drawCoins: 250
  }
};

export const TRIPLE_CROWN_REWARD = {
  coins: 5000,
  minOvr: 99,
  maxOvr: 99,
  pick3: true,
  label: "99 OVR GOAT 1-of-3 Tradeable Pick + 5,000 🪙 + 👑 Triple Crown Aura"
};

// Compact player builder: [name, role, bat, bwl, clt, style] -> style: bat | pace | spin
const mkXi = (arr) => arr.map(([name, role, bat, bwl, clt, style]) => ({
  name, role, bat, bwl, clt, style: style || (role === "BWL" ? "pace" : "bat")
}));

export const TOUR_TEAMS = [
  // =========================================================================
  // T20 WORLD TOUR (10 TEAMS)
  // =========================================================================
  {
    id: "t20_01_rcb2016", fmt: "t20", stage: 1, name: "2016 RCB", short: "RCB", ovr: 84,
    venue: "M. Chinnaswamy Stadium", color: "#EF4444", coins: 250,
    pitch: { type: "flat", label: "Flat Belter", pace: 48, spin: 52, bat: 92, wear: 25 },
    weather: "Clear Night", perk: "Powerplay Carnage (+10% top-order boundaries)",
    img: "assets/tour/teams/t20_01_rcb2016.jpg",
    xi: mkXi([
      ["Chris Gayle", "BAT", 90, 42, 86, "bat"],
      ["Virat Kohli", "BAT", 94, 38, 92, "bat"],
      ["AB de Villiers", "WK", 93, 30, 91, "bat"],
      ["KL Rahul", "BAT", 84, 25, 80, "bat"],
      ["Shane Watson", "AR", 84, 83, 84, "pace"],
      ["Sachin Baby", "BAT", 74, 30, 74, "bat"],
      ["Stuart Binny", "AR", 75, 74, 75, "pace"],
      ["Chris Jordan", "BWL", 55, 81, 78, "pace"],
      ["Iqbal Abdulla", "BWL", 52, 77, 74, "spin"],
      ["Sreenath Aravind", "BWL", 42, 79, 75, "pace"],
      ["Yuzvendra Chahal", "BWL", 40, 86, 84, "spin"]
    ])
  },
  {
    id: "t20_02_srh2016", fmt: "t20", stage: 2, name: "2016 SRH", short: "SRH", ovr: 85,
    venue: "Rajiv Gandhi Intl, Hyderabad", color: "#F97316", coins: 270,
    pitch: { type: "balanced", label: "Balanced Seamer", pace: 76, spin: 64, bat: 74, wear: 38 },
    weather: "Humid Night", perk: "Death Bowling Cartel (+12% yorker accuracy Ov 16–20)",
    img: "assets/tour/teams/t20_02_srh2016.jpg",
    xi: mkXi([
      ["David Warner", "BAT", 93, 30, 90, "bat"],
      ["Shikhar Dhawan", "BAT", 86, 25, 82, "bat"],
      ["Moises Henriques", "AR", 80, 79, 78, "pace"],
      ["Yuvraj Singh", "AR", 85, 72, 86, "spin"],
      ["Deepak Hooda", "AR", 77, 68, 76, "spin"],
      ["Ben Cutting", "AR", 79, 78, 82, "pace"],
      ["Naman Ojha", "WK", 76, 20, 74, "bat"],
      ["Bipul Sharma", "AR", 68, 77, 75, "spin"],
      ["Bhuvneshwar Kumar", "BWL", 50, 91, 88, "pace"],
      ["Barinder Sran", "BWL", 42, 80, 76, "pace"],
      ["Mustafizur Rahman", "BWL", 38, 90, 87, "pace"]
    ])
  },
  {
    id: "t20_03_csk2018", fmt: "t20", stage: 3, name: "2018 CSK", short: "CSK", ovr: 87,
    venue: "MA Chidambaram, Chepauk", color: "#FACC15", coins: 290,
    pitch: { type: "dust", label: "Chepauk Turner", pace: 56, spin: 88, bat: 70, wear: 72 },
    weather: "Warm Humid", perk: "Chepauk Chokehold (Spin & slower balls grip hard)",
    img: "assets/tour/teams/t20_03_csk2018.jpg",
    xi: mkXi([
      ["Shane Watson", "AR", 89, 80, 88, "pace"],
      ["Faf du Plessis", "BAT", 87, 30, 85, "bat"],
      ["Suresh Raina", "BAT", 88, 60, 86, "spin"],
      ["Ambati Rayudu", "BAT", 87, 25, 84, "bat"],
      ["MS Dhoni", "WK", 90, 25, 95, "bat"],
      ["Dwayne Bravo", "AR", 80, 89, 88, "pace"],
      ["Ravindra Jadeja", "AR", 82, 87, 86, "spin"],
      ["Karn Sharma", "BWL", 56, 81, 78, "spin"],
      ["Deepak Chahar", "BWL", 54, 86, 83, "pace"],
      ["Shardul Thakur", "BWL", 58, 84, 82, "pace"],
      ["Lungi Ngidi", "BWL", 42, 86, 83, "pace"]
    ])
  },
  {
    id: "t20_04_mi2020", fmt: "t20", stage: 4, name: "2020 MI", short: "MI", ovr: 89,
    venue: "Wankhede Stadium, Mumbai", color: "#3B82F6", coins: 310,
    pitch: { type: "flat", label: "True Bounce", pace: 78, spin: 58, bat: 86, wear: 30 },
    weather: "Coastal Dew", perk: "Powerplay Swing + Nuclear Finishers (Pollard/Hardik)",
    img: "assets/tour/teams/t20_04_mi2020.jpg",
    xi: mkXi([
      ["Rohit Sharma", "BAT", 91, 35, 90, "bat"],
      ["Quinton de Kock", "WK", 89, 20, 86, "bat"],
      ["Suryakumar Yadav", "BAT", 91, 25, 88, "bat"],
      ["Ishan Kishan", "BAT", 87, 20, 84, "bat"],
      ["Hardik Pandya", "AR", 89, 82, 90, "pace"],
      ["Kieron Pollard", "AR", 89, 78, 91, "pace"],
      ["Krunal Pandya", "AR", 79, 82, 80, "spin"],
      ["Nathan Coulter-Nile", "BWL", 62, 84, 80, "pace"],
      ["Rahul Chahar", "BWL", 48, 84, 81, "spin"],
      ["Trent Boult", "BWL", 46, 92, 89, "pace"],
      ["Jasprit Bumrah", "BWL", 42, 95, 94, "pace"]
    ])
  },
  {
    id: "t20_05_gt2022", fmt: "t20", stage: 5, name: "2022 GT", short: "GT", ovr: 90,
    venue: "Narendra Modi Stadium", color: "#38BDF8", coins: 340,
    pitch: { type: "balanced", label: "Sporting Surface", pace: 78, spin: 74, bat: 80, wear: 44 },
    weather: "Clear Night", perk: "Ice Finishers (+12% batting surge in final 4 overs)",
    img: "assets/tour/teams/t20_05_gt2022.jpg",
    xi: mkXi([
      ["Wriddhiman Saha", "WK", 83, 20, 80, "bat"],
      ["Shubman Gill", "BAT", 90, 25, 88, "bat"],
      ["Matthew Wade", "BAT", 82, 20, 80, "bat"],
      ["Hardik Pandya", "AR", 90, 86, 91, "pace"],
      ["David Miller", "BAT", 90, 25, 92, "bat"],
      ["Rahul Tewatia", "AR", 84, 74, 90, "spin"],
      ["Rashid Khan", "BWL", 74, 94, 92, "spin"],
      ["R Sai Kishore", "BWL", 54, 83, 80, "spin"],
      ["Lockie Ferguson", "BWL", 46, 88, 84, "pace"],
      ["Yash Dayal", "BWL", 42, 83, 79, "pace"],
      ["Mohammed Shami", "BWL", 46, 91, 88, "pace"]
    ])
  },
  {
    id: "t20_06_kkr2024", fmt: "t20", stage: 6, name: "2024 KKR", short: "KKR", ovr: 92,
    venue: "Eden Gardens, Kolkata", color: "#A855F7", coins: 360,
    pitch: { type: "balanced", label: "Eden Pace & Spin", pace: 74, spin: 82, bat: 84, wear: 52 },
    weather: "Humid Night", perk: "Mystery Spin Web (Narine & Varun choke middle overs)",
    img: "assets/tour/teams/t20_06_kkr2024.jpg",
    xi: mkXi([
      ["Phil Salt", "WK", 91, 20, 88, "bat"],
      ["Sunil Narine", "AR", 88, 94, 91, "spin"],
      ["Venkatesh Iyer", "AR", 88, 70, 87, "pace"],
      ["Shreyas Iyer", "BAT", 89, 25, 88, "bat"],
      ["Rinku Singh", "BAT", 89, 25, 92, "bat"],
      ["Andre Russell", "AR", 92, 88, 92, "pace"],
      ["Ramandeep Singh", "AR", 82, 72, 82, "pace"],
      ["Mitchell Starc", "BWL", 58, 93, 92, "pace"],
      ["Harshit Rana", "BWL", 50, 87, 85, "pace"],
      ["Vaibhav Arora", "BWL", 44, 85, 82, "pace"],
      ["Varun Chakravarthy", "BWL", 40, 92, 89, "spin"]
    ])
  },
  {
    id: "t20_07_wi2016", fmt: "t20", stage: 7, name: "2016 West Indies T20", short: "WI", ovr: 93,
    venue: "Eden Gardens Final", color: "#BE123C", coins: 390,
    pitch: { type: "flat", label: "Six-Hitting Deck", pace: 68, spin: 70, bat: 88, wear: 40 },
    weather: "Clear Night", perk: "Six-Hitting Storm (Extreme boundary power down to #8)",
    img: "assets/tour/teams/t20_07_wi2016.jpg",
    xi: mkXi([
      ["Chris Gayle", "BAT", 95, 50, 92, "bat"],
      ["Johnson Charles", "BAT", 86, 20, 84, "bat"],
      ["Lendl Simmons", "BAT", 88, 35, 88, "bat"],
      ["Marlon Samuels", "BAT", 91, 68, 93, "spin"],
      ["Dwayne Bravo", "AR", 85, 92, 92, "pace"],
      ["Andre Russell", "AR", 93, 90, 93, "pace"],
      ["Daren Sammy", "AR", 84, 80, 90, "pace"],
      ["Carlos Brathwaite", "AR", 86, 84, 94, "pace"],
      ["Denesh Ramdin", "WK", 79, 20, 78, "bat"],
      ["Samuel Badree", "BWL", 46, 93, 90, "spin"],
      ["Sulieman Benn", "BWL", 44, 87, 85, "spin"]
    ])
  },
  {
    id: "t20_08_eng2022", fmt: "t20", stage: 8, name: "2022 England T20", short: "ENG", ovr: 94,
    venue: "MCG, Melbourne", color: "#DC2626", coins: 420,
    pitch: { type: "seamer", label: "MCG Bounce", pace: 84, spin: 68, bat: 82, wear: 36 },
    weather: "Overcast", perk: "Bat-Deep Bazball (Relentless tempo from Ball 1)",
    img: "assets/tour/teams/t20_08_eng2022.jpg",
    xi: mkXi([
      ["Jos Buttler", "WK", 96, 20, 95, "bat"],
      ["Alex Hales", "BAT", 92, 20, 90, "bat"],
      ["Phil Salt", "BAT", 89, 20, 86, "bat"],
      ["Ben Stokes", "AR", 92, 86, 96, "pace"],
      ["Harry Brook", "BAT", 90, 30, 88, "bat"],
      ["Liam Livingstone", "AR", 90, 82, 88, "spin"],
      ["Moeen Ali", "AR", 86, 84, 86, "spin"],
      ["Sam Curran", "AR", 82, 93, 92, "pace"],
      ["Chris Woakes", "BWL", 74, 89, 86, "pace"],
      ["Chris Jordan", "BWL", 62, 88, 86, "pace"],
      ["Adil Rashid", "BWL", 55, 93, 91, "spin"]
    ])
  },
  {
    id: "t20_09_ind2024", fmt: "t20", stage: 9, name: "2024 India T20", short: "IND", ovr: 96,
    venue: "Kensington Oval, Barbados", color: "#2563EB", coins: 450,
    pitch: { type: "balanced", label: "Championship Deck", pace: 82, spin: 78, bat: 82, wear: 48 },
    weather: "Breezy", perk: "Unbeaten Champions (Elite pressure defense + Bumrah lock)",
    img: "assets/tour/teams/t20_09_ind2024.jpg",
    xi: mkXi([
      ["Rohit Sharma", "BAT", 95, 30, 95, "bat"],
      ["Virat Kohli", "BAT", 96, 30, 96, "bat"],
      ["Rishabh Pant", "WK", 90, 20, 89, "bat"],
      ["Suryakumar Yadav", "BAT", 96, 25, 93, "bat"],
      ["Shivam Dube", "AR", 88, 74, 88, "pace"],
      ["Hardik Pandya", "AR", 93, 91, 95, "pace"],
      ["Axar Patel", "AR", 88, 92, 92, "spin"],
      ["Ravindra Jadeja", "AR", 87, 90, 90, "spin"],
      ["Kuldeep Yadav", "BWL", 52, 94, 91, "spin"],
      ["Arshdeep Singh", "BWL", 46, 94, 92, "pace"],
      ["Jasprit Bumrah", "BWL", 44, 98, 97, "pace"]
    ])
  },
  {
    id: "t20_10_t20xi", fmt: "t20", stage: 10, name: "All-Time T20 World XI", short: "T20XI", ovr: 99,
    venue: "Prime Pitch Final Arena", color: "#FDE047", coins: 650, isBoss: true,
    pitch: { type: "balanced", label: "Final Boss Arena", pace: 80, spin: 80, bat: 85, wear: 45 },
    weather: "Electric Night", perk: "99-OVR FINAL BOSS (Zero weak overs · Buttler · Russell · Malinga)",
    img: "assets/tour/teams/t20_10_t20xi.jpg",
    xi: mkXi([
      ["Chris Gayle", "BAT", 99, 55, 98, "bat"],
      ["Jos Buttler", "WK", 99, 25, 99, "bat"],
      ["Virat Kohli", "BAT", 99, 35, 99, "bat"],
      ["AB de Villiers", "BAT", 99, 30, 99, "bat"],
      ["Suryakumar Yadav", "BAT", 98, 25, 97, "bat"],
      ["Andre Russell", "AR", 98, 95, 99, "pace"],
      ["Dwayne Bravo", "AR", 92, 97, 98, "pace"],
      ["Sunil Narine", "AR", 89, 99, 97, "spin"],
      ["Rashid Khan", "BWL", 82, 99, 98, "spin"],
      ["Jasprit Bumrah", "BWL", 50, 99, 99, "pace"],
      ["Lasith Malinga", "BWL", 48, 99, 99, "pace"]
    ])
  },

  // =========================================================================
  // ODI WORLD CUP TOUR (8 TEAMS)
  // =========================================================================
  {
    id: "odi_01_sl1996", fmt: "odi", stage: 1, name: "1996 Sri Lanka", short: "SL96", ovr: 85,
    venue: "Gaddafi Stadium, Lahore", color: "#2563EB", coins: 400,
    pitch: { type: "dust", label: "Subcontinent Turner", pace: 60, spin: 86, bat: 80, wear: 65 },
    weather: "Twilight", perk: "Pinch-Hitter Blitz (+12% aggression in Powerplay 1)",
    img: "assets/tour/teams/odi_01_sl1996.jpg",
    xi: mkXi([
      ["Sanath Jayasuriya", "AR", 92, 82, 90, "spin"],
      ["Romesh Kaluwitharana", "WK", 83, 20, 82, "bat"],
      ["Asanka Gurusinha", "BAT", 84, 45, 83, "pace"],
      ["Aravinda de Silva", "BAT", 93, 70, 94, "spin"],
      ["Arjuna Ranatunga", "BAT", 88, 55, 92, "pace"],
      ["Hashan Tillakaratne", "BAT", 82, 25, 82, "bat"],
      ["Roshan Mahanama", "BAT", 82, 25, 81, "bat"],
      ["Kumar Dharmasena", "AR", 72, 83, 81, "spin"],
      ["Chaminda Vaas", "BWL", 66, 89, 86, "pace"],
      ["Pramodya Wickramasinghe", "BWL", 52, 82, 80, "pace"],
      ["Muttiah Muralitharan", "BWL", 45, 93, 91, "spin"]
    ])
  },
  {
    id: "odi_02_pak1999", fmt: "odi", stage: 2, name: "1999 Pakistan", short: "PAK99", ovr: 87,
    venue: "Old Trafford, Manchester", color: "#10B981", coins: 450,
    pitch: { type: "seamer", label: "English Seam & Reverse", pace: 88, spin: 68, bat: 72, wear: 42 },
    weather: "Overcast", perk: "Sultans of Reverse Swing (Lethal pace Ov 35–50)",
    img: "assets/tour/teams/odi_02_pak1999.jpg",
    xi: mkXi([
      ["Saeed Anwar", "BAT", 92, 25, 89, "bat"],
      ["Shahid Afridi", "AR", 86, 85, 88, "spin"],
      ["Ijaz Ahmed", "BAT", 85, 30, 84, "bat"],
      ["Inzamam-ul-Haq", "BAT", 91, 25, 90, "bat"],
      ["Abdur Razzaq", "AR", 85, 86, 87, "pace"],
      ["Moin Khan", "WK", 84, 20, 86, "bat"],
      ["Azhar Mahmood", "AR", 82, 84, 83, "pace"],
      ["Wasim Akram", "BWL", 76, 95, 94, "pace"],
      ["Saqlain Mushtaq", "BWL", 62, 92, 90, "spin"],
      ["Shoaib Akhtar", "BWL", 48, 92, 89, "pace"],
      ["Waqar Younis", "BWL", 50, 92, 90, "pace"]
    ])
  },
  {
    id: "odi_03_aus2003", fmt: "odi", stage: 3, name: "2003 Australia", short: "AUS03", ovr: 90,
    venue: "Wanderers, Johannesburg", color: "#EAB308", coins: 500,
    pitch: { type: "seamer", label: "Fast Highveld Bounce", pace: 86, spin: 62, bat: 82, wear: 34 },
    weather: "Clear", perk: "The Invincibles (Relentless channel discipline & big scores)",
    img: "assets/tour/teams/odi_03_aus2003.jpg",
    xi: mkXi([
      ["Adam Gilchrist", "WK", 95, 20, 94, "bat"],
      ["Matthew Hayden", "BAT", 92, 25, 91, "bat"],
      ["Ricky Ponting", "BAT", 96, 30, 96, "bat"],
      ["Damien Martyn", "BAT", 90, 40, 89, "bat"],
      ["Andrew Symonds", "AR", 90, 83, 92, "pace"],
      ["Michael Bevan", "BAT", 93, 55, 96, "spin"],
      ["Darren Lehmann", "AR", 86, 76, 86, "spin"],
      ["Brad Hogg", "BWL", 68, 87, 85, "spin"],
      ["Andy Bichel", "BWL", 72, 87, 88, "pace"],
      ["Brett Lee", "BWL", 64, 93, 90, "pace"],
      ["Glenn McGrath", "BWL", 44, 96, 95, "pace"]
    ])
  },
  {
    id: "odi_04_ind2011", fmt: "odi", stage: 4, name: "2011 India", short: "IND11", ovr: 92,
    venue: "Wankhede Stadium, Mumbai", color: "#0EA5E9", coins: 560,
    pitch: { type: "balanced", label: "Wankhede Classic", pace: 74, spin: 78, bat: 86, wear: 50 },
    weather: "Coastal Dew", perk: "Home World Cup Roar (+15% Clutch in chases)",
    img: "assets/tour/teams/odi_04_ind2011.jpg",
    xi: mkXi([
      ["Virender Sehwag", "BAT", 94, 65, 92, "spin"],
      ["Sachin Tendulkar", "BAT", 97, 68, 96, "spin"],
      ["Gautam Gambhir", "BAT", 92, 20, 93, "bat"],
      ["Virat Kohli", "BAT", 92, 35, 92, "bat"],
      ["Yuvraj Singh", "AR", 93, 86, 96, "spin"],
      ["MS Dhoni", "WK", 95, 25, 98, "bat"],
      ["Suresh Raina", "AR", 88, 72, 89, "spin"],
      ["Harbhajan Singh", "BWL", 70, 90, 88, "spin"],
      ["Zaheer Khan", "BWL", 60, 94, 92, "pace"],
      ["Munaf Patel", "BWL", 46, 86, 84, "pace"],
      ["S Sreesanth", "BWL", 44, 86, 84, "pace"]
    ])
  },
  {
    id: "odi_05_nz2015", fmt: "odi", stage: 5, name: "2015 New Zealand", short: "NZ15", ovr: 93,
    venue: "Eden Park, Auckland", color: "#94A3B8", coins: 610,
    pitch: { type: "seamer", label: "Swing & Short Boundaries", pace: 88, spin: 66, bat: 84, wear: 32 },
    weather: "Overcast", perk: "Swing & Fearless Blitz (Boult/Southee early swing)",
    img: "assets/tour/teams/odi_05_nz2015.jpg",
    xi: mkXi([
      ["Brendon McCullum", "BAT", 94, 25, 94, "bat"],
      ["Martin Guptill", "BAT", 93, 25, 91, "bat"],
      ["Kane Williamson", "BAT", 94, 65, 94, "spin"],
      ["Ross Taylor", "BAT", 92, 25, 91, "bat"],
      ["Grant Elliott", "AR", 88, 78, 93, "pace"],
      ["Corey Anderson", "AR", 88, 84, 87, "pace"],
      ["Luke Ronchi", "WK", 84, 20, 83, "bat"],
      ["Daniel Vettori", "AR", 82, 92, 91, "spin"],
      ["Tim Southee", "BWL", 66, 92, 89, "pace"],
      ["Matt Henry", "BWL", 54, 89, 86, "pace"],
      ["Trent Boult", "BWL", 50, 95, 93, "pace"]
    ])
  },
  {
    id: "odi_06_eng2019", fmt: "odi", stage: 6, name: "2019 England", short: "ENG19", ovr: 95,
    venue: "Lord's Cricket Ground", color: "#38BDF8", coins: 680,
    pitch: { type: "balanced", label: "Lord's Slope & Carry", pace: 84, spin: 72, bat: 84, wear: 40 },
    weather: "Overcast", perk: "Barest of Margins (Deep batting + Archer/Stokes clutch)",
    img: "assets/tour/teams/odi_06_eng2019.jpg",
    xi: mkXi([
      ["Jason Roy", "BAT", 93, 20, 91, "bat"],
      ["Jonny Bairstow", "BAT", 93, 20, 91, "bat"],
      ["Joe Root", "BAT", 95, 70, 94, "spin"],
      ["Eoin Morgan", "BAT", 92, 20, 93, "bat"],
      ["Ben Stokes", "AR", 95, 89, 98, "pace"],
      ["Jos Buttler", "WK", 95, 20, 95, "bat"],
      ["Chris Woakes", "AR", 82, 92, 90, "pace"],
      ["Liam Plunkett", "BWL", 68, 90, 88, "pace"],
      ["Jofra Archer", "BWL", 62, 95, 94, "pace"],
      ["Adil Rashid", "BWL", 58, 92, 90, "spin"],
      ["Mark Wood", "BWL", 52, 92, 89, "pace"]
    ])
  },
  {
    id: "odi_07_aus2023", fmt: "odi", stage: 7, name: "2023 Australia", short: "AUS23", ovr: 96,
    venue: "Ahmedabad Final", color: "#FACC15", coins: 750,
    pitch: { type: "dust", label: "Dry Slow Final Deck", pace: 78, spin: 82, bat: 78, wear: 62 },
    weather: "Twilight", perk: "Big-Match Killers (Tactical fields + relentless squeeze)",
    img: "assets/tour/teams/odi_07_aus2023.jpg",
    xi: mkXi([
      ["David Warner", "BAT", 94, 25, 93, "bat"],
      ["Travis Head", "BAT", 96, 68, 97, "spin"],
      ["Mitchell Marsh", "AR", 92, 82, 91, "pace"],
      ["Steve Smith", "BAT", 94, 55, 93, "spin"],
      ["Marnus Labuschagne", "BAT", 91, 60, 92, "spin"],
      ["Glenn Maxwell", "AR", 95, 84, 96, "spin"],
      ["Josh Inglis", "WK", 88, 20, 86, "bat"],
      ["Pat Cummins", "BWL", 78, 95, 96, "pace"],
      ["Mitchell Starc", "BWL", 68, 95, 95, "pace"],
      ["Adam Zampa", "BWL", 50, 94, 92, "spin"],
      ["Josh Hazlewood", "BWL", 48, 95, 93, "pace"]
    ])
  },
  {
    id: "odi_08_odixi", fmt: "odi", stage: 8, name: "All-Time ODI World XI", short: "ODIXI", ovr: 99,
    venue: "World Cup Final Cathedral", color: "#FDE047", coins: 1000, isBoss: true,
    pitch: { type: "balanced", label: "World Cup Final Pitch", pace: 82, spin: 82, bat: 84, wear: 48 },
    weather: "Twilight", perk: "99-OVR FINAL BOSS (Sachin · Kohli · Viv · Dhoni · McGrath · Murali)",
    img: "assets/tour/teams/odi_08_odixi.jpg",
    xi: mkXi([
      ["Sachin Tendulkar", "BAT", 99, 72, 99, "spin"],
      ["Rohit Sharma", "BAT", 98, 35, 97, "bat"],
      ["Virat Kohli", "BAT", 99, 35, 99, "bat"],
      ["Viv Richards", "BAT", 99, 68, 99, "spin"],
      ["AB de Villiers", "BAT", 99, 30, 98, "bat"],
      ["MS Dhoni", "WK", 98, 25, 99, "bat"],
      ["Lance Klusener", "AR", 95, 93, 98, "pace"],
      ["Wasim Akram", "BWL", 82, 99, 98, "pace"],
      ["Jasprit Bumrah", "BWL", 50, 99, 99, "pace"],
      ["Glenn McGrath", "BWL", 46, 99, 99, "pace"],
      ["Muttiah Muralitharan", "BWL", 46, 99, 99, "spin"]
    ])
  },

  // =========================================================================
  // TEST CHAMPIONSHIP TOUR (5 TEAMS · 5-DAY REALISTIC TESTS)
  // =========================================================================
  {
    id: "test_01_wi1984", fmt: "test", stage: 1, name: "1984 West Indies", short: "WI84", ovr: 89,
    venue: "Sabina Park, Jamaica", color: "#BE123C", coins: 750,
    pitch: { type: "seamer", label: "Lightning Pace & Bounce", pace: 94, spin: 56, bat: 76, wear: 45 },
    weather: "Clear", perk: "The Pace Quartet (4 relentless express quicks — brutal bouncers)",
    img: "assets/tour/teams/test_01_wi1984.jpg",
    xi: mkXi([
      ["Gordon Greenidge", "BAT", 92, 25, 90, "bat"],
      ["Desmond Haynes", "BAT", 90, 25, 89, "bat"],
      ["Richie Richardson", "BAT", 89, 25, 88, "bat"],
      ["Viv Richards", "BAT", 96, 65, 96, "spin"],
      ["Larry Gomes", "BAT", 87, 45, 88, "pace"],
      ["Clive Lloyd", "BAT", 92, 40, 94, "pace"],
      ["Jeff Dujon", "WK", 86, 20, 86, "bat"],
      ["Malcolm Marshall", "BWL", 78, 96, 95, "pace"],
      ["Joel Garner", "BWL", 62, 95, 92, "pace"],
      ["Michael Holding", "BWL", 60, 94, 91, "pace"],
      ["Courtney Walsh", "BWL", 48, 93, 91, "pace"]
    ])
  },
  {
    id: "test_02_aus2005", fmt: "test", stage: 2, name: "2005 Australia", short: "AUS05", ovr: 92,
    venue: "MCG, Melbourne", color: "#10B981", coins: 950,
    pitch: { type: "balanced", label: "Classic 5-Day Test Deck", pace: 84, spin: 82, bat: 80, wear: 62 },
    weather: "Sunny", perk: "Warne & McGrath Era (New-ball precision + Day 4–5 drift)",
    img: "assets/tour/teams/test_02_aus2005.jpg",
    xi: mkXi([
      ["Justin Langer", "BAT", 92, 25, 91, "bat"],
      ["Matthew Hayden", "BAT", 94, 25, 92, "bat"],
      ["Ricky Ponting", "BAT", 96, 30, 95, "bat"],
      ["Damien Martyn", "BAT", 91, 35, 90, "bat"],
      ["Michael Clarke", "BAT", 92, 72, 91, "spin"],
      ["Simon Katich", "AR", 88, 72, 87, "spin"],
      ["Adam Gilchrist", "WK", 95, 20, 95, "bat"],
      ["Shane Warne", "BWL", 78, 97, 97, "spin"],
      ["Brett Lee", "BWL", 68, 92, 90, "pace"],
      ["Jason Gillespie", "BWL", 66, 91, 89, "pace"],
      ["Glenn McGrath", "BWL", 46, 97, 96, "pace"]
    ])
  },
  {
    id: "test_03_sa2012", fmt: "test", stage: 3, name: "2012 South Africa", short: "SA12", ovr: 94,
    venue: "Newlands, Cape Town", color: "#059669", coins: 1150,
    pitch: { type: "seamer", label: "Newlands Seam & Carry", pace: 92, spin: 68, bat: 76, wear: 55 },
    weather: "Overcast", perk: "Steyn & Philander Wall (Relentless seam + unbreakable batting)",
    img: "assets/tour/teams/test_03_sa2012.jpg",
    xi: mkXi([
      ["Graeme Smith", "BAT", 94, 30, 95, "bat"],
      ["Alviro Petersen", "BAT", 86, 25, 85, "bat"],
      ["Hashim Amla", "BAT", 96, 25, 95, "bat"],
      ["Jacques Kallis", "AR", 97, 91, 96, "pace"],
      ["AB de Villiers", "WK", 96, 25, 95, "bat"],
      ["JP Duminy", "AR", 86, 76, 86, "spin"],
      ["Faf du Plessis", "BAT", 91, 30, 93, "bat"],
      ["Vernon Philander", "BWL", 78, 94, 91, "pace"],
      ["Dale Steyn", "BWL", 66, 97, 96, "pace"],
      ["Morne Morkel", "BWL", 56, 92, 90, "pace"],
      ["Imran Tahir", "BWL", 46, 89, 87, "spin"]
    ])
  },
  {
    id: "test_04_ind2021", fmt: "test", stage: 4, name: "2021 India", short: "IND21", ovr: 96,
    venue: "The Gabba / Chepauk", color: "#2563EB", coins: 1350,
    pitch: { type: "dust", label: "Cracking 5-Day Pitch", pace: 84, spin: 92, bat: 78, wear: 78 },
    weather: "Warm", perk: "Fortress India (Ashwin & Jadeja on Day 4–5 + Bumrah reverse)",
    img: "assets/tour/teams/test_04_ind2021.jpg",
    xi: mkXi([
      ["Rohit Sharma", "BAT", 94, 30, 93, "bat"],
      ["Shubman Gill", "BAT", 91, 25, 91, "bat"],
      ["Cheteshwar Pujara", "BAT", 94, 20, 95, "bat"],
      ["Virat Kohli", "BAT", 97, 30, 96, "bat"],
      ["Ajinkya Rahane", "BAT", 91, 25, 92, "bat"],
      ["Rishabh Pant", "WK", 95, 20, 96, "bat"],
      ["Ravindra Jadeja", "AR", 92, 95, 94, "spin"],
      ["Ravichandran Ashwin", "AR", 88, 97, 95, "spin"],
      ["Mohammed Shami", "BWL", 58, 94, 92, "pace"],
      ["Ishant Sharma", "BWL", 52, 91, 90, "pace"],
      ["Jasprit Bumrah", "BWL", 50, 98, 97, "pace"]
    ])
  },
  {
    id: "test_05_testxi", fmt: "test", stage: 5, name: "All-Time Test GOAT XI", short: "TESTXI", ovr: 99,
    venue: "Lord's Heritage Cathedral", color: "#FDE047", coins: 1750, isBoss: true,
    pitch: { type: "balanced", label: "Lord's Ultimate Test", pace: 88, spin: 88, bat: 80, wear: 72 },
    weather: "Overcast", perk: "99-OVR FINAL BOSS (Bradman · Tendulkar · Lara · Marshall · Warne · Murali)",
    img: "assets/tour/teams/test_05_testxi.jpg",
    xi: mkXi([
      ["Sunil Gavaskar", "BAT", 98, 25, 98, "bat"],
      ["Matthew Hayden", "BAT", 97, 25, 96, "bat"],
      ["Don Bradman", "BAT", 99, 30, 99, "bat"],
      ["Sachin Tendulkar", "BAT", 99, 72, 99, "spin"],
      ["Brian Lara", "BAT", 99, 25, 99, "bat"],
      ["Garfield Sobers", "AR", 98, 94, 98, "pace"],
      ["Adam Gilchrist", "WK", 97, 20, 98, "bat"],
      ["Malcolm Marshall", "BWL", 82, 99, 99, "pace"],
      ["Shane Warne", "BWL", 80, 99, 99, "spin"],
      ["Glenn McGrath", "BWL", 48, 99, 99, "pace"],
      ["Muttiah Muralitharan", "BWL", 48, 99, 99, "spin"]
    ])
  }
];

export const getTeamsByFormat = (fmt) =>
  TOUR_TEAMS.filter((t) => t.fmt === fmt).sort((a, b) => a.stage - b.stage);

export const getTourTeamById = (id) =>
  TOUR_TEAMS.find((t) => t.id === id) || null;
