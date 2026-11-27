import { z } from 'zod';
import {
  aiTools,
  requirementStatuses,
  sourceTools,
  type FeatureModule,
  type Requirement,
} from './model';

export const PROJECT_PROTOCOL_NAME = 'project-task-manager';
export const PROJECT_PROTOCOL_VERSION = 1;
export const PROJECT_PROTOCOL_DIRECTORY = '.project-task-manager';
export const LEGACY_PROTOCOL_DIRECTORY = '.codex-task-manager';

export const projectRecordKinds = [
  'task-spec',
  'development-receipt',
  'execution-record',
  'tool-setup-confirmation',
  'requirement-change',
  'module-change',
] as const;
export const projectRecordStatuses = [
  '草稿',
  '已提交',
  '核对中',
  '已关联',
  '已核对',
  '待同步',
  '失败',
] as const;
export const projectProtocolErrorCodes = [
  'missing-field',
  'unknown-version',
  'partial',
  'corrupt',
  'invalid-reference',
] as const;

export type ProjectRecordKind = (typeof projectRecordKinds)[number];
export type ProjectRecordStatus = (typeof projectRecordStatuses)[number];
export type ProjectProtocolErrorCode =
  (typeof projectProtocolErrorCodes)[number];

export class ProjectProtocolError extends Error {
  constructor(
    readonly code: ProjectProtocolErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProjectProtocolError';
  }
}

