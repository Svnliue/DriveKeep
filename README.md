# DriveKeep — Amasya Akıllı Takip & Mikro-Mobilite Platformu 🛴📍

Amasya şehir içi mikro-mobilite araçlarının (scooter ve bisiklet) **canlı GPS takibi, PostGIS geofencing (yasak park & hız bölgeleri), JWT yetkilendirme, sanal cüzdan ücretlendirme ve operatör filo yönetimi** için geliştirilmiş Full-Stack Coğrafi Bilgi Sistemi (GIS) uygulamasıdır.

## 🚀 Öne Çıkan Özellikler

* **Kimlik Doğrulama & RBAC (`JWT + scrypt`):** Kayıt, giriş ve rol bazlı yetkilendirme (`user` / `admin`). Kullanıcılar yalnızca kendi sürüşlerini yönetebilir; admin tüm filoyu ve aktif sürüşleri yönetir.
* **PostGIS Mekansal Analiz & Geofencing:**
  * `geometry(Point, 4326)` + GiST indeks + KNN (`<->`) + `ST_Distance` ile en yakın müsait araçlar gerçek metre mesafesiyle bulunur.
  * `geometry(Polygon, 4326)` + `ST_Contains` ile **Hizmet Alanı (yeşil)**, **Düşük Hız Bölgesi (sarı)** ve **Yasak Park Alanı (kırmızı)** haritada çizilir; yasak bölgeye veya hizmet alanı dışına park engellenir (`HTTP 422`).
* **Canlı GPS, Batarya Simülasyonu & Real-Time SSE:** Aktif kiralamalardaki araçlar haritada canlı hareket eder, sürüş moduna göre (`Eko`, `Standart`, `Spor`) bataryaları düşer ve tüm bağlı istemciler Server-Sent Events (`/api/stream`) ile anlık güncellenir.
* **Sanal Cüzdan & Otomatik Ücretlendirme:** Açılış ücreti bakiye kontrolü veritabanı Stored Procedure (`FOR UPDATE`) ile yapılır; sürüş bitince Trigger ücreti hesaplar, bakiyeden otomatik düşer ve `cuzdan_islemleri` defterine işler.
* **Operatör (Admin) Filo Yönetimi:** Filo KPI özeti, yeni araç ekleme, araçları bakıma/servise alma ve scooter bataryasını %100 şarj etme paneli.
* **Güvenlik, Docker & CI:** İzole `public/` statik sunumu, Helmet başlıkları, `.env` yönetimi, Docker Compose kurulumu, **38 otomatik test** ve GitHub Actions CI.

## 🛠 Teknoloji Yığını

| Katman | Teknolojiler |
| :--- | :--- |
| **Frontend** | HTML5, CSS3 (Dark Mode), Vanilla JavaScript (ES6+), Bootstrap 4.6, Leaflet 1.9, EventSource (SSE) |
| **Backend** | Node.js (20+), Express 5, JSON Web Token (`jsonwebtoken`), `crypto.scrypt`, Helmet, CORS, dotenv |
| **Veritabanı** | PostgreSQL 16+, PostGIS 3.4 (Point & Polygon GiST Index, View, Stored Procedure, Triggers) |
| **Altyapı & Test** | Docker Compose, Node Test Runner (`node:test`), GitHub Actions CI |

## 📁 Proje Yapısı

```text
DriveKeep/
├── .github/workflows/ci.yml       # GitHub Actions CI (Node 20 & 22)
├── db/
│   ├── schema.sql                 # PostGIS tabloları (arac, bolge, kiralama, cuzdan_islemleri), view, procedure, trigger
│   └── seed.sql                   # Amasya filosu, geofence poligonları, demo hesaplar ve örnek kayıtlar
├── public/                        # Tarayıcıya sunulan izole statik frontend
│   ├── css/style.css
│   ├── js/app.js
│   └── index.html
├── src/
│   ├── config/db.js               # .env tabanlı PostgreSQL havuzu
│   ├── middleware/
│   │   ├── auth.js                # JWT doğrulama & RBAC (requireRole)
│   │   └── errorHandler.js        # Güvenli hata yönetimi
│   ├── routes/
│   │   ├── admin.js               # Admin KPI, yeni araç, bakım ve şarj yönetimi
│   │   ├── auth.js                # /register, /login, /me
│   │   ├── maintenance.js         # Düşük bataryalı scooter listesi
│   │   ├── rentals.js             # Kiralama başlat/bitir (Geofence + Cüzdan entegreli)
│   │   ├── telemetry.js           # IoT/Operatör GPS telemetri alımı
│   │   ├── vehicles.js            # Konum ve en yakın araç sorguları
│   │   ├── wallet.js              # Sanal cüzdan bakiye & yükleme
│   │   └── zones.js               # GeoJSON bölgeler & ST_Contains kontrolü
│   ├── services/
│   │   ├── realtimeHub.js         # SSE yayın merkezi (/api/stream)
│   │   └── telemetrySimulator.js  # Canlı GPS hareket ve batarya tüketim simülatörü
│   ├── utils/                     # auth, geofence, validation yardımcıları
│   ├── app.js                     # Express uygulama fabrikası
│   └── server.js                  # HTTP sunucu + simülatör + graceful shutdown
├── tests/                         # 38 birim ve entegrasyon testi
├── docker-compose.yml             # Tek komutla PostgreSQL 16 + PostGIS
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
docker compose up -d
```

