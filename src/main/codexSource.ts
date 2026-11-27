import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { readdir, realpath, stat } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { DatabaseSync } from 'node:sqlite';
import type { Conversation, Task, Workspace } from '../shared/model';
import { extractFormalTaskSpecs } from '../shared/taskExtraction';
import { taskContentFingerprint } from '../shared/taskIdentity';
import type { SyncAdapter, SyncAdapterResult } from './adapters';
import { isMessageAfterRecordingStart } from './recordingBoundary';

interface CodexMessage {
  id: string;
  role: 'user' | 'agent';
  content: string;
  discussionContent?: string;
  createdAt?: string;
}

interface CodexSession {
  id: string;
  cwd: string;
  title: string;
  titleOrigin: 'source' | 'automatic';
  createdAt?: string;
  cliVersion?: string;
  messages: CodexMessage[];
  fileCount: number;
}

export interface CodexScanResult {
  sessions: CodexSession[];
  directory: string;
  fileCount: number;
  malformedLines: number;
  cliVersions: string[];
  titleDiagnostics: string[];
}

export interface CodexSourceOptions {
  codexHome?: string;
  now?: () => Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function codeOf(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

function storageError(action: string, target: string, error: unknown): Error {
  const code = codeOf(error);
  const reason =
    code === 'EACCES' || code === 'EPERM'
      ? '无权限读取'
      : code === 'ENOENT'
        ? '不存在'
        : code === 'ENOTDIR'
          ? '路径不是目录'
          : error instanceof Error
            ? error.message
            : String(error);
  return new Error(`Codex ${action}失败（${reason}）：${target}`);
}

function comparablePath(value: string): string {
  const resolved = path.resolve(value);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function canonicalPath(value: string): Promise<string> {
  try {
    return await realpath(value);
  } catch (error) {
    if (codeOf(error) === 'ENOENT' || codeOf(error) === 'ENOTDIR') {
      return path.resolve(value);
    }
    throw error;
  }
}

async function listSessionFiles(directory: string): Promise<string[]> {
  let info;
  try {
    info = await stat(directory);
  } catch (error) {
    throw storageError('会话目录检查', directory, error);
  }
  if (!info.isDirectory()) {
    throw new Error(`Codex 会话路径不是目录：${directory}`);
  }
  const files: string[] = [];
  const walk = async (current: string): Promise<void> => {
    const entries = await readdirSafe(current);
    for (const entry of entries) {
      const target = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(target);
      else if (entry.isFile() && entry.name.endsWith('.jsonl'))
        files.push(target);
    }
  };
  await walk(directory);
  return files.sort((left, right) => left.localeCompare(right));
}

async function readdirSafe(directory: string) {
  try {
    return await readdir(directory, { withFileTypes: true });
  } catch (error) {
    throw storageError('会话目录读取', directory, error);
  }
}

function isRootSession(source: unknown): boolean {
  if (source === 'subagent') return false;
  return !(isRecord(source) && ('subagent' in source || 'guardian' in source));
}

const contextTags = [
  'environment_context',
  'INSTRUCTIONS',
  'permissions instructions',
  'permission_profile',
  'system-reminder',
  'attached_files',
  'image_attachment',
  'CallToolResult',
  'ScreenshotResult',
  'in-app-browser-context',
];

function stripContextBlocks(text: string): string {
  let result = text;
  for (const tag of contextTags) {
    result = result.replace(
      new RegExp(`<${tag}\\b[^>]*>[\\s\\S]*?<\\/${tag}>`, 'gi'),
      '',
    );
  }
  return result.trim();
}

function isSyntheticContext(text: string): boolean {
  return (
    /^# AGENTS\.md instructions\b/i.test(text) ||
    /^(?:Host notice:|Retained source order:|>>> (?:RETAINED|TRANSCRIPT|PARENT TURN|APPROVAL REQUEST))/i.test(
      text,
    ) ||
    /^(?:The following is the Codex agent history|The active permission profile|The Codex agent has requested|Reviewed Codex session id:|Some conversation entries were omitted|tool (?:exec call|exec result|agent\.))/i.test(
      text,
    )
  );
}

function discussionContent(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => {
      const text =
        typeof item === 'string'
          ? item
          : isRecord(item) && typeof item.text === 'string'
            ? item.text
            : '';
      if (!text.trim() || isSyntheticContext(text.trim())) return '';
      return stripContextBlocks(text);
    })
    .filter(Boolean)
    .join('\n\n');
}

function messageText(content: unknown): string {
  if (!Array.isArray(content)) return '';
  return content
    .map((item) => {
      if (typeof item === 'string') return item;
      if (!isRecord(item) || typeof item.text !== 'string') return '';
      return item.text;
    })
    .join('\n\n');
}

function automaticTitle(session: CodexSession): string {
  const timestamp = session.createdAt;
  const shortTime =
    timestamp && Number.isFinite(Date.parse(timestamp))
      ? `${timestamp.slice(5, 10)} ${timestamp.slice(11, 16)}`
      : '时间未知';
  return `未命名对话 · ${shortTime}`;
}

function normalizedTitle(value: string): string {
  return value.replace(/\s+/g, ' ').trim();
}

function isMessageDerivedTitle(
  title: string,
  preview?: unknown,
  firstUserMessage?: unknown,
): boolean {
  const candidate = normalizedTitle(title);
  if (!candidate) return true;
  return [preview, firstUserMessage].some((value) => {
    if (typeof value !== 'string') return false;
    const message = normalizedTitle(value);
    return Boolean(message) && message.startsWith(candidate);
  });
}

async function readIndexTitles(
  codexHome: string,
  diagnostics: string[],
): Promise<Map<string, string>> {
  const titles = new Map<string, string>();
  const file = path.join(codexHome, 'session_index.jsonl');
  const stream = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  let malformedLines = 0;
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      try {
        const value: unknown = JSON.parse(line);
        if (!isRecord(value)) continue;
        const id = typeof value.id === 'string' ? value.id.trim() : '';
        const title =
          typeof value.thread_name === 'string' ? value.thread_name.trim() : '';
        if (id && title) titles.set(id, title);
      } catch {
        malformedLines += 1;
      }
    }
  } catch (error) {
    if (codeOf(error) !== 'ENOENT') {
      diagnostics.push(`Codex 名称索引读取失败：${file}`);
    }
  } finally {
    lines.close();
    stream.destroy();
  }
  if (malformedLines) {
    diagnostics.push(
      `Codex 名称索引有 ${malformedLines} 行损坏/半写入，已跳过：${file}`,
    );
  }
  return titles;
}