const id = z.string().min(1).max(500);
const text = z.string();
const strings = z.array(z.string());
const requirementValue = z
  .object({
    id: id,
    projectId: id,
    title: z.string(),
    description: text,
    status: z.enum(requirementStatuses),
    scope: text,
    acceptance: strings,
    pendingItems: strings,
    featureModuleIds: z.array(id),
    taskIds: z.array(id),
    clarificationAnswers: strings,
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();
const moduleValue = z
  .object({
    id: id,
    projectId: id,
    name: z.string(),
    aliases: z.array(z.string()).optional(),
    description: text,
    requirementIds: z.array(id),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .strict();

const baseShape = {
  protocol: z.literal(PROJECT_PROTOCOL_NAME),
  version: z.literal(PROJECT_PROTOCOL_VERSION),
  id: id,
  projectId: id,
  sourceTool: z.enum(sourceTools),
  createdAt: z.string().min(1),
  contentVersion: z.number().int().positive(),
  status: z.enum(projectRecordStatuses),
};

const fingerprint = z.string().regex(/^[a-f0-9]{64}$/);
const taskIdentityFields = {
  taskVersion: z.number().int().positive().optional(),
  contentFingerprint: fingerprint.optional(),
};
const deliveryFields = {
  exportBatchId: id.optional(),
  deliveryMethod: z
    .enum(['software-export', 'manual', 'direct-file'])
    .optional(),
};

export const taskSpecRecordSchema = z
  .object({
    ...baseShape,
    ...taskIdentityFields,
    kind: z.literal('task-spec'),
    taskId: id,
    title: z.string(),
    content: text,
    conversationId: id.optional(),
    ...deliveryFields,
  })
  .strict()
  .superRefine((record, context) => {
    if (
      (record.taskVersion === undefined) !==
      (record.contentFingerprint === undefined)
    ) {
      context.addIssue({
        code: 'custom',
        message: '任务书的任务版本和内容指纹必须同时提供',
      });
    }
  });
export const developmentReceiptRecordSchema = z
  .object({
    ...baseShape,
    ...taskIdentityFields,
    ...deliveryFields,
    kind: z.literal('development-receipt'),
    taskId: id,
    outcome: z.enum(['完成', '部分完成', '中断', '受阻']),
    executionRecordId: id.optional(),
    summary: z.string(),
    content: text,
  })
  .strict()
  .superRefine((record, context) => {
    if (
      !record.exportBatchId &&
      (record.taskVersion === undefined || !record.contentFingerprint)
    ) {
      context.addIssue({
        code: 'custom',
        message: '无软件导出批次的回执必须提供任务版本和内容指纹',
      });
    }
    if (
      record.taskVersion !== undefined &&
      record.contentFingerprint === undefined
    ) {
      context.addIssue({
        code: 'custom',
        message: '提供任务版本时必须同时提供内容指纹',
      });
    }
  });
export const executionRecordSchema = z
  .object({
    ...baseShape,
    ...taskIdentityFields,
    kind: z.literal('execution-record'),
    taskId: id,
    phase: z.enum(['开始', '结束']),
    outcome: z.enum(['完成', '部分完成', '中断', '受阻']).optional(),
    previousExecutionRecordId: id.optional(),
    summary: z.string(),
    content: text,
  })
  .strict()
  .superRefine((record, context) => {
    if (record.taskVersion === undefined || !record.contentFingerprint)
      context.addIssue({
        code: 'custom',
        message: '执行记录必须提供任务版本和内容指纹',
      });
    if (record.phase === '结束' && !record.outcome)
      context.addIssue({ code: 'custom', message: '结束记录必须提供结果' });
    if (record.phase === '开始' && record.outcome)
      context.addIssue({ code: 'custom', message: '开始记录不能声明结果' });
  });
export const toolSetupConfirmationRecordSchema = z
  .object({
    ...baseShape,
    kind: z.literal('tool-setup-confirmation'),
    tool: z.enum(aiTools),
    requestId: id,
    rulesVersion: z.number().int().positive(),
    projectPathIdentity: z.string().length(64),
    files: z
      .array(
        z.object({
          path: z.string().min(1).max(1000),
          sha256: z.string().length(64),
        }),
      )
      .max(100),
    checks: z.array(z.string().max(2000)).max(100),
    summary: z.string().max(20000),
    content: z.string().max(500000),
  })
  .strict();
export const requirementChangeRecordSchema = z
  .object({
    ...baseShape,
    kind: z.literal('requirement-change'),
    requirementId: id,
    changeType: z.enum(['create', 'update', 'delete']),
    previousVersion: z.number().int().nonnegative().optional(),
    previousValue: requirementValue.optional(),
    value: requirementValue,
  })
  .strict();
export const moduleChangeRecordSchema = z
  .object({
    ...baseShape,
    kind: z.literal('module-change'),
    moduleId: id,
    changeType: z.enum(['create', 'update', 'rename', 'delete']),
    previousVersion: z.number().int().nonnegative().optional(),
    previousValue: moduleValue.optional(),
    value: moduleValue,
  })
  .strict();
export const projectRecordSchema = z.discriminatedUnion('kind', [
  taskSpecRecordSchema,
  developmentReceiptRecordSchema,
  executionRecordSchema,
  toolSetupConfirmationRecordSchema,
  requirementChangeRecordSchema,
  moduleChangeRecordSchema,
]);

export type TaskSpecRecord = z.infer<typeof taskSpecRecordSchema>;
export type DevelopmentReceiptRecord = z.infer<
  typeof developmentReceiptRecordSchema
>;
export type ExecutionRecord = z.infer<typeof executionRecordSchema>;
export type ToolSetupConfirmationRecord = z.infer<
  typeof toolSetupConfirmationRecordSchema
>;
export type RequirementChangeRecord = z.infer<
  typeof requirementChangeRecordSchema
>;
export type ModuleChangeRecord = z.infer<typeof moduleChangeRecordSchema>;
export type ProjectChangeRecord = RequirementChangeRecord | ModuleChangeRecord;
export type ProjectProtocolRecord = z.infer<typeof projectRecordSchema>;

export interface ParsedProjectRecord {
  record: ProjectProtocolRecord;
  body: string;
}

export interface ProjectRecordReferenceContext {
  projectId: string;
  taskIds: ReadonlySet<string>;
  requirementIds?: ReadonlySet<string>;
  moduleIds?: ReadonlySet<string>;
  conversationIds?: ReadonlySet<string>;
  exportBatches: ReadonlyArray<{
    batchId: string;
    projectId: string;
    taskIds: readonly string[];
    versions?: Readonly<Record<string, number>>;
  }>;
  taskIdentities?: ReadonlyMap<
    string,
    { version: number; contentFingerprint: string }
  >;
  taskVersionIdentities?: ReadonlyMap<string, Map<number, string>>;
  executionRecords?: readonly ProjectProtocolRecord[];
  toolSetupRequests?: ReadonlyArray<{
    requestId: string;
    projectId: string;
    tool: ProjectProtocolRecord['sourceTool'];
    rulesVersion: number;
    projectPathIdentity: string;
  }>;
}

const envelopeSchema = z
  .object({
    protocol: z.literal(PROJECT_PROTOCOL_NAME),
    bodyLength: z.number().int().nonnegative(),
    record: z.unknown(),
  })
  .strict();
const HEADER_START = `<!-- ${PROJECT_PROTOCOL_NAME}:record\n`;
const HEADER_END = '\n-->\n\n';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function valueAtPath(value: unknown, issuePath: PropertyKey[]): unknown {
  let current = value;
  for (const key of issuePath) {
    if (!isObject(current)) return undefined;
    current = current[String(key)];
  }
  return current;
}

function validateUnknownVersion(record: unknown): void {
  if (!isObject(record) || !Object.hasOwn(record, 'version')) return;
  if (
    typeof record.version === 'number' &&
    record.version !== PROJECT_PROTOCOL_VERSION
  ) {
    throw new ProjectProtocolError(
      'unknown-version',
      `不支持的项目记录版本：${record.version}`,
    );
  }
}

export function validateProjectRecord(value: unknown): ProjectProtocolRecord {
  validateUnknownVersion(value);
  const parsed = projectRecordSchema.safeParse(value);
  if (parsed.success) return parsed.data;
  const missing = parsed.error.issues.some(
    (issue) => valueAtPath(value, issue.path) === undefined,
  );
  throw new ProjectProtocolError(
    missing ? 'missing-field' : 'corrupt',
    missing
      ? `项目记录缺少必填字段：${parsed.error.issues.map((issue) => issue.path.join('.')).join('、')}`
      : `项目记录格式损坏：${parsed.error.issues.map((issue) => issue.message).join('；')}`,
  );
}

export function serializeProjectRecord(record: ProjectProtocolRecord): string {
  const validated = validateProjectRecord(record);
  const body = renderProjectRecordBody(validated);
  const envelope = {
    protocol: PROJECT_PROTOCOL_NAME,
    bodyLength: body.length,
    record: validated,
  };
  return `${HEADER_START}${JSON.stringify(envelope)}${HEADER_END}${body}`;
}

export function parseProjectRecordMarkdown(
  markdown: string,
): ParsedProjectRecord {
  if (!markdown.startsWith(HEADER_START)) {
    throw new ProjectProtocolError(
      'missing-field',
      'Markdown 缺少项目任务管家记录头，未自动补造字段',
    );
  }
  const headerStart = HEADER_START.length;
  const headerEnd = markdown.indexOf('\n-->\n\n', headerStart);
  if (headerEnd < 0) {
    throw new ProjectProtocolError('partial', '项目记录头未完整写入');
  }
  let envelope: z.infer<typeof envelopeSchema>;
  try {
    envelope = envelopeSchema.parse(
      JSON.parse(markdown.slice(headerStart, headerEnd)),
    );
  } catch (error) {
    if (error instanceof ProjectProtocolError) throw error;
    throw new ProjectProtocolError('corrupt', '项目记录头不是有效的协议 JSON');
  }
  validateUnknownVersion(envelope.record);
  const record = validateProjectRecord(envelope.record);
  const body = markdown.slice(headerEnd + HEADER_END.length);
  if (body.length < envelope.bodyLength) {
    throw new ProjectProtocolError('partial', '项目记录正文未完整写入');
  }
  if (body.length > envelope.bodyLength) {
    throw new ProjectProtocolError('corrupt', '项目记录正文长度与记录头不一致');
  }
  return { record, body };
}

export function renderProjectRecordBody(record: ProjectProtocolRecord): string {
  switch (record.kind) {
    case 'task-spec':
      return `# 任务书：${record.title}\n\n${record.content}`;
    case 'development-receipt':
      return `# 开发回执\n\n- 任务：${record.taskId}\n- 版本：${record.taskVersion ? `v${record.taskVersion}` : '旧记录未提供'}\n- 内容指纹：${record.contentFingerprint || '旧记录未提供'}\n- 导出批次：${record.exportBatchId || '无软件批次（直接交付）'}\n- 交付方式：${record.deliveryMethod || (record.exportBatchId ? 'software-export' : 'direct-file')}\n- 结果：${record.outcome}\n\n${record.summary}\n\n${record.content}`;
    case 'execution-record':
      return `# 执行${record.phase}记录\n\n- 任务：${record.taskId}\n- 版本：v${record.taskVersion}\n- 内容指纹：${record.contentFingerprint}\n- 阶段：${record.phase}\n- 结果：${record.outcome || '未知（尚无结束记录）'}\n\n${record.summary}\n\n${record.content}`;
    case 'tool-setup-confirmation':
      return `# 工具接入确认\n\n- 工具：${record.tool}\n- 请求：${record.requestId}\n- 规则版本：${record.rulesVersion}\n\n${record.summary}\n\n${record.content}`;
    case 'requirement-change':
      return `# 需求变更\n\n- 需求：${record.requirementId}\n- 操作：${record.changeType}\n- 本地内容版本：${record.contentVersion}\n\n## 当前值\n\n${record.value.title}\n\n${record.value.description}\n\n\`\`\`json\n${JSON.stringify(record.value, null, 2)}\n\`\`\`\n\n## 旧值\n\n${record.previousValue ? `\`\`\`json\n${JSON.stringify(record.previousValue, null, 2)}\n\`\`\`` : '无（新建）'}`;
    case 'module-change':
      return `# 模块变更\n\n- 模块：${record.moduleId}\n- 操作：${record.changeType}\n- 本地内容版本：${record.contentVersion}\n\n## 当前值\n\n${record.value.name}\n\n${record.value.description}\n\n\`\`\`json\n${JSON.stringify(record.value, null, 2)}\n\`\`\`\n\n## 旧值\n\n${record.previousValue ? `\`\`\`json\n${JSON.stringify(record.previousValue, null, 2)}\n\`\`\`` : '无（新建）'}`;
  }
}

function stableJson(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(',')}]`;
  if (isObject(value)) {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(',')}}`;
  }
  return JSON.stringify(value);
}

