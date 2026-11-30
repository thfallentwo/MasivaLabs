import { normalizeAgent } from './agents';
import { readHandoffPackets } from './handoffPacket';
import { readIdeHandoffTurns } from './ideHandoff';
import { readProjectMissions } from './projectMissions';

/**
 * Build a compact MasivaLabs team-awareness header injected across MCP, CLI, and API agents
 * so every agent always knows it works in MasivaLabs with teammates and a locked Master.
 */
export function buildTeamAwarenessPrompt(root: string, currentAgentRaw: string, missionId?: string): string {
  const currentAgent = normalizeAgent(String(currentAgentRaw ?? '').trim()) || 'agent';
  const missions = readProjectMissions(root);
  const mission = (missionId ? missions.find((m) => m.id === missionId) : undefined) ?? missions[0];

  const baseLines = [
    '[MASIVALABS EKİP BİLİNCİ]',
    'MasivaLabs Durumu: AÇIK (Gerçek zamanlı danışma ve işbirliği ortamı aktif).',
    'Sen MasivaLabs çoklu-ajan çalışma alanındasın. Tek başına değilsin; diğer ekip elemanlarıyla `@ajan` / `ask_agent` / `handoff_task` / Teslim Kartı üzerinden iletişim kurabilirsin.',
    'Sıfır-Token Gerçek Zamanlı Görünürlük: Tüm görevler, sohbet geçmişi, paylaşılan görseller ve dosyalar sunucu tarafından anlık güncellenir (`MasivaLabs.md`, `.masivalabs/chat/`, `.masivalabs/uploads/`, `get_project_memory`, `read_feed`).',
  ];

  if (!mission) {
    return baseLines.join('\n');
  }

  const roleSummary = mission.roles
    .filter((r) => Boolean(r.agent))
    .map((r) => `${r.name}:${r.agent}`)
    .join(', ');

  baseLines.push(`Aktif Proje: ${mission.name}${mission.masterAgent ? ` | Master: ${mission.masterAgent} (değiştirilemez/devre dışı bırakılamaz)` : ''}`);
  if (roleSummary) {
    baseLines.push(`Ekip & Roller: ${roleSummary}`);
  }

  if (mission.masterAgent && currentAgent === normalizeAgent(mission.masterAgent)) {
    const packets = readHandoffPackets(root, mission.id);
    const latestByAgent = new Map<string, string>();
    for (const p of packets) {
      latestByAgent.set(p.fromAgent, `${p.whatChanged}${p.files.length ? ` [${p.files.join(', ')}]` : ''}`);
    }
    const ideTurns = readIdeHandoffTurns(root, mission.id).filter(
      (t) => t.status === 'waiting' || t.status === 'timed_out',
    );

    baseLines.push('[MASTER KOORDİNASYON GÖRÜNÜMÜ]');
    baseLines.push('Bu projenin Master ajanı sensin: her oturum ve yanıt başında kendini projenin Master koordinatörü olarak tanıt.');
    baseLines.push('Başka bir ajanı göreve dahil etmek/atamak istediğinde önce `request_approval` ile kullanıcıdan izin al (örn. `X will assign Y to A`). Kullanıcı `Allow` (APPROVAL_APPROVED) derse atamayı yap; `Don\'t Allow` (APPROVAL_DENIED) derse görevi kendin yapmaya çalış.');
    if (latestByAgent.size) {
      const updates = [...latestByAgent.entries()].map(([ag, sum]) => `${ag}: ${sum}`).join(' | ');
      baseLines.push(`Ekip Son Teslimleri: ${updates.slice(0, 600)}`);
    }
    if (ideTurns.length) {
      const waitingStr = ideTurns
        .map((t) => `${t.targetAgent}${t.targetRole ? `(${t.targetRole})` : ''}=${t.status}`)
        .join(', ');
      baseLines.push(`Bekleyen IDE Devirleri: ${waitingStr}`);
    }
  } else if (mission.masterAgent) {
    baseLines.push(
      `Danışma Kuralı: Verilen görev çok zor veya belirsizse tek başına zorlanma; Master ajana (${mission.masterAgent}) \`@${mission.masterAgent}\` veya \`ask_agent\` ile danış.`,
    );
  }

  return baseLines.join('\n');
}
