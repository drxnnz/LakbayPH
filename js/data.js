// @ts-check
/**
 * Static geography dataset for Lakbay PH.
 * Region -> provinces/cities, each with the capital and its coordinates.
 * Extracted from the legacy single-file app (V84); the source boundaries come
 * from PSA-derived TopoJSON (see scripts/build-ph-topo.ps1).
 */
const REGIONS = {
  "CAR": {
    name: "Cordillera Administrative Region",
    bounds: [[16.35, 120.45], [18.15, 121.55]],
    items: [
      { p: "Apayao", c: "Kabugao", lat: 18.007, lng: 121.184 },
      { p: "Abra", c: "Bangued", lat: 17.596, lng: 120.618 },
      { p: "Kalinga", c: "Tabuk", lat: 17.418, lng: 121.444 },
      { p: "Mountain Province", c: "Bontoc", lat: 17.089, lng: 120.977 },
      { p: "Ifugao", c: "Lagawe", lat: 16.800, lng: 121.119 },
      { p: "Benguet", c: "La Trinidad", lat: 16.462, lng: 120.588 }
    ]
  },
  "NCR": {
    name: "National Capital Region",
    bounds: [[14.38, 120.92], [14.72, 121.12]],
    items: [
      { p: "Manila", c: "Manila", lat: 14.5995, lng: 120.9842 },
      { p: "Quezon City", c: "Quezon City", lat: 14.6760, lng: 121.0437 },
      { p: "Caloocan", c: "Caloocan", lat: 14.6488, lng: 120.9830 },
      { p: "Las Piñas", c: "Las Piñas", lat: 14.4500, lng: 120.9830 },
      { p: "Makati", c: "Makati", lat: 14.5547, lng: 121.0244 },
      { p: "Malabon", c: "Malabon", lat: 14.6620, lng: 120.9570 },
      { p: "Mandaluyong", c: "Mandaluyong", lat: 14.5794, lng: 121.0359 },
      { p: "Marikina", c: "Marikina", lat: 14.6507, lng: 121.1029 },
      { p: "Muntinlupa", c: "Muntinlupa", lat: 14.4081, lng: 121.0415 },
      { p: "Navotas", c: "Navotas", lat: 14.6667, lng: 120.9417 },
      { p: "Parañaque", c: "Parañaque", lat: 14.4793, lng: 121.0198 },
      { p: "Pasay", c: "Pasay", lat: 14.5378, lng: 121.0014 },
      { p: "Pasig", c: "Pasig", lat: 14.5764, lng: 121.0851 },
      { p: "San Juan", c: "San Juan", lat: 14.6019, lng: 121.0355 },
      { p: "Taguig", c: "Taguig", lat: 14.5176, lng: 121.0509 },
      { p: "Valenzuela", c: "Valenzuela", lat: 14.7000, lng: 120.9830 },
      { p: "Pateros", c: "Pateros", lat: 14.5440, lng: 121.0680 }
    ]
  },
  "I": {
    name: "Ilocos Region",
    bounds: [[15.85, 119.95], [18.35, 120.75]],
    items: [
      { p: "Ilocos Norte", c: "Laoag", lat: 18.1989, lng: 120.5936 },
      { p: "Ilocos Sur", c: "Vigan", lat: 17.5747, lng: 120.3869 },
      { p: "La Union", c: "San Fernando", lat: 16.6159, lng: 120.3160 },
      { p: "Pangasinan", c: "Lingayen", lat: 16.0219, lng: 120.2319 }
    ]
  },
  "II": {
    name: "Cagayan Valley",
    bounds: [[16.3, 120.95], [20.55, 122.15]],
    items: [
      { p: "Batanes", c: "Basco", lat: 20.4486, lng: 121.9702 },
      { p: "Cagayan", c: "Tuguegarao", lat: 17.6132, lng: 121.7269 },
      { p: "Isabela", c: "Ilagan", lat: 17.1485, lng: 121.8892 },
      { p: "Nueva Vizcaya", c: "Bayombong", lat: 16.4810, lng: 121.1497 },
      { p: "Quirino", c: "Cabarroguis", lat: 16.5110, lng: 121.5210 }
    ]
  },
  "III": {
    name: "Central Luzon",
    bounds: [[14.55, 119.85], [15.95, 121.70]],
    items: [
      { p: "Aurora", c: "Baler", lat: 15.7590, lng: 121.5620 },
      { p: "Nueva Ecija", c: "Palayan", lat: 15.5415, lng: 121.0847 },
      { p: "Tarlac", c: "Tarlac City", lat: 15.4850, lng: 120.5970 },
      { p: "Zambales", c: "Iba", lat: 15.3270, lng: 119.9780 },
      { p: "Pampanga", c: "San Fernando", lat: 15.0286, lng: 120.6880 },
      { p: "Bulacan", c: "Malolos", lat: 14.8440, lng: 120.8110 },
      { p: "Bataan", c: "Balanga", lat: 14.6760, lng: 120.5360 }
    ]
  },
  "IV-A": {
    name: "CALABARZON",
    bounds: [[13.60, 120.80], [14.75, 121.75]],
    items: [
      { p: "Rizal", c: "Antipolo", lat: 14.6255, lng: 121.1245 },
      { p: "Cavite", c: "Imus", lat: 14.4297, lng: 120.9370 },
      { p: "Laguna", c: "Sta. Cruz", lat: 14.2810, lng: 121.4160 },
      { p: "Batangas", c: "Batangas City", lat: 13.7560, lng: 121.0580 },
      { p: "Quezon", c: "Lucena", lat: 13.9310, lng: 121.6170 }
    ]
  },
  "IV-B": {
    name: "MIMAROPA",
    bounds: [[8.5, 117.5], [13.8, 122.5]],
    items: [
      { p: "Oriental Mindoro", c: "Calapan", lat: 13.4110, lng: 121.1800 },
      { p: "Occidental Mindoro", c: "Mamburao", lat: 13.2230, lng: 120.5960 },
      { p: "Marinduque", c: "Boac", lat: 13.4470, lng: 121.8400 },
      { p: "Romblon", c: "Romblon", lat: 12.5780, lng: 122.2700 },
      { p: "Palawan", c: "Puerto Princesa", lat: 9.7390, lng: 118.7350 }
    ]
  },
  "V": {
    name: "Bicol Region",
    bounds: [[12.15, 122.80], [14.30, 124.40]],
    items: [
      { p: "Camarines Norte", c: "Daet", lat: 14.1120, lng: 122.9550 },
      { p: "Camarines Sur", c: "Pili", lat: 13.5850, lng: 123.3030 },
      { p: "Catanduanes", c: "Virac", lat: 13.5800, lng: 124.2300 },
      { p: "Albay", c: "Legazpi", lat: 13.1390, lng: 123.7440 },
      { p: "Sorsogon", c: "Sorsogon City", lat: 12.9740, lng: 124.0060 },
      { p: "Masbate", c: "Masbate City", lat: 12.3690, lng: 123.6170 }
    ]
  },
  "VI": {
    name: "Western Visayas",
    bounds: [[10.40, 121.70], [11.90, 123.15]],
    items: [
      { p: "Aklan", c: "Kalibo", lat: 11.7060, lng: 122.3640 },
      { p: "Capiz", c: "Roxas City", lat: 11.5850, lng: 122.7510 },
      { p: "Iloilo", c: "Iloilo City", lat: 10.7200, lng: 122.5620 },
      { p: "Antique", c: "San Jose de Buenavista", lat: 10.7530, lng: 121.9410 },
      { p: "Guimaras", c: "Jordan", lat: 10.6580, lng: 122.5900 },
      { p: "Negros Occidental", c: "Bacolod", lat: 10.6770, lng: 122.9500 }
    ]
  },
  "VII": {
    name: "Central Visayas",
    bounds: [[9.05, 123.10], [10.55, 124.15]],
    items: [
      { p: "Cebu", c: "Cebu City", lat: 10.3157, lng: 123.8854 },
      { p: "Bohol", c: "Tagbilaran", lat: 9.6500, lng: 123.8500 },
      { p: "Negros Oriental", c: "Dumaguete", lat: 9.3060, lng: 123.3050 },
      { p: "Siquijor", c: "Siquijor", lat: 9.2150, lng: 123.5150 }
    ]
  },
  "VIII": {
    name: "Eastern Visayas",
    bounds: [[9.90, 124.20], [12.70, 125.60]],
    items: [
      { p: "Northern Samar", c: "Catarman", lat: 12.4990, lng: 124.6370 },
      { p: "Eastern Samar", c: "Borongan", lat: 11.6080, lng: 125.4330 },
      { p: "Samar", c: "Catbalogan", lat: 11.7750, lng: 124.8860 },
      { p: "Biliran", c: "Naval", lat: 11.5610, lng: 124.3950 },
      { p: "Leyte", c: "Tacloban", lat: 11.2440, lng: 125.0050 },
      { p: "Southern Leyte", c: "Maasin", lat: 10.1340, lng: 124.8450 }
    ]
  },
  "IX": {
    name: "Zamboanga Peninsula",
    bounds: [[7.50, 122.30], [8.85, 123.65]],
    items: [
      { p: "Zamboanga del Norte", c: "Dipolog", lat: 8.5880, lng: 123.3410 },
      { p: "Zamboanga del Sur", c: "Pagadian", lat: 7.8250, lng: 123.4370 },
      { p: "Zamboanga Sibugay", c: "Ipil", lat: 7.7840, lng: 122.5860 }
    ]
  },
  "X": {
    name: "Northern Mindanao",
    bounds: [[7.85, 123.55], [9.40, 125.30]],
    items: [
      { p: "Camiguin", c: "Mambajao", lat: 9.2500, lng: 124.7160 },
      { p: "Misamis Oriental", c: "Cagayan de Oro", lat: 8.4542, lng: 124.6319 },
      { p: "Bukidnon", c: "Malaybalay", lat: 8.1570, lng: 125.1280 },
      { p: "Misamis Occidental", c: "Oroquieta", lat: 8.4860, lng: 123.8050 },
      { p: "Lanao del Norte", c: "Tubod", lat: 8.0530, lng: 123.7900 }
    ]
  },
  "XI": {
    name: "Davao Region",
    bounds: [[6.20, 125.20], [7.80, 126.40]],
    items: [
      { p: "Davao de Oro", c: "Nabunturan", lat: 7.6080, lng: 125.9660 },
      { p: "Davao del Norte", c: "Tagum", lat: 7.4470, lng: 125.8070 },
      { p: "Davao Oriental", c: "Mati", lat: 6.9550, lng: 126.2160 },
      { p: "Davao del Sur", c: "Digos", lat: 6.7490, lng: 125.3570 },
      { p: "Davao Occidental", c: "Malita", lat: 6.4150, lng: 125.6120 }
    ]
  },
  "XII": {
    name: "SOCCSKSARGEN",
    bounds: [[5.90, 124.40], [7.25, 125.35]],
    items: [
      { p: "Cotabato", c: "Kidapawan", lat: 7.0080, lng: 125.0890 },
      { p: "Sultan Kudarat", c: "Isulan", lat: 6.6340, lng: 124.5960 },
      { p: "South Cotabato", c: "Koronadal", lat: 6.5030, lng: 124.8470 },
      { p: "Sarangani", c: "Alabel", lat: 6.1020, lng: 125.2910 }
    ]
  },
  "XIII": {
    name: "Caraga",
    bounds: [[8.40, 125.30], [10.20, 126.40]],
    items: [
      { p: "Dinagat Islands", c: "San Jose", lat: 10.0000, lng: 125.5700 },
      { p: "Surigao del Norte", c: "Surigao City", lat: 9.7840, lng: 125.4940 },
      { p: "Agusan del Norte", c: "Cabadbaran", lat: 9.1230, lng: 125.5350 },
      { p: "Surigao del Sur", c: "Tandag", lat: 9.0780, lng: 126.1980 },
      { p: "Agusan del Sur", c: "Prosperidad", lat: 8.6060, lng: 125.9150 }
    ]
  },
  "BARMM": {
    name: "Bangsamoro Autonomous Region in Muslim Mindanao",
    bounds: [[4.80, 119.50], [8.25, 124.60]],
    items: [
      { p: "Lanao del Sur", c: "Marawi", lat: 8.0000, lng: 124.2920 },
      { p: "Maguindanao del Norte", c: "Datu Odin Sinsuat", lat: 7.0230, lng: 124.1850 },
      { p: "Maguindanao del Sur", c: "Buluan", lat: 6.7220, lng: 124.7880 },
      { p: "Basilan", c: "Lamitan", lat: 6.6570, lng: 122.0950 },
      { p: "Sulu", c: "Jolo", lat: 6.0520, lng: 121.0020 },
      { p: "Tawi-Tawi", c: "Bongao", lat: 5.0290, lng: 119.7730 }
    ]
  }
};

