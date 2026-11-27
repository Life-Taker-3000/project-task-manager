import {
  cp,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Task, Workspace } from '../shared/model';
import { buildExportPlan } from '../shared/exportPlan';
import {
  LEGACY_PROTOCOL_DIRECTORY,
  PROJECT_PROTOCOL_DIRECTORY,
  PROJECT_PROTOCOL_NAME,
  PROJECT_PROTOCOL_VERSION,
} from '../shared/projectProtocol';
import type { SyncAdapter } from './adapters';
import { AppService } from './service';
import { WorkspaceStore } from './store';

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  clipboard: { writeText: vi.fn() },
  dialog: {},
  shell: {},
}));

const directories: string[] = [];
const createdAt = '2026-11-27T10:00:00.000Z';
const emptySource: SyncAdapter = {
  id: 'test',
  name: '隔离测试来源',
  capabilities: {
    rules: false,
    taskReturn: false,
    sessionDiscovery: false,
    historyImport: false,
    activeAnalysis: false,
  },
  fetch: async () => ({ conversations: [], tasks: [], detail: '测试来源' }),
};

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

function emptyWorkspace(): Workspace {
  return {
    schemaVersion: 1,
    kind: 'real',
    projects: [],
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

async function fixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-identity-'));
  directories.push(root);
  const projectPath = path.join(root, 'project');
  const outputDirectory = path.join(root, 'out');
  await mkdir(projectPath);
  await mkdir(outputDirectory);
  const store = new WorkspaceStore(path.join(root, 'data'), outputDirectory);
  await store.save('real', emptyWorkspace());
  await store.update('real', (workspace) => {
    workspace.settings.defaultExportDirectory = outputDirectory;
  });
  const service = new AppService(store, { codexSource: emptySource });
  const added = await service.addProject('real', {
    name: '身份验收项目',
    path: projectPath,
    importLegacy: false,
  });
  expect(added.ok).toBe(true);
  const projectId = added.data!.project.id;
  const imported = await service.importTasks('real', {
    projectId,
    conversationTitle: '身份验收对话',
    sourceTool: '手动导入',
    sourceRecordId: 'identity-source',
    markdown: '## 稳定任务\n\n保持任务身份。',
  });
  expect(imported.ok).toBe(true);
  const task = imported.data!.tasks.find(
    (item) => item.projectId === projectId,
  )!;
  const input = {
    projectId,
    scope: {
      kind: 'conversation' as const,
      conversationId: task.conversationId,
    },
    selectedTaskIds: [task.id],
  };
  return {
    root,
    projectPath,
    outputDirectory,
    store,
    service,
    projectId,
    task,
    input,
  };
}

function index(projectId: string, records: unknown[] = []) {
  return {
    protocol: PROJECT_PROTOCOL_NAME,
    schemaVersion: PROJECT_PROTOCOL_VERSION,
    projectId,
    updatedAt: createdAt,
    records,
  };
}

async function writeIndex(
  projectPath: string,
  value: unknown,
  directory = PROJECT_PROTOCOL_DIRECTORY,
) {
  const target = path.join(projectPath, directory);
  await mkdir(target, { recursive: true });
  await writeFile(
    path.join(target, 'index.json'),
    JSON.stringify(value, null, 2),
  );
}

describe('项目身份接回', () => {
  it('路径写法差异与并发重复添加只打开一个项目且不重写索引', async () => {
    const context = await fixture();
    const indexPath = path.join(
      context.projectPath,
      PROJECT_PROTOCOL_DIRECTORY,
      'index.json',
    );
    const before = await readFile(indexPath, 'utf8');
    const paths = [
      context.projectPath,
      `${context.projectPath}${path.sep}`,
      `${context.projectPath}${path.sep}.${path.sep}`,
      context.projectPath.toUpperCase(),
    ];
    const results = await Promise.all(
      paths.map((target) =>
        context.service.addProject('real', {
          name: '重复项目',
          path: target,
          importLegacy: false,
        }),
      ),
    );
    expect(results.every((result) => result.ok)).toBe(true);
    expect(results.every((result) => result.data!.action === 'opened')).toBe(
      true,
    );
    expect(new Set(results.map((result) => result.data!.project.id))).toEqual(
      new Set([context.projectId]),
    );
    const saved = await context.store.load('real');
    expect(saved.projects).toHaveLength(1);
    expect(saved.tasks).toHaveLength(1);
    expect(await readFile(indexPath, 'utf8')).toBe(before);
  });

  it.skipIf(process.platform !== 'win32')(
    '目录联接不能把其他项目的实际位置改给当前项目',
    async () => {
      const context = await fixture();
      const otherPath = path.join(context.root, 'other');
      const aliasPath = path.join(context.root, 'alias');
      await mkdir(otherPath);
      const other = await context.service.addProject('real', {
        name: '另一个项目',
        path: otherPath,
        importLegacy: false,
      });
      expect(other.ok).toBe(true);
      await symlink(context.projectPath, aliasPath, 'junction');

      const result = await context.service.updateProject(
        'real',
        other.data!.project.id,
        { path: aliasPath },
      );

      expect(result.ok).toBe(false);
      expect(result.error).toContain('原项目的新位置');
      const saved = await context.store.load('real');
      expect(saved.projects).toHaveLength(2);
      expect(
        saved.projects.find((item) => item.id === other.data!.project.id)?.path,
      ).toBe(otherPath);
      expect(saved.tasks.map((task) => task.id)).toEqual([context.task.id]);
    },
  );

  it('恢复移除项目保留身份、任务、边界和导出快照', async () => {
    const context = await fixture();
    const plan = buildExportPlan(
      await context.store.load('real'),
      context.input,
      'before-restore',
      createdAt,
    );
    const exported = await context.service.exportPlan('real', {
      input: plan.input,
      batchId: plan.batchId,
      generatedAt: plan.generatedAt,
      expectedSignature: plan.signature,
    });
    expect(exported.ok).toBe(true);
    await context.store.update('real', (workspace) => {
      workspace.projects[0].accessStatus = '已移除';
    });
    const restored = await context.service.addProject('real', {
      name: '恢复项目',
      path: context.projectPath,
      importLegacy: false,
    });
    expect(restored.ok).toBe(true);
    expect(restored.data).toMatchObject({
      action: 'restored',
      project: { id: context.projectId },
    });
    const saved = await context.store.load('real');
    expect(saved.tasks.map((task) => task.id)).toEqual([context.task.id]);
    expect(saved.exports.map((record) => record.batchId)).toEqual([
      'before-restore',
    ]);
    expect(saved.projects[0].recordingStart).toBeDefined();
    expect(saved.projects[0].accessStatus).toBe('已登记');
  });

  it('无软件登记时沿用合法协议身份，损坏和双目录冲突不写入', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-adopt-'));
    directories.push(root);
    const projectPath = path.join(root, 'project');
    await mkdir(projectPath);
    await writeIndex(
      projectPath,
      index('project_protocol_original'),
      LEGACY_PROTOCOL_DIRECTORY,
    );
    const store = new WorkspaceStore(path.join(root, 'data'), root);
    await store.save('real', emptyWorkspace());
    const service = new AppService(store, { codexSource: emptySource });
    const adopted = await service.addProject('real', {
      name: '接回项目',
      path: projectPath,
      importLegacy: false,
    });
    expect(adopted.ok).toBe(true);
    expect(adopted.data).toMatchObject({
      action: 'adopted',
      project: { id: 'project_protocol_original' },
    });

    const legacyPath = path.join(
      projectPath,
      LEGACY_PROTOCOL_DIRECTORY,
      'index.json',
    );
    await writeFile(legacyPath, '{broken');
    const before = await readFile(legacyPath, 'utf8');
    const damaged = await service.inspectProjectIdentity('real', projectPath);
    expect(damaged.data?.relation).toBe('conflict');
    const rejected = await service.addProject('real', {
      name: '错误新增',
      path: projectPath,
      importLegacy: false,
    });
    expect(rejected.ok).toBe(false);
    expect((await store.load('real')).projects).toHaveLength(1);
    expect(await readFile(legacyPath, 'utf8')).toBe(before);

    await writeIndex(
      projectPath,
      index('project_protocol_original'),
      LEGACY_PROTOCOL_DIRECTORY,
    );
    await writeIndex(
      projectPath,
      index('project_other'),
      PROJECT_PROTOCOL_DIRECTORY,
    );
    const dual = await service.inspectProjectIdentity('real', projectPath);
    expect(dual.data?.relation).toBe('conflict');
    expect(
      dual.data?.protocols
        .filter((source) => source.status === 'valid')
        .map((source) => source.projectId)
        .sort(),
    ).toEqual(['project_other', 'project_protocol_original']);
  });

  it('搬迁保留原身份，独立副本使用新身份且不继承任务和导出', async () => {
    const context = await fixture();
    const originalIndex = path.join(
      context.projectPath,
      PROJECT_PROTOCOL_DIRECTORY,
      'index.json',
    );
    const plan = buildExportPlan(
      await context.store.load('real'),
      context.input,
      'history-batch',
      createdAt,
    );
    await context.service.exportPlan('real', {
      input: plan.input,
      batchId: plan.batchId,
      generatedAt: plan.generatedAt,
      expectedSignature: plan.signature,
    });
    const originalBefore = await readFile(originalIndex, 'utf8');
    const movedPath = path.join(context.root, 'moved');
    await cp(context.projectPath, movedPath, { recursive: true });
    const bypass = await context.service.updateProject(
      'real',
      context.projectId,
      {
        path: movedPath,
      },
    );
    expect(bypass.ok).toBe(false);
    expect(bypass.error).toContain('原项目的新位置');
    expect((await context.store.load('real')).projects[0].path).toBe(
      context.projectPath,
    );
    const moved = await context.service.resolveProjectIdentity('real', {
      path: movedPath,
      projectId: context.projectId,
      choice: 'move',
      name: '搬迁后的项目',
    });
    expect(moved.ok).toBe(true);
    expect(moved.data).toMatchObject({
      action: 'moved',
      project: { id: context.projectId, path: movedPath },
    });
    let saved = await context.store.load('real');
    expect(saved.tasks.map((task) => task.id)).toEqual([context.task.id]);
    expect(saved.exports.map((record) => record.batchId)).toEqual([
      'history-batch',
    ]);
    expect(await readFile(originalIndex, 'utf8')).toBe(originalBefore);

    const copyPath = path.join(context.root, 'copy');
    await cp(movedPath, copyPath, { recursive: true });
    const movedIndex = path.join(
      movedPath,
      PROJECT_PROTOCOL_DIRECTORY,
      'index.json',
    );
    const movedBefore = await readFile(movedIndex, 'utf8');
    const copied = await context.service.resolveProjectIdentity('real', {
      path: copyPath,
      projectId: context.projectId,
      choice: 'copy',
      name: '独立副本',
    });
    expect(copied.ok).toBe(true);
    expect(copied.data?.project.id).not.toBe(context.projectId);
    saved = await context.store.load('real');
    expect(saved.projects).toHaveLength(2);
    expect(
      saved.tasks.every((task) => task.projectId === context.projectId),
    ).toBe(true);
    expect(
      saved.exports.every((record) => record.projectId === context.projectId),
    ).toBe(true);
    expect(await readFile(movedIndex, 'utf8')).toBe(movedBefore);
    expect(
      (await readdir(copyPath)).some((name) =>
        name.startsWith(`${PROJECT_PROTOCOL_DIRECTORY}.identity-backup-`),
      ),
    ).toBe(true);
  });

  it('独立副本在初始化前复检身份，期间出现冲突不覆盖原索引', async () => {
    const context = await fixture();
    const copyPath = path.join(context.root, 'copy');
    await cp(context.projectPath, copyPath, { recursive: true });
    const indexPath = path.join(
      copyPath,
      PROJECT_PROTOCOL_DIRECTORY,
      'index.json',
    );
    const conflictContent = JSON.stringify(
      index('project_changed_during_copy'),
      null,
      2,
    );
    const backup = context.store.backup.bind(context.store);
    vi.spyOn(context.store, 'backup').mockImplementation(async (kind) => {
      const backupPath = await backup(kind);
      await writeFile(indexPath, conflictContent);
      return backupPath;
    });

    const result = await context.service.resolveProjectIdentity('real', {
      path: copyPath,
      projectId: context.projectId,
      choice: 'copy',
      name: '冲突副本',
    });

    expect(result.ok).toBe(false);
    expect(result.error).toContain('最终写入前');
    expect(await readFile(indexPath, 'utf8')).toBe(conflictContent);
    expect(
      (await readdir(copyPath)).filter((name) =>
        name.startsWith(`${PROJECT_PROTOCOL_DIRECTORY}.identity-backup-`),
      ),
    ).toHaveLength(0);
    expect((await context.store.load('real')).projects).toHaveLength(1);
  });
});

