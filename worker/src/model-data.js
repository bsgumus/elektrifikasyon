// elektrifikasyon.org — MODEL VERİSİ (tek gerçek kaynak / single source of truth)
// ----------------------------------------------------------------------------
// Bu dosya API worker'ının TÜM sayısal sabitlerini ve baz yılı verisini içerir;
// mantık (çözücü, rotalar, CORS, hız sınırı) worker/src/index.js'tedir.
// Model katsayıları HTML sayfalarında ve config.js'te YOKTUR.
//
// KAYNAK : ETKB 2025 Ulusal Enerji Denge Tablosu (yayım 13.11.2026; fdenge/2025.xlsx, "BİN TEP 2025").
//          Sektör / alt sektör satırları: E0 = elektrik, T0 = toplam nihai tüketim.
// BİRİM  : bin TEP (ktoe). 1 bin TEP = 11,63 GWh; 1 TEP = 11,63 MWh = 10^7 kcal.
// YÖNTEM : (Tem 2026 revizyonu) Enerji Dışı Tüketim nihai tüketimden SAYILMAZ;
//          payda = beş sektörün toplamı (126.380,9 bin TEP); istatistiksel fark da
//          doğal olarak dışarıda kalır. Baz oran = 27.271,5 / 126.380,9 = %21,58
//          (UEP 2020 baz tanımıyla uyumlu). NON_ENERGY ve STAT_DIFF yalnız referans.
// r      : verim çarpanı — 1 birim yakıtın işini 1/r birim elektrik görür.
//
// Model değişince: (1) burayı düzenleyin, (2) tools/bundle_worker.py ile
// dist/worker.js'i yeniden üretin, (3) tools/dev_api_server.py'deki Python
// aynasını güncelleyin. Türetilmiş değerler (F0, s0, fuelMJ, toplamlar) bilerek
// burada hesaplanır; index.js yalnız hazır değerleri kullanır.
// ----------------------------------------------------------------------------

// ---- Birim dönüşümleri ----
export const MWH_PER_TOE = 11.63;        // 1 TEP = 11,63 MWh  (1 bin TEP = 11,63 GWh)
export const TWH_PER_KTOE = 0.01163;     // 1 bin TEP = 0,01163 TWh (= MWH_PER_TOE / 1000, aynı aritmetik için literal)
export const TEP_PER_TWH = 1000 / MWH_PER_TOE;   // 1 TWh ≈ 85,98 bin TEP
export const MJ_PER_TWH = 3.6e9;
export const KWH_PER_TWH = 1e9;

// ---- Ana sektörler (ETKB 2025, bin TEP) ----
export const SECTORS = [
  { id: 'sanayi',    name: 'Sanayi',               en: 'Industry',              E0: 11653.6045886, T0: 39482.0045078117, r: 2.0 },
  { id: 'ulastirma', name: 'Ulaştırma',            en: 'Transport',             E0: 301.3253638, T0: 36584.701410227986,  r: 2.27 }, // oto 3,7× (%40) + ağır vasıta 1,8× (%60) harmanı
  { id: 'konut',     name: 'Konut',                en: 'Residential',           E0: 6558.028925799999,  T0: 30685.850654229016, r: 2.5 },
  { id: 'ticaret',   name: 'Ticaret ve Hizmetler', en: 'Commerce & Services',   E0: 7452.0993566,  T0: 13985.114286867873, r: 2.5 },
  { id: 'tarim',     name: 'Tarım ve Hayvancılık', en: 'Agriculture & Livestock', E0: 1306.4234113999998, T0: 5643.200411399999, r: 2.5 },
];
export const NON_ENERGY = 6801.3745481000005;   // yalnız referans (paydaya girmez)
export const STAT_DIFF = 425.83392036834266;   // yalnız referans (paydaya girmez); 2025 tablosunda satır boş: Toplam Nihai − Sektörler Toplamı
SECTORS.forEach(s => { s.F0 = s.T0 - s.E0; s.s0 = s.E0 / s.T0; });

