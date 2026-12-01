// elektrifikasyon.org — SAF API worker'ı (statik dosya servis etmez)
// ÜRETİLMİŞ DOSYA — elle düzenlemeyin. tools/bundle_worker.py,
// worker/src/model-data.js + worker/src/index.js dosyalarını tek dosyada birleştirir;
// kaynakları düzenleyip yeniden üretin.
// Cloudflare panelinde: Workers → Create → Hello World şablonu → Edit code →
// bu dosyanın TAMAMINI yapıştırın → Deploy. Ortam değişkenleri (ALLOWED_ORIGINS,
// SITE_URL) panelde ayarlanmamışsa gömülü varsayılanlar kullanılır.
// API dışı istekler siteye (GitHub Pages) yönlendirilir.

// ======================= worker/src/model-data.js =======================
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
const MWH_PER_TOE = 11.63;        // 1 TEP = 11,63 MWh  (1 bin TEP = 11,63 GWh)
const TWH_PER_KTOE = 0.01163;     // 1 bin TEP = 0,01163 TWh (= MWH_PER_TOE / 1000, aynı aritmetik için literal)
const TEP_PER_TWH = 1000 / MWH_PER_TOE;   // 1 TWh ≈ 85,98 bin TEP
const MJ_PER_TWH = 3.6e9;
const KWH_PER_TWH = 1e9;

// ---- Ana sektörler (ETKB 2025, bin TEP) ----
const SECTORS = [
  { id: 'sanayi',    name: 'Sanayi',               en: 'Industry',              E0: 11653.6045886, T0: 39482.0045078117, r: 2.0 },
  { id: 'ulastirma', name: 'Ulaştırma',            en: 'Transport',             E0: 301.3253638, T0: 36584.701410227986,  r: 2.27 }, // oto 3,7× (%40) + ağır vasıta 1,8× (%60) harmanı
  { id: 'konut',     name: 'Konut',                en: 'Residential',           E0: 6558.028925799999,  T0: 30685.850654229016, r: 2.5 },
  { id: 'ticaret',   name: 'Ticaret ve Hizmetler', en: 'Commerce & Services',   E0: 7452.0993566,  T0: 13985.114286867873, r: 2.5 },
  { id: 'tarim',     name: 'Tarım ve Hayvancılık', en: 'Agriculture & Livestock', E0: 1306.4234113999998, T0: 5643.200411399999, r: 2.5 },
];
const NON_ENERGY = 6801.3745481000005;   // yalnız referans (paydaya girmez)
const STAT_DIFF = 425.83392036834266;   // yalnız referans (paydaya girmez); 2025 tablosunda satır boş: Toplam Nihai − Sektörler Toplamı
SECTORS.forEach(s => { s.F0 = s.T0 - s.E0; s.s0 = s.E0 / s.T0; });

