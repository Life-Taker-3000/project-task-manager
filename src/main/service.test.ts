import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  access,
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WORKSPACE_SCHEMA_VERSION,
  type AiTool,
  type Task,
  type ToolSetupRequest,
  type Workspace,
} from '../shared/model';
import { buildExportPlan, localFileTimestamp } from '../shared/exportPlan';
import {
  PROJECT_PROTOCOL_NAME,
  parseProjectRecordMarkdown,
} from '../shared/projectProtocol';
import { PROJECT_RULES_VERSION } from '../shared/toolSetup';
import type { ToolSetupConfirmationRecord } from '../shared/projectProtocol';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  clipboard: { writeText: vi.fn() },
  dialog: {},
  shell: {},
}));

import { clipboard } from 'electron';
import { AppService } from './service';
import {
  createDemoWorkspace,
  DEMO_BATCH_IDS,
  DEMO_MERGE_PROPOSAL_ID,
  DEMO_PORTFOLIO_ID,
  DEMO_TASK_IDS,
} from './demo';
import {
  taskContentFingerprint,
  taskDeliveryIdentity,
} from '../shared/taskIdentity';
import {
  defaultDeliveryExclusionReason,
  taskRecordState,
} from '../shared/taskRecordState';
import { isTaskValidForExport } from '../shared/core';
import { WorkspaceStore } from './store';
import { WorkspaceLocationManager } from './dataDirectory';
import type { AcceptanceIsolation } from './acceptanceIsolation';
import type { SyncAdapter } from './adapters';

const directories: string[] = [];

afterEach(async () => {
  vi.useRealTimers();
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

function runProjectScript(
  scriptPath: string,
  cwd: string,
  input: unknown,
): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve(JSON.parse(stdout) as Record<string, unknown>);
      else reject(new Error(stderr || `Project writer exited with ${code}`));
    });
    child.stdin.end(JSON.stringify(input));
  });
}

function emptyWorkspace(): Workspace {
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    kind: 'real',
    projects: [
      {
        id: 'project_a',
        name: '项目甲',
        path: os.tmpdir(),
        accessStatus: '已登记',
        source: 'manual',
        createdAt: new Date().toISOString(),
        deployment: {
          projectRegistration: '完成',
          rules: '未接入',
          tools: '未接入',
          firstSync: '未同步',
        },
      },
      {
        id: 'project_b',
        name: '项目乙',
        path: os.tmpdir(),
        accessStatus: '已登记',
        source: 'manual',
        createdAt: new Date().toISOString(),
        deployment: {
          projectRegistration: '完成',
          rules: '未接入',
          tools: '未接入',
          firstSync: '未同步',
        },
      },
    ],
    conversations: [],
    tasks: [],
    sourceOccurrences: [],
    requirements: [],
    featureModules: [],
    proposals: [],
    operationLogs: [],
    analysisRuns: [],
    syncRuns: [],
    exports: [],
    settings: { defaultExportDirectory: os.tmpdir() },
  };
}

describe('明确选择工作区', () => {
  it('接回历史工作区保留原记录且不自动同步，空白选择从零开始', async () => {
    const appData = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-locations-'));
    const profile = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-profile-'));
    const blank = await mkdtemp(
      path.join(os.tmpdir(), 'xuzhou-new-workspace-'),
    );
    directories.push(appData, profile, blank);
    const legacy = path.join(appData, '序舟 AI项目管理');
    await mkdir(legacy);
    const original = emptyWorkspace();
    const originalStore = new WorkspaceStore(legacy, 'C:\\Downloads', false);
    await originalStore.save('real', original);
    const originalBytes = await readFile(
      path.join(legacy, 'real-workspace.json'),
      'utf8',
    );
    const fetch = vi.fn(async () => ({
      conversations: [],
      tasks: [],
      detail: '测试来源',
    }));
    const service = new AppService(
      new WorkspaceStore(profile, 'C:\\Downloads', false),
      {
        workspaceLocations: new WorkspaceLocationManager(appData, profile),
        codexSource: {
          id: 'test',
          name: 'test',
          capabilities: {
            rules: false,
            taskReturn: false,
            sessionDiscovery: false,
            historyImport: false,
            activeAnalysis: false,
          },
          fetch,
        },
      },
    );

    const initial = await service.load('real');
    expect(initial.ok && initial.data!.projects).toHaveLength(0);
    const locations = await service.workspaceLocations();
    expect(locations.ok && locations.data!.legacy[0].path).toBe(legacy);
    const restored = await service.selectWorkspace(legacy, 'existing');
    expect(restored.ok && restored.data!.projects).toEqual(original.projects);
    expect(restored.ok && restored.data!.tasks).toEqual(original.tasks);
    expect(restored.ok && restored.data!.exports).toEqual(original.exports);
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await readFile(path.join(legacy, 'real-workspace.json'), 'utf8'),
    ).toBe(originalBytes);

    const switched = await service.selectWorkspace(blank, 'blank');
    expect(switched.ok && switched.data!.projects).toHaveLength(0);
    expect(switched.ok && switched.data!.tasks).toHaveLength(0);
    expect(switched.ok && switched.data!.syncRuns).toHaveLength(0);
    expect(fetch).not.toHaveBeenCalled();
    expect(
      await readFile(path.join(legacy, 'real-workspace.json'), 'utf8'),
    ).toBe(originalBytes);
    const current = await service.workspaceLocations();
    expect(current.ok && current.data!.currentDirectory).toBe(
      path.resolve(blank),
    );
  });

  it('验收校验失败时同步在读取来源和写入前停止', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-guard-'));
    directories.push(directory);
    const store = new WorkspaceStore(directory, os.tmpdir(), false);
    const workspace = emptyWorkspace();
    await store.save('real', workspace);
    const file = path.join(directory, 'real-workspace.json');
    const before = await readFile(file, 'utf8');
    const fetch = vi.fn(async () => ({
      conversations: [],
      tasks: [],
      detail: '测试来源',
    }));
    const acceptance = {
      assertWorkspace: () => {
        throw new Error('验收工作区指纹不匹配');
      },
      assertProjectPath: () => undefined,
      assertExportPath: () => undefined,
    } as unknown as AcceptanceIsolation;
    const service = new AppService(store, {
      acceptance,
      codexSource: {
        id: 'test',
        name: 'test',
        capabilities: {
          rules: false,
          taskReturn: false,
          sessionDiscovery: false,
          historyImport: false,
          activeAnalysis: false,
        },
        fetch,
      },
    });

    const result = await service.sync('real', undefined, 'startup');
    expect(result.ok).toBe(false);
    expect(result.ok ? '' : result.error).toContain('指纹不匹配');
    expect(fetch).not.toHaveBeenCalled();
    expect(await readFile(file, 'utf8')).toBe(before);
  });
});

describe('桌面文本复制', () => {
  it('通过主进程复制有效文本并拒绝空内容', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-copy-'));
    directories.push(directory);
    const service = new AppService(new WorkspaceStore(directory, os.tmpdir()));
    const writeText = vi.mocked(clipboard.writeText);
    writeText.mockClear();

    await expect(service.copyText('讨论提示正文')).resolves.toEqual({
      ok: true,
      data: { copied: true },
    });
    expect(writeText).toHaveBeenCalledWith('讨论提示正文');

    await expect(service.copyText('   ')).resolves.toMatchObject({
      ok: false,
      error: '没有可复制的内容',
    });
    expect(writeText).toHaveBeenCalledTimes(1);
  });
});

describe('手动导入去重', () => {
  it('同一来源标识只在当前项目内去重', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-service-'));
    directories.push(directory);
    const store = new WorkspaceStore(directory, os.tmpdir());
    const service = new AppService(store);
    const workspace = emptyWorkspace();
    await store.save('real', workspace);

    const input = {
      conversationTitle: '手动导入',
      sourceTool: '手动导入' as const,
      sourceRecordId: 'shared-source-id',
      markdown: '## 任务甲\n\n正文甲\n\n## 任务乙\n\n正文乙',
    };
    for (const projectId of ['project_a', 'project_b', 'project_b']) {
      const result = await service.importTasks('real', {
        ...input,
        projectId,
      });
      expect(result.ok).toBe(true);
    }

    const saved = await store.load('real');
    expect(
      saved.tasks.filter((task) => task.projectId === 'project_a'),
    ).toHaveLength(2);
    expect(
      saved.tasks.filter((task) => task.projectId === 'project_b'),
    ).toHaveLength(2);
  });
});