function readDatabaseTitles(
  database: DatabaseSync,
  table: 'threads' | 'local_thread_catalog',
  namedTitles: Map<string, string>,
  fallbackTitles: Map<string, string>,
): void {
  const columns = database
    .prepare(`PRAGMA table_info(${table})`)
    .all() as Array<{ name: string }>;
  const names = new Set(columns.map((column) => column.name));
  if (table === 'threads') {
    if (!names.has('id')) return;
    const select = [
      'id',
      names.has('name') ? 'name' : 'NULL AS name',
      names.has('title') ? 'title' : 'NULL AS title',
      names.has('preview') ? 'preview' : 'NULL AS preview',
      names.has('first_user_message')
        ? 'first_user_message'
        : 'NULL AS first_user_message',
    ].join(', ');
    const rows = database
      .prepare(`SELECT ${select} FROM threads`)
      .all() as Array<{
      id: unknown;
      name: unknown;
      title: unknown;
      preview: unknown;
      first_user_message: unknown;
    }>;
    for (const row of rows) {
      if (typeof row.id !== 'string' || !row.id) continue;
      if (typeof row.name === 'string' && row.name.trim()) {
        namedTitles.set(row.id, row.name.trim());
        continue;
      }
      if (
        typeof row.title === 'string' &&
        row.title.trim() &&
        !isMessageDerivedTitle(row.title, row.preview, row.first_user_message)
      ) {
        fallbackTitles.set(row.id, row.title.trim());
      }
    }
    return;
  }
  if (!names.has('thread_id') || !names.has('display_title')) return;
  const rows = database
    .prepare('SELECT thread_id, display_title FROM local_thread_catalog')
    .all() as Array<{
    thread_id: unknown;
    display_title: unknown;
  }>;
  for (const row of rows) {
    if (
      typeof row.thread_id === 'string' &&
      row.thread_id &&
      typeof row.display_title === 'string' &&
      row.display_title.trim()
    ) {
      namedTitles.set(row.thread_id, row.display_title.trim());
    }
  }
}