// ---- Alt sektörler (denge tablosu satırları; şeker Gıda'nın alt kümesidir) ----
const SUBSECTORS = [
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
const SECBYID = Object.fromEntries(SECTORS.map(s => [s.id, s]));

// Türkiye toplamı (beş sektör; enerji dışı tüketim hariç)
const E0_TOT = SECTORS.reduce((a, s) => a + s.E0, 0);
const T0_TOT = SECTORS.reduce((a, s) => a + s.T0, 0);
// Aynı toplamın yuvarlanmış hâli: otomobil ve hane sayfalarındaki "Türkiye etkisi" bazı
const TR_E0 = 27271.5;
const TR_T0 = 126380.9;

// ---- Yanılgı sayfası eğrileri (ornek-hesaplama) ----
const AILE_CURVES = [
  { id: 'r40', r: 3.7, name: '3,7× — elektrikli otomobil', en: '3.7× — electric car' },
  { id: 'r25', r: 2.5, name: '2,5× — ısı pompası (konut)',  en: '2.5× — heat pump (homes)' },
  { id: 'r20', r: 2.0, name: '2× — sanayi ısı pompası',     en: '2× — industrial heat pump' },
  { id: 'r18', r: 1.8, name: '1,8× — e-ağır vasıta',        en: '1.8× — e-heavy vehicles' },
];
const AILE_CURVE_N = 100;   // eğri örnekleme çözünürlüğü (nokta sayısı − 1); model katsayısı değil
// 10 araçlık örnek filo: k araç elektrikliye dönerse (çarpan 3,7×) filonun enerji bazlı oranı
const FILO_N = 10;
const FILO_R = 3.7;
// 10 haneli örnek grup: bugün enerjilerinin ~%21'i elektrik (2025 konut ortalaması);
// k hane ısınmasını ısı pompasına (2,5×) çevirirse grubun enerji bazlı oranı
const HANE10_N = 10;

// ---- Otomobil parkı (otomobil sayfası) ----
// count: TÜİK park sayıları; km: yıllık ortalama; l100: l/100 km; mjl: MJ/l (alt ısıl değer)
const PARK_GROUPS = [
  { id: 'benzin', name: 'Benzin', en: 'Petrol', count: 5485169, km: 13075, l100: 7.5, mjl: 34 },
  { id: 'dizel',  name: 'Dizel',  en: 'Diesel', count: 5707030, km: 15660, l100: 5.5, mjl: 38 },
  { id: 'lpg',    name: 'LPG',    en: 'LPG',    count: 5245753, km: 12043, l100: 9.0, mjl: 25 },
  { id: 'hibrit', name: 'Hibrit', en: 'Hybrid', count: 800402,  km: 22938, l100: 4.5, mjl: 34 },
  { id: 'diger',  name: 'Diğer',  en: 'Other',  count: 34942,   km: 13859, l100: 7.5, mjl: 34 },
];
const PARK_N_TOTAL = 17697089;                 // toplam otomobil parkı
const PARK_EV0 = { count: 423793, km: 17582 };  // mevcut elektrikli otomobiller
const PARK_EV_KWH_100 = 18;                     // elektrikli otomobil: kWh/100 km
PARK_GROUPS.forEach(g => {
  g.fuelMJ = g.km * g.l100 / 100 * g.mjl;          // araç başına yıllık yakıt (MJ)
  g.elecKWh = g.km * PARK_EV_KWH_100 / 100;        // aynı km elektrikli olsaydı (kWh)
});
const PARK_EV0_KWH = PARK_EV0.count * PARK_EV0.km * PARK_EV_KWH_100 / 100;
const PARK_N_ICE = PARK_GROUPS.reduce((a, g) => a + g.count, 0);
const PARK_S0 = PARK_EV0.count / PARK_N_TOTAL;

// ---- Hane (ısı pompası) sayfası ----
const HANE_N = 25329833;             // Türkiye'deki hane sayısı (TÜİK)
const HANE_M3 = 950;                 // ortalama hane yıllık doğal gaz (eşdeğeri) tüketimi (m³)
const HANE_KCAL_M3 = 9155;           // denge tablosu: 9155 kcal/m³
const HANE_HP_FACTOR = 0.40;         // ısı pompası: aynı ısınma %60 daha az enerjiyle (r = 1/0,40 = 2,5×)
const HANE_PER_GAS_TOE = HANE_M3 * HANE_KCAL_M3 / 1e7;                  // ≈0,870 toe/hane-yıl (≈10,1 MWh)
const HANE_GAS_KTOE = HANE_N * HANE_PER_GAS_TOE / 1000;                 // ≈22.030 bin TEP
// Tutarlılık: 22.030 bin TEP, 2025 dengesindeki konut yakıt toplamının (24.128) altında — taşma yok.
const HANE_GAS_TWH = HANE_GAS_KTOE * TWH_PER_KTOE;                      // ≈256 TWh
// İkinci görünüm: konut sektörünün TÜM enerjisi (2025 denge: elektrik + yakıtlar).
// Literaller SECTORS.konut.E0 ve F0 (= T0 − E0) ile aynıdır; aynı kayan nokta sonucu için literal tutulur.
const KONUT_E0_TWH = 6558.028925799999 * TWH_PER_KTOE;    // ≈76,3 TWh (mevcut hane elektriği)
const KONUT_F0_TWH = 24127.821728429015 * TWH_PER_KTOE;    // ≈280,6 TWh (konut yakıtları)

// ========================= worker/src/index.js ==========================
// elektrifikasyon.org — SAF API worker'ı: MANTIK (statik dosya servis etmez)
// Model sabitleri ./model-data.js'tedir; bu dosyada sayısal model katsayısı YOKTUR
// (yalnız altyapı sayıları: hız sınırı, HTTP durum kodları, yuvarlama hassasiyeti).
// Dağıtım: `wrangler deploy` (wrangler.toml) ya da tools/bundle_worker.py ile üretilen
// dist/worker.js'i Cloudflare panosuna yapıştırma. Ortam değişkenleri: ALLOWED_ORIGINS,
// SITE_URL (bkz. README.md). API dışı istekler siteye (GitHub Pages) 301 ile yönlendirilir.


// ---- Dağıtım ayarları: env'den okunur, yoksa gömülü varsayılanlar ----
// Yalnızca bu origin'lerden gelen tarayıcı istekleri yanıtlanır.
// Not: localhost bilinçli olarak YOK — herkes kendi makinesinde localhost
// çalıştırabileceği için üretim API'sinde izinli olmamalı.
// Ember Labs sürümü (ember-labs-org.github.io) de aynı Worker'ı kullanır; Labs origin'i varsayılanda.
const DEFAULT_ALLOWED_ORIGINS = 'https://elektrifikasyon.org,https://www.elektrifikasyon.org,https://ember-labs-org.github.io';
const DEFAULT_SITE_URL = 'https://www.elektrifikasyon.org';

function envStr(env, key) {
  const v = env && env[key];
  return typeof v === 'string' && v.trim() ? v.trim() : null;
}
// Her istekte env'den kurulur: Module Worker'da env modül üstünde değil, fetch()'e gelir.
function allowedOrigins(env) {
  const raw = envStr(env, 'ALLOWED_ORIGINS') || DEFAULT_ALLOWED_ORIGINS;
  return new Set(raw.split(',').map(o => o.trim()).filter(Boolean));
}
function siteUrl(env) {
  return (envStr(env, 'SITE_URL') || DEFAULT_SITE_URL).replace(/\/+$/, '');
}

// ---- IP başına hız sınırı (kayan pencere, isolate belleğinde) ----
// Normal kullanıcı sürüklemesi seri isteklerle ~10 istek/sn'yi geçmez;
// limit meşru kullanımı rahat karşılayacak, script akınını kesecek şekilde seçildi.
const RL_WINDOW_MS = 10_000;
const RL_MAX = 150;
const rlBuckets = new Map();

function rateLimited(ip) {
  const now = Date.now();
  let arr = rlBuckets.get(ip);
  if (!arr) { arr = []; rlBuckets.set(ip, arr); }
  while (arr.length && now - arr[0] > RL_WINDOW_MS) arr.shift();
  if (arr.length >= RL_MAX) return true;
  arr.push(now);
  if (rlBuckets.size > 10_000) rlBuckets.clear(); // bellek emniyeti
  return false;
}

// ---- ekran hassasiyetine yuvarlama ----
// API, arayüzün gösterdiğinden daha hassas değer döndürmez: bin TEP değerleri
// onlar basamağına (ekrandaki tamsayı TWh bu düzeyi zaten ima eder), oranlar
// 4 ondalığa (ekranda %x,xx) yuvarlanır.
const r100 = v => Math.round(v / 10) * 10;
const r4 = v => Math.round(v * 1e4) / 1e4;
const r6 = v => Math.round(v * 1e6) / 1e6;
const r1 = v => Math.round(v * 10) / 10;

function solve(sec, s) {
  // Verilen hedef pay için {E, F, x} döndürür; x = dönüştürülen yakıt oranı.
  const a = sec.E0, c = sec.F0, b = c / sec.r;
  if (c <= 0 || !(s > sec.s0)) return { E: sec.E0, F: sec.F0, x: 0 };
  s = Math.min(1, s);
  const x = Math.min(1, (s * (a + c) - a) / (b * (1 - s) + s * c));
  return { E: a + x * b, F: (1 - x) * c, x };
}

function num(dct, key, dflt) {
  const v = Number(dct?.[key]);
  return isFinite(v) ? v : dflt;
}

function hesap(sharesIn, subsIn) {
  const sectors = {}, xs = {};
  let Etot = 0, Ttot = 0, T0tot = 0; // enerji dışı tüketim paydaya dahil edilmez
  for (const sec of SECTORS) {
    const s = Math.max(sec.s0, Math.min(1, num(sharesIn, sec.id, sec.s0)));
    const { E, F, x } = solve(sec, s);
    const T = E + F;
    xs[sec.id] = x;
    sectors[sec.id] = { E: r100(E), F: r100(F), T: Math.round(T), share: r4(E / T), s: r4(s) };
    Etot += E; Ttot += T; T0tot += sec.T0;
  }

  // Alt sektörler: ana sektör kaydırıcısının dönüştürdüğü pay (x_p) alt sektöre
  // orantılı yansıtılır; alt sektör kaydırıcısı KALAN yakıta uygulanır.
  const subs = {};
  for (const sub of SUBSECTORS) {
    const parent = SECBYID[sub.parent];
    const xp = xs[sub.parent];
    const a = sub.E0 + xp * sub.F0 / parent.r;   // ana kaydırıcı sonrası elektrik
    const c = (1 - xp) * sub.F0;                 // kalan yakıt
    const s0 = (a + c) > 0 ? a / (a + c) : 1;
    const s = Math.max(s0, Math.min(1, num(subsIn, sub.id, s0)));
    const { E, F } = solve({ E0: a, F0: c, r: sub.r, s0 }, s);
    const T = E + F;
    subs[sub.id] = { E: r100(E), F: r100(F), T: Math.round(T), share: T > 0 ? r4(E / T) : 1, s: T > 0 ? r4(E / T) : 1 };
    Etot += E - a;
    Ttot += (E + F) - (a + c);
  }

  return {
    sectors, subs,
    totals: {
      Etot: Math.round(Etot), Ttot: Math.round(Ttot), T0tot: Math.round(T0tot), E0tot: Math.round(E0_TOT),
      share: r4(Etot / Ttot), share0: r4(E0_TOT / T0_TOT), saved: Math.round(T0tot - Ttot),
    },
  };
}

// ---- Yanılgı sayfası (ornek-hesaplama) ----
// Örnek filo: k araç elektrikliye dönerse filonun enerji bazlı oranı
function filoPoints() {
  return Array.from({ length: FILO_N + 1 }, (_, k) => {
    const e = k / FILO_R, f = FILO_N - k;
    return [k, Math.round(e / (e + f) * 1000) / 10 || 0];
  });
}
// Örnek hane grubu: k hane ısınmasını ısı pompasına çevirirse grubun enerji bazlı oranı
function hane10Points() {
  const e0 = HANE10_N * KONUT_E0_TWH / KONUT_F0_TWH;   // hane başına yakıt = 1 birim
  return Array.from({ length: HANE10_N + 1 }, (_, k) => {
    const e = e0 + k * HANE_HP_FACTOR, f = HANE10_N - k;
    return [k, Math.round(e / (e + f) * 1000) / 10];
  });
}

function aileEgriler(lang) {
  const N = AILE_CURVE_N;
  return {
    curves: AILE_CURVES.map(c => ({
      id: c.id, name: lang === 'en' ? c.en : c.name,
      points: Array.from({ length: N + 1 }, (_, i) => {
        const p = i / N;
        return [p, Math.round(p / (p + c.r * (1 - p)) * 10000) / 100];
      }),
    })),
    filo: { n: FILO_N, r: FILO_R, points: filoPoints() },
    hane: { n: HANE10_N, r: 1 / HANE_HP_FACTOR, points: hane10Points() },
  };
}

// ---- Hane (ısı pompası) sayfası ----
function haneModel(lang) {
  return {
    nHomes: HANE_N, s0: 0, baseTot: r1(HANE_GAS_TWH), trBase: r4(TR_E0 / TR_T0),
    perHomeM3: HANE_M3,
    perHomeGasMWh: r1(HANE_PER_GAS_TOE * MWH_PER_TOE),
    perHomeElecMWh: r1(HANE_PER_GAS_TOE * MWH_PER_TOE * HANE_HP_FACTOR),
    legend: [
      { id: 'hp',  name: lang === 'en' ? 'Heat-pump homes' : 'Isı pompalı haneler' },
      { id: 'gas', name: lang === 'en' ? 'Fuel-heated homes' : 'Yakıtla ısınan haneler' },
    ],
    sector: {
      E: r1(KONUT_E0_TWH), F: r1(KONUT_F0_TWH), T: r1(KONUT_E0_TWH + KONUT_F0_TWH),
      share: r4(KONUT_E0_TWH / (KONUT_E0_TWH + KONUT_F0_TWH)),
    },
  };
}

function haneHesap(b) {
  const sigma = Math.max(0, Math.min(1, num(b, 'sigma', 0)));
  const gas = (1 - sigma) * HANE_GAS_TWH;
  const elec = sigma * HANE_GAS_TWH * HANE_HP_FACTOR;
  const tot = gas + elec;
  const dE = elec / TWH_PER_KTOE;                       // bin TEP
  const dF = (gas - HANE_GAS_TWH) / TWH_PER_KTOE;       // negatif
  const tr = (TR_E0 + dE) / (TR_T0 + dE + dF);
  const sE = KONUT_E0_TWH + elec;                       // mevcut hane elektriği + ısı pompası
  const sF = KONUT_F0_TWH - sigma * HANE_GAS_TWH;       // konut yakıtları − ikame edilen
  const sT = sE + sF;
  return {
    sigma: r6(sigma), hpHomes: Math.round(sigma * HANE_N),
    share: tot > 0 ? r4(elec / tot) : 0,
    elecTWh: r1(elec), gasTWh: r1(gas), totTWh: r1(tot),
    savedTWh: r1(HANE_GAS_TWH - tot), trShare: r4(tr),
    sector: { E: r1(sE), F: r1(sF), T: r1(sT), share: r4(sE / sT) },
    comp: [
      { id: 'hp',  count: Math.round(sigma * HANE_N) },
      { id: 'gas', count: Math.round((1 - sigma) * HANE_N) },
    ],
  };
}

// ---- Ana model (index sayfası) ----
const effLabel = (r, lang) => lang === 'en'
  ? `efficiency factor ${r.toLocaleString('en-GB')}×`
  : `verim çarpanı ${r.toLocaleString('tr-TR')}×`;

function model(lang) {
  const subSuffix = p => lang === 'en' ? ` · sub-sector of ${p.en}` : ` · ${p.name} alt sektörü`;
  return {
    sectors: SECTORS.map(s => ({
      id: s.id, name: lang === 'en' ? s.en : s.name, E0: r100(s.E0), T0: r100(s.T0), s0: r6(s.s0),
      eff: effLabel(s.r, lang),
    })),
    subs: SUBSECTORS.map(s => ({
      id: s.id, parent: s.parent, name: lang === 'en' ? s.en : s.name, E0: r100(s.E0), T0: r100(s.T0), s0: r6(s.s0),
      eff: effLabel(s.r, lang) + subSuffix(SECBYID[s.parent]),
    })),
    share0: r4(E0_TOT / T0_TOT),
  };
}

// ---- Otomobil parkı (otomobil sayfası) ----
function otoEnergy(sigma) {
  const evCount = sigma * PARK_N_TOTAL;
  const y = Math.max(0, Math.min(1, (evCount - PARK_EV0.count) / PARK_N_ICE));
  let fuel = 0, elec = PARK_EV0_KWH / KWH_PER_TWH;
  for (const g of PARK_GROUPS) {
    fuel += (1 - y) * g.count * g.fuelMJ / MJ_PER_TWH;
    elec += y * g.count * g.elecKWh / KWH_PER_TWH;
  }
  return { fuel, elec, tot: fuel + elec, y, evCount };
}

function otoModel(lang) {
  return {
    nTotal: PARK_N_TOTAL, s0: r6(PARK_S0),
    baseTot: r1(otoEnergy(PARK_S0).tot), trBase: r4(TR_E0 / TR_T0),
    legend: [{ id: 'elektrik', name: lang === 'en' ? 'Electric' : 'Elektrik' }]
      .concat(PARK_GROUPS.map(g => ({ id: g.id, name: lang === 'en' ? g.en : g.name }))),
  };
}

function otoHesap(b) {
  const sigma = Math.max(PARK_S0, Math.min(1, num(b, 'sigma', PARK_S0)));
  const r = otoEnergy(sigma), base = otoEnergy(PARK_S0);
  const dElec = (r.elec - base.elec) * TEP_PER_TWH;
  const dFuel = (r.fuel - base.fuel) * TEP_PER_TWH;
  const tr = (TR_E0 + dElec) / (TR_T0 + dElec + dFuel);
  return {
    sigma: r6(sigma), evCount: Math.round(r.evCount),
    parkShare: r.tot > 0 ? r4(r.elec / r.tot) : 0,
    elecTWh: r1(r.elec), fuelTWh: r1(r.fuel), totTWh: r1(r.tot), savedTWh: r1(base.tot - r.tot),
    trShare: r4(tr),
    comp: [{ id: 'elektrik', name: 'Elektrik', count: Math.round(r.evCount) }]
      .concat(PARK_GROUPS.map(g => ({ id: g.id, name: g.name, count: Math.round((1 - r.y) * g.count) }))),
    // treemap: grup bazlı yıllık enerji (TWh, ekran hassasiyetinde)
    enerji: [{ id: 'elektrik', TWh: r1(r.elec) }]
      .concat(PARK_GROUPS.map(g => ({ id: g.id, TWh: r1((1 - r.y) * g.count * g.fuelMJ / MJ_PER_TWH) }))),
  };
}

// ---- HTTP katmanı ----
function corsCheck(request, allowed) {
  // Origin başlığı ZORUNLU ve izinli listede olmalı. Site ile API ayrı
  // origin'lerde olduğu için meşru tarayıcı istekleri Origin'i her zaman taşır.
  // (Site günün birinde API ile aynı origin'e taşınırsa bu koşul gevşetilmeli.)
  const origin = request.headers.get('Origin');
  if (!origin || !allowed.has(origin)) return null;
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };
}