describe('待处理审批', () => {
  it('演示重新分析刷新来源版本，真实工作区不启动伪分析', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-decision-'));
    directories.push(directory);
    const store = new WorkspaceStore(directory, os.tmpdir());
    const service = new AppService(store);
    const demo = createDemoWorkspace(os.tmpdir());
    const task = demo.tasks.find((item) => item.id === DEMO_TASK_IDS[1])!;
    task.versions.push({
      id: 'version-2',
      version: 2,
      title: task.title,
      body: task.body,
      acceptance: task.acceptance,
      createdAt: new Date().toISOString(),
    });
    await store.save('demo', demo);

    const result = await service.decideProposal('demo', {
      proposalId: DEMO_MERGE_PROPOSAL_ID,
      action: '重新分析',
    });
    expect(result.ok).toBe(true);
    const proposal = result.data!.proposals.find(
      (item) => item.id === DEMO_MERGE_PROPOSAL_ID,
    )!;
    expect(proposal.status).toBe('待审批');
    expect(proposal.sourceVersions[DEMO_TASK_IDS[1]]).toBe(2);

    const real = emptyWorkspace();
    real.proposals.push({ ...proposal, isDemo: false });
    await store.save('real', real);
    const rejected = await service.decideProposal('real', {
      proposalId: proposal.id,
      action: '重新分析',
    });
    expect(rejected.ok).toBe(false);
    expect(rejected.error).toContain('真实 AI 分析未接入');
  });

  it('过期建议可以结束处理且不会应用正式记录', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-expired-'));
    directories.push(directory);
    const store = new WorkspaceStore(directory, os.tmpdir());
    const service = new AppService(store);
    const workspace = emptyWorkspace();
    const task = {
      id: 'task_a',
      projectId: 'project_a',
      conversationId: 'conversation_a',
      title: '任务',
      body: '正文',
      acceptance: ['验收'],
      dependencies: [],
      requirementIds: [],
      featureModuleIds: [],
      status: '待执行' as const,
      difficulty: {
        level: '简单' as const,
        source: '人工' as const,
        basis: '',
      },
      verification: { status: '未核实' as const, evidence: '' },
      versions: [
        {
          id: 'v1',
          version: 1,
          title: '任务',
          body: '正文',
          acceptance: ['验收'],
          createdAt: new Date().toISOString(),
        },
      ],
      sourceOccurrenceIds: [],
      archived: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    workspace.tasks.push(task);
    workspace.proposals.push({
      id: 'proposal_a',
      projectId: 'project_a',
      type: '重复',
      title: '重复建议',
      reason: '演示',
      evidence: [],
      impact: '无',
      diff: '无',
      sourceTaskIds: [task.id],
      sourceVersions: { [task.id]: 0 },
      requirementIds: [],
      featureModuleIds: [],
      status: '已过期',
      isDemo: false,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
    await store.save('real', workspace);

    const result = await service.decideProposal('real', {
      proposalId: 'proposal_a',
      action: '拒绝',
    });
    expect(result.ok).toBe(true);
    expect(result.data!.proposals[0].status).toBe('已拒绝');
    expect(result.data!.tasks[0].status).toBe('待执行');
    expect(result.data!.operationLogs).toHaveLength(0);
  });
});

describe('旧安装接管', () => {
  async function setupLegacy(board: Record<string, unknown>) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-takeover-'));
    directories.push(root);
    const projectPath = path.join(root, 'project');
    const local = path.join(projectPath, '.codex-task-manager', '.local');
    await mkdir(local, { recursive: true });
    const boardPath = path.join(local, 'board.json');
    const source = JSON.stringify(board, null, 2);
    await writeFile(boardPath, source, 'utf8');
    const dataDirectory = path.join(root, 'data');
    const store = new WorkspaceStore(dataDirectory, os.tmpdir());
    const workspace = emptyWorkspace();
    workspace.projects = [];
    workspace.currentProjectId = undefined;
    await store.save('real', workspace);
    const service = new AppService(store);
    const added = await service.addProject('real', {
      name: '接管验收项目',
      path: projectPath,
      importLegacy: true,
    });
    expect(added.ok).toBe(true);
    return {
      root,
      projectPath,
      boardPath,
      source,
      dataDirectory,
      store,
      service,
      projectId: added.data!.project.id,
    };
  }

  function board() {
    return {
      version: 1,
      modules: [
        {
          id: 'thread-a',
          name: '同名会话',
          number: 1,
          kind: 'session',
          tasks: [
            {
              id: 'old-a',
              serial: 1,
              number: 'M001-T0001',
              title: '甲任务',
              body: '中文正文甲',
              createdAt: '2026-11-17T12:42:48.004Z',
              copiedAt: '2026-11-20T04:47:08.102955+00:00',
            },
          ],
        },
        {
          id: 'thread-b',
          name: '同名会话',
          number: 2,
          kind: 'session',
          tasks: [
            {
              id: 'old-b',
              serial: 1,
              number: 'M002-T0001',
              title: '乙任务',
              body: '中文正文乙',
              createdAt: '2026-11-18T12:42:48.004Z',
              copiedAt: null,
            },
          ],
        },
        {
          id: 'thread-empty',
          name: '空会话',
          number: 3,
          kind: 'session',
          tasks: [],
        },
        {
          id: 'manual-group',
          name: '手动分组',
          number: 4,
          kind: 'manual',
          tasks: [
            {
              id: 'old-manual',
              serial: 1,
              number: 'M004-T0001',
              title: '手动任务',
              body: '手动正文',
              createdAt: '2026-11-19T12:42:48.004Z',
              copiedAt: null,
            },
          ],
        },
        {
          id: 'broken-group',
          name: '含坏记录',
          number: 5,
          kind: 'session',
          tasks: [{ title: '坏记录', body: '没有 ID' }],
        },
      ],
    };
  }

  it('保留原始分组和字段，重复接管幂等，重启后仍可恢复', async () => {
    const fixture = await setupLegacy(board());
    let saved = await fixture.store.load('real');
    const conversations = saved.conversations.filter(
      (item) => item.projectId === fixture.projectId,
    );
    expect(conversations).toHaveLength(5);
    expect(
      conversations.filter((item) => item.title === '同名会话'),
    ).toHaveLength(2);
    expect(
      conversations.find((item) => item.legacyGroupId === 'thread-empty')
        ?.title,
    ).toBe('空会话');
    expect(
      conversations.find((item) => item.legacyGroupId === 'manual-group'),
    ).toMatchObject({
      sourceTool: '手动导入',
      sourceType: 'manual',
      legacySourceConfidence: '已核实',
    });
    const tasks = saved.tasks.filter(
      (item) => item.projectId === fixture.projectId,
    );
    expect(tasks).toHaveLength(3);
    expect(tasks.every((task) => task.recordingEligible === false)).toBe(true);
    expect(tasks.every((task) => !isTaskValidForExport(task))).toBe(true);
    const first = tasks.find((task) => task.sourceNumber === 'M001-T0001')!;
    expect(first).toMatchObject({
      title: '甲任务',
      body: '中文正文甲',
      createdAt: '2026-11-17T12:42:48.004Z',
      copiedAt: '2026-11-20T04:47:08.102955+00:00',
      verification: { status: '未核实', evidence: '' },
    });
    expect(
      tasks.find((task) => task.sourceNumber === 'M002-T0001')?.copiedAt,
    ).toBeUndefined();
    expect(first.sourceOccurrenceIds).toHaveLength(1);
    const occurrence = saved.sourceOccurrences.find(
      (item) => item.id === first.sourceOccurrenceIds[0],
    )!;
    expect(occurrence).toMatchObject({
      sourceRecordId: 'old-a',
      legacyGroupId: 'thread-a',
      legacyTaskId: 'old-a',
      sourceCopiedAt: '2026-11-20T04:47:08.102955+00:00',
    });
    expect(occurrence.sourceFingerprint).toBeTruthy();

    const repeated = await fixture.service.takeoverLegacy(
      'real',
      fixture.projectId,
    );
    expect(repeated.ok).toBe(true);
    expect(repeated.data!.result).toMatchObject({
      importedGroups: 0,
      importedTasks: 0,
      alreadyImportedTasks: 3,
      updatedCopyStates: 0,
      conflicts: [],
      unmappableCount: 1,
    });
    expect(repeated.data!.preview.counts.alreadyImported).toBe(3);
    saved = await fixture.store.load('real');
    expect(
      saved.conversations.filter(
        (item) => item.projectId === fixture.projectId,
      ),
    ).toHaveLength(5);
    expect(
      saved.tasks.filter((item) => item.projectId === fixture.projectId),
    ).toHaveLength(3);

    const restarted = new WorkspaceStore(fixture.dataDirectory, os.tmpdir());
    const recovered = await restarted.load('real');
    expect(
      recovered.tasks.filter((item) => item.projectId === fixture.projectId),
    ).toHaveLength(3);
    expect(
      recovered.conversations.find(
        (item) => item.legacyGroupId === 'thread-empty',
      ),
    ).toBeTruthy();
    expect(await readFile(fixture.boardPath, 'utf8')).toBe(fixture.source);
  });

  it('按分组 ID 处理改名，来源变化和本地修改形成冲突而不覆盖', async () => {
    const sourceBoard = board();
    const fixture = await setupLegacy(sourceBoard);
    const originalConversation = (
      await fixture.store.load('real')
    ).conversations.find((item) => item.legacyGroupId === 'thread-a')!;

    sourceBoard.modules[0].name = '来源已改名';
    await writeFile(fixture.boardPath, JSON.stringify(sourceBoard), 'utf8');
    const renamed = await fixture.service.takeoverLegacy(
      'real',
      fixture.projectId,
    );
    expect(renamed.data!.result.renamedGroups).toBe(1);
    let saved = await fixture.store.load('real');
    expect(
      saved.conversations.find((item) => item.id === originalConversation.id)
        ?.title,
    ).toBe('来源已改名');
    expect(
      saved.conversations.filter(
        (item) => item.projectId === fixture.projectId,
      ),
    ).toHaveLength(5);

    await fixture.store.update('real', (workspace) => {
      workspace.conversations.find(
        (item) => item.id === originalConversation.id,
      )!.title = '我的本地名称';
    });
    sourceBoard.modules[0].name = '来源又改名';
    await writeFile(fixture.boardPath, JSON.stringify(sourceBoard), 'utf8');
    const protectedRename = await fixture.service.takeoverLegacy(
      'real',
      fixture.projectId,
    );
    expect(protectedRename.data!.result.warnings.join('\n')).toContain(
      '保留本地名称',
    );
    saved = await fixture.store.load('real');
    expect(
      saved.conversations.find((item) => item.id === originalConversation.id)
        ?.title,
    ).toBe('我的本地名称');

    sourceBoard.modules[0].tasks[0].body = '来源正文已变化';
    await writeFile(fixture.boardPath, JSON.stringify(sourceBoard), 'utf8');
    const sourceConflict = await fixture.service.takeoverLegacy(
      'real',
      fixture.projectId,
    );
    expect(sourceConflict.data!.preview.counts.conflict).toBe(1);
    expect(sourceConflict.data!.result.conflicts).toHaveLength(1);
    saved = await fixture.store.load('real');
    expect(
      saved.tasks.find((task) => task.sourceNumber === 'M001-T0001')?.body,
    ).toBe('中文正文甲');

    const target = saved.tasks.find(
      (task) => task.sourceNumber === 'M001-T0001',
    )!;
    await fixture.service.updateTask('real', target.id, {
      body: '我的本地正文',
    });
    sourceBoard.modules[0].tasks[0].body = '来源再次变化';
    await writeFile(fixture.boardPath, JSON.stringify(sourceBoard), 'utf8');
    const bothChanged = await fixture.service.takeoverLegacy(
      'real',
      fixture.projectId,
    );
    expect(bothChanged.data!.preview.counts.conflict).toBe(1);
    expect(bothChanged.data!.result.conflicts[0].reason).toContain('都已变化');
    saved = await fixture.store.load('real');
    expect(saved.tasks.find((task) => task.id === target.id)?.body).toBe(
      '我的本地正文',
    );
  });

  it('仅复制状态变化且本地未改时更新 copiedAt', async () => {
    const sourceBoard = board();
    const fixture = await setupLegacy(sourceBoard);
    (sourceBoard.modules[1].tasks[0] as { copiedAt: string | null }).copiedAt =
      '2026-11-21T01:02:03.004Z';
    await writeFile(fixture.boardPath, JSON.stringify(sourceBoard), 'utf8');

    const result = await fixture.service.takeoverLegacy(
      'real',
      fixture.projectId,
    );
    expect(result.data!.preview.counts).toMatchObject({
      alreadyImported: 3,
      conflict: 0,
    });
    expect(result.data!.result).toMatchObject({
      importedTasks: 0,
      alreadyImportedTasks: 3,
      updatedCopyStates: 1,
      conflicts: [],
    });
    const saved = await fixture.store.load('real');
    expect(
      saved.tasks.find((task) => task.sourceNumber === 'M002-T0001')?.copiedAt,
    ).toBe('2026-11-21T01:02:03.004Z');
  });

  it('来源任务或分组消失时报告变化并保留本地记录', async () => {
    const sourceBoard = board();
    const fixture = await setupLegacy(sourceBoard);
    sourceBoard.modules = sourceBoard.modules.filter(
      (group) => group.id !== 'thread-b',
    );
    await writeFile(fixture.boardPath, JSON.stringify(sourceBoard), 'utf8');

    const result = await fixture.service.takeoverLegacy(
      'real',
      fixture.projectId,
    );
    expect(result.data!.result.warnings.join('\n')).toContain(
      '来源分组“同名会话”已不在当前 board.json',
    );
    expect(result.data!.result.warnings.join('\n')).toContain(
      '来源任务“乙任务”已不在当前 board.json',
    );
    const saved = await fixture.store.load('real');
    expect(
      saved.tasks.filter((task) => task.projectId === fixture.projectId),
    ).toHaveLength(3);
    expect(
      saved.conversations.filter(
        (item) => item.projectId === fixture.projectId,
      ),
    ).toHaveLength(5);
  });

  it('接管旧合成对话时不新建重复任务，并保留用户改过的正文', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-adopt-'));
    directories.push(root);
    const projectPath = path.join(root, 'project');
    const local = path.join(projectPath, '.codex-task-manager', '.local');
    await mkdir(local, { recursive: true });
    await writeFile(
      path.join(local, 'board.json'),
      JSON.stringify({
        modules: [
          {
            id: 'source-thread',
            name: '原会话',
            kind: 'session',
            tasks: [
              {
                id: 'legacy-task',
                number: 'M001-T0001',
                title: '旧任务',
                body: '旧正文',
                createdAt: '2026-11-01T00:00:00.000Z',
                copiedAt: null,
              },
            ],
          },
        ],
      }),
      'utf8',
    );
    const store = new WorkspaceStore(path.join(root, 'data'), os.tmpdir());
    const workspace = emptyWorkspace();
    workspace.projects = [];
    workspace.currentProjectId = 'project_a';
    workspace.projects = [
      {
        ...emptyWorkspace().projects[0],
        id: 'project_a',
        path: projectPath,
      },
    ];
    const timestamp = '2026-11-02T00:00:00.000Z';
    workspace.conversations.push({
      id: 'old-synthetic',
      projectId: 'project_a',
      sourceTool: '其他',
      sourceConversationId: 'legacy-project_a',
      title: '旧安装任务（接管导入）',
      syncedAt: timestamp,
      sourceType: 'manual',
      syncStatus: '已同步',
    });
    workspace.tasks.push({
      id: 'existing-task',
      projectId: 'project_a',
      conversationId: 'old-synthetic',
      title: '旧任务',
      body: '用户修改后的正文',
      acceptance: [],
      dependencies: [],
      requirementIds: [],
      featureModuleIds: [],
      status: '待执行',
      difficulty: { level: '信息不足', source: '未评估', basis: '' },
      verification: { status: '未核实', evidence: '' },
      versions: [],
      sourceOccurrenceIds: [],
      archived: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
    workspace.sourceOccurrences.push({
      id: 'old-occurrence',
      conversationId: 'old-synthetic',
      sourceTool: '其他',
      sourceRecordId: 'legacy-task',
      importedAt: timestamp,
    });
    await store.save('real', workspace);

    const result = await new AppService(store).takeoverLegacy(
      'real',
      'project_a',
    );
    expect(result.ok).toBe(true);
    expect(result.data!.result.conflicts).toEqual([]);
    expect(result.data!.result.adoptedLegacyTasks).toBe(1);
    expect(result.data!.result.importedTasks).toBe(0);
    const saved = await store.load('real');
    expect(saved.tasks).toHaveLength(1);
    expect(saved.tasks[0]).toMatchObject({
      id: 'existing-task',
      body: '用户修改后的正文',
      sourceNumber: 'M001-T0001',
      createdAt: '2026-11-01T00:00:00.000Z',
    });
    expect(saved.tasks[0].conversationId).not.toBe('old-synthetic');
    expect(saved.tasks[0].copiedAt).toBeUndefined();
  });

  it('写入失败不会留下部分项目、对话或任务', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-atomic-'));
    directories.push(root);
    const projectPath = path.join(root, 'project');
    const local = path.join(projectPath, '.codex-task-manager', '.local');
    await mkdir(local, { recursive: true });
    await writeFile(
      path.join(local, 'board.json'),
      JSON.stringify({
        modules: [
          {
            id: 'thread',
            name: '会话',
            kind: 'session',
            tasks: [{ id: 'task', title: '任务', body: '正文' }],
          },
        ],
      }),
      'utf8',
    );
    const dataDirectory = path.join(root, 'data');
    const store = new WorkspaceStore(dataDirectory, os.tmpdir());
    const workspace = emptyWorkspace();
    workspace.projects = [];
    await store.save('real', workspace);
    const writable = store as unknown as {
      write: (kind: 'real', value: Workspace) => Promise<void>;
    };
    vi.spyOn(writable, 'write').mockRejectedValueOnce(
      new Error('模拟磁盘写入失败'),
    );

    const result = await new AppService(store).addProject('real', {
      name: '原子性验收',
      path: projectPath,
      importLegacy: true,
    });
    expect(result.ok).toBe(false);
    const recovered = await new WorkspaceStore(dataDirectory, os.tmpdir()).load(
      'real',
    );
    expect(recovered.projects).toHaveLength(0);
    expect(recovered.conversations).toHaveLength(0);
    expect(recovered.tasks).toHaveLength(0);
  });
});

