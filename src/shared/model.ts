import { z } from 'zod';
import type {
  ModuleChangeRecord,
  ProjectProtocolRecord,
  RequirementChangeRecord,
} from './projectProtocol';

export const WORKSPACE_SCHEMA_VERSION = 1;
export const PRESET_PROJECT_IDS = [
  'preset_commerce_storefront',
  'preset_order_console',
  'preset_habit_app',
] as const;
export const PRESET_PROJECT_NAMES = [
  '商品独立站',
  '小店订单管理后台',
  '习惯打卡 App',
] as const;
export const taskStatuses = [
  '待执行',
  '执行中',
  '待验收',
  '已完成',
  '受阻',
  '已取消',
  '被替代',
] as const;
export const difficultyLevels = ['简单', '中等', '复杂', '信息不足'] as const;
export const proposalStatuses = [
  '待审批',
  '暂缓',
  '已通过',
  '已拒绝',
  '已过期',
] as const;
export const requirementStatuses = ['草稿', '已确认', '待核实'] as const;
export const sourceTools = [
  '手动导入',
  'Codex',
  'Claude Code',
  'Cursor',
  'Qoder',
  '其他',
] as const;

export type TaskStatus = (typeof taskStatuses)[number];
export type DifficultyLevel = (typeof difficultyLevels)[number];
export type ProposalStatus = (typeof proposalStatuses)[number];
export type RequirementStatus = (typeof requirementStatuses)[number];
export type SourceTool = (typeof sourceTools)[number];
export const aiTools = ['Codex', 'Claude Code', 'Cursor', 'Qoder'] as const;
export type AiTool = (typeof aiTools)[number];

export const toolSetupStatuses = [
  '尚未设置',
  '待工具确认',
  '已设置',
  '需要修复',
] as const;
export const historyReadStatuses = [
  '待检查',
  '已读取对话',
  '没有历史对话',
  '读取失败',
] as const;
export const activeAnalysisStatuses = [
  '待检查',
  '可调用',
  '未安装',
  '需要登录',
  '权限不足',
  '调用失败',
] as const;

export const projectCollaborationSchema = z.object({
  status: z.enum(['未准备', '基础准备完成', '需要修复']),
  rulesVersion: z.number().int().positive(),
  checkedAt: z.string().optional(),
  evidence: z.array(z.string()),
  error: z.string().optional(),
});
export const projectToolSetupSchema = z.object({
  tool: z.enum(aiTools),
  status: z.enum(toolSetupStatuses),
  rulesVersion: z.number().int().positive(),
  requestId: z.string().optional(),
  confirmationId: z.string().optional(),
  confirmedAt: z.string().optional(),
  checkedAt: z.string().optional(),
  evidence: z.array(z.string()),
  error: z.string().optional(),
  history: z.object({
    status: z.enum(historyReadStatuses),
    checkedAt: z.string().optional(),
    detail: z.string().optional(),
  }),
  analysis: z.object({
    status: z.enum(activeAnalysisStatuses),
    checkedAt: z.string().optional(),
    detail: z.string().optional(),
  }),
});

export type ProjectCollaboration = z.infer<typeof projectCollaborationSchema>;
export type ProjectToolSetup = z.infer<typeof projectToolSetupSchema>;
export type WorkspaceKind = 'real' | 'demo';
export type DemoScenario =
  | 'history-refresh'
  | 'incremental-task'
  | 'tool-confirmation';

export interface TaskVersion {
  id: string;
  version: number;
  title: string;
  body: string;
  acceptance: string[];
  createdAt: string;
  contentFingerprint?: string;
}

export interface Difficulty {
  level: DifficultyLevel;
  source: '未评估' | '人工' | '演示' | 'AI';
  basis: string;
}

export interface Verification {
  status: '未核实' | '已验收';
  evidence: string;
}