function json(data, cors) {
  return new Response(JSON.stringify(data), {
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...cors },
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) {
      return Response.redirect(siteUrl(env) + url.pathname + url.search, 301);
    }
    const cors = corsCheck(request, allowedOrigins(env));
    if (!cors) return new Response('Forbidden', { status: 403 });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

    const ip = request.headers.get('CF-Connecting-IP') || 'bilinmiyor';
    if (rateLimited(ip)) {
      return new Response('Too Many Requests', { status: 429, headers: { 'Retry-After': '10', ...cors } });
    }

    const lang = url.searchParams.get('lang') === 'en' ? 'en' : 'tr';
    if (request.method === 'GET') {
      if (url.pathname === '/api/model') return json(model(lang), cors);
      if (url.pathname === '/api/aile/egriler') return json(aileEgriler(lang), cors);
      if (url.pathname === '/api/otomobil/model') return json(otoModel(lang), cors);
      if (url.pathname === '/api/hane/model') return json(haneModel(lang), cors);
    }
    if (request.method === 'POST') {
      let body = null;
      try { body = await request.json(); } catch (e) { /* boş gövde: baz durum */ }
      if (url.pathname === '/api/hesap') return json(hesap(body?.shares, body?.subs), cors);
      if (url.pathname === '/api/otomobil') return json(otoHesap(body), cors);
      if (url.pathname === '/api/hane') return json(haneHesap(body), cors);
    }
    return new Response('Not found', { status: 404, headers: cors });
  },
};