async function readSourceTitles(
  codexHome: string,
  diagnostics: string[],
): Promise<Map<string, string>> {
  const indexedTitles = await readIndexTitles(codexHome, diagnostics);
  const namedTitles = new Map<string, string>();
  const fallbackTitles = new Map<string, string>();
  let entries;
  try {
    entries = await readdir(codexHome, { withFileTypes: true });
  } catch {
    diagnostics.push(`Codex 元数据目录读取失败：${codexHome}`);
    return indexedTitles;
  }
  const databases = entries
    .filter(
      (entry) => entry.isFile() && /^state_\d+\.sqlite$/i.test(entry.name),
    )
    .map((entry) => path.join(codexHome, entry.name));
  databases.push(path.join(codexHome, 'sqlite', 'codex.db'));
  for (const file of databases) {
    let database: DatabaseSync | undefined;
    try {
      database = new DatabaseSync(file, { readOnly: true });
      const tables = database
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table'")
        .all() as Array<{ name: unknown }>;
      const tableNames = new Set(
        tables
          .map((row) => row.name)
          .filter((name): name is string => typeof name === 'string'),
      );
      if (tableNames.has('threads')) {
        readDatabaseTitles(database, 'threads', namedTitles, fallbackTitles);
      }
      if (tableNames.has('local_thread_catalog')) {
        readDatabaseTitles(
          database,
          'local_thread_catalog',
          namedTitles,
          fallbackTitles,
        );
      }
    } catch (error) {
      if (codeOf(error) !== 'ENOENT') {
        diagnostics.push(`Codex 名称数据库读取失败：${file}`);
      }
    } finally {
      database?.close();
    }
  }
  const titles = new Map([...fallbackTitles, ...indexedTitles, ...namedTitles]);
  if (!titles.size) {
    diagnostics.push('Codex 未提供可读的真实对话名称，将使用“未命名对话”。');
  }
  return titles;
}

function fallbackMessageId(
  timestamp: unknown,
  ordinal: unknown,
  role: string,
  content: string,
): string {
  return createHash('sha256')
    .update(JSON.stringify({ timestamp, ordinal, role, content }))
    .digest('hex');
}

async function parseSessionFile(file: string): Promise<{
  session?: Omit<CodexSession, 'fileCount'>;
  malformedLines: number;
}> {
  let session: Omit<CodexSession, 'fileCount'> | undefined;
  let malformedLines = 0;
  const stream = createReadStream(file, { encoding: 'utf8' });
  const lines = createInterface({ input: stream, crlfDelay: Infinity });
  try {
    for await (const line of lines) {
      if (!line.trim()) continue;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        malformedLines += 1;
        continue;
      }
      if (!isRecord(value) || !isRecord(value.payload)) continue;
      const payload = value.payload;
      if (value.type === 'session_meta' && !session) {
        if (!isRootSession(payload.source))
          return { session: undefined, malformedLines };
        const id =
          (typeof payload.id === 'string' && payload.id) ||
          (typeof payload.session_id === 'string' && payload.session_id);
        const cwd = typeof payload.cwd === 'string' ? payload.cwd : '';
        if (!id || !cwd) return { session: undefined, malformedLines };
        const sourceTitle =
          (typeof payload.name === 'string' && payload.name.trim()) ||
          (typeof payload.title === 'string' && payload.title.trim()) ||
          '';
        session = {
          id,
          cwd,
          title: sourceTitle,
          titleOrigin: 'source',
          createdAt:
            typeof payload.timestamp === 'string'
              ? payload.timestamp
              : undefined,
          cliVersion:
            typeof payload.cli_version === 'string'
              ? payload.cli_version
              : undefined,
          messages: [],
        };
        continue;
      }
      if (
        !session ||
        value.type !== 'response_item' ||
        payload.type !== 'message'
      ) {
        continue;
      }
      const role =
        payload.role === 'user'
          ? 'user'
          : payload.role === 'agent' || payload.role === 'assistant'
            ? 'agent'
            : undefined;
      if (!role) continue;
      const content = messageText(payload.content);
      if (!content) continue;
      const messageId =
        (typeof payload.id === 'string' && payload.id) ||
        fallbackMessageId(value.timestamp, value.ordinal, role, content);
      if (session.messages.some((message) => message.id === messageId))
        continue;
      session.messages.push({
        id: messageId,
        role,
        content,
        discussionContent:
          role === 'user' ? discussionContent(payload.content) : undefined,
        createdAt:
          typeof value.timestamp === 'string' ? value.timestamp : undefined,
      });
    }
  } catch (error) {
    throw storageError('会话文件读取', file, error);
  } finally {
    lines.close();
    stream.destroy();
  }
  return { session, malformedLines };
}

