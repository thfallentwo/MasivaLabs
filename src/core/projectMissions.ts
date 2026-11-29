import fs from 'node:fs';
import path from 'node:path';
import { normalizeAgent } from './agents';
import { MASIVALABS_DIR } from './paths';

export interface ProjectMissionRole {
  id: string;
  name: string;
  description: string;
  agent: string;
  fixed: boolean;
}

export interface ProjectMissionEnvironmentRef {
  label: string;
  value: string;
  files?: string[];
}

export interface ProjectMission {
  id: string;
  name: string;
  description: string;
  iconType: 'lucide' | 'image' | 'none' | 'emoji';
  iconValue: string;
  color: string;
  environmentType: 'remote' | 'computer';
  environmentRef: ProjectMissionEnvironmentRef | null;
  masterAgent: string;
  agents: string[];
  roles: ProjectMissionRole[];
  chatIds: number[];
  createdAt: number;
  updatedAt: number;
}

export function projectMissionsPath(root: string): string {
  return path.join(root, MASIVALABS_DIR, 'project-missions.json');
}

function sanitizeRole(raw: unknown): ProjectMissionRole | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const name = String(r.name ?? '').trim().slice(0, 60);
  if (!name) return null;
  return {
    id: String(r.id ?? name.toLowerCase().replace(/\s+/g, '-')).slice(0, 60),
    name,
    description: String(r.description ?? '').trim().slice(0, 300),
    agent: String(r.agent ?? '').trim().slice(0, 60),
    fixed: Boolean(r.fixed),
  };
}

function sanitizeMission(raw: unknown): ProjectMission | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  const id = String(m.id ?? '').trim().slice(0, 80);
  const name = String(m.name ?? '').trim().slice(0, 60);
  if (!id || !name) return null;

  const iconTypeRaw = String(m.iconType ?? 'lucide');
  const iconType: ProjectMission['iconType'] =
    iconTypeRaw === 'image' || iconTypeRaw === 'none' || iconTypeRaw === 'emoji' ? iconTypeRaw : 'lucide';

  const envType: ProjectMission['environmentType'] = m.environmentType === 'computer' ? 'computer' : 'remote';
  let environmentRef: ProjectMissionEnvironmentRef | null = null;
  if (m.environmentRef && typeof m.environmentRef === 'object') {
    const er = m.environmentRef as Record<string, unknown>;
    environmentRef = {
      label: String(er.label ?? '').slice(0, 200),
      value: String(er.value ?? '').slice(0, 500),
      files: Array.isArray(er.files) ? er.files.map((x) => String(x).slice(0, 200)).slice(0, 50) : undefined,
    };
  }

  const agents = Array.isArray(m.agents)
    ? [...new Set(m.agents.map((x) => normalizeAgent(String(x).trim())).filter(Boolean))].slice(0, 20)
    : [];
  const roles = Array.isArray(m.roles)
    ? m.roles.map(sanitizeRole).filter((r): r is ProjectMissionRole => r !== null).slice(0, 30)
    : [];
  const masterRole = roles.find((r) => r.id === 'master' || r.name.toLowerCase() === 'master');
  const rawMaster = m.masterAgent ? normalizeAgent(String(m.masterAgent).trim()) : '';
  const masterAgent = rawMaster || (masterRole?.agent ? normalizeAgent(masterRole.agent) : '') || agents[0] || '';
  if (masterRole && masterAgent) masterRole.agent = masterAgent;
  if (masterAgent && !agents.includes(masterAgent)) agents.unshift(masterAgent);
  const chatIds = Array.isArray(m.chatIds)
    ? m.chatIds.map((x) => Number(x)).filter((n) => Number.isFinite(n))
    : [];

  const now = Date.now();
  return {
    id,
    name,
    description: String(m.description ?? '').trim().slice(0, 400),
    iconType,
    iconValue: String(m.iconValue ?? '').slice(0, 500_000),
    color: String(m.color ?? '').slice(0, 32),
    environmentType: envType,
    environmentRef,
    masterAgent,
    agents,
    roles,
    chatIds,
    createdAt: Number(m.createdAt) > 0 ? Number(m.createdAt) : now,
    updatedAt: now,
  };
}

/** Read all persisted project missions from `.masivalabs/project-missions.json`. */
export function readProjectMissions(root: string): ProjectMission[] {
  const file = projectMissionsPath(root);
  try {
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (!Array.isArray(parsed)) return [];
    return parsed.map(sanitizeMission).filter((m): m is ProjectMission => m !== null);
  } catch {
    return [];
  }
}

function writeProjectMissions(root: string, missions: ProjectMission[]): void {
  const file = projectMissionsPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(missions, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

/** Create or update a project mission by `id` without altering existing chat/orchestration state. */
export function upsertProjectMission(root: string, raw: unknown): ProjectMission {
  const mission = sanitizeMission(raw);
  if (!mission) throw new Error('invalid project mission payload (id and name required)');
  const list = readProjectMissions(root);
  const idx = list.findIndex((m) => m.id === mission.id);
  if (idx >= 0) {
    mission.createdAt = list[idx].createdAt;
    list[idx] = mission;
  } else {
    list.unshift(mission);
  }
  writeProjectMissions(root, list.slice(0, 100));
  return mission;
}

/** Delete a persisted project mission by `id`. */
export function deleteProjectMission(root: string, id: string): boolean {
  const cleanId = String(id || '').trim();
  if (!cleanId) return false;
  const list = readProjectMissions(root);
  const next = list.filter((m) => m.id !== cleanId);
  if (next.length === list.length) return false;
  writeProjectMissions(root, next);
  return true;
}

/** Return true if `agentRaw` is the protected Master of any active project mission. */
export function isProtectedMasterAgent(root: string, agentRaw: string): boolean {
  const norm = normalizeAgent(String(agentRaw ?? '').trim());
  if (!norm) return false;
  return readProjectMissions(root).some((m) => normalizeAgent(m.masterAgent || '') === norm);
}

/** Transfer the locked Master role of `missionId` to another agent. */
export function transferProjectMaster(root: string, missionId: string, nextMasterRaw: string): ProjectMission {
  const cleanId = String(missionId || '').trim();
  const nextMaster = normalizeAgent(String(nextMasterRaw || '').trim());
  if (!cleanId || !nextMaster) throw new Error('missionId and masterAgent are required');

  const list = readProjectMissions(root);
  const idx = list.findIndex((m) => m.id === cleanId);
  if (idx < 0) throw new Error(`Project mission not found: ${cleanId}`);

  const cur = list[idx];
  const agents = cur.agents.includes(nextMaster) ? cur.agents : [nextMaster, ...cur.agents];
  const roles = cur.roles.map((r) =>
    r.id === 'master' || r.name.toLowerCase() === 'master' ? { ...r, agent: nextMaster } : r,
  );
  const updated: ProjectMission = {
    ...cur,
    masterAgent: nextMaster,
    agents,
    roles,
    updatedAt: Date.now(),
  };
  list[idx] = updated;
  writeProjectMissions(root, list);
  return updated;
}
