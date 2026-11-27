import { describe, expect, it } from 'vitest';
import {
  applyDemoScenario,
  createDemoWorkspace,
  createRecoveryFixture,
  DEMO_BATCH_IDS,
  DEMO_CONVERSATION_IDS,
  DEMO_ORDERS_ID,
  DEMO_PORTFOLIO_ID,
  DEMO_READING_ID,
  DEMO_TASK_IDS,
  PRESET_PROJECT_IDS,
  PRESET_DATA_VERSION,
  RECOVERY_SCENARIO_EXPECTATIONS,
  type RecoveryScenario,
} from './demo';
import { buildExportPlan } from '../shared/exportPlan';
import { currentVersion, isTaskValidForExport } from '../shared/core';
import { taskRecordState } from '../shared/taskRecordState';
import {
  validateProjectRecord,
  validateProjectRecordReferences,
} from '../shared/projectProtocol';

const projectExpectations = [
  {
    id: DEMO_PORTFOLIO_ID,
    name: '商品独立站',
    tasks: 12,
    exported: 5,
    feedback: 2,
    pending: 3,
  },
  {
    id: DEMO_ORDERS_ID,
    name: '小店订单管理后台',
    tasks: 9,
    exported: 3,
    feedback: 1,
    pending: 2,
  },
  {
    id: DEMO_READING_ID,
    name: '习惯打卡 App',
    tasks: 8,
    exported: 3,
    feedback: 1,
    pending: 1,
  },
] as const;

function tasksOf(
  workspace: ReturnType<typeof createDemoWorkspace>,
  projectId: string,
) {
  return workspace.tasks.filter(
    (task) => task.projectId === projectId && isTaskValidForExport(task),
  );
}

function receiptContext(
  workspace: ReturnType<typeof createDemoWorkspace>,
  projectId: string,
) {
  return {
    projectId,
    taskIds: new Set(workspace.tasks.map((task) => task.id)),
    conversationIds: new Set(workspace.conversations.map((item) => item.id)),
    exportBatches: workspace.exports.map((record) => ({
      batchId: record.batchId!,
      projectId: record.projectId,
      taskIds: record.taskIds,
    })),
  };
}

