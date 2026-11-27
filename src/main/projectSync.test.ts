import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  WORKSPACE_SCHEMA_VERSION,
  emptyWorkspace,
  type FeatureModule,
  type Requirement,
  type Task,
  type Workspace,
  type WorkspaceChangeEvent,
} from '../shared/model';
import { initialToolSetup } from '../shared/toolSetup';
import {
  PROJECT_PROTOCOL_DIRECTORY,
  type DevelopmentReceiptRecord,
  type ProjectProtocolRecord,
} from '../shared/projectProtocol';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  clipboard: { writeText: vi.fn() },
  dialog: {},
  shell: {},
}));

import { AppService, type AppServiceOptions } from './service';
import { WorkspaceStore } from './store';
import { ProjectFileStore } from './projectFiles';
import { CodexSyncAdapter } from './codexSource';
import type { SyncAdapter, SyncAdapterResult } from './adapters';
import {
  AnalysisExecutionError,
  analysisInputFingerprint,
  type AnalysisInput,
  type AnalysisOutput,
} from './aiAnalyzer';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories.splice(0).map((directory) =>
      rm(directory, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      }),
    ),
  );
});

function task(): Task {
  return {
    id: 'task_a',
    projectId: 'project_a',
    conversationId: 'conversation_a',
    title: '已导出任务',
    body: '正式正文',
    acceptance: ['验收'],
    dependencies: [],
    requirementIds: [],
    featureModuleIds: [],
    status: '待执行',
    difficulty: { level: '简单', source: '人工', basis: '人工评估' },
    verification: { status: '未核实', evidence: '' },
    versions: [
      {
        id: 'version_a',
        version: 1,
        title: '已导出任务',
        body: '正式正文',
        acceptance: ['验收'],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    sourceOccurrenceIds: [],
    archived: false,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function oldAutoTask(
  id: string,
  title: string,
  body: string,
  overrides: Partial<Task> = {},
): Task {
  return {
    ...task(),
    id,
    conversationId: 'conversation_auto',
    title,
    body,
    sourceOccurrenceIds: [`occurrence_${id}`],
    sourceRecordId: `message_${id}`,
    sourceMessageId: `message_${id}`,
    sourceContentFingerprint: `fingerprint_${id}`,
    versions: [
      {
        id: `version_${id}`,
        version: 1,
        title,
        body,
        acceptance: [],
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

function autoAdapter(
  sourceTask: Task,
  additionalTasks: Task[] = [],
): SyncAdapter {
  return {
    id: 'legacy-auto',
    name: 'legacy-auto',
    capabilities: {
      rules: false,
      taskReturn: true,
      sessionDiscovery: true,
      historyImport: true,
      activeAnalysis: false,
    },
    fetch: async () => ({
      conversations: [
        {
          id: 'conversation_auto',
          projectId: 'project_a',
          sourceTool: 'Codex',
          sourceConversationId: 'source_auto',
          title: '旧自动对话',
          syncedAt: '2026-01-02T00:00:00.000Z',
          sourceType: 'adapter',
          syncStatus: '已同步',
        },
      ],
      tasks: [sourceTask, ...additionalTasks],
      occurrences: [sourceTask, ...additionalTasks].map((task) => ({
        id: task.sourceOccurrenceIds[0],
        conversationSourceId: 'conversation_auto',
        sourceTool: 'Codex',
        sourceRecordId: task.sourceRecordId!,
        sourceFingerprint: task.sourceContentFingerprint!,
        sourceContentFingerprint: task.sourceContentFingerprint!,
        sourceSnapshot: task.body,
      })),
      detail: '旧自动来源',
    }),
  };
}

function requirement(): Requirement {
  return {
    id: 'requirement_a',
    projectId: 'project_a',
    title: '需求甲',
    description: '描述',
    status: '已确认',
    scope: '范围',
    acceptance: ['验收'],
    pendingItems: [],
    featureModuleIds: [],
    taskIds: ['task_a'],
    clarificationAnswers: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

function moduleValue(): FeatureModule {
  return {
    id: 'module_a',
    projectId: 'project_a',
    name: '模块甲',
    description: '模块描述',
    requirementIds: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

async function fixture(
  codexSource?: SyncAdapter,
  projectFiles?: ProjectFileStore,
  options: AppServiceOptions = {},
): Promise<{
  root: string;
  projectPath: string;
  store: WorkspaceStore;
  service: AppService;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-sync-'));
  directories.push(root);
  const projectPath = path.join(root, 'project');
  const home = path.join(root, 'codex-home');
  await mkdir(projectPath);
  await mkdir(path.join(home, 'sessions'), { recursive: true });
  const store = new WorkspaceStore(path.join(root, 'workspace'), root);
  const source = codexSource || {
    id: 'empty',
    name: 'empty',
    capabilities: {
      rules: false,
      taskReturn: true,
      sessionDiscovery: true,
      historyImport: true,
      activeAnalysis: false,
    },
    fetch: async (): Promise<SyncAdapterResult> => ({
      conversations: [],
      tasks: [],
      detail: '空来源',
    }),
  };
  const service = new AppService(store, {
    projectFiles,
    codexSource: source,
    ...options,
  });
  const workspace: Workspace = {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    kind: 'real',
    currentProjectId: 'project_a',
    projects: [
      {
        id: 'project_a',
        name: '项目甲',
        path: projectPath,
        accessStatus: '已登记',
        source: 'manual',
        createdAt: '2026-01-01T00:00:00.000Z',
        deployment: {
          projectRegistration: '完成',
          rules: '未接入',
          tools: '未接入',
          firstSync: '未同步',
        },
      },
    ],
    conversations: [
      {
        id: 'conversation_a',
        projectId: 'project_a',
        sourceTool: '手动导入',
        sourceConversationId: 'manual_a',
        title: '手动',
        syncedAt: '2026-01-01T00:00:00.000Z',
        sourceType: 'manual',
        syncStatus: '已同步',
      },
    ],
    tasks: [task()],
    sourceOccurrences: [],
    requirements: [],
    featureModules: [],
    proposals: [],
    operationLogs: [],
    analysisRuns: [],
    syncRuns: [],
    exports: [
      {
        id: 'export_a',
        projectId: 'project_a',
        type: '任务',
        filePath: path.join(root, 'snapshot.zip'),
        taskIds: ['task_a'],
        versions: { task_a: 1 },
        createdAt: '2026-01-01T00:00:00.000Z',
        batchId: 'batch_a',
        content: '冻结快照',
        snapshots: [],
      },
    ],
    settings: { defaultExportDirectory: root },
  };
  await store.save('real', workspace);
  return { root, projectPath, store, service };
}

function receipt(
  id = 'receipt_a',
  batchId = 'batch_a',
  taskId = 'task_a',
): DevelopmentReceiptRecord {
  return {
    protocol: 'project-task-manager',
    version: 1,
    id,
    projectId: 'project_a',
    sourceTool: '手动导入',
    createdAt: '2026-01-02T00:00:00.000Z',
    contentVersion: 1,
    status: '已提交',
    kind: 'development-receipt',
    taskId,
    exportBatchId: batchId,
    outcome: '完成',
    summary: '完成',
    content: '回执正文',
  };
}

class FlakyFiles extends ProjectFileStore {
  fail = true;
  calls = 0;
  override async writeRecord(
    ...args: Parameters<ProjectFileStore['writeRecord']>
  ): Promise<string> {
    this.calls += 1;
    if (this.fail) throw new Error('文件系统暂不可用');
    return super.writeRecord(...args);
  }
}

function emptyAnalysisOutput(input: AnalysisInput): AnalysisOutput {
  return {
    protocolVersion: 1,
    projectId: input.projectId,
    sourceSignature: input.sourceSignature,
    items: [],
  };
}

function analysisSourceRef(
  input: AnalysisInput,
): AnalysisInput['sources'][number]['ref'] {
  const source = input.sources.find((item) => item.ref.kind === 'task');
  if (!source) throw new Error('测试输入缺少任务来源');
  return structuredClone(source.ref);
}

function requirementItem(
  input: AnalysisInput,
  confidence = 0.95,
): AnalysisOutput['items'][number] {
  return {
    kind: 'requirement',
    action: 'create',
    title: 'AI 提取需求',
    description: '根据新任务提取的描述',
    scope: '新增需求范围',
    acceptance: ['AI 验收项'],
    confidence,
    sourceRefs: [analysisSourceRef(input)],
  };
}

function taskLinkItem(
  input: AnalysisInput,
  taskId: string,
  dependencies: string[] = [],
  confidence = 0.95,
  requirementIds: string[] = [],
): AnalysisOutput['items'][number] {
  return {
    kind: 'task-link',
    action: 'relate',
    taskId,
    requirementIds,
    featureModuleIds: [],
    dependencies,
    confidence,
    sourceRefs: [analysisSourceRef(input)],
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const manualAnalysis = {
  projectId: 'project_a',
  scope: '统一刷新',
  input: '手动整理',
};

async function pendingAnalysisFixture(
  analyzer: NonNullable<AppServiceOptions['analyzer']>,
) {
  const value = await fixture(undefined, undefined, { analyzer });
  await value.store.update('real', (workspace) => {
    workspace.tasks.find((item) => item.id === 'task_a')!.analysisPending =
      true;
  });
  return value;
}

async function organize(service: AppService) {
  const started = await service.startAnalysis('real', manualAnalysis);
  expect(started.ok).toBe(true);
  await service.whenAnalysisSettled('project_a');
}

describe('C05-C07 服务同步与 outbox', () => {
  it('正式需求/模块先落库，文件失败返回成功但标记待同步，sync 幂等重试', async () => {
    const files = new FlakyFiles();
    const { service, store, projectPath } = await fixture(undefined, files);
    const saved = await service.saveRequirement('real', requirement());
    expect(saved.ok).toBe(true);
    const pending = await store.load('real');
    expect(pending.requirements[0].title).toBe('需求甲');
    expect(pending.projectChanges?.[0].status).toBe('待同步');
    expect(pending.outbox?.[0].status).toBe('失败');
    expect(pending.outbox?.[0].attempts).toBe(1);
    const recordId = pending.outbox![0].recordId;

    await service.saveRequirement('real', {
      ...requirement(),
      title: '需求甲（第二次提交）',
    });
    const revised = await store.load('real');
    expect(revised.outbox).toHaveLength(1);
    expect(revised.outbox?.[0].recordId).toBe(recordId);
    expect(revised.outbox?.[0].record.contentVersion).toBe(2);
    expect(
      revised.outbox?.[0].record.kind === 'requirement-change' &&
        revised.outbox?.[0].record.previousValue?.title,
    ).toBe('需求甲');

    files.fail = false;
    const sync = await service.sync('real', 'project_a', 'startup');
    expect(sync.ok).toBe(true);
    const sent = await store.load('real');
    expect(sent.outbox).toEqual([]);
    expect(sent.projectChanges?.[0].status).toBe('已提交');
    expect(sent.syncRuns.at(-1)?.status).toBe('成功');
    const before = (
      await readdir(path.join(projectPath, PROJECT_PROTOCOL_DIRECTORY))
    ).filter((name) => name.endsWith('.md'));
    await service.sync('real', 'project_a');
    const after = (
      await readdir(path.join(projectPath, PROJECT_PROTOCOL_DIRECTORY))
    ).filter((name) => name.endsWith('.md'));
    expect(after).toEqual(before);
    expect(
      (await store.load('real')).protocolRecords?.filter(
        (record) => record.id === recordId,
      ),
    ).toHaveLength(1);

    await service.saveRequirement('real', {
      ...requirement(),
      title: '需求甲（已消费后的新变更）',
    });
    const nextChange = await store.load('real');
    expect(nextChange.projectChanges).toHaveLength(2);
    expect(nextChange.projectChanges?.[1].id).not.toBe(recordId);
    expect(nextChange.projectChanges?.[1].previousVersion).toBe(2);

    const same = await service.saveModule('real', moduleValue());
    expect(same.ok).toBe(true);
    const withModule = await store.load('real');
    expect(withModule.outbox).toEqual([]);
    expect(withModule.projectChanges).toHaveLength(3);
    const moduleCount = (
      await readdir(path.join(projectPath, PROJECT_PROTOCOL_DIRECTORY))
    ).filter((name) => name.endsWith('.md')).length;
    await service.saveModule('real', {
      ...moduleValue(),
      updatedAt: '2027-01-01T00:00:00.000Z',
    });
    expect(
      (
        await readdir(path.join(projectPath, PROJECT_PROTOCOL_DIRECTORY))
      ).filter((name) => name.endsWith('.md')),
    ).toHaveLength(moduleCount);
  });

  it('编辑任务关联时同步维护需求的反向关联', async () => {
    const { service, store } = await fixture();
    await store.update('real', (workspace) => {
      workspace.requirements.push({ ...requirement(), taskIds: [] });
      workspace.featureModules.push(moduleValue());
    });
    const linked = await service.updateTask('real', 'task_a', {
      requirementIds: ['requirement_a'],
      featureModuleIds: ['module_a'],
    });
    expect(linked.ok).toBe(true);
    let saved = await store.load('real');
    expect(saved.requirements[0].taskIds).toEqual(['task_a']);
    expect(saved.tasks[0].featureModuleIds).toEqual(['module_a']);

    const unlinked = await service.updateTask('real', 'task_a', {
      requirementIds: [],
      featureModuleIds: [],
    });
    expect(unlinked.ok).toBe(true);
    saved = await store.load('real');
    expect(saved.requirements[0].taskIds).toEqual([]);
    expect(saved.tasks[0].featureModuleIds).toEqual([]);
  });

  it('同步导入有效回执并关联 taskId/exportBatchId，重复同步不重复', async () => {
    const { service, store, projectPath } = await fixture();
    const files = new ProjectFileStore();
    await files.writeRecord(projectPath, 'project_a', receipt());
    const first = await service.sync('real', 'project_a');
    expect(first.ok).toBe(true);
    const saved = await store.load('real');
    expect(saved.protocolRecords?.[0].status).toBe('已关联');
    expect(saved.tasks[0].developmentReceiptIds).toEqual(['receipt_a']);
    expect(saved.tasks[0].exportBatchId).toBe('batch_a');
    expect(saved.syncRuns.at(-1)?.status).toBe('成功');
    await service.sync('real', 'project_a');
    expect((await store.load('real')).protocolRecords).toHaveLength(1);
    expect((await store.load('real')).tasks[0].developmentReceiptIds).toEqual([
      'receipt_a',
    ]);
  });

  it('兼容没有 batchId 的旧导出记录，允许回执引用其稳定记录 ID', async () => {
    const { service, store, projectPath } = await fixture();
    await store.update('real', (workspace) => {
      delete workspace.exports[0].batchId;
    });
    await new ProjectFileStore().writeRecord(
      projectPath,
      'project_a',
      receipt('receipt_legacy', 'export_a'),
    );
    const result = await service.sync('real', 'project_a');
    await service.whenAnalysisSettled('project_a');
    expect(result.ok).toBe(true);
    const saved = await store.load('real');
    expect(saved.protocolRecords?.[0].status).toBe('已关联');
    expect(saved.tasks[0].developmentReceiptIds).toEqual(['receipt_legacy']);
    expect(saved.tasks[0].exportBatchId).toBe('export_a');
  });

  it('无效回执进入待核对，不关联任务且不覆盖冻结快照', async () => {
    const { service, store, projectPath } = await fixture();
    await new ProjectFileStore().writeRecord(
      projectPath,
      'project_a',
      receipt('bad_receipt', 'missing_batch'),
    );
    const result = await service.sync('real', 'project_a');
    expect(result.ok).toBe(true);
    const saved = await store.load('real');
    expect(saved.protocolRecords ?? []).toEqual([]);
    expect(saved.tasks[0].developmentReceiptIds).toBeUndefined();
    expect(saved.protocolIssues?.[0]).toMatchObject({
      code: 'invalid-reference',
      status: '待核对',
      recordId: 'bad_receipt',
    });
    expect(saved.proposals[0].status).toBe('待审批');
    expect(saved.syncRuns.at(-1)?.status).toBe('部分成功');
    expect(saved.exports[0].content).toBe('冻结快照');
    expect(saved.tasks[0].body).toBe('正式正文');
  });

  it('Codex 与协议读取任一失败均部分成功，路径失效不采集', async () => {
    const failing: SyncAdapter = {
      id: 'failing',
      name: 'failing',
      capabilities: {
        rules: false,
        taskReturn: false,
        sessionDiscovery: false,
        historyImport: false,
        activeAnalysis: false,
      },
      fetch: async (): Promise<SyncAdapterResult> => {
        throw new Error('无权限');
      },
    };
    const { service, store } = await fixture(failing);
    const result = await service.sync('real');
    expect(result.ok).toBe(true);
    const saved = await store.load('real');
    expect(saved.syncRuns.at(-1)?.status).toBe('部分成功');
    expect(saved.syncRuns.at(-1)?.detail).toContain('无权限');
    expect(saved.projects[0].deployment.tools).toBe('未接入');
  });

  it('启动与手动同项目 sync 去重，且 all 与 project 范围合并', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const fetch = vi.fn(async (): Promise<SyncAdapterResult> => {
      await gate;
      return { conversations: [], tasks: [], detail: '一次采集' };
    });
    const adapter: SyncAdapter = {
      id: 'gate',
      name: 'gate',
      capabilities: {
        rules: false,
        taskReturn: false,
        sessionDiscovery: true,
        historyImport: true,
        activeAnalysis: false,
      },
      fetch,
    };
    const { service, store } = await fixture(adapter);
    const startup = service.sync('real', 'project_a', 'startup');
    const manual = service.sync('real', 'project_a', 'manual');
    await Promise.resolve();
    release();
    const [first, second] = await Promise.all([startup, manual]);
    expect(first.ok && second.ok).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await store.load('real')).syncRuns).toHaveLength(1);

    let releaseAll!: () => void;
    const allGate = new Promise<void>((resolve) => {
      releaseAll = resolve;
    });
    const allFetch = vi.fn(async (): Promise<SyncAdapterResult> => {
      await allGate;
      return { conversations: [], tasks: [], detail: 'all' };
    });
    const allAdapter: SyncAdapter = { ...adapter, fetch: allFetch };
    const secondFixture = await fixture(allAdapter);
    const projectSync = secondFixture.service.sync(
      'real',
      'project_a',
      'startup',
    );
    const allSync = secondFixture.service.sync('real', undefined, 'manual');
    await Promise.resolve();
    releaseAll();
    await Promise.all([projectSync, allSync]);
    expect(allFetch).toHaveBeenCalledTimes(1);
    expect((await secondFixture.store.load('real')).syncRuns).toHaveLength(1);
  });

  it('项目协议半写入被保留为问题，修复后下次同步自动导入', async () => {
    const { service, store, projectPath } = await fixture();
    const files = new ProjectFileStore();
    await files.writeRecord(projectPath, 'project_a', receipt());
    const directory = path.join(projectPath, PROJECT_PROTOCOL_DIRECTORY);
    const markdownName = (await readdir(directory)).find((name) =>
      name.endsWith('.md'),
    )!;
    const markdownPath = path.join(directory, markdownName);
    const raw = await readFile(markdownPath, 'utf8');
    await rm(path.join(directory, 'index.json'));
    await service.sync('real');
    expect((await store.load('real')).protocolRecords ?? []).toEqual([]);
    expect((await store.load('real')).protocolIssues?.[0].code).toBe('partial');
    await files.writeRecord(projectPath, 'project_a', receipt());
    await service.sync('real');
    expect((await store.load('real')).protocolRecords).toHaveLength(1);
    expect((await store.load('real')).protocolIssues?.[0].status).toBe(
      '已解决',
    );
    expect(await readFile(markdownPath, 'utf8')).toBe(raw);
  });

  it('协议记录 ID 不能跨项目导入', async () => {
    const { service, store, projectPath } = await fixture();
    const foreign: ProjectProtocolRecord = {
      ...receipt(),
      id: 'foreign',
      projectId: 'project_b',
    };
    await store.update('real', (workspace) => {
      workspace.protocolRecords = [foreign];
    });
    await new ProjectFileStore().writeRecord(projectPath, 'project_a', {
      ...receipt(),
      id: 'foreign',
    });
    await service.sync('real');
    const saved = await store.load('real');
    expect(saved.tasks[0].developmentReceiptIds).toBeUndefined();
    expect(
      saved.protocolIssues?.some(
        (issue) =>
          issue.code === 'invalid-reference' && issue.recordId === 'foreign',
      ),
    ).toBe(true);
  });
});

describe('C08-C09 服务增量分析与统一刷新', () => {
  it('无新增资料时，即使存在代码上下文也不调用 analyzer', async () => {
    const analyzer = vi.fn(async (input: AnalysisInput) =>
      emptyAnalysisOutput(input),
    );
    const { service, store, projectPath } = await fixture(
      undefined,
      undefined,
      {
        analyzer,
      },
    );
    await writeFile(path.join(projectPath, 'README.md'), '# 项目说明', 'utf8');
    const events: WorkspaceChangeEvent[] = [];
    service.onWorkspaceChanged((event) => events.push(event));

    await organize(service);

    expect(analyzer).not.toHaveBeenCalled();
    expect((await store.load('real')).analysisRuns).toEqual([]);
    expect(events).toEqual([]);
  });

  it('新任务触发一次可追溯分析，重复手动整理不重复调用', async () => {
    const analyzer = vi.fn(async (input: AnalysisInput) =>
      emptyAnalysisOutput(input),
    );
    const { service, store } = await pendingAnalysisFixture(analyzer);

    await organize(service);
    await organize(service);

    expect(analyzer).toHaveBeenCalledTimes(1);
    const saved = await store.load('real');
    expect(saved.tasks[0].analysisPending).toBe(false);
    expect(saved.analysisRuns).toHaveLength(1);
    expect(saved.analysisRuns[0]).toMatchObject({
      projectId: 'project_a',
      mode: 'adapter',
      status: '成功',
      isDemo: false,
    });
    expect(saved.analysisRuns[0].input).toBe(
      analysisInputFingerprint(analyzer.mock.calls[0][0]),
    );
    expect(saved.analysisCaches?.project_a).toBe(
      analysisInputFingerprint(analyzer.mock.calls[0][0]),
    );
  });

  it('并发 startAnalysis 合并为一次 analyzer 调用', async () => {
    const started = deferred<void>();
    const gate = deferred<AnalysisOutput>();
    const analyzer = vi.fn(async (_input: AnalysisInput) => {
      started.resolve();
      return gate.promise;
    });
    const { service, store } = await pendingAnalysisFixture(analyzer);

    const requests = Promise.all([
      service.startAnalysis('real', manualAnalysis),
      service.startAnalysis('real', manualAnalysis),
      service.startAnalysis('real', manualAnalysis),
    ]);
    await started.promise;
    gate.resolve(emptyAnalysisOutput(analyzer.mock.calls[0][0]));
    const responses = await requests;
    expect(responses.every((result) => result.ok)).toBe(true);
    await service.whenAnalysisSettled('project_a');

    expect(analyzer).toHaveBeenCalledTimes(1);
    expect((await store.load('real')).analysisRuns).toHaveLength(1);
  });

  it.each([
    {
      code: 'not-logged-in' as const,
      message: 'Qoder CLI 未登录或登录已失效',
    },
    { code: 'failed' as const, message: 'AI 整理失败，可重试' },
  ])('analyzer $code 时运行失败且任务保留待整理', async ({ code, message }) => {
    const analyzer = vi.fn(async (): Promise<AnalysisOutput> => {
      throw new AnalysisExecutionError(code, message);
    });
    const { service, store } = await pendingAnalysisFixture(analyzer);

    await organize(service);

    const saved = await store.load('real');
    expect(analyzer).toHaveBeenCalledTimes(1);
    expect(saved.tasks[0].analysisPending).toBe(true);
    expect(saved.analysisCaches?.project_a).toBeUndefined();
    expect(saved.analysisRuns).toHaveLength(1);
    expect(saved.analysisRuns[0]).toMatchObject({
      status: '失败',
      error: message,
      output: '未修改正式整理结果，资料保留待整理',
    });
    expect(saved.requirements).toEqual([]);
  });

  it('低置信度需求、模块和任务关联只进入 proposals', async () => {
    const analyzer = vi.fn(
      async (input: AnalysisInput): Promise<AnalysisOutput> => ({
        ...emptyAnalysisOutput(input),
        items: [
          requirementItem(input, 0.6),
          {
            kind: 'module',
            action: 'create',
            name: '候选模块',
            aliases: ['候选别名'],
            description: '候选模块描述',
            requirementIds: [],
            confidence: 0.6,
            sourceRefs: [analysisSourceRef(input)],
          },
          taskLinkItem(input, 'task_a', [], 0.6, ['requirement_a']),
        ],
      }),
    );
    const { service, store } = await pendingAnalysisFixture(analyzer);
    await store.update('real', (workspace) => {
      workspace.requirements.push(requirement());
    });

    await organize(service);

    const saved = await store.load('real');
    expect(saved.requirements).toEqual([requirement()]);
    expect(saved.featureModules).toEqual([]);
    expect(saved.tasks[0].requirementIds).toEqual([]);
    expect(saved.proposals).toHaveLength(3);
    expect(saved.proposals.every((item) => item.status === '待审批')).toBe(
      true,
    );
    expect(saved.projectChanges ?? []).toEqual([]);
    expect(saved.tasks[0].analysisPending).toBe(false);
    expect(saved.analysisRuns[0].status).toBe('成功');
  });

  it('已确认需求内容变化不被覆盖而进入冲突提案', async () => {
    const analyzer = vi.fn(
      async (input: AnalysisInput): Promise<AnalysisOutput> => ({
        ...emptyAnalysisOutput(input),
        items: [
          {
            kind: 'requirement',
            action: 'update',
            requirementId: 'requirement_a',
            title: '需求甲（AI 改写）',
            description: 'AI 改写描述',
            scope: 'AI 扩大范围',
            acceptance: ['AI 新验收'],
            confidence: 0.99,
            sourceRefs: [analysisSourceRef(input)],
          },
        ],
      }),
    );
    const { service, store } = await pendingAnalysisFixture(analyzer);
    await store.update('real', (workspace) => {
      workspace.requirements.push(requirement());
    });

    await organize(service);

    const saved = await store.load('real');
    expect(saved.requirements).toEqual([requirement()]);
    expect(saved.projectChanges ?? []).toEqual([]);
    expect(saved.proposals).toHaveLength(1);
    expect(saved.proposals[0]).toMatchObject({
      type: '冲突',
      title: '已确认需求可能变化：需求甲（AI 改写）',
      status: '待审批',
    });
  });

  it('任务依赖形成循环时不应用该组依赖', async () => {
    const analyzer = vi.fn(
      async (input: AnalysisInput): Promise<AnalysisOutput> => ({
        ...emptyAnalysisOutput(input),
        items: [
          taskLinkItem(input, 'task_a', ['task_b']),
          taskLinkItem(input, 'task_b', ['task_a']),
        ],
      }),
    );
    const { service, store } = await pendingAnalysisFixture(analyzer);
    await store.update('real', (workspace) => {
      workspace.tasks.push({
        ...task(),
        id: 'task_b',
        title: '任务乙',
        versions: [{ ...task().versions[0], id: 'version_b' }],
      });
    });

    await organize(service);

    const saved = await store.load('real');
    expect(
      saved.tasks.find((item) => item.id === 'task_a')?.dependencies,
    ).toEqual(['task_b']);
    expect(
      saved.tasks.find((item) => item.id === 'task_b')?.dependencies,
    ).toEqual([]);
    expect(saved.proposals).toHaveLength(1);
    expect(saved.proposals[0]).toMatchObject({
      type: '依赖',
      status: '待审批',
    });
    expect(saved.proposals[0].reason).toContain('循环');
  });

  it('analyzer 等待期间来源改变时丢弃结果并保留资料待整理', async () => {
    const started = deferred<void>();
    const gate = deferred<AnalysisOutput>();
    const analyzer = vi.fn(async (_input: AnalysisInput) => {
      started.resolve();
      return gate.promise;
    });
    const { service, store } = await pendingAnalysisFixture(analyzer);
    const request = service.startAnalysis('real', manualAnalysis);
    await started.promise;
    await store.update('real', (workspace) => {
      workspace.tasks[0].body = '分析期间新增的正式正文';
      workspace.tasks[0].analysisPending = true;
    });
    gate.resolve({
      ...emptyAnalysisOutput(analyzer.mock.calls[0][0]),
      items: [requirementItem(analyzer.mock.calls[0][0])],
    });
    expect((await request).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');

    const saved = await store.load('real');
    expect(saved.tasks[0].body).toBe('分析期间新增的正式正文');
    expect(saved.tasks[0].analysisPending).toBe(true);
    expect(saved.requirements).toEqual([]);
    expect(saved.proposals).toEqual([]);
    expect(saved.analysisCaches?.project_a).toBeUndefined();
    expect(saved.analysisRuns[0].status).toBe('失败');
    expect(saved.analysisRuns[0].error).toContain('来源或相关上下文已变化');
  });

  it('工作区事件按真实工作区 kind 发出整理中和已更新状态', async () => {
    const started = deferred<void>();
    const gate = deferred<AnalysisOutput>();
    const analyzer = vi.fn(async (_input: AnalysisInput) => {
      started.resolve();
      return gate.promise;
    });
    const { service } = await pendingAnalysisFixture(analyzer);
    const events: WorkspaceChangeEvent[] = [];
    service.onWorkspaceChanged((event) => events.push(event));

    const request = service.startAnalysis('real', manualAnalysis);
    await started.promise;
    gate.resolve(emptyAnalysisOutput(analyzer.mock.calls[0][0]));
    expect((await request).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');

    expect(events.map((event) => event.status)).toEqual(['整理中', '已更新']);
    expect(events.every((event) => event.kind === 'real')).toBe(true);
    expect(events.every((event) => event.workspace.kind === 'real')).toBe(true);
  });

  it('sync 先返回采集结果，AI 后台完成且重复 sync 不重复分析', async () => {
    const started = deferred<void>();
    const gate = deferred<AnalysisOutput>();
    const analyzer = vi.fn(async (_input: AnalysisInput) => {
      started.resolve();
      return gate.promise;
    });
    const collectedTask: Task = {
      ...task(),
      id: 'task_sync',
      conversationId: 'conversation_sync',
      title: '采集任务',
      body: '采集正文',
      sourceOccurrenceIds: ['occurrence_sync'],
      sourceRecordId: 'record_sync',
      analysisPending: true,
      versions: [{ ...task().versions[0], id: 'version_sync' }],
    };
    const fetch = vi.fn(async (): Promise<SyncAdapterResult> => ({
      conversations: [
        {
          id: 'conversation_sync',
          projectId: 'project_a',
          sourceTool: 'Codex',
          sourceConversationId: 'source_conversation_sync',
          title: '采集对话',
          syncedAt: '2026-01-02T00:00:00.000Z',
          sourceType: 'adapter',
          syncStatus: '已同步',
        },
      ],
      tasks: [collectedTask],
      detail: '采集到一个新任务',
    }));
    const adapter: SyncAdapter = {
      id: 'injected',
      name: 'injected',
      capabilities: {
        rules: false,
        taskReturn: true,
        sessionDiscovery: true,
        historyImport: true,
        activeAnalysis: false,
      },
      fetch,
    };
    const { service, store } = await fixture(adapter, undefined, { analyzer });

    const first = await service.sync('real', 'project_a', 'startup');
    expect(first.ok).toBe(true);
    expect(first.data?.tasks.some((item) => item.id === 'task_sync')).toBe(
      true,
    );
    expect(first.data?.analysisRuns).toEqual([]);
    await started.promise;
    const second = await service.sync('real', 'project_a', 'manual');
    expect(second.ok).toBe(true);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(analyzer).toHaveBeenCalledTimes(1);

    gate.resolve(emptyAnalysisOutput(analyzer.mock.calls[0][0]));
    await service.whenAnalysisSettled('project_a');
    const organized = await store.load('real');
    expect(
      organized.tasks.find((item) => item.id === 'task_sync')?.analysisPending,
    ).toBe(false);
    expect(organized.analysisRuns).toHaveLength(1);
    expect(organized.analysisRuns[0].status).toBe('成功');

    const third = await service.sync('real', 'project_a', 'manual');
    expect(third.ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(analyzer).toHaveBeenCalledTimes(1);
  });
});

describe('C07-C10 真实来源与项目规则集成', () => {
  it('来源对话改名只更新名称，暂时读取失败保留已缓存真实名称', async () => {
    let title = '改名前的对话';
    let titleOrigin: 'source' | 'automatic' = 'source';
    const adapter: SyncAdapter = {
      id: 'rename-source',
      name: 'rename-source',
      capabilities: {
        rules: false,
        taskReturn: true,
        sessionDiscovery: true,
        historyImport: true,
        activeAnalysis: false,
      },
      fetch: async () => ({
        conversations: [
          {
            id: 'conversation_rename',
            projectId: 'project_a',
            sourceTool: 'Codex',
            sourceConversationId: 'source_rename',
            title,
            titleOrigin,
            syncedAt: '2026-01-02T00:00:00.000Z',
            sourceType: 'adapter',
            syncStatus: '已同步',
          },
        ],
        tasks: [],
        detail: '无新增任务',
      }),
    };
    const { service, store } = await fixture(adapter);
    expect((await service.sync('real', 'project_a', 'startup')).ok).toBe(true);
    title = '改名后的对话';
    expect((await service.sync('real', 'project_a', 'manual')).ok).toBe(true);
    const conversations = (await store.load('real')).conversations.filter(
      (item) => item.sourceConversationId === 'source_rename',
    );
    expect(conversations).toHaveLength(1);
    expect(conversations[0].id).toBe('conversation_rename');
    expect(conversations[0].title).toBe('改名后的对话');

    title = '未命名对话 · 01-02 00:00';
    titleOrigin = 'automatic';
    expect((await service.sync('real', 'project_a', 'manual')).ok).toBe(true);
    const cached = (await store.load('real')).conversations.find(
      (item) => item.id === 'conversation_rename',
    );
    expect(cached?.title).toBe('改名后的对话');
    expect(cached?.titleOrigin).toBe('source');

    title = '再次改名后的对话';
    titleOrigin = 'source';
    expect((await service.sync('real', 'project_a', 'manual')).ok).toBe(true);
    const refreshed = (await store.load('real')).conversations.find(
      (item) => item.id === 'conversation_rename',
    );
    expect(refreshed?.title).toBe('再次改名后的对话');
  });

  it('同一条来源拆出的多个任务与普通讨论刷新后保持幂等', async () => {
    const firstTask: Task = {
      ...task(),
      id: 'task_multi_1',
      conversationId: 'conversation_multi',
      title: '任务 01',
      body: '## 任务 01\n正文一',
      sourceOccurrenceIds: ['occurrence_multi'],
      sourceRecordId: 'message_multi',
      sourceMessageId: 'message_multi',
      sourceContentFingerprint: 'fingerprint_multi',
      versions: [
        {
          id: 'version_multi_1',
          version: 1,
          title: '任务 01',
          body: '## 任务 01\n正文一',
          acceptance: [],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
    const secondTask: Task = {
      ...firstTask,
      id: 'task_multi_2',
      title: '任务 02',
      body: '## 任务 02\n正文二',
      sourceRecordId: 'message_multi#markdown-1',
      versions: [
        {
          id: 'version_multi_2',
          version: 1,
          title: '任务 02',
          body: '## 任务 02\n正文二',
          acceptance: [],
          createdAt: '2026-01-01T00:00:00.000Z',
        },
      ],
    };
    const adapter: SyncAdapter = {
      id: 'multi-source',
      name: 'multi-source',
      capabilities: {
        rules: false,
        taskReturn: true,
        sessionDiscovery: true,
        historyImport: true,
        activeAnalysis: false,
      },
      fetch: async () => ({
        conversations: [
          {
            id: 'conversation_multi',
            projectId: 'project_a',
            sourceTool: 'Codex',
            sourceConversationId: 'source_multi',
            title: '多任务来源',
            syncedAt: '2026-01-02T00:00:00.000Z',
            sourceType: 'adapter',
            syncStatus: '已同步',
          },
        ],
        tasks: [firstTask, secondTask],
        occurrences: [
          {
            id: 'occurrence_multi',
            conversationSourceId: 'conversation_multi',
            sourceTool: 'Codex',
            sourceRecordId: 'message_multi',
            sourceFingerprint: 'fingerprint_multi',
            sourceContentFingerprint: 'fingerprint_multi',
            sourceSnapshot: '完整来源原文',
          },
          {
            id: 'occurrence_discussion',
            conversationSourceId: 'conversation_multi',
            sourceTool: 'Codex',
            sourceRecordId: 'message_discussion',
            sourceFingerprint: 'fingerprint_discussion',
            sourceContentFingerprint: 'fingerprint_discussion',
            sourceSnapshot: '普通讨论原文',
          },
        ],
        detail: '两份正式任务书和一条普通讨论',
      }),
    };
    const { service, store } = await fixture(adapter, undefined, {
      analyzer: async (input) => emptyAnalysisOutput(input),
    });
    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    const first = await store.load('real');
    expect(
      first.tasks.filter((item) => item.id.startsWith('task_multi_')),
    ).toHaveLength(2);
    expect(first.sourceOccurrences).toHaveLength(2);
    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    const second = await store.load('real');
    expect(second.tasks).toHaveLength(first.tasks.length);
    expect(second.sourceOccurrences).toHaveLength(2);
  });

  it('存量误导入可预览、确认、恢复且重复同步不重建', async () => {
    const legacy = oldAutoTask(
      'old_chat',
      '普通讨论',
      '我们先讨论一下页面风格',
    );
    const { service, store } = await fixture(autoAdapter(legacy), undefined, {
      analyzer: async (input) => emptyAnalysisOutput(input),
    });
    const initial = await store.load('real');
    initial.conversations.push({
      id: 'conversation_auto',
      projectId: 'project_a',
      sourceTool: 'Codex',
      sourceConversationId: 'source_auto',
      title: '旧自动对话',
      syncedAt: '2026-01-01T00:00:00.000Z',
      sourceType: 'adapter',
      syncStatus: '已同步',
    });
    initial.tasks.push(legacy);
    initial.sourceOccurrences.push({
      id: 'occurrence_old_chat',
      conversationId: 'conversation_auto',
      sourceTool: 'Codex',
      sourceRecordId: 'message_old_chat',
      importedAt: '2026-01-01T00:00:00.000Z',
      sourceFingerprint: 'fingerprint_old_chat',
      sourceContentFingerprint: 'fingerprint_old_chat',
      sourceSnapshot: legacy.body,
    });
    const frozenExport = structuredClone(initial.exports[0]);
    legacy.analysisPending = true;
    await store.save('real', initial);

    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    const beforePreview = await store.load('real');
    expect(
      beforePreview.proposals.some((item) => item.type === '误导入整理'),
    ).toBe(false);
    await store.update('real', (current) => {
      const target = current.tasks.find((item) => item.id === 'old_chat');
      if (target) target.analysisPending = true;
    });
    expect((await service.previewImportCleanup('real', 'project_a')).ok).toBe(
      true,
    );
    const preview = await store.load('real');
    const proposal = preview.proposals.find(
      (item) => item.type === '误导入整理',
    );
    expect(proposal?.sourceTaskIds).toEqual(['old_chat']);
    expect(preview.tasks.find((item) => item.id === 'old_chat')?.archived).toBe(
      false,
    );
    expect(
      preview.tasks.find((item) => item.id === 'old_chat')?.analysisPending,
    ).toBe(true);
    expect(preview.sourceExclusions || []).toEqual([]);
    expect(preview.projects[0].recordingStart).toBeUndefined();

    expect(
      (
        await service.decideProposal('real', {
          proposalId: proposal!.id,
          action: '通过',
        })
      ).ok,
    ).toBe(true);
    const cleaned = await store.load('real');
    expect(cleaned.tasks.find((item) => item.id === 'old_chat')?.archived).toBe(
      true,
    );
    expect(cleaned.sourceExclusions).toHaveLength(1);
    expect(cleaned.sourceOccurrences[0].sourceSnapshot).toBe(legacy.body);
    expect(cleaned.exports[0]).toEqual(frozenExport);
    expect(cleaned.projects[0].recordingStart?.startedAt).toBeTruthy();
    expect(
      cleaned.tasks.find((item) => item.id === 'old_chat')?.analysisPending,
    ).toBe(false);

    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    const repeated = await store.load('real');
    expect(repeated.tasks).toHaveLength(cleaned.tasks.length);
    expect(
      repeated.tasks.find((item) => item.id === 'old_chat')?.archived,
    ).toBe(true);
    expect(repeated.sourceExclusions).toHaveLength(1);

    expect((await service.undoApproval('real', proposal!.id)).ok).toBe(true);
    const restored = await store.load('real');
    expect(
      restored.tasks.find((item) => item.id === 'old_chat')?.archived,
    ).toBe(false);
    expect(restored.sourceExclusions).toEqual([]);
    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    const restoredRepeat = await store.load('real');
    expect(
      restoredRepeat.proposals.filter((item) => item.type === '误导入整理'),
    ).toHaveLength(1);
    expect(
      restoredRepeat.tasks.find((item) => item.id === 'old_chat')?.archived,
    ).toBe(false);
  });

  it('历史整理确认后旧对话新增任务只记录一次且不移动开始节点', async () => {
    const legacy = oldAutoTask('old_history', '历史讨论', '接入前的讨论');
    const added: Task[] = [];
    const { service, store } = await fixture(autoAdapter(legacy, added));
    const initial = await store.load('real');
    initial.conversations.push({
      id: 'conversation_auto',
      projectId: 'project_a',
      sourceTool: 'Codex',
      sourceConversationId: 'source_auto',
      title: '旧自动对话',
      syncedAt: '2026-01-01T00:00:00.000Z',
      sourceType: 'adapter',
      syncStatus: '已同步',
    });
    initial.tasks.push(legacy);
    initial.sourceOccurrences.push({
      id: 'occurrence_old_history',
      conversationId: 'conversation_auto',
      sourceTool: 'Codex',
      sourceRecordId: 'message_old_history',
      importedAt: '2026-01-01T00:00:00.000Z',
      sourceFingerprint: 'fingerprint_old_history',
      sourceContentFingerprint: 'fingerprint_old_history',
      sourceSnapshot: legacy.body,
    });
    await store.save('real', initial);
    expect((await service.previewImportCleanup('real', 'project_a')).ok).toBe(
      true,
    );
    const preview = await store.load('real');
    const proposal = preview.proposals.find(
      (item) => item.type === '误导入整理',
    )!;
    expect(
      (
        await service.decideProposal('real', {
          proposalId: proposal.id,
          action: '通过',
        })
      ).ok,
    ).toBe(true);
    const startedAt = (await store.load('real')).projects[0].recordingStart!
      .startedAt;
    added.push(
      oldAutoTask('new_after_cleanup', '新增正式任务', '# 任务\n\n接入后实现', {
        createdAt: new Date(Date.now() + 1_000).toISOString(),
      }),
    );

    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    const first = await store.load('real');
    expect(
      first.tasks.filter((item) => item.id === 'new_after_cleanup'),
    ).toHaveLength(1);
    expect(
      first.tasks.find((item) => item.id === 'old_history')?.archived,
    ).toBe(true);
    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    const repeated = await store.load('real');
    expect(
      repeated.tasks.filter((item) => item.id === 'new_after_cleanup'),
    ).toHaveLength(1);
    expect(repeated.projects[0].recordingStart?.startedAt).toBe(startedAt);
  });

  it('误导入整理保留已复制、已导出、有回执和手工变更记录', async () => {
    const candidate = oldAutoTask('old_candidate', '候选讨论', '普通聊天内容');
    const copied = oldAutoTask('old_copied', '已复制讨论', '复制过的聊天', {
      copiedAt: '2026-01-02T00:00:00.000Z',
    });
    const exported = oldAutoTask('old_exported', '已导出讨论', '导出过的聊天');
    const received = oldAutoTask(
      'old_receipt',
      '有回执讨论',
      '已有反馈的聊天',
      {
        developmentReceiptIds: ['receipt_old'],
      },
    );
    const edited = oldAutoTask('old_edited', '手工讨论', '手工改过的聊天');
    const formal = oldAutoTask(
      'old_formal',
      '正式任务',
      '# 任务\n\n实现正式功能',
    );
    const manual = oldAutoTask('old_manual', '手动任务', '手动内容', {
      conversationId: 'conversation_a',
      sourceOccurrenceIds: [],
    });
    const { service, store } = await fixture(autoAdapter(candidate));
    const initial = await store.load('real');
    initial.conversations.push({
      id: 'conversation_auto',
      projectId: 'project_a',
      sourceTool: 'Codex',
      sourceConversationId: 'source_auto',
      title: '旧自动对话',
      syncedAt: '2026-01-01T00:00:00.000Z',
      sourceType: 'adapter',
      syncStatus: '已同步',
    });
    initial.tasks.push(
      candidate,
      copied,
      exported,
      received,
      edited,
      formal,
      manual,
    );
    for (const item of [
      candidate,
      copied,
      exported,
      received,
      edited,
      formal,
    ]) {
      initial.sourceOccurrences.push({
        id: item.sourceOccurrenceIds[0],
        conversationId: 'conversation_auto',
        sourceTool: 'Codex',
        sourceRecordId: item.sourceRecordId!,
        importedAt: '2026-01-01T00:00:00.000Z',
        sourceFingerprint: item.sourceContentFingerprint,
        sourceContentFingerprint: item.sourceContentFingerprint,
        sourceSnapshot: item.body,
      });
    }
    initial.exports.push({
      id: 'export_old',
      projectId: 'project_a',
      type: '任务',
      filePath: path.join(initial.projects[0].path, 'old.zip'),
      taskIds: ['old_exported'],
      versions: { old_exported: 1 },
      createdAt: '2026-01-02T00:00:00.000Z',
      batchId: 'batch_old',
      content: '旧冻结快照',
    });
    initial.operationLogs.push({
      id: 'log_old_edit',
      projectId: 'project_a',
      type: '任务编辑',
      targetId: 'old_edited',
      summary: '手工编辑',
      createdAt: '2026-01-02T00:00:00.000Z',
    });
    await store.save('real', initial);

    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    expect(
      (await store.load('real')).proposals.some(
        (item) => item.type === '误导入整理',
      ),
    ).toBe(false);
    expect((await service.previewImportCleanup('real', 'project_a')).ok).toBe(
      true,
    );
    const preview = await store.load('real');
    const proposal = preview.proposals.find(
      (item) => item.type === '误导入整理',
    );
    expect(proposal?.sourceTaskIds).toEqual(['old_candidate', 'old_formal']);
    expect(proposal?.cleanup?.protected.map((item) => item.taskId)).toEqual(
      expect.arrayContaining([
        'old_copied',
        'old_exported',
        'old_receipt',
        'old_edited',
        'old_manual',
      ]),
    );
    expect(
      (
        await service.decideProposal('real', {
          proposalId: proposal!.id,
          action: '通过',
        })
      ).ok,
    ).toBe(true);
    const cleaned = await store.load('real');
    expect(
      cleaned.tasks.find((item) => item.id === 'old_candidate')?.archived,
    ).toBe(true);
    expect(
      cleaned.tasks.find((item) => item.id === 'old_formal')?.archived,
    ).toBe(true);
    for (const id of [
      'old_copied',
      'old_exported',
      'old_receipt',
      'old_edited',
      'old_manual',
    ]) {
      expect(cleaned.tasks.find((item) => item.id === id)?.archived).toBe(
        false,
      );
    }
    expect(
      cleaned.exports.find((item) => item.id === 'export_old')?.content,
    ).toBe('旧冻结快照');
  });

  it('已排除历史来源改写后保持稳定，不自动恢复或重建', async () => {
    const sourceTask = oldAutoTask('old_changed', '旧讨论', '普通讨论内容');
    const { service, store } = await fixture(autoAdapter(sourceTask));
    const initial = await store.load('real');
    initial.tasks.push(sourceTask);
    initial.conversations.push({
      id: 'conversation_auto',
      projectId: 'project_a',
      sourceTool: 'Codex',
      sourceConversationId: 'source_auto',
      title: '旧自动对话',
      syncedAt: '2026-01-01T00:00:00.000Z',
      sourceType: 'adapter',
      syncStatus: '已同步',
    });
    initial.sourceOccurrences.push({
      id: 'occurrence_old_changed',
      conversationId: 'conversation_auto',
      sourceTool: 'Codex',
      sourceRecordId: 'message_old_changed',
      importedAt: '2026-01-01T00:00:00.000Z',
      sourceFingerprint: 'fingerprint_old_changed',
      sourceContentFingerprint: 'fingerprint_old_changed',
      sourceSnapshot: sourceTask.body,
    });
    await store.save('real', initial);
    expect((await service.previewImportCleanup('real', 'project_a')).ok).toBe(
      true,
    );
    const preview = await store.load('real');
    const proposal = preview.proposals.find(
      (item) => item.type === '误导入整理',
    )!;
    await service.decideProposal('real', {
      proposalId: proposal.id,
      action: '通过',
    });

    sourceTask.title = '正式任务';
    sourceTask.body = '# 任务\n\n实现正式功能';
    sourceTask.sourceContentFingerprint = 'fingerprint_changed';
    sourceTask.versions.push({
      id: 'version_changed',
      version: 2,
      title: sourceTask.title,
      body: sourceTask.body,
      acceptance: [],
      createdAt: '2026-01-03T00:00:00.000Z',
    });
    expect((await service.sync('real', 'project_a')).ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    const changed = await store.load('real');
    const restored = changed.tasks.find((item) => item.id === 'old_changed');
    expect(restored?.archived).toBe(true);
    expect(restored?.body).toBe('普通讨论内容');
    expect(restored?.excludedByProposalId).toBe(proposal.id);
    expect(changed.sourceExclusions).toHaveLength(1);
    expect(
      changed.tasks.filter((item) => item.id === 'old_changed'),
    ).toHaveLength(1);
    expect(
      changed.proposals.filter(
        (item) => item.type === '误导入整理' && item.status === '待审批',
      ),
    ).toHaveLength(0);
  });

  it('官方 sessions 文件经同步入库，重读不重复且同名会话不合并', async () => {
    const { root, store, projectPath } = await fixture();
    const codexHome = path.join(root, 'codex-home');
    const sessionDirectory = path.join(
      codexHome,
      'sessions',
      '2026',
      '11',
      '26',
    );
    await mkdir(sessionDirectory, { recursive: true });
    for (const [fileName, id, messages] of [
      [
        'rollout-a.jsonl',
        'session_a',
        [
          {
            type: 'message',
            role: 'user',
            content: [{ text: '# 任务\n\n实现协议' }],
          },
        ],
      ],
      [
        'rollout-b.jsonl',
        'session_b',
        [{ type: 'message', role: 'user', content: [{ text: '同名需求' }] }],
      ],
      ['rollout-empty.jsonl', 'session_empty', []],
    ] as const) {
      const records = [
        {
          timestamp: '2026-11-26T00:00:00.000Z',
          type: 'session_meta',
          payload: {
            id,
            cwd: projectPath,
            cli_version: '0.169.1',
            source: 'cli',
          },
        },
        ...messages.map((payload, index) => ({
          timestamp: `2026-11-26T00:00:0${index + 1}.000Z`,
          type: 'response_item',
          payload,
        })),
      ];
      await writeFile(
        path.join(sessionDirectory, fileName),
        `${records.map((record) => JSON.stringify(record)).join('\n')}\n`,
        'utf8',
      );
    }
    const service = new AppService(store, {
      codexSource: new CodexSyncAdapter({ codexHome }),
      analyzer: async (input) => emptyAnalysisOutput(input),
    });

    const first = await service.sync('real', 'project_a');
    expect(first.ok).toBe(true);
    await service.whenAnalysisSettled('project_a');
    const saved = await store.load('real');
    expect(
      saved.conversations.filter((item) => item.sourceTool === 'Codex'),
    ).toHaveLength(3);
    expect(
      saved.tasks.filter(
        (item) =>
          item.sourceRecordId && item.sourceRecordId === item.sourceMessageId,
      ),
    ).toHaveLength(1);
    expect(saved.sourceOccurrences).toHaveLength(2);
    expect(saved.tasks.find((item) => item.sourceMessageId)?.body).toBe(
      '# 任务\n\n实现协议',
    );
    expect(saved.projects[0].deployment.tools).toBe('未接入');

    await service.sync('real', 'project_a');
    await service.whenAnalysisSettled('project_a');
    const repeated = await store.load('real');
    expect(repeated.conversations).toHaveLength(saved.conversations.length);
    expect(repeated.tasks).toHaveLength(saved.tasks.length);
    expect(repeated.sourceOccurrences).toHaveLength(2);
    expect(
      new Set(
        repeated.conversations
          .filter((item) => item.sourceTool === 'Codex')
          .map((item) => item.sourceConversationId),
      ).size,
    ).toBe(3);
  });

  it('项目规则可重复安装，已有用户 Skill 不被覆盖且不标为已接入', async () => {
    const installedFixture = await fixture();
    await installedFixture.store.update('real', (current) => {
      current.projects[0].toolSetups = [initialToolSetup('Qoder')];
    });
    const first = await installedFixture.service.installRules(
      'real',
      'project_a',
    );
    expect(first.ok).toBe(true);
    expect(first.data?.result.skillManaged).toBe(true);
    expect(first.data?.result.writerManaged).toBe(true);
    expect(
      first.data?.workspace.projects[0].deployment.rules,
      JSON.stringify(first.data?.workspace.projects[0].collaboration),
    ).toBe('已接入');
    const agents = await readFile(first.data!.result.agentsPath, 'utf8');
    expect(
      agents.match(/<!-- project-task-manager:rules:start -->/g),
    ).toHaveLength(1);

    const repeated = await installedFixture.service.installRules(
      'real',
      'project_a',
    );
    expect(repeated.ok).toBe(true);
    expect(repeated.data?.result.agentsUpdated).toBe(false);
    expect(repeated.data?.result.skillCreated).toBe(false);
    expect(await readFile(repeated.data!.result.agentsPath, 'utf8')).toBe(
      agents,
    );

    const preservedFixture = await fixture();
    await preservedFixture.store.update('real', (current) => {
      current.projects[0].toolSetups = [initialToolSetup('Qoder')];
    });
    const skillPath = path.join(
      preservedFixture.projectPath,
      '.qoder',
      'skills',
      'project-task-manager',
      'SKILL.md',
    );
    await mkdir(path.dirname(skillPath), { recursive: true });
    await writeFile(skillPath, '用户自己的 Skill，不允许覆盖。', 'utf8');
    const preserved = await preservedFixture.service.installRules(
      'real',
      'project_a',
    );
    expect(preserved.ok).toBe(true);
    expect(preserved.data?.result.skillManaged).toBe(false);
    expect(preserved.data?.result.warnings).toHaveLength(1);
    expect(preserved.data?.workspace.projects[0].deployment.rules).toBe(
      '未接入',
    );
    expect(await readFile(skillPath, 'utf8')).toBe(
      '用户自己的 Skill，不允许覆盖。',
    );
  });

  it('演示工作区不能安装真实项目规则', async () => {
    const { service } = await fixture();
    const result = await service.installRules('demo', 'project_a');
    expect(result.ok).toBe(false);
    expect(result.error).toContain('演示工作区');
  });

  it('首次登记固定历史基线，旧对话后续新增只记录一次', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-boundary-'));
    directories.push(root);
    const projectPath = path.join(root, 'project');
    await mkdir(projectPath);
    const store = new WorkspaceStore(path.join(root, 'data'), os.tmpdir());
    await store.save('real', emptyWorkspace('real', root));
    const messages: Array<{
      id: string;
      role: 'user' | 'agent';
      content: string;
      createdAt?: string;
    }> = [
      {
        id: 'old_message',
        role: 'user',
        content: '## 任务 01：接入前任务\n\n历史正文。',
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    ];
    const source: SyncAdapter = {
      id: 'boundary',
      name: 'boundary',
      capabilities: {
        rules: false,
        taskReturn: true,
        sessionDiscovery: true,
        historyImport: true,
        activeAnalysis: false,
      },
      fetch: async (workspace, projectId) => ({
        conversations: [
          {
            id: 'boundary_conversation',
            projectId,
            sourceTool: 'Codex',
            sourceConversationId: 'boundary_source',
            sourceCreatedAt: '2026-11-20T00:00:00.000Z',
            title: '接入前旧对话',
            syncedAt: new Date().toISOString(),
            sourceType: 'adapter',
            syncStatus: '已同步',
            sourceMessages: structuredClone(messages),
          },
        ],
        tasks: messages.map((message) =>
          oldAutoTask(
            `boundary_task_${message.id}`,
            message.content,
            message.content,
            {
              projectId,
              conversationId: 'boundary_conversation',
              sourceRecordId: message.id,
              sourceMessageId: message.id,
              sourceContentFingerprint: `fingerprint_${message.id}_${message.content}`,
              createdAt: message.createdAt || new Date().toISOString(),
              formalTaskRecognized: true,
            },
          ),
        ),
        occurrences: messages.map((message) => ({
          id: `boundary_occurrence_${message.id}`,
          conversationSourceId: 'boundary_conversation',
          sourceTool: 'Codex' as const,
          sourceRecordId: message.id,
          sourceFingerprint: `fingerprint_${message.id}_${message.content}`,
          sourceContentFingerprint: `fingerprint_${message.id}_${message.content}`,
          sourceSnapshot: message.content,
        })),
        detail: '边界测试来源',
      }),
    };
    const service = new AppService(store, {
      codexSource: source,
      analyzer: async (input) => emptyAnalysisOutput(input),
    });
    const added = await service.addProject('real', {
      name: '接入边界验收',
      path: projectPath,
      importLegacy: false,
    });
    expect(added.ok).toBe(true);
    const projectId = added.data!.project.id;
    const startedAt = added.data!.project.recordingStart?.startedAt;
    expect(startedAt).toBeTruthy();
    expect((await store.load('real')).tasks).toHaveLength(0);

    messages.push({
      id: 'new_message',
      role: 'agent',
      content: '## 任务 02：接入后任务\n\n新增正文。',
    });
    const first = await service.sync('real', projectId, 'manual');
    expect(first.ok).toBe(true);
    await service.whenAnalysisSettled(projectId);
    const saved = await store.load('real');
    expect(saved.tasks.map((item) => item.sourceMessageId)).toEqual([
      'new_message',
    ]);
    expect(saved.projects[0].recordingStart?.startedAt).toBe(startedAt);

    messages[0].content = '## 任务 01：接入前任务\n\n历史正文已被改写。';
    await service.sync('real', projectId, 'manual');
    await service.whenAnalysisSettled(projectId);
    const repeated = await store.load('real');
    expect(repeated.tasks).toHaveLength(1);
    expect(repeated.tasks[0].body).toContain('新增正文');
    expect(repeated.projects[0].recordingStart?.startedAt).toBe(startedAt);
  });
});
