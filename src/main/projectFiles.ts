import { createHash, randomUUID } from 'node:crypto';
import type { Dirent } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rmdir,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import type { ProjectProtocolIdentitySource } from '../shared/model';
import {
  LEGACY_PROTOCOL_DIRECTORY,
  PROJECT_PROTOCOL_DIRECTORY,
  PROJECT_PROTOCOL_NAME,
  PROJECT_PROTOCOL_VERSION,
  ProjectProtocolError,
  parseProjectRecordMarkdown,
  projectRecordContentKey,
  serializeProjectRecord,
  validateProjectRecord,
  type ProjectProtocolErrorCode,
  type ProjectProtocolRecord,
} from '../shared/projectProtocol';

const indexEntrySchema = z
  .object({
    id: z.string().min(1),
    projectId: z.string().min(1),
    kind: z.enum([
      'task-spec',
      'development-receipt',
      'execution-record',
      'tool-setup-confirmation',
      'requirement-change',
      'module-change',
    ]),
    fileName: z.string().min(1),
    contentVersion: z.number().int().positive(),
    status: z.string().min(1),
    sha256: z.string().length(64),
    taskId: z.string().optional(),
    conversationId: z.string().optional(),
    taskVersion: z.number().int().positive().optional(),
    contentFingerprint: z.string().length(64).optional(),
    phase: z.enum(['开始', '结束']).optional(),
    outcome: z.string().optional(),
    previousExecutionRecordId: z.string().optional(),
    executionRecordId: z.string().optional(),
    deliveryMethod: z
      .enum(['software-export', 'manual', 'direct-file'])
      .optional(),
    exportBatchId: z.string().optional(),
    requirementId: z.string().optional(),
    moduleId: z.string().optional(),
    tool: z.string().optional(),
    requestId: z.string().optional(),
    rulesVersion: z.number().int().positive().optional(),
  })
  .strict();
const indexSchema = z
  .object({
    protocol: z.literal(PROJECT_PROTOCOL_NAME),
    schemaVersion: z.literal(PROJECT_PROTOCOL_VERSION),
    projectId: z.string().min(1),
    updatedAt: z.string().min(1),
    records: z.array(indexEntrySchema),
  })
  .strict();

type ProjectFileIndex = z.infer<typeof indexSchema>;
type IndexEntry = ProjectFileIndex['records'][number];

export interface ProjectFileIssue {
  code: ProjectProtocolErrorCode;
  message: string;
  filePath?: string;
  recordId?: string;
}

export interface ProjectRecordFile {
  record: ProjectProtocolRecord;
  body: string;
  filePath: string;
  fileName: string;
  sha256: string;
  indexed: boolean;
}

export interface ProjectFilesReadResult {
  directory: string;
  directoryName: string;
  exists: boolean;
  records: ProjectRecordFile[];
  issues: ProjectFileIssue[];
}

export interface WriteRecordOptions {
  retries?: number;
  retryDelayMs?: number;
}

function errorCode(error: unknown): string | undefined {
  return typeof error === 'object' && error !== null && 'code' in error
    ? String(error.code)
    : undefined;
}

function fileError(action: string, target: string, error: unknown): Error {
  const code = errorCode(error);
  const reason =
    code === 'EACCES' || code === 'EPERM'
      ? '无权限读取或写入'
      : code === 'ENOENT'
        ? '不存在'
        : code === 'ENOTDIR'
          ? '路径不是目录'
          : error instanceof Error
            ? error.message
            : String(error);
  return new Error(`${action}失败（${reason}）：${target}`);
}

function hash(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

function emptyIndex(projectId: string): ProjectFileIndex {
  return {
    protocol: PROJECT_PROTOCOL_NAME,
    schemaVersion: PROJECT_PROTOCOL_VERSION,
    projectId,
    updatedAt: new Date().toISOString(),
    records: [],
  };
}

function parseIndex(raw: string): ProjectFileIndex {
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ProjectProtocolError('corrupt', '项目协议索引不是有效 JSON');
  }
  if (
    typeof value === 'object' &&
    value !== null &&
    'schemaVersion' in value &&
    typeof value.schemaVersion === 'number' &&
    value.schemaVersion !== PROJECT_PROTOCOL_VERSION
  ) {
    throw new ProjectProtocolError(
      'unknown-version',
      `不支持的项目协议索引版本：${value.schemaVersion}`,
    );
  }
  const parsed = indexSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  const missing = parsed.error.issues.some((issue) => {
    let current: unknown = value;
    for (const key of issue.path) {
      if (typeof current !== 'object' || current === null) return true;
      current = (current as Record<string, unknown>)[String(key)];
    }
    return current === undefined;
  });
  throw new ProjectProtocolError(
    missing ? 'missing-field' : 'corrupt',
    `项目协议索引${missing ? '缺少必填字段' : '格式损坏'}`,
  );
}

