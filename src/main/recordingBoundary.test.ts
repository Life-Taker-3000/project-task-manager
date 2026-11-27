import { describe, expect, it } from 'vitest';
import type { Conversation, Project } from '../shared/model';
import {
  isMessageAfterRecordingStart,
  isSourceRecordBeforeRecordingStart,
  isTaskAfterRecordingStart,
  isTimestampAfterRecordingStart,
  mergeRecordingBaseline,
} from './recordingBoundary';

const startedAt = '2026-11-26T11:30:00.000Z';

function project(): Project {
  return {
    id: 'project_a',
    name: '项目甲',
    path: 'D:/project',
    accessStatus: '已登记',
    source: 'manual',
    createdAt: startedAt,
    recordingStart: { startedAt, sources: [] },
    deployment: {
      projectRegistration: '完成',
      rules: '未接入',
      tools: '未接入',
      firstSync: '未同步',
    },
  };
}

function conversation(overrides: Partial<Conversation> = {}): Conversation {
  return {
    id: 'conversation_a',
    projectId: 'project_a',
    sourceTool: 'Codex',
    sourceConversationId: 'source_a',
    sourceCreatedAt: '2026-11-20T00:00:00.000Z',
    title: '旧对话',
    syncedAt: startedAt,
    sourceType: 'adapter',
    syncStatus: '已同步',
    sourceMessages: [
      {
        id: 'old_1',
        role: 'user',
        content: '旧任务',
        createdAt: '2026-11-20T01:00:00.000Z',
      },
      {
        id: 'new_1',
        role: 'agent',
        content: '新任务',
        createdAt: '2026-11-26T12:00:00.000Z',
      },
    ],
    ...overrides,
  };
}

describe('项目开始记录边界', () => {
  it('固定节点不移动，已见消息 ID 不因改写或晚发现重新成为新增', () => {
    const target = project();
    const source = conversation();
    mergeRecordingBaseline(target, [source], startedAt);
    source.sourceMessages![0].content = '改写后的旧任务';
    source.sourceMessages![0].createdAt = undefined;
    mergeRecordingBaseline(target, [source], '2026-12-01T00:00:00.000Z');

    expect(target.recordingStart?.startedAt).toBe(startedAt);
    expect(target.recordingStart?.sources[0].capturedAt).toBe(startedAt);
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![0]),
    ).toBe(false);
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![1]),
    ).toBe(false);
    expect(
      isSourceRecordBeforeRecordingStart(target, source, 'old_1#task-1'),
    ).toBe(true);
  });

  it('晚发现旧对话按真实消息时间区分接入前后', () => {
    const target = project();
    const source = conversation();
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![0]),
    ).toBe(false);
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![1]),
    ).toBe(true);
  });

  it('时钟偏差的历史时间不自动放行，缺少时间时按消息位置补充', () => {
    const target = project();
    const source = conversation({
      sourceMessages: [
        {
          id: 'baseline_last',
          role: 'user',
          content: '基线最后一条',
          createdAt: '2026-11-26T11:00:00.000Z',
        },
      ],
    });
    mergeRecordingBaseline(target, [source], startedAt);
    source.sourceMessages!.push(
      {
        id: 'clock_behind_new',
        role: 'agent',
        content: '时钟较慢的新消息',
        createdAt: '2026-11-25T00:00:00.000Z',
      },
      {
        id: 'late_old',
        role: 'user',
        content: '晚发现的历史消息',
        createdAt: '2026-11-20T00:00:00.000Z',
      },
    );
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![1]),
    ).toBe(false);
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![2]),
    ).toBe(false);
    source.sourceMessages!.push({
      id: 'clock_unknown_new',
      role: 'agent',
      content: '时间缺失的新消息',
    });
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![3]),
    ).toBe(true);
  });

  it('缺少时间的旧对话不自动回填，新对话可按创建时间继续记录', () => {
    const target = project();
    const oldConversation = conversation({
      sourceMessages: [
        { id: 'unknown_time', role: 'user', content: '时间未知' },
      ],
    });
    const newConversation = conversation({
      sourceConversationId: 'source_new',
      sourceCreatedAt: '2026-11-26T12:00:00.000Z',
      sourceMessages: [
        { id: 'new_unknown_time', role: 'user', content: '新消息' },
      ],
    });
    expect(
      isMessageAfterRecordingStart(
        target,
        oldConversation,
        oldConversation.sourceMessages![0],
      ),
    ).toBe(false);
    expect(
      isMessageAfterRecordingStart(
        target,
        newConversation,
        newConversation.sourceMessages![0],
      ),
    ).toBe(true);
  });

  it('同一时刻没有身份基线时保守排除，已有基线后的新 ID 可继续记录', () => {
    const target = project();
    const sameTime = conversation({
      sourceMessages: [
        {
          id: 'same_time',
          role: 'user',
          content: '同一时刻',
          createdAt: startedAt,
        },
      ],
    });
    expect(
      isMessageAfterRecordingStart(
        target,
        sameTime,
        sameTime.sourceMessages![0],
      ),
    ).toBe(false);
    mergeRecordingBaseline(target, [sameTime], startedAt);
    const newId = {
      id: 'after_same_time',
      role: 'agent' as const,
      content: '后续消息',
    };
    sameTime.sourceMessages!.push(newId);
    expect(isMessageAfterRecordingStart(target, sameTime, newId)).toBe(true);
  });

  it('后来才可读的工具沿用项目节点，并单独建立来源基线', () => {
    const target = project();
    const source = conversation({
      sourceTool: 'Qoder',
      sourceConversationId: 'qoder_source',
      sourceMessages: [
        {
          id: 'qoder_old',
          role: 'user',
          content: '工具历史',
          createdAt: '2026-11-20T00:00:00.000Z',
        },
        {
          id: 'qoder_new',
          role: 'agent',
          content: '工具新增',
          createdAt: '2026-11-26T12:00:00.000Z',
        },
      ],
    });
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![0]),
    ).toBe(false);
    expect(
      isMessageAfterRecordingStart(target, source, source.sourceMessages![1]),
    ).toBe(true);
    mergeRecordingBaseline(target, [source], '2026-12-01T00:00:00.000Z');
    expect(target.recordingStart?.startedAt).toBe(startedAt);
    expect(target.recordingStart?.sources[0].capturedAt).toBe(
      '2026-12-01T00:00:00.000Z',
    );
  });

  it('任务来源缺失时使用任务时间，手动导入保持显式操作边界', () => {
    const target = project();
    const source = conversation({ sourceMessages: [] });
    mergeRecordingBaseline(
      target,
      [
        conversation({
          sourceMessages: [
            {
              id: 'old_1',
              role: 'user',
              content: '旧任务',
              createdAt: '2026-11-20T01:00:00.000Z',
            },
          ],
        }),
      ],
      startedAt,
    );
    expect(
      isTaskAfterRecordingStart(target, source, {
        sourceMessageId: 'old_1',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ).toBe(false);
    expect(
      isTaskAfterRecordingStart(target, source, {
        sourceMessageId: 'new_2',
        createdAt: '2026-12-01T00:00:00.000Z',
      }),
    ).toBe(true);
    expect(
      isTaskAfterRecordingStart(
        target,
        { ...source, sourceType: 'manual' },
        { sourceMessageId: 'old_1', createdAt: '2026-11-20T00:00:00.000Z' },
      ),
    ).toBe(true);
    expect(isTimestampAfterRecordingStart(target, startedAt)).toBe(false);
    expect(
      isTimestampAfterRecordingStart(target, '2026-11-26T12:00:00.000Z'),
    ).toBe(true);
  });
});