export async function scanCodexSessions(
  projectPath: string,
  options: CodexSourceOptions = {},
): Promise<CodexScanResult> {
  const codexHome =
    options.codexHome ||
    process.env.CODEX_HOME ||
    path.join(os.homedir(), '.codex');
  const directory = path.join(codexHome, 'sessions');
  const files = await listSessionFiles(directory);
  const expectedPath = comparablePath(await canonicalPath(projectPath));
  const sessions = new Map<string, CodexSession>();
  let malformedLines = 0;
  for (const file of files) {
    const parsed = await parseSessionFile(file);
    malformedLines += parsed.malformedLines;
    if (!parsed.session) continue;
    if (
      comparablePath(await canonicalPath(parsed.session.cwd)) !== expectedPath
    ) {
      continue;
    }
    const existing = sessions.get(parsed.session.id);
    if (!existing) {
      sessions.set(parsed.session.id, { ...parsed.session, fileCount: 1 });
      continue;
    }
    existing.fileCount += 1;
    for (const message of parsed.session.messages) {
      if (!existing.messages.some((item) => item.id === message.id)) {
        existing.messages.push(message);
      }
    }
    existing.messages.sort((left, right) =>
      (left.createdAt || '').localeCompare(right.createdAt || ''),
    );
  }
  const ordered = [...sessions.values()].sort((left, right) =>
    left.id.localeCompare(right.id),
  );
  const titleDiagnostics: string[] = [];
  const sourceTitles = await readSourceTitles(codexHome, titleDiagnostics);
  for (const session of ordered) {
    const sourceTitle = sourceTitles.get(session.id);
    const firstUserMessage = session.messages.find(
      (message) => message.role === 'user',
    );
    const metadataTitle =
      session.title &&
      !isMessageDerivedTitle(
        session.title,
        undefined,
        firstUserMessage?.discussionContent || firstUserMessage?.content,
      )
        ? session.title
        : '';
    if (sourceTitle || metadataTitle) {
      session.title = sourceTitle || metadataTitle;
      session.titleOrigin = 'source';
    } else {
      session.title = automaticTitle(session);
      session.titleOrigin = 'automatic';
    }
  }
  return {
    sessions: ordered,
    directory,
    fileCount: files.length,
    malformedLines,
    cliVersions: [
      ...new Set(
        ordered
          .map((session) => session.cliVersion)
          .filter((value): value is string => Boolean(value)),
      ),
    ],
    titleDiagnostics,
  };
}

