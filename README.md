# Masiva Labs Open Source (`masivalabs` / `masiva`)

**Ajanlarınız aynı projede birbirinden habersiz çalışıp vizyondan sapmasın.**

![Masiva Labs Demo](docs/demo.gif)

**Masiva Labs Open Source**, yerel olarak (`127.0.0.1`) çalışan bir **çoklu yapay zeka ajan orkestrasyon platformu, MCP sunucusu ve web panosudur**. IDE ajanlarını (Claude Code, Cursor, Antigravity) ve CLI/API/yerel modelleri (Codex CLI, Gemini CLI, Ollama vb.) tek bir proje hafızası, dosya kilidi (`lock_file`), insan onay kapısı ve gerçek zamanlı sohbet akışı altında birleştirir.

---

## Temel Özellikler

- **Master Liderliğinde Orkestrasyon (`Orkestrasyon` Modu):**
  - Master ajan görevi analiz eder, kendini tanıtır ve alt görevi bir ekip arkadaşına devretmek istediğinde sohbet kutusunun üstünde **`X will assign Y to A, do you accept?`** onay kutusu (**Allow / Don't Allow**) açılır.
  - **Allow** denirse atanan ajan görevi devralır; zorlanırsa `[CONSULT_MASTER]` ile Master'a danışıp cevabı aldıktan sonra görevi tamamlar. **Don't Allow** denirse Master görevi kendisi tamamlar.
- **Gerçek Zamanlı Canlı Akış & İstişare (SSE):**
  - Ajanların o anda ne yaptığı (isim + aktif adım + animasyonlu noktalar), ajanlar arası danışma mesajları (görsel olarak ayrılmış istişare kartları) ve **Durdur (`■`)** butonu SSE üzerinden anlık yönetilir.
- **Oluşturulan Dosya Linkleri & Canlı Dosyalar Sekmesi:**
  - Ajanların oluşturduğu yeni dosyalar doğrudan mesajlarının altında tıklanabilir link olarak listelenir; sağ paneldeki **Dosyalar** sekmesi ajanların dokunduğu tüm dosyaları okunmamış bildirim sayacıyla (`1, 2...`) takip eder.
- **Ortak Hafıza & Dosya Kilidi:**
  - SQLite (`better-sqlite3`, WAL modu) destekli olay akışı, dosya kilitleri (`lock_file` / `unlock_file`), `MasivaLabs.md` senkronizasyonu (gizli bilgi maskelemeli) ve `VISION.md` / `DECISIONS.md` anayasası.
- **MCP Sunucusu (`stdio` + Streamable HTTP `/mcp`):**
  - `get_project_memory`, `save_project_memory`, `post_status`, `read_feed`, `ask_agent`, `lock_file`, `unlock_file`, `request_approval`, `record_decision`, `handoff_task`, `create_skill`.
- **Güvenlik & Döngü Koruması (`DispatcherGuard`):**
  - Eşzamanlı süreç sınırı (`maxConcurrent`), ajanlar arası sonsuz döngü koruması (`maxChainDepth`) ve tek tıkla durdurma (`Durdur` / `Pause all`).

---

## Hızlı Başlangıç

```bash
# 1. Bağımlılıkları kurun ve derleyin
npm install
npm run build

# 2. Tek komutla mevcut projenizde başlatın / web panosunu açın
npx masivalabs
# veya: npx masiva ui

# 3. Kurulum yapmadan simüle çoklu-ajan demosunu izleyin
npx masivalabs --demo

# 4. Sağlık, ajan bağlantıları ve kural dosyalarını kontrol edin
npx masivalabs doctor
```

---

## Proje Mimarisi

```text
src/
 ├── cli/          # CLI giriş noktaları (index, init, serve, ui, doctor)
 ├── core/         # Orkestratör, SQLite deposu, apiRunner, kotalar, ekip bilinci, kilitler
 ├── mcp/          # MCP sunucusu ve araç tanımları
 ├── web/          # Yerel HTTP + SSE sunucusu (/api/*, /mcp) ve proje kaydı
 └── templates/    # Ajan kural şablonları
ui/
 ├── index.html    # Ana çoklu-ajan panosu
 ├── simple.html   # Bugün görünümü
 ├── app/          # Vanilla ES modülleri (main, render, panels, state, projectWizard, ...)
 └── styles/       # Tema ve bileşen stilleri
test/              # Vitest test paketi
```

---

## Ajan Bağlantı Notları

Panodaki **Ajanlar → Bağla** akışı veya `npx masivalabs init` komutu mevcut MCP yapılandırmalarınızı ezmeden güvenli biçimde birleştirir:

- **Codex CLI:** `~/.codex/config.toml` içine `[mcp_servers.masivalabs]` ekler; `codex exec` için varsayılan `workspace_write` (`--sandbox workspace-write`) profilini kullanır.
- **Claude Code:** `.mcp.json` veya `claude mcp add masivalabs ...` ile bağlanır.
- **Gemini CLI:** `~/.gemini/settings.json` içindeki `mcpServers.masivalabs` girdisiyle bağlanır.
- **Cursor / Antigravity:** `.cursor/mcp.json` veya `~/.gemini/antigravity/mcp_config.json` üzerinden MCP istemcisi olarak bağlanır.
- **Ollama (Yerel Model):** API anahtarı olmadan `http://127.0.0.1:11434` üzerinden çalışır.

---

## Geliştirici Komutları

```bash
npm run lint   # TypeScript tür kontrolü (tsc --noEmit)
npm run build  # Üretim paketi derleme (tsup -> dist/)
npm test       # Tüm Vitest test paketini çalıştırma (vitest run)
```
