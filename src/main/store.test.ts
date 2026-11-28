import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { WorkspaceStore } from './store';
import { createDemoWorkspace, PRESET_DATA_VERSION } from './demo';
import { emptyWorkspace, type Task, type Workspace } from '../shared/model';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function temporaryStore(): Promise<{
  store: WorkspaceStore;
  directory: string;
}> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-store-'));
  directories.push(directory);
  return { store: new WorkspaceStore(directory, 'C:\\Downloads'), directory };
}

describe('版本化本地工作区', () => {
  it('正式成品禁用体验项目且不会生成体验工作区', async () => {
    const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-release-'));
    directories.push(directory);
    const store = new WorkspaceStore(directory, 'C:\\Downloads', false);
    await expect(store.load('demo')).rejects.toThrow(
      '正式成品不包含内置体验项目',
    );
    await expect(store.resetDemo()).rejects.toThrow(
      '正式成品不包含内置体验项目',
    );
    await expect(
      readFile(path.join(directory, 'demo-workspace.json')),
    ).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect((await store.load('real')).projects).toHaveLength(0);
  });

  it('保存后重新加载不丢记录，真实与演示隔离', async () => {
    const { store, directory } = await temporaryStore();
    const demo = await store.load('demo');
    demo.projects[0].name = '已修改的演示项目';
    await store.save('demo', demo);
    const real = await store.load('real');
    expect(real.projects).toHaveLength(0);
    const restored = new WorkspaceStore(directory, 'C:\\Downloads');
    expect((await restored.load('demo')).projects[0].name).toBe(
      '已修改的演示项目',
    );
    const reloaded = await store.load('demo');
    expect(reloaded.projects[0].name).toBe('已修改的演示项目');
    await store.resetDemo();
    expect((await store.load('demo')).projects[0].name).toBe('商品独立站');
  });

  it('更新链不会等待自身，并按顺序持久化', async () => {
    const { store, directory } = await temporaryStore();
    const updated = await store.update('real', (workspace) => {
      workspace.settings.defaultExportDirectory = 'C:\\E2EExports';
    });
    expect(updated.settings.defaultExportDirectory).toBe('C:\\E2EExports');
    const restored = new WorkspaceStore(directory, 'C:\\Downloads');
    expect((await restored.load('real')).settings.defaultExportDirectory).toBe(
      'C:\\E2EExports',
    );
    await Promise.all([
      store.update('real', (workspace) => {
        workspace.projects.push({
          id: 'first',
          name: '第一条更新',
          path: 'C:\\First',
          accessStatus: '已登记',
          source: 'manual',
          createdAt: new Date().toISOString(),
          deployment: {
            projectRegistration: '完成',
            rules: '未接入',
            tools: '未接入',
            firstSync: '未同步',
          },
        });
      }),
      store.update('real', (workspace) => {
        workspace.projects.push({
          id: 'second',
          name: '第二条更新',
          path: 'C:\\Second',
          accessStatus: '已登记',
          source: 'manual',
          createdAt: new Date().toISOString(),
          deployment: {
            projectRegistration: '完成',
            rules: '未接入',
            tools: '未接入',
            firstSync: '未同步',
          },
        });
      }),
    ]);
    expect((await store.load('real')).projects.map((item) => item.id)).toEqual([
      'first',
      'second',
    ]);
  });

  it('明确切换工作区保留原文件，空白工作区从零开始', async () => {
    const { store, directory } = await temporaryStore();
    const original = await store.load('real');
    original.projects.push({
      ...createDemoWorkspace('C:\\Downloads').projects[0],
      id: 'original',
      name: '原工作区项目',
    });
    await store.save('real', original);
    const originalFile = path.join(directory, 'real-workspace.json');
    const originalBytes = await readFile(originalFile, 'utf8');
    const legacy = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-legacy-'));
    const blank = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-blank-'));
    directories.push(legacy, blank);
    await writeFile(
      path.join(legacy, 'real-workspace.json'),
      originalBytes,
      'utf8',
    );

    expect((await store.rebind(legacy)).projects[0].id).toBe('original');
    expect(await readFile(originalFile, 'utf8')).toBe(originalBytes);
    expect((await store.rebind(blank)).projects).toHaveLength(0);
    expect(store.currentDirectory).toBe(path.resolve(blank));
    expect((await store.load('real')).projects).toHaveLength(0);
    expect(await readFile(originalFile, 'utf8')).toBe(originalBytes);
  });

  it('工作区切换等待已排队的写入，切换后的写入落到新目录', async () => {
    const { store, directory } = await temporaryStore();
    const target = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-target-'));
    directories.push(target);
    const writing = store.update('real', (workspace) => {
      workspace.settings.defaultExportDirectory = 'C:\\BeforeSwitch';
    });
    const switched = store.rebind(target);
    await Promise.all([writing, switched]);

    await store.update('real', (workspace) => {
      workspace.settings.defaultExportDirectory = 'C:\\AfterSwitch';
    });
    const original = await new WorkspaceStore(directory, 'C:\\Downloads').load(
      'real',
    );
    const current = await new WorkspaceStore(target, 'C:\\Downloads').load(
      'real',
    );
    expect(original.settings.defaultExportDirectory).toBe('C:\\BeforeSwitch');
    expect(current.settings.defaultExportDirectory).toBe('C:\\AfterSwitch');
  });

  it('验收写入保护在修改文件前失败关闭', async () => {
    const { store, directory } = await temporaryStore();
    const guarded = new WorkspaceStore(
      directory,
      'C:\\Downloads',
      false,
      () => {
        throw new Error('验收路径校验失败');
      },
    );
    await expect(guarded.load('real')).rejects.toThrow('验收路径校验失败');
    await expect(
      readFile(path.join(directory, 'real-workspace.json')),
    ).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await store.load('real')).projects).toHaveLength(0);
  });

  it('加载失败保留损坏原文件并给出明确错误', async () => {
    const { store, directory } = await temporaryStore();
    const file = path.join(directory, 'real-workspace.json');
    await writeFile(file, '{broken', 'utf8');
    await expect(store.load('real')).rejects.toThrow('原文件已保留');
    expect(await readFile(file, 'utf8')).toBe('{broken');
  });
});