const GROUPS = [
  { label: "Luzon", codes: ["CAR","NCR","I","II","III","IV-A","IV-B","V"] },
  { label: "Visayas", codes: ["VI","VII","VIII"] },
  { label: "Mindanao", codes: ["IX","X","XI","XII","XIII","BARMM"] }
];

const ISLAND_CENTERS = {
  Luzon: [16.15, 121.05],
  Visayas: [10.95, 123.55],
  Mindanao: [7.65, 125.05]
};

const REGION_PSGC = {
  "I": 100000000, "II": 200000000, "III": 300000000, "IV-A": 400000000,
  "V": 500000000, "VI": 600000000, "VII": 700000000, "VIII": 800000000,
  "IX": 900000000, "X": 1000000000, "XI": 1100000000, "XII": 1200000000,
  "NCR": 1300000000, "CAR": 1400000000, "XIII": 1600000000, "IV-B": 1700000000,
  "BARMM": 1900000000
};

const PH_BOUNDS = [[4.55, 116.55], [21.15, 126.85]];

function getRegionCenter(code) {
  const r = REGIONS[code];
  if (!r || !r.bounds) return null;
  const b = r.bounds;
  return [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
}

function codeToIsland(code) {
  const g = GROUPS.find(x => x.codes.includes(code));
  return g ? g.label : null;
}
export {
  REGIONS,
  GROUPS,
  ISLAND_CENTERS,
  REGION_PSGC,
  PH_BOUNDS,
  getRegionCenter,
  codeToIsland
};