import { describe, expect, it } from 'vitest';
import { createDemoWorkspace } from '../main/demo';
import type {
  Conversation,
  ExportRecord,
  FeatureModule,
  Task,
  Workspace,
} from './model';
import { buildExportPlan, exportPlanSignature } from './exportPlan';

const createdAt = '2026-11-25T10:00:00.000Z';

function localStamp(value: string): string {
  const date = new Date(value);
  const pad = (part: number): string => String(part).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}_${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`;
}

function module(id: string, name: string): FeatureModule {
  return {
    id,
    projectId: 'demo_project_a',
    name,
    description: '',
    requirementIds: [],
    createdAt,
    updatedAt: createdAt,
  };
}

function conversation(id: string, title: string): Conversation {
  return {
    id,
    projectId: 'demo_project_a',
    sourceTool: '手动导入',
    sourceConversationId: id,
    title,
    syncedAt: createdAt,
    sourceType: 'manual',
    syncStatus: '已同步',
  };
}

function task(id: string, options: Partial<Task> = {}): Task {
  return {
    id,
    projectId: 'demo_project_a',
    conversationId: 'conv_a',
    title: id,
    body: `正文 ${id}`,
    acceptance: [`验收 ${id}`],
    dependencies: [],
    requirementIds: [],
    featureModuleIds: ['module_a'],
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
    ...options,
  };
}

function fixture(): Workspace {
  const workspace = createDemoWorkspace('C:\\Downloads');
  workspace.projects[0].id = 'demo_project_a';
  workspace.tasks = [];
  workspace.conversations = [conversation('conv_a', '同名对话')];
  workspace.sourceOccurrences = [];
  workspace.requirements = [];
  workspace.featureModules = [
    module('module_a', '登录'),
    module('module_b', '登录'),
  ];
  workspace.exports = [];
  workspace.proposals = [];
  workspace.operationLogs = [];
  return workspace;
}

function exported(taskId: string, version: number): ExportRecord {
  return {
    id: `export-${taskId}-${version}`,
    projectId: 'demo_project_a',
    type: '任务',
    filePath: 'C:\\Downloads\\history.md',
    taskIds: [taskId],
    versions: { [taskId]: version },
    createdAt,
  };
}

describe('导出计划', () => {
  it('签名覆盖批次元数据和最终文件内容', () => {
    const workspace = fixture();
    workspace.tasks = [task('valid')];
    const input = {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation' as const, conversationId: 'conv_a' },
    };
    const plan = buildExportPlan(workspace, input, 'batch-a', createdAt);
    expect(exportPlanSignature({ ...plan, batchId: 'batch-b' })).not.toBe(
      exportPlanSignature(plan),
    );
    expect(
      exportPlanSignature({
        ...plan,
        generatedAt: '2026-11-26T10:00:00.000Z',
      }),
    ).not.toBe(exportPlanSignature(plan));
    expect(exportPlanSignature({ ...plan, workspaceKind: 'real' })).not.toBe(
      exportPlanSignature(plan),
    );
    expect(
      exportPlanSignature({
        ...plan,
        files: [{ ...plan.files[0], fileName: 'changed.md' }],
      }),
    ).not.toBe(exportPlanSignature(plan));
    expect(
      exportPlanSignature({
        ...plan,
        files: [{ ...plan.files[0], content: 'changed' }],
      }),
    ).not.toBe(exportPlanSignature(plan));
  });

  it('默认和显式选择都排除接入前历史及已合并替代任务', () => {
    const workspace = fixture();
    workspace.tasks = [
      task('valid'),
      task('history', { recordingEligible: false }),
      task('merged', { mergedByTaskId: 'replacement' }),
      task('replaced', { replacedByTaskId: 'replacement' }),
    ];
    const input = {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation' as const, conversationId: 'conv_a' },
    };
    const defaults = buildExportPlan(workspace, input);
    expect(defaults.files.flatMap((file) => file.taskIds)).toEqual(['valid']);
    expect(defaults.excludedItems.map((item) => item.taskId)).toEqual(
      expect.arrayContaining(['history', 'merged', 'replaced']),
    );
    const selected = buildExportPlan(workspace, {
      ...input,
      selectedTaskIds: ['history', 'merged', 'replaced'],
    });
    expect(selected.files).toEqual([]);
    expect(selected.totalTasks).toBe(0);
  });
  it('无选择时采用当前对话全部筛选结果，并区分已导出版本与新版本', () => {
    const workspace = fixture();
    const newer = task('newer');
    newer.versions.push({
      id: 'newer-v2',
      version: 2,
      title: 'newer',
      body: '第二版正文',
      acceptance: ['第二版验收'],
      createdAt,
    });
    workspace.tasks = [
      task('exported', { title: 'newer-exported' }),
      task('newer', { title: 'newer', versions: newer.versions }),
      task('cancelled', { status: '已取消' }),
      task('replaced', { status: '被替代' }),
      task('other', { conversationId: 'conv_other' }),
    ];
    workspace.exports = [exported('exported', 1), exported('newer', 1)];

    const plan = buildExportPlan(
      workspace,
      {
        projectId: 'demo_project_a',
        scope: { kind: 'conversation', conversationId: 'conv_a' },
        filters: { search: 'newer' },
      },
      'batch-test',
      createdAt,
    );

    expect(plan.totalTasks).toBe(1);
    expect(plan.files[0].snapshots[0]).toMatchObject({
      taskId: 'newer',
      version: 2,
      body: '第二版正文',
    });
    expect(plan.excludedItems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          taskId: 'exported',
          reason: '当前版本已导出',
        }),
      ]),
    );
    expect(plan.files[0].content).toContain('第二版正文');

    workspace.tasks
      .find((item) => item.id === 'newer')!
      .versions.push({
        id: 'newer-v3',
        version: 3,
        title: 'newer',
        body: '第三版正文',
        acceptance: [],
        createdAt,
      });
    expect(plan.files[0].content).toContain('第二版正文');
    expect(plan.files[0].content).not.toContain('第三版正文');
    const refreshed = buildExportPlan(
      workspace,
      plan.input,
      'batch-test',
      createdAt,
    );
    expect(refreshed.signature).not.toBe(exportPlanSignature(plan));
  });

  it('显式选择优先于范围与筛选，且同一任务只分配一次', () => {
    const workspace = fixture();
    workspace.tasks = [
      task('inside'),
      task('outside', { conversationId: 'conv_other' }),
    ];
    const plan = buildExportPlan(workspace, {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation', conversationId: 'conv_a' },
      filters: { search: '不存在的关键词' },
      selectedTaskIds: ['outside', 'outside'],
    });
    expect(plan.files.flatMap((file) => file.taskIds)).toEqual(['outside']);
    expect(plan.totalTasks).toBe(1);
  });

  it('同名模块按稳定 ID 分组，跨组依赖给出先后且不显示并行', () => {
    const workspace = fixture();
    workspace.tasks = [
      task('a1'),
      task('b1', {
        featureModuleIds: ['module_b'],
        dependencies: ['a1'],
      }),
      task('multi', { featureModuleIds: ['module_a', 'module_b'] }),
    ];
    const plan = buildExportPlan(
      workspace,
      {
        projectId: 'demo_project_a',
        scope: { kind: 'conversation', conversationId: 'conv_a' },
      },
      'batch-groups',
      createdAt,
    );

    expect(plan.files.map((file) => file.moduleId)).toEqual([
      'module_a',
      'module_b',
    ]);
    expect(plan.files.map((file) => file.snapshots.length)).toEqual([2, 1]);
    expect(plan.files.flatMap((file) => file.taskIds).sort()).toEqual([
      'a1',
      'b1',
      'multi',
    ]);
    expect(plan.files[1].dependsOnGroupIds).toEqual(['module_module_a']);
    expect(plan.files[1].content).toContain('先完成第 1 组“登录（2 项）”');
    expect(plan.files[1].content).toContain('a1（a1 · v1）完成后执行');
    const expectedFileName = `${workspace.projects[0].name}_登录_2_${localStamp(createdAt)}.md`;
    expect(plan.files[0].fileName).toBe(expectedFileName);
    workspace.kind = 'real';
    const realPlan = buildExportPlan(
      workspace,
      {
        projectId: 'demo_project_a',
        scope: { kind: 'conversation', conversationId: 'conv_a' },
      },
      'batch-groups',
      createdAt,
    );
    expect(realPlan.files[0].fileName).toBe(expectedFileName);
    expect(plan.files[0].content).toContain('批次：batch-groups');
    expect(plan.files[0].content).toContain('连续执行要求');
    expect(plan.files[0].content).toContain('回执要求');
  });

  it('无模块、缺失依赖与循环任务正常导出，只保留依赖提醒', () => {
    const workspace = fixture();
    workspace.tasks = [
      task('unassigned', { featureModuleIds: [] }),
      task('missing', { featureModuleIds: [], dependencies: ['not-found'] }),
      task('cycle_a', { featureModuleIds: [], dependencies: ['cycle_b'] }),
      task('cycle_b', { featureModuleIds: [], dependencies: ['cycle_a'] }),
      task('confirmed', { featureModuleIds: [] }),
    ];
    const plan = buildExportPlan(workspace, {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation', conversationId: 'conv_a' },
    });

    expect(plan.totalTasks).toBe(5);
    expect(plan.files).toHaveLength(1);
    expect(plan.files[0].name).toBe('同名对话');
    expect(plan.files[0].moduleId).toBeUndefined();
    expect(plan.files.flatMap((file) => file.taskIds).sort()).toEqual([
      'confirmed',
      'cycle_a',
      'cycle_b',
      'missing',
      'unassigned',
    ]);
    expect(plan.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          taskId: 'missing',
          reasons: ['缺失依赖：not-found'],
        }),
        expect.objectContaining({
          taskId: 'cycle_a',
          reasons: expect.arrayContaining(['任务依赖形成循环']),
        }),
      ]),
    );
    expect(plan.warnings.some((item) => item.taskId === 'unassigned')).toBe(
      false,
    );
    expect(plan.files[0].orderingReliable).toBe(false);
    expect(plan.files[0].content).toContain('不表示已确定可并行或严格先后');
    expect(plan.files[0].content).not.toContain('尚未填写');
    expect(plan.files[0].content).not.toContain('未核实');
  });

  it('30 条无模块有正文任务生成一份完整任务书', () => {
    const workspace = fixture();
    workspace.tasks = Array.from({ length: 30 }, (_, index) =>
      task(`task_${index + 1}`, {
        featureModuleIds: [],
        acceptance: [],
        difficulty: { level: '信息不足', source: '未评估', basis: '' },
      }),
    );
    const plan = buildExportPlan(workspace, {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation', conversationId: 'conv_a' },
    });

    expect(plan.totalTasks).toBe(30);
    expect(plan.files).toHaveLength(1);
    expect(plan.files[0].snapshots).toHaveLength(30);
    expect(plan.files[0].content.match(/正文 task_/g)).toHaveLength(30);
    expect(plan.warnings).toEqual([]);
    expect(plan.skippedItems).toEqual([]);
    expect(plan.files[0].content).not.toContain('未分配功能模块');
  });

  it('失效模块与多模块任务只输出一次，不编造模块归属', () => {
    const workspace = fixture();
    workspace.tasks = [
      task('invalid_module', { featureModuleIds: ['missing_module'] }),
      task('multi', { featureModuleIds: ['module_b', 'module_a'] }),
    ];
    const plan = buildExportPlan(workspace, {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation', conversationId: 'conv_a' },
      selectedTaskIds: ['invalid_module', 'multi'],
    });

    expect(plan.files.flatMap((file) => file.taskIds)).toEqual([
      'invalid_module',
      'multi',
    ]);
    expect(
      plan.files.find((file) => file.moduleId === 'module_a')?.taskIds,
    ).toEqual(['multi']);
    expect(plan.files.find((file) => !file.moduleId)?.taskIds).toEqual([
      'invalid_module',
    ]);
    expect(plan.warnings).toEqual([]);
    expect(plan.skippedItems).toEqual([]);
  });

  it('跨项目、取消和归档依赖允许导出且不混入其他项目正文', () => {
    const workspace = fixture();
    workspace.tasks = [
      task('cross', { dependencies: ['other_project'] }),
      task('cancelled_dependency', { dependencies: ['cancelled'] }),
      task('archived_dependency', { dependencies: ['archived'] }),
      task('other_project', {
        projectId: 'demo_project_b',
        body: '其他项目秘密正文',
      }),
      task('cancelled', { status: '已取消' }),
      task('archived', { archived: true }),
    ];
    const plan = buildExportPlan(workspace, {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation', conversationId: 'conv_a' },
    });

    expect(plan.files.flatMap((file) => file.taskIds)).toEqual([
      'cross',
      'cancelled_dependency',
      'archived_dependency',
    ]);
    expect(plan.files[0].content).toContain('跨项目前置条件');
    expect(plan.files[0].content).toContain('前置任务已取消');
    expect(plan.files[0].content).toContain('前置任务已归档');
    expect(plan.files[0].content).not.toContain('其他项目秘密正文');
    expect(plan.files[0].content).not.toContain('已取消\n');
  });

  it('组间循环保留全部任务并明确顺序未确定', () => {
    const workspace = fixture();
    workspace.tasks = [
      task('a1', { dependencies: ['b1'] }),
      task('b1', {
        featureModuleIds: ['module_b'],
        dependencies: ['a1'],
      }),
    ];
    const plan = buildExportPlan(workspace, {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation', conversationId: 'conv_a' },
    });

    expect(plan.files).toHaveLength(2);
    expect(plan.files.flatMap((file) => file.taskIds).sort()).toEqual([
      'a1',
      'b1',
    ]);
    expect(plan.files.every((file) => !file.orderingReliable)).toBe(true);
    expect(plan.warnings).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          taskId: 'a1',
          reasons: expect.arrayContaining(['执行组依赖形成循环']),
        }),
      ]),
    );
    expect(
      plan.files.every((file) => file.content.includes('顺序未确定')),
    ).toBe(true);
  });

  it('明确选择已导出任务可再次导出，默认范围仍去重', () => {
    const workspace = fixture();
    workspace.tasks = [task('exported')];
    workspace.exports = [exported('exported', 1)];
    const input = {
      projectId: 'demo_project_a',
      scope: {
        kind: 'conversation' as const,
        conversationId: 'conv_a',
      },
    };

    expect(buildExportPlan(workspace, input).files).toEqual([]);
    const repeated = buildExportPlan(workspace, {
      ...input,
      selectedTaskIds: ['exported'],
    });
    expect(repeated.files.flatMap((file) => file.taskIds)).toEqual([
      'exported',
    ]);
    expect(repeated.excludedItems).toEqual([]);
  });

  it('Windows 保留名和尾点被清理，文件名使用本地时间', () => {
    const workspace = fixture();
    workspace.projects[0].name = 'CON';
    workspace.conversations[0].title = 'LPT1.';
    workspace.tasks = [task('windows-name', { featureModuleIds: [] })];
    const plan = buildExportPlan(
      workspace,
      {
        projectId: 'demo_project_a',
        scope: { kind: 'conversation', conversationId: 'conv_a' },
      },
      'batch-windows-name',
      createdAt,
    );
    expect(plan.files[0].fileName).toBe(
      `_CON__LPT1_1_${localStamp(createdAt)}.md`,
    );
    expect(plan.files[0].content).toContain(createdAt);
  });

  it('标题和正文均为空的任务单独跳过，不影响其他任务', () => {
    const workspace = fixture();
    workspace.tasks = [
      task('empty', {
        title: '',
        body: '',
        versions: [
          {
            id: 'empty-v1',
            version: 1,
            title: '',
            body: '',
            acceptance: [],
            createdAt,
          },
        ],
      }),
      task('readable'),
    ];
    const plan = buildExportPlan(workspace, {
      projectId: 'demo_project_a',
      scope: { kind: 'conversation', conversationId: 'conv_a' },
    });

    expect(plan.totalTasks).toBe(1);
    expect(plan.files.flatMap((file) => file.taskIds)).toEqual(['readable']);
    expect(plan.skippedItems).toEqual([
      expect.objectContaining({ taskId: 'empty', reason: '标题和正文均为空' }),
    ]);
  });
});