function referenceFields(record: ProjectProtocolRecord): Partial<IndexEntry> {
  switch (record.kind) {
    case 'task-spec':
      return {
        taskId: record.taskId,
        conversationId: record.conversationId,
        taskVersion: record.taskVersion,
        contentFingerprint: record.contentFingerprint,
        exportBatchId: record.exportBatchId,
        deliveryMethod: record.deliveryMethod,
      };
    case 'development-receipt':
      return {
        taskId: record.taskId,
        taskVersion: record.taskVersion,
        contentFingerprint: record.contentFingerprint,
        exportBatchId: record.exportBatchId,
        deliveryMethod: record.deliveryMethod,
        executionRecordId: record.executionRecordId,
      };
    case 'execution-record':
      return {
        taskId: record.taskId,
        taskVersion: record.taskVersion,
        contentFingerprint: record.contentFingerprint,
        phase: record.phase,
        outcome: record.outcome,
        previousExecutionRecordId: record.previousExecutionRecordId,
      };
    case 'tool-setup-confirmation':
      return {
        tool: record.tool,
        requestId: record.requestId,
        rulesVersion: record.rulesVersion,
      };
    case 'requirement-change':
      return { requirementId: record.requirementId };
    case 'module-change':
      return { moduleId: record.moduleId };
  }
}

function fileNameFor(record: ProjectProtocolRecord): string {
  const digest = hash(record.id).slice(0, 24);
  return `${record.kind}-${digest}.md`;
}

function delay(milliseconds: number): Promise<void> {
  return milliseconds > 0
    ? new Promise((resolve) => setTimeout(resolve, milliseconds))
    : Promise.resolve();
}

export class ProjectFileStore {
  private readonly queues = new Map<string, Promise<unknown>>();

  async resolveDirectory(
    projectPath: string,
    configured?: string,
    forWrite = false,
  ): Promise<{ directory: string; directoryName: string; exists: boolean }> {
    const root = path.resolve(projectPath);
    if (
      configured &&
      configured !== PROJECT_PROTOCOL_DIRECTORY &&
      configured !== LEGACY_PROTOCOL_DIRECTORY
    ) {
      throw new Error(
        '项目协议目录只能是 .project-task-manager 或 .codex-task-manager',
      );
    }
    const candidates = configured
      ? [configured]
      : [PROJECT_PROTOCOL_DIRECTORY, LEGACY_PROTOCOL_DIRECTORY];
    for (const directoryName of candidates) {
      const directory = path.join(root, directoryName);
      let info;
      try {
        info = await lstat(directory);
      } catch (error) {
        if (errorCode(error) === 'ENOENT') continue;
        throw fileError('检查项目协议目录', directory, error);
      }
      if (!info.isDirectory()) {
        throw new Error(`项目协议路径不是目录：${directory}`);
      }
      if (
        directoryName === LEGACY_PROTOCOL_DIRECTORY &&
        !(await this.hasProtocolMarker(directory))
      ) {
        if (configured && forWrite) {
          throw new Error(
            '旧 .codex-task-manager 不是项目协议目录，拒绝写入旧安装数据',
          );
        }
        continue;
      }
      return { directory, directoryName, exists: true };
    }
    const directoryName = configured || PROJECT_PROTOCOL_DIRECTORY;
    return {
      directory: path.join(root, directoryName),
      directoryName,
      exists: false,
    };
  }

  async inspectIdentities(
    projectPath: string,
  ): Promise<ProjectProtocolIdentitySource[]> {
    const root = path.resolve(projectPath);
    const results: ProjectProtocolIdentitySource[] = [];
    for (const directoryName of [
      PROJECT_PROTOCOL_DIRECTORY,
      LEGACY_PROTOCOL_DIRECTORY,
    ]) {
      const indexPath = path.join(root, directoryName, 'index.json');
      try {
        const info = await lstat(indexPath);
        if (!info.isFile()) {
          results.push({
            directoryName,
            indexPath,
            status: 'invalid',
            message: '协议索引不是文件',
          });
          continue;
        }
        const index = parseIndex(await readFile(indexPath, 'utf8'));
        if (
          index.records.some((entry) => entry.projectId !== index.projectId)
        ) {
          results.push({
            directoryName,
            indexPath,
            status: 'invalid',
            projectId: index.projectId,
            message: '协议索引中的记录项目标识不一致',
          });
          continue;
        }
        results.push({
          directoryName,
          indexPath,
          status: 'valid',
          projectId: index.projectId,
        });
      } catch (error) {
        if (errorCode(error) === 'ENOENT') {
          results.push({ directoryName, indexPath, status: 'missing' });
          continue;
        }
        results.push({
          directoryName,
          indexPath,
          status: 'invalid',
          message:
            error instanceof ProjectProtocolError
              ? error.message
              : fileError('读取项目协议索引', indexPath, error).message,
        });
      }
    }
    return results;
  }

