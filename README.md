# DriveKeep — Amasya Akıllı Takip Kontrol Merkezi 🛴📍

Amasya şehir içi mikro-mobilite araçlarının (scooter ve bisiklet) **anlık konum takibi, mekansal yakınlık analizi, batarya izleme ve kiralama yönetimi** için geliştirilmiş Full-Stack Coğrafi Bilgi Sistemi (GIS) uygulamasıdır.

## 🚀 Öne Çıkan Özellikler

* **PostGIS Mekansal Analiz:** Araç konumları `geometry(Point, 4326)` olarak saklanır; GiST indeks ve KNN (`<->`) operatörü ile seçilen noktaya en yakın müsait araçlar gerçek mesafe (`ST_Distance`) ile hesaplanır.
* **Canlı Harita Paneli:** Leaflet.js + OpenStreetMap ile araç durumları (müsait, kirada, bakımda, düşük batarya) anlık görselleştirilir ve harita üzerinden kiralama başlatılabilir.
* **Atomik Kiralama İşlemleri:** Satır kilitlemeli (`FOR UPDATE`) PostgreSQL Stored Procedure ile aynı aracın çifte kiralanması ve düşük bataryalı scooterların kiralanması veritabanı seviyesinde engellenir.
* **Otomatik Ücret ve Durum Yönetimi:** Kiralama sonlandırıldığında veritabanı Trigger'ları toplam ücreti otomatik hesaplar ve aracı tekrar `'bos'` durumuna çeker.
* **Batarya ve Sürüş Modu Takibi:** Şarjı %20 ve altındaki scooterlar ayrı bakım listesinde gösterilir; `Eko`, `Standart` ve `Spor` sürüş modları kayıt altına alınır.
* **Güvenli ve Modüler Mimari:** Environment değişkenleri (`.env`), Helmet güvenlik başlıkları, izole `public/` statik sunumu, XSS korumalı frontend ve otomatik testler.

## 🛠 Teknoloji Yığını

| Katman | Teknolojiler |
| :--- | :--- |
| **Frontend** | HTML5, CSS3 (Dark Mode), Vanilla JavaScript (ES6+), Bootstrap 4.6, Leaflet 1.9 |
| **Backend** | Node.js (20+), Express 5, Helmet, CORS, dotenv |
| **Veritabanı** | PostgreSQL 16+, PostGIS 3.4 (Spatial Index, View, Stored Procedure, Trigger) |
| **Altyapı & Test** | Docker Compose, Node Test Runner (`node:test`), GitHub Actions CI |

## 📁 Proje Yapısı

```text
DriveKeep/
├── .github/workflows/ci.yml   # GitHub Actions CI (Node 20 & 22 testleri)
├── db/
│   ├── schema.sql             # Temiz PostGIS şeması, indeksler, view, procedure ve triggerlar
│   └── seed.sql               # Amasya örnek filo, koordinat ve kiralama verileri
├── public/                    # Tarayıcıya sunulan statik frontend dosyaları
│   ├── css/style.css
│   ├── js/app.js
│   └── index.html
├── src/
│   ├── config/db.js           # .env tabanlı PostgreSQL bağlantı havuzu
│   ├── middleware/errorHandler.js
│   ├── routes/                # vehicles, rentals, maintenance REST uç noktaları
│   ├── utils/validation.js    # Girdi doğrulama ve fiyat/süre yardımcıları
│   ├── app.js                 # Test edilebilir Express uygulama fabrikası
│   └── server.js              # Sunucu giriş noktası ve graceful shutdown
├── tests/                     # Birim ve API entegrasyon testleri
├── docker-compose.yml         # Tek komutla PostgreSQL + PostGIS kurulumu
├── .env.example               # Örnek ortam değişkenleri
└── package.json
```

## 💻 Kurulum ve Çalıştırma

### 1. Repoyu klonlayın ve bağımlılıkları yükleyin

```bash
git clone https://github.com/Svnliue/DriveKeep.git
cd DriveKeep
npm install
```

### 2. Ortam değişkenlerini ayarlayın

```bash
cp .env.example .env
```

`.env` dosyasındaki veritabanı bilgilerini kendi ortamınıza göre düzenleyin (Docker kullanacaksanız varsayılan değerlerle doğrudan çalışır).

### 3. Veritabanını başlatın

#### Seçenek A: Docker Compose ile (Önerilen)

PostgreSQL 16 + PostGIS otomatik olarak `db/schema.sql` ve `db/seed.sql` ile başlatılır:

```bash
docker compose up -d
```

#### Seçenek B: Mevcut PostgreSQL + PostGIS kurulumu ile

```bash
createdb drivekeep_db
psql -d drivekeep_db -f db/schema.sql
psql -d drivekeep_db -f db/seed.sql
```

### 4. Uygulamayı çalıştırın

```bash
# Üretim modu
npm start

# Geliştirme modu (dosya değişikliklerinde otomatik yeniden başlatır)
npm run dev
```

Uygulama varsayılan olarak `http://localhost:3000` adresinde açılır.

## 📡 API Uç Noktaları

| Metot | Uç Nokta | Açıklama |
| :--- | :--- | :--- |
| `GET` | `/api/health` | Sunucu ve veritabanı sağlık kontrolü |
| `GET` | `/api/araclar/konum` | Tüm araçların güncel PostGIS konumlarını ve durumlarını döner |
| `GET` | `/api/araclar/yakin?lat=&lon=&limit=3` | Verilen koordinata en yakın kiralanabilir müsait araçları mesafe ile listeler |
| `GET` | `/api/bakim/dusuk-batarya` | Bataryası %20 ve altındaki müsait scooterları listeler |
| `GET` | `/api/kiralamalar/aktif` | `aktif_kiralama_ozet` view'ı üzerinden aktif sürüşleri ve tahmini ücretleri döner |
| `GET` | `/api/kiralamalar/gecmis?limit=50` | Tamamlanmış kiralama geçmişini döner |
| `POST` | `/api/kiralamalar/baslat` | Yeni kiralama başlatır (`aracId`, `userEmail`, `userName`, `userPhone`, `surusModu`) |
| `POST` | `/api/kiralamalar/bitir` | Aktif kiralamayı sonlandırır (`kiralamaId`, `aracId`) ve ücreti hesaplar |

## 🧪 Testleri Çalıştırma

```bash
npm test
```

Testler Node.js'in yerleşik `node:test` modülüyle çalışır ve harici bir veritabanına ihtiyaç duymadan tüm doğrulama fonksiyonlarını, güvenlik sınırlarını ve API uç noktalarını doğrular.

## 📄 Lisans

Bu proje [MIT Lisansı](LICENSE) altında lisanslanmıştır.