describe('三个固定虚构项目', () => {
  it('生成确定性的三个项目、稳定 ID 和一次性标记', () => {
    const first = createDemoWorkspace('C:\\Downloads');
    const second = createDemoWorkspace('C:\\Downloads');
    expect(first).toEqual(second);
    expect(first.kind).toBe('demo');
    expect(first.presetDatasetVersion).toBe(PRESET_DATA_VERSION);
    expect(first.projects.map((project) => project.id)).toEqual([
      ...PRESET_PROJECT_IDS,
    ]);
    expect(first.projects.map((project) => project.name)).toEqual(
      projectExpectations.map((item) => item.name),
    );
    expect(first.currentProjectId).toBe(DEMO_PORTFOLIO_ID);
    expect(
      first.projects.every(
        (project) => project.path === '' && project.source === 'demo',
      ),
    ).toBe(true);
    expect(first.projects.every((project) => !project.toolSetups?.length)).toBe(
      true,
    );
    expect(first.tasks).toHaveLength(29);
  });

  it('每个项目都有四个短名称对话、三项需求、清楚模块和无任务讨论', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    for (const expected of projectExpectations) {
      const conversations = workspace.conversations.filter(
        (item) => item.projectId === expected.id,
      );
      const requirements = workspace.requirements.filter(
        (item) => item.projectId === expected.id,
      );
      const modules = workspace.featureModules.filter(
        (item) => item.projectId === expected.id,
      );
      expect(conversations).toHaveLength(4);
      expect(conversations.every((item) => item.title.length <= 8)).toBe(true);
      expect(requirements).toHaveLength(3);
      expect(modules.length).toBeGreaterThanOrEqual(3);
      expect(
        workspace.tasks.some(
          (task) =>
            task.projectId === expected.id &&
            task.featureModuleIds.length === 0,
        ),
      ).toBe(true);
      expect(
        conversations.some(
          (conversation) =>
            !workspace.tasks.some(
              (task) => task.conversationId === conversation.id,
            ),
        ),
      ).toBe(true);
      expect(
        requirements.every(
          (item) =>
            item.description.length > 10 && item.featureModuleIds.length === 1,
        ),
      ).toBe(true);
      expect(modules.every((item) => item.requirementIds.length > 0)).toBe(
        true,
      );
    }
  });

  it('任务正文均有目标、范围、复用方向和必要限制', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    for (const task of workspace.tasks) {
      expect(task.body).toContain('## 目标');
      expect(task.body).toContain('## 范围');
      expect(task.body).toContain('## 复用方向');
      expect(task.body).toContain('## 必要限制');
      expect(task.body).not.toContain('演示');
      expect(task.acceptance).toHaveLength(2);
      expect(task.verification.status).toBe('未核实');
    }
  });

  it('严格保持 12/9/8 项及导出、反馈、待处理计数', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    for (const expected of projectExpectations) {
      const tasks = tasksOf(workspace, expected.id);
      const states = tasks.map((task) => taskRecordState(task, workspace));
      expect(tasks).toHaveLength(expected.tasks);
      expect(states.filter((state) => state === '未导出')).toHaveLength(
        expected.tasks - expected.exported,
      );
      expect(states.filter((state) => state === '已导出')).toHaveLength(
        expected.exported - expected.feedback,
      );
      expect(states.filter((state) => state === '有开发反馈')).toHaveLength(
        expected.feedback,
      );
      expect(states.filter((state) => state !== '未导出')).toHaveLength(
        expected.exported,
      );
      expect(
        workspace.proposals.filter(
          (item) => item.projectId === expected.id && item.status === '待审批',
        ),
      ).toHaveLength(expected.pending);
    }
    expect(workspace.exports.map((record) => record.batchId)).toEqual([
      ...DEMO_BATCH_IDS,
    ]);
    expect(workspace.exports.flatMap((record) => record.taskIds)).toHaveLength(
      11,
    );
  });

  it('导出记录有完整版本快照，文件名和恢复内容不含开发标识', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    for (const record of workspace.exports) {
      expect(record.filePath).toBe('');
      expect(record.fileName).not.toMatch(/演示|demo/i);
      expect(record.content).toContain('## 任务正文');
      expect(record.snapshots).toHaveLength(record.taskIds.length);
      for (const taskId of record.taskIds) {
        const task = workspace.tasks.find((item) => item.id === taskId)!;
        const snapshot = record.snapshots!.find(
          (item) => item.taskId === taskId,
        )!;
        expect(record.versions[taskId]).toBe(1);
        expect(snapshot).toMatchObject({
          version: 1,
          versionId: task.versions[0].id,
          versionCreatedAt: task.versions[0].createdAt,
          title: task.title,
          body: task.body,
          acceptance: task.acceptance,
          verification: { status: '未核实', evidence: '' },
        });
      }
    }
  });

  it('四条反馈只描述完成或部分完成，不声称验收通过', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const receipts = workspace.protocolRecords!.filter(
      (record) => record.kind === 'development-receipt',
    );
    expect(receipts).toHaveLength(4);
    expect(receipts.map((receipt) => receipt.outcome)).toEqual([
      '完成',
      '部分完成',
      '完成',
      '完成',
    ]);
    for (const receipt of receipts) {
      const record = validateProjectRecord(receipt);
      validateProjectRecordReferences(
        record,
        receiptContext(workspace, receipt.projectId),
      );
      expect(receipt.content).toContain('不代表验收通过');
      const task = workspace.tasks.find((item) => item.id === receipt.taskId)!;
      expect(receipt.contentVersion).toBe(currentVersion(task));
      expect(task.developmentReceiptIds).toContain(receipt.id);
    }
    const partial = receipts.find((receipt) => receipt.outcome === '部分完成')!;
    expect(partial.summary).toContain('边界处理仍未完成');
    expect(partial.content).toContain('库存上限');
  });

  it('审批前任务不变，建议覆盖合并、复用和影响且不跨项目', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const before = JSON.stringify(workspace.tasks);
    expect(workspace.proposals).toHaveLength(6);
    expect(workspace.proposals.every((item) => item.status === '待审批')).toBe(
      true,
    );
    expect(new Set(workspace.proposals.map((item) => item.type))).toEqual(
      new Set(['合并', '复用', '依赖']),
    );
    expect(
      workspace.proposals.every((item) =>
        item.sourceTaskIds.every(
          (id) =>
            workspace.tasks.find((task) => task.id === id)?.projectId ===
            item.projectId,
        ),
      ),
    ).toBe(true);
    expect(JSON.stringify(workspace.tasks)).toBe(before);
  });

  it('无模块深色模式任务仍可导出，依赖任务保留外部依赖说明', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const dark = workspace.tasks.find((task) => task.id === DEMO_TASK_IDS[11])!;
    const darkPlan = buildExportPlan(workspace, {
      projectId: DEMO_PORTFOLIO_ID,
      scope: {
        kind: 'conversation',
        conversationId: DEMO_CONVERSATION_IDS.preferences,
      },
      selectedTaskIds: [dark.id],
    });
    expect(dark.featureModuleIds).toEqual([]);
    expect(darkPlan.totalTasks).toBe(1);
    expect(darkPlan.files[0].content).toContain('深色模式');
    expect(darkPlan.files[0].content).toContain('不要求先补模块才能导出');
    const plan = buildExportPlan(workspace, {
      projectId: DEMO_PORTFOLIO_ID,
      scope: {
        kind: 'conversation',
        conversationId: DEMO_CONVERSATION_IDS.cases,
      },
      selectedTaskIds: [DEMO_TASK_IDS[5], DEMO_TASK_IDS[6]],
    });
    expect(
      JSON.stringify(plan.files.flatMap((file) => file.externalDependencies)),
    ).toContain(DEMO_TASK_IDS[4]);
  });
});

