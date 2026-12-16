# DriveKeep — Amasya Akıllı Takip & Mikro-Mobilite Platformu 🛴📍

Amasya şehir içi mikro-mobilite araçlarının (scooter ve bisiklet) **canlı yol ağı üzerinde GPS takibi, dinamik PostGIS geofencing, 10 dakikalık araç rezervasyonu, talep ısı haritası, JWT/RBAC yetkilendirme, atomik sanal cüzdan ücretlendirme, otomatik arıza kural motoru ve operatör analitik yönetimi** için geliştirilmiş üretim seviyesinde (production-grade) Full-Stack GIS platformudur.

## 🚀 Öne Çıkan Özellikler

* **Kimlik Doğrulama, RBAC & Güvenlik (`JWT + scrypt`):** Kayıt, giriş, rol bazlı yetkilendirme (`user` / `admin`), brute-force korumalı **Rate Limiting** (`HTTP 429` + `Retry-After`) ve IP bazlı **SSE bağlantı limiti**.
* **PostGIS Mekansal Analiz & Dinamik Geofence Editörü:**
  * `geometry(Point, 4326)` + GiST indeks + KNN (`<->`) + `ST_Distance` ile en yakın müsait araçlar gerçek metre mesafesiyle bulunur.
  * `geometry(Polygon, 4326)` + `ST_Contains` ile **Hizmet Alanı (yeşil)**, **Düşük Hız Bölgesi (sarı)** ve **Yasak Park Alanı (kırmızı)** haritada çizilir; yasak bölgeye veya hizmet alanı dışına park engellenir (`HTTP 422`).
  * Admin panelinden harita üzerine doğrudan tıklayarak yeni poligon çizilebilir, aktif/pasif yapılabilir veya silinebilir (`/api/admin/bolgeler`).
* **10 Dakikalık Araç Rezervasyonu & Ücret Hesaplayıcı:** Kullanıcılar müsait araçları 10 dk kilitleyebilir (`rezerve` TTL); haritada hedef seçildiğinde araç pop-up'ında tahmini mesafe, süre ve ücret anlık hesaplanır (`/api/araclar/:id/rezerve`, `/api/araclar/:id/tahmin`).
* **Gerçek Amasya Yol Ağı Simülasyonu, Rota Çizimi & SSE:** Aktif sürüşteki araçlar Amasya’nın gerçek cadde koridorları (`amasyaRoadGraph`) boyunca ilerler, sürüş moduna göre (`Eko`, `Standart`, `Spor`) batarya tüketir, tüm istemcilere SSE (`/api/stream`) ile yayınlanır ve sürüş izleri `Polyline` olarak haritada görüntülenir.
* **Otomatik Bakım Kural Motoru & Servis İletişim Merkezi:** Bataryası %15 ve altına düşen scooterlar için otomatik kritik batarya servis talebi açılır; Admin **Servis & İletişim** sekmesinde yetkili ekipler rehberi (`tel:`, `mailto:`, kopyala) ve talep yaşam döngüsü yönetilir.
* **Talep Isı Haritası, Analitik & Rapor Dışa Aktarma:** Haritada tek tıkla **Isı Haritası** katmanı açılabilir; Admin **Analitik & Rapor** sekmesinde günlük gelir, en çok kullanılan araçlar grafikleri ve UTF-8 BOM destekli **CSV / JSON rapor indirme** bulunur.
* **Atomik İşlemler & Kalıcı Denetim Kaydı (`operasyon_loglari`):** Kiralama başlatma (Stored Procedure `FOR UPDATE`) ve bitirme (`BEGIN / FOR UPDATE / COMMIT / ROLLBACK`) tam ACID transaction ile çalışır; tüm kritik olaylar PostgreSQL’de kalıcı olarak saklanır (`/api/admin/audit`).
* **OpenAPI 3.0 (`/api/docs`), Modüler ES Frontend, Docker & CI:** Native ES Modules frontend (`public/js/modules/`), etkileşimli Swagger UI, production `Dockerfile`, versiyonlu SQL migration (`npm run migrate`), ESLint + Prettier ve **58 birim + 2 gerçek PostGIS 16 E2E testi** (GitHub Actions CI).

## 🛠 Teknoloji Yığını

| Katman | Teknolojiler |
| :--- | :--- |
| **Frontend** | HTML5, CSS3 (Dark Mode), Native ES Modules (ES6+), Bootstrap 4.6, Leaflet 1.9, EventSource (SSE) |
| **Backend** | Node.js (20+), Express 5, JWT (`jsonwebtoken`), `crypto.scrypt`, Helmet, CORS, Rate Limiter, OpenAPI 3.0 |
| **Veritabanı** | PostgreSQL 16+, PostGIS 3.4 (Point & Polygon GiST Index, View, Stored Procedure, Triggers, SQL Migrations) |
| **Kalite & DevOps** | Docker & Compose (full-stack profile), Node Test Runner (`node:test`), ESLint 9, Prettier, GitHub Actions CI |

## 📁 Proje Yapısı

