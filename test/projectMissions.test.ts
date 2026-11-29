import fs from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import {
  deleteProjectMission,
  projectMissionsPath,
  readProjectMissions,
  upsertProjectMission,
} from '../src/core/projectMissions';
import { MasivaLabs } from '../src/core/service';
import { openDb } from '../src/core/store';
import { startUiServer, type UiServer } from '../src/web/httpServer';
import { findUiDir } from '../src/web/uiDir';
import { tmpRoot } from './helpers';

let srv: UiServer | undefined;
afterEach(async () => {
  await srv?.close();
  srv = undefined;
});

describe('Autonomy Stage 1: project missions server persistence', () => {
  it('persists, updates, and deletes project missions in .masivalabs/project-missions.json', () => {
    const root = tmpRoot();
    const saved = upsertProjectMission(root, {
      id: 'grp-1',
      name: 'Checkout Engine',
      description: 'Build autonomous checkout flow',
      iconType: 'lucide',
      iconValue: 'rocket',
      color: '#67b8ff',
      environmentType: 'remote',
      environmentRef: { label: 'main', value: root },
      agents: ['codex', 'antigravity'],
      roles: [
        { id: 'master', name: 'Master', description: 'Coordinate', agent: 'antigravity', fixed: true },
        { id: 'design', name: 'Design', description: 'UI', agent: 'codex', fixed: true },
      ],
      chatIds: [1],
    });

    expect(saved.id).toBe('grp-1');
    expect(fs.existsSync(projectMissionsPath(root))).toBe(true);

    const list = readProjectMissions(root);
    expect(list).toHaveLength(1);
    expect(list[0].roles).toHaveLength(2);
    expect(list[0].agents).toEqual(['codex', 'antigravity']);

    expect(deleteProjectMission(root, 'grp-1')).toBe(true);
    expect(readProjectMissions(root)).toHaveLength(0);
  });

  it('exposes GET/POST /api/projects/missions and /api/projects/missions/delete', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');

    const h = { 'Content-Type': 'application/json', 'x-masivalabs-token': srv.token };
    const postRes = await fetch(`${base}/api/projects/missions`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({
        id: 'grp-http-1',
        name: 'Autonomous API',
        description: 'Stage 1 test',
        iconType: 'lucide',
        iconValue: 'cpu',
        color: '#8b7dff',
        environmentType: 'computer',
        environmentRef: { label: '2 files', value: 'src.zip', files: ['src.zip'] },
        agents: ['codex', 'gemini'],
        roles: [{ id: 'master', name: 'Master', description: 'Lead', agent: 'codex', fixed: true }],
        chatIds: [3],
      }),
    });
    expect(postRes.status).toBe(200);
    const postBody = (await postRes.json()) as { mission: { id: string }; missions: Array<{ id: string }> };
    expect(postBody.mission.id).toBe('grp-http-1');
    expect(postBody.missions).toHaveLength(1);

    const getRes = await fetch(`${base}/api/projects/missions`);
    expect(getRes.status).toBe(200);
    const getBody = (await getRes.json()) as { missions: Array<{ id: string; name: string }> };
    expect(getBody.missions[0].name).toBe('Autonomous API');

    const delRes = await fetch(`${base}/api/projects/missions/delete`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify({ id: 'grp-http-1' }),
    });
    expect(delRes.status).toBe(200);
    const delBody = (await delRes.json()) as { deleted: boolean; missions: unknown[] };
    expect(delBody.deleted).toBe(true);
    expect(delBody.missions).toHaveLength(0);
  });

  it('serves hidden #mission-strip-host on "/" and serves /app/missionStrip.js cleanly', async () => {
    const svc = new MasivaLabs(openDb(':memory:'), { root: tmpRoot() });
    srv = await startUiServer(svc, { port: 0, uiDir: findUiDir(), pollMs: 40, observe: false });
    const base = srv.url.replace(/\/$/, '');

    const htmlRes = await fetch(`${base}/`);
    expect(htmlRes.status).toBe(200);
    const html = await htmlRes.text();
    expect(html).toContain('id="mission-strip-host"');
    expect(html).toContain('id="btn-create-project-wizard"');

    const jsRes = await fetch(`${base}/app/missionStrip.js`);
    expect(jsRes.status).toBe(200);
    const js = await jsRes.text();
    expect(js).toContain('renderMissionStrip');
  });
});