describe('五个独立离线恢复检查点', () => {
  const scenarios = Object.keys(
    RECOVERY_SCENARIO_EXPECTATIONS,
  ) as RecoveryScenario[];

  it.each(scenarios)('%s 不混入正常基线并记录预期数量', (scenario) => {
    const workspace = createRecoveryFixture(scenario);
    expect(workspace.tasks).toHaveLength(1);
    expect(workspace.exports).toHaveLength(0);
    expect(workspace.syncRuns.at(-1)?.detail).toContain(
      RECOVERY_SCENARIO_EXPECTATIONS[scenario],
    );
    const executions =
      workspace.protocolRecords?.filter(
        (record) => record.kind === 'execution-record',
      ) || [];
    expect(executions).toHaveLength(scenario === 'start-without-end' ? 1 : 0);
    expect(workspace.tasks[0].executionRecordIds).toEqual(
      scenario === 'start-without-end' ? [executions[0].id] : undefined,
    );
  });

  it('有 ID 且工具完成：保留未在软件导出事实', () => {
    const workspace = createRecoveryFixture('direct-completion');
    const task = workspace.tasks[0];
    expect(workspace.protocolRecords?.map((record) => record.kind)).toEqual([
      'task-spec',
      'development-receipt',
    ]);
    expect(workspace.protocolRecords?.[1]).toMatchObject({
      taskId: task.id,
      contentVersion: 1,
      outcome: '完成',
    });
    expect(task.status).toBe('待验收');
    expect(taskRecordState(task, workspace)).toBe('有开发反馈');
  });

  it('购物车部分完成：保留数量边界剩余范围', () => {
    const workspace = createRecoveryFixture('partial-cart');
    const task = workspace.tasks[0];
    expect(task.title).toBe('购物车数量调整');
    expect(task.body).toContain('数量必须为正整数且不超过库存');
    expect(workspace.protocolRecords?.[1]).toMatchObject({
      outcome: '部分完成',
      contentVersion: 1,
    });
    expect(
      workspace.protocolRecords?.[1].kind === 'development-receipt' &&
        workspace.protocolRecords[1].content,
    ).toContain('手工输入越界');
    expect(taskRecordState(task, workspace)).toBe('有开发反馈');
  });

  it('只有手工交付：没有回执时保持未知', () => {
    const workspace = createRecoveryFixture('manual-without-receipt');
    expect(workspace.tasks[0].copiedAt).toBeTruthy();
    expect(workspace.tasks[0].developmentReceiptIds).toBeUndefined();
    expect(workspace.protocolRecords).toHaveLength(0);
    expect(workspace.tasks[0].verification.status).toBe('未核实');
  });

  it('旧版完成：当前新增周期要求不被旧回执覆盖', () => {
    const workspace = createRecoveryFixture('old-version-completion');
    const task = workspace.tasks[0];
    expect(task.title).toBe('提醒');
    expect(currentVersion(task)).toBe(2);
    expect(task.body).toContain('周期修改后重新计算下一次提醒');
    expect(workspace.protocolRecords?.[1]).toMatchObject({
      outcome: '完成',
      contentVersion: 1,
    });
    expect(taskRecordState(task, workspace)).toBe('未导出');
  });

  it('异常开始：无结束记录时保留待核对，不猜测完成', () => {
    const workspace = createRecoveryFixture('start-without-end');
    expect(workspace.protocolRecords).toHaveLength(2);
    expect(workspace.protocolRecords?.[0].kind).toBe('task-spec');
    expect(workspace.protocolRecords?.[1]).toMatchObject({
      kind: 'execution-record',
      phase: '开始',
    });
    expect(
      workspace.protocolRecords?.some(
        (record) => record.kind === 'development-receipt',
      ),
    ).toBe(false);
    expect(workspace.protocolIssues).toHaveLength(1);
    expect(workspace.protocolIssues?.[0]).toMatchObject({
      kind: 'execution-record',
      code: 'partial',
      status: '待核对',
    });
    expect(workspace.tasks[0].status).toBe('待执行');
    expect(taskRecordState(workspace.tasks[0], workspace)).toBe('有开发反馈');
  });
});

