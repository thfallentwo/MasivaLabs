# Katkıda Bulunma Rehberi (Contributing)

Masiva Labs'a katkıda bulunmak istediğiniz için teşekkürler!

## Geliştirme Ortamı Kurulumu

```bash
git clone https://github.com/thfallentwo/MasivaLabs.git
cd MasivaLabs
npm install
npm run lint
npm run build
npm test
```

- Node.js `>= 20` gereklidir.
- TypeScript tür kontrolü için `npm run lint` (`tsc --noEmit`), derleme için `npm run build` (`tsup`), testler için `npm test` (`vitest run`) kullanın.

## Temel Kurallar

1. **Additive UI Kuralı:** Mevcut çalışan arayüz panellerini, kısayolları ve özellikleri bozmayın; yeni özellikleri mevcut düzenin üzerine eklemeli (additive) olarak inşa edin.
2. **Güvenlik ve Gizlilik:** Koda, testlere veya dokümanlara hiçbir zaman gerçek ya da örnek API anahtarı/token yazmayın.
3. **Test Kapsamı:** Yeni çekirdek modüller ve API uç noktaları için `test/` altında karşılık gelen Vitest testlerini ekleyin.
4. **Hafif Değişiklikler:** Görev kapsamı dışındaki dosyalarda gereksiz yeniden düzenleme yapmayın; `ui/`, `src/` ve `test/` uyumunu koruyun.

## Dal (Branch) ve Etiket (Tag) Akışı

- Özellik ve düzeltme çalışmalarını odaklanmış dallarda (ör. `feat/connect-wizard`, `fix/lock-sweep`) geliştirin.
- Pull request açmadan önce `npm run lint`, `npm test` ve `npm run build` adımlarının tamamının geçtiğinden emin olun.
- Sürüm etiketleri (`v1.0.0` vb.) yalnızca doğrulama tamamlandıktan ve `CHANGELOG.md` güncellendikten sonra oluşturulur.
