import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createDemoWorkspace } from './demo';
import { DemoSyncAdapter, previewLegacy } from './adapters';

const directories: string[] = [];

afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function legacyDirectory(
  board: unknown,
  raw = false,
): Promise<{ directory: string; boardPath: string; source: string }> {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-legacy-'));
  directories.push(directory);
  const local = path.join(directory, '.codex-task-manager', '.local');
  await mkdir(local, { recursive: true });
  await writeFile(
    path.join(directory, '.codex-task-manager', 'installation.json'),
    JSON.stringify({ installer: '旧版任务管理器', version: 1 }),
    'utf8',
  );
  const boardPath = path.join(local, 'board.json');
  const source = raw ? (board as string) : JSON.stringify(board, null, 2);
  await writeFile(boardPath, source, 'utf8');
  return { directory, boardPath, source };
}

function sampleBoard(): Record<string, unknown> {
  return {
    version: 1,
    modules: [
      {
        id: 'thread-a',
        name: '同名会话',
        number: 1,
        kind: 'session',
        createdAt: '2026-11-20T03:57:33.642172+00:00',
        tasks: [
          {
            id: 'old-task-a',
            serial: 1,
            number: 'M001-T0001',
            title: '整理旧任务',
            body: '这是需要完整保留的中文正文。',
            createdAt: '2026-11-17T12:42:48.004Z',
            source: '会话同步',
            copiedAt: '2026-11-20T04:47:08.102955+00:00',
          },
        ],
      },
      {
        id: 'thread-b',
        name: '同名会话',
        number: 2,
        kind: 'session',
        tasks: [
          {
            id: 'old-task-b',
            serial: 1,
            number: 'M002-T0001',
            title: '另一会话的任务',
            body: '不同 ID 不得合并。',
            createdAt: '2026-11-18T12:42:48.004Z',
            copiedAt: null,
          },
        ],
      },
      {
        id: 'thread-empty',
        name: '空会话',
        number: 3,
        kind: 'session',
        tasks: [],
      },
      {
        id: 'manual-group',
        name: '我手动建的分组',
        number: 4,
        kind: 'manual',
        tasks: [
          {
            id: 'old-task-manual',
            serial: 1,
            number: 'M004-T0001',
            title: '手动任务',
            body: '手动分组必须明确标注。',
            createdAt: '2026-11-19T12:42:48.004Z',
            copied: true,
          },
        ],
      },
      {
        id: 'broken-group',
        name: '含坏记录的分组',
        number: 5,
        kind: 'session',
        tasks: [{ title: '没有 ID 的记录', body: '不能可靠去重' }],
      },
    ],
    cursors: {},
  };
}

