import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, describe, expect, it } from 'vitest';
import { WORKSPACE_SCHEMA_VERSION, type Workspace } from '../shared/model';
import { CodexSyncAdapter, scanCodexSessions } from './codexSource';

const directories: string[] = [];
afterEach(async () => {
  await Promise.all(
    directories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

async function fixture(): Promise<{
  root: string;
  home: string;
  project: string;
}> {
  const root = await mkdtemp(path.join(os.tmpdir(), 'xuzhou-codex-'));
  directories.push(root);
  const home = path.join(root, 'home');
  const project = path.join(root, 'project');
  await mkdir(path.join(home, 'sessions', '2026', '01', '01'), {
    recursive: true,
  });
  await mkdir(project);
  return { root, home, project };
}

async function session(
  home: string,
  fileName: string,
  id: string,
  cwd: string,
  messages: unknown[] = [],
  source: unknown = 'vscode',
): Promise<void> {
  const records = [
    {
      timestamp: '2026-01-01T00:00:00.000Z',
      type: 'session_meta',
      payload: {
        id,
        cwd,
        timestamp: '2026-01-01T00:00:00.000Z',
        cli_version: '0.169.1',
        source,
      },
    },
    ...messages.map((payload, ordinal) => ({
      timestamp: `2026-01-01T00:00:0${ordinal + 1}.000Z`,
      type: 'response_item',
      payload,
    })),
  ];
  await writeFile(
    path.join(home, 'sessions', '2026', '01', '01', fileName),
    `${records.map((record) => JSON.stringify(record)).join('\n')}\n`,
  );
}

async function titleIndex(
  home: string,
  rows: Array<{ id: string; thread_name: string }>,
): Promise<void> {
  await writeFile(
    path.join(home, 'session_index.jsonl'),
    `${rows.map((row) => JSON.stringify(row)).join('\n')}\n`,
  );
}

function workspace(projectPath: string): Workspace {
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    kind: 'real',
    projects: [
      {
        id: 'project_a',
        name: '项目甲',
        path: projectPath,
        accessStatus: '已登记',
        source: 'manual',
        createdAt: '2026-01-01T00:00:00.000Z',
        deployment: {
          projectRegistration: '完成',
          rules: '未接入',
          tools: '未接入',
          firstSync: '未同步',
        },
      },
    ],
    conversations: [],
    tasks: [],
    sourceOccurrences: [],
    requirements: [],
    featureModules: [],
    proposals: [],
    operationLogs: [],
    analysisRuns: [],
    syncRuns: [],
    exports: [],
    settings: { defaultExportDirectory: projectPath },
  };
}

describe('Codex 官方本地 sessions JSONL', () => {
  it('保留空会话，不合并同名但不同 ID 的会话', async () => {
    const { home, project } = await fixture();
    const other = path.join(path.dirname(project), 'other');
    await mkdir(other);
    await session(home, 'rollout-empty.jsonl', 'empty_1', project);
    await session(home, 'rollout-a.jsonl', 'session_a', project, [
      {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: '同名任务' }],
      },
    ]);
    await session(home, 'rollout-b.jsonl', 'session_b', project, [
      {
        type: 'message',
        role: 'user',
        content: [{ type: 'input_text', text: '同名任务' }],
      },
    ]);
    await session(home, 'rollout-other.jsonl', 'other_1', other, [
      { type: 'message', role: 'user', content: [{ text: '不属于当前项目' }] },
    ]);
    await session(home, 'rollout-subagent.jsonl', 'sub_1', project, [], {
      subagent: 'worker',
    });
    const scan = await scanCodexSessions(project, { codexHome: home });
    expect(scan.sessions.map((item) => item.id)).toEqual([
      'empty_1',
      'session_a',
      'session_b',
    ]);
    expect(scan.sessions[0].messages).toEqual([]);
    expect(scan.sessions[0].title).toBe('未命名对话 · 01-01 00:00');
    expect(scan.sessions[0].titleOrigin).toBe('automatic');
    const result = await new CodexSyncAdapter({
      codexHome: home,
      now: () => new Date('2026-01-02T00:00:00.000Z'),
    }).fetch(workspace(project), 'project_a');
    expect(result.conversations).toHaveLength(3);
    expect(result.tasks).toHaveLength(0);
    expect(result.occurrences).toHaveLength(2);
    expect(new Set(result.conversations.map((item) => item.id)).size).toBe(3);
    expect(result.detail).toContain('空会话 1');
  });

  it('只解析 user/agent 消息，保留正文与任务候选', async () => {
    const { home, project } = await fixture();
    const userText = '# 任务\n\n实现协议 😀';
    await session(home, 'rollout-messages.jsonl', 'session_messages', project, [
      {
        type: 'message',
        role: 'user',
        id: 'message_user',
        content: [{ type: 'input_text', text: userText }],
      },
      {
        type: 'message',
        role: 'agent',
        id: 'message_agent',
        content: [{ type: 'output_text', text: '已分析' }],
      },
      {
        type: 'message',
        role: 'assistant',
        id: 'message_assistant',
        content: [{ text: '补充说明' }],
      },
      {
        type: 'function_call',
        role: 'agent',
        name: 'shell',
        arguments: 'SECRET',
      },
      { type: 'message', role: 'system', content: [{ text: '忽略系统消息' }] },
    ]);
    const result = await new CodexSyncAdapter({ codexHome: home }).fetch(
      workspace(project),
      'project_a',
    );
    expect(
      result.conversations[0].sourceMessages?.map((message) => [
        message.id,
        message.role,
      ]),
    ).toEqual([
      ['message_user', 'user'],
      ['message_agent', 'agent'],
      ['message_assistant', 'agent'],
    ]);
    expect(result.tasks).toHaveLength(1);
    expect(result.tasks[0].body).toBe(userText);
    expect(result.tasks[0].analysisPending).toBe(true);
    expect(JSON.stringify(result)).not.toContain('SECRET');
    const again = await new CodexSyncAdapter({ codexHome: home }).fetch(
      workspace(project),
      'project_a',
    );
    expect(again.tasks[0].id).toBe(result.tasks[0].id);
    expect(again.occurrences?.[0].id).toBe(result.occurrences?.[0].id);
  });

  it('识别 agent 正式任务书并跨角色去重，普通助手消息不成为任务', async () => {
    const { home, project } = await fixture();
    const taskText = '## 任务 01：生成接入说明\n\n只生成项目接入说明。';
    await session(home, 'rollout-agent-task.jsonl', 'agent_task', project, [
      {
        type: 'message',
        role: 'user',
        id: 'user_copy',
        content: [{ type: 'input_text', text: taskText }],
      },
      {
        type: 'message',
        role: 'agent',
        id: 'agent_spec',
        content: [{ type: 'output_text', text: taskText }],
      },
      {
        type: 'message',
        role: 'assistant',
        id: 'assistant_chat',
        content: [{ text: '我已完成分析，你可以继续。' }],
      },
    ]);
    const result = await new CodexSyncAdapter({ codexHome: home }).fetch(
      workspace(project),
      'project_a',
    );
    expect(result.tasks).toHaveLength(2);
    expect(result.tasks[0]).toMatchObject({
      sourceMessageId: 'user_copy',
      archived: false,
      analysisPending: true,
    });
    expect(result.tasks[1]).toMatchObject({
      sourceMessageId: 'agent_spec',
      archived: true,
      analysisPending: false,
    });
    expect(result.occurrences).toHaveLength(3);
  });

  it('同角色重发保留为新任务，并独立于接入前同正文任务', async () => {
    const { home, project } = await fixture();
    const taskText = '## 任务 01：重新记录\n\n这是接入后再次提出的相同任务。';
    await session(home, 'rollout-repeat-task.jsonl', 'repeat_task', project, [
      {
        type: 'message',
        role: 'user',
        id: 'before_user',
        content: [{ type: 'input_text', text: taskText }],
      },
      {
        type: 'message',
        role: 'agent',
        id: 'before_agent',
        content: [{ type: 'output_text', text: taskText }],
      },
      {
        type: 'message',
        role: 'user',
        id: 'after_user_1',
        content: [{ type: 'input_text', text: taskText }],
      },
      {
        type: 'message',
        role: 'agent',
        id: 'after_agent_copy',
        content: [{ type: 'output_text', text: taskText }],
      },
      {
        type: 'message',
        role: 'user',
        id: 'after_user_2',
        content: [{ type: 'input_text', text: taskText }],
      },
    ]);
    const value = workspace(project);
    value.projects[0].recordingStart = {
      startedAt: '2026-01-01T00:00:03.500Z',
      sources: [],
    };
    const result = await new CodexSyncAdapter({ codexHome: home }).fetch(
      value,
      'project_a',
    );
    expect(result.tasks.map((task) => task.sourceMessageId)).toEqual([
      'before_user',
      'before_agent',
      'after_user_1',
      'after_agent_copy',
      'after_user_2',
    ]);
    expect(
      result.tasks
        .filter((task) => !task.archived)
        .map((task) => task.sourceMessageId),
    ).toEqual(['before_user', 'after_user_1', 'after_user_2']);
  });

  it('只把明确任务书拆成正式任务，普通讨论仅保留来源', async () => {
    const { home, project } = await fixture();
    const taskText = [
      '## 任务 01：建立模型',
      '创建数据表。',
      '',
      '### 子任务：字段',
      '保留字段说明。',
      '',
      '## 任务 02：接入页面',
      '创建页面。',
      '',
      '```ts',
      '## 代码里的标题',
      'export const page = true;',
      '```',
    ].join('\n');
    await session(
      home,
      'rollout-extraction.jsonl',
      'session_extraction',
      project,
      [
        {
          type: 'message',
          role: 'user',
          id: 'ordinary_message',
          content: [{ type: 'input_text', text: '我们先讨论一下页面风格' }],
        },
        {
          type: 'message',
          role: 'user',
          id: 'system_message',
          content: [
            {
              type: 'input_text',
              text: '<environment_context>cwd: D:/secret</environment_context>',
            },
          ],
        },
        {
          type: 'message',
          role: 'user',
          id: 'task_message',
          content: [{ type: 'input_text', text: taskText }],
        },
      ],
    );
    const adapter = new CodexSyncAdapter({ codexHome: home });
    const result = await adapter.fetch(workspace(project), 'project_a');
    expect(result.occurrences).toHaveLength(3);
    expect(result.tasks).toHaveLength(2);
    expect(result.tasks.map((task) => task.title)).toEqual([
      '任务 01：建立模型',
      '任务 02：接入页面',
    ]);
    expect(result.tasks[0].body).toContain('### 子任务：字段');
    expect(result.tasks[0].body).not.toContain('创建页面');
    expect(result.tasks[1].body).toContain('## 代码里的标题');
    expect(new Set(result.tasks.map((task) => task.sourceRecordId)).size).toBe(
      2,
    );
    const again = await adapter.fetch(workspace(project), 'project_a');
    expect(again.tasks.map((task) => task.id)).toEqual(
      result.tasks.map((task) => task.id),
    );
  });

  it('优先读取真实索引名称，改名后保持会话 ID 不变', async () => {
    const { home, project } = await fixture();
    const firstMessage = '讨论任务提取的准确性';
    await session(home, 'rollout-title.jsonl', 'session_title', project, [
      {
        type: 'message',
        role: 'user',
        id: 'message_title',
        content: [
          {
            type: 'input_text',
            text: '<environment_context>cwd: D:/secret</environment_context>',
          },
          { type: 'input_text', text: firstMessage },
        ],
      },
    ]);
    const database = new DatabaseSync(path.join(home, 'state_5.sqlite'));
    database.exec(
      'CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT NOT NULL, name TEXT, preview TEXT, first_user_message TEXT)',
    );
    database
      .prepare('INSERT INTO threads VALUES (?, ?, ?, ?, ?)')
      .run('session_title', firstMessage, null, firstMessage, firstMessage);
    database.close();
    await titleIndex(home, [
      { id: 'session_title', thread_name: '官方对话名称' },
    ]);

    const first = await scanCodexSessions(project, { codexHome: home });
    expect(first.sessions[0].title).toBe('官方对话名称');
    expect(first.sessions[0].titleOrigin).toBe('source');

    await titleIndex(home, [
      { id: 'session_title', thread_name: '改名后的对话' },
    ]);
    const second = await scanCodexSessions(project, { codexHome: home });
    expect(second.sessions[0].id).toBe(first.sessions[0].id);
    expect(second.sessions[0].title).toBe('改名后的对话');
  });

  it('兼容不同 state 数据库版本并优先使用用户名称', async () => {
    const { home, project } = await fixture();
    const firstMessage = '这是一段很长的首条消息，不应该成为对话名称。';
    await session(home, 'rollout-version.jsonl', 'session_version', project, [
      {
        type: 'message',
        role: 'user',
        id: 'message_version',
        content: [{ type: 'input_text', text: firstMessage }],
      },
    ]);
    const database = new DatabaseSync(path.join(home, 'state_6.sqlite'));
    database.exec(
      'CREATE TABLE threads (id TEXT PRIMARY KEY, title TEXT, name TEXT, preview TEXT)',
    );
    database
      .prepare('INSERT INTO threads VALUES (?, ?, ?, ?)')
      .run(
        'session_version',
        firstMessage,
        '版本差异下的真实名称',
        firstMessage,
      );
    database.close();

    const scan = await scanCodexSessions(project, { codexHome: home });
    expect(scan.sessions[0].title).toBe('版本差异下的真实名称');
    expect(scan.sessions[0].titleOrigin).toBe('source');
  });

  it('名称来源不可读时不使用首条消息兜底', async () => {
    const { home, project } = await fixture();
    await session(home, 'rollout-fallback.jsonl', 'session_fallback', project, [
      {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: '# AGENTS.md instructions for D:/secret\n遵守所有规则',
          },
          {
            type: 'input_text',
            text: '<environment_context><cwd>D:/secret</cwd></environment_context>',
          },
          { type: 'input_text', text: 'D:/secret/project' },
          {
            type: 'input_text',
            text: '请保留 src/main/codexSource.ts 里的代码块',
          },
        ],
      },
    ]);
    await session(home, 'rollout-noise.jsonl', 'session_noise', project, [
      {
        type: 'message',
        role: 'user',
        content: [
          {
            type: 'input_text',
            text: '<environment_context>cwd: D:/secret</environment_context>',
          },
          { type: 'input_text', text: 'D:/secret/project' },
        ],
      },
    ]);
    const scan = await scanCodexSessions(project, { codexHome: home });
    expect(
      scan.sessions.find((item) => item.id === 'session_fallback')?.title,
    ).toBe('未命名对话 · 01-01 00:00');
    expect(
      scan.sessions.find((item) => item.id === 'session_noise')?.title,
    ).toBe('未命名对话 · 01-01 00:00');
    expect(scan.titleDiagnostics.join('；')).toContain(
      '未提供可读的真实对话名称',
    );
  });

  it('名称索引损坏时跳过坏行并保留可读名称', async () => {
    const { home, project } = await fixture();
    await session(
      home,
      'rollout-diagnostic.jsonl',
      'session_diagnostic',
      project,
    );
    await writeFile(
      path.join(home, 'session_index.jsonl'),
      'not-json\n{"id":"session_diagnostic","thread_name":"可读名称"}\n',
    );
    const scan = await scanCodexSessions(project, { codexHome: home });
    expect(scan.sessions[0].title).toBe('可读名称');
    expect(scan.titleDiagnostics.join('；')).toContain('1 行损坏/半写入');
  });

  it('会话目录不存在与不是目录时准确失败', async () => {
    const { root, project } = await fixture();
    await expect(
      scanCodexSessions(project, { codexHome: path.join(root, 'missing') }),
    ).rejects.toThrow('不存在');
    const fileHome = path.join(root, 'file-home');
    await mkdir(fileHome);
    await writeFile(path.join(fileHome, 'sessions'), 'not a directory');
    await expect(
      scanCodexSessions(project, { codexHome: fileHome }),
    ).rejects.toThrow('不是目录');
  });
});
