import { app, clipboard, dialog, shell } from 'electron';
import { createHash } from 'node:crypto';
import {
  cp,
  mkdir,
  readFile,
  realpath,
  stat,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import {
  applyProposal,
  buildHandbook,
  currentVersion,
  importCleanupProtectionReasons,
  makeId,
  normalizeForDuplicate,
  nowIso,
  safeFileName,
  sortTasksByDependency,
  splitTaskMarkdown,
  taskMarkdown,
  taskSpecContent,
  undoApproval,
  validateTaskDependencies,
} from '../shared/core';
import type {
  AddProjectInput,
  AddProjectResult,
  AiTool,
  AnalysisRun,
  ApiResult,
  Conversation,
  DemoScenario,
  DesktopApi,
  ExportPlanFailure,
  ExportPlanFileResult,
  ExportPlanGroup,
  ExportPlanRequest,
  ExportPlanRunResult,
  ExportCollaborationStatus,
  ExportRecord,
  ExportTasksInput,
  FeatureModule,
  ImportTasksInput,
  LegacyImportResult,
  LegacyPreview,
  LegacyTakeoverResponse,
  LegacyTask,
  ProjectIdentityInspection,
  ProjectIdentityResolutionInput,
  ProjectIdentityResolutionResult,
  ProjectProtocolIssue,
  ProjectRecordingStart,
  ProjectRulesInstallResult,
  ToolSetupCheckResult,
  ToolSetupRequest,
  Proposal,
  Project,
  ProposalDecisionInput,
  Requirement,
  Settings,
  SourceExclusion,
  StartAnalysisInput,
  Task,
  Workspace,
  WorkspaceChangeEvent,
  WorkspaceKind,
  WorkspaceLocations,
} from '../shared/model';
import { taskStatuses } from '../shared/model';
import {
  taskContentFingerprint,
  taskDeliveryIdentity,
} from '../shared/taskIdentity';
import {
  buildExportPlan,
  hasReadableExportTask,
  localFileTimestamp,
  snapshotTask,
} from '../shared/exportPlan';
import {
  ProjectProtocolError,
  isProjectChangeRecord,
  projectRecordContentKey,
  validateProjectRecord,
  validateProjectRecordReferences,
  type ProjectChangeRecord,
  type ProjectProtocolRecord,
  type ProjectRecordReferenceContext,
  PROJECT_PROTOCOL_NAME,
  type ToolSetupConfirmationRecord,
} from '../shared/projectProtocol';
import {
  fingerprint,
  legacyContentFingerprint,
  pathExists,
  previewLegacy,
  type SyncAdapter,
} from './adapters';
import { CodexSyncAdapter } from './codexSource';
import { applyDemoScenario, DEMO_PORTFOLIO_ID } from './demo';
import {
  isSourceRecordBeforeRecordingStart,
  isTaskAfterRecordingStart,
  mergeRecordingBaseline,
} from './recordingBoundary';
import {
  analysisInputFingerprint,
  runIncrementalAnalysis,
  validateAnalysisOutput,
  type AnalysisInput,
  type AnalysisOutput,
  type AnalysisRunOptions,
} from './aiAnalyzer';
import {
  analysisSourceTaskIds,
  analysisSourceKeys,
  buildIncrementalAnalysisInput,
  incrementalAnalysisHasWork,
  type AnalysisCodeContext,
} from './incrementalAnalysis';
import {
  PROJECT_RULES_VERSION,
  installProjectRules,
  inspectProjectRules,
  type ProjectRulesInspection,
} from './projectRules';
import {
  initialCollaboration,
  initialToolSetup,
  toolSetupInstruction,
} from '../shared/toolSetup';
import {
  addProjectSchema,
  analysisSchema,
  decisionSchema,
  exportSchema,
  exportPlanRequestSchema,
  restoreExportSchema,
  importSchema,
  moduleSchema,
  projectIdentityResolutionSchema,
  projectPatchSchema,
  requirementSchema,
  settingsSchema,
  taskPatchSchema,
  toolIdentitySchema,
} from './schemas';
import { WorkspaceStore } from './store';
import { ProjectFileStore, type ProjectFilesReadResult } from './projectFiles';
import { WorkspaceLocationManager } from './dataDirectory';
import type { AcceptanceIsolation } from './acceptanceIsolation';

function ok<T>(data: T): ApiResult<T> {
  return { ok: true, data };
}

function fail<T>(error: unknown): ApiResult<T> {
  return {
    ok: false,
    error: error instanceof Error ? error.message : String(error),
  };
}

async function guarded<T>(operation: () => Promise<T>): Promise<ApiResult<T>> {
  try {
    return ok(await operation());
  } catch (error) {
    return fail(error);
  }
}

const ANALYSIS_AUTO_APPLY_CONFIDENCE = 0.82;

function toolRuleEntry(tool: AiTool): string {
  if (tool === 'Qoder') return '.qoder/skills/project-task-manager/SKILL.md';
  if (tool === 'Codex') return '.agents/skills/project-task-manager/SKILL.md';
  if (tool === 'Claude Code') return '.claude/rules/project-task-manager.md';
  return '.cursor/rules/project-task-manager.mdc';
}

function projectCollaborationNote(project: Project, safe = true): string {
  if (!safe)
    return [
      '项目协作：',
      `项目：${project.name}`,
      `项目编号：${project.id}`,
      '项目关联信息不一致或目录不可访问，暂不自动写回项目协议。',
      '任务编号、版本和正文以本文件为准；先核对项目关联，再补同步开发回执。',
    ].join('\n');
  const protocolDirectory =
    project.protocolDirectory || '.project-task-manager';
  return [
    '项目协作：',
    `项目：${project.name}`,
    `位置：${project.path}`,
    `协议索引：${protocolDirectory}/index.json`,
    '开始前请读取项目协作说明和协议索引；开发完成、部分完成或中断时，按现有格式写入开发回执。',
  ].join('\n');
}

function analysisFailureStatus(
  message: string,
): '未安装' | '需要登录' | '权限不足' | '调用失败' {
  if (/未找到|not installed/i.test(message)) return '未安装';
  if (/未登录|登录已失效|not logged in|unauthorized/i.test(message))
    return '需要登录';
  if (/权限|额度|quota|permission|forbidden/i.test(message)) return '权限不足';
  return '调用失败';
}

function normalizedPath(target: string): string {
  const resolved = path.resolve(target);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

async function projectPathIdentity(target: string): Promise<{
  resolvedPath: string;
  realPath?: string;
  pathKey: string;
}> {
  const resolvedPath = path.resolve(target);
  try {
    const realPath = await realpath(resolvedPath);
    return { resolvedPath, realPath, pathKey: normalizedPath(realPath) };
  } catch {
    return { resolvedPath, pathKey: normalizedPath(resolvedPath) };
  }
}

async function writeFileExclusive(
  directory: string,
  fileName: string,
  content: string | Uint8Array,
): Promise<{ filePath: string; fileName: string }> {
  const extension = path.extname(fileName);
  const base = path.basename(fileName, extension);
  for (let index = 1; index <= 1000; index += 1) {
    const candidateName =
      index === 1
        ? fileName
        : `${base}_${String(index).padStart(2, '0')}${extension}`;
    const candidate = path.join(directory, candidateName);
    try {
      await writeFile(candidate, content, { flag: 'wx' });
      return { filePath: candidate, fileName: candidateName };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    }
  }
  throw new Error('同名文件过多，请更换保存目录或文件名');
}

function mapLegacyStatus(value?: string): Task['status'] {
  if (!value) return '待执行';
  const matched = taskStatuses.find(
    (status) => status === value || value.includes(status),
  );
  return matched || '待执行';
}

function legacyTargetFingerprint(task: Task): string {
  return fingerprint({
    title: task.title,
    body: task.body,
    acceptance: task.acceptance,
    dependencies: task.dependencies,
    status: task.status,
    verification: task.verification,
    copiedAt: task.copiedAt,
    sourceNumber: task.sourceNumber,
    sourceSerial: task.sourceSerial,
    createdAt: task.createdAt,
  });
}

function legacyTaskTarget(
  workspace: Workspace,
  projectId: string,
  groupId: string,
  source: LegacyTask,
): { occurrence?: Workspace['sourceOccurrences'][number]; target?: Task } {
  const projectConversationIds = new Set(
    workspace.conversations
      .filter((item) => item.projectId === projectId)
      .map((item) => item.id),
  );
  const occurrence = workspace.sourceOccurrences.find(
    (item) =>
      projectConversationIds.has(item.conversationId) &&
      item.legacyGroupId === groupId &&
      item.legacyTaskId === source.id,
  );
  if (occurrence) {
    const linked = workspace.tasks.find((task) =>
      task.sourceOccurrenceIds.includes(occurrence.id),
    );
    const contentMatches = workspace.tasks.filter(
      (task) =>
        task.conversationId === occurrence.conversationId &&
        task.title === source.title &&
        task.body === source.body,
    );
    const timeMatches = workspace.tasks.filter(
      (task) =>
        task.conversationId === occurrence.conversationId &&
        task.createdAt === occurrence.importedAt,
    );
    return {
      occurrence,
      target:
        linked ||
        (contentMatches.length === 1 ? contentMatches[0] : undefined) ||
        (timeMatches.length === 1 ? timeMatches[0] : undefined),
    };
  }
  const oldConversation = workspace.conversations.find(
    (item) =>
      item.projectId === projectId &&
      item.sourceConversationId === `legacy-${projectId}`,
  );
  const adoptable = oldConversation
    ? workspace.sourceOccurrences.find(
        (item) =>
          item.conversationId === oldConversation.id &&
          item.sourceRecordId === source.id &&
          !item.legacyTaskId,
      )
    : undefined;
  let adoptedTarget: Task | undefined;
  if (adoptable) {
    const candidates = workspace.tasks.filter(
      (task) => task.conversationId === adoptable.conversationId,
    );
    adoptedTarget =
      candidates.find(
        (task) =>
          task.title === source.title &&
          task.body === source.body &&
          task.createdAt === adoptable.importedAt,
      ) ||
      (candidates.filter((task) => task.createdAt === adoptable.importedAt)
        .length === 1
        ? candidates.find((task) => task.createdAt === adoptable.importedAt)
        : undefined);
  }
  return { occurrence: adoptable, target: adoptedTarget };
}

function emptyLegacyResult(timestamp: string): LegacyImportResult {
  return {
    importedAt: timestamp,
    importedGroups: 0,
    importedTasks: 0,
    alreadyImportedTasks: 0,
    updatedCopyStates: 0,
    renamedGroups: 0,
    adoptedLegacyTasks: 0,
    conflicts: [],
    unmappableCount: 0,
    warnings: [],
    preservedCopiedCount: 0,
    preservedCreationTimeCount: 0,
    preservedNumberCount: 0,
  };
}

export interface AppServiceOptions {
  acceptance?: AcceptanceIsolation;
  workspaceLocations?: WorkspaceLocationManager;
  projectFiles?: ProjectFileStore;
  codexSource?: SyncAdapter;
  analyzer?: (
    input: AnalysisInput,
    options: AnalysisRunOptions,
  ) => Promise<AnalysisOutput>;
  analysisTimeoutMs?: number;
  onWorkspaceLoaded?: (workspace: Workspace) => void;
}

interface ProjectSyncPreparation {
  projectId: string;
  projectPath: string;
  pathAvailable: boolean;
  codexConnected: boolean;
  inspection?: ProjectRulesInspection;
  files?: ProjectFilesReadResult;
  toolChecks?: Array<{ tool: AiTool; result: ToolSetupCheckResult }>;
  adapterResult?: Awaited<ReturnType<SyncAdapter['fetch']>>;
  sentRecordIds: string[];
  failedOutbox: Array<{ recordId: string; error: string }>;
  writtenDirectoryName?: string;
  errors: string[];
  successfulStages: number;
}

function sourceExclusion(
  workspace: Workspace,
  projectId: string,
  conversationId: string,
  sourceRecordId: string,
): SourceExclusion | undefined {
  return workspace.sourceExclusions?.find(
    (item) =>
      item.projectId === projectId &&
      item.conversationId === conversationId &&
      item.sourceRecordId === sourceRecordId,
  );
}

function cleanupSourceConversations(
  workspace: Workspace,
  projectId: string,
  sourceConversations: Conversation[] = [],
): Conversation[] {
  const conversations = new Map(
    sourceConversations.map((conversation) => [
      `${conversation.sourceTool}\u0000${conversation.sourceConversationId}`,
      { ...conversation, projectId },
    ]),
  );
  for (const conversation of workspace.conversations) {
    if (
      conversation.projectId !== projectId ||
      conversation.sourceType === 'manual'
    )
      continue;
    const key = `${conversation.sourceTool}\u0000${conversation.sourceConversationId}`;
    if (!conversations.has(key) || conversation.sourceMessages?.length)
      conversations.set(key, structuredClone(conversation));
  }
  return [...conversations.values()];
}

function cleanupRecordingStart(
  project: Project,
  conversations: Conversation[],
  timestamp: string,
): ProjectRecordingStart {
  const draft = structuredClone(project);
  draft.recordingStart = structuredClone(
    project.recordingStart || { startedAt: timestamp, sources: [] },
  );
  mergeRecordingBaseline(draft, conversations, timestamp);
  return draft.recordingStart;
}

function refreshImportCleanupProposal(
  workspace: Workspace,
  projectId: string,
  sourceConversations: Conversation[] = [],
  timestamp = nowIso(),
  existingId?: string,
  recordingStart?: ProjectRecordingStart,
): void {
  const entries: NonNullable<Proposal['cleanup']>['entries'] = [];
  const protectedTasks: NonNullable<Proposal['cleanup']>['protected'] = [];
  const project = workspace.projects.find((item) => item.id === projectId);
  if (!project) throw new Error('项目不存在');
  const existing = workspace.proposals.find(
    (proposal) =>
      proposal.projectId === projectId &&
      proposal.type === '误导入整理' &&
      (existingId
        ? proposal.id === existingId
        : ['待审批', '暂缓'].includes(proposal.status)),
  );
  workspace.proposals.forEach((proposal) => {
    if (
      proposal.projectId === projectId &&
      proposal.type === '误导入整理' &&
      proposal.id !== existing?.id &&
      ['待审批', '暂缓'].includes(proposal.status)
    )
      proposal.status = '已过期';
  });
  for (const task of workspace.tasks) {
    if (task.projectId !== projectId || task.archived) continue;
    const conversation = workspace.conversations.find(
      (item) => item.id === task.conversationId,
    );
    if (!conversation || conversation.sourceType === 'manual') {
      protectedTasks.push({
        taskId: task.id,
        title: task.title,
        reasons: ['手动维护任务'],
      });
      continue;
    }
    if (conversation.sourceType !== 'adapter') continue;
    if (
      project.recordingStart &&
      isTaskAfterRecordingStart(project, conversation, task)
    )
      continue;
    const occurrence = workspace.sourceOccurrences.find(
      (item) =>
        item.conversationId === task.conversationId &&
        (task.sourceOccurrenceIds.includes(item.id) ||
          (task.sourceRecordId && item.sourceRecordId === task.sourceRecordId)),
    );
    const sourceRecordId =
      occurrence?.sourceRecordId || task.sourceRecordId || task.sourceMessageId;
    const sourceFingerprint =
      occurrence?.sourceFingerprint ||
      task.sourceContentFingerprint ||
      fingerprint(task.body);
    if (!sourceRecordId) {
      protectedTasks.push({
        taskId: task.id,
        title: task.title,
        reasons: ['来源记录不完整'],
      });
      continue;
    }
    const reasons = importCleanupProtectionReasons(workspace, task);
    if (reasons.length) {
      protectedTasks.push({ taskId: task.id, title: task.title, reasons });
      continue;
    }
    entries.push({
      taskId: task.id,
      conversationId: task.conversationId,
      sourceRecordId,
      sourceFingerprint,
    });
  }
  if (!entries.length && !protectedTasks.length) {
    if (existing) existing.status = '已过期';
    return;
  }
  const signature = fingerprint({
    entries,
    protected: protectedTasks.map((item) => [item.taskId, item.reasons]),
  });
  const sourceVersions = Object.fromEntries(
    entries.map((entry) => {
      const task = workspace.tasks.find((item) => item.id === entry.taskId)!;
      return [task.id, currentVersion(task)];
    }),
  );
  const reason = entries.length
    ? '将接入前的自动历史任务移出正式范围，并从当前时刻开始记录。手动维护和已有交付事实默认保留。'
    : '没有可整理的历史任务；已有复制、导出、回执或人工变更记录全部保留。';
  const impact = entries.length
    ? `确认后 ${entries.length} 项移出正式列表，可随时恢复；${protectedTasks.length} 项保留。`
    : '没有可整理项，现有任务保持不变。';
  const diff = entries.length
    ? entries
        .map(
          (entry) =>
            workspace.tasks.find((task) => task.id === entry.taskId)?.title ||
            entry.taskId,
        )
        .join('\n')
    : protectedTasks
        .map((item) => `${item.title}：${item.reasons.join('、')}`)
        .join('\n');
  if (existing) {
    existing.cleanup = {
      signature,
      entries,
      protected: protectedTasks,
      recordingStart,
    };
    existing.title = `历史任务整理 · ${entries.length} 项`;
    existing.sourceTaskIds = entries.map((item) => item.taskId);
    existing.sourceVersions = sourceVersions;
    existing.reason = reason;
    existing.impact = impact;
    existing.diff = diff;
    existing.evidence = entries.map(
      (entry) =>
        workspace.tasks.find((task) => task.id === entry.taskId)?.title ||
        entry.taskId,
    );
    existing.updatedAt = timestamp;
    existing.status = entries.length ? '待审批' : '已过期';
    return;
  }
  if (!entries.length) return;
  workspace.proposals.push({
    id: `cleanup_${signature.slice(0, 24)}_${Date.parse(timestamp)}`,
    projectId,
    type: '误导入整理',
    title: `历史任务整理 · ${entries.length} 项`,
    reason,
    evidence: entries.map(
      (entry) =>
        workspace.tasks.find((task) => task.id === entry.taskId)?.title ||
        entry.taskId,
    ),
    impact,
    diff,
    sourceTaskIds: entries.map((item) => item.taskId),
    sourceVersions,
    requirementIds: [],
    featureModuleIds: [],
    cleanup: { signature, entries, protected: protectedTasks, recordingStart },
    status: '待审批',
    isDemo: workspace.kind === 'demo',
    createdAt: timestamp,
    updatedAt: timestamp,
  });
}

function taskSpecRecord(task: Task): ProjectProtocolRecord {
  const identity = taskDeliveryIdentity(task);
  return {
    protocol: PROJECT_PROTOCOL_NAME,
    version: 1,
    id: `spec_${task.id}_v${identity.taskVersion}`,
    projectId: task.projectId,
    sourceTool: '手动导入',
    createdAt: task.versions.at(-1)?.createdAt || task.createdAt,
    contentVersion: 1,
    status: '已提交',
    kind: 'task-spec',
    taskId: task.id,
    taskVersion: identity.taskVersion,
    contentFingerprint: identity.contentFingerprint,
    conversationId: task.conversationId,
    title: task.title,
    content: taskSpecContent(task),
  };
}

export class AppService {
  private readonly syncInFlight = new Map<string, Promise<Workspace>>();
  private readonly removingProjects = new Set<string>();
  private projectRegistrationQueue: Promise<unknown> = Promise.resolve();
  private projectExportQueue: Promise<unknown> = Promise.resolve();
  private readonly unrecordedExports = new Map<
    string,
    {
      result: ExportPlanFileResult;
      group: ExportPlanGroup;
      content: string;
    }
  >();
  private readonly analysisInFlight = new Map<string, Promise<void>>();
  private readonly analysisControllers = new Map<string, AbortController>();
  private readonly analysisTimers = new Map<string, NodeJS.Timeout>();
  private readonly workspaceListeners = new Set<
    (event: WorkspaceChangeEvent) => void
  >();
  private readonly projectFiles: ProjectFileStore;
  private readonly codexSource: SyncAdapter;
  private readonly analyzer: (
    input: AnalysisInput,
    options: AnalysisRunOptions,
  ) => Promise<AnalysisOutput>;
  private readonly analysisTimeoutMs: number;
  private readonly locationManager?: WorkspaceLocationManager;
  private readonly acceptance?: AcceptanceIsolation;
  private readonly onWorkspaceLoaded?: (workspace: Workspace) => void;
  private workspaceSwitch: Promise<unknown> = Promise.resolve();
  private workspaceSwitchInProgress = false;

  constructor(
    private readonly store: WorkspaceStore,
    options: AppServiceOptions = {},
  ) {
    this.projectFiles = options.projectFiles || new ProjectFileStore();
    this.codexSource = options.codexSource || new CodexSyncAdapter();
    this.analyzer = options.analyzer || runIncrementalAnalysis;
    this.analysisTimeoutMs = options.analysisTimeoutMs || 120_000;
    this.locationManager = options.workspaceLocations;
    this.acceptance = options.acceptance;
    this.onWorkspaceLoaded = options.onWorkspaceLoaded;
  }

  onWorkspaceChanged(
    listener: (event: WorkspaceChangeEvent) => void,
  ): () => void {
    this.workspaceListeners.add(listener);
    return () => this.workspaceListeners.delete(listener);
  }

  private emitWorkspace(workspace: Workspace, status?: string): void {
    const event = {
      kind: workspace.kind,
      workspace: structuredClone(workspace),
      status,
    };
    for (const listener of this.workspaceListeners) listener(event);
  }

  async load(kind: WorkspaceKind): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      await this.workspaceSwitch.catch(() => undefined);
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      if (workspace.kind !== kind) throw new Error('工作区类型不匹配');
      this.onWorkspaceLoaded?.(workspace);
      return workspace;
    });
  }

  async workspaceLocations(): Promise<ApiResult<WorkspaceLocations>> {
    return guarded(async () => {
      if (!this.locationManager)
        throw new Error('当前运行模式不支持切换工作区');
      return this.locationManager.list();
    });
  }

  async selectWorkspace(
    directory: string,
    mode: 'existing' | 'blank',
  ): Promise<ApiResult<Workspace>> {
    if (this.workspaceSwitchInProgress)
      return fail(new Error('工作区切换正在进行，请稍后重试'));
    if (mode !== 'existing' && mode !== 'blank')
      return fail(new Error('无效的工作区选择方式'));
    const operation = this.workspaceSwitch
      .catch(() => undefined)
      .then(async () => {
        if (!this.locationManager)
          throw new Error('当前运行模式不支持切换工作区');
        this.workspaceSwitchInProgress = true;
        try {
          await Promise.all([
            ...[...this.syncInFlight.values()].map((task) =>
              task.catch(() => undefined),
            ),
            ...[...this.analysisInFlight.values()].map((task) =>
              task.catch(() => undefined),
            ),
          ]);
          const previousDirectory = this.store.currentDirectory;
          const target = await this.locationManager.select(directory, mode);
          const workspace = await this.store.rebind(target, 'real');
          if (workspace.kind !== 'real')
            throw new Error('所选工作区类型不匹配');
          try {
            await this.locationManager.recordSelection(target);
          } catch (error) {
            await this.store.rebind(previousDirectory, 'real');
            throw new Error(
              `工作区已切回原目录，但保存选择失败：${error instanceof Error ? error.message : String(error)}`,
            );
          }
          this.emitWorkspace(workspace, '工作区已明确切换，尚未执行同步');
          return workspace;
        } finally {
          this.workspaceSwitchInProgress = false;
        }
      });
    this.workspaceSwitch = operation;
    return guarded(() => operation);
  }

  async inspectProjectIdentity(
    kind: WorkspaceKind,
    target: string,
  ): Promise<ApiResult<ProjectIdentityInspection>> {
    return guarded(async () => {
      const requestedPath = target.trim();
      if (!requestedPath) throw new Error('请选择项目文件夹');
      const pathInfo = await projectPathIdentity(requestedPath);
      const accessible = await pathExists(pathInfo.resolvedPath);
      const protocols =
        kind === 'real' && accessible
          ? await this.projectFiles.inspectIdentities(pathInfo.resolvedPath)
          : [];
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const projectPaths = await Promise.all(
        workspace.projects.map(async (project) => ({
          project,
          pathKey: (await projectPathIdentity(project.path)).pathKey,
        })),
      );
      const pathMatches = projectPaths.filter(
        (item) => item.pathKey === pathInfo.pathKey,
      );
      const activePathMatch = pathMatches.find(
        (item) => item.project.accessStatus !== '已移除',
      );
      const removedPathMatch = pathMatches.find(
        (item) => item.project.accessStatus === '已移除',
      );
      const validSources = protocols.filter(
        (source) => source.status === 'valid' && source.projectId,
      );
      const invalidSources = protocols.filter(
        (source) => source.status === 'invalid',
      );
      const validIds = new Set(validSources.map((source) => source.projectId!));
      const projectId =
        validIds.size === 1 ? validSources[0].projectId : undefined;
      const activeIdentityOwner = projectId
        ? workspace.projects.find(
            (item) => item.id === projectId && item.accessStatus !== '已移除',
          )
        : undefined;
      const removedIdentityOwner = projectId
        ? workspace.projects.find(
            (item) => item.id === projectId && item.accessStatus === '已移除',
          )
        : undefined;

      let relation: ProjectIdentityInspection['relation'] = 'new';
      let project: Project | undefined;
      let message = '没有登记或协议身份，可作为新项目添加';
      if (!accessible) {
        relation = 'unreadable';
        project = activePathMatch?.project || removedPathMatch?.project;
        message = '目录不存在或不可访问，已有登记仍保留';
      } else if (invalidSources.length || validIds.size > 1) {
        relation = 'conflict';
        project = activePathMatch?.project || removedPathMatch?.project;
        message = '项目关联信息不一致，请先核对协议索引';
      } else if (activePathMatch) {
        project = activePathMatch.project;
        relation =
          projectId && project.id !== projectId ? 'conflict' : 'same-path';
        message =
          relation === 'conflict'
            ? '目录已有登记，但协议身份与登记不一致'
            : '这个项目已添加，可直接打开';
      } else if (removedPathMatch) {
        project = removedPathMatch.project;
        relation =
          projectId && project.id !== projectId ? 'conflict' : 'removed';
        message =
          relation === 'conflict'
            ? '目录曾登记为其他项目，请先核对关联'
            : '这个项目曾移除，可恢复原身份和记录';
      } else if (activeIdentityOwner) {
        project = activeIdentityOwner;
        relation = 'identity-elsewhere';
        message = '同一项目身份已登记到其他位置，请选择搬迁或独立副本';
      } else if (removedIdentityOwner) {
        project = removedIdentityOwner;
        relation = 'removed';
        message = '这个项目曾移除，可恢复原身份和记录';
      } else if (projectId) {
        relation = 'protocol-only';
        message = '目录已有有效项目身份，可接回原项目';
      }

      return {
        requestedPath,
        resolvedPath: pathInfo.resolvedPath,
        realPath: pathInfo.realPath,
        pathKey: pathInfo.pathKey,
        accessible,
        protocols,
        projectId,
        relation,
        project,
        message,
      };
    });
  }

  private async serializeProjectRegistration<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.projectRegistrationQueue;
    let release: () => void = () => undefined;
    this.projectRegistrationQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  private async serializeProjectExport<T>(
    operation: () => Promise<T>,
  ): Promise<T> {
    const previous = this.projectExportQueue;
    let release: () => void = () => undefined;
    this.projectExportQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previous;
    try {
      return await operation();
    } finally {
      release();
    }
  }

  async addProject(
    kind: WorkspaceKind,
    input: AddProjectInput,
  ): Promise<ApiResult<AddProjectResult>> {
    return guarded(() =>
      this.serializeProjectRegistration(async () => {
        const parsed = addProjectSchema.parse(input);
        this.acceptance?.assertProjectPath(parsed.path);
        const inspected = await this.inspectProjectIdentity(kind, parsed.path);
        if (!inspected.ok || !inspected.data)
          throw new Error(inspected.error || '暂时无法检查项目关联');
        const identity = inspected.data;
        if (!identity.accessible) throw new Error('所选目录不存在或不可访问');
        if (identity.relation === 'conflict')
          throw new Error(
            `项目关联信息不一致。${identity.message}，请检查项目关联后再添加。`,
          );
        if (identity.relation === 'identity-elsewhere')
          throw new Error(
            '同一项目身份已登记到其他位置，请选择“原项目的新位置”或“独立的新项目”。',
          );
        if (identity.relation === 'same-path' && identity.project) {
          const workspace = await this.store.update(kind, (current) => {
            current.currentProjectId = identity.project!.id;
          });
          const project = workspace.projects.find(
            (item) => item.id === identity.project!.id,
          )!;
          return {
            action: 'opened' as const,
            message: '这个项目已添加，已为你打开。',
            identity: { ...identity, project },
            workspace,
            project,
            setupRequests: [],
          };
        }

        const legacy = parsed.importLegacy
          ? await previewLegacy(identity.resolvedPath)
          : undefined;
        const tools = [...new Set(parsed.tools || [])];
        const protocolSource = identity.protocols.find(
          (source) => source.status === 'valid' && source.projectId,
        );
        const protocolIdentity =
          kind === 'real' && protocolSource && identity.projectId
            ? {
                directory: protocolSource.directoryName,
                projectId: identity.projectId,
              }
            : undefined;
        const action: AddProjectResult['action'] =
          identity.relation === 'removed'
            ? 'restored'
            : protocolIdentity
              ? 'adopted'
              : 'created';
        let workspace = await this.store.update(kind, (current) => {
          const removed =
            identity.relation === 'removed'
              ? current.projects.find(
                  (item) => item.id === identity.project?.id,
                )
              : undefined;
          const identityOwner = protocolIdentity?.projectId
            ? current.projects.find(
                (item) =>
                  item.id !== removed?.id &&
                  item.accessStatus !== '已移除' &&
                  item.id === protocolIdentity.projectId,
              )
            : undefined;
          if (identityOwner)
            throw new Error(`该协议身份已登记为项目“${identityOwner.name}”`);
          const id =
            removed?.id || protocolIdentity?.projectId || makeId('project');
          const timestamp = nowIso();
          const project: Project = removed || {
            id,
            name: parsed.name.trim(),
            path: identity.resolvedPath,
            accessStatus: '已登记',
            source: parsed.importLegacy ? 'legacy' : 'manual',
            createdAt: timestamp,
            recordingStart: { startedAt: timestamp, sources: [] },
            collaboration: initialCollaboration(),
            toolSetups: tools.map(initialToolSetup),
            protocolDirectory: protocolIdentity?.directory,
            deployment: {
              projectRegistration: '完成',
              rules: '未接入',
              tools: '未接入',
              firstSync: '未同步',
            },
          };
          if (removed) {
            project.name = parsed.name.trim();
            project.path = identity.resolvedPath;
            project.accessStatus = '已登记';
            project.protocolDirectory =
              protocolIdentity?.directory || project.protocolDirectory;
            const setups = new Map(
              (project.toolSetups || []).map((setup) => [setup.tool, setup]),
            );
            for (const tool of tools) {
              if (!setups.has(tool)) setups.set(tool, initialToolSetup(tool));
            }
            project.toolSetups = [...setups.values()];
          } else {
            current.projects.push(project);
          }
          current.currentProjectId = project.id;
          current.operationLogs.push({
            id: makeId('log'),
            projectId: project.id,
            type: '项目登记',
            targetId: project.id,
            summary:
              action === 'restored'
                ? `恢复项目 ${project.name}`
                : action === 'adopted'
                  ? `接回项目 ${project.name}`
                  : `登记项目 ${project.name}`,
            createdAt: timestamp,
          });
          if (legacy)
            this.importLegacyInto(current, project.id, timestamp, legacy);
        });
        const projectId = workspace.currentProjectId;
        if (!projectId) throw new Error('项目登记失败');
        if (kind === 'real')
          workspace = await this.captureRecordingBaseline(kind, projectId);
        let setupError: string | undefined;
        if (kind === 'real') {
          try {
            const project = workspace.projects.find(
              (item) => item.id === projectId,
            );
            if (!project) throw new Error('项目不存在');
            const protocolDirectory =
              project.protocolDirectory || '.project-task-manager';
            await installProjectRules(
              project.path,
              project.id,
              protocolDirectory,
              tools,
            );
            const inspection = await inspectProjectRules(
              project.path,
              project.id,
              protocolDirectory,
              tools,
            );
            workspace = await this.store.update(kind, (current) => {
              const target = current.projects.find(
                (item) => item.id === projectId,
              );
              if (!target) return;
              target.protocolDirectory = protocolDirectory;
              target.collaboration = {
                status: inspection.ready ? '基础准备完成' : '需要修复',
                rulesVersion: PROJECT_RULES_VERSION,
                checkedAt: nowIso(),
                evidence: inspection.evidence,
                error: inspection.missing.join('；') || undefined,
              };
              target.deployment.rules = inspection.ready ? '已接入' : '未接入';
            });
          } catch (error) {
            setupError = error instanceof Error ? error.message : String(error);
            workspace = await this.store.update(kind, (current) => {
              const target = current.projects.find(
                (item) => item.id === projectId,
              );
              if (target) {
                target.collaboration = {
                  ...initialCollaboration(),
                  status: '需要修复',
                  checkedAt: nowIso(),
                  error: setupError,
                };
              }
            });
          }
        }
        const setupRequests: ToolSetupRequest[] = [];
        const syncResult = await this.sync(kind, projectId, 'manual');
        if (syncResult.ok && syncResult.data) workspace = syncResult.data;
        const project = workspace.projects.find(
          (item) => item.id === projectId,
        );
        if (!project) throw new Error('项目不存在');
        const messages: Record<AddProjectResult['action'], string> = {
          created: '项目已添加。',
          opened: '这个项目已添加，已为你打开。',
          restored: '项目已恢复，原身份和记录边界保持不变。',
          adopted: '已接回目录中的原项目身份。',
        };
        return {
          action,
          message: messages[action],
          identity: { ...identity, project },
          workspace,
          project,
          setupRequests,
          setupError,
        };
      }),
    );
  }

  async resolveProjectIdentity(
    kind: WorkspaceKind,
    input: ProjectIdentityResolutionInput,
  ): Promise<ApiResult<ProjectIdentityResolutionResult>> {
    return guarded(() =>
      this.serializeProjectRegistration(async () => {
        const parsed = projectIdentityResolutionSchema.parse(input);
        if (kind !== 'real')
          throw new Error('演示工作区不处理真实项目身份搬迁或副本');
        const inspected = await this.inspectProjectIdentity(kind, parsed.path);
        if (!inspected.ok || !inspected.data)
          throw new Error(inspected.error || '暂时无法检查项目关联');
        const identity = inspected.data;
        if (!identity.accessible || identity.relation !== 'identity-elsewhere')
          throw new Error('当前目录不是已登记项目的新位置，未做任何修改');
        if (!identity.project || identity.project.id !== parsed.projectId)
          throw new Error('项目身份已变化，请重新检查');
        const workspaceBefore = await this.store.load(kind);
        const owner = workspaceBefore.projects.find(
          (item) =>
            item.id === parsed.projectId && item.accessStatus !== '已移除',
        );
        if (!owner) throw new Error('原项目不存在或已移除');
        const originalPath = await projectPathIdentity(owner.path);
        if (originalPath.pathKey === identity.pathKey)
          throw new Error('所选目录与原项目是同一实际目录');
        const tools = [...new Set(parsed.tools || [])];
        const backupPaths = [await this.store.backup(kind)];
        const finalInspection = await this.inspectProjectIdentity(
          kind,
          parsed.path,
        );
        if (!finalInspection.ok || !finalInspection.data)
          throw new Error('最终写入前无法再次确认项目身份');
        if (
          !finalInspection.data.accessible ||
          finalInspection.data.relation !== 'identity-elsewhere' ||
          finalInspection.data.project?.id !== owner.id ||
          finalInspection.data.pathKey !== identity.pathKey
        )
          throw new Error('最终写入前发现项目关联变化，已停止；备份仍保留');
        const stamp = new Date().toISOString().replace(/[-:.]/g, '');
        let projectId = owner.id;
        if (parsed.choice === 'copy') {
          projectId = makeId('project');
          backupPaths.push(
            ...(await this.projectFiles.initializeIndependentCopy(
              identity.resolvedPath,
              projectId,
            )),
          );
        } else {
          for (const directoryName of [
            '.project-task-manager',
            '.codex-task-manager',
          ]) {
            const source = path.join(identity.resolvedPath, directoryName);
            if (!(await pathExists(source))) continue;
            const backup = `${source}.move-backup-${stamp}`;
            await cp(source, backup, {
              recursive: true,
              force: false,
              errorOnExist: true,
            });
            backupPaths.push(backup);
          }
          const moveInspection = await this.inspectProjectIdentity(
            kind,
            parsed.path,
          );
          if (
            !moveInspection.ok ||
            !moveInspection.data?.accessible ||
            moveInspection.data.relation !== 'identity-elsewhere' ||
            moveInspection.data.project?.id !== owner.id
          )
            throw new Error('最终写入前发现项目关联变化，已停止；备份仍保留');
        }
        const protocolSource = finalInspection.data.protocols.find(
          (source) =>
            source.status === 'valid' && source.projectId === projectId,
        );
        const timestamp = nowIso();
        let workspace = await this.store.update(kind, (current) => {
          if (parsed.choice === 'move') {
            const project = current.projects.find(
              (item) => item.id === owner.id && item.accessStatus !== '已移除',
            );
            if (!project) throw new Error('原项目已变化，请重新检查');
            project.name = parsed.name.trim();
            project.path = identity.resolvedPath;
            project.accessStatus = '已登记';
            project.protocolDirectory = protocolSource?.directoryName;
            const setups = new Map(
              (project.toolSetups || []).map((setup) => [setup.tool, setup]),
            );
            for (const tool of tools) {
              if (!setups.has(tool)) setups.set(tool, initialToolSetup(tool));
            }
            project.toolSetups = [...setups.values()];
          } else {
            const duplicatePath = current.projects.find(
              (item) =>
                item.accessStatus !== '已移除' &&
                normalizedPath(item.path) === identity.pathKey,
            );
            if (duplicatePath)
              throw new Error('该实际目录已有其他活跃项目，未创建副本');
            current.projects.push({
              id: projectId,
              name: parsed.name.trim(),
              path: identity.resolvedPath,
              accessStatus: '已登记',
              source: 'manual',
              createdAt: timestamp,
              recordingStart: { startedAt: timestamp, sources: [] },
              collaboration: initialCollaboration(),
              toolSetups: tools.map(initialToolSetup),
              protocolDirectory: protocolSource?.directoryName,
              deployment: {
                projectRegistration: '完成',
                rules: '未接入',
                tools: '未接入',
                firstSync: '未同步',
              },
            });
          }
          current.currentProjectId = projectId;
          current.operationLogs.push({
            id: makeId('log'),
            projectId,
            type: '项目登记',
            targetId: projectId,
            summary:
              parsed.choice === 'move'
                ? `更新项目位置 ${parsed.name.trim()}`
                : `创建独立副本 ${parsed.name.trim()}`,
            createdAt: timestamp,
          });
        });
        if (parsed.choice === 'copy')
          workspace = await this.captureRecordingBaseline(kind, projectId);
        let setupError: string | undefined;
        try {
          const project = workspace.projects.find(
            (item) => item.id === projectId,
          );
          if (!project) throw new Error('项目不存在');
          const protocolDirectory =
            project.protocolDirectory || '.project-task-manager';
          await installProjectRules(
            project.path,
            project.id,
            protocolDirectory,
            tools,
          );
          const inspection = await inspectProjectRules(
            project.path,
            project.id,
            protocolDirectory,
            tools,
          );
          workspace = await this.store.update(kind, (current) => {
            const target = current.projects.find(
              (item) => item.id === projectId,
            );
            if (!target) return;
            target.protocolDirectory = protocolDirectory;
            target.collaboration = {
              status: inspection.ready ? '基础准备完成' : '需要修复',
              rulesVersion: PROJECT_RULES_VERSION,
              checkedAt: nowIso(),
              evidence: inspection.evidence,
              error: inspection.missing.join('；') || undefined,
            };
            target.deployment.rules = inspection.ready ? '已接入' : '未接入';
          });
        } catch (error) {
          setupError = error instanceof Error ? error.message : String(error);
          workspace = await this.store.update(kind, (current) => {
            const target = current.projects.find(
              (item) => item.id === projectId,
            );
            if (target)
              target.collaboration = {
                ...initialCollaboration(),
                status: '需要修复',
                checkedAt: nowIso(),
                error: setupError,
              };
          });
        }
        const syncResult = await this.sync(kind, projectId, 'manual');
        if (syncResult.ok && syncResult.data) workspace = syncResult.data;
        const project = workspace.projects.find(
          (item) => item.id === projectId,
        );
        if (!project) throw new Error('项目不存在');
        return {
          action: parsed.choice === 'move' ? 'moved' : 'copied',
          message:
            parsed.choice === 'move'
              ? '项目已切换到新位置，原身份和历史记录保持不变。'
              : '独立副本已创建，使用新身份和新的记录起点。',
          backupPaths,
          workspace,
          project,
          setupError,
        };
      }),
    );
  }

  private async captureRecordingBaseline(
    kind: WorkspaceKind,
    projectId: string,
  ): Promise<Workspace> {
    const workspace = await this.store.load(kind);
    this.acceptance?.assertWorkspace(workspace);
    try {
      const result = await this.codexSource.fetch(workspace, projectId);
      return await this.store.update(kind, (current) => {
        const project = current.projects.find((item) => item.id === projectId);
        if (project)
          mergeRecordingBaseline(project, result.conversations, nowIso());
      });
    } catch {
      return workspace;
    }
  }

  private classifyLegacyPreview(
    workspace: Workspace,
    projectId: string,
    sourcePreview: LegacyPreview,
  ): LegacyPreview {
    const preview = structuredClone(sourcePreview);
    preview.counts.add = 0;
    preview.counts.alreadyImported = 0;
    preview.counts.conflict = 0;
    for (const group of preview.groups) {
      for (const source of group.tasks) {
        const { occurrence, target } = legacyTaskTarget(
          workspace,
          projectId,
          group.id,
          source,
        );
        if (!occurrence && !target) source.importStatus = 'add';
        else if (!occurrence || !target) source.importStatus = 'conflict';
        else {
          const sourceChanged =
            Boolean(occurrence.sourceFingerprint) &&
            occurrence.sourceFingerprint !== source.sourceFingerprint;
          const contentChanged = Boolean(
            occurrence.sourceContentFingerprint &&
            occurrence.sourceContentFingerprint !==
              legacyContentFingerprint(source),
          );
          const targetChanged = Boolean(
            target.legacyImport &&
            target.legacyImport.targetFingerprint !==
              legacyTargetFingerprint(target),
          );
          source.importStatus =
            sourceChanged && (contentChanged || targetChanged)
              ? 'conflict'
              : 'already-imported';
        }
        if (source.importStatus === 'add') preview.counts.add += 1;
        if (source.importStatus === 'already-imported')
          preview.counts.alreadyImported += 1;
        if (source.importStatus === 'conflict') preview.counts.conflict += 1;
      }
    }
    return preview;
  }

  private importLegacyInto(
    workspace: Workspace,
    projectId: string,
    timestamp: string,
    sourcePreview: LegacyPreview,
  ): LegacyImportResult {
    const project = workspace.projects.find((item) => item.id === projectId);
    if (!project) throw new Error('项目不存在');
    const preview = this.classifyLegacyPreview(
      workspace,
      projectId,
      sourcePreview,
    );
    const result = emptyLegacyResult(timestamp);
    result.warnings.push(...preview.warnings);
    result.unmappableCount = preview.unmappableRecords.length;
    const previousPreview = project.legacyInstallation;
    const currentGroupIds = new Set(preview.groups.map((group) => group.id));
    const currentTaskKeys = new Set(
      preview.tasks.map((task) => `${task.groupId}\u0000${task.id}`),
    );
    for (const group of previousPreview?.groups || []) {
      if (!currentGroupIds.has(group.id))
        result.warnings.push(
          `来源分组“${group.name}”已不在当前 board.json，本地记录保留待核查`,
        );
      for (const task of group.tasks) {
        if (!currentTaskKeys.has(`${group.id}\u0000${task.id}`))
          result.warnings.push(
            `来源任务“${task.title}”已不在当前 board.json，本地记录保留待核查`,
          );
      }
    }
    project.legacyInstallation = preview;
    if (!['parsed', 'no-tasks'].includes(preview.boardStatus)) {
      preview.importResult = result;
      return result;
    }
    for (const group of preview.groups) {
      let conversation = workspace.conversations.find(
        (item) =>
          item.projectId === projectId &&
          (item.legacyGroupId === group.id ||
            item.sourceConversationId === group.id),
      );
      const sourceTool =
        group.kind === 'manual'
          ? '手动导入'
          : group.kind === 'session'
            ? 'Codex'
            : '其他';
      if (!conversation) {
        conversation = {
          id: makeId('conv'),
          projectId,
          sourceTool,
          sourceConversationId: group.id,
          title: group.name,
          syncedAt: timestamp,
          sourceType: group.kind === 'manual' ? 'manual' : 'adapter',
          syncStatus: '已同步',
          legacyGroupId: group.id,
          legacyGroupName: group.name,
          legacySourceConfidence: group.sourceConfidence,
        };
        workspace.conversations.push(conversation);
        result.importedGroups += 1;
      } else {
        const previousSourceName = conversation.legacyGroupName;
        if (previousSourceName !== group.name) {
          if (
            !previousSourceName ||
            conversation.title === previousSourceName
          ) {
            conversation.title = group.name;
            result.renamedGroups += 1;
          } else {
            result.warnings.push(
              `分组“${previousSourceName}”已在本地改名，保留本地名称，未覆盖为“${group.name}”`,
            );
          }
          conversation.legacyGroupName = group.name;
        }
        conversation.sourceConversationId = group.id;
        conversation.sourceTool = sourceTool;
        conversation.legacyGroupId = group.id;
        conversation.legacySourceConfidence = group.sourceConfidence;
        conversation.syncedAt = timestamp;
        conversation.syncStatus = '已同步';
      }
      for (const source of group.tasks) {
        const { occurrence, target } = legacyTaskTarget(
          workspace,
          projectId,
          group.id,
          source,
        );
        const sourceChanged = Boolean(
          occurrence?.sourceFingerprint &&
          occurrence.sourceFingerprint !== source.sourceFingerprint,
        );
        const contentChanged = Boolean(
          occurrence?.sourceContentFingerprint &&
          occurrence.sourceContentFingerprint !==
            legacyContentFingerprint(source),
        );
        const targetChanged = Boolean(
          target?.legacyImport &&
          target.legacyImport.targetFingerprint !==
            legacyTargetFingerprint(target),
        );
        if (occurrence && !target) {
          source.importStatus = 'conflict';
          result.conflicts.push({
            groupId: group.id,
            taskId: source.id,
            title: source.title,
            reason: '来源记录存在，但对应本地任务已不存在；未重复创建',
          });
          continue;
        }
        if (occurrence && target && occurrence.legacyTaskId) {
          if (sourceChanged && targetChanged) {
            source.importStatus = 'conflict';
            result.conflicts.push({
              groupId: group.id,
              taskId: source.id,
              title: source.title,
              reason: '来源与本地任务都已变化，保留本地修改，等待人工处理',
            });
            continue;
          }
          if (sourceChanged && !contentChanged && !targetChanged) {
            if (source.copiedAt) target.copiedAt = source.copiedAt;
            else delete target.copiedAt;
            occurrence.sourceFingerprint = source.sourceFingerprint;
            occurrence.sourceContentFingerprint =
              legacyContentFingerprint(source);
            occurrence.sourceCopiedAt = source.copiedAtPresent
              ? source.copiedAt
              : undefined;
            target.legacyImport!.targetFingerprint =
              legacyTargetFingerprint(target);
            target.updatedAt = timestamp;
            source.importStatus = 'already-imported';
            result.alreadyImportedTasks += 1;
            result.updatedCopyStates += 1;
            continue;
          }
          if (sourceChanged) {
            source.importStatus = 'conflict';
            result.conflicts.push({
              groupId: group.id,
              taskId: source.id,
              title: source.title,
              reason: contentChanged
                ? '来源任务内容已变化，未静默覆盖本地任务'
                : '来源复制状态已变化，但本地任务也有修改，未覆盖',
            });
            continue;
          }
          source.importStatus = 'already-imported';
          result.alreadyImportedTasks += 1;
          if (targetChanged)
            result.warnings.push(`任务“${source.title}”有本地修改，已保留`);
          continue;
        }
        if (target) {
          const occurrenceId = occurrence?.id || makeId('occ');
          if (!occurrence)
            workspace.sourceOccurrences.push({
              id: occurrenceId,
              conversationId: conversation.id,
              sourceTool,
              sourceRecordId: source.id,
              importedAt: timestamp,
              legacyGroupId: group.id,
              legacyTaskId: source.id,
              sourceFingerprint: source.sourceFingerprint,
              sourceContentFingerprint: legacyContentFingerprint(source),
              sourceCopiedAt: source.copiedAtPresent
                ? source.copiedAt
                : undefined,
            });
          target.conversationId = conversation.id;
          if (!target.sourceOccurrenceIds.includes(occurrenceId))
            target.sourceOccurrenceIds.push(occurrenceId);
          if (!target.sourceNumber && source.number)
            target.sourceNumber = source.number;
          if (target.sourceSerial === undefined && source.serial !== undefined)
            target.sourceSerial = source.serial;
          if (!target.sourceLabel) target.sourceLabel = group.name;
          if (source.createdAt) {
            target.createdAt = source.createdAt;
            const firstVersion = target.versions[0];
            if (firstVersion && firstVersion.createdAt === timestamp)
              firstVersion.createdAt = source.createdAt;
          }
          if (source.copiedAtPresent) {
            if (
              !target.copiedAt ||
              (occurrence && target.copiedAt === occurrence.importedAt)
            ) {
              if (source.copiedAt) target.copiedAt = source.copiedAt;
              else delete target.copiedAt;
            }
          }
          target.legacyImport = {
            targetFingerprint: legacyTargetFingerprint(target),
            importedAt: timestamp,
          };
          target.updatedAt = timestamp;
          result.adoptedLegacyTasks += 1;
          result.warnings.push(
            `已接管旧合成对话中的任务“${source.title}”，保留现有正文并恢复来源分组`,
          );
          continue;
        }
        const taskId = makeId('task');
        const occurrenceId = makeId('occ');
        const title = source.title;
        const body = source.body;
        const acceptance: string[] = [];
        const createdAt = source.createdAt || timestamp;
        const task: Task = {
          id: taskId,
          projectId,
          conversationId: conversation.id,
          title,
          body,
          acceptance,
          dependencies: [],
          requirementIds: [],
          featureModuleIds: [],
          status: mapLegacyStatus(source.status),
          difficulty: {
            level: '信息不足',
            source: '未评估',
            basis: '旧安装未提供可核实的难度依据',
          },
          verification: { status: '未核实', evidence: '' },
          ...(source.copiedAt ? { copiedAt: source.copiedAt } : {}),
          versions: [
            {
              id: makeId('ver'),
              version: 1,
              title,
              body,
              acceptance,
              createdAt,
              contentFingerprint: taskContentFingerprint({
                title,
                body,
                acceptance,
              }),
            },
          ],
          sourceOccurrenceIds: [occurrenceId],
          sourceNumber: source.number,
          sourceSerial: source.serial,
          sourceLabel: group.name,
          legacyImport: { targetFingerprint: '', importedAt: timestamp },
          recordingEligible: false,
          archived: false,
          createdAt,
          updatedAt: timestamp,
        };
        task.legacyImport!.targetFingerprint = legacyTargetFingerprint(task);
        workspace.tasks.push(task);
        workspace.sourceOccurrences.push({
          id: occurrenceId,
          conversationId: conversation.id,
          sourceTool,
          sourceRecordId: source.id,
          importedAt: timestamp,
          legacyGroupId: group.id,
          legacyTaskId: source.id,
          sourceFingerprint: source.sourceFingerprint,
          sourceContentFingerprint: legacyContentFingerprint(source),
          sourceCopiedAt: source.copiedAtPresent ? source.copiedAt : undefined,
        });
        source.importStatus = 'add';
        result.importedTasks += 1;
        if (task.copiedAt) result.preservedCopiedCount += 1;
        if (source.createdAt) result.preservedCreationTimeCount += 1;
        if (source.number) result.preservedNumberCount += 1;
      }
    }
    preview.importResult = result;
    workspace.operationLogs.push({
      id: makeId('log'),
      projectId,
      type: '旧安装导入',
      targetId: projectId,
      summary: `旧安装接管：新增 ${result.importedTasks} 条任务、${result.importedGroups} 个分组，已有 ${result.alreadyImportedTasks} 条，冲突 ${result.conflicts.length} 条`,
      createdAt: timestamp,
    });
    return result;
  }

  async updateProject(
    kind: WorkspaceKind,
    projectId: string,
    patch: Partial<Pick<import('../shared/model').Project, 'name' | 'path'>>,
  ): Promise<ApiResult<Workspace>> {
    return guarded(() =>
      this.serializeProjectRegistration(async () => {
        const parsed = projectPatchSchema.parse(patch);
        let nextPathInfo:
          | Awaited<ReturnType<typeof projectPathIdentity>>
          | undefined;
        let currentPathKey: string | undefined;
        if (parsed.path) {
          if (!(await pathExists(parsed.path)))
            throw new Error('新路径不存在或不可访问');
          const inspected = await this.inspectProjectIdentity(
            kind,
            parsed.path,
          );
          if (!inspected.ok || !inspected.data)
            throw new Error(inspected.error || '暂时无法检查项目关联');
          const sameProject =
            inspected.data.relation === 'same-path' &&
            inspected.data.project?.id === projectId;
          if (!sameProject && inspected.data.relation !== 'new')
            throw new Error(
              '该目录已有项目身份或关联信息不一致，请通过“添加项目”选择“原项目的新位置”或“独立的新项目”。',
            );
          nextPathInfo = await projectPathIdentity(parsed.path);
          const before = await this.store.load(kind);
          const project = before.projects.find((item) => item.id === projectId);
          if (!project) throw new Error('项目不存在');
          currentPathKey = (await projectPathIdentity(project.path)).pathKey;
          const projectPaths = await Promise.all(
            before.projects
              .filter(
                (item) =>
                  item.id !== projectId && item.accessStatus !== '已移除',
              )
              .map(async (item) => ({
                project: item,
                pathKey: (await projectPathIdentity(item.path)).pathKey,
              })),
          );
          const duplicate = projectPaths.find(
            (item) => item.pathKey === nextPathInfo!.pathKey,
          );
          if (duplicate)
            throw new Error(`该路径已属于项目“${duplicate.project.name}”`);
        }
        return this.store.update(kind, (workspace) => {
          const project = workspace.projects.find(
            (item) => item.id === projectId,
          );
          if (!project) throw new Error('项目不存在');
          if (parsed.path && nextPathInfo) {
            const duplicate = workspace.projects.find(
              (item) =>
                item.id !== projectId &&
                item.accessStatus !== '已移除' &&
                normalizedPath(item.path) === normalizedPath(parsed.path!),
            );
            if (duplicate)
              throw new Error(`该路径已属于项目“${duplicate.name}”`);
            if (currentPathKey !== nextPathInfo.pathKey) {
              project.path = nextPathInfo.resolvedPath;
              project.accessStatus = '已登记';
              const checkedAt = nowIso();
              project.collaboration = {
                status: '需要修复',
                rulesVersion: PROJECT_RULES_VERSION,
                checkedAt,
                evidence: [],
                error: '项目位置已变化，请重新检查协作文件并生成接入指令',
              };
              project.deployment.rules = '未接入';
              project.deployment.tools = '未接入';
              for (const setup of project.toolSetups || []) {
                if (!setup.requestId && setup.status === '尚未设置') continue;
                setup.status = '需要修复';
                setup.requestId = undefined;
                setup.confirmationId = undefined;
                setup.confirmedAt = undefined;
                setup.checkedAt = checkedAt;
                setup.evidence = [];
                setup.error = '项目位置已变化，需要重新确认';
              }
            }
          }
          if (parsed.name) project.name = parsed.name;
        });
      }),
    );
  }

  async removeProject(
    kind: WorkspaceKind,
    projectId: string,
    projectName: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const loaded = await this.store.load(kind);
      const initial = loaded.projects.find((item) => item.id === projectId);
      if (!initial) throw new Error('项目不存在');
      if (initial.accessStatus === '已移除') throw new Error('项目已移除');
      if (!projectName.trim() || projectName.trim() !== initial.name)
        throw new Error('请输入完整项目名称');
      const key = `${kind}:${projectId}`;
      this.removingProjects.add(key);
      try {
        await Promise.all([
          this.syncInFlight.get(key),
          this.syncInFlight.get(`${kind}:all`),
        ]);
        return await this.store.update(kind, (workspace) => {
          const project = workspace.projects.find(
            (item) => item.id === projectId,
          );
          if (!project) throw new Error('项目不存在');
          if (project.accessStatus === '已移除') throw new Error('项目已移除');
          if (projectName.trim() !== project.name)
            throw new Error('项目名称已变化，请重新确认');
          project.accessStatus = '已移除';
          if (workspace.currentProjectId === projectId)
            workspace.currentProjectId = workspace.projects.find(
              (item) => item.id !== projectId && item.accessStatus === '已登记',
            )?.id;
        });
      } finally {
        this.removingProjects.delete(key);
      }
    });
  }

  async selectProject(
    kind: WorkspaceKind,
    projectId?: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(() =>
      this.store.update(kind, (workspace) => {
        if (
          projectId &&
          !workspace.projects.some(
            (item) => item.id === projectId && item.accessStatus !== '已移除',
          )
        )
          throw new Error('项目不存在或已移除');
        workspace.currentProjectId = projectId;
      }),
    );
  }

  async previewLegacy(target: string): Promise<ApiResult<LegacyPreview>> {
    return guarded(async () => {
      if (!(await pathExists(target))) throw new Error('目录不存在或不可访问');
      return previewLegacy(path.resolve(target));
    });
  }

  async takeoverLegacy(
    kind: WorkspaceKind,
    projectId: string,
  ): Promise<ApiResult<LegacyTakeoverResponse>> {
    return guarded(async () => {
      const loaded = await this.store.load(kind);
      const project = loaded.projects.find((item) => item.id === projectId);
      if (!project || project.accessStatus !== '已登记')
        throw new Error('项目不存在或已移除');
      if (!(await pathExists(project.path)))
        throw new Error('项目路径不存在或不可访问');
      const preview = await previewLegacy(path.resolve(project.path));
      await this.store.update(kind, (workspace) => {
        this.importLegacyInto(workspace, projectId, nowIso(), preview);
      });
      const saved = await this.store.load(kind);
      const savedPreview = saved.projects.find(
        (item) => item.id === projectId,
      )!.legacyInstallation!;
      return {
        preview: savedPreview,
        result: savedPreview.importResult!,
      };
    });
  }

  async chooseDirectory(): Promise<ApiResult<{ path: string } | undefined>> {
    return guarded(async () => {
      const result = await dialog.showOpenDialog({
        properties: ['openDirectory', 'createDirectory'],
      });
      return result.canceled || !result.filePaths[0]
        ? undefined
        : { path: result.filePaths[0] };
    });
  }

  async chooseMarkdown(): Promise<
    ApiResult<{ path: string; content: string } | undefined>
  > {
    return guarded(async () => {
      const result = await dialog.showOpenDialog({
        properties: ['openFile'],
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown', 'txt'] }],
      });
      const file = result.filePaths[0];
      if (result.canceled || !file) return undefined;
      const { readFile } = await import('node:fs/promises');
      return { path: file, content: await readFile(file, 'utf8') };
    });
  }

  async importTasks(
    kind: WorkspaceKind,
    input: ImportTasksInput,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const parsed = importSchema.parse(input);
      return this.store.update(kind, (workspace) => {
        const project = workspace.projects.find(
          (item) =>
            item.id === parsed.projectId && item.accessStatus === '已登记',
        );
        if (!project) throw new Error('项目不存在或已移除');
        const chunks = splitTaskMarkdown(parsed.markdown);
        if (!chunks.length)
          throw new Error('没有可导入的内容，原文已保留在输入框中');
        let conversation = workspace.conversations.find(
          (item) =>
            item.id === parsed.conversationId &&
            item.projectId === parsed.projectId,
        );
        if (!conversation) {
          conversation = workspace.conversations.find(
            (item) =>
              item.projectId === parsed.projectId &&
              item.sourceConversationId === parsed.sourceRecordId,
          );
        }
        if (!conversation) {
          conversation = {
            id: makeId('conv'),
            projectId: parsed.projectId,
            sourceTool: parsed.sourceTool,
            sourceConversationId: parsed.sourceRecordId,
            title:
              parsed.conversationTitle?.trim() ||
              `${parsed.sourceTool} 手动对话`,
            syncedAt: nowIso(),
            sourceType: 'manual',
            syncStatus: '未同步',
          };
          workspace.conversations.push(conversation);
        }
        if (
          isSourceRecordBeforeRecordingStart(
            project,
            conversation,
            parsed.sourceRecordId,
          )
        ) {
          throw new Error('该来源属于开始记录之前的历史消息，未加入待开发任务');
        }
        const timestamp = nowIso();
        const projectConversationIds = new Set(
          workspace.conversations
            .filter((item) => item.projectId === parsed.projectId)
            .map((item) => item.id),
        );
        for (const chunk of chunks) {
          const normalized = normalizeForDuplicate(chunk.body);
          const duplicateOccurrence = workspace.sourceOccurrences.find(
            (occurrence) =>
              occurrence.sourceRecordId === parsed.sourceRecordId &&
              projectConversationIds.has(occurrence.conversationId),
          );
          const duplicateConversation = duplicateOccurrence
            ? workspace.conversations.find(
                (item) => item.id === duplicateOccurrence.conversationId,
              )
            : undefined;
          const exactSameSource =
            duplicateConversation?.id === conversation.id &&
            workspace.tasks.some(
              (task) =>
                task.conversationId === conversation.id &&
                normalizeForDuplicate(task.body) === normalized,
            );
          if (exactSameSource) continue;
          const taskId = makeId('task');
          const occurrenceId = makeId('occ');
          workspace.tasks.push({
            id: taskId,
            projectId: parsed.projectId,
            conversationId: conversation.id,
            title: chunk.title,
            body: chunk.body,
            acceptance: [],
            dependencies: [],
            requirementIds: [],
            featureModuleIds: [],
            status: '待执行',
            difficulty: {
              level: '信息不足',
              source: '未评估',
              basis: '手动导入，自动难度判断未接入',
            },
            verification: { status: '未核实', evidence: '' },
            versions: [
              {
                id: makeId('ver'),
                version: 1,
                title: chunk.title,
                body: chunk.body,
                acceptance: [],
                createdAt: timestamp,
                contentFingerprint: taskContentFingerprint({
                  title: chunk.title,
                  body: chunk.body,
                  acceptance: [],
                }),
              },
            ],
            sourceOccurrenceIds: [occurrenceId],
            archived: false,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
          workspace.sourceOccurrences.push({
            id: occurrenceId,
            conversationId: conversation.id,
            sourceTool: parsed.sourceTool,
            sourceRecordId: parsed.sourceRecordId,
            importedAt: timestamp,
          });
        }
      });
    });
  }

  async updateTask(
    kind: WorkspaceKind,
    taskId: string,
    patch: Partial<Task>,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const parsed = taskPatchSchema.parse(patch);
      return this.store.update(kind, (workspace) => {
        const task = workspace.tasks.find((item) => item.id === taskId);
        if (!task) throw new Error('任务不存在');
        const dependencies = parsed.dependencies || task.dependencies;
        const dependencyError = validateTaskDependencies(
          taskId,
          dependencies,
          workspace.tasks,
        );
        if (dependencyError) throw new Error(dependencyError);
        const allLinkedIds = [
          ...(parsed.requirementIds || task.requirementIds),
          ...(parsed.featureModuleIds || task.featureModuleIds),
        ];
        if (
          allLinkedIds.some(
            (id) =>
              !workspace.requirements.some(
                (item) => item.id === id && item.projectId === task.projectId,
              ) &&
              !workspace.featureModules.some(
                (item) => item.id === id && item.projectId === task.projectId,
              ),
          )
        )
          throw new Error('关联记录不属于当前项目');
        const contentChanged = ['title', 'body', 'acceptance'].some(
          (key) => parsed[key as keyof typeof parsed] !== undefined,
        );
        const timestamp = nowIso();
        const oldRequirementIds = task.requirementIds;
        Object.assign(task, parsed);
        workspace.requirements.forEach((requirement) => {
          if (requirement.projectId !== task.projectId) return;
          if (
            oldRequirementIds.includes(requirement.id) &&
            !task.requirementIds.includes(requirement.id)
          ) {
            requirement.taskIds = requirement.taskIds.filter(
              (id) => id !== task.id,
            );
          }
          if (
            task.requirementIds.includes(requirement.id) &&
            !requirement.taskIds.includes(task.id)
          ) {
            requirement.taskIds.push(task.id);
          }
        });
        if (contentChanged) {
          const version = (task.versions.at(-1)?.version || 0) + 1;
          task.versions.push({
            id: makeId('ver'),
            version,
            title: task.title,
            body: task.body,
            acceptance: [...task.acceptance],
            createdAt: timestamp,
            contentFingerprint: taskContentFingerprint(task),
          });
        }
        if (task.status === '已完成' && !task.verification.evidence)
          task.verification.status = '未核实';
        if (
          task.status !== '已完成' &&
          task.status !== '待验收' &&
          task.verification.status === '已验收'
        )
          task.verification = { status: '未核实', evidence: '' };
        task.updatedAt = timestamp;
        workspace.operationLogs.push({
          id: makeId('log'),
          projectId: task.projectId,
          type: '任务编辑',
          targetId: task.id,
          summary: `保存任务 ${task.title}`,
          createdAt: timestamp,
        });
      });
    });
  }

  async copyTask(
    kind: WorkspaceKind,
    taskId: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const task = workspace.tasks.find((item) => item.id === taskId);
      if (!task) throw new Error('任务不存在');
      const record = taskSpecRecord(task);
      const project = workspace.projects.find(
        (item) => item.id === task.projectId && item.accessStatus === '已登记',
      );
      if (!project) throw new Error('项目不存在或已移除');
      if (kind === 'real') {
        validateProjectRecordReferences(
          record,
          this.projectReferenceContext(workspace, task.projectId),
        );
        await this.projectFiles.writeRecord(
          project.path,
          project.id,
          record,
          project.protocolDirectory,
          { retries: 2, retryDelayMs: 0 },
        );
      }
      clipboard.writeText(taskSpecContent(task));
      return this.store.update(kind, (current) => {
        const target = current.tasks.find((item) => item.id === taskId)!;
        target.copiedAt = nowIso();
        target.updatedAt = nowIso();
        this.importProtocolRecord(current, task.projectId, record);
      });
    });
  }

  async copyText(text: string): Promise<ApiResult<{ copied: true }>> {
    return guarded(async () => {
      if (!text.trim()) throw new Error('没有可复制的内容');
      if (text.length > 100_000) throw new Error('复制内容过长');
      clipboard.writeText(text);
      return { copied: true as const };
    });
  }

  private stageProjectChange(
    workspace: Workspace,
    projectId: string,
    kind: 'requirement-change' | 'module-change',
    targetId: string,
    changeType: 'create' | 'update' | 'rename' | 'delete',
    value: Requirement | FeatureModule,
    previousValue?: Requirement | FeatureModule,
    options: {
      sourceTool?: ProjectProtocolRecord['sourceTool'];
      status?: ProjectProtocolRecord['status'];
    } = {},
  ): ProjectChangeRecord {
    const timestamp = nowIso();
    const changes = (workspace.projectChanges ??= []);
    const latest = changes
      .filter(
        (item) =>
          item.projectId === projectId &&
          (item.kind === 'requirement-change'
            ? item.requirementId === targetId
            : item.moduleId === targetId),
      )
      .sort((left, right) => right.contentVersion - left.contentVersion)[0];
    const reusable =
      latest &&
      ['草稿', '待同步'].includes(latest.status) &&
      workspace.outbox?.some((item) => item.recordId === latest.id);
    const base = {
      protocol: 'project-task-manager' as const,
      version: 1 as const,
      id: reusable ? latest.id : makeId('change'),
      projectId,
      sourceTool: options.sourceTool || '手动导入',
      createdAt: reusable ? latest.createdAt : timestamp,
      contentVersion: (latest?.contentVersion || 0) + 1,
      status: options.status || '已提交',
      previousVersion: latest?.contentVersion,
    };
    const record: ProjectChangeRecord =
      kind === 'requirement-change'
        ? {
            ...base,
            kind,
            requirementId: targetId,
            changeType: changeType === 'rename' ? 'update' : changeType,
            value: value as Requirement,
            ...(previousValue
              ? { previousValue: previousValue as Requirement }
              : {}),
          }
        : {
            ...base,
            kind,
            moduleId: targetId,
            changeType,
            value: value as FeatureModule,
            ...(previousValue
              ? { previousValue: previousValue as FeatureModule }
              : {}),
          };
    const existingIndex = changes.findIndex((item) => item.id === record.id);
    if (existingIndex >= 0) changes[existingIndex] = record;
    else changes.push(record);
    const outbox = (workspace.outbox ??= []);
    const existingOutbox = outbox.find((item) => item.recordId === record.id);
    if (existingOutbox) {
      existingOutbox.record = record;
      existingOutbox.status = '待发送';
      delete existingOutbox.lastError;
    } else {
      outbox.push({
        id: makeId('outbox'),
        projectId,
        recordId: record.id,
        record,
        status: '待发送',
        attempts: 0,
        createdAt: timestamp,
      });
    }
    return record;
  }

  private async publishProjectChange(
    kind: WorkspaceKind,
    projectId: string,
    recordId: string,
  ): Promise<void> {
    if (kind === 'demo') return;
    const workspace = await this.store.load(kind);
    this.acceptance?.assertWorkspace(workspace);
    const project = workspace.projects.find((item) => item.id === projectId);
    const pending = workspace.outbox?.find(
      (item) => item.recordId === recordId,
    );
    if (!project || !pending) return;
    try {
      const filePath = await this.projectFiles.writeRecord(
        project.path,
        projectId,
        pending.record,
        project.protocolDirectory,
        { retries: 1, retryDelayMs: 0 },
      );
      await this.store.update(kind, (current) => {
        const targetProject = current.projects.find(
          (item) => item.id === projectId,
        );
        if (targetProject) {
          targetProject.protocolDirectory = path.basename(
            path.dirname(filePath),
          );
        }
        current.outbox = current.outbox?.filter(
          (item) => item.recordId !== recordId,
        );
        const change = current.projectChanges?.find(
          (item) => item.id === recordId,
        );
        if (change) change.status = '已提交';
      });
    } catch (error) {
      await this.store
        .update(kind, (current) => {
          const change = current.projectChanges?.find(
            (item) => item.id === recordId,
          );
          if (change) change.status = '待同步';
          const target = current.outbox?.find(
            (item) => item.recordId === recordId,
          );
          if (target) {
            target.status = '失败';
            target.attempts += 1;
            target.lastAttemptAt = nowIso();
            target.lastError =
              error instanceof Error ? error.message : String(error);
          }
        })
        .catch(() => undefined);
    }
  }

  async saveRequirement(
    kind: WorkspaceKind,
    requirement: Requirement,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const parsed = requirementSchema.parse(requirement);
      const { updatedAt: _updatedAt, ...content } = parsed;
      const saved = await this.store.update(kind, (workspace) => {
        const project = workspace.projects.find(
          (item) =>
            item.id === parsed.projectId && item.accessStatus === '已登记',
        );
        if (!project) throw new Error('项目不存在或已移除');
        const existing = workspace.requirements.find(
          (item) => item.id === parsed.id,
        );
        if (existing && existing.projectId !== parsed.projectId) {
          throw new Error('需求 ID 已属于其他项目');
        }
        if (existing) {
          const { updatedAt: _oldUpdatedAt, ...oldContent } = existing;
          if (JSON.stringify(oldContent) === JSON.stringify(content)) return;
        }
        const previous = existing ? structuredClone(existing) : undefined;
        const oldTaskIds = existing?.taskIds || [];
        const oldModuleIds = existing?.featureModuleIds || [];
        const linkedTasks = parsed.taskIds.map((id) =>
          workspace.tasks.find(
            (item) => item.id === id && item.projectId === parsed.projectId,
          ),
        );
        const linkedModules = parsed.featureModuleIds.map((id) =>
          workspace.featureModules.find(
            (item) => item.id === id && item.projectId === parsed.projectId,
          ),
        );
        if (
          linkedTasks.some((item) => !item) ||
          linkedModules.some((item) => !item)
        ) {
          throw new Error('关联任务或模块不属于当前项目');
        }
        const timestamp = nowIso();
        if (existing) Object.assign(existing, parsed, { updatedAt: timestamp });
        else workspace.requirements.push({ ...parsed, updatedAt: timestamp });
        const target = existing || workspace.requirements.at(-1)!;
        workspace.tasks.forEach((task) => {
          if (
            oldTaskIds.includes(task.id) &&
            !target.taskIds.includes(task.id)
          ) {
            task.requirementIds = task.requirementIds.filter(
              (id) => id !== target.id,
            );
          }
          if (
            target.taskIds.includes(task.id) &&
            !task.requirementIds.includes(target.id)
          ) {
            task.requirementIds.push(target.id);
          }
        });
        workspace.featureModules.forEach((module) => {
          if (
            oldModuleIds.includes(module.id) &&
            !target.featureModuleIds.includes(module.id)
          ) {
            module.requirementIds = module.requirementIds.filter(
              (id) => id !== target.id,
            );
          }
          if (
            target.featureModuleIds.includes(module.id) &&
            !module.requirementIds.includes(target.id)
          ) {
            module.requirementIds.push(target.id);
          }
        });
        if (kind === 'real') {
          this.stageProjectChange(
            workspace,
            parsed.projectId,
            'requirement-change',
            parsed.id,
            existing ? 'update' : 'create',
            structuredClone(target),
            previous,
          );
        }
        workspace.operationLogs.push({
          id: makeId('log'),
          projectId: target.projectId,
          type: '需求编辑',
          targetId: target.id,
          summary: `保存需求 ${target.title}`,
          createdAt: timestamp,
        });
      });
      const pending = saved.outbox?.find(
        (item) =>
          item.projectId === parsed.projectId &&
          (item.record.kind === 'requirement-change'
            ? item.record.requirementId === parsed.id
            : false),
      );
      if (pending)
        await this.publishProjectChange(
          kind,
          parsed.projectId,
          pending.recordId,
        );
      return this.store.load(kind);
    });
  }

  async deleteRequirement(
    kind: WorkspaceKind,
    requirementId: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const saved = await this.store.update(kind, (workspace) => {
        const existing = workspace.requirements.find(
          (item) => item.id === requirementId,
        );
        if (!existing) throw new Error('需求不存在');
        if (kind === 'real') {
          this.stageProjectChange(
            workspace,
            existing.projectId,
            'requirement-change',
            existing.id,
            'delete',
            structuredClone(existing),
          );
        }
        workspace.requirements = workspace.requirements.filter(
          (item) => item.id !== requirementId,
        );
        workspace.tasks.forEach((task) => {
          task.requirementIds = task.requirementIds.filter(
            (id) => id !== requirementId,
          );
        });
        workspace.featureModules.forEach((module) => {
          module.requirementIds = module.requirementIds.filter(
            (id) => id !== requirementId,
          );
        });
      });
      const pending = saved.outbox?.find(
        (item) =>
          item.record.kind === 'requirement-change' &&
          item.record.requirementId === requirementId,
      );
      if (pending) {
        await this.publishProjectChange(
          kind,
          pending.projectId,
          pending.recordId,
        );
      }
      return this.store.load(kind);
    });
  }

  async saveModule(
    kind: WorkspaceKind,
    module: FeatureModule,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const parsed = moduleSchema.parse(module);
      const { updatedAt: _updatedAt, ...content } = parsed;
      const saved = await this.store.update(kind, (workspace) => {
        const project = workspace.projects.find(
          (item) =>
            item.id === parsed.projectId && item.accessStatus === '已登记',
        );
        if (!project) throw new Error('项目不存在或已移除');
        const existing = workspace.featureModules.find(
          (item) => item.id === parsed.id,
        );
        if (existing && existing.projectId !== parsed.projectId) {
          throw new Error('模块 ID 已属于其他项目');
        }
        if (existing) {
          const { updatedAt: _oldUpdatedAt, ...oldContent } = existing;
          if (JSON.stringify(oldContent) === JSON.stringify(content)) return;
        }
        const previous = existing ? structuredClone(existing) : undefined;
        const renamed = Boolean(existing && existing.name !== parsed.name);
        const requirements = parsed.requirementIds.map((id) =>
          workspace.requirements.find(
            (item) => item.id === id && item.projectId === parsed.projectId,
          ),
        );
        if (requirements.some((item) => !item)) {
          throw new Error('关联需求不属于当前项目');
        }
        const oldIds = existing?.requirementIds || [];
        const timestamp = nowIso();
        if (existing) Object.assign(existing, parsed, { updatedAt: timestamp });
        else workspace.featureModules.push({ ...parsed, updatedAt: timestamp });
        const target = existing || workspace.featureModules.at(-1)!;
        workspace.requirements.forEach((requirement) => {
          if (
            oldIds.includes(requirement.id) &&
            !target.requirementIds.includes(requirement.id)
          ) {
            requirement.featureModuleIds = requirement.featureModuleIds.filter(
              (id) => id !== target.id,
            );
          }
          if (
            target.requirementIds.includes(requirement.id) &&
            !requirement.featureModuleIds.includes(target.id)
          ) {
            requirement.featureModuleIds.push(target.id);
          }
        });
        if (kind === 'real') {
          this.stageProjectChange(
            workspace,
            parsed.projectId,
            'module-change',
            parsed.id,
            existing ? (renamed ? 'rename' : 'update') : 'create',
            structuredClone(target),
            previous,
          );
        }
      });
      const pending = saved.outbox?.find(
        (item) =>
          item.projectId === parsed.projectId &&
          (item.record.kind === 'module-change'
            ? item.record.moduleId === parsed.id
            : false),
      );
      if (pending)
        await this.publishProjectChange(
          kind,
          parsed.projectId,
          pending.recordId,
        );
      return this.store.load(kind);
    });
  }

  async deleteModule(
    kind: WorkspaceKind,
    moduleId: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const saved = await this.store.update(kind, (workspace) => {
        const existing = workspace.featureModules.find(
          (item) => item.id === moduleId,
        );
        if (!existing) throw new Error('功能模块不存在');
        if (kind === 'real') {
          this.stageProjectChange(
            workspace,
            existing.projectId,
            'module-change',
            existing.id,
            'delete',
            structuredClone(existing),
          );
        }
        workspace.featureModules = workspace.featureModules.filter(
          (item) => item.id !== moduleId,
        );
        workspace.tasks.forEach((task) => {
          task.featureModuleIds = task.featureModuleIds.filter(
            (id) => id !== moduleId,
          );
        });
        workspace.requirements.forEach((requirement) => {
          requirement.featureModuleIds = requirement.featureModuleIds.filter(
            (id) => id !== moduleId,
          );
        });
      });
      const pending = saved.outbox?.find(
        (item) =>
          item.record.kind === 'module-change' &&
          item.record.moduleId === moduleId,
      );
      if (pending) {
        await this.publishProjectChange(
          kind,
          pending.projectId,
          pending.recordId,
        );
      }
      return this.store.load(kind);
    });
  }

  async previewImportCleanup(
    kind: WorkspaceKind,
    projectId: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const project = workspace.projects.find((item) => item.id === projectId);
      if (!project) throw new Error('项目不存在');
      const source =
        kind === 'real'
          ? await this.codexSource.fetch(workspace, projectId)
          : undefined;
      return this.store.update(kind, (current) => {
        refreshImportCleanupProposal(
          current,
          projectId,
          cleanupSourceConversations(current, projectId, source?.conversations),
        );
      });
    });
  }

  async decideProposal(
    kind: WorkspaceKind,
    input: ProposalDecisionInput,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const parsed = decisionSchema.parse(input);
      let sourceConversations: Conversation[] | undefined;
      if (parsed.action === '通过' && kind === 'real') {
        const initial = await this.store.load(kind);
        const initialProposal = initial.proposals.find(
          (item) => item.id === parsed.proposalId,
        );
        if (initialProposal?.type === '误导入整理') {
          const source = await this.codexSource.fetch(
            initial,
            initialProposal.projectId,
          );
          sourceConversations = cleanupSourceConversations(
            initial,
            initialProposal.projectId,
            source.conversations,
          );
        }
      }
      return this.store.update(kind, (workspace) => {
        const proposal = workspace.proposals.find(
          (item) => item.id === parsed.proposalId,
        );
        if (!proposal) throw new Error('建议不存在');
        if (parsed.action === '拒绝' || parsed.action === '暂缓') {
          if (proposal.status === '已通过')
            throw new Error('已通过建议请使用撤销');
          proposal.status = parsed.action === '拒绝' ? '已拒绝' : '暂缓';
          proposal.updatedAt = nowIso();
          return;
        }
        if (parsed.action === '重新分析') {
          if (kind !== 'demo')
            throw new Error('真实 AI 分析未接入，不能重新分析');
          if (!proposal.isDemo)
            throw new Error('该建议不是演示建议，不能重新分析');
          const sources = proposal.sourceTaskIds
            .map((id) => workspace.tasks.find((task) => task.id === id))
            .filter((task): task is Task => Boolean(task));
          if (sources.length !== proposal.sourceTaskIds.length)
            throw new Error('来源任务不存在，不能重新分析');
          proposal.sourceVersions = Object.fromEntries(
            sources.map((task) => [task.id, currentVersion(task)]),
          );
          proposal.status = '待审批';
          proposal.updatedAt = nowIso();
          return;
        }
        if (proposal.type === '误导入整理') {
          const project = workspace.projects.find(
            (item) => item.id === proposal.projectId,
          );
          if (!project) throw new Error('项目不存在');
          const conversations =
            sourceConversations ||
            cleanupSourceConversations(workspace, proposal.projectId);
          const timestamp = nowIso();
          refreshImportCleanupProposal(
            workspace,
            proposal.projectId,
            conversations,
            timestamp,
            proposal.id,
            cleanupRecordingStart(project, conversations, timestamp),
          );
          const refreshed = workspace.proposals.find(
            (item) => item.id === proposal.id,
          )!;
          if (!refreshed.cleanup?.entries.length)
            throw new Error('没有可整理的历史任务，现有记录保持不变');
        }
        const result = applyProposal(workspace, proposal.id, parsed.mergeDraft);
        workspace.projects = result.workspace.projects;
        workspace.proposals = result.workspace.proposals;
        workspace.tasks = result.workspace.tasks;
        workspace.requirements = result.workspace.requirements;
        workspace.featureModules = result.workspace.featureModules;
        workspace.operationLogs = result.workspace.operationLogs;
        workspace.sourceExclusions = result.workspace.sourceExclusions;
      });
    });
  }

  async undoApproval(
    kind: WorkspaceKind,
    proposalId: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(() =>
      this.store.update(kind, (workspace) => {
        const next = undoApproval(workspace, proposalId);
        Object.assign(workspace, next);
      }),
    );
  }

  async startAnalysis(
    kind: WorkspaceKind,
    input: StartAnalysisInput,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const parsed = analysisSchema.parse(input);
      if (kind === 'real') {
        const workspace = await this.store.load(kind);
        this.acceptance?.assertWorkspace(workspace);
        const project = workspace.projects.find(
          (item) => item.id === parsed.projectId,
        );
        if (!project || project.accessStatus !== '已登记') {
          throw new Error('项目目录不可访问，暂不能整理');
        }
        void this.queueProjectAnalysis(kind, parsed.projectId);
        return workspace;
      }
      const workspace = await this.store.update(kind, (current) => {
        const run: AnalysisRun = {
          id: makeId('run'),
          projectId: parsed.projectId,
          mode: 'demo',
          status: '排队中',
          scope: parsed.scope,
          input: parsed.input,
          output: '演示分析排队中',
          proposalIds: [],
          isDemo: true,
          createdAt: nowIso(),
        };
        current.analysisRuns.push(run);
      });
      const run = workspace.analysisRuns.at(-1)!;
      const timer = setTimeout(() => {
        this.analysisTimers.delete(run.id);
        void this.store.update('demo', (current) => {
          const target = current.analysisRuns.find(
            (item) => item.id === run.id,
          );
          if (!target || target.status !== '排队中') return;
          target.status = '运行中';
          const finish = setTimeout(() => {
            this.analysisTimers.delete(run.id);
            void this.store.update('demo', (latest) => {
              const latestRun = latest.analysisRuns.find(
                (item) => item.id === run.id,
              );
              if (!latestRun || latestRun.status !== '运行中') return;
              const task = latest.tasks.find(
                (item) => item.projectId === parsed.projectId && !item.archived,
              );
              const requirement = latest.requirements.find(
                (item) => item.projectId === parsed.projectId,
              );
              if (!task || !requirement) {
                latestRun.status = '失败';
                latestRun.error = '演示范围内没有可用任务或需求';
                latestRun.finishedAt = nowIso();
                return;
              }
              const proposalId = makeId('proposal');
              latest.proposals.push({
                id: proposalId,
                projectId: parsed.projectId,
                type: '需求匹配',
                title: `演示分析：${task.title} 关联 ${requirement.title}`,
                reason: '固定演示输入输出，不代表真实 AI 推理。',
                evidence: [
                  `输入：${parsed.input}`,
                  '任务正文关键词与需求描述比对（演示）',
                ],
                impact: '通过后仅建立正式关联，不自动修改任务正文。',
                diff: '将来源任务加入需求关联任务列表。',
                sourceTaskIds: [task.id],
                sourceVersions: {
                  [task.id]: task.versions.at(-1)?.version || 1,
                },
                requirementIds: [requirement.id],
                featureModuleIds: [],
                status: '待审批',
                isDemo: true,
                createdAt: nowIso(),
                updatedAt: nowIso(),
              });
              latestRun.status = '成功';
              latestRun.output = `生成 1 条需求匹配草案；审批前正式记录不变。`;
              latestRun.proposalIds = [proposalId];
              latestRun.finishedAt = nowIso();
            });
          }, 500);
          this.analysisTimers.set(run.id, finish);
        });
      }, 300);
      this.analysisTimers.set(run.id, timer);
      return workspace;
    });
  }

  async cancelAnalysis(
    kind: WorkspaceKind,
    runId: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const run = workspace.analysisRuns.find((item) => item.id === runId);
      if (!run) throw new Error('分析任务不存在');
      if (kind === 'real') this.analysisControllers.get(run.projectId)?.abort();
      const timer = this.analysisTimers.get(runId);
      if (timer) clearTimeout(timer);
      this.analysisTimers.delete(runId);
      return this.store.update(kind, (current) => {
        const target = current.analysisRuns.find((item) => item.id === runId);
        if (!target) throw new Error('分析任务不存在');
        if (['排队中', '运行中'].includes(target.status)) {
          target.status = '已取消';
          target.output = '用户取消';
          target.finishedAt = nowIso();
        }
      });
    });
  }

  private projectReferenceContext(
    workspace: Workspace,
    projectId: string,
  ): ProjectRecordReferenceContext {
    const projectTaskIds = new Set(
      workspace.tasks
        .filter((task) => task.projectId === projectId)
        .map((task) => task.id),
    );
    const projectTasks = workspace.tasks.filter(
      (task) => task.projectId === projectId,
    );
    return {
      projectId,
      taskIds: projectTaskIds,
      taskIdentities: new Map(
        projectTasks.map((task) => {
          const identity = taskDeliveryIdentity(task);
          return [task.id, identity] as const;
        }),
      ),
      taskVersionIdentities: new Map(
        projectTasks.map((task) => [
          task.id,
          new Map(
            task.versions.map((version) => [
              version.version,
              version.contentFingerprint || taskContentFingerprint(version),
            ]),
          ),
        ]),
      ),
      executionRecords: (workspace.protocolRecords || []).filter(
        (record) =>
          record.projectId === projectId && record.kind === 'execution-record',
      ),
      requirementIds: new Set(
        workspace.requirements
          .filter((item) => item.projectId === projectId)
          .map((item) => item.id),
      ),
      moduleIds: new Set(
        workspace.featureModules
          .filter((item) => item.projectId === projectId)
          .map((item) => item.id),
      ),
      conversationIds: new Set(
        workspace.conversations
          .filter((item) => item.projectId === projectId)
          .map((item) => item.id),
      ),
      toolSetupRequests: (
        workspace.projects.find((project) => project.id === projectId)
          ?.toolSetups || []
      )
        .filter((setup) => setup.requestId)
        .map((setup) => ({
          requestId: setup.requestId || '',
          projectId,
          tool: setup.tool,
          rulesVersion: setup.rulesVersion,
          projectPathIdentity: this.projectPathIdentity(
            workspace.projects.find((project) => project.id === projectId)
              ?.path || '',
          ),
        })),
      exportBatches: workspace.exports.flatMap((record) =>
        record.projectId === projectId
          ? [
              {
                batchId: record.batchId || record.id,
                projectId: record.projectId,
                taskIds: record.taskIds,
                versions: record.versions,
              },
            ]
          : [],
      ),
    };
  }

  private registerProtocolIssue(
    workspace: Workspace,
    projectId: string,
    issue: Omit<
      ProjectProtocolIssue,
      'id' | 'projectId' | 'createdAt' | 'lastSeenAt' | 'status'
    >,
    seen: Set<string>,
    record?: ProjectProtocolRecord,
  ): void {
    const timestamp = nowIso();
    const key = `${issue.code}\u0000${issue.recordId || ''}\u0000${issue.filePath || ''}\u0000${issue.message}`;
    seen.add(key);
    const issues = (workspace.protocolIssues ??= []);
    const existing = issues.find(
      (item) =>
        item.projectId === projectId &&
        item.code === issue.code &&
        item.recordId === issue.recordId &&
        item.filePath === issue.filePath &&
        item.message === issue.message,
    );
    if (existing) {
      existing.status = '待核对';
      existing.lastSeenAt = timestamp;
    } else {
      issues.push({
        ...issue,
        id: makeId('protocol_issue'),
        projectId,
        status: '待核对',
        createdAt: timestamp,
        lastSeenAt: timestamp,
      });
    }
    if (issue.code !== 'invalid-reference' || !record) return;
    const evidence = `protocol:${record.id}:${issue.code}`;
    if (
      workspace.proposals.some(
        (item) =>
          item.projectId === projectId && item.evidence.includes(evidence),
      )
    ) {
      return;
    }
    const taskId =
      record.kind === 'task-spec' || record.kind === 'development-receipt'
        ? record.taskId
        : undefined;
    const task = taskId
      ? workspace.tasks.find(
          (item) => item.id === taskId && item.projectId === projectId,
        )
      : undefined;
    workspace.proposals.push({
      id: makeId('proposal'),
      projectId,
      type: '冲突',
      title: `项目记录关联待核对：${record.id}`,
      reason: issue.message,
      evidence: [evidence, issue.filePath || record.id],
      impact: '记录尚未导入，正式任务和已导出批次快照未被修改。',
      diff: '补齐或修正项目、任务、导出批次关联后再次刷新。',
      sourceTaskIds: task ? [task.id] : [],
      sourceVersions: task ? { [task.id]: currentVersion(task) } : {},
      requirementIds: [],
      featureModuleIds: [],
      status: '待审批',
      isDemo: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    });
  }

  private importAdapterResult(
    workspace: Workspace,
    projectId: string,
    result: Awaited<ReturnType<SyncAdapter['fetch']>>,
  ): {
    conversations: number;
    tasks: number;
    updated: number;
    conflicts: number;
  } {
    const timestamp = nowIso();
    const counts = { conversations: 0, tasks: 0, updated: 0, conflicts: 0 };
    const project = workspace.projects.find((item) => item.id === projectId);
    if (!project) return counts;
    const localConversations = new Map<string, Conversation>();
    for (const source of result.conversations) {
      if (source.projectId !== projectId) continue;
      let conversation = workspace.conversations.find(
        (item) =>
          item.projectId === projectId &&
          item.sourceTool === source.sourceTool &&
          item.sourceConversationId === source.sourceConversationId,
      );
      if (!conversation) {
        const id = workspace.conversations.some((item) => item.id === source.id)
          ? makeId('conv')
          : source.id;
        conversation = { ...source, id, projectId, syncedAt: timestamp };
        workspace.conversations.push(conversation);
        counts.conversations += 1;
      } else {
        if (
          source.titleOrigin === 'source' ||
          conversation.titleOrigin !== 'source'
        ) {
          conversation.title = source.title;
          conversation.titleOrigin = source.titleOrigin;
        }
        conversation.syncedAt = timestamp;
        conversation.syncStatus = '已同步';
        if (!conversation.sourceCreatedAt && source.sourceCreatedAt)
          conversation.sourceCreatedAt = source.sourceCreatedAt;
        conversation.sourceMessages = structuredClone(
          source.sourceMessages || [],
        );
      }
      localConversations.set(source.id, conversation);
    }
    for (const source of result.occurrences || []) {
      const conversation = localConversations.get(source.conversationSourceId);
      if (!conversation) continue;
      const existing = workspace.sourceOccurrences.find(
        (item) =>
          item.id === source.id ||
          (item.conversationId === conversation.id &&
            item.sourceRecordId === source.sourceRecordId),
      );
      if (existing) continue;
      workspace.sourceOccurrences.push({
        id: source.id,
        conversationId: conversation.id,
        sourceTool: conversation.sourceTool,
        sourceRecordId: source.sourceRecordId,
        importedAt: timestamp,
        sourceFingerprint: source.sourceFingerprint,
        sourceContentFingerprint: source.sourceContentFingerprint,
        sourceSnapshot: source.sourceSnapshot,
      });
    }
    for (const source of result.tasks) {
      if (source.projectId !== projectId) continue;
      const sourceConversation = localConversations.get(source.conversationId);
      if (!sourceConversation) continue;
      if (!isTaskAfterRecordingStart(project, sourceConversation, source))
        continue;
      const occurrenceSource = result.occurrences?.find(
        (item) =>
          item.conversationSourceId === source.conversationId &&
          item.id === source.sourceOccurrenceIds[0],
      );
      const sourceRecordId =
        source.sourceRecordId || occurrenceSource?.sourceRecordId || source.id;
      const incomingFingerprint =
        occurrenceSource?.sourceFingerprint ||
        source.sourceContentFingerprint ||
        fingerprint(source.body);
      let occurrence = workspace.sourceOccurrences.find(
        (item) =>
          item.id === source.sourceOccurrenceIds[0] ||
          (item.conversationId === sourceConversation.id &&
            item.sourceRecordId === sourceRecordId),
      );
      if (!occurrence) {
        occurrence = {
          id: source.sourceOccurrenceIds[0] || makeId('occ'),
          conversationId: sourceConversation.id,
          sourceTool: sourceConversation.sourceTool,
          sourceRecordId,
          importedAt: timestamp,
          sourceFingerprint: incomingFingerprint,
          sourceContentFingerprint:
            occurrenceSource?.sourceContentFingerprint || incomingFingerprint,
          sourceSnapshot: occurrenceSource?.sourceSnapshot ?? source.body,
        };
        workspace.sourceOccurrences.push(occurrence);
      }
      const exclusion = sourceExclusion(
        workspace,
        projectId,
        sourceConversation.id,
        occurrence.sourceRecordId,
      );
      if (exclusion) continue;
      let task = workspace.tasks.find(
        (item) =>
          item.id === source.id ||
          (item.conversationId === sourceConversation.id &&
            item.sourceRecordId === sourceRecordId) ||
          (sourceRecordId === occurrence!.sourceRecordId &&
            item.sourceOccurrenceIds.includes(occurrence!.id)),
      );
      if (!task) {
        const id = workspace.tasks.some((item) => item.id === source.id)
          ? makeId('task')
          : source.id;
        task = {
          ...source,
          id,
          projectId,
          conversationId: sourceConversation.id,
          sourceOccurrenceIds: [occurrence.id],
          formalTaskRecognized: true,
          recordingEligible: true,
          localContentFingerprint: fingerprint({
            title: source.title,
            body: source.body,
            acceptance: source.acceptance,
          }),
          updatedAt: timestamp,
        };
        workspace.tasks.push(task);
        counts.tasks += 1;
        continue;
      }
      if (
        occurrence.sourceFingerprint === incomingFingerprint &&
        (!task.sourceContentFingerprint ||
          task.sourceContentFingerprint === incomingFingerprint)
      ) {
        occurrence.sourceFingerprint ||= incomingFingerprint;
        occurrence.sourceContentFingerprint ||=
          occurrenceSource?.sourceContentFingerprint || incomingFingerprint;
        occurrence.sourceSnapshot ??=
          occurrenceSource?.sourceSnapshot ?? source.body;
        continue;
      }
      const localFingerprint = fingerprint({
        title: task.title,
        body: task.body,
        acceptance: task.acceptance,
      });
      const locallyChanged = task.localContentFingerprint
        ? task.localContentFingerprint !== localFingerprint
        : Boolean(
            occurrence.sourceSnapshot &&
            task.body !== occurrence.sourceSnapshot,
          );
      occurrence.sourceFingerprint = incomingFingerprint;
      if (locallyChanged) {
        if (occurrence.conflictSourceFingerprint !== incomingFingerprint) {
          occurrence.conflictSourceFingerprint = incomingFingerprint;
          workspace.proposals.push({
            id: makeId('proposal'),
            projectId,
            type: '冲突',
            title: `Codex 来源任务变化：${task.title}`,
            reason:
              '来源消息已变化且本地任务有修改，保留本地内容，等待人工核对。',
            evidence: [sourceConversation.sourceConversationId, sourceRecordId],
            impact: '未覆盖本地任务，也未修改已导出快照。',
            diff: '对照原会话后决定保留本地版本或重新整理。',
            sourceTaskIds: [task.id],
            sourceVersions: { [task.id]: currentVersion(task) },
            requirementIds: [],
            featureModuleIds: [],
            status: '待审批',
            isDemo: false,
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        }
        counts.conflicts += 1;
        continue;
      }
      const contentChanged =
        task.title !== source.title || task.body !== source.body;
      task.title = source.title;
      task.body = source.body;
      task.acceptance = [...source.acceptance];
      task.analysisPending = true;
      task.sourceContentFingerprint = incomingFingerprint;
      task.localContentFingerprint = fingerprint({
        title: task.title,
        body: task.body,
        acceptance: task.acceptance,
      });
      occurrence.sourceContentFingerprint =
        occurrenceSource?.sourceContentFingerprint || incomingFingerprint;
      occurrence.sourceSnapshot =
        occurrenceSource?.sourceSnapshot ?? source.body;
      delete occurrence.conflictSourceFingerprint;
      if (contentChanged) {
        const version = currentVersion(task) + 1;
        task.versions.push({
          id: makeId('ver'),
          version,
          title: task.title,
          body: task.body,
          acceptance: [...task.acceptance],
          createdAt: source.updatedAt || timestamp,
          contentFingerprint: taskContentFingerprint(task),
        });
      }
      task.updatedAt = timestamp;
      counts.updated += 1;
    }
    mergeRecordingBaseline(
      project,
      [...localConversations.values()],
      timestamp,
    );
    for (const source of result.occurrences || []) {
      const conversation = localConversations.get(source.conversationSourceId);
      if (!conversation) continue;
      const occurrence = workspace.sourceOccurrences.find(
        (item) =>
          item.id === source.id ||
          (item.conversationId === conversation.id &&
            item.sourceRecordId === source.sourceRecordId),
      );
      if (
        !occurrence ||
        workspace.tasks.some((task) =>
          task.sourceOccurrenceIds.includes(occurrence.id),
        )
      )
        continue;
      occurrence.sourceFingerprint = source.sourceFingerprint;
      occurrence.sourceContentFingerprint = source.sourceContentFingerprint;
      occurrence.sourceSnapshot = source.sourceSnapshot;
    }
    return counts;
  }

  private importProtocolRecord(
    workspace: Workspace,
    projectId: string,
    record: ProjectProtocolRecord,
  ): 'imported' | 'updated' | 'unchanged' {
    const records = (workspace.protocolRecords ??= []);
    const existing = records.find((item) => item.id === record.id);
    if (existing?.projectId !== projectId && existing) {
      throw new ProjectProtocolError(
        'invalid-reference',
        '协议记录 ID 已属于其他项目',
      );
    }
    if (existing && existing.contentVersion > record.contentVersion)
      return 'unchanged';
    if (
      existing &&
      existing.contentVersion === record.contentVersion &&
      projectRecordContentKey(existing) !== projectRecordContentKey(record)
    ) {
      throw new ProjectProtocolError(
        'corrupt',
        '相同协议记录 ID 和版本包含不同内容',
      );
    }
    const changed =
      !existing || existing.contentVersion !== record.contentVersion;
    const stored: ProjectProtocolRecord =
      record.kind === 'development-receipt' ||
      record.kind === 'task-spec' ||
      record.kind === 'tool-setup-confirmation'
        ? { ...record, status: '已关联' }
        : structuredClone(record);
    if (existing)
      records[records.indexOf(existing)] = changed ? stored : existing;
    else records.push(stored);
    if (isProjectChangeRecord(stored)) {
      const changes = (workspace.projectChanges ??= []);
      const local = changes.find((item) => item.id === stored.id);
      if (!local) changes.push(structuredClone(stored));
      else if (stored.contentVersion > local.contentVersion)
        changes[changes.indexOf(local)] = structuredClone(stored);
    }
    if (!changed) return 'unchanged';
    if (
      stored.kind === 'development-receipt' ||
      stored.kind === 'execution-record'
    ) {
      const task = workspace.tasks.find(
        (item) => item.id === stored.taskId && item.projectId === projectId,
      );
      if (task) {
        if (stored.kind === 'development-receipt') {
          task.developmentReceiptIds = [
            ...new Set([...(task.developmentReceiptIds || []), stored.id]),
          ];
          if (stored.exportBatchId) task.exportBatchId ||= stored.exportBatchId;
        } else {
          task.executionRecordIds = [
            ...new Set([...(task.executionRecordIds || []), stored.id]),
          ];
        }
        task.analysisPending = true;
      }
    }
    if (stored.kind === 'task-spec') {
      const task = workspace.tasks.find(
        (item) => item.id === stored.taskId && item.projectId === projectId,
      );
      if (task && !task.exportBatchId && stored.exportBatchId)
        task.exportBatchId = stored.exportBatchId;
    }
    return existing ? 'updated' : 'imported';
  }

  private async readAnalysisCodeContext(
    projectPath: string,
  ): Promise<AnalysisCodeContext[]> {
    const contexts: AnalysisCodeContext[] = [];
    for (const relativePath of ['AGENTS.md', 'README.md', 'package.json']) {
      try {
        const content = await readFile(
          path.join(projectPath, relativePath),
          'utf8',
        );
        contexts.push({
          path: relativePath,
          content: content.slice(0, 50_000),
        });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
    }
    return contexts;
  }

  private queueAnalysisProposal(
    workspace: Workspace,
    projectId: string,
    input: AnalysisInput,
    item: AnalysisOutput['items'][number],
    title: string,
    reason: string,
    impact: string,
    type: Proposal['type'] = '需求匹配',
  ): void {
    const targetId =
      item.kind === 'requirement'
        ? item.requirementId || item.title
        : item.kind === 'module'
          ? item.moduleId || item.name
          : item.kind === 'task-link'
            ? item.taskId
            : item.sourceTaskIds.join(',');
    const key = `analysis:${item.kind}:${item.action}:${targetId}:${item.sourceRefs
      .map((ref) => `${ref.kind}:${ref.id}:${ref.version || ''}`)
      .sort()
      .join(',')}`;
    if (workspace.proposals.some((proposal) => proposal.evidence.includes(key)))
      return;
    const sourceTaskIds =
      item.kind === 'suggestion'
        ? item.sourceTaskIds
        : item.kind === 'task-link'
          ? [item.taskId]
          : analysisSourceTaskIds(input);
    const requirementIds = 'requirementIds' in item ? item.requirementIds : [];
    const featureModuleIds =
      'featureModuleIds' in item ? item.featureModuleIds : [];
    workspace.proposals.push({
      id: makeId('proposal'),
      projectId,
      type,
      title,
      reason,
      impact,
      diff: 'AI 整理候选，审批前不修改正式记录。',
      sourceTaskIds,
      sourceVersions: Object.fromEntries(
        sourceTaskIds.flatMap((taskId) => {
          const task = workspace.tasks.find((item) => item.id === taskId);
          return task ? [[taskId, currentVersion(task)]] : [];
        }),
      ),
      requirementIds,
      featureModuleIds,
      status: '待审批',
      isDemo: false,
      createdAt: nowIso(),
      updatedAt: nowIso(),
      evidence: [key, ...item.sourceRefs.map((ref) => `${ref.kind}:${ref.id}`)],
    });
  }

  private applyIncrementalAnalysisOutput(
    workspace: Workspace,
    projectId: string,
    input: AnalysisInput,
    output: AnalysisOutput,
    stagedRecordIds: string[],
  ): {
    requirements: number;
    modules: number;
    links: number;
    proposals: number;
  } {
    const counts = { requirements: 0, modules: 0, links: 0, proposals: 0 };
    const timestamp = nowIso();
    for (const item of output.items) {
      if (item.kind === 'suggestion') {
        this.queueAnalysisProposal(
          workspace,
          projectId,
          input,
          item,
          item.title,
          item.reason,
          item.impact,
          item.type,
        );
        counts.proposals += 1;
        continue;
      }
      if (item.confidence < ANALYSIS_AUTO_APPLY_CONFIDENCE) {
        this.queueAnalysisProposal(
          workspace,
          projectId,
          input,
          item,
          `AI 整理候选：${item.kind === 'requirement' ? item.title : item.kind === 'module' ? item.name : item.taskId}`,
          `置信度 ${item.confidence.toFixed(2)}，需要人工核对。`,
          '未自动修改正式需求、模块或任务关联。',
        );
        counts.proposals += 1;
        continue;
      }
      if (item.kind === 'requirement') {
        const existing =
          workspace.requirements.find(
            (requirement) => requirement.id === item.requirementId,
          ) ||
          (item.action === 'create'
            ? workspace.requirements.find(
                (requirement) =>
                  requirement.projectId === projectId &&
                  normalizeForDuplicate(requirement.title) ===
                    normalizeForDuplicate(item.title),
              )
            : undefined);
        if (!existing && item.action !== 'create') continue;
        const previous = existing ? structuredClone(existing) : undefined;
        const changedContent = Boolean(
          previous &&
          (previous.title !== item.title ||
            previous.description !== item.description ||
            previous.scope !== item.scope ||
            JSON.stringify(previous.acceptance) !==
              JSON.stringify(item.acceptance)),
        );
        if (existing?.status === '已确认' && changedContent) {
          this.queueAnalysisProposal(
            workspace,
            projectId,
            input,
            item,
            `已确认需求可能变化：${item.title}`,
            'AI 检测到内容变化，但未覆盖已确认需求。',
            '请对照原对话确认范围与验收标准。',
            '冲突',
          );
          counts.proposals += 1;
          continue;
        }
        if (existing) {
          if (!changedContent) continue;
          Object.assign(existing, {
            title: item.title,
            description: item.description,
            scope: item.scope,
            acceptance: [...item.acceptance],
            updatedAt: timestamp,
          });
        } else {
          workspace.requirements.push({
            id: makeId('requirement'),
            projectId,
            title: item.title,
            description: item.description,
            status: '待核实',
            scope: item.scope,
            acceptance: [...item.acceptance],
            pendingItems: [],
            featureModuleIds: [],
            taskIds: [],
            clarificationAnswers: [],
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        }
        const target = existing || workspace.requirements.at(-1)!;
        stagedRecordIds.push(
          this.stageProjectChange(
            workspace,
            projectId,
            'requirement-change',
            target.id,
            existing ? 'update' : 'create',
            structuredClone(target),
            previous,
            { sourceTool: 'Qoder', status: '已核对' },
          ).id,
        );
        counts.requirements += 1;
        continue;
      }
      if (item.kind === 'module') {
        const normalizedName = normalizeForDuplicate(item.name);
        const existing =
          workspace.featureModules.find(
            (module) => module.id === item.moduleId,
          ) ||
          (item.action === 'create'
            ? workspace.featureModules.find(
                (module) =>
                  module.projectId === projectId &&
                  (normalizeForDuplicate(module.name) === normalizedName ||
                    (module.aliases || []).some(
                      (alias) =>
                        normalizeForDuplicate(alias) === normalizedName,
                    )),
              )
            : undefined);
        if (!existing && item.action !== 'create') continue;
        const previous = existing ? structuredClone(existing) : undefined;
        if (existing) {
          existing.aliases = [
            ...new Set([...(existing.aliases || []), ...item.aliases]),
          ];
          if (item.action !== 'relate') existing.description = item.description;
          existing.requirementIds = [
            ...new Set([...existing.requirementIds, ...item.requirementIds]),
          ];
          existing.updatedAt = timestamp;
        } else {
          workspace.featureModules.push({
            id: makeId('module'),
            projectId,
            name: item.name,
            aliases: [...new Set(item.aliases)],
            description: item.description,
            requirementIds: [...item.requirementIds],
            createdAt: timestamp,
            updatedAt: timestamp,
          });
        }
        const target = existing || workspace.featureModules.at(-1)!;
        for (const requirementId of target.requirementIds) {
          const requirement = workspace.requirements.find(
            (item) => item.id === requirementId && item.projectId === projectId,
          );
          if (
            requirement &&
            !requirement.featureModuleIds.includes(target.id)
          ) {
            requirement.featureModuleIds.push(target.id);
          }
        }
        const { updatedAt: _previousUpdatedAt, ...previousContent } =
          previous || {};
        const { updatedAt: _targetUpdatedAt, ...targetContent } = target;
        if (
          !previous ||
          JSON.stringify(previousContent) !== JSON.stringify(targetContent)
        ) {
          stagedRecordIds.push(
            this.stageProjectChange(
              workspace,
              projectId,
              'module-change',
              target.id,
              existing ? 'update' : 'create',
              structuredClone(target),
              previous,
              { sourceTool: 'Qoder', status: '已核对' },
            ).id,
          );
          counts.modules += 1;
        }
        continue;
      }
      const linkedTask = workspace.tasks.find(
        (candidate) =>
          candidate.id === item.taskId && candidate.projectId === projectId,
      );
      if (!linkedTask) continue;
      const dependencies = [
        ...new Set([...linkedTask.dependencies, ...item.dependencies]),
      ];
      const dependencyError = validateTaskDependencies(
        linkedTask.id,
        dependencies,
        workspace.tasks,
      );
      if (dependencyError) {
        this.queueAnalysisProposal(
          workspace,
          projectId,
          input,
          item,
          `任务依赖待核对：${linkedTask.title}`,
          dependencyError,
          '未应用这组依赖。',
          '依赖',
        );
        counts.proposals += 1;
        continue;
      }
      linkedTask.dependencies = dependencies;
      linkedTask.requirementIds = [
        ...new Set([...linkedTask.requirementIds, ...item.requirementIds]),
      ];
      linkedTask.featureModuleIds = [
        ...new Set([...linkedTask.featureModuleIds, ...item.featureModuleIds]),
      ];
      for (const requirementId of linkedTask.requirementIds) {
        const requirement = workspace.requirements.find(
          (item) => item.id === requirementId,
        );
        if (requirement && !requirement.taskIds.includes(linkedTask.id))
          requirement.taskIds.push(linkedTask.id);
      }
      for (const moduleId of linkedTask.featureModuleIds) {
        const module = workspace.featureModules.find(
          (item) => item.id === moduleId,
        );
        if (module) {
          for (const requirementId of linkedTask.requirementIds) {
            if (!module.requirementIds.includes(requirementId))
              module.requirementIds.push(requirementId);
          }
        }
      }
      linkedTask.updatedAt = timestamp;
      counts.links += 1;
    }
    const taskIds = new Set(analysisSourceTaskIds(input));
    workspace.tasks.forEach((task) => {
      if (task.projectId === projectId && taskIds.has(task.id))
        task.analysisPending = false;
    });
    const changeIds = new Set(
      input.sources
        .filter((source) => source.ref.kind === 'change')
        .map((source) => source.ref.id),
    );
    for (const change of workspace.projectChanges || []) {
      if (change.projectId === projectId && changeIds.has(change.id))
        change.status = '已核对';
    }
    return counts;
  }

  private async performIncrementalAnalysis(
    kind: WorkspaceKind,
    projectId: string,
  ): Promise<void> {
    let runId: string | undefined;
    const controller = new AbortController();
    this.analysisControllers.set(projectId, controller);
    try {
      const initial = await this.store.load(kind);
      const project = initial.projects.find((item) => item.id === projectId);
      if (!project || project.accessStatus !== '已登记') return;
      const codeContext = await this.readAnalysisCodeContext(project.path);
      const input = buildIncrementalAnalysisInput(
        initial,
        projectId,
        codeContext,
      );
      if (!incrementalAnalysisHasWork(input)) return;
      const fingerprint = analysisInputFingerprint(input);
      if (initial.analysisCaches?.[projectId] === fingerprint) {
        const cached = await this.store.update(kind, (workspace) => {
          const taskIds = new Set(analysisSourceTaskIds(input));
          workspace.tasks.forEach((task) => {
            if (task.projectId === projectId && taskIds.has(task.id))
              task.analysisPending = false;
          });
          const changeIds = new Set(
            input.sources
              .filter((source) => source.ref.kind === 'change')
              .map((source) => source.ref.id),
          );
          for (const change of workspace.projectChanges || []) {
            if (change.projectId === projectId && changeIds.has(change.id))
              change.status = '已核对';
          }
        });
        this.emitWorkspace(cached, '已更新');
        return;
      }
      const running = await this.store.update(kind, (workspace) => {
        const run: AnalysisRun = {
          id: makeId('run'),
          projectId,
          mode: 'adapter',
          status: '运行中',
          scope: '统一刷新',
          input: fingerprint,
          sourceKeys: analysisSourceKeys(input),
          output: '正在整理新增或变化资料',
          proposalIds: [],
          isDemo: false,
          createdAt: nowIso(),
        };
        workspace.analysisRuns.push(run);
        runId = run.id;
      });
      this.emitWorkspace(running, '整理中');
      const output = validateAnalysisOutput(
        await this.analyzer(input, {
          cwd: project.path,
          timeoutMs: this.analysisTimeoutMs,
          signal: controller.signal,
        }),
        input,
      );
      const current = await this.store.load(kind);
      const currentProject = current.projects.find(
        (item) => item.id === projectId,
      );
      if (!currentProject || currentProject.accessStatus !== '已登记') return;
      const currentInput = buildIncrementalAnalysisInput(
        current,
        projectId,
        await this.readAnalysisCodeContext(currentProject.path),
      );
      if (analysisInputFingerprint(currentInput) !== fingerprint) {
        throw new Error(
          '来源或相关上下文已变化，本次整理结果未应用，等待下次刷新',
        );
      }
      const stagedRecordIds: string[] = [];
      await this.store.update(kind, (workspace) => {
        const counts = this.applyIncrementalAnalysisOutput(
          workspace,
          projectId,
          input,
          output,
          stagedRecordIds,
        );
        workspace.analysisCaches ??= {};
        workspace.analysisCaches[projectId] = fingerprint;
        const run = workspace.analysisRuns.find((item) => item.id === runId);
        if (run) {
          run.status = '成功';
          run.output = `整理需求 ${counts.requirements}、模块 ${counts.modules}、任务关联 ${counts.links}；待处理 ${counts.proposals}。`;
          run.finishedAt = nowIso();
        }
        const qoder = workspace.projects
          .find((item) => item.id === projectId)
          ?.toolSetups?.find((item) => item.tool === 'Qoder');
        if (qoder) {
          qoder.analysis = {
            status: '可调用',
            checkedAt: nowIso(),
            detail: '本次本地增量整理调用成功',
          };
        }
      });
      for (const recordId of stagedRecordIds) {
        await this.publishProjectChange(kind, projectId, recordId);
      }
      const latest = await this.store.load(kind);
      this.emitWorkspace(latest, '已更新');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const failed = await this.store.update(kind, (workspace) => {
        let run = runId
          ? workspace.analysisRuns.find((item) => item.id === runId)
          : undefined;
        if (!run) {
          run = {
            id: makeId('run'),
            projectId,
            mode: 'adapter',
            status: '运行中',
            scope: '统一刷新',
            input: '读取待整理资料',
            output: '',
            proposalIds: [],
            isDemo: false,
            createdAt: nowIso(),
          };
          workspace.analysisRuns.push(run);
          runId = run.id;
        }
        run.status = controller.signal.aborted ? '已取消' : '失败';
        run.error = message;
        run.output = controller.signal.aborted
          ? '用户取消，资料保留待整理'
          : '未修改正式整理结果，资料保留待整理';
        run.finishedAt = nowIso();
        const qoder = workspace.projects
          .find((item) => item.id === projectId)
          ?.toolSetups?.find((item) => item.tool === 'Qoder');
        if (qoder) {
          qoder.analysis = {
            status: controller.signal.aborted
              ? '待检查'
              : analysisFailureStatus(message),
            checkedAt: nowIso(),
            detail: message,
          };
        }
      });
      this.emitWorkspace(
        failed,
        controller.signal.aborted ? '待整理' : '失败·重试',
      );
    } finally {
      this.analysisControllers.delete(projectId);
    }
  }

  private queueProjectAnalysis(
    kind: WorkspaceKind,
    projectId: string,
  ): Promise<void> {
    if (kind !== 'real') return Promise.resolve();
    const existing = this.analysisInFlight.get(projectId);
    if (existing) return existing;
    const operation = this.performIncrementalAnalysis(kind, projectId).finally(
      () => {
        if (this.analysisInFlight.get(projectId) === operation)
          this.analysisInFlight.delete(projectId);
      },
    );
    this.analysisInFlight.set(projectId, operation);
    return operation;
  }

  async whenAnalysisSettled(projectId: string): Promise<void> {
    await this.analysisInFlight.get(projectId);
  }

  async installRules(
    kind: WorkspaceKind,
    projectId: string,
  ): Promise<
    ApiResult<{ workspace: Workspace; result: ProjectRulesInstallResult }>
  > {
    return guarded(async () => {
      if (kind === 'demo') throw new Error('演示工作区不写入项目规则');
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const project = workspace.projects.find((item) => item.id === projectId);
      if (!project || project.accessStatus !== '已登记')
        throw new Error('项目不存在或路径失效');
      const tools = (project.toolSetups || []).map((item) => item.tool);
      const result = await installProjectRules(
        project.path,
        project.id,
        project.protocolDirectory,
        tools,
      );
      const inspection = await inspectProjectRules(
        project.path,
        project.id,
        project.protocolDirectory,
        tools,
      );
      const files = await this.projectFiles.read(
        project.path,
        project.id,
        project.protocolDirectory,
      );
      const checks = await Promise.all(
        tools.map(async (tool) => ({
          tool,
          result: await this.inspectToolConfirmation(
            project,
            tool,
            files,
            inspection,
          ),
        })),
      );
      const updated = await this.store.update(kind, (current) => {
        const target = current.projects.find((item) => item.id === projectId);
        if (!target) return;
        target.protocolDirectory ??= '.project-task-manager';
        target.collaboration = {
          status: inspection.ready ? '基础准备完成' : '需要修复',
          rulesVersion: PROJECT_RULES_VERSION,
          checkedAt: nowIso(),
          evidence: inspection.evidence,
          error: inspection.missing.join('；') || undefined,
        };
        target.deployment.rules = inspection.ready ? '已接入' : '未接入';
        for (const check of checks) {
          const setup = target.toolSetups?.find(
            (item) => item.tool === check.tool,
          );
          if (!setup) continue;
          setup.status = check.result.status;
          setup.rulesVersion = PROJECT_RULES_VERSION;
          setup.checkedAt = check.result.checkedAt;
          setup.evidence = check.result.evidence;
          setup.error = check.result.error;
          setup.confirmationId = check.result.confirmationId;
          if (check.result.status === '已设置')
            setup.confirmedAt = check.result.checkedAt;
        }
        target.deployment.tools = target.toolSetups?.some(
          (item) => item.status === '已设置',
        )
          ? '已连接'
          : '未接入';
      });
      return { workspace: updated, result };
    });
  }

  private projectPathIdentity(projectPath: string): string {
    return createHash('sha256')
      .update(normalizedPath(projectPath))
      .digest('hex');
  }

  async prepareToolSetup(
    kind: WorkspaceKind,
    projectId: string,
    tool: AiTool,
  ): Promise<ApiResult<{ workspace: Workspace; request: ToolSetupRequest }>> {
    return guarded(async () => {
      const parsed = toolIdentitySchema.parse({ projectId, tool });
      if (kind === 'demo') throw new Error('演示工作区不生成真实接入确认');
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const project = workspace.projects.find((item) => item.id === projectId);
      if (!project || project.accessStatus !== '已登记')
        throw new Error('项目不存在或路径失效');
      const tools = [
        ...new Set([
          ...(project.toolSetups || []).map((item) => item.tool),
          parsed.tool,
        ]),
      ];
      const installed = await installProjectRules(
        project.path,
        project.id,
        project.protocolDirectory,
        tools,
      );
      const inspection = await inspectProjectRules(
        project.path,
        project.id,
        project.protocolDirectory,
        tools,
      );
      if (!inspection.ready)
        throw new Error(`协作文件尚未就绪：${inspection.missing.join('；')}`);
      const files = await this.projectFiles.read(
        project.path,
        project.id,
        project.protocolDirectory,
      );
      const existingChecks = await Promise.all(
        (project.toolSetups || [])
          .filter((item) => item.tool !== parsed.tool)
          .map(async (setup) => ({
            tool: setup.tool,
            result: await this.inspectToolConfirmation(
              project,
              setup.tool,
              files,
              inspection,
            ),
          })),
      );
      const existingSetup = (project.toolSetups || []).find(
        (item) => item.tool === parsed.tool,
      );
      const currentCheck = await this.inspectToolConfirmation(
        project,
        parsed.tool,
        files,
        inspection,
      );
      const reuseRequest = Boolean(
        existingSetup?.requestId &&
        (existingSetup.status === '待工具确认' ||
          currentCheck.status === '已设置'),
      );
      const preserveCurrent = reuseRequest && currentCheck.status === '已设置';
      const candidateRecord = files.records.find(
        (item) =>
          item.record.kind === 'tool-setup-confirmation' &&
          item.record.tool === parsed.tool &&
          item.record.requestId === existingSetup?.requestId,
      )?.record;
      const confirmedRecord =
        candidateRecord?.kind === 'tool-setup-confirmation'
          ? candidateRecord
          : undefined;
      const requestId = reuseRequest
        ? existingSetup!.requestId!
        : makeId('setup-request');
      const record: ToolSetupConfirmationRecord = {
        protocol: 'project-task-manager',
        version: 1,
        id: reuseRequest
          ? existingSetup!.confirmationId || makeId('setup-confirmation')
          : makeId('setup-confirmation'),
        projectId: project.id,
        sourceTool: parsed.tool,
        createdAt:
          preserveCurrent && confirmedRecord
            ? confirmedRecord.createdAt
            : nowIso(),
        contentVersion: 1,
        status: '已提交',
        kind: 'tool-setup-confirmation',
        tool: parsed.tool,
        requestId,
        rulesVersion: PROJECT_RULES_VERSION,
        projectPathIdentity: this.projectPathIdentity(project.path),
        files:
          preserveCurrent && confirmedRecord
            ? confirmedRecord.files
            : installed.managedFiles.filter(
                (file) =>
                  file.path === 'AGENTS.md' ||
                  file.path.endsWith('/write-record.cjs') ||
                  file.path === toolRuleEntry(parsed.tool),
              ),
        checks: [],
        summary: '待填写实际检查结果',
        content: '待填写实际读取、配置和未验证能力',
      };
      const request: ToolSetupRequest = {
        requestId,
        projectId: project.id,
        tool: parsed.tool,
        rulesVersion: PROJECT_RULES_VERSION,
        projectPath: project.path,
        projectPathIdentity: record.projectPathIdentity,
        protocolDirectory: project.protocolDirectory || '.project-task-manager',
        instruction: '',
      };
      request.instruction = toolSetupInstruction(
        request,
        installed.managedFiles,
        record,
      );
      const updated = await this.store.update(kind, (current) => {
        const target = current.projects.find((item) => item.id === projectId);
        if (!target) throw new Error('项目不存在');
        target.protocolDirectory ??= '.project-task-manager';
        target.collaboration = {
          status: '基础准备完成',
          rulesVersion: PROJECT_RULES_VERSION,
          checkedAt: nowIso(),
          evidence: inspection.evidence,
        };
        target.deployment.rules = '已接入';
        const setups = (target.toolSetups ||= []);
        for (const check of existingChecks) {
          const existing = setups.find((item) => item.tool === check.tool);
          if (!existing) continue;
          existing.status = check.result.status;
          existing.checkedAt = check.result.checkedAt;
          existing.evidence = check.result.evidence;
          existing.error = check.result.error;
          existing.confirmationId = check.result.confirmationId;
        }
        let setup = setups.find((item) => item.tool === parsed.tool);
        if (!setup) {
          setup = initialToolSetup(parsed.tool);
          setups.push(setup);
        }
        if (!preserveCurrent) {
          setup.status = '待工具确认';
          setup.rulesVersion = PROJECT_RULES_VERSION;
          setup.requestId = requestId;
          setup.confirmationId = record.id;
          setup.confirmedAt = undefined;
          setup.checkedAt = nowIso();
          setup.evidence = inspection.evidence;
          setup.error = undefined;
        }
        target.deployment.tools = setups.some(
          (item) => item.status === '已设置',
        )
          ? '已连接'
          : '未接入';
      });
      return { workspace: updated, request };
    });
  }

  private async inspectToolConfirmation(
    project: Project,
    tool: AiTool,
    files: ProjectFilesReadResult,
    inspection: ProjectRulesInspection,
  ): Promise<ToolSetupCheckResult> {
    const setup = project.toolSetups?.find((item) => item.tool === tool);
    const requestId = setup?.requestId;
    const candidates = files.records.filter(
      (item) =>
        item.record.kind === 'tool-setup-confirmation' &&
        item.record.tool === tool &&
        (!requestId || item.record.requestId === requestId),
    );
    const candidate = candidates
      .sort((left, right) =>
        left.record.createdAt.localeCompare(right.record.createdAt),
      )
      .at(-1);
    if (!inspection.ready) {
      return {
        status: '需要修复',
        checkedAt: nowIso(),
        evidence: inspection.evidence,
        error: inspection.missing.join('；'),
      };
    }
    if (!candidate || candidate.record.kind !== 'tool-setup-confirmation') {
      const damaged = files.issues.find(
        (issue) => issue.recordId && issue.recordId === setup?.confirmationId,
      );
      return {
        status: damaged ? '需要修复' : requestId ? '待工具确认' : '尚未设置',
        checkedAt: nowIso(),
        evidence: inspection.evidence,
        error:
          damaged?.message ||
          (requestId ? '尚未找到本次接入确认记录' : '请先生成接入指令'),
      };
    }
    const record = candidate.record;
    try {
      validateProjectRecord(record);
      if (!candidate.indexed) throw new Error('接入确认尚未写入有效索引');
      if (
        record.projectPathIdentity !== this.projectPathIdentity(project.path) ||
        record.rulesVersion !== PROJECT_RULES_VERSION ||
        record.projectId !== project.id ||
        record.tool !== tool ||
        record.requestId !== requestId ||
        !record.checks.includes('已核对项目身份') ||
        !record.checks.includes('已核对规则文件指纹') ||
        !record.checks.includes('已确认工具规则入口') ||
        record.summary.startsWith('待填写') ||
        record.content.startsWith('待填写') ||
        !record.files.some((item) => item.path === 'AGENTS.md') ||
        !record.files.some((item) => item.path.endsWith('/write-record.cjs')) ||
        !record.files.some((item) => item.path === toolRuleEntry(tool))
      ) {
        throw new Error('接入确认内容、检查项、工具入口或规则版本不完整');
      }
      for (const file of record.files) {
        const relative = path.normalize(file.path);
        if (path.isAbsolute(relative) || relative.startsWith('..'))
          throw new Error('接入确认包含无效文件路径');
        const raw = await readFile(path.join(project.path, relative), 'utf8');
        if (createHash('sha256').update(raw).digest('hex') !== file.sha256)
          throw new Error(`受管文件已变化：${file.path}`);
      }
      return {
        status: '已设置',
        checkedAt: nowIso(),
        evidence: [
          ...inspection.evidence,
          '接入确认与项目、工具、请求和文件指纹一致',
        ],
        confirmationId: record.id,
      };
    } catch (error) {
      return {
        status: '需要修复',
        checkedAt: nowIso(),
        evidence: inspection.evidence,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async checkToolSetup(
    kind: WorkspaceKind,
    projectId: string,
    tool: AiTool,
  ): Promise<
    ApiResult<{ workspace: Workspace; result: ToolSetupCheckResult }>
  > {
    return guarded(async () => {
      const parsed = toolIdentitySchema.parse({ projectId, tool });
      if (kind === 'demo') throw new Error('演示工作区不检查真实接入确认');
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const project = workspace.projects.find((item) => item.id === projectId);
      if (!project || project.accessStatus !== '已登记')
        throw new Error('项目不存在或路径失效');
      const tools = (project.toolSetups || []).map((item) => item.tool);
      const inspection = await inspectProjectRules(
        project.path,
        project.id,
        project.protocolDirectory,
        tools,
      );
      const files = await this.projectFiles.read(
        project.path,
        project.id,
        project.protocolDirectory,
      );
      const result = await this.inspectToolConfirmation(
        project,
        parsed.tool,
        files,
        inspection,
      );
      const updated = await this.store.update(kind, (current) => {
        const target = current.projects.find((item) => item.id === projectId);
        if (!target) throw new Error('项目不存在');
        target.collaboration = {
          status: inspection.ready ? '基础准备完成' : '需要修复',
          rulesVersion: PROJECT_RULES_VERSION,
          checkedAt: result.checkedAt,
          evidence: inspection.evidence,
          error: inspection.missing.join('；') || undefined,
        };
        const setups = (target.toolSetups ||= []);
        let state = setups.find((item) => item.tool === parsed.tool);
        if (!state) {
          state = initialToolSetup(parsed.tool);
          setups.push(state);
        }
        state.status = result.status;
        state.checkedAt = result.checkedAt;
        state.evidence = result.evidence;
        state.error = result.error;
        state.confirmationId = result.confirmationId;
        if (result.status === '已设置') state.confirmedAt = result.checkedAt;
        target.deployment.tools = setups.some(
          (item) => item.status === '已设置',
        )
          ? '已连接'
          : '未接入';
      });
      return { workspace: updated, result };
    });
  }

  async removeTool(
    kind: WorkspaceKind,
    projectId: string,
    tool: AiTool,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      toolIdentitySchema.parse({ projectId, tool });
      return this.store.update(kind, (workspace) => {
        const project = workspace.projects.find(
          (item) => item.id === projectId,
        );
        if (!project) throw new Error('项目不存在');
        project.toolSetups = (project.toolSetups || []).filter(
          (item) => item.tool !== tool,
        );
        project.deployment.tools = project.toolSetups.some(
          (item) => item.status === '已设置',
        )
          ? '已连接'
          : '未接入';
      });
    });
  }

  async sync(
    kind: WorkspaceKind,
    projectId?: string,
    mode: 'startup' | 'manual' | 'demo' = 'manual',
  ): Promise<ApiResult<Workspace>> {
    try {
      if (this.workspaceSwitchInProgress)
        throw new Error('工作区切换期间不执行同步');
      await this.workspaceSwitch.catch(() => undefined);
      const initial = await this.store.load(kind);
      this.acceptance?.assertWorkspace(initial);
      if (kind !== initial.kind) throw new Error('工作区类型不匹配');
      const targets = initial.projects.filter(
        (item) =>
          item.accessStatus !== '已移除' &&
          (!projectId || item.id === projectId) &&
          !this.removingProjects.has(`${kind}:${item.id}`),
      );
      if (projectId && !targets.length) throw new Error('项目不存在或已移除');
      const allKey = `${kind}:all`;
      if (projectId) {
        const allInFlight = this.syncInFlight.get(allKey);
        if (allInFlight) return ok(await allInFlight);
        const key = `${kind}:${projectId}`;
        const existing = this.syncInFlight.get(key);
        if (existing) return ok(await existing);
        const operation = this.performSync(kind, projectId, mode);
        const tracked = operation.finally(() => {
          if (this.syncInFlight.get(key) === tracked)
            this.syncInFlight.delete(key);
        });
        this.syncInFlight.set(key, tracked);
        return ok(await tracked);
      }
      const allInFlight = this.syncInFlight.get(allKey);
      if (allInFlight) return ok(await allInFlight);
      const skipped = new Set(
        targets
          .filter((item) => this.syncInFlight.has(`${kind}:${item.id}`))
          .map((item) => item.id),
      );
      const operation = (async () => {
        await Promise.all(
          [...skipped].map((id) => this.syncInFlight.get(`${kind}:${id}`)),
        );
        return this.performSync(kind, undefined, mode, skipped);
      })();
      const tracked = operation.finally(() => {
        if (this.syncInFlight.get(allKey) === tracked)
          this.syncInFlight.delete(allKey);
        for (const target of targets) {
          const key = `${kind}:${target.id}`;
          if (this.syncInFlight.get(key) === tracked)
            this.syncInFlight.delete(key);
        }
      });
      this.syncInFlight.set(allKey, tracked);
      for (const target of targets) {
        if (!skipped.has(target.id))
          this.syncInFlight.set(`${kind}:${target.id}`, tracked);
      }
      return ok(await tracked);
    } catch (error) {
      return fail(error);
    }
  }

  private async performSync(
    kind: WorkspaceKind,
    projectId: string | undefined,
    mode: 'startup' | 'manual' | 'demo',
    excludedProjects: ReadonlySet<string> = new Set(),
  ): Promise<Workspace> {
    const initial = await this.store.load(kind);
    const projects = initial.projects.filter(
      (item) =>
        item.accessStatus !== '已移除' &&
        !this.removingProjects.has(`${kind}:${item.id}`) &&
        (!projectId || item.id === projectId) &&
        !excludedProjects.has(item.id),
    );
    if (kind !== 'demo' && excludedProjects.size > 0 && projects.length === 0) {
      return initial;
    }

    const preparations = await Promise.all(
      projects.map(async (project): Promise<ProjectSyncPreparation> => {
        const preparation: ProjectSyncPreparation = {
          projectId: project.id,
          projectPath: project.path,
          pathAvailable: true,
          codexConnected: false,
          sentRecordIds: [],
          failedOutbox: [],
          errors: [],
          successfulStages: 0,
        };
        try {
          const info = await stat(project.path);
          if (!info.isDirectory()) throw new Error('项目路径不是目录');
        } catch (error) {
          preparation.pathAvailable = false;
          const code = (error as NodeJS.ErrnoException).code;
          preparation.errors.push(
            code === 'EACCES' || code === 'EPERM'
              ? `项目路径无权限访问：${project.path}`
              : `项目路径不存在或不可访问：${project.path}`,
          );
          return preparation;
        }
        const pending = (initial.outbox || []).filter(
          (item) => item.projectId === project.id,
        );
        for (const item of pending) {
          try {
            const filePath = await this.projectFiles.writeRecord(
              project.path,
              project.id,
              item.record,
              project.protocolDirectory,
              { retries: 2, retryDelayMs: 0 },
            );
            preparation.sentRecordIds.push(item.recordId);
            preparation.writtenDirectoryName = path.basename(
              path.dirname(filePath),
            );
            preparation.successfulStages += 1;
          } catch (error) {
            const message =
              error instanceof Error ? error.message : String(error);
            preparation.failedOutbox.push({
              recordId: item.recordId,
              error: message,
            });
            preparation.errors.push(`待发送记录 ${item.recordId}：${message}`);
          }
        }
        try {
          preparation.files = await this.projectFiles.read(
            project.path,
            project.id,
            project.protocolDirectory,
          );
          preparation.successfulStages += 1;
          for (const issue of preparation.files.issues) {
            preparation.errors.push(`${issue.code}：${issue.message}`);
          }
        } catch (error) {
          preparation.errors.push(
            `项目协议读取失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
        try {
          preparation.inspection = await inspectProjectRules(
            project.path,
            project.id,
            project.protocolDirectory,
            (project.toolSetups || []).map((item) => item.tool),
          );
          preparation.successfulStages += 1;
        } catch (error) {
          preparation.errors.push(
            `协作文件检查失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
        if (preparation.files && preparation.inspection) {
          preparation.toolChecks = await Promise.all(
            (project.toolSetups || []).map(async (setup) => ({
              tool: setup.tool,
              result: await this.inspectToolConfirmation(
                project,
                setup.tool,
                preparation.files!,
                preparation.inspection!,
              ),
            })),
          );
        }
        try {
          preparation.adapterResult = await this.codexSource.fetch(
            initial,
            project.id,
          );
          preparation.codexConnected = true;
          preparation.successfulStages += 1;
        } catch (error) {
          preparation.errors.push(
            `Codex 采集失败：${error instanceof Error ? error.message : String(error)}`,
          );
        }
        return preparation;
      }),
    );

    const updated = await this.store.update(kind, (workspace) => {
      let importedConversations = 0;
      let importedRecords = 0;
      let importedTasks = 0;
      const details: string[] = [];
      let successfulStages = 0;
      for (const preparation of preparations) {
        const project = workspace.projects.find(
          (item) => item.id === preparation.projectId,
        );
        if (
          !project ||
          project.accessStatus === '已移除' ||
          normalizedPath(project.path) !==
            normalizedPath(preparation.projectPath)
        ) {
          preparation.errors.push('同步期间项目路径已变化，本次采集结果未应用');
          continue;
        }
        successfulStages += preparation.successfulStages;
        project.accessStatus = preparation.pathAvailable
          ? '已登记'
          : '路径失效';
        if (preparation.inspection) {
          project.collaboration = {
            status: preparation.inspection.ready ? '基础准备完成' : '需要修复',
            rulesVersion: PROJECT_RULES_VERSION,
            checkedAt: nowIso(),
            evidence: preparation.inspection.evidence,
            error: preparation.inspection.missing.join('；') || undefined,
          };
          project.deployment.rules = preparation.inspection.ready
            ? '已接入'
            : '未接入';
          if (!preparation.inspection.ready) {
            for (const setup of project.toolSetups || []) {
              if (setup.status === '已设置') setup.status = '需要修复';
            }
          }
        }
        for (const check of preparation.toolChecks || []) {
          const setup = project.toolSetups?.find(
            (item) => item.tool === check.tool,
          );
          if (!setup) continue;
          setup.status = check.result.status;
          setup.checkedAt = check.result.checkedAt;
          setup.evidence = check.result.evidence;
          setup.error = check.result.error;
          setup.confirmationId = check.result.confirmationId;
          if (check.result.status === '已设置')
            setup.confirmedAt = check.result.checkedAt;
        }
        if (preparation.codexConnected) {
          const codex = project.toolSetups?.find(
            (item) => item.tool === 'Codex',
          );
          if (codex) {
            const count = preparation.adapterResult?.conversations.length || 0;
            codex.history = {
              status: count > 0 ? '已读取对话' : '没有历史对话',
              checkedAt: nowIso(),
              detail: preparation.adapterResult?.detail,
            };
          }
        } else {
          const codex = project.toolSetups?.find(
            (item) => item.tool === 'Codex',
          );
          if (codex) {
            codex.history = {
              status: '读取失败',
              checkedAt: nowIso(),
              detail: preparation.errors.find((item) => item.includes('Codex')),
            };
          }
        }
        project.deployment.tools = project.toolSetups?.some(
          (item) => item.status === '已设置',
        )
          ? '已连接'
          : '未接入';
        if (preparation.files)
          project.protocolDirectory = preparation.files.directoryName;
        if (preparation.writtenDirectoryName)
          project.protocolDirectory = preparation.writtenDirectoryName;
        if (preparation.sentRecordIds.length) {
          workspace.outbox = workspace.outbox?.filter(
            (item) => !preparation.sentRecordIds.includes(item.recordId),
          );
          for (const recordId of preparation.sentRecordIds) {
            const change = workspace.projectChanges?.find(
              (item) => item.id === recordId,
            );
            if (change && change.status !== '已核对') change.status = '已提交';
          }
        }
        for (const failure of preparation.failedOutbox) {
          const item = workspace.outbox?.find(
            (entry) => entry.recordId === failure.recordId,
          );
          if (!item) continue;
          item.status = '失败';
          item.attempts += 1;
          item.lastAttemptAt = nowIso();
          item.lastError = failure.error;
          const change = workspace.projectChanges?.find(
            (entry) => entry.id === failure.recordId,
          );
          if (change) change.status = '待同步';
        }
        const seenIssues = new Set<string>();
        if (preparation.files) {
          const files =
            preparation.files?.records.filter((item) => item.indexed) || [];
          const blockedIds = new Set(
            (preparation.files?.issues || []).flatMap((issue) =>
              issue.recordId ? [issue.recordId] : [],
            ),
          );
          for (const issue of preparation.files.issues) {
            this.registerProtocolIssue(
              workspace,
              project.id,
              {
                code: issue.code,
                message: issue.message,
                filePath: issue.filePath,
                recordId: issue.recordId,
              },
              seenIssues,
            );
          }
          for (const file of files) {
            if (blockedIds.has(file.record.id)) continue;
            try {
              const context = this.projectReferenceContext(
                workspace,
                project.id,
              );
              context.executionRecords = [
                ...(context.executionRecords || []),
                ...files
                  .map((item) => item.record)
                  .filter((record) => record.kind === 'execution-record'),
              ];
              validateProjectRecordReferences(file.record, context);
              const outcome = this.importProtocolRecord(
                workspace,
                project.id,
                file.record,
              );
              if (outcome !== 'unchanged') importedRecords += 1;
            } catch (error) {
              const protocolError =
                error instanceof ProjectProtocolError
                  ? error
                  : new ProjectProtocolError(
                      'corrupt',
                      error instanceof Error ? error.message : String(error),
                    );
              this.registerProtocolIssue(
                workspace,
                project.id,
                {
                  code: protocolError.code,
                  message: protocolError.message,
                  filePath: file.filePath,
                  recordId: file.record.id,
                  kind: file.record.kind,
                },
                seenIssues,
                file.record,
              );
              preparation.errors.push(
                `${protocolError.code}：${protocolError.message}`,
              );
            }
          }
        }
        if (preparation.adapterResult) {
          const counts = this.importAdapterResult(
            workspace,
            project.id,
            preparation.adapterResult,
          );
          importedConversations += counts.conversations;
          importedTasks += counts.tasks;
          details.push(`${project.name}：${preparation.adapterResult.detail}`);
        }
        for (const issue of workspace.protocolIssues || []) {
          if (issue.projectId !== project.id || issue.status !== '待核对')
            continue;
          const key = `${issue.code}\u0000${issue.recordId || ''}\u0000${issue.filePath || ''}\u0000${issue.message}`;
          if (!seenIssues.has(key)) issue.status = '已解决';
        }
        project.deployment.firstSync = preparation.errors.length
          ? '部分成功'
          : '成功';
        if (preparation.errors.length)
          details.push(`${project.name}：${preparation.errors.join('；')}`);
      }
      const status = preparations.some((item) => item.errors.length)
        ? successfulStages > 0
          ? '部分成功'
          : '失败'
        : '成功';
      workspace.syncRuns.push({
        id: makeId('sync'),
        projectId: projectId || 'all',
        mode,
        status,
        detail: preparations.length
          ? `新增会话 ${importedConversations}、任务候选 ${importedTasks}、协议记录 ${importedRecords}。${details.join('；')}`
          : excludedProjects.size
            ? '同范围同步已在进行，本次合并等待，未重复采集。'
            : '没有已登记项目，未执行同步。',
        createdAt: nowIso(),
      });
    });
    if (kind === 'real') {
      for (const project of updated.projects) {
        if (
          !projects.some((target) => target.id === project.id) ||
          project.accessStatus !== '已登记'
        )
          continue;
        const input = buildIncrementalAnalysisInput(updated, project.id, []);
        const sourceKeys = analysisSourceKeys(input);
        const alreadyAttempted = updated.analysisRuns.some(
          (run) =>
            run.projectId === project.id &&
            run.mode === 'adapter' &&
            JSON.stringify(run.sourceKeys) === JSON.stringify(sourceKeys),
        );
        if (incrementalAnalysisHasWork(input) && !alreadyAttempted) {
          void this.queueProjectAnalysis(kind, project.id);
        }
      }
    }
    return updated;
  }

  async exportTasks(
    kind: WorkspaceKind,
    input: ExportTasksInput,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const parsed = exportSchema.parse(input);
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const project = workspace.projects.find(
        (item) => item.id === parsed.projectId,
      );
      if (!project) throw new Error('项目不存在');
      if (project.accessStatus === '已移除') throw new Error('项目已移除');
      const selectedIds = [...new Set(parsed.taskIds)];
      const selected = workspace.tasks.filter((item) =>
        selectedIds.includes(item.id),
      );
      if (selected.length !== selectedIds.length)
        throw new Error('选择中包含不存在的任务');
      if (selected.some((item) => item.projectId !== parsed.projectId))
        throw new Error('不能跨项目导出');
      for (const task of selected) {
        const version = task.versions.at(-1)?.version || 1;
        if (parsed.versions[task.id] !== version)
          throw new Error(`任务“${task.title}”版本已变化，请重新预览`);
      }
      const readable = selected.filter(hasReadableExportTask);
      if (!readable.length) throw new Error('所选任务的标题和正文均为空');
      if (parsed.directory && !path.isAbsolute(parsed.directory))
        throw new Error('导出目录必须是绝对路径');
      const directory = path.resolve(
        parsed.directory ||
          workspace.settings.defaultExportDirectory ||
          app.getPath('downloads'),
      );
      this.acceptance?.assertExportPath(directory);
      await mkdir(directory, { recursive: true });
      const ordered = sortTasksByDependency(readable);
      const identity =
        kind === 'real'
          ? await this.inspectProjectIdentity(kind, project.path)
          : undefined;
      const collaborationSafe = Boolean(
        kind === 'demo' ||
        (identity?.ok &&
          identity.data?.accessible &&
          identity.data.relation !== 'conflict' &&
          identity.data.relation !== 'unreadable' &&
          identity.data.project?.id === project.id),
      );
      const timestamp = localFileTimestamp(nowIso());
      let output: string;
      let fileName: string;
      let content: string | undefined;
      if (parsed.format === 'merged') {
        content = `${projectCollaborationNote(project, collaborationSafe)}\n\n---\n\n${ordered.map((task) => taskMarkdown(task)).join('\n\n---\n\n')}`;
        const written = await writeFileExclusive(
          directory,
          `${safeFileName(project.name)}-任务书-${timestamp}.md`,
          content,
        );
        output = written.filePath;
        fileName = written.fileName;
      } else {
        const zip = new JSZip();
        zip.file(
          '项目协作说明.txt',
          projectCollaborationNote(project, collaborationSafe),
        );
        const used = new Set<string>();
        for (const task of ordered) {
          const base = safeFileName(task.title);
          let fileName = `${base}.md`;
          let index = 2;
          while (used.has(fileName.toLowerCase())) {
            fileName = `${base} (${index}).md`;
            index += 1;
          }
          used.add(fileName.toLowerCase());
          zip.file(fileName, taskMarkdown(task));
        }
        const written = await writeFileExclusive(
          directory,
          `${safeFileName(project.name)}-任务书-${timestamp}.zip`,
          await zip.generateAsync({
            type: 'nodebuffer',
            compression: 'DEFLATE',
          }),
        );
        output = written.filePath;
        fileName = written.fileName;
      }
      const versions = Object.fromEntries(
        readable.map((task) => [task.id, parsed.versions[task.id]]),
      );
      const exportId = makeId('export');
      try {
        await this.store.update(kind, (current) => {
          current.exports.push({
            id: exportId,
            batchId: exportId,
            groupId: exportId,
            projectId: parsed.projectId,
            type: '任务',
            filePath: output,
            fileName,
            content,
            taskIds: readable.map((task) => task.id),
            versions,
            snapshots: ordered.map(snapshotTask),
            createdAt: nowIso(),
            collaborationStatus: kind === 'demo' ? 'not-needed' : 'pending',
            collaborationError: collaborationSafe
              ? undefined
              : '项目关联信息不一致或目录不可访问，暂未同步',
          });
        });
      } catch (error) {
        throw new Error(
          `文件已生成，但软件导出记录未保存：${error instanceof Error ? error.message : String(error)}；文件位置：${output}`,
        );
      }
      const synced = await this.syncExportRecord(kind, exportId);
      return synced.workspace;
    });
  }

  async exportPlan(
    kind: WorkspaceKind,
    input: ExportPlanRequest,
  ): Promise<ApiResult<ExportPlanRunResult>> {
    return guarded(() =>
      this.serializeProjectExport(async () => {
        const parsed = exportPlanRequestSchema.parse(input);
        if (parsed.directory && !path.isAbsolute(parsed.directory))
          throw new Error('导出目录必须是绝对路径');
        let workspace = await this.store.load(kind);
        this.acceptance?.assertWorkspace(workspace);
        const project = workspace.projects.find(
          (item) => item.id === parsed.input.projectId,
        );
        if (!project) throw new Error('项目不存在');
        if (project.accessStatus === '已移除') throw new Error('项目已移除');
        const plan = buildExportPlan(
          workspace,
          parsed.input,
          parsed.batchId,
          parsed.generatedAt,
        );
        if (plan.signature !== parsed.expectedSignature)
          throw new Error('任务或分组已变化，请刷新导出计划');
        if (!plan.files.length) {
          if (plan.skippedItems.length)
            throw new Error('所选任务的标题和正文均为空，无法生成任务书');
          if (
            plan.excludedItems.length &&
            plan.excludedItems.every(
              (item) =>
                item.reason === '当前版本已导出' ||
                item.reason === '当前版本已有完成反馈',
            )
          )
            throw new Error(
              '当前范围的任务已导出或当前版本已有完成反馈，可明确选择任务再次导出',
            );
          if (
            plan.excludedItems.length &&
            plan.excludedItems.every((item) =>
              ['已归档', '已取消', '被替代'].includes(item.reason),
            )
          )
            throw new Error('当前范围没有可用于新开发交付的任务');
          throw new Error('当前范围没有可导出的任务');
        }
        const directory = path.resolve(
          parsed.directory ||
            workspace.settings.defaultExportDirectory ||
            app.getPath('downloads'),
        );
        this.acceptance?.assertExportPath(directory);
        await mkdir(directory, { recursive: true });
        const identity =
          kind === 'real'
            ? await this.inspectProjectIdentity(kind, project.path)
            : undefined;
        const collaborationSafe = Boolean(
          kind === 'demo' ||
          (identity?.ok &&
            identity.data?.accessible &&
            identity.data.relation !== 'conflict' &&
            identity.data.relation !== 'unreadable' &&
            identity.data.project?.id === project.id),
        );
        const files: ExportPlanFileResult[] = [];
        const failures: ExportPlanFailure[] = [];
        for (const group of plan.files) {
          const existing = workspace.exports.find(
            (record) =>
              record.batchId === parsed.batchId && record.groupId === group.id,
          );
          if (existing) {
            let collaborationStatus =
              existing.collaborationStatus || 'not-needed';
            let collaborationError = existing.collaborationError;
            if (collaborationStatus === 'pending' && collaborationSafe) {
              const synced = await this.syncExportRecord(kind, existing.id);
              collaborationStatus = synced.status;
              collaborationError = synced.error;
              workspace = synced.workspace;
            }
            files.push({
              recordId: existing.id,
              fileName: existing.fileName || group.fileName,
              filePath: existing.filePath,
              taskIds: [...existing.taskIds],
              status: 'exported',
              collaborationStatus,
              collaborationError,
            });
            continue;
          }
          try {
            this.validateExportGroup(workspace, parsed.input.projectId, group);
          } catch (error) {
            failures.push({
              fileName: group.fileName,
              taskIds: [...group.taskIds],
              error: error instanceof Error ? error.message : String(error),
              stage: 'file',
            });
            continue;
          }
          const content = `${projectCollaborationNote(project, collaborationSafe)}\n\n---\n\n${group.content}`;
          const pendingKey = `${kind}:${parsed.batchId}:${group.id}`;
          const pending = this.unrecordedExports.get(pendingKey);
          if (pending) {
            try {
              const record = await this.saveExportRecord(
                kind,
                parsed.batchId,
                parsed.generatedAt,
                group,
                pending.content,
                pending.result.filePath,
                pending.result.fileName,
                collaborationSafe,
              );
              this.unrecordedExports.delete(pendingKey);
              const synced = await this.syncExportRecord(kind, record.id);
              workspace = synced.workspace;
              files.push({
                recordId: record.id,
                fileName: record.fileName!,
                filePath: record.filePath,
                taskIds: [...record.taskIds],
                status: 'exported',
                collaborationStatus: synced.status,
                collaborationError: synced.error,
              });
            } catch (error) {
              const recordError =
                error instanceof Error ? error.message : String(error);
              files.push({
                ...pending.result,
                recordError,
              });
              failures.push({
                fileName: pending.result.fileName,
                taskIds: [...group.taskIds],
                error: `文件已生成，但软件导出记录未保存：${recordError}`,
                stage: 'record',
                filePath: pending.result.filePath,
              });
            }
            continue;
          }
          let output: { filePath: string; fileName: string };
          try {
            output = await writeFileExclusive(
              directory,
              group.fileName,
              content,
            );
          } catch (error) {
            failures.push({
              fileName: group.fileName,
              taskIds: [...group.taskIds],
              error: error instanceof Error ? error.message : String(error),
              stage: 'file',
            });
            continue;
          }
          try {
            const record = await this.saveExportRecord(
              kind,
              parsed.batchId,
              parsed.generatedAt,
              group,
              content,
              output.filePath,
              output.fileName,
              collaborationSafe,
            );
            const synced = await this.syncExportRecord(kind, record.id);
            workspace = synced.workspace;
            files.push({
              recordId: record.id,
              fileName: record.fileName!,
              filePath: record.filePath,
              taskIds: [...record.taskIds],
              status: 'exported',
              collaborationStatus: synced.status,
              collaborationError: synced.error,
            });
          } catch (error) {
            const recordError =
              error instanceof Error ? error.message : String(error);
            const result: ExportPlanFileResult = {
              fileName: output.fileName,
              filePath: output.filePath,
              taskIds: [...group.taskIds],
              status: 'file-only',
              recordError,
              collaborationStatus: 'not-needed',
              collaborationError: '软件导出记录未保存',
            };
            this.unrecordedExports.set(pendingKey, {
              result,
              group,
              content,
            });
            files.push(result);
            failures.push({
              fileName: output.fileName,
              taskIds: [...group.taskIds],
              error: `文件已生成，但软件导出记录未保存：${recordError}`,
              stage: 'record',
              filePath: output.filePath,
            });
          }
        }
        const collaborationStatus: ExportCollaborationStatus = files.some(
          (file) => file.collaborationStatus === 'pending',
        )
          ? 'pending'
          : files.some((file) => file.collaborationStatus === 'synced')
            ? 'synced'
            : 'not-needed';
        return {
          batchId: parsed.batchId,
          directory,
          files,
          failures,
          collaborationStatus,
        };
      }),
    );
  }

  private validateExportGroup(
    workspace: Workspace,
    projectId: string,
    group: ExportPlanGroup,
  ): void {
    for (const snapshot of group.snapshots) {
      const task = workspace.tasks.find((item) => item.id === snapshot.taskId);
      if (!task || task.projectId !== projectId)
        throw new Error(`任务“${snapshot.title}”已不存在`);
      const identity = taskDeliveryIdentity(task);
      if (
        identity.taskVersion !== snapshot.version ||
        identity.contentFingerprint !== snapshot.contentFingerprint
      )
        throw new Error(`任务“${snapshot.title}”内容已变化，请刷新导出计划`);
    }
  }

  private async saveExportRecord(
    kind: WorkspaceKind,
    batchId: string,
    generatedAt: string,
    group: ExportPlanGroup,
    content: string,
    filePath: string,
    fileName: string,
    collaborationSafe: boolean,
  ): Promise<ExportRecord> {
    const record: ExportRecord = {
      id: makeId('export'),
      projectId: group.snapshots[0].projectId,
      type: '任务',
      filePath,
      taskIds: [...group.taskIds],
      versions: Object.fromEntries(
        group.snapshots.map((snapshot) => [snapshot.taskId, snapshot.version]),
      ),
      createdAt: generatedAt,
      batchId,
      groupId: group.id,
      fileName,
      content,
      snapshots: structuredClone(group.snapshots),
      collaborationStatus: kind === 'demo' ? 'not-needed' : 'pending',
      collaborationError: collaborationSafe
        ? undefined
        : '项目关联信息不一致或目录不可访问，暂未同步',
    };
    await this.store.update(kind, (current) => {
      this.validateExportGroup(current, record.projectId, group);
      current.exports.push(record);
    });
    return record;
  }

  private async syncExportRecord(
    kind: WorkspaceKind,
    recordId: string,
  ): Promise<{
    workspace: Workspace;
    status: ExportCollaborationStatus;
    error?: string;
  }> {
    let workspace = await this.store.load(kind);
    const record = workspace.exports.find((item) => item.id === recordId);
    if (!record) throw new Error('导出记录不存在');
    if (kind === 'demo' || !record.snapshots?.length)
      return { workspace, status: 'not-needed' };
    const project = workspace.projects.find(
      (item) => item.id === record.projectId,
    );
    if (!project) throw new Error('项目不存在');
    try {
      const identity = await this.inspectProjectIdentity(kind, project.path);
      if (
        !identity.ok ||
        !identity.data?.accessible ||
        identity.data.relation === 'conflict' ||
        identity.data.relation === 'unreadable' ||
        identity.data.project?.id !== project.id
      )
        throw new Error('项目关联信息不一致或目录不可访问，暂未同步');
      const records: ProjectProtocolRecord[] = [];
      for (const snapshot of record.snapshots) {
        const task = workspace.tasks.find(
          (item) => item.id === snapshot.taskId,
        );
        if (!task || task.projectId !== record.projectId)
          throw new Error(`任务“${snapshot.title}”已不存在`);
        const delivery = taskDeliveryIdentity(task);
        if (
          delivery.taskVersion !== snapshot.version ||
          delivery.contentFingerprint !== snapshot.contentFingerprint
        )
          throw new Error(`任务“${snapshot.title}”内容已变化，暂未同步`);
        const protocolRecord = taskSpecRecord(task);
        validateProjectRecordReferences(
          protocolRecord,
          this.projectReferenceContext(workspace, task.projectId),
        );
        await this.projectFiles.writeRecord(
          project.path,
          project.id,
          protocolRecord,
          project.protocolDirectory,
          { retries: 2, retryDelayMs: 0 },
        );
        records.push(protocolRecord);
      }
      workspace = await this.store.update(kind, (current) => {
        const target = current.exports.find((item) => item.id === recordId);
        if (!target) throw new Error('导出记录不存在');
        target.collaborationStatus = 'synced';
        target.collaborationError = undefined;
        records.forEach((item) =>
          this.importProtocolRecord(current, item.projectId, item),
        );
      });
      return { workspace, status: 'synced' };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      workspace = await this.store.update(kind, (current) => {
        const target = current.exports.find((item) => item.id === recordId);
        if (target) {
          target.collaborationStatus = 'pending';
          target.collaborationError = message;
        }
      });
      return { workspace, status: 'pending', error: message };
    }
  }

  async syncExportCollaboration(
    kind: WorkspaceKind,
    recordId?: string,
  ): Promise<
    ApiResult<{ workspace: Workspace; synced: number; failed: number }>
  > {
    return guarded(async () => {
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const records = workspace.exports.filter(
        (record) =>
          record.type === '任务' &&
          record.collaborationStatus === 'pending' &&
          (!recordId || record.id === recordId),
      );
      let current = workspace;
      let synced = 0;
      let failed = 0;
      for (const record of records) {
        const result = await this.syncExportRecord(kind, record.id);
        current = result.workspace;
        if (result.status === 'synced') synced += 1;
        else failed += 1;
      }
      return { workspace: current, synced, failed };
    });
  }

  async restoreExport(
    kind: WorkspaceKind,
    recordId: string,
    directory?: string,
  ): Promise<ApiResult<{ filePath: string; workspace: Workspace }>> {
    return guarded(async () => {
      const parsed = restoreExportSchema.parse({ recordId, directory });
      if (parsed.directory && !path.isAbsolute(parsed.directory))
        throw new Error('导出目录必须是绝对路径');
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const record = workspace.exports.find(
        (item) => item.id === parsed.recordId,
      );
      if (!record) throw new Error('导出记录不存在');
      if (!record.content || !record.fileName)
        throw new Error('旧导出记录没有正文快照，无法恢复原批次');
      const targetDirectory = path.resolve(
        parsed.directory ||
          workspace.settings.defaultExportDirectory ||
          app.getPath('downloads'),
      );
      this.acceptance?.assertExportPath(targetDirectory);
      const sameDirectory =
        normalizedPath(path.dirname(record.filePath)) ===
        normalizedPath(targetDirectory);
      if (sameDirectory && (await pathExists(record.filePath)))
        return { filePath: record.filePath, workspace };
      await mkdir(targetDirectory, { recursive: true });
      const output = await writeFileExclusive(
        targetDirectory,
        record.fileName,
        record.content,
      );
      try {
        await this.store.update(kind, (current) => {
          const target = current.exports.find((item) => item.id === record.id);
          if (!target) throw new Error('导出记录不存在');
          target.filePath = output.filePath;
          target.fileName = output.fileName;
        });
      } catch (error) {
        throw new Error(
          `文件已生成，但导出记录更新失败：${error instanceof Error ? error.message : String(error)}（${output.filePath}）`,
        );
      }
      return {
        filePath: output.filePath,
        workspace: await this.store.load(kind),
      };
    });
  }

  async openExportFolder(
    kind: WorkspaceKind,
    recordId: string,
  ): Promise<ApiResult<undefined>> {
    return guarded(async () => {
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const record = workspace.exports.find((item) => item.id === recordId);
      if (!record?.filePath) throw new Error('导出记录不存在');
      const error = await shell.openPath(path.dirname(record.filePath));
      if (error) throw new Error(error);
      return undefined;
    });
  }

  async handbookPreview(
    kind: WorkspaceKind,
    projectId: string,
  ): Promise<ApiResult<string>> {
    return guarded(async () =>
      buildHandbook(await this.store.load(kind), projectId),
    );
  }

  async exportHandbook(
    kind: WorkspaceKind,
    projectId: string,
    directory?: string,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const workspace = await this.store.load(kind);
      this.acceptance?.assertWorkspace(workspace);
      const project = workspace.projects.find((item) => item.id === projectId);
      if (!project) throw new Error('项目不存在');
      const content = buildHandbook(workspace, projectId);
      const targetDirectory =
        directory ||
        workspace.settings.defaultExportDirectory ||
        app.getPath('downloads');
      this.acceptance?.assertExportPath(targetDirectory);
      await mkdir(targetDirectory, { recursive: true });
      const output = await writeFileExclusive(
        targetDirectory,
        `${safeFileName(project.name)}-项目手册-${localFileTimestamp(nowIso())}.md`,
        content,
      );
      try {
        await this.store.update(kind, (current) => {
          current.exports.push({
            id: makeId('export'),
            projectId,
            type: '手册',
            filePath: output.filePath,
            taskIds: [],
            versions: {},
            createdAt: nowIso(),
          });
        });
      } catch (error) {
        throw new Error(
          `文件已生成，但导出记录保存失败：${error instanceof Error ? error.message : String(error)}（${output.filePath}）`,
        );
      }
      return this.store.load(kind);
    });
  }

  async saveSettings(
    kind: WorkspaceKind,
    settings: Settings,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      const parsed = settingsSchema.parse(settings);
      if (!path.isAbsolute(parsed.defaultExportDirectory))
        throw new Error('默认目录必须是绝对路径');
      return this.store.update(kind, (workspace) => {
        workspace.settings = parsed;
      });
    });
  }

  async demoScenario(
    kind: WorkspaceKind,
    scenario: DemoScenario,
  ): Promise<ApiResult<Workspace>> {
    return guarded(async () => {
      if (kind !== 'demo') throw new Error('演示场景只能用于演示工作区');
      return this.store.update(kind, (workspace) => {
        const detail = applyDemoScenario(workspace, scenario);
        workspace.syncRuns.push({
          id: makeId('sync'),
          projectId: DEMO_PORTFOLIO_ID,
          mode: 'demo',
          status: '成功',
          detail,
          createdAt: nowIso(),
        });
      });
    });
  }

  async resetDemo(): Promise<ApiResult<Workspace>> {
    return guarded(async () => this.store.resetDemo());
  }

  async openPath(target: string): Promise<ApiResult<undefined>> {
    return guarded(async () => {
      const real = await this.store.load('real').catch(() => undefined);
      const demo = await this.store.load('demo').catch(() => undefined);
      const allowed = [real, demo].flatMap((workspace) =>
        workspace
          ? [
              ...workspace.exports.map((item) => item.filePath),
              ...workspace.projects.map((item) => item.path).filter(Boolean),
              workspace.settings.defaultExportDirectory,
            ]
          : [],
      );
      if (
        !allowed.some((item) => normalizedPath(item) === normalizedPath(target))
      )
        throw new Error('只能打开已登记项目、导出文件或已设置目录');
      const error = await shell.openPath(path.resolve(target));
      if (error) throw new Error(error);
      return undefined;
    });
  }

  async saveAsPath(
    defaultName: string,
    directory: string,
  ): Promise<ApiResult<string | undefined>> {
    return guarded(async () => {
      const result = await dialog.showSaveDialog({
        defaultPath: path.join(directory, safeFileName(defaultName)),
        filters: [
          { name: 'Markdown', extensions: ['md'] },
          { name: 'ZIP', extensions: ['zip'] },
        ],
      });
      return result.canceled || !result.filePath ? undefined : result.filePath;
    });
  }

  api(): DesktopApi {
    return {
      appVersion: async () => app.getVersion(),
      demoEnabled: async () => !app.isPackaged,
      reportStartupPhase: async () => undefined,
      onReopened: () => () => undefined,
      load: (kind) => this.load(kind),
      addProject: (kind, input) => this.addProject(kind, input),
      inspectProjectIdentity: (kind, path) =>
        this.inspectProjectIdentity(kind, path),
      resolveProjectIdentity: (kind, input) =>
        this.resolveProjectIdentity(kind, input),
      updateProject: (kind, id, patch) => this.updateProject(kind, id, patch),
      removeProject: (kind, id, projectName) =>
        this.removeProject(kind, id, projectName),
      selectProject: (kind, id) => this.selectProject(kind, id),
      previewLegacy: (target) => this.previewLegacy(target),
      takeoverLegacy: (kind, id) => this.takeoverLegacy(kind, id),
      chooseDirectory: () => this.chooseDirectory(),
      workspaceLocations: () => this.workspaceLocations(),
      selectWorkspace: (directory, mode) =>
        this.selectWorkspace(directory, mode),
      chooseMarkdown: () => this.chooseMarkdown(),
      importTasks: (kind, input) => this.importTasks(kind, input),
      updateTask: (kind, id, patch) => this.updateTask(kind, id, patch),
      copyTask: (kind, id) => this.copyTask(kind, id),
      copyText: (text) => this.copyText(text),
      saveRequirement: (kind, requirement) =>
        this.saveRequirement(kind, requirement),
      deleteRequirement: (kind, id) => this.deleteRequirement(kind, id),
      saveModule: (kind, module) => this.saveModule(kind, module),
      deleteModule: (kind, id) => this.deleteModule(kind, id),
      previewImportCleanup: (kind, projectId) =>
        this.previewImportCleanup(kind, projectId),
      decideProposal: (kind, input) => this.decideProposal(kind, input),
      undoApproval: (kind, id) => this.undoApproval(kind, id),
      startAnalysis: (kind, input) => this.startAnalysis(kind, input),
      cancelAnalysis: (kind, id) => this.cancelAnalysis(kind, id),
      sync: (kind, id, mode) => this.sync(kind, id, mode),
      exportTasks: (kind, input) => this.exportTasks(kind, input),
      exportPlan: (kind, input) => this.exportPlan(kind, input),
      syncExportCollaboration: (kind, recordId) =>
        this.syncExportCollaboration(kind, recordId),
      restoreExport: (kind, id, directory) =>
        this.restoreExport(kind, id, directory),
      openExportFolder: (kind, id) => this.openExportFolder(kind, id),
      exportHandbook: (kind, id, directory) =>
        this.exportHandbook(kind, id, directory),
      handbookPreview: (kind, id) => this.handbookPreview(kind, id),
      onWorkspaceChanged: (listener) => this.onWorkspaceChanged(listener),
      installProjectRules: (kind, projectId) =>
        this.installRules(kind, projectId),
      prepareToolSetup: (kind, projectId, tool) =>
        this.prepareToolSetup(kind, projectId, tool),
      checkToolSetup: (kind, projectId, tool) =>
        this.checkToolSetup(kind, projectId, tool),
      removeTool: (kind, projectId, tool) =>
        this.removeTool(kind, projectId, tool),
      saveSettings: (kind, settings) => this.saveSettings(kind, settings),
      resetDemo: () => this.resetDemo(),
      demoScenario: (kind, scenario) => this.demoScenario(kind, scenario),
      openPath: (target) => this.openPath(target),
      saveAsPath: (name, directory) => this.saveAsPath(name, directory),
    };
  }
}