describe('任务导出', () => {
  it('重名文件递增序号并生成真实 ZIP', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-export-'));
    directories.push(directory);
    const outputDirectory = path.join(directory, 'out');
    await mkdir(outputDirectory);
    const store = new WorkspaceStore(directory, os.tmpdir());
    const service = new AppService(store);
    await store.save('real', emptyWorkspace());
    const imported = await service.importTasks('real', {
      projectId: 'project_a',
      conversationTitle: '导出验收',
      sourceTool: '手动导入',
      sourceRecordId: 'export-source',
      markdown: '## 任务甲\n\n正文甲',
    });
    expect(imported.ok).toBe(true);
    const task = imported.data!.tasks.find(
      (item) => item.projectId === 'project_a',
    )!;
    await store.update('real', (workspace) => {
      workspace.tasks.find((item) => item.id === task.id)!.dependencies = [
        'missing-dependency',
      ];
    });
    const generatedAt = '2026-11-27T23:59:58.000Z';
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(generatedAt);
    const timestamp = localFileTimestamp(generatedAt);
    await writeFile(
      path.join(outputDirectory, `项目甲-任务书-${timestamp}.zip`),
      'existing',
    );

    const result = await service.exportTasks('real', {
      projectId: 'project_a',
      taskIds: [task.id],
      versions: { [task.id]: 1 },
      format: 'zip',
      directory: outputDirectory,
    });
    expect(result.ok).toBe(true);
    const exported = result.data!.exports.at(-1)!;
    expect(exported.batchId).toBe(exported.id);
    const output = exported.filePath;
    expect(path.basename(output)).toBe(`项目甲-任务书-${timestamp}_02.zip`);
    const zip = await JSZip.loadAsync(await readFile(output));
    const content = await zip.file('任务甲.md')!.async('string');
    expect(content).toContain('正文甲');
    expect(content).toContain('missing-dependency');
    expect(content).not.toContain('尚未填写');
    expect(content).not.toContain('未核实');
  });

  it('旧导出接口也先落盘带稳定身份的任务书', async () => {
    const directory = await mkdtemp(
      path.join(os.tmpdir(), 'xuzhou-export-spec-'),
    );
    directories.push(directory);
    const projectPath = path.join(directory, 'project');
    const outputDirectory = path.join(directory, 'out');
    await mkdir(projectPath);
    await mkdir(outputDirectory);
    const store = new WorkspaceStore(path.join(directory, 'data'), os.tmpdir());
    const service = new AppService(store);
    const added = await service.addProject('real', {
      name: '规范导出',
      path: projectPath,
      importLegacy: false,
    });
    expect(added.ok).toBe(true);
    const projectId = added.data!.project.id;
    const imported = await service.importTasks('real', {
      projectId,
      conversationTitle: '导出验收',
      sourceTool: '手动导入',
      sourceRecordId: 'export-spec-source',
      markdown: '## 规范任务\n\n保留任务身份。',
    });
    expect(imported.ok).toBe(true);
    const taskId = imported.data!.tasks.find(
      (item) => item.projectId === projectId,
    )!.id;

    const result = await service.exportTasks('real', {
      projectId,
      taskIds: [taskId],
      versions: { [taskId]: 1 },
      format: 'merged',
      directory: outputDirectory,
    });
    expect(result.ok).toBe(true);
    const protocolDirectory = path.join(projectPath, '.project-task-manager');
    const index = JSON.parse(
      await readFile(path.join(protocolDirectory, 'index.json'), 'utf8'),
    ) as {
      records: Array<{
        id: string;
        kind: string;
        fileName: string;
        taskVersion?: number;
        contentFingerprint?: string;
      }>;
    };
    const specEntry = index.records.find(
      (record) => record.kind === 'task-spec',
    )!;
    expect(specEntry.taskVersion).toBe(1);
    expect(specEntry.contentFingerprint).toMatch(/^[a-f0-9]{64}$/);
    const spec = parseProjectRecordMarkdown(
      await readFile(path.join(protocolDirectory, specEntry.fileName), 'utf8'),
    );
    expect(spec.record).toMatchObject({
      kind: 'task-spec',
      projectId,
      taskId,
      taskVersion: 1,
      contentFingerprint: specEntry.contentFingerprint,
    });
    expect(result.data!.protocolRecords).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: specEntry.id, kind: 'task-spec' }),
      ]),
    );
  });
});