export interface Task {
  id: string;
  projectId: string;
  conversationId: string;
  title: string;
  body: string;
  acceptance: string[];
  dependencies: string[];
  requirementIds: string[];
  featureModuleIds: string[];
  status: TaskStatus;
  difficulty: Difficulty;
  verification: Verification;
  copiedAt?: string;
  versions: TaskVersion[];
  sourceOccurrenceIds: string[];
  sourceNumber?: string;
  sourceSerial?: number;
  sourceLabel?: string;
  sourceRecordId?: string;
  sourceMessageId?: string;
  sourceContentFingerprint?: string;
  localContentFingerprint?: string;
  analysisPending?: boolean;
  developmentReceiptIds?: string[];
  executionRecordIds?: string[];
  exportBatchId?: string;
  excludedByProposalId?: string;
  formalTaskRecognized?: true;
  recordingEligible?: boolean;
  legacyImport?: {
    targetFingerprint: string;
    importedAt: string;
  };
  replacedByTaskId?: string;
  mergedByTaskId?: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecordingSourceBaseline {
  sourceTool: SourceTool;
  capturedAt: string;
  updatedAt?: string;
  conversations: Array<{
    sourceConversationId: string;
    sourceCreatedAt?: string;
    messageIds: string[];
    lastMessageId?: string;
    lastMessageAt?: string;
    fingerprint: string;
  }>;
}

export interface ProjectRecordingStart {
  startedAt: string;
  sources: RecordingSourceBaseline[];
}

export interface Project {
  id: string;
  name: string;
  path: string;
  accessStatus: '已登记' | '路径失效' | '已移除';
  source: 'manual' | 'legacy' | 'demo';
  createdAt: string;
  recordingStart?: ProjectRecordingStart;
  protocolDirectory?: string;
  legacyInstallation?: LegacyPreview;
  collaboration?: ProjectCollaboration;
  toolSetups?: ProjectToolSetup[];
  deployment: {
    projectRegistration: '完成' | '未完成';
    rules: '未接入' | '已接入';
    tools: '未接入' | '已连接';
    firstSync: '未同步' | '部分成功' | '成功';
  };
}

export interface Conversation {
  id: string;
  projectId: string;
  sourceTool: SourceTool;
  sourceConversationId: string;
  title: string;
  titleOrigin?: 'source' | 'automatic';
  syncedAt: string;
  sourceType: 'manual' | 'adapter' | 'demo';
  syncStatus: '已同步' | '未同步';
  legacyGroupId?: string;
  legacyGroupName?: string;
  legacySourceConfidence?: '已核实' | '来源待核实';
  sourceCreatedAt?: string;
  sourceMessages?: Array<{
    id: string;
    role: 'user' | 'agent';
    content: string;
    createdAt?: string;
  }>;
}

export interface SourceOccurrence {
  id: string;
  conversationId: string;
  sourceTool: SourceTool;
  sourceRecordId: string;
  importedAt: string;
  legacyGroupId?: string;
  legacyTaskId?: string;
  sourceFingerprint?: string;
  sourceContentFingerprint?: string;
  sourceSnapshot?: string;
  conflictSourceFingerprint?: string;
  sourceCopiedAt?: string | null;
}

export interface Requirement {
  id: string;
  projectId: string;
  title: string;
  description: string;
  status: RequirementStatus;
  scope: string;
  acceptance: string[];
  pendingItems: string[];
  featureModuleIds: string[];
  taskIds: string[];
  clarificationAnswers: string[];
  createdAt: string;
  updatedAt: string;
}

export interface FeatureModule {
  id: string;
  projectId: string;
  name: string;
  aliases?: string[];
  description: string;
  requirementIds: string[];
  createdAt: string;
  updatedAt: string;
}

export interface MergeDraft {
  title: string;
  body: string;
  acceptance: string[];
  dependencies: string[];
  featureModuleIds: string[];
}

export interface SourceExclusion {
  projectId: string;
  conversationId: string;
  sourceRecordId: string;
  sourceFingerprint: string;
  taskId: string;
  proposalId: string;
  excludedAt: string;
}

export interface ImportCleanupEntry {
  taskId: string;
  conversationId: string;
  sourceRecordId: string;
  sourceFingerprint: string;
}

export interface ImportCleanupDetails {
  signature: string;
  entries: ImportCleanupEntry[];
  protected: Array<{
    taskId: string;
    title: string;
    reasons: string[];
  }>;
  recordingStart?: ProjectRecordingStart;
}

export interface Proposal {
  id: string;
  projectId: string;
  type:
    | '模块归档'
    | '需求匹配'
    | '重复'
    | '重叠'
    | '复用'
    | '合并'
    | '冲突'
    | '依赖'
    | '误导入整理';
  title: string;
  reason: string;
  evidence: string[];
  impact: string;
  diff: string;
  sourceTaskIds: string[];
  sourceVersions: Record<string, number>;
  requirementIds: string[];
  featureModuleIds: string[];
  mergeDraft?: MergeDraft;
  cleanup?: ImportCleanupDetails;
  status: ProposalStatus;
  isDemo: boolean;
  createdAt: string;
  updatedAt: string;
  operationLogId?: string;
}

export interface OperationLog {
  id: string;
  projectId: string;
  type:
    | '审批通过'
    | '审批撤销'
    | '需求编辑'
    | '任务编辑'
    | '项目登记'
    | '旧安装导入';
  targetId: string;
  summary: string;
  before?: string;
  after?: string;
  createdAt: string;
}

export interface AnalysisRun {
  id: string;
  projectId: string;
  mode: 'demo' | 'adapter';
  status: '排队中' | '运行中' | '成功' | '失败' | '已取消';
  scope: string;
  input: string;
  sourceKeys?: string[];
  output: string;
  error?: string;
  proposalIds: string[];
  isDemo: boolean;
  createdAt: string;
  finishedAt?: string;
}

export interface SyncRun {
  id: string;
  projectId: string;
  mode: 'startup' | 'manual' | 'demo';
  status: '运行中' | '成功' | '部分成功' | '失败';
  detail: string;
  createdAt: string;
}

export interface ExportRecord {
  id: string;
  projectId: string;
  type: '任务' | '手册';
  filePath: string;
  taskIds: string[];
  versions: Record<string, number>;
  createdAt: string;
  batchId?: string;
  groupId?: string;
  fileName?: string;
  content?: string;
  snapshots?: ExportTaskSnapshot[];
  collaborationStatus?: 'synced' | 'pending' | 'not-needed';
  collaborationError?: string;
}

export interface Settings {
  defaultExportDirectory: string;
}

export type ProjectChangeRecord = RequirementChangeRecord | ModuleChangeRecord;

export interface ProjectChangeOutbox {
  id: string;
  projectId: string;
  recordId: string;
  record: ProjectChangeRecord;
  status: '待发送' | '发送中' | '失败';
  attempts: number;
  createdAt: string;
  lastAttemptAt?: string;
  lastError?: string;
}

export interface ProjectProtocolIssue {
  id: string;
  projectId: string;
  recordId?: string;
  kind?: ProjectProtocolRecord['kind'];
  code:
    | 'missing-field'
    | 'unknown-version'
    | 'partial'
    | 'corrupt'
    | 'invalid-reference';
  message: string;
  filePath?: string;
  status: '待核对' | '已解决';
  createdAt: string;
  lastSeenAt: string;
}

export interface Workspace {
  schemaVersion: number;
  kind: WorkspaceKind;
  presetDatasetVersion?: number;
  currentProjectId?: string;
  projects: Project[];
  conversations: Conversation[];
  tasks: Task[];
  sourceOccurrences: SourceOccurrence[];
  sourceExclusions?: SourceExclusion[];
  requirements: Requirement[];
  featureModules: FeatureModule[];
  proposals: Proposal[];
  operationLogs: OperationLog[];
  analysisRuns: AnalysisRun[];
  syncRuns: SyncRun[];
  exports: ExportRecord[];
  projectChanges?: ProjectChangeRecord[];
  outbox?: ProjectChangeOutbox[];
  protocolRecords?: ProjectProtocolRecord[];
  protocolIssues?: ProjectProtocolIssue[];
  analysisCaches?: Record<string, string>;
  settings: Settings;
}

export interface WorkspaceChangeEvent {
  kind: WorkspaceKind;
  workspace: Workspace;
  status?: string;
}

export interface ProjectRulesInstallResult {
  agentsPath: string;
  protocolDirectory: string;
  indexPath: string;
  writerPath: string;
  skillPath?: string;
  agentsUpdated: boolean;
  writerCreated: boolean;
  writerManaged: boolean;
  skillCreated: boolean;
  skillManaged: boolean;
  managedFiles: Array<{ path: string; sha256: string }>;
  warnings: string[];
}

export interface ToolSetupRequest {
  requestId: string;
  projectId: string;
  tool: AiTool;
  rulesVersion: number;
  projectPath: string;
  projectPathIdentity: string;
  protocolDirectory: string;
  instruction: string;
}

export interface ToolSetupCheckResult {
  status: ProjectToolSetup['status'];
  checkedAt: string;
  evidence: string[];
  error?: string;
  confirmationId?: string;
}

export interface ProjectProtocolIdentitySource {
  directoryName: string;
  indexPath: string;
  status: 'valid' | 'missing' | 'invalid';
  projectId?: string;
  message?: string;
}

export type ProjectIdentityRelation =
  | 'new'
  | 'same-path'
  | 'removed'
  | 'protocol-only'
  | 'identity-elsewhere'
  | 'unreadable'
  | 'conflict';

export interface ProjectIdentityInspection {
  requestedPath: string;
  resolvedPath: string;
  realPath?: string;
  pathKey: string;
  accessible: boolean;
  protocols: ProjectProtocolIdentitySource[];
  projectId?: string;
  relation: ProjectIdentityRelation;
  project?: Project;
  message: string;
}

export interface ProjectIdentityResolutionInput {
  path: string;
  projectId: string;
  choice: 'move' | 'copy';
  name: string;
  tools?: AiTool[];
}

export interface ProjectIdentityResolutionResult {
  action: 'moved' | 'copied';
  message: string;
  backupPaths: string[];
  workspace: Workspace;
  project: Project;
  setupError?: string;
}

export interface AddProjectResult {
  action: 'created' | 'opened' | 'restored' | 'adopted';
  message: string;
  identity: ProjectIdentityInspection;
  workspace: Workspace;
  project: Project;
  setupRequests: ToolSetupRequest[];
  setupError?: string;
}

export type LegacyBoardStatus =
  | 'missing'
  | 'no-tasks'
  | 'unsupported'
  | 'corrupted'
  | 'unreadable'
  | 'parsed';

export type LegacyTaskImportStatus =
  | 'add'
  | 'already-imported'
  | 'conflict'
  | 'unmappable';

export interface LegacyTask {
  id: string;
  groupId: string;
  number?: string;
  serial?: number;
  title: string;
  body: string;
  bodyPresent: boolean;
  createdAt?: string;
  copiedAt?: string | null;
  copiedAtPresent: boolean;
  status?: string;
  source?: string;
  sourceFingerprint: string;
  mappingWarnings: string[];
  importStatus?: LegacyTaskImportStatus;
}

export interface LegacyGroup {
  id: string;
  name: string;
  number?: number;
  kind: 'session' | 'manual' | 'unknown';
  sourceConfidence: '已核实' | '来源待核实';
  createdAt?: string;
  originalIndex: number;
  tasks: LegacyTask[];
  warnings: string[];
}

export interface LegacyUnmappableRecord {
  location: string;
  groupId?: string;
  recordId?: string;
  title?: string;
  reason: string;
}

export interface LegacyPreviewCounts {
  groups: number;
  sessionGroups: number;
  manualGroups: number;
  pendingSourceGroups: number;
  emptyGroups: number;
  tasks: number;
  add: number;
  alreadyImported: number;
  conflict: number;
  unmappable: number;
  copied: number;
  uncopied: number;
}

export interface LegacyPreservation {
  copiedState: '完整' | '部分' | '无法保留';
  creationTime: '完整' | '部分' | '无法保留';
  displayNumber: '完整' | '部分' | '无法保留';
  body: '完整' | '部分' | '无法保留';
}

export interface LegacyConflict {
  groupId: string;
  taskId: string;
  title: string;
  reason: string;
}

export interface LegacyImportResult {
  importedAt: string;
  importedGroups: number;
  importedTasks: number;
  alreadyImportedTasks: number;
  updatedCopyStates: number;
  renamedGroups: number;
  adoptedLegacyTasks: number;
  conflicts: LegacyConflict[];
  unmappableCount: number;
  warnings: string[];
  preservedCopiedCount: number;
  preservedCreationTimeCount: number;
  preservedNumberCount: number;
}

export interface LegacyPreview {
  installationFound: boolean;
  boardFound: boolean;
  boardStatus: LegacyBoardStatus;
  boardPath?: string;
  boardFingerprint?: string;
  appName?: string;
  projects: Array<{ name: string; path: string }>;
  groups: LegacyGroup[];
  tasks: LegacyTask[];
  unmappableRecords: LegacyUnmappableRecord[];
  counts: LegacyPreviewCounts;
  preservation: LegacyPreservation;
  warnings: string[];
  importResult?: LegacyImportResult;
}

export interface LegacyTakeoverResponse {
  preview: LegacyPreview;
  result: LegacyImportResult;
}

export interface ImportPreviewItem {
  title: string;
  body: string;
  duplicateTaskId?: string;
}

export interface ApiResult<T> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface AddProjectInput {
  name: string;
  path: string;
  importLegacy: boolean;
  tools?: AiTool[];
}

export interface ImportTasksInput {
  projectId: string;
  conversationId?: string;
  conversationTitle?: string;
  sourceTool: SourceTool;
  sourceRecordId: string;
  markdown: string;
}

export interface ExportTasksInput {
  projectId: string;
  taskIds: string[];
  versions: Record<string, number>;
  format: 'zip' | 'merged';
  directory?: string;
}

export const taskRecordStates = [
  '未导出',
  '已导出',
  '有开发反馈',
  '已合并',
  '已取消',
  '已替代',
] as const;
export type TaskRecordState = (typeof taskRecordStates)[number];

export interface ExportTaskFilters {
  search?: string;
  statuses?: TaskStatus[];
  recordStates?: TaskRecordState[];
  difficulties?: DifficultyLevel[];
  sourceTools?: SourceTool[];
  moduleId?: string;
}

export interface ExportPlanInput {
  projectId: string;
  scope:
    | { kind: 'conversation'; conversationId: string }
    | { kind: 'module'; moduleId: string };
  filters?: ExportTaskFilters;
  selectedTaskIds?: string[];
}

export interface ExportTaskSnapshot {
  taskId: string;
  projectId: string;
  version: number;
  contentFingerprint: string;
  versionId: string;
  versionCreatedAt: string;
  title: string;
  body: string;
  acceptance: string[];
  status: TaskStatus;
  difficulty: Difficulty;
  verification: Verification;
  dependencies: string[];
  requirementIds: string[];
  featureModuleIds: string[];
  sourceOccurrenceIds: string[];
  sourceLabel?: string;
}

export interface ExportExcludedItem {
  taskId: string;
  title: string;
  version: number;
  reason:
    | '已归档'
    | '已取消'
    | '被替代'
    | '接入前历史任务'
    | '已被合并或替代'
    | '当前状态不可导出'
    | '当前版本已导出'
    | '当前版本已有完成反馈';
}

export interface ExportWarningItem {
  taskId: string;
  title: string;
  version: number;
  reasons: string[];
}

export interface ExportSkippedItem {
  taskId: string;
  title: string;
  version: number;
  reason: '标题和正文均为空';
}

export interface ExportDependencyRef {
  taskId: string;
  title: string;
  version?: number;
  groupId?: string;
  groupName?: string;
  warning?: string;
}

export interface ExportPlanGroup {
  id: string;
  moduleId?: string;
  name: string;
  taskIds: string[];
  snapshots: ExportTaskSnapshot[];
  sequence: number;
  dependsOnGroupIds: string[];
  externalDependencies: ExportDependencyRef[];
  orderingReliable: boolean;
  fileName: string;
  content: string;
}

export interface ExportPlan {
  batchId: string;
  generatedAt: string;
  workspaceKind: WorkspaceKind;
  projectId: string;
  projectName: string;
  scopeLabel: string;
  input: ExportPlanInput;
  totalTasks: number;
  files: ExportPlanGroup[];
  warnings: ExportWarningItem[];
  skippedItems: ExportSkippedItem[];
  excludedItems: ExportExcludedItem[];
  versions: Record<string, number>;
  signature: string;
}

export interface ExportPlanRequest {
  input: ExportPlanInput;
  batchId: string;
  generatedAt: string;
  expectedSignature: string;
  directory?: string;
}

export type ExportCollaborationStatus = 'synced' | 'pending' | 'not-needed';

export interface ExportPlanFileResult {
  recordId?: string;
  fileName: string;
  filePath: string;
  taskIds: string[];
  status: 'exported' | 'file-only';
  recordError?: string;
  collaborationStatus: ExportCollaborationStatus;
  collaborationError?: string;
}

export interface ExportPlanFailure {
  fileName: string;
  taskIds: string[];
  error: string;
  stage?: 'file' | 'record';
  filePath?: string;
}

export interface ExportPlanRunResult {
  batchId: string;
  directory: string;
  files: ExportPlanFileResult[];
  failures: ExportPlanFailure[];
  collaborationStatus: ExportCollaborationStatus;
}

export interface ExportCollaborationSyncResult {
  workspace: Workspace;
  synced: number;
  failed: number;
}

export interface StartAnalysisInput {
  projectId: string;
  scope: string;
  input: string;
}

export interface ProposalDecisionInput {
  proposalId: string;
  action: '通过' | '拒绝' | '暂缓' | '修改后通过' | '重新分析';
  mergeDraft?: MergeDraft;
}

export interface WorkspaceLocation {
  path: string;
  label: string;
  kind: 'legacy';
}

export interface WorkspaceLocations {
  currentDirectory: string;
  selectionAllowed: boolean;
  legacy: WorkspaceLocation[];
}

export interface StartupPhaseReport {
  phase: 'T4';
  elapsedMs: number;
  timeOrigin: number;
}

export interface DesktopApi {
  reportStartupPhase(report: StartupPhaseReport): Promise<void>;
  appVersion(): Promise<string>;
  demoEnabled(): Promise<boolean>;
  onReopened(callback: () => void): () => void;
  onWorkspaceChanged(
    callback: (event: WorkspaceChangeEvent) => void,
  ): () => void;
  installProjectRules(
    workspace: WorkspaceKind,
    projectId: string,
  ): Promise<
    ApiResult<{ workspace: Workspace; result: ProjectRulesInstallResult }>
  >;
  load(workspace: WorkspaceKind): Promise<ApiResult<Workspace>>;
  workspaceLocations(): Promise<ApiResult<WorkspaceLocations>>;
  selectWorkspace(
    directory: string,
    mode: 'existing' | 'blank',
  ): Promise<ApiResult<Workspace>>;
  addProject(
    workspace: WorkspaceKind,
    input: AddProjectInput,
  ): Promise<ApiResult<AddProjectResult>>;
  inspectProjectIdentity(
    workspace: WorkspaceKind,
    path: string,
  ): Promise<ApiResult<ProjectIdentityInspection>>;
  resolveProjectIdentity(
    workspace: WorkspaceKind,
    input: ProjectIdentityResolutionInput,
  ): Promise<ApiResult<ProjectIdentityResolutionResult>>;
  prepareToolSetup(
    workspace: WorkspaceKind,
    projectId: string,
    tool: AiTool,
  ): Promise<ApiResult<{ workspace: Workspace; request: ToolSetupRequest }>>;
  checkToolSetup(
    workspace: WorkspaceKind,
    projectId: string,
    tool: AiTool,
  ): Promise<ApiResult<{ workspace: Workspace; result: ToolSetupCheckResult }>>;
  removeTool(
    workspace: WorkspaceKind,
    projectId: string,
    tool: AiTool,
  ): Promise<ApiResult<Workspace>>;
  updateProject(
    workspace: WorkspaceKind,
    projectId: string,
    patch: Partial<Pick<Project, 'name' | 'path'>>,
  ): Promise<ApiResult<Workspace>>;
  removeProject(
    workspace: WorkspaceKind,
    projectId: string,
    projectName: string,
  ): Promise<ApiResult<Workspace>>;
  selectProject(
    workspace: WorkspaceKind,
    projectId?: string,
  ): Promise<ApiResult<Workspace>>;
  previewLegacy(path: string): Promise<ApiResult<LegacyPreview>>;
  takeoverLegacy(
    workspace: WorkspaceKind,
    projectId: string,
  ): Promise<ApiResult<LegacyTakeoverResponse>>;
  chooseDirectory(): Promise<ApiResult<{ path: string } | undefined>>;
  chooseMarkdown(): Promise<
    ApiResult<{ path: string; content: string } | undefined>
  >;
  importTasks(
    workspace: WorkspaceKind,
    input: ImportTasksInput,
  ): Promise<ApiResult<Workspace>>;
  updateTask(
    workspace: WorkspaceKind,
    taskId: string,
    patch: Partial<Task>,
  ): Promise<ApiResult<Workspace>>;
  copyTask(
    workspace: WorkspaceKind,
    taskId: string,
  ): Promise<ApiResult<Workspace>>;
  copyText(text: string): Promise<ApiResult<{ copied: true }>>;
  saveRequirement(
    workspace: WorkspaceKind,
    requirement: Requirement,
  ): Promise<ApiResult<Workspace>>;
  deleteRequirement(
    workspace: WorkspaceKind,
    requirementId: string,
  ): Promise<ApiResult<Workspace>>;
  saveModule(
    workspace: WorkspaceKind,
    module: FeatureModule,
  ): Promise<ApiResult<Workspace>>;
  deleteModule(
    workspace: WorkspaceKind,
    moduleId: string,
  ): Promise<ApiResult<Workspace>>;
  previewImportCleanup(
    workspace: WorkspaceKind,
    projectId: string,
  ): Promise<ApiResult<Workspace>>;
  decideProposal(
    workspace: WorkspaceKind,
    input: ProposalDecisionInput,
  ): Promise<ApiResult<Workspace>>;
  undoApproval(
    workspace: WorkspaceKind,
    proposalId: string,
  ): Promise<ApiResult<Workspace>>;
  startAnalysis(
    workspace: WorkspaceKind,
    input: StartAnalysisInput,
  ): Promise<ApiResult<Workspace>>;
  cancelAnalysis(
    workspace: WorkspaceKind,
    runId: string,
  ): Promise<ApiResult<Workspace>>;
  sync(
    workspace: WorkspaceKind,
    projectId?: string,
    mode?: 'startup' | 'manual' | 'demo',
  ): Promise<ApiResult<Workspace>>;
  exportTasks(
    workspace: WorkspaceKind,
    input: ExportTasksInput,
  ): Promise<ApiResult<Workspace>>;
  exportHandbook(
    workspace: WorkspaceKind,
    projectId: string,
    directory?: string,
  ): Promise<ApiResult<Workspace>>;
  exportPlan(
    workspace: WorkspaceKind,
    input: ExportPlanRequest,
  ): Promise<ApiResult<ExportPlanRunResult>>;
  syncExportCollaboration(
    workspace: WorkspaceKind,
    recordId?: string,
  ): Promise<ApiResult<ExportCollaborationSyncResult>>;
  restoreExport(
    workspace: WorkspaceKind,
    recordId: string,
    directory?: string,
  ): Promise<ApiResult<{ filePath: string; workspace: Workspace }>>;
  openExportFolder(
    workspace: WorkspaceKind,
    recordId: string,
  ): Promise<ApiResult<undefined>>;
  handbookPreview(
    workspace: WorkspaceKind,
    projectId: string,
  ): Promise<ApiResult<string>>;
  saveSettings(
    workspace: WorkspaceKind,
    settings: Settings,
  ): Promise<ApiResult<Workspace>>;
  resetDemo(): Promise<ApiResult<Workspace>>;
  demoScenario(
    workspace: WorkspaceKind,
    scenario: DemoScenario,
  ): Promise<ApiResult<Workspace>>;
  openPath(path: string): Promise<ApiResult<undefined>>;
  saveAsPath(
    defaultName: string,
    directory: string,
  ): Promise<ApiResult<string | undefined>>;
}

export const workspaceSchema = z.object({
  schemaVersion: z.number(),
  kind: z.enum(['real', 'demo']),
  presetDatasetVersion: z.number().int().positive().optional(),
  currentProjectId: z.string().optional(),
  projects: z.array(z.unknown()),
  conversations: z.array(z.unknown()),
  tasks: z.array(z.unknown()),
  sourceOccurrences: z.array(z.unknown()),
  sourceExclusions: z.array(z.unknown()).optional(),
  requirements: z.array(z.unknown()),
  featureModules: z.array(z.unknown()),
  proposals: z.array(z.unknown()),
  operationLogs: z.array(z.unknown()),
  analysisRuns: z.array(z.unknown()),
  syncRuns: z.array(z.unknown()),
  exports: z.array(z.unknown()),
  projectChanges: z.array(z.unknown()).optional(),
  outbox: z.array(z.unknown()).optional(),
  protocolRecords: z.array(z.unknown()).optional(),
  protocolIssues: z.array(z.unknown()).optional(),
  analysisCaches: z.record(z.string(), z.string()).optional(),
  settings: z.object({ defaultExportDirectory: z.string() }),
});

export function emptyWorkspace(
  kind: WorkspaceKind,
  defaultExportDirectory: string,
): Workspace {
  return {
    schemaVersion: WORKSPACE_SCHEMA_VERSION,
    kind,
    projects: [],
    conversations: [],
    tasks: [],
    sourceOccurrences: [],
    sourceExclusions: [],
    requirements: [],
    featureModules: [],
    proposals: [],
    operationLogs: [],
    analysisRuns: [],
    syncRuns: [],
    exports: [],
    settings: { defaultExportDirectory },
  };
}
