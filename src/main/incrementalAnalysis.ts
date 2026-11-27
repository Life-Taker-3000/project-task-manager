import { createHash } from 'node:crypto';
import { currentVersion } from '../shared/core';
import type { Workspace } from '../shared/model';
import type { AnalysisInput, AnalysisSourceRef } from './aiAnalyzer';
import {
  isTaskAfterRecordingStart,
  isTimestampAfterRecordingStart,
} from './recordingBoundary';

export interface AnalysisCodeContext {
  path: string;
  content: string;
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export function buildIncrementalAnalysisInput(
  workspace: Workspace,
  projectId: string,
  codeContext: AnalysisCodeContext[],
): AnalysisInput {
  const project = workspace.projects.find((item) => item.id === projectId);
  if (!project) throw new Error('项目不存在');
  const tasks = workspace.tasks.filter((item) => {
    if (
      item.projectId !== projectId ||
      item.archived ||
      item.recordingEligible === false
    )
      return false;
    const conversation = workspace.conversations.find(
      (source) => source.id === item.conversationId,
    );
    return conversation
      ? isTaskAfterRecordingStart(project, conversation, item)
      : true;
  });
  const pendingTasks = tasks.filter((item) => item.analysisPending);
  const pendingChanges = (workspace.projectChanges || []).filter(
    (item) =>
      item.projectId === projectId &&
      ['已提交', '核对中', '待同步'].includes(item.status) &&
      isTimestampAfterRecordingStart(project, item.createdAt),
  );
  const sources: AnalysisInput['sources'] = [];

  for (const task of pendingTasks) {
    const version = currentVersion(task);
    sources.push({
      ref: { kind: 'task', id: task.id, version: String(version) },
      title: task.title,
      content: JSON.stringify({
        body: task.body,
        acceptance: task.acceptance,
        dependencies: task.dependencies,
      }),
    });
    const conversation = workspace.conversations.find(
      (item) => item.id === task.conversationId,
    );
    if (!conversation) continue;
    const messages = conversation.sourceMessages || [];
    const messageIndex = messages.findIndex(
      (item) => item.id === task.sourceMessageId,
    );
    const relevant =
      messageIndex >= 0
        ? messages.slice(messageIndex, messageIndex + 2)
        : messages.slice(-2);
    if (!relevant.length) continue;
    sources.push({
      ref: {
        kind: 'conversation',
        id: conversation.id,
        version: conversation.syncedAt,
      },
      title: conversation.title,
      content: relevant
        .map(
          (item) =>
            `${item.role === 'user' ? '用户' : '助手'}：${item.content}`,
        )
        .join('\n\n'),
    });
  }

  for (const task of pendingTasks) {
    for (const receiptId of task.developmentReceiptIds || []) {
      const receipt = (workspace.protocolRecords || []).find(
        (item) => item.id === receiptId && item.kind === 'development-receipt',
      );
      if (!receipt || receipt.kind !== 'development-receipt') continue;
      sources.push({
        ref: {
          kind: 'receipt',
          id: receipt.id,
          version: String(receipt.contentVersion),
        },
        title: `开发回执：${receipt.summary}`,
        content: JSON.stringify({
          taskId: receipt.taskId,
          taskVersion: receipt.taskVersion,
          contentFingerprint: receipt.contentFingerprint,
          exportBatchId: receipt.exportBatchId,
          deliveryMethod: receipt.deliveryMethod,
          outcome: receipt.outcome,
          summary: receipt.summary,
          content: receipt.content,
        }),
      });
    }
    for (const executionId of task.executionRecordIds || []) {
      const execution = (workspace.protocolRecords || []).find(
        (item) => item.id === executionId && item.kind === 'execution-record',
      );
      if (!execution || execution.kind !== 'execution-record') continue;
      sources.push({
        ref: {
          kind: 'receipt',
          id: execution.id,
          version: String(execution.contentVersion),
        },
        title: `执行${execution.phase}记录：${execution.summary}`,
        content: JSON.stringify(execution),
      });
    }
  }

  for (const change of pendingChanges) {
    const targetId =
      change.kind === 'requirement-change'
        ? change.requirementId
        : change.moduleId;
    sources.push({
      ref: {
        kind: 'change',
        id: change.id,
        version: String(change.contentVersion),
      },
      title: `${change.kind === 'requirement-change' ? '需求' : '模块'}变更：${targetId}`,
      content: JSON.stringify(change),
    });
  }

  for (const context of codeContext) {
    const ref: AnalysisSourceRef = {
      kind: 'code',
      id: context.path,
      version: digest(context.content),
    };
    sources.push({ ref, title: context.path, content: context.content });
  }

  const sourceSignature = digest(
    JSON.stringify(
      sources.map((source) => ({
        ref: source.ref,
        title: source.title,
        content: source.content,
      })),
    ),
  );

  return {
    projectId,
    projectName: project.name,
    sourceSignature,
    sources,
    requirements: workspace.requirements
      .filter((item) => item.projectId === projectId)
      .map((item) => ({
        id: item.id,
        title: item.title,
        description: item.description,
        scope: item.scope,
        acceptance: item.acceptance,
      })),
    modules: workspace.featureModules
      .filter((item) => item.projectId === projectId)
      .map((item) => ({
        id: item.id,
        name: item.name,
        aliases: item.aliases || [],
        description: item.description,
      })),
    tasks: tasks.map((item) => ({
      id: item.id,
      title: item.title,
      body: item.body,
      acceptance: item.acceptance,
      dependencies: item.dependencies,
      requirementIds: item.requirementIds,
      featureModuleIds: item.featureModuleIds,
    })),
  };
}

export function incrementalAnalysisHasWork(input: AnalysisInput): boolean {
  return input.sources.some((source) => source.ref.kind !== 'code');
}

export function analysisSourceTaskIds(input: AnalysisInput): string[] {
  return input.sources
    .filter((source) => source.ref.kind === 'task')
    .map((source) => source.ref.id);
}

export function analysisSourceKeys(input: AnalysisInput): string[] {
  return input.sources
    .filter((source) => source.ref.kind !== 'code')
    .map((source) => JSON.stringify(source.ref));
}
