import { describe, expect, it } from 'vitest';
import { createDemoWorkspace } from '../main/demo';
import { currentVersion } from './core';
import { buildExportPlan } from './exportPlan';
import {
  taskRecordState,
  taskExecutionEvidence,
  defaultDeliveryExclusionReason,
} from './taskRecordState';
import { taskDeliveryIdentity } from './taskIdentity';
import { exportPlanInputSchema } from '../main/schemas';

function fixture() {
  const workspace = createDemoWorkspace('C:\\Downloads');
  workspace.exports = [];
  workspace.protocolRecords = [];
  const task = workspace.tasks[0];
  task.status = '执行中';
  return { workspace, task };
}

describe('只依据真实交接记录显示任务状态', () => {
  it('旧的执行中或已完成标签不能当作软件已监测的开发结果', () => {
    const { workspace, task } = fixture();
    expect(taskRecordState(task, workspace)).toBe('未导出');
    task.status = '已完成';
    expect(taskRecordState(task, workspace)).toBe('未导出');
  });
  it('当前版本已导出才显示已导出，旧版本的回执不覆盖新版本', () => {
    const { workspace, task } = fixture();
    workspace.exports.push({
      id: 'export',
      projectId: task.projectId,
      type: '任务',
      filePath: 'tasks.md',
      taskIds: [task.id],
      versions: { [task.id]: currentVersion(task) },
      batchId: 'batch',
      createdAt: task.createdAt,
    });
    expect(taskRecordState(task, workspace)).toBe('已导出');
    workspace.protocolRecords!.push({
      protocol: 'project-task-manager',
      version: 1,
      id: 'receipt',
      projectId: task.projectId,
      sourceTool: 'Codex',
      createdAt: task.createdAt,
      contentVersion: 1,
      status: '已关联',
      kind: 'development-receipt',
      taskId: task.id,
      exportBatchId: 'batch',
      outcome: '完成',
      summary: '开发工具反馈',
      content: '已写入代码',
    });
    expect(taskRecordState(task, workspace)).toBe('有开发反馈');
    task.versions.push({ ...task.versions[0], id: 'v2', version: 2 });
    expect(taskRecordState(task, workspace)).toBe('未导出');
  });
  it('单纯替代显示已替代，只有明确合并依据才显示已合并', () => {
    const { workspace, task } = fixture();
    task.status = '被替代';
    task.replacedByTaskId = 'replacement';
    expect(taskRecordState(task, workspace)).toBe('已替代');
    task.mergedByTaskId = 'replacement';
    expect(taskRecordState(task, workspace)).toBe('已合并');
  });
  it('导出计划遵循与列表一致的交接筛选，不把没有回执的任务纳入反馈范围', () => {
    const { workspace, task } = fixture();
    const input = exportPlanInputSchema.parse({
      projectId: task.projectId,
      scope: { kind: 'conversation', conversationId: task.conversationId },
      filters: { recordStates: ['有开发反馈'] },
    });
    expect(buildExportPlan(workspace, input).totalTasks).toBe(0);
  });
  it('直接交付按版本指纹判断，旧版完成不跳过新版', () => {
    const { workspace, task } = fixture();
    const identity = taskDeliveryIdentity(task);
    workspace.protocolRecords!.push({
      protocol: 'project-task-manager',
      version: 1,
      id: 'direct-receipt',
      projectId: task.projectId,
      sourceTool: 'Codex',
      createdAt: task.createdAt,
      contentVersion: 1,
      status: '已提交',
      kind: 'development-receipt',
      taskId: task.id,
      taskVersion: identity.taskVersion,
      contentFingerprint: identity.contentFingerprint,
      deliveryMethod: 'direct-file',
      outcome: '完成',
      summary: '工具反馈',
      content: '有真实回执',
    });
    expect(taskExecutionEvidence(task, workspace).completed).toBe(true);
    expect(defaultDeliveryExclusionReason(task, workspace)).toBe(
      '当前版本已有完成反馈',
    );
    task.versions.push({
      ...task.versions[0],
      id: 'new-version',
      version: 2,
      contentFingerprint: 'b'.repeat(64),
    });
    expect(taskExecutionEvidence(task, workspace).completed).toBe(false);
    expect(defaultDeliveryExclusionReason(task, workspace)).toBeUndefined();
  });
  it('只有开始标记保持未知，部分完成不默认排除', () => {
    const { workspace, task } = fixture();
    const identity = taskDeliveryIdentity(task);
    workspace.protocolRecords!.push({
      protocol: 'project-task-manager',
      version: 1,
      id: 'start',
      projectId: task.projectId,
      sourceTool: 'Qoder',
      createdAt: task.createdAt,
      contentVersion: 1,
      status: '已提交',
      kind: 'execution-record',
      taskId: task.id,
      taskVersion: identity.taskVersion,
      contentFingerprint: identity.contentFingerprint,
      phase: '开始',
      summary: '开始',
      content: '尚无结果',
    });
    expect(taskExecutionEvidence(task, workspace).unknownStart).toBe(true);
    expect(taskExecutionEvidence(task, workspace).completed).toBe(false);
    expect(defaultDeliveryExclusionReason(task, workspace)).toBeUndefined();
    workspace.protocolRecords!.push({
      protocol: 'project-task-manager',
      version: 1,
      id: 'end',
      projectId: task.projectId,
      sourceTool: 'Qoder',
      createdAt: task.createdAt,
      contentVersion: 1,
      status: '已提交',
      kind: 'execution-record',
      taskId: task.id,
      taskVersion: identity.taskVersion,
      contentFingerprint: identity.contentFingerprint,
      phase: '结束',
      previousExecutionRecordId: 'start',
      outcome: '部分完成',
      summary: '剩余界面',
      content: '继续剩余范围',
    });
    expect(taskExecutionEvidence(task, workspace).unknownStart).toBe(false);
    expect(taskExecutionEvidence(task, workspace).partial).toBe(true);
    expect(defaultDeliveryExclusionReason(task, workspace)).toBeUndefined();
  });
});