describe('身份冲突下的受控导出', () => {
  it('旧导出接口在身份冲突时也保留用户文件并标记待同步', async () => {
    const context = await fixture();
    const indexPath = path.join(
      context.projectPath,
      PROJECT_PROTOCOL_DIRECTORY,
      'index.json',
    );
    await writeIndex(context.projectPath, index('project_legacy_conflict'));
    const before = await readFile(indexPath, 'utf8');
    const result = await context.service.exportTasks('real', {
      projectId: context.projectId,
      taskIds: [context.task.id],
      versions: { [context.task.id]: 1 },
      format: 'merged',
      directory: context.outputDirectory,
    });
    expect(result.ok).toBe(true);
    const record = result.data!.exports.at(-1)!;
    expect(record.collaborationStatus).toBe('pending');
    expect(record.snapshots).toHaveLength(1);
    const content = await readFile(record.filePath, 'utf8');
    expect(content).toContain('保持任务身份');
    expect(content).not.toContain('协议索引：');
    expect(await readFile(indexPath, 'utf8')).toBe(before);
  });

  it('普通文件先行且不含错误索引命令，修复后幂等补同步', async () => {
    const context = await fixture();
    const indexPath = path.join(
      context.projectPath,
      PROJECT_PROTOCOL_DIRECTORY,
      'index.json',
    );
    await writeIndex(
      context.projectPath,
      index('project_conflicting_identity'),
    );
    const conflictBefore = await readFile(indexPath, 'utf8');
    const inspection = await context.service.inspectProjectIdentity(
      'real',
      context.projectPath,
    );
    expect(inspection.data?.relation).toBe('conflict');
    const plan = buildExportPlan(
      await context.store.load('real'),
      context.input,
      'conflict-batch',
      createdAt,
    );
    const result = await context.service.exportPlan('real', {
      input: plan.input,
      batchId: plan.batchId,
      generatedAt: plan.generatedAt,
      expectedSignature: plan.signature,
    });
    expect(result.ok).toBe(true);
    expect(result.data).toMatchObject({
      collaborationStatus: 'pending',
      failures: [],
    });
    expect(result.data!.files[0]).toMatchObject({
      status: 'exported',
      collaborationStatus: 'pending',
    });
    const content = await readFile(result.data!.files[0].filePath, 'utf8');
    expect(content).toContain('保持任务身份');
    expect(content).toContain('暂不自动写回');
    expect(content).not.toContain('协议索引：');
    expect(content).not.toContain('project_conflicting_identity');
    expect(await readFile(indexPath, 'utf8')).toBe(conflictBefore);

    await writeIndex(context.projectPath, index(context.projectId));
    const synced = await context.service.syncExportCollaboration(
      'real',
      result.data!.files[0].recordId,
    );
    expect(synced.ok).toBe(true);
    expect(synced.data).toMatchObject({ synced: 1, failed: 0 });
    const again = await context.service.syncExportCollaboration(
      'real',
      result.data!.files[0].recordId,
    );
    expect(again.data).toMatchObject({ synced: 0, failed: 0 });
    const saved = await context.store.load('real');
    expect(saved.exports[0].collaborationStatus).toBe('synced');
    const protocol = JSON.parse(await readFile(indexPath, 'utf8')) as {
      records: Array<{ taskId: string }>;
    };
    expect(
      protocol.records.filter((record) => record.taskId === context.task.id),
    ).toHaveLength(1);
  });
});