*(Alternatif olarak mevcut PostgreSQL + PostGIS veritabanında `psql -d drivekeep_db -f db/schema.sql` ve `psql -d drivekeep_db -f db/seed.sql` çalıştırabilirsiniz.)*

### 3. Uygulamayı başlat

```bash
npm start
# veya geliştirme modunda:
npm run dev
```

Tarayıcıda `http://localhost:3000` adresini açın.

### Demo Hesaplar (`db/seed.sql`)

| Rol | E-Posta | Şifre |
| :--- | :--- | :--- |
| **Admin (Operatör)** | `admin@drivekeep.local` | `Admin123!` |
| **Kullanıcı** | `ayse.yilmaz@example.com` | `Demo123!` |

## 📡 API Uç Noktaları

| Metot | Uç Nokta | Yetki | Açıklama |
| :--- | :--- | :--- | :--- |
| `GET` | `/api/health` | Açık | Sunucu, DB ve bağlı SSE istemci durumu |
| `GET` | `/api/stream` | Açık | Gerçek zamanlı SSE akışı (`vehicle:updated`, `rental:*`, `fleet:updated`) |
| `POST` | `/api/auth/register` | Açık | Yeni kullanıcı kaydı ve JWT üretimi |
| `POST` | `/api/auth/login` | Açık | E-posta/şifre girişi ve JWT üretimi |
| `GET` | `/api/auth/me` | JWT | Giriş yapan kullanıcı profili ve bakiyesi |
| `GET` | `/api/araclar/konum` | Açık | Tüm araçların güncel PostGIS konumları |
| `GET` | `/api/araclar/yakin?lat=&lon=` | Açık | Koordinata en yakın müsait araçlar (`ST_Distance`) |
| `GET` | `/api/bakim/dusuk-batarya` | Açık | Bataryası %20 ve altındaki müsait scooterlar |
| `GET` | `/api/bolgeler` | Açık | Aktif geofence poligonları (GeoJSON) |
| `GET` | `/api/bolgeler/kontrol?lat=&lon=` | Açık | Koordinat için park/hız bölge kontrolü (`ST_Contains`) |
| `GET` | `/api/kiralamalar/aktif` | JWT | Kullanıcının (admin için tüm) aktif kiralamaları |
| `GET` | `/api/kiralamalar/gecmis` | JWT | Kullanıcının (admin için tüm) geçmiş kiralamaları |
| `POST` | `/api/kiralamalar/baslat` | JWT | Bakiye & batarya kontrollü atomik kiralama başlatma |
| `POST` | `/api/kiralamalar/bitir` | JWT | Geofence kontrollü bitirme + otomatik ücret & cüzdan kesintisi |
| `GET` | `/api/cuzdan` | JWT | Güncel bakiye ve işlem geçmişi |
| `POST` | `/api/cuzdan/yukle` | JWT | Sanal cüzdana bakiye yükleme (10–5000 TL) |
| `POST` | `/api/telemetry` | Admin | Canlı GPS & batarya telemetri güncellemesi |
| `GET` | `/api/admin/ozet` | Admin | Filo KPI ve toplam gelir özeti |
| `POST` | `/api/admin/araclar` | Admin | Filoya yeni araç ve ilk PostGIS konumunu ekleme |
| `PATCH` | `/api/admin/araclar/:id/durum` | Admin | Araç durumunu `bos` / `bakim` arasında değiştirme |
| `POST` | `/api/admin/araclar/:id/sarj` | Admin | Scooter bataryasını şarj etme (%100) |

## 🧪 Testler

```bash
npm test
```

Node.js'in yerleşik `node:test` modülü ile **38 birim ve entegrasyon testi** (Auth/RBAC, Geofencing, Telemetri/SSE, Cüzdan/Admin, Güvenlik sınırları ve doğrulama) harici veritabanı gerektirmeden çalışır.

## 📄 Lisans

Bu proje [MIT Lisansı](LICENSE) altında lisanslanmıştır.