  async initializeIndependentCopy(
    projectPath: string,
    projectId: string,
  ): Promise<string[]> {
    const root = path.resolve(projectPath);
    const stamp = new Date().toISOString().replace(/[-:.]/g, '');
    const moved: Array<{ from: string; to: string }> = [];
    for (const directoryName of [
      PROJECT_PROTOCOL_DIRECTORY,
      LEGACY_PROTOCOL_DIRECTORY,
    ]) {
      const from = path.join(root, directoryName);
      try {
        await lstat(from);
      } catch (error) {
        if (errorCode(error) === 'ENOENT') continue;
        throw error;
      }
      let to = `${from}.identity-backup-${stamp}`;
      let suffix = 2;
      while (true) {
        try {
          await lstat(to);
          to = `${from}.identity-backup-${stamp}-${suffix}`;
          suffix += 1;
        } catch (error) {
          if (errorCode(error) === 'ENOENT') break;
          throw error;
        }
      }
      await rename(from, to);
      moved.push({ from, to });
    }
    const target = path.join(root, PROJECT_PROTOCOL_DIRECTORY);
    try {
      await mkdir(target, { recursive: true });
      await writeFile(
        path.join(target, 'index.json'),
        `${JSON.stringify(emptyIndex(projectId), null, 2)}\n`,
        { encoding: 'utf8', flag: 'wx' },
      );
    } catch (error) {
      await unlink(path.join(target, 'index.json')).catch(() => undefined);
      await rmdir(target).catch(() => undefined);
      for (const item of moved.reverse())
        await rename(item.to, item.from).catch(() => undefined);
      throw error;
    }
    return moved.map((item) => item.to);
  }

  private async hasProtocolMarker(directory: string): Promise<boolean> {
    try {
      await lstat(path.join(directory, 'index.json'));
      return true;
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error;
    }
    const entries = await readdir(directory, { withFileTypes: true });
    return entries.some(
      (entry) =>
        entry.isFile() &&
        entry.name.endsWith('.md') &&
        /^(task-spec|development-receipt|execution-record|tool-setup-confirmation|requirement-change|module-change)-/.test(
          entry.name,
        ),
    );
  }

  async read(
    projectPath: string,
    projectId: string,
    configured?: string,
  ): Promise<ProjectFilesReadResult> {
    const resolved = await this.resolveDirectory(projectPath, configured);
    return this.readDirectory(
      resolved.directory,
      resolved.directoryName,
      projectId,
      resolved.exists,
    );
  }

  async readDirectory(
    directory: string,
    directoryName: string,
    projectId: string,
    exists = true,
  ): Promise<ProjectFilesReadResult> {
    const result: ProjectFilesReadResult = {
      directory,
      directoryName,
      exists,
      records: [],
      issues: [],
    };
    if (!exists) return result;
    let index: ProjectFileIndex | undefined;
    const indexPath = path.join(directory, 'index.json');
    try {
      index = parseIndex(await readFile(indexPath, 'utf8'));
      if (index.projectId !== projectId) {
        result.issues.push({
          code: 'invalid-reference',
          message: `协议索引项目 ${index.projectId} 与当前项目 ${projectId} 不一致`,
          filePath: indexPath,
        });
        index = undefined;
        return result;
      }
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') {
        result.issues.push({
          code: error instanceof ProjectProtocolError ? error.code : 'corrupt',
          message:
            error instanceof ProjectProtocolError
              ? error.message
              : fileError('读取项目协议索引', indexPath, error).message,
          filePath: indexPath,
        });
      }
    }

