# DriveKeep — Amasya Akıllı Takip & Mikro-Mobilite Platformu 🛴📍

[![CI](https://github.com/Svnliue/DriveKeep/actions/workflows/ci.yml/badge.svg)](https://github.com/Svnliue/DriveKeep/actions/workflows/ci.yml)
![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933?logo=node.js&logoColor=white)
![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%20%2B%20PostGIS%203.4-4169E1?logo=postgresql&logoColor=white)
![License: MIT](https://img.shields.io/badge/License-MIT-059669)

Amasya şehir içi mikro-mobilite araçlarının (scooter ve bisiklet) **gerçek yol ağı üzerinde canlı GPS takibi, dinamik PostGIS geofencing, `ST_Length` sürüş mesafe analizi, 10 dakikalık araç rezervasyonu, talep ısı haritası, JWT/RBAC yetkilendirme, ön ödemeli sanal cüzdan & promosyon kuponları, otomatik bakım kural motoru ve operatör kontrol merkezi** için geliştirilmiş üretim seviyesinde (production-grade) Full-Stack GIS platformudur.

## 🧭 Sistem Mimarisi

```mermaid
flowchart LR
    UI["Leaflet + ES Modules UI<br/>(Harita, Cüzdan, Admin Paneli)"]
    API["Express 5 REST & SSE API<br/>(JWT/RBAC, Rate Limiter, OpenAPI)"]
    SIM["Canlı Telemetri & Kural Motoru<br/>(Amasya Road Graph, Bakiye/Batarya Kesici)"]
    DB[("PostgreSQL 16 + PostGIS 3.4<br/>(GiST, ST_Contains, ST_Length,<br/>Stored Procedure, Triggers)")]

    UI -- "HTTPS / REST (JWT)" --> API
    API -- "Rol/Kullanıcı Kapsamlı SSE" --> UI
    API <--> DB
    SIM <--> DB
    SIM -- "vehicle:updated / ride:advisory / ops:event" --> API
```

## 🚀 Öne Çıkan Özellikler

* **Kimlik Doğrulama, RBAC & Güvenlik (`JWT + scrypt`):**
  * Kayıt, giriş, profil/telefon güncelleme (`/api/auth/profile`) ve şifre değiştirme (`/api/auth/password`).
  * Rol bazlı yetkilendirme (`user` / `admin`), admin kullanıcı askıya alma (`aktif`), `TRUST_PROXY` duyarlı **Rate Limiting** (`HTTP 429` + `Retry-After`) ve IP bazlı **SSE bağlantı limiti**.
  * **Kapsamlı SSE İzolasyonu:** `ops:event` ve `simulation:status` yalnızca doğrulanmış Admin istemcilerine, `ride:advisory` yalnızca aktif sürüşteki sürücüye yayınlanır.
* **PostGIS Mekansal Analiz, Mesafe Hesabı & Dinamik Geofence Editörü:**
  * `geometry(Point, 4326)` + GiST indeks + KNN (`<->`) + `ST_Distance` ile en yakın müsait araçlar gerçek metre mesafesiyle bulunur.
  * Sürüş bitiminde `ST_MakeLine` + `ST_Length(...::geography)` ile gerçek kat edilen **mesafe (m/km)** ve **ortalama hız (km/s)** hesaplanır.
  * `geometry(Polygon, 4326)` + `ST_Contains` ile **Hizmet Alanı (yeşil)**, **Düşük Hız Bölgesi (sarı)** ve **Yasak Park Alanı (kırmızı)** haritada çizilir; kendi kendini kesen/geçersiz poligonlar reddedilir, yasak bölgeye park engellenir (`HTTP 422`).
* **Ön Ödemeli Cüzdan, Promosyon Kodları & Dinamik Tarife Yönetimi:**
  * Atomik bakiye yükleme, tek seferlik promosyon kodları (`AMASYA50`, `HOSGELDIN25`) ve ayrıntılı cüzdan işlem defteri (`cuzdan_islemleri`).
  * **Otomatik Kesici Koruması:** Sürüş sırasında kullanıcının bakiyesi tükendiğinde veya scooter bataryası `%0` seviyesine indiğinde sürüş atomik olarak sonlandırılır (bakiye tavanı ile).
  * Admin panelinden araç türlerinin açılış ve dakika ücretleri canlı olarak güncellenebilir; yeni promosyon kuponları oluşturulup açılıp kapatılabilir.
* **Tek Aktif Sürüş, 10 dk Rezervasyon, Canlı Sayaçlar & Sürüş İçi Uyarılar:**
  * Veritabanı düzeyinde tek aktif sürüş kuralı (`idx_kiralama_aktif_kullanici` + `kiralama_baslat_proseduru`) ve 10 dakikalık araç rezervasyonu (`rezerve` TTL).
  * Aktif kiralama tablosunda saniye bazlı akan canlı süre/ücret sayacı ve rezervasyon geri sayımı.
  * Aktif sürüşte düşük hız bölgesine girildiğinde (`12 km/s`) veya kalan bakiye ~3 dakikanın altına düştüğünde kullanıcıya özel canlı uyarı şeridi gösterilir.
* **Kullanıcı Değerlendirme & Otomatik Bakım Kural Motoru:**
  * Sürüş bitiminde 1–5 yıldız puanlama ve opsiyonel araç arızası bildirimi (`POST /api/kiralamalar/:id/degerlendir`) doğrudan Admin Servis Merkezine kayıt açar.
  * Bataryası `%15` ve altına düşen scooterlar için otomatik kritik servis talebi açılır; açık servis talebi veya kritik bataryası olan araç sürüş bitiminde trigger ile doğrudan `bakim` durumuna alınır.
* **Talep Isı Haritası, Analitik, Kalıcı Audit & Rapor Dışa Aktarma:**
  * Haritada tek tıkla **Isı Haritası** ve araç GPS **Rota (Polyline)** görünümü.
  * Admin panelinde seviye filtreli kalıcı PostgreSQL denetim kayıtları (`/api/admin/audit`), günlük gelir/araç kullanım/puan analitiği ve UTF-8 BOM destekli **CSV / JSON rapor indirme**.
* **Admin-Only OpenAPI 3.0 (`/api/docs`), Modüler ES Frontend, Docker & CI:**
  * Native ES Modules frontend (`public/js/modules/`), toast bildirimleri, otomatik 401 oturum yönetimi ve Karanlık Mod.
  * Admin korumalı Swagger UI (`/api/docs`), production `Dockerfile`, idempotent SQL migrations (`001`–`004`), ESLint 10 + Prettier ve **71 birim + 2 gerçek PostGIS 16 E2E testi**.

## 🛠 Teknoloji Yığını

| Katman | Teknolojiler |
| :--- | :--- |
| **Frontend** | HTML5, CSS3 (Dark Mode & Toast UI), Native ES Modules (ES6+), Bootstrap 4.6, Leaflet 1.9, EventSource (SSE) |
| **Backend** | Node.js (20+), Express 5, JWT (`jsonwebtoken`), `crypto.scrypt`, Helmet, CORS, Rate Limiter, OpenAPI 3.0.3 |
| **Veritabanı** | PostgreSQL 16+, PostGIS 3.4 (Point & Polygon GiST Index, `ST_Contains`, `ST_Length`, View, Stored Procedure, Triggers, SQL Migrations) |
| **Kalite & DevOps** | Docker & Compose (full-stack profile), Node Test Runner (`node:test`), ESLint 10, Prettier, GitHub Actions CI |

## 📁 Proje Yapısı

```text
DriveKeep/
├── .github/workflows/ci.yml            # CI: ESLint + Node 20/22 birim testleri + gerçek PostGIS 16 E2E testi
├── db/
│   ├── schema.sql                      # PostGIS tabloları, indeksler, view, stored procedure, triggerlar
│   ├── seed.sql                        # Amasya filosu, geofence poligonları, rota izleri, kuponlar ve demo hesaplar
│   └── migrations/                     # Versiyonlu idempotent SQL migration dosyaları (001–004)
│       ├── 001_audit_logs_and_reservations.sql
│       ├── 002_consistency_rules.sql
│       ├── 003_trip_distance_and_feedback.sql
│       └── 004_pricing_coupons_users.sql
├── public/                             # İzole statik frontend
│   ├── css/style.css
│   ├── js/
│   │   ├── main.js                     # Modüler ES giriş noktası
│   │   └── modules/                    # state, api, auth, map, rentals, wallet, admin, sse, toast
│   └── index.html
├── scripts/migrate.js                  # Idempotent veritabanı migration çalıştırıcısı (`npm run migrate`)
├── src/
│   ├── config/db.js                    # .env tabanlı PostgreSQL havuzu
│   ├── docs/openapi.js                 # Admin korumalı OpenAPI 3.0.3 şeması ve Swagger UI (/api/docs)
│   ├── middleware/                     # auth.js, rateLimit.js, errorHandler.js
│   ├── routes/                         # admin, adminZones, analytics, auth, maintenance, rentals, service, telemetry, vehicles, wallet, zones
│   ├── services/                       # alertAutomation, amasyaRoadGraph, demoTrafficSimulator, opsEventLog, realtimeHub, telemetrySimulator
│   ├── utils/                          # auth, geofence, validation
│   ├── app.js                          # Express uygulama fabrikası
│   └── server.js                       # HTTP sunucu + simülatör + graceful shutdown (`opsEventLog.flush`)
├── tests/                              # 71 birim/API testi + tests/integration/ gerçek PostGIS E2E testi
├── Dockerfile                          # Production Node 22 Alpine container imajı
├── docker-compose.yml                  # PostGIS + opsiyonel full-stack API servisi
├── eslint.config.js & .prettierrc      # Kod kalite ve biçimlendirme kuralları
└── .env.example
```

## 💻 Kurulum ve Çalıştırma

### 1. Klonla ve bağımlılıkları yükle

```bash
git clone https://github.com/Svnliue/DriveKeep.git
cd DriveKeep
npm install
cp .env.example .env
```

### 2. Veritabanını başlat (Docker önerilir)

```bash
docker compose up -d --wait
```

Mevcut bir veritabanınız varsa verileri silmeden yeni tabloları ve prosedürleri uygulamak için:

```bash
npm run migrate
```

*(Tüm uygulamayı API dahil Docker içinde ayağa kaldırmak için `docker compose --profile full up -d --build` kullanabilirsiniz.)*

### 3. Uygulamayı başlat

```bash
npm start
# veya geliştirme modunda:
npm run dev
```

* **Uygulama Arayüzü:** `http://localhost:3000`
* **API Dokümantasyonu (Swagger UI — Admin oturumu gerekir):** `http://localhost:3000/api/docs`

### Demo Hesaplar & Promosyon Kodları (`db/seed.sql`)

| Rol | E-Posta | Şifre |
| :--- | :--- | :--- |
| **Admin (Operatör)** | `admin@drivekeep.local` | `Admin123!` |
| **Kullanıcı** | `ayse.yilmaz@example.com` | `Demo123!` |

* **Demo Kupon Kodları:** `AMASYA50` (+50 TL), `HOSGELDIN25` (+25 TL)

### Önemli `.env` Ayarları

| Değişken | Varsayılan | Açıklama |
| :--- | :--- | :--- |
| `PORT` | `3000` | HTTP sunucu portu |
| `DB_PORT` | `5432` | Yerel PostgreSQL / Docker PostGIS portu (çakışma olursa `.env` içinde örn. `5439` yapılabilir) |
| `JWT_SECRET` | *(zorunlu - prod)* | En az 16 karakterli gizli JWT imzalama anahtarı |
| `TRUST_PROXY` | `false` | Reverse proxy (Nginx/Cloudflare) arkasında çalışırken `true` yapılmalıdır |
| `ENABLE_SIMULATOR` | `true` | Canlı GPS, batarya tüketimi ve sürüş içi uyarı simülatörü |

## 📡 Başlıca API Uç Noktaları

Tüm şemalar ve etkileşimli test ekranı **`/api/docs`** (`/api/openapi.json`) adresinde sunulur:

| Metot | Uç Nokta | Yetki | Açıklama |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Açık | Sunucu, DB, SSE istemci sayısı ve demo trafik durumu |
| `GET` | `/api/docs` / `/api/openapi.json` | Admin | OpenAPI 3.0.3 Swagger UI & JSON şeması (yalnızca yetkili operatör) |
| `GET` | `/api/stream` | Açık / JWT | Rol/kullanıcı kapsamlı SSE akışı (`vehicle:updated`, `ride:advisory`, admin `ops:event`) |
| `POST`/`PATCH` | `/api/auth/register`, `/login`, `/profile`, `/password` | Açık / JWT | Kayıt, giriş, profil güncelleme ve şifre değiştirme |
| `GET` | `/api/araclar/konum`, `/yakin`, `/isi-haritasi` | Açık | Güncel araç konumları, PostGIS KNN ve talep ısı haritası |
| `GET` | `/api/araclar/:id/rota` & `/tahmin` | Açık | Kronolojik GPS sürüş rotası (`Polyline`) ve hedef ücret tahmini |
| `POST`/`DELETE` | `/api/araclar/:id/rezerve` | JWT | 10 dakikalık araç rezervasyonu oluşturma / iptal etme |
| `GET` | `/api/bolgeler` & `/kontrol` | Açık | GeoJSON geofence poligonları ve `ST_Contains` park/hız kontrolü |
| `POST` | `/api/kiralamalar/baslat`, `/bitir`, `/:id/degerlendir` | JWT | Tek aktif sürüşlü atomik kiralama, `ST_Length` mesafe ve 1–5 yıldız arıza bildirimi |
| `GET`/`POST` | `/api/cuzdan`, `/yukle`, `/kupon` | JWT | Sanal cüzdan bakiyesi, işlem geçmişi, bakiye yükleme ve kupon kullanımı |
| `GET`/`POST`/`PATCH`/`DELETE` | `/api/admin/bolgeler` | Admin | Dinamik PostGIS geofence poligon yönetimi |
| `GET`/`POST`/`PATCH` | `/api/admin/servis` | Admin | Yetkili servis ekipleri rehberi & bakım talepleri yaşam döngüsü |
| `GET`/`PATCH`/`POST` | `/api/admin/tarifeler`, `/kuponlar`, `/kullanicilar` | Admin | Dinamik fiyat tarifeleri, kupon yönetimi ve kullanıcı askıya alma/rol yönetimi |
| `GET` | `/api/admin/analitik` & `/rapor` | Admin | Günlük gelir, puan özeti, kullanım analitiği ve CSV/JSON rapor indirme |
| `GET`/`POST` | `/api/admin/simulasyon` & `/audit` | Admin | Canlı demo trafiği kontrolü ve seviye filtreli kalıcı PostgreSQL audit kayıtları |

## 🧪 Testler & Kod Kalitesi

```bash
npm run lint              # ESLint 10 kontrolleri (backend + frontend ES modules + tests)
npm run format:check      # Prettier biçimlendirme kontrolü
npm test                  # 71 birim ve mock API testi (harici DB gerektirmez)
npm run test:integration  # Gerçek PostgreSQL 16 + PostGIS 3.4 E2E entegrasyon testi
```

## 🔧 Sık Karşılaşılan Durumlar

* **Port çakışması (`port is already allocated` veya `role "drivekeep_app" does not exist`):** Bilgisayarınızda yerel bir PostgreSQL servisi `5432` portunu kullanıyorsa `.env` dosyasında `DB_PORT=5439` gibi boş bir port belirleyip `docker compose down && docker compose up -d --wait` çalıştırın.
* **Mevcut projeyi yeni sürüme güncelleme:**
  ```bash
  git pull origin main && npm install && npm run migrate && npm start
  ```

## 📄 Lisans

Bu proje [MIT Lisansı](LICENSE) altında lisanslanmıştır.
