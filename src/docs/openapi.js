function buildOpenApiSpec() {
  return {
    openapi: '3.0.3',
    info: {
      title: 'DriveKeep Micro-Mobility & GIS API',
      version: '3.1.0',
      description:
        'Amasya mikro-mobilite (scooter ve bisiklet) canlı GPS takibi, PostGIS geofencing, sanal cüzdan, araç rezervasyonu, servis yönetimi ve filo analitik API dokümantasyonu.',
      license: { name: 'MIT' },
    },
    servers: [{ url: '/', description: 'Aktif DriveKeep Sunucusu' }],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        ErrorResponse: {
          type: 'object',
          properties: {
            message: { type: 'string' },
          },
        },
        VehicleLocation: {
          type: 'object',
          properties: {
            arac_id: { type: 'integer' },
            model: { type: 'string' },
            tur_adi: { type: 'string', enum: ['Scooter', 'Bisiklet'] },
            durum: { type: 'string', enum: ['bos', 'rezerve', 'kiralandi', 'bakim'] },
            batarya_seviyesi: { type: 'number', nullable: true },
            enlem: { type: 'number' },
            boylam: { type: 'number' },
            acilis_ucreti: { type: 'number' },
            dakika_ucreti: { type: 'number' },
          },
        },
      },
    },
    tags: [
      { name: 'System', description: 'Sağlık kontrolü ve canlı SSE akışı' },
      { name: 'Auth', description: 'JWT kayıt, giriş ve oturum yönetimi' },
      { name: 'Vehicles', description: 'PostGIS konum, yakın araç, rota, rezervasyon ve ücret tahmini' },
      { name: 'Zones', description: 'PostGIS geofencing poligonları ve ST_Contains kontrolü' },
      { name: 'Rentals', description: 'Atomik kiralama başlatma, bitirme ve geçmiş' },
      { name: 'Wallet', description: 'Sanal cüzdan bakiyesi ve işlem defteri' },
      { name: 'Admin', description: 'Filo yönetimi, servis merkezi, bölge editörü, analitik ve simülasyon' },
    ],
    paths: {
      '/api/health': {
        get: {
          tags: ['System'],
          summary: 'Sunucu, DB, SSE ve demo simülasyon durumu',
          responses: { 200: { description: 'Sistem sağlıklı' }, 503: { description: 'DB bağlantısı yok' } },
        },
      },
      '/api/stream': {
        get: {
          tags: ['System'],
          summary: 'Canlı Server-Sent Events (SSE) akışı',
          responses: { 200: { description: 'text/event-stream akışı' }, 429: { description: 'Bağlantı limiti aşıldı' } },
        },
      },
      '/api/auth/register': {
        post: {
          tags: ['Auth'],
          summary: 'Yeni kullanıcı kaydı',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['adSoyad', 'eposta', 'telefon', 'sifre'],
                  properties: {
                    adSoyad: { type: 'string' },
                    eposta: { type: 'string', format: 'email' },
                    telefon: { type: 'string' },
                    sifre: { type: 'string', minLength: 6 },
                  },
                },
              },
            },
          },
          responses: { 201: { description: 'Kullanıcı oluşturuldu ve JWT döndürüldü' } },
        },
      },
      '/api/auth/login': {
        post: {
          tags: ['Auth'],
          summary: 'E-posta ve şifre ile giriş',
          requestBody: {
            required: true,
            content: {
              'application/json': {
                schema: {
                  type: 'object',
                  required: ['eposta', 'sifre'],
                  properties: {
                    eposta: { type: 'string', example: 'admin@drivekeep.local' },
                    sifre: { type: 'string', example: 'Admin123!' },
                  },
                },
              },
            },
          },
          responses: { 200: { description: 'JWT token ve kullanıcı profili' }, 401: { description: 'Geçersiz bilgi' } },
        },
      },
      '/api/auth/me': {
        get: {
          tags: ['Auth'],
          security: [{ bearerAuth: [] }],
          summary: 'Oturum açmış kullanıcı profili ve bakiyesi',
          responses: { 200: { description: 'Kullanıcı profili' } },
        },
      },
      '/api/auth/profile': {
        patch: {
          tags: ['Auth'],
          security: [{ bearerAuth: [] }],
          summary: 'Kullanıcının ad soyad ve telefon bilgisini güncelle',
          responses: { 200: { description: 'Profil güncellendi' } },
        },
      },
      '/api/auth/password': {
        post: {
          tags: ['Auth'],
          security: [{ bearerAuth: [] }],
          summary: 'Mevcut şifreyi doğrulayarak şifre değiştir',
          responses: { 200: { description: 'Şifre güncellendi' }, 401: { description: 'Mevcut şifre hatalı' } },
        },
      },
      '/api/araclar/konum': {
        get: {
          tags: ['Vehicles'],
          summary: 'Tüm araçların güncel PostGIS konum, batarya, tarife ve rezervasyon durumları',
          responses: {
            200: {
              description: 'Araç listesi',
              content: {
                'application/json': {
                  schema: { type: 'array', items: { $ref: '#/components/schemas/VehicleLocation' } },
                },
              },
            },
          },
        },
      },
      '/api/araclar/yakin': {
        get: {
          tags: ['Vehicles'],
          summary: 'Verilen koordinata en yakın müsait araçlar (PostGIS KNN + ST_Distance)',
          parameters: [
            { name: 'lat', in: 'query', required: true, schema: { type: 'number', example: 40.6525 } },
            { name: 'lon', in: 'query', required: true, schema: { type: 'number', example: 35.835 } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 3 } },
          ],
          responses: { 200: { description: 'Mesafeye göre sıralı araç listesi' } },
        },
      },
      '/api/araclar/isi-haritasi': {
        get: {
          tags: ['Vehicles'],
          summary: 'Talep yoğunluğu ısı haritası koordinat kümeleri',
          responses: { 200: { description: 'Ağırlıklı enlem/boylam noktaları' } },
        },
      },
      '/api/araclar/{id}/rota': {
        get: {
          tags: ['Vehicles'],
          summary: 'Aracın kronolojik GPS sürüş geçmişi (Polyline)',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'integer' } },
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
          ],
          responses: { 200: { description: 'GPS nokta dizisi' } },
        },
      },
      '/api/araclar/{id}/tahmin': {
        get: {
          tags: ['Vehicles'],
          summary: 'Hedef koordinata tahmini sürüş süresi ve ücret hesabı',
          parameters: [
            { name: 'id', in: 'path', required: true, schema: { type: 'integer' } },
            { name: 'lat', in: 'query', required: true, schema: { type: 'number' } },
            { name: 'lon', in: 'query', required: true, schema: { type: 'number' } },
          ],
          responses: { 200: { description: 'Mesafe, tahmini süre ve tutar' } },
        },
      },
      '/api/araclar/{id}/rezerve': {
        post: {
          tags: ['Vehicles'],
          security: [{ bearerAuth: [] }],
          summary: 'Aracı 10 dakika boyunca rezerve et',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 201: { description: 'Rezervasyon oluşturuldu' }, 409: { description: 'Araç müsait değil' } },
        },
        delete: {
          tags: ['Vehicles'],
          security: [{ bearerAuth: [] }],
          summary: 'Aktif araç rezervasyonunu iptal et',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Rezervasyon iptal edildi' } },
        },
      },
      '/api/bolgeler': {
        get: {
          tags: ['Zones'],
          summary: 'Aktif PostGIS geofence poligonları (GeoJSON)',
          responses: { 200: { description: 'GeoJSON poligon listesi' } },
        },
      },
      '/api/bolgeler/kontrol': {
        get: {
          tags: ['Zones'],
          summary: 'Koordinat için park/hız bölgesi doğrulaması (ST_Contains)',
          parameters: [
            { name: 'lat', in: 'query', required: true, schema: { type: 'number' } },
            { name: 'lon', in: 'query', required: true, schema: { type: 'number' } },
          ],
          responses: { 200: { description: 'Geofence değerlendirme sonucu' } },
        },
      },
      '/api/kiralamalar/aktif': {
        get: {
          tags: ['Rentals'],
          security: [{ bearerAuth: [] }],
          summary: 'Aktif kiralamalar',
          responses: { 200: { description: 'Aktif kiralama listesi' } },
        },
      },
      '/api/kiralamalar/gecmis': {
        get: {
          tags: ['Rentals'],
          security: [{ bearerAuth: [] }],
          summary: 'Tamamlanan kiralamalar',
          responses: { 200: { description: 'Geçmiş kiralama listesi' } },
        },
      },
      '/api/kiralamalar/baslat': {
        post: {
          tags: ['Rentals'],
          security: [{ bearerAuth: [] }],
          summary: 'Atomik kiralama başlatma (Stored Procedure)',
          responses: { 201: { description: 'Kiralama başlatıldı' } },
        },
      },
      '/api/kiralamalar/bitir': {
        post: {
          tags: ['Rentals'],
          security: [{ bearerAuth: [] }],
          summary: 'Geofence, PostGIS ST_Length mesafe ve cüzdan kontrollü atomik kiralama bitirme',
          responses: { 200: { description: 'Kiralama bitirildi' }, 422: { description: 'Yasak park / hizmet alanı dışı' } },
        },
      },
      '/api/kiralamalar/{id}/degerlendir': {
        post: {
          tags: ['Rentals'],
          security: [{ bearerAuth: [] }],
          summary: 'Tamamlanan sürüşü 1–5 yıldızla puanla ve opsiyonel araç arızası bildir (otomatik servis talebi açar)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 201: { description: 'Değerlendirme kaydedildi' }, 409: { description: 'Daha önce değerlendirilmiş' } },
        },
      },
      '/api/cuzdan': {
        get: {
          tags: ['Wallet'],
          security: [{ bearerAuth: [] }],
          summary: 'Sanal cüzdan bakiyesi ve işlem defteri',
          responses: { 200: { description: 'Bakiye ve işlemler' } },
        },
      },
      '/api/cuzdan/yukle': {
        post: {
          tags: ['Wallet'],
          security: [{ bearerAuth: [] }],
          summary: 'Sanal cüzdana bakiye yükleme (10–5000 TL)',
          responses: { 201: { description: 'Bakiye yüklendi' } },
        },
      },
      '/api/cuzdan/kupon': {
        post: {
          tags: ['Wallet'],
          security: [{ bearerAuth: [] }],
          summary: 'Promosyon / kupon kodunu sanal cüzdana uygula (örn. AMASYA50)',
          responses: { 201: { description: 'Bonus bakiye eklendi' }, 409: { description: 'Kod zaten kullanılmış veya pasif' } },
        },
      },
      '/api/bakim/dusuk-batarya': {
        get: {
          tags: ['Vehicles'],
          summary: 'Düşük bataryalı (<=%20) müsait scooter listesi',
          responses: { 200: { description: 'Şarj gerektiren scooter listesi' } },
        },
      },
      '/api/telemetry': {
        post: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'IoT cihazı veya operatörden canlı GPS/batarya telemetri verisi al',
          responses: { 200: { description: 'Telemetri kaydedildi ve SSE ile yayınlandı' } },
        },
      },
      '/api/admin/ozet': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Filo KPI (müsait, rezerve, kirada, bakımda) ve toplam gelir özeti',
          responses: { 200: { description: 'KPI özeti' } },
        },
      },
      '/api/admin/araclar': {
        post: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Filoya yeni araç ekleme',
          responses: { 201: { description: 'Araç eklendi' } },
        },
      },
      '/api/admin/araclar/{id}/durum': {
        patch: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Araç durumunu bos/bakim olarak güncelle (aktif rezervi temizler)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Araç durumu güncellendi' }, 409: { description: 'Kiradaki araç değiştirilemez' } },
        },
      },
      '/api/admin/araclar/{id}/sarj': {
        post: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Scooter bataryasını %100 (veya hedef seviyeye) şarj et',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Batarya güncellendi' } },
        },
      },
      '/api/admin/servis': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Servis ekipleri rehberi ve bakım talepleri',
          responses: { 200: { description: 'Ekipler ve talepler' } },
        },
      },
      '/api/admin/servis/talepler': {
        post: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Yeni servis talebi oluştur ve aracı bakıma al',
          responses: { 201: { description: 'Servis talebi oluşturuldu' } },
        },
      },
      '/api/admin/servis/talepler/{id}': {
        patch: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Servis talebi durumunu güncelle (tamamlanınca aracı müsait yap)',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Servis talebi güncellendi' } },
        },
      },
      '/api/admin/bolgeler': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Tüm geofence bölgelerini listele',
          responses: { 200: { description: 'Bölge listesi' } },
        },
        post: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Yeni PostGIS Polygon bölgesi oluştur (geometri geçerlilik doğrulamalı)',
          responses: { 201: { description: 'Bölge eklendi' }, 400: { description: 'Geçersiz veya kesişen poligon' } },
        },
      },
      '/api/admin/bolgeler/{id}': {
        patch: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Geofence bölgesini aktifleştir/pasifleştir veya adını güncelle',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Bölge güncellendi' }, 409: { description: 'Son aktif hizmet alanı pasifleştirilemez' } },
        },
        delete: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Geofence poligonunu sil',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Bölge silindi' }, 409: { description: 'Son aktif hizmet alanı silinemez' } },
        },
      },
      '/api/admin/analitik': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Günlük gelir, saatlik talep ve araç kullanım analitiği',
          responses: { 200: { description: 'Analitik verileri' } },
        },
      },
      '/api/admin/analitik/rapor': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Kiralama raporunu CSV veya JSON olarak indir',
          parameters: [
            { name: 'format', in: 'query', schema: { type: 'string', enum: ['csv', 'json'], default: 'csv' } },
          ],
          responses: { 200: { description: 'İndirilebilir rapor dosyası' } },
        },
      },
      '/api/admin/simulasyon': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Canlı demo trafik durumu ve son operasyon olayları',
          responses: { 200: { description: 'Simülasyon durumu' } },
        },
        post: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Canlı demo trafiğini aç/kapat',
          responses: { 200: { description: 'Simülasyon güncellendi' } },
        },
      },
      '/api/admin/audit': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Kalıcı PostgreSQL operasyon denetim kayıtları',
          parameters: [
            { name: 'limit', in: 'query', schema: { type: 'integer', default: 50 } },
            { name: 'level', in: 'query', schema: { type: 'string', enum: ['info', 'success', 'warning', 'danger'] } },
          ],
          responses: { 200: { description: 'Audit kayıt listesi' } },
        },
      },
      '/api/admin/tarifeler': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Fiyatlandırma modellerini (açılış/dakika) listele',
          responses: { 200: { description: 'Tarife listesi' } },
        },
      },
      '/api/admin/tarifeler/{id}': {
        patch: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Tarife açılış ve dakika ücretlerini güncelle',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Tarife güncellendi' } },
        },
      },
      '/api/admin/kuponlar': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Promosyon kupon kodlarını listele',
          responses: { 200: { description: 'Kupon listesi' } },
        },
        post: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Yeni promosyon kupon kodu oluştur',
          responses: { 201: { description: 'Kupon oluşturuldu' } },
        },
      },
      '/api/admin/kuponlar/{id}': {
        patch: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Kupon kodunu aktifleştir veya pasifleştir',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Kupon güncellendi' } },
        },
      },
      '/api/admin/kullanicilar': {
        get: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Kayıtlı kullanıcıları bakiye ve durum bilgileriyle listele',
          responses: { 200: { description: 'Kullanıcı listesi' } },
        },
      },
      '/api/admin/kullanicilar/{id}': {
        patch: {
          tags: ['Admin'],
          security: [{ bearerAuth: [] }],
          summary: 'Kullanıcı hesabını askıya al/aktifleştir veya rolünü değiştir',
          parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'integer' } }],
          responses: { 200: { description: 'Kullanıcı güncellendi' } },
        },
      },
    },
  };
}