    let entries: Dirent[];
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch (error) {
      result.issues.push({
        code: 'corrupt',
        message: fileError('读取项目协议目录', directory, error).message,
        filePath: directory,
      });
      return result;
    }
    const byFile = new Map(
      (index?.records || []).map((entry) => [entry.fileName, entry]),
    );
    const seenIds = new Set<string>();
    for (const entry of entries.filter(
      (item) => item.isFile() && item.name.endsWith('.md'),
    )) {
      const filePath = path.join(directory, entry.name);
      const indexEntry = byFile.get(entry.name);
      try {
        const raw = await readFile(filePath, 'utf8');
        const parsed = parseProjectRecordMarkdown(raw);
        const sha256 = hash(raw);
        const matchesIndex =
          indexEntry &&
          indexEntry.id === parsed.record.id &&
          indexEntry.projectId === parsed.record.projectId &&
          indexEntry.kind === parsed.record.kind &&
          indexEntry.contentVersion === parsed.record.contentVersion &&
          indexEntry.sha256 === sha256;
        if (indexEntry && !matchesIndex) {
          result.issues.push({
            code: 'partial',
            message: '协议文件与索引不一致，等待索引重试',
            filePath,
            recordId: parsed.record.id,
          });
        }
        if (!indexEntry) {
          result.issues.push({
            code: 'partial',
            message: '协议文件尚未写入索引，等待重试',
            filePath,
            recordId: parsed.record.id,
          });
        }
        if (seenIds.has(parsed.record.id)) {
          result.issues.push({
            code: 'corrupt',
            message: `协议记录 ID 重复：${parsed.record.id}`,
            filePath,
            recordId: parsed.record.id,
          });
          continue;
        }
        seenIds.add(parsed.record.id);
        result.records.push({
          ...parsed,
          filePath,
          fileName: entry.name,
          sha256,
          indexed: Boolean(matchesIndex),
        });
      } catch (error) {
        result.issues.push({
          code: error instanceof ProjectProtocolError ? error.code : 'corrupt',
          message:
            error instanceof ProjectProtocolError
              ? error.message
              : fileError('读取项目协议文件', filePath, error).message,
          filePath,
          recordId: indexEntry?.id,
        });
      }
    }
    for (const indexEntry of index?.records || []) {
      if (!entries.some((entry) => entry.name === indexEntry.fileName)) {
        result.issues.push({
          code: 'partial',
          message: `索引引用文件不存在：${indexEntry.fileName}`,
          filePath: path.join(directory, indexEntry.fileName),
          recordId: indexEntry.id,
        });
      }
    }
    return result;
  }

  async readRecord(
    projectPath: string,
    projectId: string,
    recordId: string,
    configured?: string,
  ): Promise<ProjectRecordFile> {
    const result = await this.read(projectPath, projectId, configured);
    const record = result.records.find(
      (item) => item.record.id === recordId && item.indexed,
    );
    if (record) return record;
    const issue = result.issues.find((item) => item.recordId === recordId);
    throw new ProjectProtocolError(
      issue?.code || 'missing-field',
      issue?.message || `协议记录不存在：${recordId}`,
    );
  }

  parse(markdown: string): ReturnType<typeof parseProjectRecordMarkdown> {
    return parseProjectRecordMarkdown(markdown);
  }

  async writeRecord(
    projectPath: string,
    projectId: string,
    value: ProjectProtocolRecord,
    configured?: string,
    options: WriteRecordOptions = {},
  ): Promise<string> {
    const record = validateProjectRecord(value);
    const retries = Math.max(0, Math.floor(options.retries ?? 0));
    let lastError: unknown;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        return await this.enqueueWrite(
          projectPath,
          projectId,
          record,
          configured,
        );
      } catch (error) {
        lastError = error;
        if (attempt < retries) await delay(options.retryDelayMs ?? 100);
      }
    }
    throw lastError;
  }

  private async enqueueWrite(
    projectPath: string,
    projectId: string,
    record: ProjectProtocolRecord,
    configured?: string,
  ): Promise<string> {
    const resolved = await this.resolveDirectory(projectPath, configured, true);
    const previous = this.queues.get(resolved.directory) || Promise.resolve();
    const operation = previous
      .catch(() => undefined)
      .then(() => this.writeQueued(resolved, projectId, record));
    this.queues.set(resolved.directory, operation);
    return operation;
  }

  private async acquireWriteLock(directory: string): Promise<string> {
    const lockPath = path.join(directory, '.receipt-write-lock');
    const ownerPath = path.join(lockPath, 'owner.json');
    for (let attempt = 0; attempt < 60; attempt += 1) {
      let acquired = false;
      try {
        await mkdir(lockPath);
        acquired = true;
        await writeFile(
          ownerPath,
          JSON.stringify({ pid: process.pid }),
          'utf8',
        );
        return lockPath;
      } catch (error) {
        if (acquired)
          await this.releaseWriteLock(lockPath).catch(() => undefined);
        if (errorCode(error) !== 'EEXIST') throw error;
        try {
          const owner = JSON.parse(await readFile(ownerPath, 'utf8')) as {
            pid?: unknown;
          };
          if (typeof owner.pid === 'number' && Number.isInteger(owner.pid)) {
            try {
              process.kill(owner.pid, 0);
            } catch (ownerError) {
              if (errorCode(ownerError) === 'ESRCH') {
                await unlink(ownerPath).catch(() => undefined);
                await rmdir(lockPath).catch(() => undefined);
                continue;
              }
            }
          }
        } catch {
          // The owner file may not have been written yet.
        }
        await delay(100);
      }
    }
    throw new Error('项目协议写入锁被占用，请稍后重试');
  }

  private async releaseWriteLock(lockPath: string): Promise<void> {
    await unlink(path.join(lockPath, 'owner.json')).catch(() => undefined);
    await rmdir(lockPath).catch(() => undefined);
  }

  private async writeQueued(
    resolved: { directory: string; directoryName: string; exists: boolean },
    projectId: string,
    record: ProjectProtocolRecord,
  ): Promise<string> {
    await mkdir(resolved.directory, { recursive: true });
    const lockPath = await this.acquireWriteLock(resolved.directory);
    try {
      return await this.writeQueuedLocked(resolved, projectId, record);
    } finally {
      await this.releaseWriteLock(lockPath);
    }
  }

  private async writeQueuedLocked(
    resolved: { directory: string; directoryName: string; exists: boolean },
    projectId: string,
    record: ProjectProtocolRecord,
  ): Promise<string> {
    const indexPath = path.join(resolved.directory, 'index.json');
    let index = emptyIndex(projectId);
    try {
      index = parseIndex(await readFile(indexPath, 'utf8'));
      if (index.projectId !== projectId) {
        throw new ProjectProtocolError(
          'invalid-reference',
          '协议索引属于其他项目，拒绝覆盖',
        );
      }
    } catch (error) {
      if (errorCode(error) !== 'ENOENT') throw error;
    }
    const existing = index.records.find((item) => item.id === record.id);
    const fileName = existing?.fileName || fileNameFor(record);
    const filePath = path.join(resolved.directory, fileName);
    const markdown = serializeProjectRecord(record);
    if (existing) {
      if (existing.contentVersion > record.contentVersion) {
        throw new ProjectProtocolError(
          'unknown-version',
          '拒绝用较旧内容覆盖已写入的项目记录',
        );
      }
      if (existing.contentVersion === record.contentVersion) {
        let current: string | undefined;
        try {
          current = await readFile(filePath, 'utf8');
        } catch (error) {
          if (errorCode(error) !== 'ENOENT') throw error;
        }
        if (current !== undefined) {
          try {
            const parsed = parseProjectRecordMarkdown(current);
            if (
              projectRecordContentKey(parsed.record) !==
              projectRecordContentKey(record)
            ) {
              throw new ProjectProtocolError(
                'corrupt',
                '相同记录 ID 和内容版本包含不同内容，拒绝覆盖',
              );
            }
            if (existing.sha256 === hash(current)) return filePath;
            // A complete retry repairs an index left behind by a failed commit.
          } catch (error) {
            if (
              !(error instanceof ProjectProtocolError) ||
              error.code !== 'partial'
            ) {
              throw error;
            }
            // A complete retry repairs a truncated prior record write.
          }
        }
      }
    }
    await this.atomicWrite(filePath, markdown);
    const nextEntry: IndexEntry = {
      id: record.id,
      projectId,
      kind: record.kind,
      fileName,
      contentVersion: record.contentVersion,
      status: record.status,
      sha256: hash(markdown),
      ...referenceFields(record),
    };
    index.records = [
      ...index.records.filter((item) => item.id !== record.id),
      nextEntry,
    ].sort((left, right) => left.id.localeCompare(right.id));
    index.updatedAt = new Date().toISOString();
    await this.commitIndex(indexPath, index);
    return filePath;
  }

  protected async commitIndex(
    indexPath: string,
    index: ProjectFileIndex,
  ): Promise<void> {
    await this.atomicWrite(indexPath, `${JSON.stringify(index, null, 2)}\n`);
  }

  private async atomicWrite(filePath: string, content: string): Promise<void> {
    const temporary = `${filePath}.${process.pid}.${randomUUID()}.tmp`;
    let handle;
    try {
      handle = await open(temporary, 'wx');
      await handle.writeFile(content, 'utf8');
      await handle.sync();
      await handle.close();
      handle = undefined;
      await rename(temporary, filePath);
    } catch (error) {
      if (handle) await handle.close().catch(() => undefined);
      await unlink(temporary).catch(() => undefined);
      throw fileError('原子写入项目协议文件', filePath, error);
    }
  }
}