export function projectRecordContentKey(record: ProjectProtocolRecord): string {
  const { status: _status, ...content } = record;
  return stableJson(content);
}

export function validateProjectRecordReferences(
  record: ProjectProtocolRecord,
  context: ProjectRecordReferenceContext,
): void {
  const invalid = (message: string): never => {
    throw new ProjectProtocolError('invalid-reference', message);
  };
  if (record.projectId !== context.projectId) {
    invalid(
      `记录项目 ${record.projectId} 与当前项目 ${context.projectId} 不一致`,
    );
  }
  if (record.kind === 'task-spec') {
    if (!context.taskIds.has(record.taskId))
      invalid(`任务书关联任务不存在：${record.taskId}`);
    if (
      record.conversationId &&
      !context.conversationIds?.has(record.conversationId)
    ) {
      invalid(`任务书关联对话不存在：${record.conversationId}`);
    }
    const identity = context.taskIdentities?.get(record.taskId);
    const historicalFingerprint =
      record.taskVersion === undefined
        ? undefined
        : context.taskVersionIdentities
            ?.get(record.taskId)
            ?.get(record.taskVersion);
    if (
      identity &&
      record.taskVersion !== undefined &&
      identity.version !== record.taskVersion &&
      !historicalFingerprint
    )
      invalid('任务书版本不是该任务的已知历史版本');
    if (
      record.contentFingerprint &&
      historicalFingerprint &&
      historicalFingerprint !== record.contentFingerprint
    )
      invalid('任务书内容指纹与对应任务版本不一致');
    if (
      identity &&
      record.taskVersion === identity.version &&
      record.contentFingerprint &&
      identity.contentFingerprint !== record.contentFingerprint
    )
      invalid('任务书内容指纹与当前任务不一致');
  }
  if (record.kind === 'development-receipt') {
    if (!context.taskIds.has(record.taskId))
      invalid(`回执关联任务不存在：${record.taskId}`);
    const identity = context.taskIdentities?.get(record.taskId);
    const historicalFingerprint =
      record.taskVersion === undefined
        ? undefined
        : context.taskVersionIdentities
            ?.get(record.taskId)
            ?.get(record.taskVersion);
    if (
      identity &&
      record.taskVersion !== undefined &&
      identity.version !== record.taskVersion &&
      !historicalFingerprint
    )
      invalid('回执任务版本不是该任务的已知历史版本');
    if (
      record.contentFingerprint &&
      historicalFingerprint &&
      historicalFingerprint !== record.contentFingerprint
    )
      invalid('回执内容指纹与对应任务版本不一致');
    if (
      identity &&
      record.taskVersion === identity.version &&
      record.contentFingerprint &&
      identity.contentFingerprint !== record.contentFingerprint
    )
      invalid('回执内容指纹与当前任务不一致');
    if (record.exportBatchId) {
      const batch = context.exportBatches.find(
        (item) =>
          item.batchId === record.exportBatchId &&
          item.projectId === record.projectId,
      );
      if (!batch)
        return invalid(`回执关联导出批次不存在：${record.exportBatchId}`);
      if (!batch.taskIds.includes(record.taskId))
        invalid(`导出批次 ${record.exportBatchId} 不包含任务 ${record.taskId}`);
      if (
        record.taskVersion !== undefined &&
        batch.versions?.[record.taskId] !== undefined &&
        batch.versions[record.taskId] !== record.taskVersion
      )
        invalid('回执任务版本与导出批次不一致');
    }
  }
  if (record.kind === 'execution-record') {
    if (!context.taskIds.has(record.taskId))
      invalid(`执行记录关联任务不存在：${record.taskId}`);
    const identity = context.taskIdentities?.get(record.taskId);
    const historicalFingerprint =
      record.taskVersion === undefined
        ? undefined
        : context.taskVersionIdentities
            ?.get(record.taskId)
            ?.get(record.taskVersion);
    if (
      identity &&
      identity.version === record.taskVersion &&
      identity.contentFingerprint !== record.contentFingerprint
    )
      invalid('执行记录的内容指纹与当前任务不一致');
    if (
      identity &&
      identity.version !== record.taskVersion &&
      historicalFingerprint !== record.contentFingerprint
    )
      invalid('执行记录的任务身份不是该任务的已知版本');
    if (record.phase === '结束' && record.previousExecutionRecordId) {
      const start = context.executionRecords?.find(
        (item) => item.id === record.previousExecutionRecordId,
      );
      if (
        !start ||
        start.kind !== 'execution-record' ||
        start.phase !== '开始' ||
        start.taskId !== record.taskId ||
        start.taskVersion !== record.taskVersion ||
        start.contentFingerprint !== record.contentFingerprint
      )
        invalid('执行结束记录关联的开始记录不存在或身份不一致');
    }
  }
  if (record.kind === 'tool-setup-confirmation') {
    if (record.sourceTool !== record.tool)
      invalid('工具接入确认的来源与工具不一致');
  }
  if (record.kind === 'requirement-change') {
    if (
      record.value.id !== record.requirementId ||
      record.value.projectId !== record.projectId
    ) {
      invalid('需求变更的值与稳定需求标识或项目不一致');
    }
    if (
      record.previousValue &&
      (record.previousValue.id !== record.requirementId ||
        record.previousValue.projectId !== record.projectId)
    ) {
      invalid('需求变更的旧值与稳定需求标识或项目不一致');
    }
  }
  if (record.kind === 'module-change') {
    if (
      record.value.id !== record.moduleId ||
      record.value.projectId !== record.projectId
    ) {
      invalid('模块变更的值与稳定模块标识或项目不一致');
    }
    if (
      record.previousValue &&
      (record.previousValue.id !== record.moduleId ||
        record.previousValue.projectId !== record.projectId)
    ) {
      invalid('模块变更的旧值与稳定模块标识或项目不一致');
    }
  }
}

export function isProjectChangeRecord(
  record: ProjectProtocolRecord,
): record is ProjectChangeRecord {
  return (
    record.kind === 'requirement-change' || record.kind === 'module-change'
  );
}

export type { FeatureModule, Requirement };