describe('分组任务书导出', () => {
  const createdAt = '2026-11-25T10:00:00.000Z';

  function task(
    id: string,
    moduleId: string,
    dependencies: string[] = [],
  ): Task {
    return {
      id,
      projectId: 'project_a',
      conversationId: 'conversation_a',
      title: id,
      body: `正文 ${id}`,
      acceptance: [`验收 ${id}`],
      dependencies,
      requirementIds: [],
      featureModuleIds: [moduleId],
      status: '待执行',
      difficulty: { level: '简单', source: '人工', basis: '测试' },
      verification: { status: '未核实', evidence: '' },
      versions: [
        {
          id: `${id}-v1`,
          version: 1,
          title: id,
          body: `正文 ${id}`,
          acceptance: [`验收 ${id}`],
          createdAt,
        },
      ],
      sourceOccurrenceIds: [],
      archived: false,
      createdAt,
      updatedAt: createdAt,
    };
  }

  async function fixture() {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-plan-export-'));
    directories.push(root);
    const outputDirectory = path.join(root, 'out');
    await mkdir(outputDirectory);
    const store = new WorkspaceStore(path.join(root, 'data'), outputDirectory);
    const workspace = emptyWorkspace();
    workspace.conversations.push({
      id: 'conversation_a',
      projectId: 'project_a',
      sourceTool: '手动导入',
      sourceConversationId: 'conversation_a',
      title: '导出验收对话',
      syncedAt: createdAt,
      sourceType: 'manual',
      syncStatus: '已同步',
    });
    workspace.featureModules = ['module_a', 'module_b'].map((id) => ({
      id,
      projectId: 'project_a',
      name: id === 'module_a' ? '基础模块' : '业务模块',
      description: '',
      requirementIds: [],
      createdAt,
      updatedAt: createdAt,
    }));
    workspace.tasks = [
      task('task_a', 'module_a'),
      task('task_b', 'module_b', ['task_a']),
    ];
    await store.save('real', workspace);
    const service = new AppService(store);
    const input = {
      projectId: 'project_a',
      scope: {
        kind: 'conversation' as const,
        conversationId: 'conversation_a',
      },
    };
    const plan = buildExportPlan(
      await store.load('real'),
      input,
      'batch-export-test',
      createdAt,
    );
    const request = {
      input,
      batchId: plan.batchId,
      generatedAt: plan.generatedAt,
      expectedSignature: plan.signature,
      directory: outputDirectory,
    };
    return { root, outputDirectory, store, service, input, plan, request };
  }

  it('生成两份真实文件并冻结批次、版本和正文', async () => {
    const context = await fixture();
    const result = await context.service.exportPlan('real', context.request);
    expect(result.ok).toBe(true);
    expect(result.data!.files).toHaveLength(2);
    expect(result.data!.failures).toEqual([]);
    const saved = await context.store.load('real');
    expect(saved.exports).toHaveLength(2);
    expect(
      saved.exports.every((record) => record.batchId === 'batch-export-test'),
    ).toBe(true);
    expect(saved.tasks.every((item) => item.status === '待执行')).toBe(true);
    for (const group of context.plan.files) {
      const record = saved.exports.find(
        (item) => item.fileName === group.fileName,
      )!;
      const content = await readFile(record.filePath, 'utf8');
      expect(content.startsWith('项目协作：\n')).toBe(true);
      expect(content.endsWith(group.content)).toBe(true);
      expect(record.content).toBe(content);
      expect(record.content).toContain('协议索引：');
      expect(record.snapshots).toEqual(group.snapshots);
    }
    const business = context.plan.files.find(
      (group) => group.name === '业务模块',
    )!;
    expect(business.content).toContain('task_a（task_a · v1）');
    expect(business.content).toContain('基础模块');

    await context.store.update('real', (workspace) => {
      workspace.tasks
        .find((item) => item.id === 'task_a')!
        .versions.push({
          id: 'task_a-v2',
          version: 2,
          title: 'task_a',
          body: '第二版正文',
          acceptance: [],
          createdAt,
        });
    });
    const stale = await context.service.exportPlan('real', context.request);
    expect(stale.ok).toBe(false);
    expect(stale.error).toContain('刷新导出计划');
    expect((await context.store.load('real')).exports).toHaveLength(2);

    const restored = await context.service.restoreExport(
      'real',
      saved.exports[0].id,
      path.join(context.root, 'restored'),
    );
    expect(restored.ok).toBe(true);
    expect(await readFile(restored.data!.filePath, 'utf8')).toBe(
      saved.exports[0].content,
    );
    expect(restored.data!.workspace.exports).toHaveLength(2);
  });

  it('部分软件记录失败时保留实际文件并允许同批重试', async () => {
    const context = await fixture();
    const update = context.store.update.bind(context.store);
    let calls = 0;
    let failed = false;
    vi.spyOn(context.store, 'update').mockImplementation(
      async (kind, mutator) => {
        calls += 1;
        if (calls === 3 && !failed) {
          failed = true;
          throw new Error('模拟第二条记录保存失败');
        }
        return update(kind, mutator);
      },
    );
    const result = await context.service.exportPlan('real', context.request);
    expect(result.ok).toBe(true);
    expect(result.data!.files).toHaveLength(2);
    expect(result.data!.failures).toHaveLength(1);
    expect(result.data!.failures[0].error).toContain('第二条记录保存失败');
    expect(result.data!.failures[0].taskIds).toEqual(['task_b']);
    expect(result.data!.failures[0].stage).toBe('record');
    const fileOnly = result.data!.files.find(
      (file) => file.status === 'file-only',
    )!;
    expect(fileOnly.filePath).toBe(result.data!.failures[0].filePath);
    expect(fileOnly.collaborationStatus).toBe('not-needed');
    expect(await readFile(fileOnly.filePath, 'utf8')).toContain('正文 task_b');
    const saved = await context.store.load('real');
    expect(saved.exports).toHaveLength(1);
    expect(saved.exports[0].versions).toEqual({ task_a: 1 });

    const retryPlan = buildExportPlan(
      saved,
      { ...context.input, selectedTaskIds: ['task_b'] },
      context.plan.batchId,
      createdAt,
    );
    const retried = await context.service.exportPlan('real', {
      input: retryPlan.input,
      batchId: retryPlan.batchId,
      generatedAt: retryPlan.generatedAt,
      expectedSignature: retryPlan.signature,
      directory: context.outputDirectory,
    });
    expect(retried.ok).toBe(true);
    expect(retried.data!.files.flatMap((file) => file.taskIds)).toEqual([
      'task_b',
    ]);
    expect(
      retried.data!.files.find((file) => file.taskIds.includes('task_b')),
    ).toMatchObject({ filePath: fileOnly.filePath, status: 'exported' });
    expect((await readdir(context.outputDirectory)).length).toBe(2);
    const afterRetry = await context.store.load('real');
    expect(afterRetry.exports).toHaveLength(2);
    expect(
      afterRetry.exports.filter((record) => record.taskIds.includes('task_a')),
    ).toHaveLength(1);
    expect(
      afterRetry.exports.filter((record) => record.taskIds.includes('task_b')),
    ).toHaveLength(1);
  });

  it('无模块任务实际写入文件并记录快照', async () => {
    const context = await fixture();
    await context.store.update('real', (workspace) => {
      workspace.tasks = workspace.tasks.map((task) => ({
        ...task,
        featureModuleIds: [],
      }));
    });
    const plan = buildExportPlan(
      await context.store.load('real'),
      context.input,
      'batch-no-module',
      createdAt,
    );
    expect(plan.files).toHaveLength(1);
    const result = await context.service.exportPlan('real', {
      input: context.input,
      batchId: plan.batchId,
      generatedAt: plan.generatedAt,
      expectedSignature: plan.signature,
      directory: context.outputDirectory,
    });
    expect(result.ok).toBe(true);
    expect(result.data!.files[0].taskIds).toEqual(['task_a', 'task_b']);
    const saved = await context.store.load('real');
    expect(saved.exports[0].snapshots).toHaveLength(2);
    expect(await readFile(saved.exports[0].filePath, 'utf8')).toContain(
      '正文 task_b',
    );
  });

  it('明确选择已导出任务可追溯地再次写入', async () => {
    const context = await fixture();
    const first = await context.service.exportPlan('real', context.request);
    expect(first.ok).toBe(true);
    const saved = await context.store.load('real');
    const plan = buildExportPlan(
      saved,
      { ...context.input, selectedTaskIds: ['task_a'] },
      'batch-repeat',
      createdAt,
    );
    const repeated = await context.service.exportPlan('real', {
      input: plan.input,
      batchId: plan.batchId,
      generatedAt: plan.generatedAt,
      expectedSignature: plan.signature,
      directory: context.outputDirectory,
    });
    expect(repeated.ok).toBe(true);
    expect(repeated.data!.files.flatMap((file) => file.taskIds)).toEqual([
      'task_a',
    ]);
    const after = await context.store.load('real');
    expect(after.exports).toHaveLength(3);
    expect(after.exports.at(-1)?.batchId).toBe('batch-repeat');
    expect(
      after.exports.filter((record) => record.batchId === context.plan.batchId),
    ).toHaveLength(2);
  });

  it('超长正文不因预览签名长度被拒绝，且默认目录与重名保护有效', async () => {
    const context = await fixture();
    const longBody = '完整长正文。'.repeat(12000);
    await context.store.update('real', (workspace) => {
      const target = workspace.tasks.find((task) => task.id === 'task_a')!;
      target.body = longBody;
      target.versions.push({
        id: 'task_a-v2-long',
        version: 2,
        title: target.title,
        body: longBody,
        acceptance: [...target.acceptance],
        createdAt,
        contentFingerprint: taskContentFingerprint({
          title: target.title,
          body: longBody,
          acceptance: target.acceptance,
        }),
      });
    });
    const defaultDirectory = path.join(context.root, '默认导出目录');
    await context.store.update('real', (workspace) => {
      workspace.settings.defaultExportDirectory = defaultDirectory;
    });
    const latest = await context.store.load('real');
    const input = {
      ...context.input,
      selectedTaskIds: ['task_a'],
    };
    const makeRequest = () => {
      const plan = buildExportPlan(latest, input, 'batch-long', createdAt);
      expect(plan.signature.length).toBeGreaterThan(50_000);
      return {
        input,
        batchId: plan.batchId,
        generatedAt: plan.generatedAt,
        expectedSignature: plan.signature,
      };
    };

    const first = await context.service.exportPlan('real', makeRequest());
    expect(first.error).toBeUndefined();
    expect(first.ok).toBe(true);
    expect(first.data!.failures).toEqual([]);
    const firstPath = first.data!.files[0].filePath;
    expect(path.dirname(firstPath)).toBe(defaultDirectory);
    expect(await readFile(firstPath, 'utf8')).toContain(longBody);

    const repeated = await context.service.exportPlan('real', makeRequest());
    expect(repeated.ok).toBe(true);
    expect(repeated.data!.files[0].filePath).toBe(firstPath);
    expect((await readdir(defaultDirectory)).length).toBe(1);

    const nextPlan = buildExportPlan(
      latest,
      input,
      'batch-long-next',
      createdAt,
    );
    const second = await context.service.exportPlan('real', {
      input,
      batchId: nextPlan.batchId,
      generatedAt: nextPlan.generatedAt,
      expectedSignature: nextPlan.signature,
    });
    expect(second.ok).toBe(true);
    const secondPath = second.data!.files[0].filePath;
    expect(secondPath).not.toBe(firstPath);
    expect(path.basename(secondPath)).toContain('_02.md');
    const firstContent = await readFile(firstPath, 'utf8');
    const secondContent = await readFile(secondPath, 'utf8');
    expect(firstContent).toContain('批次：batch-long');
    expect(secondContent).toContain('批次：batch-long-next');
    expect(firstContent).toContain(longBody);
    expect(secondContent).toContain(longBody);
    const saved = await context.store.load('real');
    expect(saved.exports).toHaveLength(2);
    expect(saved.exports.map((record) => record.filePath)).toEqual([
      firstPath,
      secondPath,
    ]);
  });

  it('任务不存在、跨项目和损坏输入均不写文件', async () => {
    const context = await fixture();
    await context.store.update('real', (workspace) => {
      const foreign = task('task_foreign', 'module_a');
      foreign.projectId = 'project_b';
      foreign.conversationId = 'conversation_b';
      workspace.conversations.push({
        id: 'conversation_b',
        projectId: 'project_b',
        sourceTool: '手动导入',
        sourceConversationId: 'conversation_b',
        title: '项目乙对话',
        syncedAt: createdAt,
        sourceType: 'manual',
        syncStatus: '已同步',
      });
      workspace.tasks.push(foreign);
    });
    const missing = 'invalid-preview';
    const invalidInputs = [
      {
        ...context.request,
        input: { ...context.input, selectedTaskIds: ['missing-task'] },
        expectedSignature: missing,
      },
      {
        ...context.request,
        input: {
          projectId: 'project_a',
          scope: { kind: 'conversation', conversationId: 'conversation_a' },
          selectedTaskIds: ['task_foreign'],
        },
      },
      null,
      { ...context.request, directory: 'relative-directory' },
    ];
    for (const request of invalidInputs) {
      const result = await context.service.exportPlan('real', request as never);
      expect(result.ok).toBe(false);
    }
    expect(await access(context.outputDirectory).then(() => true)).toBe(true);
    const saved = await context.store.load('real');
    expect(saved.exports).toHaveLength(0);
    expect(await readdir(context.outputDirectory)).toEqual([]);
  });

  it('空内容任务与有效任务混合时只输出有效任务', async () => {
    const context = await fixture();
    await context.store.update('real', (workspace) => {
      const empty = task('task_empty', 'module_a');
      empty.title = '';
      empty.body = '';
      empty.versions[0].title = '';
      empty.versions[0].body = '';
      workspace.tasks.push(empty);
    });
    const latest = await context.store.load('real');
    const plan = buildExportPlan(
      latest,
      context.input,
      'batch-mixed',
      createdAt,
    );
    expect(plan.skippedItems.map((item) => item.taskId)).toEqual([
      'task_empty',
    ]);
    const result = await context.service.exportPlan('real', {
      input: context.input,
      batchId: plan.batchId,
      generatedAt: plan.generatedAt,
      expectedSignature: plan.signature,
      directory: context.outputDirectory,
    });
    expect(result.ok).toBe(true);
    const saved = await context.store.load('real');
    expect(saved.exports.flatMap((record) => record.taskIds)).toEqual([
      'task_a',
      'task_b',
    ]);
  });

  it('目录不可写时不写文件也不记录成功', async () => {
    const context = await fixture();
    const blocked = path.join(context.root, 'not-a-directory');
    await writeFile(blocked, 'file');
    const result = await context.service.exportPlan('real', {
      ...context.request,
      directory: blocked,
    });
    expect(result.ok).toBe(false);
    expect((await context.store.load('real')).exports).toHaveLength(0);
  });
});