describe('导出批次与并发', () => {
  it('同请求并发只生成一个文件，独立新批次同秒递增且任务身份不变', async () => {
    const context = await fixture();
    const workspace = await context.store.load('real');
    const plan = buildExportPlan(
      workspace,
      context.input,
      'concurrent-same',
      createdAt,
    );
    const request = {
      input: plan.input,
      batchId: plan.batchId,
      generatedAt: plan.generatedAt,
      expectedSignature: plan.signature,
    };
    const repeated = await Promise.all(
      Array.from({ length: 4 }, () =>
        context.service.exportPlan('real', request),
      ),
    );
    expect(repeated.every((result) => result.ok)).toBe(true);
    expect(
      new Set(repeated.map((result) => result.data!.files[0].filePath)).size,
    ).toBe(1);
    expect((await readdir(context.outputDirectory)).length).toBe(1);

    const nextPlans = ['concurrent-a', 'concurrent-b', 'concurrent-c'].map(
      (batchId) =>
        buildExportPlan(workspace, context.input, batchId, createdAt),
    );
    const created = await Promise.all(
      nextPlans.map((next) =>
        context.service.exportPlan('real', {
          input: next.input,
          batchId: next.batchId,
          generatedAt: next.generatedAt,
          expectedSignature: next.signature,
        }),
      ),
    );
    expect(created.every((result) => result.ok)).toBe(true);
    const files = created.map((result) => result.data!.files[0]);
    expect(new Set(files.map((file) => file.filePath)).size).toBe(3);
    expect(files.map((file) => path.basename(file.filePath)).sort()).toEqual([
      expect.stringMatching(/_02\.md$/),
      expect.stringMatching(/_03\.md$/),
      expect.stringMatching(/_04\.md$/),
    ]);
    const saved = await context.store.load('real');
    expect(saved.exports).toHaveLength(4);
    expect(
      saved.exports.every((record) => record.taskIds[0] === context.task.id),
    ).toBe(true);
    const task = saved.tasks.find(
      (item) => item.id === context.task.id,
    ) as Task;
    expect(task.versions).toHaveLength(1);
    expect(task.id).toBe(context.task.id);
  });
});
