# Masiva Labs (`masivalabs`)

**Ajanlarınız aynı projede birbirinden habersiz çalışıp vizyondan sapmasın.**

<!-- Demo GIF placeholder -->
![Masiva Labs Demo](docs/demo.gif)

Masiva Labs, yerel olarak çalışan (`127.0.0.1`) bir **çoklu yapay zeka ajan koordinasyon çalışma alanı ve MCP sunucusudur**. IDE içindeki ajanlarınızı (Claude Code, Cursor, Antigravity) ile CLI/API/yerel modelleri (Codex CLI, Gemini CLI, Ollama vb.) tek bir proje hafızası, dosya kilidi (`lock_file`) ve canlı pano altında birleştirir.

## 3 Adımda Hızlı Başlangıç

```bash
# 1. Tek komutla mevcut projenizde başlatın (gerekirse .synergy/ otomatik kurulur)
npx masivalabs

# 2. Kurulum yapmadan simüle çoklu-ajan demosunu izleyin
npx masivalabs --demo

# 3. Sunucu, ajan bağlantıları, zaman aşımı ve kural dosyalarını kontrol edin
npx masivalabs doctor
```

> Yerel geliştirme için depoda `npm install && npm run build` çalıştırıp `npx masivalabs` veya `node dist/cli/index.js` kullanabilirsiniz.

## Ajan Bağlantı Notları

Panodaki **Bağla** akışı veya `npx masivalabs init` çıktısı aşağıdaki yapılandırmaları mevcut diğer MCP sunucularınızı silmeden güvenli biçimde birleştirir:

- **Claude Code:** Proje kökünde `.mcp.json` kullanır veya `claude mcp add synergy -e SYNERGY_AGENT=claude-code -- npx -y masivalabs serve --root "<proje>"` komutuyla bağlanır. Push bildirimleri için `--dangerously-load-development-channels server:synergy`, kapalıysa `masivalabs hook-inbox` (pull fallback) devrededir.
- **Codex CLI:** `~/.codex/config.toml` içine `[mcp_servers.synergy]` bloğunu (`SYNERGY_AGENT = "codex"`, `startup_timeout_sec = 60`) ekler.
- **Gemini CLI:** `~/.gemini/settings.json` içindeki `mcpServers.synergy` girdisiyle `SYNERGY_AGENT: "gemini"` olarak bağlanır.
- **Cursor:** Proje kökündeki `.cursor/mcp.json` içine `mcpServers.synergy` (`SYNERGY_AGENT: "cursor"`) ekler.
- **Antigravity:** `~/.gemini/antigravity/mcp_config.json` içine `mcpServers.synergy` (`SYNERGY_AGENT: "antigravity"`) ekler.
- **Ollama (Yerel Model):** API anahtarı olmadan çalışır (`http://127.0.0.1:11434`). Önerilen model örneği: `ollama pull qwen2.5-coder:3b`.

## Mimari Genel Bakış

```text
  IDE / CLI Ajanları (MCP stdio & HTTP /mcp)
        │
        ▼
  Masiva Labs Sunucusu (127.0.0.1)
   ├── SQLite (.synergy/synergy.db)  ── Olay akışı, dosya kilitleri, onaylar, diff'ler
   ├── VISION.md & .synergy/DECISIONS.md ── Proje vizyonu ve onaylı karar kayıtları
   ├── Synergy.md & .synergy/chat/   ── Sunucu tarafından senkronize edilen ortak hafıza + günlük arşiv
   └── DispatcherGuard               ── Eşzamanlı süreç sınırı, döngü koruması ve Pause all
```

- **SQLite (`.synergy/synergy.db`):** Olay akışı (`events`), ajan durumları (`agents`), dosya kilitleri (`locks`), komut/onay kuyrukları (`commands`, `approvals`) ve diff kayıtlarını tutar.
- **`Synergy.md`:** Sunucunun otomatik ürettiği salt okunur özet dosyasıdır; eski mesajları özetleyip `.synergy/chat/<tarih>.md` altına arşivler ve `[UNTRUSTED_FEED_DATA]` sınırı ile gizli bilgi maskelemesi (`maskSecrets`) uygular.
- **`VISION.md`:** Projenin temel hedefi, tarz ilkeleri ve yapılmayacakları içerir; ajan bağlamına kompakt biçimde enjekte edilir.
- **`DispatcherGuard`:** Headless CLI/ajan uyandırmalarında eşzamanlı çalışma sınırı (`maxConcurrent`), ajanlar arası döngü koruması (`maxChainDepth`) ve acil durdurma (`Pause all`) sağlar.
- **MCP (stdio + Streamable HTTP):** `masivalabs serve` ile stdio üzerinden, dashboard çalışırken `/mcp` uç noktasından Bearer/token doğrulamalı HTTP MCP olarak hizmet verir.

## Talimat Tabanlı Yönetişim Hakkında Dürüst Not

`SYNERGY_RULES.md`, `VISION.md`, `DECISIONS.md` ve `Synergy.md` dosyaları **talimat tabanlı rehberdir**; ajanların birbirinden habersiz dosya ezmesini ve vizyondan sapmasını azaltır ancak harici istemcilerin kendi çalışma zamanı üzerinde mutlak bir zorlama garantisi vermez. Hassas işlemler için onay kapıları (`request_approval`), dosya kilitleri (`lock_file`) ve güvenli varsayılan `read_only` CLI profili birlikte kullanılmalıdır.

## Scripts

```bash
npm run lint   # tsc --noEmit
npm run build  # tsup
npm test       # vitest run
```
