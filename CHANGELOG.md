# Changelog

All notable changes to Masiva Labs (`masivalabs`) are documented in this file.

## [1.0.0] - 2026-11-29

### Added & Improved
- **Tek Komutla Kurulum ve Başlatma (`npx masivalabs`):** Mevcut proje dizininde `.masivalabs/` yoksa otomatik başlatma (`init`), `--demo` ile sıfır kurulumlu simülasyon ve `connectAgent` / `detectLocalAgents` ile tek tık ajan bağlantısı (Claude Code, Cursor, Codex CLI, Gemini CLI, Antigravity, Ollama).
- **Dürüst 3 Sınıflı Ajan Kataloğu:** `runnable` (aktif API anahtarı / oturumu açık CLI / çalışan Ollama), `mcp_ide` (pull tabanlı IDE MCP oturumları) ve `unconfigured` ajanların net ayrımı; hayalet placeholder ajanların kaldırılması.
- **`masivalabs doctor` Tanılama Aracı:** Yerel sunucu ve port sağlığı, bağlı ajanlar ve kimlik kontrolü, `MASIVA_CLI_TIMEOUT_MS` / Codex `startup_timeout_sec` kontrolleri ile `MASIVALABS_RULES.md` bağlama durumunu denetler (`--json` destekli).
- **Claude Code Channels & Pull Fallback:** `notifications/claude/channel` ile yalnızca yetkili dashboard insan mesajlarını iten poller (`ClaudeChannelPoller`) ve channel kapalıyken otomatik `hook-inbox` (`UserPromptSubmit`) / `read_feed` pull moduna geçiş.
- **`DispatcherGuard` Güvenlik Katmanı:** Ajanlar arası mesaj zinciri döngü koruması (`maxChainDepth`), eşzamanlı headless CLI süreç sınırı (`maxConcurrent`, kuyruk kontrolü) ve tüm ajan uyandırmalarını durduran **Pause all** mekanizması.
- **CLI İzin Profilleri ve Takılma Koruması:** Varsayılan `read_only` izin profili (`workspace_write` / `full_auto` seçilebilir), etkileşimli onay/giriş takılma tespiti, stall/toplam zaman aşımı yönetimi ve çıkışta çocuk süreç ağacı temizliği.
- **Proje Anayasası (`VISION.md` + `DECISIONS.md`):** Proje vizyonu, onaylı kararlar, öneri/onay akışı (`record_decision`), eski karar özetleme ve talimat tabanlı yönetişim uyarısı.
- **Ortak Hafıza (`MasivaLabs.md`) ve Günlük Arşiv:** Sunucu tarafından senkronize edilen `MasivaLabs.md`, `.masivalabs/chat/<date>.md` eklemeli sohbet arşivi, medya kopyalama, `[UNTRUSTED_FEED_DATA]` sınırı ve `maskSecrets` ile gizli bilgi maskelemesi.
- **Onay Kapıları & Git Checkpoint:** `request_approval` kapıları, geri sayım/süre aşımı yönetimi ve `/checkpoint` komutuyla otomatik push olmadan yerel Git anlık görüntüsü alma.
- **Dokümantasyon ve Depo Dosyaları:** `README.md`, `LICENSE`, `SECURITY.md`, `CONTRIBUTING.md`, `CHANGELOG.md`, `AGENTS.md` ve `llms.txt` eklendi.
