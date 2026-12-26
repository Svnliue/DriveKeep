-- DriveKeep Sample Seed Data (Amasya Micro-Mobility Fleet)
-- Safe synthetic sample data with no real personal information.

BEGIN;

-- 1. Vehicle Types
INSERT INTO public.aracturu (tur_id, tur_adi) VALUES
    (1, 'Scooter'),
    (2, 'Bisiklet')
ON CONFLICT (tur_id) DO NOTHING;

-- 2. Pricing Models
INSERT INTO public.fiyatlandirmamodelleri (model_id, model_adi, acilis_ucreti, dakika_ucreti) VALUES
    (1, 'Standart Scooter Fiyatı', 35.00, 7.00),
    (2, 'Premium Bisiklet Fiyatı', 25.00, 5.00)
ON CONFLICT (model_id) DO NOTHING;

-- 3. Amasya Fleet Vehicles (25 vehicles across bos, kiralandi, bakim, low battery)
INSERT INTO public.arac (arac_id, tur_id, fiyat_model_id, model, durum, batarya_seviyesi) VALUES
    (1,  1, 1, 'Rüzgar',         'bos',       95.50),
    (2,  1, 1, 'Gezgin',         'kiralandi', 30.20),
    (3,  2, 2, 'KentB',          'bos',       NULL),
    (4,  2, 2, 'ÇakılB',         'bakim',     NULL),
    (5,  1, 1, 'Kent',           'kiralandi', 78.00),
    (6,  1, 1, 'Elektrik',       'bos',       15.00),
    (7,  1, 1, 'Patika',         'bos',       88.90),
    (8,  1, 1, 'Yolcu',          'bakim',     55.00),
    (9,  1, 1, 'Çakıl',          'bos',       50.00),
    (10, 1, 1, 'Gök Gürültüsü',  'bos',       100.00),
    (11, 1, 1, 'Sürücü',         'bos',       45.00),
    (12, 2, 2, 'Yol Kralı',      'bos',       NULL),
    (13, 2, 2, 'SürücüB',        'kiralandi', NULL),
    (14, 2, 2, 'ElektrikB',      'bos',       NULL),
    (15, 2, 2, 'RüzgarB',        'bakim',     NULL),
    (16, 1, 1, 'Hızlı Rüzgar',   'bos',       85.00),
    (17, 2, 2, 'Yokuş Kralı',    'bos',       NULL),
    (18, 1, 1, 'Şimşek',         'bos',       70.00),
    (19, 1, 1, 'Sessiz',         'bos',       18.00),
    (20, 2, 2, 'Gönüllü',        'bos',       NULL),
    (21, 1, 1, 'Köprü',          'bos',       90.00),
    (22, 1, 1, 'Savaşçı',        'bos',       40.00),
    (23, 2, 2, 'MerkezB',        'bos',       NULL),
    (24, 1, 1, 'Vadi',           'bos',       12.00),
    (25, 2, 2, 'ŞehirB',         'bos',       NULL)
ON CONFLICT (arac_id) DO NOTHING;

-- 4. Spatial Coordinates in Amasya (EPSG:4326 - Point(longitude, latitude))
INSERT INTO public.konumtakip (arac_id, geometri)
SELECT v.arac_id, public.ST_SetSRID(public.ST_MakePoint(v.lng, v.lat), 4326)
FROM (VALUES
    (1,  40.655000, 35.845000),
    (2,  40.658000, 35.842000),
    (3,  40.650000, 35.850000),
    (4,  40.655000, 35.825000),
    (5,  40.660000, 35.835000),
    (6,  40.655500, 35.845500),
    (7,  40.649000, 35.838000),
    (8,  40.655500, 35.825000),
    (9,  40.652000, 35.829000),
    (10, 40.648000, 35.848000),
    (11, 40.651000, 35.853000),
    (12, 40.645000, 35.855000),
    (13, 40.652000, 35.830500),
    (14, 40.650500, 35.850500),
    (15, 40.655000, 35.825500),
    (16, 40.661700, 35.802000),
    (17, 40.662500, 35.805000),
    (18, 40.655000, 35.828000),
    (19, 40.646400, 35.807800),
    (20, 40.640000, 35.844000),
    (21, 40.645000, 35.810000),
    (22, 40.658000, 35.849000),
    (23, 40.658000, 35.800000),
    (24, 40.660000, 35.852000),
    (25, 40.655000, 35.858000)
) AS v(arac_id, lat, lng)
WHERE NOT EXISTS (
    SELECT 1 FROM public.konumtakip k WHERE k.arac_id = v.arac_id
);