describe('AI 工具接入', () => {
  async function fixture(
    tools: AiTool[] = ['Codex'],
    codexSource?: SyncAdapter,
  ) {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-tool-setup-'));
    directories.push(root);
    const projectPath = path.join(root, 'project');
    await mkdir(projectPath);
    const store = new WorkspaceStore(path.join(root, 'data'), os.tmpdir());
    const workspace = emptyWorkspace();
    workspace.projects = [];
    workspace.currentProjectId = undefined;
    await store.save('real', workspace);
    const service = new AppService(store, {
      codexSource: codexSource || {
        id: 'empty',
        name: 'empty',
        capabilities: {
          rules: false,
          taskReturn: true,
          sessionDiscovery: true,
          historyImport: true,
          activeAnalysis: false,
        },
        fetch: async () => ({
          conversations: [],
          tasks: [],
          detail: '空来源',
        }),
      },
    });
    const prepareToolSetup = vi.spyOn(service, 'prepareToolSetup');
    const added = await service.addProject('real', {
      name: '工具接入验收',
      path: projectPath,
      importLegacy: false,
      tools,
    });
    if (!added.ok || !added.data) throw new Error(added.error || '添加失败');
    return {
      root,
      projectPath,
      store,
      service,
      added: added.data,
      prepareToolSetup,
    };
  }

  async function prepareTool(
    context: Awaited<ReturnType<typeof fixture>>,
    tool: AiTool = 'Codex',
  ): Promise<ToolSetupRequest> {
    const prepared = await context.service.prepareToolSetup(
      'real',
      context.added.project.id,
      tool,
    );
    if (!prepared.ok || !prepared.data)
      throw new Error(prepared.error || '生成请求失败');
    return prepared.data.request;
  }

  async function confirmationFrom(
    request: ToolSetupRequest,
    projectPath: string,
  ): Promise<ToolSetupConfirmationRecord> {
    const ruleEntries: Record<AiTool, string> = {
      Codex: '.agents/skills/project-task-manager/SKILL.md',
      Qoder: '.qoder/skills/project-task-manager/SKILL.md',
      'Claude Code': '.claude/rules/project-task-manager.md',
      Cursor: '.cursor/rules/project-task-manager.mdc',
    };
    const paths = [
      'AGENTS.md',
      `${request.protocolDirectory}/scripts/write-record.cjs`,
      ruleEntries[request.tool],
    ];
    const files = await Promise.all(
      paths.map(async (filePath) => ({
        path: filePath,
        sha256: createHash('sha256')
          .update(await readFile(path.join(projectPath, filePath), 'utf8'))
          .digest('hex'),
      })),
    );
    return {
      protocol: 'project-task-manager',
      version: 1,
      id: `confirmation-${request.requestId}`,
      projectId: request.projectId,
      sourceTool: request.tool,
      createdAt: new Date().toISOString(),
      contentVersion: 1,
      status: '已提交',
      kind: 'tool-setup-confirmation',
      tool: request.tool,
      requestId: request.requestId,
      rulesVersion: request.rulesVersion,
      projectPathIdentity: request.projectPathIdentity,
      files,
      checks: ['已核对项目身份', '已核对规则文件指纹', '已确认工具规则入口'],
      summary: '已读取项目规则和协议索引',
      content: '已核对当前项目与受管文件；账号和历史采集未验证。',
    };
  }

  function runWriter(
    projectPath: string,
    protocolDirectory: string,
    record: ToolSetupConfirmationRecord,
  ): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn(
        process.execPath,
        [path.join(projectPath, protocolDirectory, 'scripts/write-record.cjs')],
        { cwd: projectPath, stdio: ['pipe', 'pipe', 'pipe'] },
      );
      let stderr = '';
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', (chunk: string) => {
        stderr += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => {
        if (code === 0) resolve();
        else reject(new Error(stderr || `writer exited with ${code}`));
      });
      child.stdin.end(JSON.stringify(record));
    });
  }

  it('添加时只部署所选工具，真实确认和指纹校验通过后才标为已设置', async () => {
    const context = await fixture();
    const { added, projectPath, service } = context;
    expect(added.project.collaboration?.status).toBe('基础准备完成');
    expect(added.project.toolSetups?.[0]).toMatchObject({
      tool: 'Codex',
      status: '尚未设置',
      history: { status: '没有历史对话' },
    });
    expect(added.setupRequests).toEqual([]);
    expect(context.prepareToolSetup).not.toHaveBeenCalled();
    await expect(
      access(
        path.join(projectPath, '.agents/skills/project-task-manager/SKILL.md'),
      ),
    ).resolves.toBeUndefined();
    await expect(
      access(path.join(projectPath, '.qoder')),
    ).rejects.toMatchObject({ code: 'ENOENT' });

    const request = await prepareTool(context);
    expect(request).toMatchObject({
      projectId: added.project.id,
      tool: 'Codex',
      rulesVersion: PROJECT_RULES_VERSION,
      projectPath: projectPath,
      protocolDirectory: '.project-task-manager',
    });
    expect(request.instruction).not.toContain('```json');
    const repeatedBeforeConfirmation = await service.prepareToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(repeatedBeforeConfirmation.ok).toBe(true);
    expect(repeatedBeforeConfirmation.data?.request.requestId).toBe(
      request.requestId,
    );
    await runWriter(
      projectPath,
      added.project.protocolDirectory!,
      await confirmationFrom(request, projectPath),
    );
    const checked = await service.checkToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(checked.ok).toBe(true);
    expect(checked.data?.result.status).toBe('已设置');
    expect(checked.data?.workspace.projects[0].deployment.tools).toBe('已连接');

    const repeatedAfterConfirmation = await service.prepareToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(repeatedAfterConfirmation.data?.request.requestId).toBe(
      request.requestId,
    );
    expect(
      repeatedAfterConfirmation.data?.workspace.projects[0].toolSetups?.[0]
        .status,
    ).toBe('已设置');

    const agentsPath = path.join(projectPath, 'AGENTS.md');
    await writeFile(
      agentsPath,
      `${await readFile(agentsPath, 'utf8')}\n用户补充规则。\n`,
      'utf8',
    );
    const changed = await service.checkToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(changed.data?.result.status).toBe('需要修复');
    expect(changed.data?.result.error).toContain('受管文件已变化');
    expect(changed.data?.workspace.projects[0].deployment.tools).toBe('未接入');
  });

  it('旧确认不冒充新请求，缺少工具入口的确认不能通过', async () => {
    const context = await fixture();
    const { added, projectPath, service } = context;
    const first = await prepareTool(context);
    const incomplete = await confirmationFrom(first, projectPath);
    incomplete.files = incomplete.files.filter(
      (file) => file.path !== '.agents/skills/project-task-manager/SKILL.md',
    );
    await runWriter(projectPath, added.project.protocolDirectory!, incomplete);
    const rejected = await service.checkToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(rejected.data?.result.status).toBe('需要修复');

    const second = await service.prepareToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    if (!second.ok || !second.data)
      throw new Error(second.error || '生成请求失败');
    const pending = await service.checkToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(pending.data?.result.status).toBe('待工具确认');
    await service.sync('real', added.project.id, 'manual');
    const saved = await context.store.load('real');
    expect(
      (saved.protocolIssues || []).some(
        (issue) => issue.code === 'invalid-reference',
      ),
    ).toBe(false);

    await runWriter(
      projectPath,
      added.project.protocolDirectory!,
      await confirmationFrom(second.data.request, projectPath),
    );
    const checked = await service.checkToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(checked.data?.result.status).toBe('已设置');
  });

  it('路径失效但未移除的项目仍可切换查看保留记录', async () => {
    const { service, store } = await fixture();
    const demo = await store.load('demo');
    const target = demo.projects.find(
      (project) => project.id !== demo.currentProjectId,
    );
    expect(target).toBeDefined();
    await store.update('demo', (workspace) => {
      const project = workspace.projects.find(
        (item) => item.id === target!.id,
      )!;
      project.accessStatus = '路径失效';
    });

    const selected = await service.selectProject('demo', target!.id);
    expect(selected.ok).toBe(true);
    expect(selected.data?.currentProjectId).toBe(target!.id);
    const saved = await store.load('demo');
    expect(
      saved.projects.find((item) => item.id === target!.id)?.accessStatus,
    ).toBe('路径失效');
  });

  it('重新登记已移除项目时保留原身份、来源和记录边界', async () => {
    const context = await fixture();
    const { added, projectPath, service, store } = context;
    const projectId = added.project.id;
    const originalStart = added.project.recordingStart;
    const taskId = 'retained-task';
    const conversationId = 'retained-conversation';
    await store.update('real', (workspace) => {
      workspace.tasks.push({
        ...createDemoWorkspace(os.tmpdir()).tasks[0],
        id: taskId,
        projectId,
        conversationId,
        title: '保留任务',
        body: '重新登记后仍保留',
        sourceOccurrenceIds: [],
      });
      workspace.conversations.push({
        id: conversationId,
        projectId,
        sourceTool: '手动导入',
        sourceConversationId: 'retained-source',
        title: '保留来源',
        syncedAt: '2026-11-26T00:00:00.000Z',
        sourceType: 'manual',
        syncStatus: '已同步',
      });
      workspace.exports.push({
        id: 'retained-export',
        projectId,
        type: '任务',
        filePath: '',
        taskIds: [taskId],
        versions: { [taskId]: 1 },
        createdAt: '2026-11-26T00:00:00.000Z',
      });
    });
    const wrongName = await service.removeProject(
      'real',
      projectId,
      '错误名称',
    );
    expect(wrongName.ok).toBe(false);
    const removed = await service.removeProject(
      'real',
      projectId,
      added.project.name,
    );
    expect(removed.ok).toBe(true);
    expect(
      (await service.removeProject('real', projectId, added.project.name)).ok,
    ).toBe(false);
    const readded = await service.addProject('real', {
      name: '重新登记项目',
      path: projectPath,
      importLegacy: false,
      tools: ['Codex'],
    });
    expect(readded.ok).toBe(true);
    expect(readded.data?.project.id).toBe(projectId);
    expect(readded.data?.project.recordingStart).toEqual(originalStart);
    const saved = await store.load('real');
    expect(saved.projects.filter((item) => item.id === projectId)).toHaveLength(
      1,
    );
    expect(saved.tasks.find((item) => item.id === taskId)?.title).toBe(
      '保留任务',
    );
    expect(
      saved.conversations.find((item) => item.id === conversationId)?.title,
    ).toBe('保留来源');
    expect(
      saved.exports.find((item) => item.id === 'retained-export')?.taskIds,
    ).toEqual([taskId]);
  });

  it('复用已有协议身份，演示工作区不写真实规则', async () => {
    const context = await fixture();
    const secondPath = path.join(context.root, 'legacy-project');
    const protocolDirectory = '.codex-task-manager';
    await mkdir(path.join(secondPath, protocolDirectory), { recursive: true });
    await writeFile(
      path.join(secondPath, protocolDirectory, 'index.json'),
      JSON.stringify({
        protocol: PROJECT_PROTOCOL_NAME,
        schemaVersion: 1,
        projectId: 'existing-project-identity',
        updatedAt: '2026-01-01T00:00:00.000Z',
        records: [],
      }),
      'utf8',
    );
    const adopted = await context.service.addProject('real', {
      name: '已有协议项目',
      path: secondPath,
      importLegacy: false,
      tools: ['Codex'],
    });
    expect(adopted.ok).toBe(true);
    expect(adopted.data?.project).toMatchObject({
      id: 'existing-project-identity',
      protocolDirectory,
    });
    await expect(
      access(path.join(secondPath, '.project-task-manager')),
    ).rejects.toMatchObject({ code: 'ENOENT' });

    const demoPath = path.join(context.root, 'demo-project');
    await mkdir(demoPath);
    const demo = await context.service.addProject('demo', {
      name: '演示项目',
      path: demoPath,
      importLegacy: false,
      tools: ['Codex'],
    });
    expect(demo.ok).toBe(true);
    expect(demo.data?.setupRequests).toEqual([]);
    await expect(
      access(path.join(demoPath, 'AGENTS.md')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });

  it('多工具共用索引但独立确认，单一工具文件变化不会重置其他工具', async () => {
    const context = await fixture(['Codex', 'Qoder']);
    const { added, projectPath, service, store } = context;
    expect(added.setupRequests).toEqual([]);
    expect(added.project.toolSetups?.map((item) => item.status)).toEqual([
      '尚未设置',
      '尚未设置',
    ]);
    const codexRequest = await prepareTool(context, 'Codex');
    const qoderRequest = await prepareTool(context, 'Qoder');
    await runWriter(
      projectPath,
      added.project.protocolDirectory!,
      await confirmationFrom(codexRequest, projectPath),
    );
    await service.sync('real', added.project.id, 'manual');
    let saved = await store.load('real');
    expect(
      saved.projects[0].toolSetups?.find((item) => item.tool === 'Codex')
        ?.status,
    ).toBe('已设置');
    expect(
      saved.projects[0].toolSetups?.find((item) => item.tool === 'Qoder')
        ?.status,
    ).toBe('待工具确认');

    await runWriter(
      projectPath,
      added.project.protocolDirectory!,
      await confirmationFrom(qoderRequest, projectPath),
    );
    await service.sync('real', added.project.id, 'manual');
    saved = await store.load('real');
    expect(
      saved.projects[0].toolSetups?.every((item) => item.status === '已设置'),
    ).toBe(true);
    const index = JSON.parse(
      await readFile(
        path.join(projectPath, added.project.protocolDirectory!, 'index.json'),
        'utf8',
      ),
    ) as { records: Array<{ kind: string }> };
    expect(
      index.records.filter((item) => item.kind === 'tool-setup-confirmation'),
    ).toHaveLength(2);

    const codexEntry = path.join(
      projectPath,
      '.agents/skills/project-task-manager/SKILL.md',
    );
    await writeFile(
      codexEntry,
      `${await readFile(codexEntry, 'utf8')}\n用户修改。\n`,
      'utf8',
    );
    await service.sync('real', added.project.id, 'manual');
    saved = await store.load('real');
    expect(
      saved.projects[0].toolSetups?.find((item) => item.tool === 'Codex')
        ?.status,
    ).toBe('需要修复');
    expect(
      saved.projects[0].toolSetups?.find((item) => item.tool === 'Qoder')
        ?.status,
    ).toBe('已设置');
  });

  it('规则重装按指纹恢复确认，项目换路径后必须重新确认且保留任务', async () => {
    const context = await fixture();
    const { added, projectPath, service, store } = context;
    const request = await prepareTool(context);
    await runWriter(
      projectPath,
      added.project.protocolDirectory!,
      await confirmationFrom(request, projectPath),
    );
    expect(
      (await service.checkToolSetup('real', added.project.id, 'Codex')).data
        ?.result.status,
    ).toBe('已设置');
    const agentsPath = path.join(projectPath, 'AGENTS.md');
    await writeFile(
      agentsPath,
      `${await readFile(agentsPath, 'utf8')}\n临时修改。\n`,
      'utf8',
    );
    const repaired = await service.installRules('real', added.project.id);
    expect(repaired.ok).toBe(true);
    expect(repaired.data?.workspace.projects[0].toolSetups?.[0].status).toBe(
      '需要修复',
    );
    const rechecked = await service.prepareToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(rechecked.ok).toBe(true);
    await runWriter(
      projectPath,
      added.project.protocolDirectory!,
      await confirmationFrom(rechecked.data!.request, projectPath),
    );
    expect(
      (await service.checkToolSetup('real', added.project.id, 'Codex')).data
        ?.result.status,
    ).toBe('已设置');

    const createdAt = new Date().toISOString();
    await store.update('real', (workspace) => {
      workspace.tasks.push({
        id: 'kept-task',
        projectId: added.project.id,
        title: '保留任务',
        body: '正文',
        acceptance: [],
        dependencies: [],
        requirementIds: [],
        featureModuleIds: [],
        conversationId: '',
        sourceOccurrenceIds: [],
        status: '待执行',
        difficulty: { level: '信息不足', source: '未评估', basis: '' },
        verification: { status: '未核实', evidence: '' },
        archived: false,
        versions: [
          {
            id: 'kept-version',
            version: 1,
            title: '保留任务',
            body: '正文',
            acceptance: [],
            createdAt,
          },
        ],
        createdAt,
        updatedAt: createdAt,
      });
    });
    const initialRequest = await prepareTool(context);
    const movedPath = path.join(context.root, 'moved project');
    await cp(projectPath, movedPath, { recursive: true });
    const bypass = await service.updateProject('real', added.project.id, {
      path: movedPath,
    });
    expect(bypass.ok).toBe(false);
    const moved = await service.resolveProjectIdentity('real', {
      path: movedPath,
      projectId: added.project.id,
      choice: 'move',
      name: added.project.name,
      tools: ['Codex'],
    });
    expect(moved.ok).toBe(true);
    const movedProject = moved.data?.project;
    expect(movedProject?.toolSetups?.[0]).toMatchObject({
      status: '需要修复',
      requestId: expect.any(String),
      confirmationId: undefined,
    });
    expect(movedProject?.collaboration?.status).toBe('基础准备完成');
    expect(moved.data?.workspace.tasks).toHaveLength(1);
    const prepared = await service.prepareToolSetup(
      'real',
      added.project.id,
      'Codex',
    );
    expect(prepared.ok).toBe(true);
    expect(prepared.data?.request.projectPathIdentity).not.toBe(
      initialRequest.projectPathIdentity,
    );
  });

  it('确认记录损坏时统一刷新显示需要修复，不伪造待确认成功', async () => {
    const context = await fixture();
    const { added, projectPath, service, store } = context;
    const request = await prepareTool(context);
    const confirmation = await confirmationFrom(request, projectPath);
    await runWriter(
      projectPath,
      added.project.protocolDirectory!,
      confirmation,
    );
    await service.sync('real', added.project.id, 'manual');
    const directory = path.join(projectPath, added.project.protocolDirectory!);
    const index = JSON.parse(
      await readFile(path.join(directory, 'index.json'), 'utf8'),
    ) as { records: Array<{ id: string; fileName: string }> };
    const entry = index.records.find((item) => item.id === confirmation.id)!;
    await writeFile(path.join(directory, entry.fileName), '损坏内容', 'utf8');
    await service.sync('real', added.project.id, 'manual');
    const saved = await store.load('real');
    expect(saved.projects[0].toolSetups?.[0].status).toBe('需要修复');
    expect(saved.projects[0].deployment.tools).toBe('未接入');
    expect(saved.tasks).toHaveLength(0);
    expect(saved.exports).toHaveLength(0);
  });

  it('规则写入失败保留项目登记，修复后可重试且无新增资料不启动分析', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-tool-failure-'));
    directories.push(root);
    const projectPath = path.join(root, 'project');
    const writerPath = path.join(
      projectPath,
      '.project-task-manager/scripts/write-record.cjs',
    );
    await mkdir(writerPath, { recursive: true });
    const store = new WorkspaceStore(path.join(root, 'data'), os.tmpdir());
    const workspace = emptyWorkspace();
    workspace.projects = [];
    workspace.currentProjectId = undefined;
    await store.save('real', workspace);
    const fetch = vi.fn(async () => ({
      conversations: [],
      tasks: [],
      detail: '空来源',
    }));
    const service = new AppService(store, {
      codexSource: {
        id: 'empty',
        name: 'empty',
        capabilities: {
          rules: false,
          taskReturn: true,
          sessionDiscovery: true,
          historyImport: true,
          activeAnalysis: false,
        },
        fetch,
      },
    });
    const added = await service.addProject('real', {
      name: '部分失败',
      path: projectPath,
      importLegacy: false,
      tools: ['Codex'],
    });
    expect(added.ok).toBe(true);
    expect(added.data?.setupError).toBeTruthy();
    expect(added.data?.project.collaboration?.status).toBe('需要修复');
    const startedAt = added.data?.project.recordingStart?.startedAt;
    expect(startedAt).toBeTruthy();
    expect((await store.load('real')).projects).toHaveLength(1);
    await rm(writerPath, { recursive: true });
    const repaired = await service.installRules('real', added.data!.project.id);
    expect(repaired.ok).toBe(true);
    fetch.mockClear();
    await service.sync('real', added.data!.project.id, 'manual');
    await service.whenAnalysisSettled(added.data!.project.id);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await store.load('real')).analysisRuns).toHaveLength(0);
    expect((await store.load('real')).projects).toHaveLength(1);
    expect(
      (await store.load('real')).projects[0].recordingStart?.startedAt,
    ).toBe(startedAt);
  });

  it('新增资料整理失败后，无变化刷新不重复调用模型', async () => {
    const root = await mkdtemp(
      path.join(os.tmpdir(), 'xuzhou-analysis-retry-'),
    );
    directories.push(root);
    const projectPath = path.join(root, 'project');
    await mkdir(projectPath, { recursive: true });
    const store = new WorkspaceStore(path.join(root, 'data'), os.tmpdir());
    const workspace = emptyWorkspace();
    workspace.projects = [];
    workspace.currentProjectId = undefined;
    await store.save('real', workspace);
    const analyzer = vi.fn(async () => {
      throw new Error('模型未安装');
    });
    const service = new AppService(store, {
      analyzer,
      codexSource: {
        id: 'empty',
        name: 'empty',
        capabilities: {
          rules: false,
          taskReturn: true,
          sessionDiscovery: true,
          historyImport: true,
          activeAnalysis: false,
        },
        fetch: async () => ({
          conversations: [],
          tasks: [],
          detail: '空来源',
        }),
      },
    });
    const added = await service.addProject('real', {
      name: '整理失败重试边界',
      path: projectPath,
      importLegacy: false,
      tools: [],
    });
    expect(added.ok).toBe(true);
    await service.importTasks('real', {
      projectId: added.data!.project.id,
      conversationTitle: '整理失败验收',
      sourceTool: '手动导入',
      sourceRecordId: 'analysis-retry-source',
      markdown: '## 待整理任务\n\n新增资料只整理一次。',
    });
    await store.update('real', (current) => {
      const task = current.tasks.find(
        (item) => item.projectId === added.data!.project.id,
      )!;
      task.analysisPending = true;
    });
    await service.sync('real', added.data!.project.id, 'manual');
    await service.whenAnalysisSettled(added.data!.project.id);
    expect(analyzer).toHaveBeenCalledTimes(1);
    await service.sync('real', added.data!.project.id, 'manual');
    await service.whenAnalysisSettled(added.data!.project.id);
    expect(analyzer).toHaveBeenCalledTimes(1);
    expect((await store.load('real')).analysisRuns).toHaveLength(1);
  });

  it('未选择工具仍完成项目登记并保持进入项目可用', async () => {
    const context = await fixture([]);
    expect(context.added.project.toolSetups).toEqual([]);
    expect(context.added.project.collaboration?.status).toBe('基础准备完成');
    expect(context.added.setupRequests).toEqual([]);
    await expect(
      access(path.join(context.projectPath, 'AGENTS.md')),
    ).resolves.toBeUndefined();
    await expect(
      access(path.join(context.projectPath, '.qoder')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
  });
});

