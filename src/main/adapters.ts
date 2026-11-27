import { createHash } from 'node:crypto';
import { access, readFile } from 'node:fs/promises';
import path from 'node:path';
import type {
  Conversation,
  LegacyBoardStatus,
  LegacyGroup,
  LegacyPreservation,
  LegacyPreview,
  LegacyPreviewCounts,
  LegacyTask,
  LegacyUnmappableRecord,
  Task,
  Workspace,
} from '../shared/model';

export interface SyncAdapterResult {
  conversations: Conversation[];
  tasks: Task[];
  occurrences?: Array<{
    id: string;
    conversationSourceId: string;
    sourceTool: Conversation['sourceTool'];
    sourceRecordId: string;
    sourceFingerprint?: string;
    sourceContentFingerprint?: string;
    sourceSnapshot?: string;
  }>;
  detail: string;
}

export interface SyncAdapter {
  id: string;
  name: string;
  capabilities: {
    rules: boolean;
    taskReturn: boolean;
    sessionDiscovery: boolean;
    historyImport: boolean;
    activeAnalysis: boolean;
  };
  fetch(workspace: Workspace, projectId: string): Promise<SyncAdapterResult>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function stringValue(
  record: Record<string, unknown>,
  keys: string[],
): string | undefined {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return undefined;
}

function hasOwn(record: Record<string, unknown>, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(record, key);
}

export function fingerprint(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

function timestampValue(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  return Number.isFinite(Date.parse(value)) ? value : undefined;
}

function displayNumberValue(value: unknown): string | undefined {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return undefined;
}

function emptyCounts(): LegacyPreviewCounts {
  return {
    groups: 0,
    sessionGroups: 0,
    manualGroups: 0,
    pendingSourceGroups: 0,
    emptyGroups: 0,
    tasks: 0,
    add: 0,
    alreadyImported: 0,
    conflict: 0,
    unmappable: 0,
    copied: 0,
    uncopied: 0,
  };
}

function preservation(
  tasks: LegacyTask[],
  complete: (task: LegacyTask) => boolean,
): LegacyPreservation['copiedState'] {
  if (!tasks.length) return '无法保留';
  const count = tasks.filter(complete).length;
  if (count === tasks.length) return '完整';
  return count ? '部分' : '无法保留';
}

function finalizePreview(
  preview: LegacyPreview,
  groups: LegacyGroup[],
  unmappableRecords: LegacyUnmappableRecord[],
): LegacyPreview {
  const tasks = groups.flatMap((group) => group.tasks);
  const counts = emptyCounts();
  counts.groups = groups.length;
  counts.sessionGroups = groups.filter(
    (group) => group.kind === 'session',
  ).length;
  counts.manualGroups = groups.filter(
    (group) => group.kind === 'manual',
  ).length;
  counts.pendingSourceGroups = groups.filter(
    (group) => group.sourceConfidence === '来源待核实',
  ).length;
  counts.emptyGroups = groups.filter((group) => !group.tasks.length).length;
  counts.tasks = tasks.length;
  counts.add = tasks.length;
  counts.copied = tasks.filter((task) => Boolean(task.copiedAt)).length;
  counts.uncopied = tasks.filter(
    (task) => task.copiedAtPresent && task.copiedAt === null,
  ).length;
  counts.unmappable = unmappableRecords.length;
  preview.groups = groups;
  preview.tasks = tasks;
  preview.unmappableRecords = unmappableRecords;
  preview.counts = counts;
  preview.preservation = {
    copiedState: preservation(
      tasks,
      (task) =>
        task.copiedAtPresent &&
        (task.copiedAt === null || task.copiedAt !== undefined),
    ),
    creationTime: preservation(tasks, (task) => Boolean(task.createdAt)),
    displayNumber: preservation(tasks, (task) => Boolean(task.number)),
    body: preservation(tasks, (task) => task.bodyPresent),
  };
  if (preview.boardStatus === 'parsed' && !tasks.length)
    preview.boardStatus = 'no-tasks';
  return preview;
}

function emptyPreview(
  boardStatus: LegacyBoardStatus,
  boardPath?: string,
): LegacyPreview {
  return {
    installationFound: false,
    boardFound: false,
    boardStatus,
    boardPath,
    projects: [],
    groups: [],
    tasks: [],
    unmappableRecords: [],
    counts: emptyCounts(),
    preservation: {
      copiedState: '无法保留',
      creationTime: '无法保留',
      displayNumber: '无法保留',
      body: '无法保留',
    },
    warnings: [],
  };
}

export function legacyContentFingerprint(task: LegacyTask): string {
  return fingerprint({
    id: task.id,
    groupId: task.groupId,
    number: task.number,
    serial: task.serial,
    title: task.title,
    body: task.body,
    bodyPresent: task.bodyPresent,
    createdAt: task.createdAt,
    status: task.status,
    source: task.source,
  });
}

function parseTask(
  value: unknown,
  groupId: string,
  location: string,
): {
  task?: LegacyTask;
  unmappable?: LegacyUnmappableRecord;
  warnings: string[];
} {
  const warnings: string[] = [];
  if (!isRecord(value))
    return {
      unmappable: { location, groupId, reason: '任务记录不是对象' },
      warnings: [`${location}：任务记录不是对象，未导入`],
    };
  const id = stringValue(value, ['id', 'taskId']);
  const title = stringValue(value, ['title', 'name']);
  const bodyKey = ['body', 'content', 'description', 'markdown'].find(
    (key) => hasOwn(value, key) && typeof value[key] === 'string',
  );
  const body = bodyKey ? (value[bodyKey] as string) : undefined;
  if (!id || (!title && !body)) {
    const reason = !id
      ? '缺少稳定旧任务 ID，无法可靠去重与回迁'
      : '标题和正文均无法映射';
    return {
      unmappable: {
        location,
        groupId,
        recordId: id,
        title,
        reason,
      },
      warnings: [`${location}：${reason}，未导入`],
    };
  }
  if (!title) warnings.push(`${location}：缺少标题，以“未命名旧任务”保留正文`);
  if (!body) warnings.push(`${location}：缺少正文，以占位说明保留标题`);
  const createdAt = timestampValue(value.createdAt);
  if (hasOwn(value, 'createdAt') && !createdAt)
    warnings.push(`${location}：createdAt 不是可识别时间，未伪造创建时间`);
  let copiedAt: string | null | undefined;
  const copiedAtPresent = hasOwn(value, 'copiedAt');
  if (copiedAtPresent) {
    if (value.copiedAt === null) copiedAt = null;
    else {
      copiedAt = timestampValue(value.copiedAt);
      if (!copiedAt)
        warnings.push(`${location}：copiedAt 无法识别，未伪造复制时间`);
    }
  } else {
    warnings.push(`${location}：旧记录没有 copiedAt，复制状态无法确认`);
  }
  if (!copiedAtPresent && hasOwn(value, 'copied'))
    warnings.push(`${location}：仅有 copied 布尔值，不能恢复 copiedAt`);
  const number = displayNumberValue(value.number);
  const serial =
    typeof value.serial === 'number' && Number.isInteger(value.serial)
      ? value.serial
      : undefined;
  const task: LegacyTask = {
    id,
    groupId,
    number,
    serial,
    title: title || '未命名旧任务',
    body: body ?? '旧记录未提供正文。',
    bodyPresent: body !== undefined,
    createdAt,
    copiedAt,
    copiedAtPresent,
    status: stringValue(value, ['status']),
    source: stringValue(value, ['source']),
    sourceFingerprint: '',
    mappingWarnings: warnings,
  };
  task.sourceFingerprint = fingerprint({
    id: task.id,
    groupId: task.groupId,
    number: task.number,
    serial: task.serial,
    title: task.title,
    body: task.body,
    bodyPresent: task.bodyPresent,
    createdAt: task.createdAt,
    copiedAt: task.copiedAt,
    status: task.status,
    source: task.source,
  });
  return { task, warnings };
}

function parseModule(
  value: unknown,
  index: number,
  unmappableRecords: LegacyUnmappableRecord[],
): LegacyGroup | undefined {
  const location = `modules[${index}]`;
  if (!isRecord(value)) {
    unmappableRecords.push({
      location,
      reason: '分组记录不是对象',
    });
    return undefined;
  }
  const originalId = stringValue(value, ['id']);
  const id = originalId || `legacy-group-index-${index}`;
  const name = stringValue(value, ['name']);
  const kind =
    value.kind === 'session' || value.kind === 'manual'
      ? value.kind
      : 'unknown';
  const warnings: string[] = [];
  if (!originalId)
    warnings.push(`${location}：缺少分组 ID，以文件内序号生成临时来源标识`);
  if (!name) warnings.push(`${location}：缺少分组名，以序号保留该分组`);
  if (kind === 'unknown')
    warnings.push(`${location}：kind 不是 session/manual，来源标记为待核实`);
  const createdAt = timestampValue(value.createdAt);
  if (hasOwn(value, 'createdAt') && !createdAt)
    warnings.push(`${location}：createdAt 无法识别，未伪造分组创建时间`);
  const group: LegacyGroup = {
    id,
    name: name || `未命名旧分组（${index + 1}）`,
    number:
      typeof value.number === 'number' && Number.isInteger(value.number)
        ? value.number
        : undefined,
    kind,
    sourceConfidence: kind === 'unknown' ? '来源待核实' : '已核实',
    createdAt,
    originalIndex: index,
    tasks: [],
    warnings,
  };
  if (!Array.isArray(value.tasks)) {
    warnings.push(`${location}：tasks 不是数组，按空分组保留`);
    if (hasOwn(value, 'tasks'))
      unmappableRecords.push({
        location: `${location}.tasks`,
        groupId: id,
        reason: 'tasks 不是数组',
      });
    return group;
  }
  value.tasks.forEach((taskValue, taskIndex) => {
    const taskLocation = `${location}.tasks[${taskIndex}]`;
    const parsed = parseTask(taskValue, id, taskLocation);
    warnings.push(...parsed.warnings);
    if (parsed.task) group.tasks.push(parsed.task);
    if (parsed.unmappable) unmappableRecords.push(parsed.unmappable);
  });
  return group;
}

function parseTopLevelGroup(
  value: unknown[],
  key: string,
  unmappableRecords: LegacyUnmappableRecord[],
): LegacyGroup {
  const id = `legacy-top-level-${key}`;
  const group: LegacyGroup = {
    id,
    name: `兼容顶层任务（${key}）`,
    kind: 'unknown',
    sourceConfidence: '来源待核实',
    originalIndex: -1,
    tasks: [],
    warnings: ['顶层兼容数据没有原始会话分组，来源标记为待核实'],
  };
  value.forEach((taskValue, index) => {
    const location = `${key}[${index}]`;
    const parsed = parseTask(taskValue, id, location);
    group.warnings.push(...parsed.warnings);
    if (parsed.task) group.tasks.push(parsed.task);
    if (parsed.unmappable) unmappableRecords.push(parsed.unmappable);
  });
  return group;
}

function parseBoard(
  value: unknown,
  boardPath: string,
  boardFingerprint: string,
): LegacyPreview {
  const preview = emptyPreview('unsupported', boardPath);
  preview.boardFound = true;
  preview.boardFingerprint = boardFingerprint;
  if (!isRecord(value)) {
    preview.warnings.push('board.json 顶层不是对象，无法识别旧数据结构');
    return preview;
  }
  const topLevelKeys = ['tasks', 'items', 'records'].filter((key) =>
    Array.isArray(value[key]),
  );
  const hasModules = hasOwn(value, 'modules');
  if ((!hasModules || !Array.isArray(value.modules)) && !topLevelKeys.length) {
    preview.warnings.push(
      'board.json 不支持：未找到 modules 数组或顶层 tasks/items/records 数组',
    );
    return preview;
  }
  const groups: LegacyGroup[] = [];
  const unmappableRecords: LegacyUnmappableRecord[] = [];
  if (hasModules && Array.isArray(value.modules)) {
    const seen = new Set<string>();
    value.modules.forEach((moduleValue, index) => {
      const group = parseModule(moduleValue, index, unmappableRecords);
      if (!group) return;
      if (seen.has(group.id)) {
        const reason = '分组 ID 重复，无法可靠区分来源';
        unmappableRecords.push({
          location: `modules[${index}]`,
          groupId: group.id,
          reason,
        });
        return;
      }
      seen.add(group.id);
      groups.push(group);
    });
  } else if (hasModules) {
    preview.warnings.push('board.json 的 modules 不是数组');
  }
  for (const key of topLevelKeys)
    groups.push(
      parseTopLevelGroup(value[key] as unknown[], key, unmappableRecords),
    );
  preview.projects = Array.isArray(value.projects)
    ? value.projects.filter(isRecord).map((record) => ({
        name: stringValue(record, ['name', 'title']) || '未命名项目',
        path: stringValue(record, ['path', 'projectPath', 'root']) || '',
      }))
    : [];
  preview.warnings.push(...groups.flatMap((group) => group.warnings));
  preview.warnings.push(
    ...unmappableRecords.map(
      (record) => `${record.location}：${record.reason}`,
    ),
  );
  preview.boardStatus = 'parsed';
  return finalizePreview(preview, groups, unmappableRecords);
}

async function readInstallation(
  projectPath: string,
  preview: LegacyPreview,
): Promise<void> {
  const candidates = [
    path.join(projectPath, '.codex-task-manager', 'installation.json'),
    path.join(projectPath, 'installation.json'),
  ];
  for (const file of candidates) {
    try {
      const value: unknown = JSON.parse(await readFile(file, 'utf8'));
      if (isRecord(value)) {
        preview.installationFound = true;
        preview.appName = stringValue(value, ['appName', 'name', 'installer']);
        return;
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        preview.warnings.push(`installation.json 无法读取或解析：${file}`);
        return;
      }
    }
  }
}

export async function previewLegacy(
  projectPath: string,
): Promise<LegacyPreview> {
  const boardCandidates = [
    path.join(projectPath, '.codex-task-manager', '.local', 'board.json'),
    path.join(projectPath, '.codex-task-manager', 'board.json'),
    path.join(projectPath, 'board.json'),
  ];
  let preview = emptyPreview('missing');
  await readInstallation(projectPath, preview);
  for (const file of boardCandidates) {
    let raw: string;
    try {
      raw = await readFile(file, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') continue;
      preview = emptyPreview('unreadable', file);
      preview.boardFound = true;
      preview.warnings.push(`board.json 无法读取：${file}`);
      await readInstallation(projectPath, preview);
      return preview;
    }
    try {
      const value: unknown = JSON.parse(raw);
      const parsedPreview = parseBoard(
        value,
        file,
        fingerprint({ path: file, content: raw }),
      );
      await readInstallation(projectPath, parsedPreview);
      return parsedPreview;
    } catch {
      preview = emptyPreview('corrupted', file);
      preview.boardFound = true;
      preview.warnings.push(
        'board.json 解析失败，文件可能已损坏；原文件未修改',
      );
      await readInstallation(projectPath, preview);
      return preview;
    }
  }
  preview.warnings.push('未找到 board.json，未导入旧任务');
  return preview;
}

export class DemoSyncAdapter implements SyncAdapter {
  id = 'demo-contract';
  name = '演示同步契约';
  capabilities = {
    rules: false,
    taskReturn: true,
    sessionDiscovery: true,
    historyImport: true,
    activeAnalysis: true,
  };

  async fetch(
    workspace: Workspace,
    projectId: string,
  ): Promise<SyncAdapterResult> {
    const timestamp = new Date().toISOString();
    const existing = workspace.conversations.find(
      (item) =>
        item.projectId === projectId &&
        item.sourceConversationId === 'demo-sync-empty',
    );
    if (existing)
      return {
        conversations: [],
        tasks: [],
        detail: '演示契约已同步，无新增记录',
      };
    const conversation: Conversation = {
      id: `demo_sync_${projectId}`,
      projectId,
      sourceTool: '其他',
      sourceConversationId: 'demo-sync-empty',
      title: '同步契约样例（空对话）',
      syncedAt: timestamp,
      sourceType: 'adapter',
      syncStatus: '已同步',
    };
    return {
      conversations: [conversation],
      tasks: [],
      detail: '演示契约新增 1 个空对话，重复刷新不会重复',
    };
  }
}

export async function pathExists(target: string): Promise<boolean> {
  try {
    await access(target);
    return true;
  } catch {
    return false;
  }
}