function renderSwaggerHtml() {
  return `<!DOCTYPE html>
<html lang="tr">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>DriveKeep API Dokümantasyonu (Admin)</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui.css">
  <style>
    body { margin: 0; background: #f8fafc; color: #0f172a; font-family: system-ui, -apple-system, sans-serif; }
    .topbar { display: none; }
    .dk-guard {
      max-width: 460px;
      margin: 96px auto;
      padding: 28px 30px;
      background: #ffffff;
      border: 1px solid #e2e8f0;
      border-radius: 16px;
      box-shadow: 0 12px 32px rgba(15, 23, 42, 0.06);
      text-align: center;
    }
    .dk-guard h1 { font-size: 1.15rem; margin: 0 0 10px; }
    .dk-guard p { font-size: 0.9rem; color: #475569; margin: 0 0 20px; line-height: 1.5; }
    .dk-guard a {
      display: inline-block;
      padding: 9px 18px;
      border-radius: 10px;
      background: #059669;
      color: #ffffff;
      text-decoration: none;
      font-weight: 600;
      font-size: 0.88rem;
    }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5.17.14/swagger-ui-bundle.js"></script>
  <script>
    window.onload = async function () {
      var container = document.getElementById('swagger-ui');
      var token = localStorage.getItem('drivekeep_token');

      function showDenied(title, msg) {
        container.innerHTML =
          '<div class="dk-guard">' +
            '<h1>' + title + '</h1>' +
            '<p>' + msg + '</p>' +
            '<a href="/">Ana Sayfaya Dön</a>' +
          '</div>';
      }

      if (!token) {
        showDenied('Yetkisiz Erişim (401)', 'API dokümantasyonu yalnızca giriş yapmış Admin (Operatör) hesapları tarafından görüntülenebilir.');
        return;
      }

      try {
        var res = await fetch('/api/openapi.json', {
          headers: { Authorization: 'Bearer ' + token },
        });
        if (!res.ok) {
          showDenied('Erişim Engellendi (' + res.status + ')', 'Bu sayfa yalnızca Admin rolüne sahip yetkili operatörlere açıktır.');
          return;
        }
        var spec = await res.json();
        window.SwaggerUIBundle({
          spec: spec,
          dom_id: '#swagger-ui',
          deepLinking: true,
          persistAuthorization: true,
          requestInterceptor: function (req) {
            if (!req.headers.Authorization) {
              req.headers.Authorization = 'Bearer ' + token;
            }
            return req;
          },
        });
      } catch {
        showDenied('Bağlantı Hatası', 'OpenAPI şeması yüklenirken sunucuya ulaşılamadı.');
      }
    };
  </script>
</body>
</html>`;
}

module.exports = {
  buildOpenApiSpec,
  renderSwaggerHtml,
};