function digest(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

export class CodexSyncAdapter implements SyncAdapter {
  id = 'codex-local-sessions';
  name = 'Codex 本地会话';
  capabilities = {
    rules: false,
    taskReturn: true,
    sessionDiscovery: true,
    historyImport: true,
    activeAnalysis: false,
  };

  constructor(private readonly options: CodexSourceOptions = {}) {}

  async fetch(
    workspace: Workspace,
    projectId: string,
  ): Promise<SyncAdapterResult> {
    const project = workspace.projects.find(
      (item) => item.id === projectId && item.accessStatus === '已登记',
    );
    if (!project) throw new Error('项目不存在或已移除');
    const scan = await scanCodexSessions(project.path, this.options);
    const timestamp = (this.options.now?.() || new Date()).toISOString();
    const conversations: Conversation[] = [];
    const tasks: Task[] = [];
    const occurrences: Array<{
      id: string;
      conversationSourceId: string;
      sourceTool: 'Codex';
      sourceRecordId: string;
      sourceFingerprint: string;
      sourceContentFingerprint: string;
      sourceSnapshot: string;
    }> = [];
    for (const session of scan.sessions) {
      const conversationId = `codex_conv_${digest(session.id).slice(0, 32)}`;
      const conversation: Conversation = {
        id: conversationId,
        projectId,
        sourceTool: 'Codex',
        sourceConversationId: session.id,
        title: session.title,
        titleOrigin: session.titleOrigin,
        syncedAt: timestamp,
        sourceType: 'adapter',
        syncStatus: '已同步',
        sourceCreatedAt: session.createdAt,
        sourceMessages: session.messages.map((message) => ({
          id: message.id,
          role: message.role,
          content: message.content,
          createdAt: message.createdAt,
        })),
      };
      conversations.push(conversation);
      const seenTaskContent = new Set<string>();
      for (const message of session.messages.filter(
        (item) => item.role === 'user' || item.role === 'agent',
      )) {
        const occurrenceKey = digest(`${session.id}\u0000${message.id}`);
        const occurrenceId = `codex_occ_${occurrenceKey.slice(0, 32)}`;
        const sourceFingerprint = digest(
          JSON.stringify({
            sessionId: session.id,
            messageId: message.id,
            content: message.content,
          }),
        );
        occurrences.push({
          id: occurrenceId,
          conversationSourceId: conversationId,
          sourceTool: 'Codex',
          sourceRecordId: message.id,
          sourceFingerprint,
          sourceContentFingerprint: sourceFingerprint,
          sourceSnapshot: message.content,
        });
        const specs = extractFormalTaskSpecs(
          message.discussionContent || message.content,
        );
        specs.forEach((spec, index) => {
          const afterRecordingStart = isMessageAfterRecordingStart(
            project,
            conversation,
            message,
          );
          const contentKey = `${afterRecordingStart ? 'after' : 'before'}\u0000${digest(spec.body.replace(/\s+/g, ' ').trim())}`;
          const canonicalContentKey = `current\u0000${digest(spec.body.replace(/\s+/g, ' ').trim())}`;
          const duplicate =
            message.role === 'agent' &&
            (seenTaskContent.has(contentKey) ||
              (afterRecordingStart &&
                seenTaskContent.has(canonicalContentKey)));
          seenTaskContent.add(contentKey);
          if (message.role === 'user') seenTaskContent.add(canonicalContentKey);
          const taskKey = digest(
            `${session.id}\u0000${message.id}\u0000${spec.key}`,
          );
          const versionId = `codex_ver_${taskKey.slice(0, 32)}`;
          tasks.push({
            id: `codex_task_${taskKey.slice(0, 32)}`,
            projectId,
            conversationId,
            title: spec.title,
            body: spec.body,
            acceptance: spec.acceptance,
            dependencies: [],
            requirementIds: [],
            featureModuleIds: [],
            status: '待执行',
            difficulty: {
              level: '信息不足',
              source: '未评估',
              basis: '已确定性识别为正式任务书，等待增量整理',
            },
            verification: { status: '未核实', evidence: '' },
            versions: [
              {
                id: versionId,
                version: 1,
                title: spec.title,
                body: spec.body,
                acceptance: spec.acceptance,
                createdAt: message.createdAt || session.createdAt || timestamp,
                contentFingerprint: taskContentFingerprint({
                  title: spec.title,
                  body: spec.body,
                  acceptance: spec.acceptance,
                }),
              },
            ],
            sourceOccurrenceIds: [occurrenceId],
            sourceLabel: session.title,
            sourceRecordId: index ? `${message.id}#${spec.key}` : message.id,
            sourceMessageId: message.id,
            sourceContentFingerprint: sourceFingerprint,
            analysisPending: !duplicate,
            archived: duplicate,
            createdAt: message.createdAt || session.createdAt || timestamp,
            updatedAt: timestamp,
          });
        });
      }
    }
    const emptyCount = scan.sessions.filter(
      (session) => !session.messages.length,
    ).length;
    return {
      conversations,
      tasks,
      occurrences,
      detail: `Codex 本地 JSONL：${scan.sessions.length} 个会话（空会话 ${emptyCount}）、${occurrences.length} 条消息来源、${tasks.length} 份正式任务书；${scan.malformedLines} 行损坏/半写入已跳过；只读会话索引，未读取凭据或私有接口${scan.titleDiagnostics.length ? `；名称诊断：${scan.titleDiagnostics.join('；')}` : ''}`,
    };
  }
}