describe('稳定任务身份与离线执行恢复', () => {
  it('重建服务后读取直接回执和执行记录，同版完成不再默认交付', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-delivery-'));
    directories.push(root);
    const projectPath = path.join(root, 'project');
    const dataPath = path.join(root, 'data');
    await mkdir(projectPath, { recursive: true });
    const store = new WorkspaceStore(dataPath, path.join(root, 'exports'));
    const codexSource: SyncAdapter = {
      id: 'empty',
      name: 'empty',
      capabilities: {
        rules: false,
        taskReturn: true,
        sessionDiscovery: true,
        historyImport: true,
        activeAnalysis: false,
      },
      fetch: async () => ({
        conversations: [],
        tasks: [],
        detail: '空来源',
      }),
    };
    const service = new AppService(store, { codexSource });
    const added = await service.addProject('real', {
      name: '离线交付项目',
      path: projectPath,
      importLegacy: false,
      tools: [],
    });
    expect(added.ok).toBe(true);
    const projectId = added.data!.project.id;
    const imported = await service.importTasks('real', {
      projectId,
      conversationTitle: '交付核对',
      sourceTool: '手动导入',
      sourceRecordId: 'offline-delivery',
      markdown:
        '## 执行任务甲\n\n实现甲并记录验证证据。\n\n## 执行任务乙\n\n实现乙并记录验证证据。',
    });
    expect(imported.ok).toBe(true);
    const tasks = imported.data!.tasks.filter(
      (task) => task.projectId === projectId,
    );
    expect(tasks).toHaveLength(2);
    for (const task of tasks) {
      const copied = await service.copyTask('real', task.id);
      expect(copied.ok).toBe(true);
    }
    const beforeClose = await store.load('real');
    const executionTask = beforeClose.tasks.find(
      (task) => task.title === '执行任务甲',
    )!;
    const receiptTask = beforeClose.tasks.find(
      (task) => task.title === '执行任务乙',
    )!;
    const executionIdentity = taskDeliveryIdentity(executionTask);
    const receiptIdentity = taskDeliveryIdentity(receiptTask);
    const protocolDirectory = path.join(projectPath, '.project-task-manager');
    const writerPath = path.join(
      protocolDirectory,
      'scripts',
      'write-record.cjs',
    );
    const index = JSON.parse(
      await readFile(path.join(protocolDirectory, 'index.json'), 'utf8'),
    ) as {
      records: Array<{
        id: string;
        kind: string;
        fileName: string;
        taskVersion?: number;
        contentFingerprint?: string;
      }>;
    };
    const specEntry = index.records.find(
      (record) => record.kind === 'task-spec',
    )!;
    expect(specEntry.taskVersion).toBe(1);
    expect(specEntry.contentFingerprint).toMatch(/^[a-f0-9]{64}$/);
    const spec = parseProjectRecordMarkdown(
      await readFile(path.join(protocolDirectory, specEntry.fileName), 'utf8'),
    );
    expect(spec.record).toMatchObject({
      protocol: PROJECT_PROTOCOL_NAME,
      kind: 'task-spec',
      projectId,
      taskVersion: 1,
      contentFingerprint: expect.stringMatching(/^[a-f0-9]{64}$/),
    });

    await runProjectScript(writerPath, projectPath, {
      id: 'offline-start',
      kind: 'execution-record',
      taskId: executionTask.id,
      taskVersion: executionIdentity.taskVersion,
      contentFingerprint: executionIdentity.contentFingerprint,
      phase: '开始',
      summary: '开始实现甲',
      content: '尚未结束，结果保持未知。',
      sourceTool: 'Codex',
    });
    await runProjectScript(writerPath, projectPath, {
      id: 'offline-direct-receipt',
      kind: 'development-receipt',
      taskId: receiptTask.id,
      taskVersion: receiptIdentity.taskVersion,
      contentFingerprint: receiptIdentity.contentFingerprint,
      deliveryMethod: 'direct-file',
      outcome: '完成',
      summary: '乙已直接交付',
      content: '已修改并检查乙；该回执不代表用户验收通过。',
      sourceTool: 'Codex',
    });

    const reopened = new AppService(store, { codexSource });
    const firstSync = await reopened.sync('real', projectId, 'startup');
    await reopened.whenAnalysisSettled(projectId);
    expect(firstSync.ok).toBe(true);
    expect(firstSync.data!.protocolRecords).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: 'offline-start',
          kind: 'execution-record',
          phase: '开始',
        }),
        expect.objectContaining({
          id: 'offline-direct-receipt',
          kind: 'development-receipt',
          deliveryMethod: 'direct-file',
        }),
      ]),
    );
    expect(
      defaultDeliveryExclusionReason(
        firstSync.data!.tasks.find((task) => task.id === receiptTask.id)!,
        firstSync.data!,
      ),
    ).toBe('当前版本已有完成反馈');
    const firstPlan = buildExportPlan(firstSync.data!, {
      projectId,
      scope: {
        kind: 'conversation',
        conversationId: executionTask.conversationId!,
      },
    });
    expect(firstPlan.files.flatMap((file) => file.taskIds)).toEqual([
      executionTask.id,
    ]);

    await runProjectScript(writerPath, projectPath, {
      id: 'offline-end',
      kind: 'execution-record',
      taskId: executionTask.id,
      taskVersion: executionIdentity.taskVersion,
      contentFingerprint: executionIdentity.contentFingerprint,
      phase: '结束',
      previousExecutionRecordId: 'offline-start',
      outcome: '完成',
      summary: '甲已结束',
      content: '已修改并检查甲；该回执不代表用户验收通过。',
      sourceTool: 'Codex',
    });
    const reopenedAgain = new AppService(store, { codexSource });
    const secondSync = await reopenedAgain.sync('real', projectId, 'startup');
    await reopenedAgain.whenAnalysisSettled(projectId);
    expect(secondSync.ok).toBe(true);
    for (const task of secondSync.data!.tasks.filter(
      (item) => item.projectId === projectId,
    )) {
      expect(taskRecordState(task, secondSync.data!)).toBe('有开发反馈');
      expect(defaultDeliveryExclusionReason(task, secondSync.data!)).toBe(
        '当前版本已有完成反馈',
      );
    }
    const finalPlan = buildExportPlan(secondSync.data!, {
      projectId,
      scope: {
        kind: 'conversation',
        conversationId: executionTask.conversationId!,
      },
    });
    expect(finalPlan.files).toEqual([]);
    expect(finalPlan.excludedItems).toHaveLength(2);
    expect(
      finalPlan.excludedItems.every(
        (item) => item.reason === '当前版本已有完成反馈',
      ),
    ).toBe(true);
  });
});