-- 4b. Sample Route Breadcrumbs for Active & Completed Rides (Polyline Demo)
INSERT INTO public.konumtakip (arac_id, zaman_damgasi, geometri)
SELECT v.arac_id, CURRENT_TIMESTAMP - v.ago, public.ST_SetSRID(public.ST_MakePoint(v.lng, v.lat), 4326)
FROM (VALUES
    (2,  INTERVAL '11 minutes', 40.654200, 35.836500),
    (2,  INTERVAL '8 minutes',  40.655600, 35.838400),
    (2,  INTERVAL '5 minutes',  40.656900, 35.840200),
    (2,  INTERVAL '2 minutes',  40.658000, 35.842000),
    (5,  INTERVAL '20 minutes', 40.656200, 35.829000),
    (5,  INTERVAL '14 minutes', 40.657800, 35.831200),
    (5,  INTERVAL '7 minutes',  40.659100, 35.833400),
    (5,  INTERVAL '2 minutes',  40.660000, 35.835000),
    (13, INTERVAL '7 minutes',  40.649800, 35.826000),
    (13, INTERVAL '4 minutes',  40.651000, 35.828400),
    (13, INTERVAL '1 minute',   40.652000, 35.830500),
    (1,  INTERVAL '2 days',     40.651500, 35.839000),
    (1,  INTERVAL '47 hours 52 minutes', 40.653400, 35.842200),
    (1,  INTERVAL '47 hours 45 minutes', 40.655000, 35.845000)
) AS v(arac_id, ago, lat, lng)
WHERE (SELECT COUNT(*) FROM public.konumtakip k WHERE k.arac_id = v.arac_id) <= 1;

-- 5. Demo Users (Synthetic)
-- Demo Admin: admin@drivekeep.local / Admin123!
-- Demo User:  ayse.yilmaz@example.com / Demo123!
INSERT INTO public.kullanici (kullanici_id, ad_soyad, eposta, telefon, sifre_hash, rol) VALUES
    (1, 'Ayşe Yılmaz',        'ayse.yilmaz@example.com',   '05550000001', 'scrypt$a1c774ee0831530d3611e8ab5380ad71$eea47f3e6f4e674f64dc32a439a7e82d867c1e7da73603edbe7536677b89de1c9604469d8ad4e0dbd00bff2c47b3e02ec39867d23c780470c7499783fe01c1df', 'user'),
    (2, 'Mehmet Öztürk',      'mehmet.ozturk@example.com', '05550000002', 'scrypt$a1c774ee0831530d3611e8ab5380ad71$eea47f3e6f4e674f64dc32a439a7e82d867c1e7da73603edbe7536677b89de1c9604469d8ad4e0dbd00bff2c47b3e02ec39867d23c780470c7499783fe01c1df', 'user'),
    (3, 'Elif Kaya',          'elif.kaya@example.com',     '05550000003', 'scrypt$a1c774ee0831530d3611e8ab5380ad71$eea47f3e6f4e674f64dc32a439a7e82d867c1e7da73603edbe7536677b89de1c9604469d8ad4e0dbd00bff2c47b3e02ec39867d23c780470c7499783fe01c1df', 'user'),
    (4, 'Burak Demir',        'burak.demir@example.com',   '05550000004', 'scrypt$a1c774ee0831530d3611e8ab5380ad71$eea47f3e6f4e674f64dc32a439a7e82d867c1e7da73603edbe7536677b89de1c9604469d8ad4e0dbd00bff2c47b3e02ec39867d23c780470c7499783fe01c1df', 'user'),
    (5, 'Zeynep Çelik',       'zeynep.celik@example.com',  '05550000005', 'scrypt$a1c774ee0831530d3611e8ab5380ad71$eea47f3e6f4e674f64dc32a439a7e82d867c1e7da73603edbe7536677b89de1c9604469d8ad4e0dbd00bff2c47b3e02ec39867d23c780470c7499783fe01c1df', 'user'),
    (6, 'Can Polat',          'can.polat@example.com',     '05550000006', 'scrypt$a1c774ee0831530d3611e8ab5380ad71$eea47f3e6f4e674f64dc32a439a7e82d867c1e7da73603edbe7536677b89de1c9604469d8ad4e0dbd00bff2c47b3e02ec39867d23c780470c7499783fe01c1df', 'user'),
    (7, 'DriveKeep Operatör', 'admin@drivekeep.local',     '05550000099', 'scrypt$4610edaae2b4b3fd23d60cebf3d8455d$008285d28abb3790e4f7463a931fed943d2bf1d96d8044104440b69aa2ff488fd39abfa85c4d0bce853b17f2672d69f018d4b4b90a8c162f6616452045c245ec', 'admin')
