import { describe, expect, it } from 'vitest';
import {
  ProjectProtocolError,
  parseProjectRecordMarkdown,
  projectRecordContentKey,
  serializeProjectRecord,
  validateProjectRecord,
  validateProjectRecordReferences,
  type DevelopmentReceiptRecord,
  type TaskSpecRecord,
} from './projectProtocol';

const task: TaskSpecRecord = {
  protocol: 'project-task-manager',
  version: 1,
  id: 'spec_1',
  projectId: 'project_a',
  sourceTool: '手动导入',
  createdAt: '2026-01-01T00:00:00.000Z',
  contentVersion: 1,
  status: '已提交',
  kind: 'task-spec',
  taskId: 'task_a',
  title: '任务甲',
  content: '原始正文',
};

const receipt: DevelopmentReceiptRecord = {
  protocol: 'project-task-manager',
  version: 1,
  id: 'receipt_1',
  projectId: 'project_a',
  sourceTool: '手动导入',
  createdAt: '2026-01-01T00:00:00.000Z',
  contentVersion: 1,
  status: '已提交',
  kind: 'development-receipt',
  taskId: 'task_a',
  exportBatchId: 'batch_a',
  outcome: '完成',
  summary: '完成',
  content: '回执正文',
};

function errorCode(operation: () => unknown): string | undefined {
  try {
    operation();
  } catch (error) {
    expect(error).toBeInstanceOf(ProjectProtocolError);
    return (error as ProjectProtocolError).code;
  }
  return undefined;
}

describe('v1 项目记录协议', () => {
  it('严格区分缺字段、未知版本和损坏', () => {
    const { title: _title, ...missing } = task;
    expect(errorCode(() => validateProjectRecord(missing))).toBe(
      'missing-field',
    );
    expect(
      errorCode(() => validateProjectRecord({ ...task, version: 2 })),
    ).toBe('unknown-version');
    expect(
      errorCode(() => validateProjectRecord({ ...task, extra: true })),
    ).toBe('corrupt');
  });

  it('区分记录头/正文半写入与其他损坏', () => {
    const markdown = serializeProjectRecord(task);
    expect(errorCode(() => parseProjectRecordMarkdown('plain markdown'))).toBe(
      'missing-field',
    );
    expect(
      errorCode(() => parseProjectRecordMarkdown(markdown.slice(0, 80))),
    ).toBe('partial');
    expect(
      errorCode(() => parseProjectRecordMarkdown(`${markdown}extra`)),
    ).toBe('corrupt');
    const bodyOffset = markdown.indexOf('\n\n', markdown.indexOf('-->\n')) + 2;
    expect(
      errorCode(() =>
        parseProjectRecordMarkdown(markdown.slice(0, bodyOffset) + '正文'),
      ),
    ).toBe('partial');
    const brokenHeader = markdown.replace('"bodyLength":', '"bodyLength":"');
    expect(errorCode(() => parseProjectRecordMarkdown(brokenHeader))).toBe(
      'corrupt',
    );
  });

  it('大正文、emoji 和换行按 UTF-16 长度原样往返', () => {
    const content = `${'正文😀\r\n'.repeat(40_000)}\n结束`;
    const original = { ...task, content };
    const parsed = parseProjectRecordMarkdown(serializeProjectRecord(original));
    expect(parsed.body).toContain(content);
    expect(parsed.record.kind === 'task-spec' && parsed.record.content).toBe(
      content,
    );
    expect(serializeProjectRecord(parsed.record)).toBe(
      serializeProjectRecord(original),
    );
  });

  it('内容键忽略状态，状态变化仍保持幂等比较', () => {
    expect(projectRecordContentKey(task)).toBe(
      projectRecordContentKey({ ...task, status: '待同步' }),
    );
    expect(projectRecordContentKey(task)).not.toBe(
      projectRecordContentKey({ ...task, content: '变化' }),
    );
  });

  it('回执必须关联现有任务且批次包含该任务', () => {
    const context = {
      projectId: 'project_a',
      taskIds: new Set(['task_a']),
      exportBatches: [
        { batchId: 'batch_a', projectId: 'project_a', taskIds: ['task_a'] },
      ],
    };
    expect(() =>
      validateProjectRecordReferences(receipt, context),
    ).not.toThrow();
    expect(
      errorCode(() =>
        validateProjectRecordReferences(receipt, {
          ...context,
          taskIds: new Set(),
        }),
      ),
    ).toBe('invalid-reference');
    expect(
      errorCode(() =>
        validateProjectRecordReferences(receipt, {
          ...context,
          exportBatches: [
            { batchId: 'batch_a', projectId: 'project_a', taskIds: ['task_b'] },
          ],
        }),
      ),
    ).toBe('invalid-reference');
    expect(
      errorCode(() =>
        validateProjectRecordReferences(receipt, {
          ...context,
          projectId: 'project_b',
        }),
      ),
    ).toBe('invalid-reference');
  });

  it('任务书身份与真实任务版本和指纹一致，旧任务书保持兼容', () => {
    const identified = {
      ...task,
      taskVersion: 2,
      contentFingerprint: 'a'.repeat(64),
    };
    const context = {
      projectId: 'project_a',
      taskIds: new Set(['task_a']),
      taskIdentities: new Map([
        ['task_a', { version: 2, contentFingerprint: 'a'.repeat(64) }],
      ]),
      exportBatches: [],
    };
    expect(() =>
      validateProjectRecordReferences(identified, context),
    ).not.toThrow();
    expect(() => validateProjectRecordReferences(task, context)).not.toThrow();
    expect(
      errorCode(() =>
        validateProjectRecord({
          ...identified,
          taskVersion: undefined,
        }),
      ),
    ).toBe('corrupt');
    expect(
      errorCode(() =>
        validateProjectRecord({
          ...identified,
          contentFingerprint: undefined,
        }),
      ),
    ).toBe('corrupt');
    expect(
      errorCode(() =>
        validateProjectRecordReferences(
          {
            ...identified,
            contentFingerprint: 'b'.repeat(64),
          },
          context,
        ),
      ),
    ).toBe('invalid-reference');
    expect(
      errorCode(() =>
        validateProjectRecordReferences(
          {
            ...identified,
            taskVersion: 1,
          },
          context,
        ),
      ),
    ).toBe('invalid-reference');
  });

  it('支持直接交付身份并拒绝伪造执行阶段', () => {
    const direct = {
      ...receipt,
      id: 'direct',
      exportBatchId: undefined,
      taskVersion: 2,
      contentFingerprint: 'a'.repeat(64),
      deliveryMethod: 'direct-file' as const,
    };
    expect(() => validateProjectRecord(direct)).not.toThrow();
    const context = {
      projectId: 'project_a',
      taskIds: new Set(['task_a']),
      taskIdentities: new Map([
        ['task_a', { version: 2, contentFingerprint: 'a'.repeat(64) }],
      ]),
      exportBatches: [],
    };
    expect(() =>
      validateProjectRecordReferences(direct, context),
    ).not.toThrow();
    expect(
      errorCode(() =>
        validateProjectRecord({ ...direct, taskVersion: undefined }),
      ),
    ).toBe('corrupt');
    const start = {
      ...direct,
      id: 'execution',
      kind: 'execution-record' as const,
      phase: '开始' as const,
      outcome: undefined,
      deliveryMethod: undefined,
    };
    delete start.exportBatchId;
    delete start.deliveryMethod;
    expect(() => validateProjectRecord(start)).not.toThrow();
    expect(
      errorCode(() => validateProjectRecord({ ...start, outcome: '完成' })),
    ).toBe('corrupt');
  });
});