function legacyWorkspace(): Workspace {
  const workspace = emptyWorkspace('demo', 'C:\\UserExports');
  const template = createDemoWorkspace('C:\\Downloads');
  const oldProject = {
    ...template.projects[0],
    id: 'demo_portfolio',
    name: '个人作品集网站（演示）',
    path: 'C:\\DemoProjects\\portfolio-website',
  };
  const sameNameProject = {
    ...template.projects[0],
    id: 'user_portfolio',
    name: oldProject.name,
    source: 'manual' as const,
    path: 'C:\\RealPortfolio',
  };
  workspace.projects.push(oldProject, sameNameProject);
  workspace.currentProjectId = oldProject.id;
  workspace.conversations.push(
    {
      ...template.conversations[0],
      id: 'demo_portfolio_C01',
      projectId: oldProject.id,
    },
    {
      ...template.conversations[0],
      id: 'user_conversation',
      projectId: sameNameProject.id,
    },
  );
  const oldTask: Task = {
    ...template.tasks[0],
    id: 'demo_portfolio_T01',
    projectId: oldProject.id,
    conversationId: 'demo_portfolio_C01',
    versions: [
      { ...template.tasks[0].versions[0], id: 'demo_portfolio_T01_v1' },
    ],
    sourceOccurrenceIds: ['demo_occ_T01'],
  };
  const userTask: Task = {
    ...template.tasks[0],
    id: 'user_task',
    projectId: sameNameProject.id,
    conversationId: 'user_conversation',
    title: '用户自己的任务',
    versions: [{ ...template.tasks[0].versions[0], id: 'user_task_v1' }],
    sourceOccurrenceIds: [],
  };
  workspace.tasks.push(oldTask, userTask);
  workspace.sourceOccurrences.push({
    ...template.sourceOccurrences[0],
    id: 'demo_occ_T01',
    conversationId: 'demo_portfolio_C01',
  });
  workspace.exports.push({
    id: 'demo_portfolio_B01',
    batchId: 'demo_portfolio_B01',
    projectId: oldProject.id,
    type: '任务',
    filePath: '',
    fileName: '演示-作品集任务书-B01.md',
    content: '旧快照',
    taskIds: [oldTask.id],
    versions: { [oldTask.id]: 1 },
    createdAt: oldTask.createdAt,
  });
  workspace.protocolRecords = [
    {
      protocol: 'project-task-manager',
      version: 1,
      id: 'demo_receipt_T01',
      projectId: oldProject.id,
      sourceTool: 'Codex',
      createdAt: oldTask.createdAt,
      contentVersion: 1,
      status: '已关联',
      kind: 'development-receipt',
      taskId: oldTask.id,
      exportBatchId: 'demo_portfolio_B01',
      outcome: '完成',
      summary: '旧反馈',
      content: '旧反馈不代表验收通过。',
    },
  ];
  return workspace;
}