ON CONFLICT (kullanici_id) DO NOTHING;

-- 6. Sample Rentals (Completed + Active matching 'kiralandi' vehicles 2, 5, 13)
INSERT INTO public.kiralama (kiralama_id, arac_id, kullanici_id, surus_modu, baslangic_zamani, bitis_zamani, toplam_ucret, mesafe_metre, ortalama_hiz_kmh) VALUES
    (1, 1,  1, 'Standart', CURRENT_TIMESTAMP - INTERVAL '2 days',    CURRENT_TIMESTAMP - INTERVAL '2 days' + INTERVAL '15 minutes', 140.00, 2450.00, 9.80),
    (2, 10, 4, 'Spor',     CURRENT_TIMESTAMP - INTERVAL '1 day',     CURRENT_TIMESTAMP - INTERVAL '1 day' + INTERVAL '25 minutes',  210.00, 5120.00, 12.29),
    (3, 12, 5, 'Eko',      CURRENT_TIMESTAMP - INTERVAL '18 hours',  CURRENT_TIMESTAMP - INTERVAL '18 hours' + INTERVAL '30 minutes', 175.00, 4200.00, 8.40),
    (4, 9,  6, 'Standart', CURRENT_TIMESTAMP - INTERVAL '6 hours',   CURRENT_TIMESTAMP - INTERVAL '6 hours' + INTERVAL '20 minutes', 175.00, 3380.00, 10.14),
    (5, 2,  2, 'Standart', CURRENT_TIMESTAMP - INTERVAL '12 minutes', NULL, NULL, 0, 0),
    (6, 5,  3, 'Eko',      CURRENT_TIMESTAMP - INTERVAL '24 minutes', NULL, NULL, 0, 0),
    (7, 13, 4, 'Spor',     CURRENT_TIMESTAMP - INTERVAL '8 minutes',  NULL, NULL, 0, 0)
ON CONFLICT (kiralama_id) DO NOTHING;

-- 7. Geofencing Zones in Amasya (Organic EPSG:4326 Polygons following valley & river contours)
INSERT INTO public.bolge (bolge_id, bolge_adi, bolge_tipi, max_hiz_kmh, geometri, aktif) VALUES
    (
        1,
        'Amasya Merkez Hizmet Alanı',
        'hizmet_alani',
        25,
        public.ST_GeomFromText(
            'POLYGON((35.792 40.644, 35.802 40.638, 35.822 40.635, 35.844 40.635, 35.858 40.640, 35.867 40.649, 35.867 40.660, 35.857 40.667, 35.838 40.669, 35.816 40.669, 35.798 40.665, 35.791 40.656, 35.792 40.644))',
            4326
        ),
        TRUE
    ),
    (
        2,
        'Yeşilırmak Kıyı Yasak Park Bölgesi',
        'yasak_park',
        NULL,
        public.ST_GeomFromText(
            'POLYGON((35.8305 40.6528, 35.8330 40.6531, 35.8358 40.6538, 35.8370 40.6549, 35.8354 40.6555, 35.8325 40.6548, 35.8302 40.6540, 35.8305 40.6528))',
            4326
        ),
        TRUE
    ),
    (
        3,
        'Harşena Kalesi Yamaç Yasak Bölgesi',
        'yasak_park',
        NULL,
        public.ST_GeomFromText(
            'POLYGON((35.8285 40.6565, 35.8312 40.6560, 35.8338 40.6568, 35.8342 40.6588, 35.8324 40.6602, 35.8294 40.6598, 35.8280 40.6582, 35.8285 40.6565))',
            4326
        ),
        TRUE
    ),
    (
        4,
        'Şehzadeler Yaya Yolu (Düşük Hız)',
        'dusuk_hiz',
        12,
        public.ST_GeomFromText(
            'POLYGON((35.8362 40.6512, 35.8394 40.6508, 35.8424 40.6516, 35.8428 40.6533, 35.8404 40.6542, 35.8372 40.6538, 35.8358 40.6525, 35.8362 40.6512))',
            4326
        ),
        TRUE
    )
ON CONFLICT (bolge_id) DO NOTHING;

