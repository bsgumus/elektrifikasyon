#!/usr/bin/env python3
"""docs/methodology.html içindeki rakamları modelle karşılaştırır.

Yöntem sayfası statiktir (hesap servisini çağırmaz); baz yıl ya da bir varsayım
değiştiğinde sayfa elle güncellenmelidir. Bu betik, modelden (tools/dev_api_server.py,
worker/src/model-data.js'in Python ikizi) beklenen rakamları üretir ve her birinin
sayfanın hem Türkçe hem İngilizce bölümünde geçtiğini doğrular. Eksik varsa 1 ile çıkar.

    python3 tools/check_methodology.py
"""
import importlib.util
import pathlib
import re
import sys

ROOT = pathlib.Path(__file__).resolve().parent.parent
spec = importlib.util.spec_from_file_location('dev', ROOT / 'tools' / 'dev_api_server.py')
dev = importlib.util.module_from_spec(spec)
spec.loader.exec_module(dev)


def num(v, d, lang):
    s = f'{v:,.{d}f}'
    return s if lang == 'en' else s.replace(',', 'X').replace('.', ',').replace('X', '.')


def pct(v, d, lang):
    return num(v, d, lang) + '%' if lang == 'en' else '%' + num(v, d, lang)


def expected(lang):
    out = []
    add = lambda label, text: out.append((label, text))
    add('ulusal elektrik', num(dev.E0_TOT, 1, lang))
    add('ulusal toplam', num(dev.T0_TOT, 1, lang))
    add('ulusal oran', pct(100 * dev.E0_TOT / dev.T0_TOT, 2, lang))
    add('enerji dışı', num(dev.NON_ENERGY, 1, lang))
    add('istatistiksel fark', num(dev.STAT_DIFF, 1, lang))
    add('toplam nihai', num(dev.T0_TOT + dev.NON_ENERGY + dev.STAT_DIFF, 1, lang))
    add('enerji dışı dahil oran', pct(100 * dev.E0_TOT / (dev.T0_TOT + dev.NON_ENERGY + dev.STAT_DIFF), 2, lang))
    for s in dev.SECTORS + dev.SUBSECTORS:
        d = 2 if s in dev.SECTORS else 1
        add(s['id'] + ' elektrik', num(s['E0'], 1, lang))
        add(s['id'] + ' toplam', num(s['T0'], 1, lang))
        add(s['id'] + ' oran', pct(100 * s['E0'] / s['T0'], d, lang))
    for g in dev.PARK_GROUPS:
        add(g['id'] + ' adet', num(g['count'], 0, lang))
        add(g['id'] + ' km', num(g['km'], 0, lang))
    add('elektrikli adet', num(dev.PARK_EV0['count'], 0, lang))
    add('elektrikli km', num(dev.PARK_EV0['km'], 0, lang))
    add('park toplam', num(dev.PARK_N_TOTAL, 0, lang))
    add('içten yanmalı adet', num(dev.PARK_N_ICE, 0, lang))
    for sg in (dev.PARK_S0, 0.25, 0.5, 0.75, 1.0):
        r = dev.oto_hesap({'sigma': sg})
        add(f'oto σ={sg:.2f} toplam TWh', num(r['totTWh'], 1, lang))
        add(f'oto σ={sg:.2f} ulusal', pct(100 * r['trShare'], 2, lang))
    add('hane sayısı', num(dev.HANE_N, 0, lang))
    add('hane m3', str(dev.HANE_M3) + ' m³')
    add('hane kcal', num(dev.HANE_KCAL_M3, 0, lang))
    add('hane toplam TWh', num(dev.HANE_GAS_TWH, 1, lang))
    add('konut elektrik TWh', num(dev.KONUT_E0_TWH, 1, lang))
    add('konut yakıt TWh', num(dev.KONUT_F0_TWH, 1, lang))
    for sg in (0.25, 0.5, 1.0):
        r = dev.hane_hesap({'sigma': sg})
        add(f'hane σ={sg:.2f} elektrik TWh', num(r['elecTWh'], 1, lang))
        add(f'hane σ={sg:.2f} konut oranı', pct(100 * r['sector']['share'], 1, lang))
        add(f'hane σ={sg:.2f} ulusal', pct(100 * r['trShare'], 2, lang))
    h = dev.hesap({'ulastirma': 0.5}, {})
    add('örnek: ulaştırma %50 ulusal', pct(100 * h['totals']['share'], 2, lang))
    add('örnek: ulaştırma %50 elektrik', num(h['sectors']['ulastirma']['E'], 0, lang))
    add('örnek: ulaştırma %50 toplam', num(h['sectors']['ulastirma']['T'], 0, lang))
    for c in dev.AILE_CURVES:
        add(f"eğri r={c['r']} %35 dönüşüm", pct(100 * 0.35 / (0.35 + c['r'] * 0.65), 1, lang))
    add('on otomobil 5/10', pct(dev.filo_points()[5][1], 1, lang))
    add('on hane 0/10', pct(dev.hane10_points()[0][1], 1, lang))
    add('on hane 5/10', pct(dev.hane10_points()[5][1], 1, lang))
    return out


def main():
    html = (ROOT / 'docs' / 'methodology.html').read_text(encoding='utf-8')
    missing = 0
    for lang in ('en', 'tr'):
        m = re.search(r'<div data-lang="%s" class="doc">(.*?)(?=<div data-lang="|<footer>)' % lang, html, re.S)
        if not m:
            print(f'HATA: {lang} bölümü bulunamadı'); return 1
        text = re.sub(r'<[^>]+>', ' ', m.group(1))
        exp = expected(lang)
        for label, token in exp:
            # rakamın bir başka rakamın parçası olarak eşleşmesini önle
            if not re.search(r'(?<![\d.,])' + re.escape(token) + r'(?![\d])', text):
                print(f'EKSİK [{lang}] {label}: {token}')
                missing += 1
        print(f'{lang}: {len(exp)} rakam denetlendi')
    if missing:
        print(f'{missing} rakam yöntem sayfasında yok; docs/methodology.html güncellenmeli.')
        return 1
    print('yöntem sayfası modelle uyumlu')
    return 0


if __name__ == '__main__':
    sys.exit(main())
