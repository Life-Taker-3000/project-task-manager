import { describe, expect, it } from 'vitest';
import {
  applyProposal,
  buildHandbook,
  exportUnknownDependencies,
  isProposalExpired,
  isTaskValidForExport,
  proposalSourceError,
  sortTasksByDependency,
  splitTaskMarkdown,
  undoApproval,
  validateTaskDependencies,
} from './core';
import {
  createDemoWorkspace,
  DEMO_MERGE_PROPOSAL_ID,
  DEMO_PORTFOLIO_ID,
  DEMO_READING_ID,
  DEMO_TASK_IDS,
} from '../main/demo';

describe('任务书解析与依赖', () => {
  it('有效任务排除接入前历史、归档、取消和已合并替代记录', () => {
    const task = createDemoWorkspace('C:\\Downloads').tasks[0];
    expect(isTaskValidForExport(task)).toBe(true);
    expect(isTaskValidForExport({ ...task, recordingEligible: false })).toBe(
      false,
    );
    expect(isTaskValidForExport({ ...task, archived: true })).toBe(false);
    expect(isTaskValidForExport({ ...task, status: '已取消' })).toBe(false);
    expect(isTaskValidForExport({ ...task, status: '被替代' })).toBe(false);
    expect(
      isTaskValidForExport({ ...task, replacedByTaskId: 'new-task' }),
    ).toBe(false);
    expect(isTaskValidForExport({ ...task, mergedByTaskId: 'new-task' })).toBe(
      false,
    );
  });
  it('按二级标题拆分且保留正文', () => {
    const chunks = splitTaskMarkdown(
      '# 任务书\n## 登录\n完成登录\n## 导出\n生成 ZIP',
    );
    expect(chunks).toEqual([
      { title: '登录', body: '完成登录' },
      { title: '导出', body: '生成 ZIP' },
    ]);
  });

  it('阻止自身依赖和循环依赖', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const [first, second] = workspace.tasks;
    expect(
      validateTaskDependencies(first.id, [first.id], workspace.tasks),
    ).toContain('自身');
    expect(
      validateTaskDependencies(
        first.id,
        [second.id],
        workspace.tasks.map((task) =>
          task.id === second.id ? { ...task, dependencies: [first.id] } : task,
        ),
      ),
    ).toContain('循环');
  });

  it('按依赖排序并识别未知依赖', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const ordered = sortTasksByDependency(
      workspace.tasks.filter((task) =>
        [DEMO_TASK_IDS[3], DEMO_TASK_IDS[4]].includes(task.id),
      ),
    );
    expect(ordered.map((task) => task.id)).toEqual([
      DEMO_TASK_IDS[3],
      DEMO_TASK_IDS[4],
    ]);
    expect(
      exportUnknownDependencies(
        { ...workspace.tasks[0], dependencies: ['missing'] },
        workspace.tasks,
      ),
    ).toEqual(['missing']);
  });
});