describe('内部场景隔离', () => {
  it('旧历史不增加有效任务，旧对话新增任务幂等', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    expect(tasksOf(workspace, DEMO_PORTFOLIO_ID)).toHaveLength(12);
    applyDemoScenario(workspace, 'history-refresh');
    expect(tasksOf(workspace, DEMO_PORTFOLIO_ID)).toHaveLength(12);
    expect(
      workspace.tasks.find(
        (task) => task.id === `${DEMO_PORTFOLIO_ID}_legacy_category`,
      )?.archived,
    ).toBe(true);
    applyDemoScenario(workspace, 'incremental-task');
    expect(tasksOf(workspace, DEMO_PORTFOLIO_ID)).toHaveLength(13);
    applyDemoScenario(workspace, 'incremental-task');
    expect(tasksOf(workspace, DEMO_PORTFOLIO_ID)).toHaveLength(13);
  });

  it('工具确认场景不伪造连接，真实工作区拒绝内部场景', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    expect(applyDemoScenario(workspace, 'tool-confirmation')).toContain(
      '未调用真实工具',
    );
    expect(
      workspace.projects.every(
        (project) => project.deployment.tools === '未接入',
      ),
    ).toBe(true);
    workspace.kind = 'real';
    expect(() => applyDemoScenario(workspace, 'tool-confirmation')).toThrow(
      '只能用于演示工作区',
    );
  });
});