describe('来源适配器契约', () => {
  it('空对话只产生对话，重复同步不新增', async () => {
    const workspace = createDemoWorkspace('C:\\Downloads');
    const adapter = new DemoSyncAdapter();
    const first = await adapter.fetch(workspace, 'demo_project_a');
    expect(first.conversations).toHaveLength(1);
    expect(first.tasks).toHaveLength(0);
    workspace.conversations.push(...first.conversations);
    const second = await adapter.fetch(workspace, 'demo_project_a');
    expect(second.conversations).toHaveLength(0);
    expect(second.tasks).toHaveLength(0);
  });

  it('按原版 modules[].tasks 保留分组、旧编号、时间、正文和复制状态', async () => {
    const { directory, boardPath, source } =
      await legacyDirectory(sampleBoard());
    const preview = await previewLegacy(directory);

    expect(preview.installationFound).toBe(true);
    expect(preview.boardFound).toBe(true);
    expect(preview.boardStatus).toBe('parsed');
    expect(preview.groups.map((group) => group.id)).toEqual([
      'thread-a',
      'thread-b',
      'thread-empty',
      'manual-group',
      'broken-group',
    ]);
    expect(preview.groups[0].name).toBe(preview.groups[1].name);
    expect(preview.groups[0].id).not.toBe(preview.groups[1].id);
    expect(preview.groups[2].tasks).toHaveLength(0);
    expect(preview.groups[3].kind).toBe('manual');
    expect(preview.counts).toMatchObject({
      groups: 5,
      sessionGroups: 4,
      manualGroups: 1,
      emptyGroups: 2,
      tasks: 3,
      add: 3,
      copied: 1,
      uncopied: 1,
      unmappable: 1,
    });
    expect(preview.tasks[0]).toMatchObject({
      id: 'old-task-a',
      groupId: 'thread-a',
      number: 'M001-T0001',
      serial: 1,
      title: '整理旧任务',
      body: '这是需要完整保留的中文正文。',
      createdAt: '2026-11-17T12:42:48.004Z',
      copiedAt: '2026-11-20T04:47:08.102955+00:00',
    });
    expect(preview.tasks[1].copiedAt).toBeNull();
    expect(preview.tasks[2].copiedAtPresent).toBe(false);
    expect(preview.preservation).toEqual({
      copiedState: '部分',
      creationTime: '完整',
      displayNumber: '完整',
      body: '完整',
    });
    expect(preview.unmappableRecords[0]).toMatchObject({
      location: 'modules[4].tasks[0]',
      groupId: 'broken-group',
      reason: '缺少稳定旧任务 ID，无法可靠去重与回迁',
    });
    expect(preview.warnings.join('\n')).toContain('仅有 copied 布尔值');
    expect(await readFile(boardPath, 'utf8')).toBe(source);
  });

  it('继续支持顶层 tasks/items/records，并明确标注来源不可恢复', async () => {
    const { directory } = await legacyDirectory({
      tasks: [{ id: 'task-top', title: '顶层任务', content: '正文' }],
      items: [{ id: 'item-top', title: 'items 任务', body: '' }],
      records: [{ id: 'record-top', title: 'records 任务', body: '记录正文' }],
    });
    const preview = await previewLegacy(directory);

    expect(preview.boardStatus).toBe('parsed');
    expect(preview.groups).toHaveLength(3);
    expect(
      preview.groups.every((group) => group.sourceConfidence === '来源待核实'),
    ).toBe(true);
    expect(preview.tasks.map((task) => task.id)).toEqual([
      'task-top',
      'item-top',
      'record-top',
    ]);
    expect(preview.tasks[1].body).toBe('');
    expect(preview.tasks[1].bodyPresent).toBe(true);
    expect(preview.warnings.join('\n')).toContain('没有原始会话分组');
  });

  it('区分无任务、不支持、损坏和不可读', async () => {
    const noTasks = await legacyDirectory({ modules: [] });
    expect((await previewLegacy(noTasks.directory)).boardStatus).toBe(
      'no-tasks',
    );

    const unsupported = await legacyDirectory({ version: 1, cursors: {} });
    expect((await previewLegacy(unsupported.directory)).boardStatus).toBe(
      'unsupported',
    );

    const corrupted = await legacyDirectory('{ broken json', true);
    const corruptedPreview = await previewLegacy(corrupted.directory);
    expect(corruptedPreview.boardStatus).toBe('corrupted');
    expect(corruptedPreview.boardFound).toBe(true);

    const unreadable = await legacyDirectory({ modules: [] });
    await rm(unreadable.boardPath);
    await mkdir(unreadable.boardPath);
    const unreadablePreview = await previewLegacy(unreadable.directory);
    expect(unreadablePreview.boardStatus).toBe('unreadable');
    expect(unreadablePreview.boardFound).toBe(true);

    const missing = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-missing-'));
    directories.push(missing);
    expect((await previewLegacy(missing)).boardStatus).toBe('missing');
  });

  it('无效时间不伪造，重复分组 ID 进入无法映射记录', async () => {
    const { directory } = await legacyDirectory({
      modules: [
        {
          id: 'duplicate',
          name: '第一组',
          kind: 'session',
          tasks: [
            {
              id: 'bad-time',
              title: '时间缺失',
              body: '正文',
              createdAt: 'not-a-date',
              copiedAt: 'not-a-date',
            },
          ],
        },
        { id: 'duplicate', name: '第二组', kind: 'session', tasks: [] },
      ],
    });
    const preview = await previewLegacy(directory);
    expect(preview.groups).toHaveLength(1);
    expect(preview.tasks[0].createdAt).toBeUndefined();
    expect(preview.tasks[0].copiedAt).toBeUndefined();
    expect(preview.preservation.creationTime).toBe('无法保留');
    expect(
      preview.unmappableRecords.some((record) =>
        record.reason.includes('分组 ID 重复'),
      ),
    ).toBe(true);
  });
});