describe('系统预置数据一次性迁移', () => {
  it('只替换确认的旧系统 ID，保留同名用户项目、用户任务和目录设置', async () => {
    const { store, directory } = await temporaryStore();
    const legacy = legacyWorkspace();
    await store.save('demo', legacy);
    const real = emptyWorkspace('real', 'C:\\RealExports');
    real.projects.push({ ...legacy.projects[0], source: 'manual' });
    await store.save('real', real);

    const migrated = await new WorkspaceStore(directory, 'C:\\Downloads').load(
      'demo',
    );
    expect(migrated.presetDatasetVersion).toBe(PRESET_DATA_VERSION);
    expect(migrated.projects.map((project) => project.id)).toEqual([
      'user_portfolio',
      'preset_commerce_storefront',
      'preset_order_console',
      'preset_habit_app',
    ]);
    expect(
      migrated.projects.find((project) => project.id === 'user_portfolio')
        ?.name,
    ).toBe('个人作品集网站（演示）');
    expect(migrated.tasks.some((task) => task.id === 'user_task')).toBe(true);
    expect(
      migrated.tasks.some((task) => task.id === 'demo_portfolio_T01'),
    ).toBe(false);
    expect(
      migrated.conversations.some((item) => item.id === 'demo_portfolio_C01'),
    ).toBe(false);
    expect(
      migrated.conversations.some((item) => item.id === 'user_conversation'),
    ).toBe(true);
    expect(
      migrated.sourceOccurrences.some((item) => item.id === 'demo_occ_T01'),
    ).toBe(false);
    expect(
      migrated.exports.some((item) => item.id === 'demo_portfolio_B01'),
    ).toBe(false);
    expect(
      migrated.protocolRecords?.some((item) => item.id === 'demo_receipt_T01'),
    ).toBe(false);
    expect(migrated.settings.defaultExportDirectory).toBe('C:\\UserExports');
    expect(await store.load('real')).toEqual(real);
  });

  it('新 demo 文件重启不覆盖用户改名、删除和新增操作', async () => {
    const { store, directory } = await temporaryStore();
    const workspace = await store.load('demo');
    workspace.projects[0].name = '我调整后的独立站';
    workspace.projects.splice(1, 1);
    workspace.tasks.push({
      ...workspace.tasks[0],
      id: 'user_added_task',
      title: '我新增的任务',
    });
    await store.save('demo', workspace);
    const before = await store.load('demo');

    const restored = await new WorkspaceStore(directory, 'C:\\Other').load(
      'demo',
    );
    expect(restored).toEqual(before);
    expect(restored.projects[0].name).toBe('我调整后的独立站');
    expect(
      restored.projects.some(
        (project) => project.id === 'preset_order_console',
      ),
    ).toBe(false);
    expect(restored.tasks.some((task) => task.id === 'user_added_task')).toBe(
      true,
    );
  });

  it('旧 ID 若属于手工项目则不按 ID 或名称误删', async () => {
    const { store, directory } = await temporaryStore();
    const workspace = emptyWorkspace('demo', 'C:\\Downloads');
    workspace.projects.push({
      ...createDemoWorkspace('C:\\Downloads').projects[0],
      id: 'demo_portfolio',
      source: 'manual',
      name: '我的真实项目',
    });
    await store.save('demo', workspace);
    const restored = await new WorkspaceStore(directory, 'C:\\Downloads').load(
      'demo',
    );
    expect(restored.projects).toHaveLength(1);
    expect(restored.projects[0]).toMatchObject({
      id: 'demo_portfolio',
      source: 'manual',
      name: '我的真实项目',
    });
    expect(restored.presetDatasetVersion).toBe(PRESET_DATA_VERSION);
  });
});