// ---- Alt sektörler (denge tablosu satırları; şeker Gıda'nın alt kümesidir) ----
export const SUBSECTORS = [
  { id: 'demircelik', parent: 'sanayi',    name: 'Demir-Çelik Ürünleri İmalatı (24)',       en: 'Iron & Steel Manufacturing (24)',            E0: 2637.8668199999997, T0: 8518.698695358094,  r: 2.0 },
  { id: 'cimento',    parent: 'sanayi',    name: 'Çimento Ürünleri İmalatı (23)',           en: 'Cement Products Manufacturing (23)',         E0: 989.5228799999999,  T0: 8713.12410274231, r: 1.5 },
  { id: 'gida',       parent: 'sanayi',    name: 'Gıda Ürünleri İmalatı (10)',              en: 'Food Products Manufacturing (10)',           E0: 823.1464199999999,  T0: 2848.5779188929, r: 2.5 },
  { id: 'kimyasal',   parent: 'sanayi',    name: 'Kimyasal Ürünlerin İmalatı (20)',         en: 'Chemical Products Manufacturing (20)',       E0: 672.05904,  T0: 3058.50734456382,  r: 2.0 },
  { id: 'tekstil',    parent: 'sanayi',    name: 'Tekstil Ürünleri İmalatı (13)',           en: 'Textile Products Manufacturing (13)',        E0: 1254.75806, T0: 2768.81022923796,  r: 2.5 },
  { id: 'seramik',    parent: 'sanayi',    name: 'Seramik Ürünleri İmalatı (23)',           en: 'Ceramic Products Manufacturing (23)',        E0: 248.21491999999995, T0: 1242.603279, r: 2.0 },
  { id: 'demirdisi',  parent: 'sanayi',    name: 'Demir Dışı Metal Ürünlerin İmalatı (24)', en: 'Non-Ferrous Metal Products Manufacturing (24)', E0: 440.5952, T0: 849.555726916666, r: 2.0 },
  { id: 'cam',        parent: 'sanayi',    name: 'Cam Ürünleri İmalatı (23)',               en: 'Glass Products Manufacturing (23)',          E0: 227.96363999999997,  T0: 1009.8640565999999,  r: 2.0 },
  { id: 'kaucuk',     parent: 'sanayi',    name: 'Kauçuk, Plastik Ürünlerin İmalatı (22)',  en: 'Rubber & Plastic Products Manufacturing (22)', E0: 751.9882999999999, T0: 1152.6221087651868,  r: 2.5 },
  { id: 'demiryolu',  parent: 'ulastirma', name: 'Demiryolları',                            en: 'Railways',                                   E0: 145.2902318, T0: 267.24117679999995,  r: 2.5 },
  { id: 'seker',      parent: 'sanayi',    name: 'Şeker Üretimi (10.81)',                   en: 'Sugar Production (10.81)',                   E0: 78.92907999999998,  T0: 183.1598722, r: 2.5 },
];
SUBSECTORS.forEach(s => { s.F0 = s.T0 - s.E0; s.s0 = s.E0 / s.T0; });
export const SECBYID = Object.fromEntries(SECTORS.map(s => [s.id, s]));

// Türkiye toplamı (beş sektör; enerji dışı tüketim hariç)
export const E0_TOT = SECTORS.reduce((a, s) => a + s.E0, 0);
export const T0_TOT = SECTORS.reduce((a, s) => a + s.T0, 0);
// Aynı toplamın yuvarlanmış hâli: otomobil ve hane sayfalarındaki "Türkiye etkisi" bazı
export const TR_E0 = 27271.5;
export const TR_T0 = 126380.9;

// ---- Yanılgı sayfası eğrileri (ornek-hesaplama) ----
export const AILE_CURVES = [
  { id: 'r40', r: 3.7, name: '3,7× — elektrikli otomobil', en: '3.7× — electric car' },
  { id: 'r25', r: 2.5, name: '2,5× — ısı pompası (konut)',  en: '2.5× — heat pump (homes)' },
  { id: 'r20', r: 2.0, name: '2× — sanayi ısı pompası',     en: '2× — industrial heat pump' },
  { id: 'r18', r: 1.8, name: '1,8× — e-ağır vasıta',        en: '1.8× — e-heavy vehicles' },
];
export const AILE_CURVE_N = 100;   // eğri örnekleme çözünürlüğü (nokta sayısı − 1); model katsayısı değil
// 10 araçlık örnek filo: k araç elektrikliye dönerse (çarpan 3,7×) filonun enerji bazlı oranı
export const FILO_N = 10;
export const FILO_R = 3.7;
// 10 haneli örnek grup: bugün enerjilerinin ~%21'i elektrik (2025 konut ortalaması);
// k hane ısınmasını ısı pompasına (2,5×) çevirirse grubun enerji bazlı oranı
export const HANE10_N = 10;

