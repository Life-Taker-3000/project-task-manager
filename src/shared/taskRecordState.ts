import { isTaskVersionExported } from './core';
import type { Task, TaskRecordState, Workspace } from './model';
import type {
  DevelopmentReceiptRecord,
  ExecutionRecord,
} from './projectProtocol';
import { taskDeliveryIdentity } from './taskIdentity';

export type TaskExecutionOutcome = '完成' | '部分完成' | '中断' | '受阻';

export interface TaskExecutionEvidence {
  completed: boolean;
  partial: boolean;
  interrupted: boolean;
  blocked: boolean;
  hasFeedback: boolean;
  unknownStart: boolean;
  latestOutcome?: TaskExecutionOutcome;
  evidenceIds: string[];
}

function matchesCurrentTask(
  task: Task,
  record: DevelopmentReceiptRecord | ExecutionRecord,
  workspace: Workspace,
): boolean {
  if (record.taskId !== task.id) return false;
  const identity = taskDeliveryIdentity(task);
  if (
    record.taskVersion !== undefined &&
    record.taskVersion !== identity.taskVersion
  )
    return false;
  if (
    record.contentFingerprint &&
    record.contentFingerprint !== identity.contentFingerprint
  )
    return false;
  if ('exportBatchId' in record && record.exportBatchId) {
    const exported = workspace.exports.find(
      (item) =>
        item.projectId === task.projectId &&
        (item.batchId || item.id) === record.exportBatchId &&
        item.taskIds.includes(task.id),
    );
    if (!exported) return false;
    const exportedVersion = exported.versions[task.id];
    if (
      record.taskVersion === undefined &&
      exportedVersion !== identity.taskVersion
    )
      return false;
    if (
      exportedVersion !== undefined &&
      exportedVersion !== identity.taskVersion
    )
      return false;
    const snapshot = exported.snapshots?.find(
      (item) => item.taskId === task.id,
    );
    if (
      record.contentFingerprint &&
      snapshot?.contentFingerprint &&
      snapshot.contentFingerprint !== record.contentFingerprint
    )
      return false;
  }
  if (!('exportBatchId' in record && record.exportBatchId)) {
    if (
      record.taskVersion !== identity.taskVersion ||
      record.contentFingerprint !== identity.contentFingerprint
    )
      return false;
  }
  return true;
}

export function taskExecutionEvidence(
  task: Task,
  workspace: Workspace,
): TaskExecutionEvidence {
  const records = (workspace.protocolRecords || []).filter(
    (record) => record.projectId === task.projectId,
  );
  const relevant = records.filter(
    (record) =>
      (record.kind === 'development-receipt' ||
        record.kind === 'execution-record') &&
      matchesCurrentTask(task, record, workspace),
  );
  const receipts = relevant.filter(
    (record): record is DevelopmentReceiptRecord =>
      record.kind === 'development-receipt',
  );
  const executions = relevant.filter(
    (record): record is ExecutionRecord => record.kind === 'execution-record',
  );
  const outcomes = [
    ...receipts.map((record) => ({ outcome: record.outcome, id: record.id })),
    ...executions
      .filter((record) => record.phase === '结束')
      .map((record) => ({ outcome: record.outcome!, id: record.id })),
  ];
  const latest = [...outcomes].sort((left, right) => {
    const leftRecord = records.find((record) => record.id === left.id);
    const rightRecord = records.find((record) => record.id === right.id);
    return (rightRecord?.createdAt || '').localeCompare(
      leftRecord?.createdAt || '',
    );
  })[0];
  const endedIds = new Set(
    executions
      .filter((record) => record.phase === '结束')
      .map((record) => record.previousExecutionRecordId),
  );
  const unknownStart = executions.some(
    (record) => record.phase === '开始' && !endedIds.has(record.id),
  );
  return {
    completed: outcomes.some((item) => item.outcome === '完成'),
    partial: outcomes.some((item) => item.outcome === '部分完成'),
    interrupted: outcomes.some((item) => item.outcome === '中断'),
    blocked: outcomes.some((item) => item.outcome === '受阻'),
    hasFeedback: outcomes.length > 0 || unknownStart,
    unknownStart,
    latestOutcome: latest?.outcome,
    evidenceIds: [...new Set(relevant.map((record) => record.id))],
  };
}

export function isCurrentTaskVersionCompleted(
  task: Task,
  workspace: Workspace,
): boolean {
  return taskExecutionEvidence(task, workspace).completed;
}

export function taskRecordState(
  task: Task,
  workspace: Workspace,
): TaskRecordState {
  if (task.mergedByTaskId) return '已合并';
  if (task.replacedByTaskId || task.status === '被替代') return '已替代';
  if (task.status === '已取消') return '已取消';
  const evidence = taskExecutionEvidence(task, workspace);
  if (evidence.hasFeedback) return '有开发反馈';
  if (isTaskVersionExported(task, workspace.exports)) return '已导出';
  return '未导出';
}

export function defaultDeliveryExclusionReason(
  task: Task,
  workspace: Workspace,
): '当前版本已导出' | '当前版本已有完成反馈' | undefined {
  if (isCurrentTaskVersionCompleted(task, workspace))
    return '当前版本已有完成反馈';
  if (isTaskVersionExported(task, workspace.exports)) return '当前版本已导出';
  return undefined;
}
