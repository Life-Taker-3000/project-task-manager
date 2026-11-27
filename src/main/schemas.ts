import { z } from 'zod';
import {
  aiTools,
  difficultyLevels,
  requirementStatuses,
  sourceTools,
  taskStatuses,
  taskRecordStates,
} from '../shared/model';

const id = z.string().min(1).max(200);
const text = z.string().max(500_000);
const strings = z.array(z.string().max(20_000)).max(500);

export const addProjectSchema = z.object({
  name: z.string().trim().min(1).max(200),
  path: z.string().trim().min(1).max(1000),
  importLegacy: z.boolean(),
  tools: z.array(z.enum(aiTools)).max(4).optional(),
});

export const projectIdentityResolutionSchema = z.object({
  path: z.string().trim().min(1).max(1000),
  projectId: id,
  choice: z.enum(['move', 'copy']),
  name: z.string().trim().min(1).max(200),
  tools: z.array(z.enum(aiTools)).max(4).optional(),
});

export const toolIdentitySchema = z.object({
  projectId: id,
  tool: z.enum(aiTools),
});

export const projectPatchSchema = z.object({
  name: z.string().trim().min(1).max(200).optional(),
  path: z.string().trim().min(1).max(1000).optional(),
});

export const importSchema = z.object({
  projectId: id,
  conversationId: id.optional(),
  conversationTitle: z.string().trim().max(300).optional(),
  sourceTool: z.enum(sourceTools),
  sourceRecordId: z.string().trim().min(1).max(500),
  markdown: text,
});

export const taskPatchSchema = z.object({
  title: z.string().trim().min(1).max(500).optional(),
  body: text.optional(),
  acceptance: strings.optional(),
  dependencies: z.array(id).max(500).optional(),
  requirementIds: z.array(id).optional(),
  featureModuleIds: z.array(id).optional(),
  status: z.enum(taskStatuses).optional(),
  difficulty: z
    .object({
      level: z.enum(difficultyLevels),
      source: z.enum(['未评估', '人工', '演示', 'AI']),
      basis: z.string().max(2000),
    })
    .optional(),
  verification: z
    .object({
      status: z.enum(['未核实', '已验收']),
      evidence: z.string().max(20_000),
    })
    .optional(),
  archived: z.boolean().optional(),
});

export const requirementSchema = z.object({
  id: id,
  projectId: id,
  title: z.string().trim().min(1).max(500),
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
});

export const moduleSchema = z.object({
  id: id,
  projectId: id,
  name: z.string().trim().min(1).max(300),
  aliases: z.array(z.string().trim().min(1).max(300)).max(50).optional(),
  description: text,
  requirementIds: z.array(id),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const decisionSchema = z.object({
  proposalId: id,
  action: z.enum(['通过', '拒绝', '暂缓', '修改后通过', '重新分析']),
  mergeDraft: z
    .object({
      title: z.string().max(500),
      body: text,
      acceptance: strings,
      dependencies: z.array(id),
      featureModuleIds: z.array(id),
    })
    .optional(),
});

export const analysisSchema = z.object({
  projectId: id,
  scope: z.string().max(2000),
  input: text,
});
export const exportSchema = z.object({
  projectId: id,
  taskIds: z.array(id).min(1),
  versions: z.record(id, z.number().int().positive()),
  format: z.enum(['zip', 'merged']),
  directory: z.string().max(1000).optional(),
});
export const exportPlanInputSchema = z.object({
  projectId: id,
  scope: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('conversation'), conversationId: id }),
    z.object({ kind: z.literal('module'), moduleId: id }),
  ]),
  filters: z
    .object({
      search: z.string().max(1000).optional(),
      statuses: z.array(z.enum(taskStatuses)).optional(),
      recordStates: z.array(z.enum(taskRecordStates)).optional(),
      difficulties: z.array(z.enum(difficultyLevels)).optional(),
      sourceTools: z.array(z.enum(sourceTools)).optional(),
      moduleId: id.optional(),
    })
    .optional(),
  selectedTaskIds: z.array(id).optional(),
});

export const exportPlanRequestSchema = z.object({
  input: exportPlanInputSchema,
  batchId: id,
  generatedAt: z.string().datetime(),
  expectedSignature: z.string().min(1),
  directory: z.string().max(1000).optional(),
});

export const restoreExportSchema = z.object({
  recordId: id,
  directory: z.string().max(1000).optional(),
});

export const settingsSchema = z.object({
  defaultExportDirectory: z.string().min(1).max(1000),
});
