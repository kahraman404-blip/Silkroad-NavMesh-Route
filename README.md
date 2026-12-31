# Silkroad NavMesh Route

xSROMap tabanlı Silkroad Online haritasına NavMesh üzerinde gerçek rota hesaplama katmanı ekleme çalışmasıdır.

## Kaynaklar
- Harita arayüzü ve Leaflet katmanları: [JellyBitz/xSROMap](https://github.com/JellyBitz/xSROMap)
- NavMesh veri üreticisi: [kahraman404-blip/navmesh-retici](https://github.com/kahraman404-blip/navmesh-retici)

## NavMesh verisini yükleme
1. `navmesh-retici` ile JSON çıktısını üret.
2. Haritada soldaki **NavMesh klasörünü seç** alanından çıktı klasörünü seç. Klasörde `Index.json` ve `Regions/*.json` bulunmalıdır.
3. **Haritadan nokta seç** düğmesine basıp başlangıç ve hedef noktalarına tıkla.

Rota hesaplaması yalnız JSON içindeki yönlü `walk` kenarlarını ve tanımlı `teleport` kenarlarını kullanır. Bağlantı olmayan alanlar arasında düz çizgi uydurmaz. Farklı katman/bölgelerdeki rota parçaları ayrı çizilir.

## Önemli
Bu ilk entegrasyon aşamasıdır. Rota doğruluğu, yüklenen NavMesh verisinin kapsama alanına ve teleport bağlantılarına bağlıdır. Eksik/bağlantısız NavMesh bölgeleri rota bulunamamasına neden olabilir.