describe('虚拟项目场景与真实导出', () => {
  it('演示刷新保持固定四个来源对话，不注入同步契约样例', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-demo-refresh-'));
    directories.push(root);
    const store = new WorkspaceStore(path.join(root, 'data'), root);
    const service = new AppService(store);

    const first = await service.sync('demo', DEMO_PORTFOLIO_ID, 'manual');
    expect(first.ok).toBe(true);
    expect(
      first.data!.conversations.filter(
        (item) => item.projectId === DEMO_PORTFOLIO_ID,
      ),
    ).toHaveLength(4);
    expect(
      first.data!.conversations.some(
        (item) => item.title === '同步契约样例（空对话）',
      ),
    ).toBe(false);

    const repeated = await service.sync('demo', DEMO_PORTFOLIO_ID, 'manual');
    expect(repeated.ok).toBe(true);
    expect(
      repeated.data!.conversations.filter(
        (item) => item.projectId === DEMO_PORTFOLIO_ID,
      ),
    ).toHaveLength(4);
    expect(repeated.data!.tasks).toHaveLength(29);
  });

  it('模拟、重置和演示导出均不改变真实工作区', async () => {
    const root = await mkdtemp(
      path.join(os.tmpdir(), 'xuzhou-demo-isolation-'),
    );
    directories.push(root);
    const output = path.join(root, 'exports');
    const store = new WorkspaceStore(path.join(root, 'data'), output);
    const service = new AppService(store);
    const real = emptyWorkspace();
    real.projects[0].name = '真实项目保持不变';
    await store.save('real', real);
    const realBefore = await store.load('real');

    expect(
      await service.demoScenario('real', 'incremental-task'),
    ).toMatchObject({
      ok: false,
      error: '演示场景只能用于演示工作区',
    });
    expect((await service.demoScenario('demo', 'incremental-task')).ok).toBe(
      true,
    );
    expect((await service.demoScenario('demo', 'incremental-task')).ok).toBe(
      true,
    );
    let demo = await store.load('demo');
    expect(
      demo.tasks.filter((task) => task.id === `${DEMO_PORTFOLIO_ID}_T13`),
    ).toHaveLength(1);

    const reset = await service.resetDemo();
    expect(reset.ok).toBe(true);
    demo = reset.data!;
    expect(demo.tasks).toHaveLength(29);
    expect(demo.proposals).toHaveLength(6);
    const exported = await service.exportTasks('demo', {
      projectId: DEMO_PORTFOLIO_ID,
      taskIds: [DEMO_TASK_IDS[10]],
      versions: { [DEMO_TASK_IDS[10]]: 1 },
      format: 'merged',
      directory: output,
    });
    expect(exported.ok).toBe(true);
    const actual = exported.data!.exports.at(-1)!;
    expect(path.basename(actual.filePath)).not.toMatch(/演示|demo/i);
    expect(await readFile(actual.filePath, 'utf8')).toContain(
      '让访客在不离开商品页的情况下查看商品细节',
    );
    const states = exported
      .data!.tasks.filter((task) => task.projectId === DEMO_PORTFOLIO_ID)
      .map((task) => taskRecordState(task, exported.data!));
    expect(states.filter((state) => state === '未导出')).toHaveLength(6);
    expect(
      states.filter((state) => state === '已导出' || state === '有开发反馈'),
    ).toHaveLength(6);
    expect(
      exported.data!.exports.filter((record) => !record.filePath),
    ).toHaveLength(4);
    expect(await store.load('real')).toEqual(realBefore);
  });

  it('示例批次可据快照重新生成文件，批准合并不修改旧快照', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-demo-export-'));
    directories.push(root);
    const output = path.join(root, 'exports');
    const store = new WorkspaceStore(path.join(root, 'data'), output);
    const service = new AppService(store);
    const restored = await service.restoreExport(
      'demo',
      DEMO_BATCH_IDS[0],
      output,
    );
    expect(restored.ok).toBe(true);
    expect(path.basename(restored.data!.filePath)).toBe(
      '商品独立站-商品浏览-B01.md',
    );
    expect(await readFile(restored.data!.filePath, 'utf8')).toContain(
      '商品卡片',
    );
    const snapshots = structuredClone(restored.data!.workspace.exports);
    const merged = await service.decideProposal('demo', {
      proposalId: DEMO_MERGE_PROPOSAL_ID,
      action: '通过',
    });
    expect(merged.ok).toBe(true);
    expect(
      merged.data!.proposals.find((item) => item.id === DEMO_MERGE_PROPOSAL_ID)
        ?.status,
    ).toBe('已通过');
    expect(
      merged.data!.proposals.filter((item) => item.status === '待审批'),
    ).toHaveLength(5);
    expect(
      merged.data!.tasks.find((task) => task.id === DEMO_TASK_IDS[1])
        ?.replacedByTaskId,
    ).toBeTruthy();
    expect(
      merged.data!.tasks.find((task) => task.id === DEMO_TASK_IDS[2])
        ?.replacedByTaskId,
    ).toBeTruthy();
    expect(merged.data!.tasks).toHaveLength(30);
    expect(merged.data!.exports).toEqual(snapshots);

    await service.resetDemo();
    const independent = await service.decideProposal('demo', {
      proposalId: DEMO_MERGE_PROPOSAL_ID,
      action: '拒绝',
    });
    expect(independent.ok).toBe(true);
    expect(independent.data!.tasks).toHaveLength(29);
    expect(independent.data!.tasks.some((task) => task.replacedByTaskId)).toBe(
      false,
    );
    expect(await store.load('real')).toMatchObject({ tasks: [] });
  });
});