-- 8. Sample Wallet Ledger Entries
INSERT INTO public.cuzdan_islemleri (islem_id, kullanici_id, kiralama_id, islem_tipi, tutar, aciklama) VALUES
    (1, 1, NULL, 'yukleme',        300.00, 'Hoş geldin bakiye yüklemesi'),
    (2, 1, 1,    'kiralama_odeme', 140.00, 'Kiralama #1 sürüş ücreti'),
    (3, 4, NULL, 'yukleme',        350.00, 'Bakiye yükleme'),
    (4, 4, 2,    'kiralama_odeme', 210.00, 'Kiralama #2 sürüş ücreti')
ON CONFLICT (islem_id) DO NOTHING;

-- 9. Field Service Teams & Sample Maintenance Tickets
INSERT INTO public.servis_ekipleri (ekip_id, ekip_adi, uzmanlik, sorumlu_ad, telefon, eposta) VALUES
    (1, 'Amasya Merkez Mekanik Servis', 'Fren, lastik ve mekanik bakım', 'Kemal Aydın',  '+90 358 212 00 10', 'mekanik@drivekeep.local'),
    (2, 'Hızlı Batarya & Şarj Ekibi',   'Mobil şarj ve batarya değişimi', 'Selin Karaca', '+90 358 212 00 20', 'batarya@drivekeep.local'),
    (3, 'IoT & GPS Teknik Destek',      'Telemetri, kilit ve sensör',     'Emre Tunç',    '+90 358 212 00 30', 'iot@drivekeep.local')
ON CONFLICT (ekip_id) DO NOTHING;

INSERT INTO public.servis_talepleri (talep_id, arac_id, ekip_id, ariza_tipi, oncelik, durum, aciklama) VALUES
    (1, 4, 1, 'fren',    'kritik', 'serviste', 'Arka fren teli gevşedi, atölyede değişim yapılıyor.'),
    (2, 8, 2, 'batarya', 'orta',   'acik',     'Şarj soketi temassızlığı bildirildi, kontrol bekliyor.'),
    (3, 15, 1, 'lastik', 'dusuk',  'acik',     'Ön lastik basıncı düşük, şişirme ve kontrol gerekiyor.')
ON CONFLICT (talep_id) DO NOTHING;

-- 9b. Sample Promotional Coupon Codes
INSERT INTO public.promosyon_kodlari (kod_id, kod, tutar, kullanim_limiti, aktif) VALUES
    (1, 'AMASYA50',    50.00, 100, TRUE),
    (2, 'HOSGELDIN25', 25.00, 500, TRUE)
ON CONFLICT (kod) DO NOTHING;

-- 10. Sync Identity Sequences
SELECT setval(pg_get_serial_sequence('public.aracturu', 'tur_id'), COALESCE((SELECT MAX(tur_id) FROM public.aracturu), 1), true);
SELECT setval(pg_get_serial_sequence('public.fiyatlandirmamodelleri', 'model_id'), COALESCE((SELECT MAX(model_id) FROM public.fiyatlandirmamodelleri), 1), true);
SELECT setval(pg_get_serial_sequence('public.arac', 'arac_id'), COALESCE((SELECT MAX(arac_id) FROM public.arac), 1), true);
SELECT setval(pg_get_serial_sequence('public.kullanici', 'kullanici_id'), COALESCE((SELECT MAX(kullanici_id) FROM public.kullanici), 1), true);
SELECT setval(pg_get_serial_sequence('public.kiralama', 'kiralama_id'), COALESCE((SELECT MAX(kiralama_id) FROM public.kiralama), 1), true);
SELECT setval(pg_get_serial_sequence('public.konumtakip', 'kayit_id'), COALESCE((SELECT MAX(kayit_id) FROM public.konumtakip), 1), true);
SELECT setval(pg_get_serial_sequence('public.bolge', 'bolge_id'), COALESCE((SELECT MAX(bolge_id) FROM public.bolge), 1), true);
SELECT setval(pg_get_serial_sequence('public.cuzdan_islemleri', 'islem_id'), COALESCE((SELECT MAX(islem_id) FROM public.cuzdan_islemleri), 1), true);
SELECT setval(pg_get_serial_sequence('public.servis_ekipleri', 'ekip_id'), COALESCE((SELECT MAX(ekip_id) FROM public.servis_ekipleri), 1), true);
SELECT setval(pg_get_serial_sequence('public.servis_talepleri', 'talep_id'), COALESCE((SELECT MAX(talep_id) FROM public.servis_talepleri), 1), true);
SELECT setval(pg_get_serial_sequence('public.promosyon_kodlari', 'kod_id'), COALESCE((SELECT MAX(kod_id) FROM public.promosyon_kodlari), 1), true);

COMMIT;