```text
DriveKeep/
├── .github/workflows/ci.yml            # CI: ESLint + Node 20/22 birim testleri + gerçek PostGIS 16 E2E testi
├── db/
│   ├── schema.sql                      # PostGIS tabloları, indeksler, view, stored procedure, triggerlar
│   ├── seed.sql                        # Amasya filosu, geofence poligonları, rota izleri, ekipler ve demo hesaplar
│   └── migrations/                     # Versiyonlu SQL migration dosyaları (npm run migrate)
├── public/                             # İzole statik frontend
│   ├── css/style.css
│   ├── js/
│   │   ├── main.js                     # Modüler ES giriş noktası
│   │   └── modules/                    # state, api, auth, map, rentals, wallet, admin, sse
│   └── index.html
├── scripts/migrate.js                  # Idempotent veritabanı migration çalıştırıcısı
├── src/
│   ├── config/db.js                    # .env tabanlı PostgreSQL havuzu
│   ├── docs/openapi.js                 # OpenAPI 3.0.3 şeması ve Swagger UI (/api/docs)
│   ├── middleware/                     # auth.js, rateLimit.js, errorHandler.js
│   ├── routes/                         # admin, adminZones, analytics, auth, maintenance, rentals, service, telemetry, vehicles, wallet, zones
│   ├── services/                       # alertAutomation, amasyaRoadGraph, demoTrafficSimulator, opsEventLog, realtimeHub, telemetrySimulator
│   ├── utils/                          # auth, geofence, validation
│   ├── app.js                          # Express uygulama fabrikası
│   └── server.js                       # HTTP sunucu + simülatör + graceful shutdown
├── tests/                              # 58 birim/API testi + tests/integration/ gerçek PostGIS E2E testi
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

*(Mevcut veritabanınızı silmeden şema güncellemelerini uygulamak için `npm run migrate` çalıştırabilirsiniz. Tüm uygulamayı API dahil Docker içinde çalıştırmak için `docker compose --profile full up -d --build` kullanabilirsiniz.)*

### 3. Uygulamayı başlat

```bash
npm start
# veya geliştirme modunda:
npm run dev
```

* Uygulama arayüzü: `http://localhost:3000`
* Etkileşimli API Dokümantasyonu (Swagger UI): `http://localhost:3000/api/docs`

### Demo Hesaplar (`db/seed.sql`)

| Rol | E-Posta | Şifre |
| :--- | :--- | :--- |
| **Admin (Operatör)** | `admin@drivekeep.local` | `Admin123!` |
| **Kullanıcı** | `ayse.yilmaz@example.com` | `Demo123!` |

## 📡 Başlıca API Uç Noktaları

Tüm şemalar ve etkileşimli test ekranı **`/api/docs`** (`/api/openapi.json`) adresinde sunulur:

| Metot | Uç Nokta | Yetki | Açıklama |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Açık | Sunucu, DB, SSE istemci sayısı ve demo trafik durumu |
| `GET` | `/api/docs` / `/api/openapi.json` | Admin | OpenAPI 3.0.3 Swagger UI & JSON şeması (yalnızca yetkili operatör) |
| `GET` | `/api/stream` | Açık | Gerçek zamanlı SSE akışı (`vehicle:updated`, `rental:*`, `fleet:updated`, `zones:updated`, `ops:event`) |
| `POST` | `/api/auth/register` & `/login` | Açık | Kayıt, giriş ve JWT üretimi (rate-limited) |
| `GET` | `/api/araclar/konum` & `/yakin` | Açık | Güncel araç konumları ve PostGIS KNN en yakın araçlar |
| `GET` | `/api/araclar/isi-haritasi` | Açık | Talep yoğunluğu ısı haritası noktaları |
| `GET` | `/api/araclar/:id/rota` & `/tahmin` | Açık | Kronolojik GPS sürüş rotası (`Polyline`) ve hedef ücret tahmini |
| `POST`/`DELETE` | `/api/araclar/:id/rezerve` | JWT | 10 dakikalık araç rezervasyonu oluşturma / iptal etme |
| `GET` | `/api/bolgeler` & `/kontrol` | Açık | GeoJSON geofence poligonları ve `ST_Contains` park/hız kontrolü |
| `POST` | `/api/kiralamalar/baslat` & `/bitir` | JWT | Atomik kiralama başlatma ve geofence/cüzdan kontrollü bitirme |
| `GET`/`POST` | `/api/cuzdan` & `/yukle` | JWT | Sanal cüzdan bakiyesi, işlem geçmişi ve bakiye yükleme |
| `GET`/`POST`/`PATCH`/`DELETE` | `/api/admin/bolgeler` | Admin | Dinamik PostGIS geofence poligon yönetimi |
| `GET`/`POST`/`PATCH` | `/api/admin/servis` | Admin | Yetkili servis ekipleri rehberi & bakım talepleri yaşam döngüsü |
| `GET` | `/api/admin/analitik` & `/rapor` | Admin | Günlük gelir/kullanım analitiği ve CSV/JSON rapor indirme |
| `GET`/`POST` | `/api/admin/simulasyon` | Admin | Aç/kapa canlı demo trafiği ve son olaylar |
| `GET` | `/api/admin/audit` | Admin | Kalıcı PostgreSQL operasyon denetim kayıtları |

## 🧪 Testler & Kod Kalitesi

```bash
npm run lint              # ESLint 9 kontrolleri (backend + frontend ES modules + tests)
npm test                  # 58 birim ve mock API testi (harici DB gerektirmez)
npm run test:integration  # Gerçek PostgreSQL 16 + PostGIS 3.4 E2E entegrasyon testi
```

## 📄 Lisans

Bu proje [MIT Lisansı](LICENSE) altında lisanslanmıştır.