describe('审批应用、幂等与撤销', () => {
  it('审批前正式任务不变；通过后保留全部验收和来源', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const before = JSON.stringify(workspace.tasks);
    const result = applyProposal(workspace, DEMO_MERGE_PROPOSAL_ID);
    expect(JSON.stringify(workspace.tasks)).toBe(before);
    const merged = result.workspace.tasks.find(
      (task) =>
        task.id ===
        result.workspace.tasks.find((source) => source.id === DEMO_TASK_IDS[1])
          ?.mergedByTaskId,
    );
    expect(merged).toBeDefined();
    expect(merged!.acceptance).toEqual(
      expect.arrayContaining(['分类切换后结果正确', '关键词结果符合资料']),
    );
    expect(merged!.sourceOccurrenceIds).toEqual(
      expect.arrayContaining([
        `${DEMO_PORTFOLIO_ID}_O02`,
        `${DEMO_PORTFOLIO_ID}_O03`,
      ]),
    );
    expect(
      result.workspace.tasks.find((task) => task.id === DEMO_TASK_IDS[1])
        ?.status,
    ).toBe('被替代');
    expect(
      result.workspace.proposals.find(
        (item) => item.id === DEMO_MERGE_PROPOSAL_ID,
      )?.status,
    ).toBe('已通过');
    expect(result.workspace.exports).toEqual(workspace.exports);
  });

  it('重复应用只生效一次', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const first = applyProposal(workspace, DEMO_MERGE_PROPOSAL_ID).workspace;
    const second = applyProposal(first, DEMO_MERGE_PROPOSAL_ID).workspace;
    expect(second.tasks.length).toBe(first.tasks.length);
    expect(second.operationLogs.length).toBe(first.operationLogs.length);
  });

  it('来源版本变化后旧建议过期', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const task = workspace.tasks.find((item) => item.id === DEMO_TASK_IDS[1])!;
    task.versions.push({
      id: 'v2',
      version: 2,
      title: task.title,
      body: task.body,
      acceptance: task.acceptance,
      createdAt: new Date().toISOString(),
    });
    const proposal = workspace.proposals.find(
      (item) => item.id === DEMO_MERGE_PROPOSAL_ID,
    )!;
    expect(proposalSourceError(proposal, workspace)).toContain('过期');
    expect(isProposalExpired(proposal, workspace)).toBe(true);
    expect(() => applyProposal(workspace, proposal.id)).toThrow('过期');
    proposal.status = '已拒绝';
    expect(isProposalExpired(proposal, workspace)).toBe(false);
  });

  it('跨项目任务不得误合并', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const proposal = workspace.proposals.find(
      (item) => item.id === DEMO_MERGE_PROPOSAL_ID,
    )!;
    const cross = {
      ...workspace.tasks[4],
      id: 'demo_reading_cross',
      projectId: DEMO_READING_ID,
    };
    workspace.tasks.push(cross);
    proposal.sourceTaskIds = [DEMO_TASK_IDS[1], cross.id];
    proposal.sourceVersions[cross.id] = 1;
    expect(proposalSourceError(proposal, workspace)).toContain('跨项目');
  });

  it('撤销恢复原记录；后续编辑会产生冲突', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const applied = applyProposal(workspace, DEMO_MERGE_PROPOSAL_ID).workspace;
    const undone = undoApproval(applied, DEMO_MERGE_PROPOSAL_ID);
    expect(
      undone.tasks.find((task) => task.id === DEMO_TASK_IDS[1])?.status,
    ).toBe('待执行');
    const appliedAgain = applyProposal(
      undone,
      DEMO_MERGE_PROPOSAL_ID,
    ).workspace;
    const merged = appliedAgain.tasks.find(
      (task) =>
        task.id ===
        appliedAgain.tasks.find((source) => source.id === DEMO_TASK_IDS[1])
          ?.mergedByTaskId,
    )!;
    merged.body += '\n后续人工编辑';
    expect(() => undoApproval(appliedAgain, DEMO_MERGE_PROPOSAL_ID)).toThrow(
      '不能静默撤销',
    );
  });
});

describe('项目手册与演示数据', () => {
  it('手册只使用当前项目，复制和导出不改变完成口径', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const handbook = buildHandbook(workspace, DEMO_PORTFOLIO_ID);
    expect(handbook).toContain('商品独立站');
    expect(handbook).toContain('一、产品功能预期');
    expect(handbook).toContain('二、功能说明');
    expect(handbook).toContain('三、开发进度');
    expect(handbook).not.toContain('习惯打卡 App');
    const copied = workspace.tasks.find(
      (task) => task.id === DEMO_TASK_IDS[1],
    )!;
    expect(copied.copiedAt).toBeTruthy();
    expect(copied.verification.status).toBe('未核实');
  });

  it('内部工作区包含三个隔离项目、短标题和无任务对话', () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    expect(workspace.projects).toHaveLength(3);
    expect(workspace.tasks).toHaveLength(29);
    expect(
      workspace.conversations.find(
        (item) => item.id === `${DEMO_PORTFOLIO_ID}_C01`,
      )?.title,
    ).toBe('商品浏览');
    expect(
      workspace.tasks.some(
        (task) => task.conversationId === `${DEMO_PORTFOLIO_ID}_C04`,
      ),
    ).toBe(false);
    expect(
      workspace.tasks.find((task) => task.id === DEMO_TASK_IDS[0])
        ?.sourceOccurrenceIds,
    ).toEqual([`${DEMO_PORTFOLIO_ID}_O01`]);
  });
});