// ---- Otomobil parkı (otomobil sayfası) ----
// count: TÜİK park sayıları; km: yıllık ortalama; l100: l/100 km; mjl: MJ/l (alt ısıl değer)
export const PARK_GROUPS = [
  { id: 'benzin', name: 'Benzin', en: 'Petrol', count: 5485169, km: 13075, l100: 7.5, mjl: 34 },
  { id: 'dizel',  name: 'Dizel',  en: 'Diesel', count: 5707030, km: 15660, l100: 5.5, mjl: 38 },
  { id: 'lpg',    name: 'LPG',    en: 'LPG',    count: 5245753, km: 12043, l100: 9.0, mjl: 25 },
  { id: 'hibrit', name: 'Hibrit', en: 'Hybrid', count: 800402,  km: 22938, l100: 4.5, mjl: 34 },
  { id: 'diger',  name: 'Diğer',  en: 'Other',  count: 34942,   km: 13859, l100: 7.5, mjl: 34 },
];
export const PARK_N_TOTAL = 17697089;                 // toplam otomobil parkı
export const PARK_EV0 = { count: 423793, km: 17582 };  // mevcut elektrikli otomobiller
export const PARK_EV_KWH_100 = 18;                     // elektrikli otomobil: kWh/100 km
PARK_GROUPS.forEach(g => {
  g.fuelMJ = g.km * g.l100 / 100 * g.mjl;          // araç başına yıllık yakıt (MJ)
  g.elecKWh = g.km * PARK_EV_KWH_100 / 100;        // aynı km elektrikli olsaydı (kWh)
});
export const PARK_EV0_KWH = PARK_EV0.count * PARK_EV0.km * PARK_EV_KWH_100 / 100;
export const PARK_N_ICE = PARK_GROUPS.reduce((a, g) => a + g.count, 0);
export const PARK_S0 = PARK_EV0.count / PARK_N_TOTAL;

// ---- Hane (ısı pompası) sayfası ----
export const HANE_N = 25329833;             // Türkiye'deki hane sayısı (TÜİK)
export const HANE_M3 = 950;                 // ortalama hane yıllık doğal gaz (eşdeğeri) tüketimi (m³)
export const HANE_KCAL_M3 = 9155;           // denge tablosu: 9155 kcal/m³
export const HANE_HP_FACTOR = 0.40;         // ısı pompası: aynı ısınma %60 daha az enerjiyle (r = 1/0,40 = 2,5×)
export const HANE_PER_GAS_TOE = HANE_M3 * HANE_KCAL_M3 / 1e7;                  // ≈0,870 toe/hane-yıl (≈10,1 MWh)
export const HANE_GAS_KTOE = HANE_N * HANE_PER_GAS_TOE / 1000;                 // ≈22.030 bin TEP
// Tutarlılık: 22.030 bin TEP, 2025 dengesindeki konut yakıt toplamının (24.128) altında — taşma yok.
export const HANE_GAS_TWH = HANE_GAS_KTOE * TWH_PER_KTOE;                      // ≈256 TWh
// İkinci görünüm: konut sektörünün TÜM enerjisi (2025 denge: elektrik + yakıtlar).
// Literaller SECTORS.konut.E0 ve F0 (= T0 − E0) ile aynıdır; aynı kayan nokta sonucu için literal tutulur.
export const KONUT_E0_TWH = 6558.028925799999 * TWH_PER_KTOE;    // ≈76,3 TWh (mevcut hane elektriği)
export const KONUT_F0_TWH = 24127.821728429015 * TWH_PER_KTOE;    // ≈280,6 TWh (konut yakıtları)
