import { marked } from 'marked';
import { PRODUCT_NAME } from './product';
import {
  taskContentFingerprint,
  taskDeliveryIdentity,
  taskIdentityHeader,
} from './taskIdentity';
import type {
  ExportRecord,
  FeatureModule,
  MergeDraft,
  OperationLog,
  Proposal,
  Requirement,
  Task,
  TaskVersion,
  Workspace,
} from './model';

export function nowIso(): string {
  return new Date().toISOString();
}

export function makeId(prefix: string): string {
  return `${prefix}_${crypto.randomUUID()}`;
}

export function currentVersion(task: Task): number {
  return task.versions.at(-1)?.version ?? 1;
}

export function isTaskValidForExport(task: Task): boolean {
  return (
    task.recordingEligible !== false &&
    !task.archived &&
    !task.replacedByTaskId &&
    !task.mergedByTaskId &&
    task.status !== '已取消' &&
    task.status !== '被替代'
  );
}

export function isTaskVersionExported(
  task: Task,
  records: ExportRecord[],
): boolean {
  const version = currentVersion(task);
  return records.some(
    (record) =>
      record.type === '任务' &&
      record.taskIds.includes(task.id) &&
      record.versions[task.id] === version,
  );
}

export interface MarkdownHeading {
  level: number;
  title: string;
  index: number;
  length: number;
}

export function markdownHeadings(markdown: string): MarkdownHeading[] {
  const headings: MarkdownHeading[] = [];
  let fence: { character: string; length: number } | undefined;
  let offset = 0;
  for (const line of markdown.split('\n')) {
    const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
    if (fenceMatch) {
      const marker = fenceMatch[1];
      if (!fence) fence = { character: marker[0], length: marker.length };
      else if (marker[0] === fence.character && marker.length >= fence.length)
        fence = undefined;
    } else if (!fence) {
      const heading = line.match(/^(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (heading)
        headings.push({
          level: heading[1].length,
          title: heading[2].trim(),
          index: offset,
          length: line.length,
        });
    }
    offset += line.length + 1;
  }
  return headings;
}

export function splitTaskMarkdown(
  markdown: string,
): Array<{ title: string; body: string }> {
  const text = markdown.replace(/\r\n/g, '\n').trim();
  if (!text) return [];
  const headings = markdownHeadings(text).filter(
    (heading) => heading.level === 2,
  );
  if (headings.length) {
    return headings.map((heading, index) => {
      const start = heading.index + heading.length;
      const end = headings[index + 1]?.index ?? text.length;
      return {
        title: heading.title,
        body: text.slice(start, end).trim() || '未提供任务正文',
      };
    });
  }
  const separated = text
    .split(/^\s*(?:---|===)\s*$/gm)
    .filter((part) => part.trim());
  if (separated.length > 1)
    return separated.map((body, index) => ({
      title: `任务 ${index + 1}`,
      body: body.trim(),
    }));
  const firstHeading = text.match(/^#\s+(.+)$/m);
  return [{ title: firstHeading?.[1]?.trim() || '手动导入任务', body: text }];
}

export function markdownToSafeHtml(markdown: string): string {
  return marked.parse(markdown, { async: false, gfm: true }) as string;
}

export function normalizeForDuplicate(text: string): string {
  return text.toLowerCase().replace(/[\s\p{P}]/gu, '');
}

export function findDependencyCycle(tasks: Task[]): string[] | null {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visiting = new Set<string>();
  const visited = new Set<string>();
  const path: string[] = [];
  const visit = (id: string): string[] | null => {
    if (visiting.has(id)) return [...path.slice(path.indexOf(id)), id];
    if (visited.has(id)) return null;
    const task = byId.get(id);
    if (!task) return null;
    visiting.add(id);
    path.push(id);
    for (const dependency of task.dependencies) {
      const cycle = visit(dependency);
      if (cycle) return cycle;
    }
    path.pop();
    visiting.delete(id);
    visited.add(id);
    return null;
  };
  for (const task of tasks) {
    const cycle = visit(task.id);
    if (cycle) return cycle;
  }
  return null;
}

export function validateTaskDependencies(
  taskId: string,
  dependencies: string[],
  tasks: Task[],
): string | null {
  if (dependencies.includes(taskId)) return '任务不能依赖自身';
  const candidate = tasks.map((task) =>
    task.id === taskId ? { ...task, dependencies } : task,
  );
  const cycle = findDependencyCycle(candidate);
  return cycle
    ? `依赖会形成循环：${cycle.map((id) => tasks.find((task) => task.id === id)?.title || id).join(' → ')}`
    : null;
}

export function sortTasksByDependency(tasks: Task[]): Task[] {
  const selected = new Set(tasks.map((task) => task.id));
  const ordered: Task[] = [];
  const visited = new Set<string>();
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const visit = (task: Task): void => {
    if (visited.has(task.id)) return;
    visited.add(task.id);
    for (const id of task.dependencies) {
      const dependency = byId.get(id);
      if (dependency && selected.has(id)) visit(dependency);
    }
    ordered.push(task);
  };
  tasks.forEach(visit);
  return ordered;
}

export function exportUnknownDependencies(task: Task, tasks: Task[]): string[] {
  return task.dependencies.filter(
    (id) => !tasks.some((candidate) => candidate.id === id),
  );
}

export function taskSpecContent(task: Task, version?: TaskVersion): string {
  const selected = version || task.versions.at(-1);
  const identity = taskDeliveryIdentity(task, selected);
  const acceptance = selected?.acceptance || task.acceptance;
  return [
    taskIdentityHeader(task, selected),
    `# ${selected?.title || task.title}`,
    '',
    `- 项目编号：${task.projectId}`,
    `- 任务编号：${task.id}`,
    `- 版本：v${identity.taskVersion}`,
    `- 内容指纹：${identity.contentFingerprint}`,
    '',
    '## 任务正文',
    selected?.body || task.body,
    ...(acceptance.length
      ? [
          '',
          '## 验收标准',
          acceptance.map((item, index) => `${index + 1}. ${item}`).join('\n'),
        ]
      : []),
    '',
    '## 执行与回执',
    '- 开始前核对项目编号、任务编号、版本和内容指纹；同项目、同任务、同版本同指纹已有“完成”回执时默认不重复开发。',
    '- 部分完成只继续剩余范围；中断或受阻保留原因；旧版完成不能跳过新版。只有编号或导出记录不能证明完成。',
    '- 只有开始标记而没有结束记录时按未知处理，不永久锁死；无证据时保持未知。',
    '- 结束或中断时按项目协议写入 development-receipt；直接交付无软件批次时提供 taskVersion 和 contentFingerprint，不伪造 exportBatchId。',
  ].join('\n');
}

export function taskMarkdown(task: Task, version?: TaskVersion): string {
  const selected = version || task.versions.at(-1);
  const title = selected?.title || task.title;
  const body = selected?.body || task.body;
  const acceptance = selected?.acceptance || task.acceptance;
  const assessed =
    task.difficulty.source !== '未评估' && task.difficulty.level !== '信息不足'
      ? [`- 难度：${task.difficulty.level}`]
      : [];
  const acceptanceSection = acceptance.length
    ? [
        '',
        '## 验收标准',
        acceptance.map((item, index) => `${index + 1}. ${item}`).join('\n'),
      ]
    : [];
  const evidenceSection =
    task.verification.status === '已验收' && task.verification.evidence.trim()
      ? ['', '## 验收证据', task.verification.evidence]
      : [];
  return [
    taskIdentityHeader(task, selected),
    `# ${title}`,
    '',
    `- 项目编号：${task.projectId}`,
    `- 任务编号：${task.id}`,
    `- 版本：v${selected?.version || 1}`,
    `- 内容指纹：${taskDeliveryIdentity(task, selected).contentFingerprint}`,
    `- 状态：${task.status}`,
    ...assessed,
    `- 前置依赖：${task.dependencies.length ? task.dependencies.join(', ') : '无'}`,
    '',
    '## 任务正文',
    body,
    ...acceptanceSection,
    ...evidenceSection,
    '',
    '## 执行与回执',
    '- 开始前核对项目编号、任务编号、版本和内容指纹；同项目、同任务、同版本同指纹已有“完成”回执时默认不重复开发。',
    '- 部分完成只继续剩余范围；中断或受阻保留原因；旧版完成不能跳过新版。只有编号或导出记录不能证明完成。',
    '- 只有开始标记而没有结束记录时按未知处理，不永久锁死；无证据时保持未知。',
    '- 结束或中断时按项目协议写入 development-receipt；直接交付无软件批次时提供 taskVersion 和 contentFingerprint，不伪造 exportBatchId。',
    '',
  ].join('\n');
}

export function buildHandbook(workspace: Workspace, projectId: string): string {
  const project = workspace.projects.find((item) => item.id === projectId);
  if (!project) throw new Error('项目不存在');
  const requirements = workspace.requirements.filter(
    (item) => item.projectId === projectId,
  );
  const modules = workspace.featureModules.filter(
    (item) => item.projectId === projectId,
  );
  const tasks = workspace.tasks.filter((item) => item.projectId === projectId);
  const date = new Date().toLocaleString('zh-CN', { hour12: false });
  const requirementLines = requirements.length
    ? requirements
        .map(
          (item) =>
            `### ${item.title}\n- 状态：${item.status}\n- 范围：${item.scope || '未填写'}\n- 描述：${item.description || '未填写'}\n- 验收：${item.acceptance.join('；') || '未填写'}\n- 关联任务：${item.taskIds.join('、') || '无'}`,
        )
        .join('\n\n')
    : '暂无需求记录。';
  const moduleLines = modules.length
    ? modules
        .map((module) => {
          const moduleRequirements = requirements.filter((item) =>
            module.requirementIds.includes(item.id),
          );
          const moduleTasks = tasks.filter((item) =>
            item.featureModuleIds.includes(module.id),
          );
          return `### ${module.name}\n${module.description || '暂无功能说明。'}\n\n关联需求：${moduleRequirements.map((item) => item.title).join('、') || '无'}\n\n关联任务：${moduleTasks.map((item) => `${item.title}（${item.status}；${item.verification.status}）`).join('、') || '无'}`;
        })
        .join('\n\n')
    : '暂无功能模块记录。';
  const progressLines = tasks.length
    ? tasks
        .map(
          (task) =>
            `- ${task.title}：${task.status}；验收${task.verification.status}${task.verification.evidence ? `；证据：${task.verification.evidence}` : ''}`,
        )
        .join('\n')
    : '暂无任务，开发进度未知。';
  return [
    `# ${project.name} 项目手册`,
    '',
    `- 项目编号：${project.id}`,
    `- 实际路径：${project.path}`,
    `- 生成时间：${date}`,
    '',
    '## 一、产品功能预期',
    requirementLines,
    '',
    '## 二、功能说明',
    moduleLines,
    '',
    '## 三、开发进度',
    progressLines,
    '',
    `> 本手册由${PRODUCT_NAME}从当前项目记录生成。任务复制、导出不等同于完成；无验收证据标记为未核实。`,
    '',
  ].join('\n');
}

export function safeFileName(name: string): string {
  const sanitized = Array.from(name, (character) =>
    character.charCodeAt(0) <= 31 || '<>:"/\\|?*'.includes(character)
      ? '_'
      : character,
  ).join('');
  const cleaned = sanitized.replace(/[. ]+$/g, '').slice(0, 80) || '未命名';
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(cleaned)
    ? `_${cleaned}`
    : cleaned;
}

interface ApprovalSnapshot {
  tasks: Task[];
  requirements: Requirement[];
  modules: FeatureModule[];
}

function snapshot(
  workspace: Workspace,
  ids: { tasks: string[]; requirements: string[]; modules: string[] },
): ApprovalSnapshot {
  return {
    tasks: workspace.tasks
      .filter((item) => ids.tasks.includes(item.id))
      .map((item) => structuredClone(item)),
    requirements: workspace.requirements
      .filter((item) => ids.requirements.includes(item.id))
      .map((item) => structuredClone(item)),
    modules: workspace.featureModules
      .filter((item) => ids.modules.includes(item.id))
      .map((item) => structuredClone(item)),
  };
}

export function isProposalExpired(
  proposal: Proposal,
  workspace: Workspace,
): boolean {
  return (
    proposal.status === '已过期' ||
    (['待审批', '暂缓'].includes(proposal.status) &&
      proposal.sourceTaskIds.some((id) => {
        const task = workspace.tasks.find((item) => item.id === id);
        return !task || currentVersion(task) !== proposal.sourceVersions[id];
      }))
  );
}

export function proposalSourceError(
  proposal: Proposal,
  workspace: Workspace,
): string | null {
  if (proposal.status === '已通过') return '该建议已应用，请使用撤销';
  if (!['待审批', '暂缓'].includes(proposal.status))
    return `当前状态为${proposal.status}，不能应用`;
  const sources = proposal.sourceTaskIds
    .map((id) => workspace.tasks.find((task) => task.id === id))
    .filter((task): task is Task => Boolean(task));
  if (sources.some((task) => task.projectId !== proposal.projectId))
    return '建议包含跨项目任务，已阻止应用';
  if (isProposalExpired(proposal, workspace))
    return '来源任务已更新或不存在，建议已过期';
  return null;
}

export function mergeAcceptance(tasks: Task[]): string[] {
  return [...new Set(tasks.flatMap((task) => task.acceptance).filter(Boolean))];
}

export function defaultMergeDraft(tasks: Task[]): MergeDraft {
  return {
    title: `${tasks.map((task) => task.title).join(' + ')}（合并）`,
    body: tasks
      .map((task) => `## 来源：${task.title}\n${task.body}`)
      .join('\n\n'),
    acceptance: mergeAcceptance(tasks),
    dependencies: [
      ...new Set(
        tasks
          .flatMap((task) => task.dependencies)
          .filter((id) => !tasks.some((source) => source.id === id)),
      ),
    ],
    featureModuleIds: [
      ...new Set(tasks.flatMap((task) => task.featureModuleIds)),
    ],
  };
}

export function importCleanupProtectionReasons(
  workspace: Workspace,
  task: Task,
): string[] {
  const reasons: string[] = [];
  const conversation = workspace.conversations.find(
    (item) => item.id === task.conversationId,
  );
  if (!conversation || conversation.sourceType === 'manual')
    reasons.push('手动来源或来源不明');
  if (task.copiedAt) reasons.push('已复制');
  if (
    workspace.exports.some(
      (record) => record.type === '任务' && record.taskIds.includes(task.id),
    )
  )
    reasons.push('已导出');
  if (
    task.developmentReceiptIds?.length ||
    (workspace.protocolRecords || []).some(
      (record) =>
        (record.kind === 'development-receipt' && record.taskId === task.id) ||
        (record.kind === 'task-spec' && record.taskId === task.id),
    )
  )
    reasons.push('已关联开发回执或任务书记录');
  if (task.legacyImport) reasons.push('旧安装接管记录');
  if (
    workspace.operationLogs.some(
      (log) => log.type === '任务编辑' && log.targetId === task.id,
    )
  )
    reasons.push('已有手工编辑记录');
  if (
    workspace.sourceOccurrences.some(
      (occurrence) =>
        task.sourceOccurrenceIds.includes(occurrence.id) &&
        occurrence.sourceSnapshot &&
        occurrence.sourceSnapshot !== task.body,
    )
  )
    reasons.push('正文与来源快照不一致');
  if (task.status !== '待执行') reasons.push('已有任务状态变更');
  if (task.verification.status !== '未核实') reasons.push('已有验收记录');
  if (
    workspace.requirements.some((requirement) =>
      requirement.taskIds.includes(task.id),
    )
  )
    reasons.push('已关联需求');
  if (
    workspace.tasks.some(
      (candidate) =>
        candidate.id !== task.id && candidate.dependencies.includes(task.id),
    )
  )
    reasons.push('已被其他任务依赖');
  return reasons;
}

export function applyProposal(
  workspace: Workspace,
  proposalId: string,
  draft?: MergeDraft,
): { workspace: Workspace; log: OperationLog } {
  const proposal = workspace.proposals.find((item) => item.id === proposalId);
  if (!proposal) throw new Error('建议不存在');
  if (proposal.status === '已通过' && proposal.operationLogId)
    return {
      workspace,
      log: workspace.operationLogs.find(
        (log) => log.id === proposal.operationLogId,
      )!,
    };
  const error = proposalSourceError(proposal, workspace);
  if (error) throw new Error(error);
  const next = structuredClone(workspace);
  const target = next.proposals.find((item) => item.id === proposalId)!;
  const sources = next.tasks.filter((task) =>
    proposal.sourceTaskIds.includes(task.id),
  );
  const targetRequirements = next.requirements.filter((item) =>
    proposal.requirementIds.includes(item.id),
  );
  const targetModules = next.featureModules.filter((item) =>
    proposal.featureModuleIds.includes(item.id),
  );
  const before = snapshot(next, {
    tasks: proposal.sourceTaskIds,
    requirements: proposal.requirementIds,
    modules: proposal.featureModuleIds,
  });
  const timestamp = nowIso();
  const createdTasks: Task[] = [];
  if (proposal.type === '误导入整理') {
    if (!proposal.cleanup?.entries.length)
      throw new Error('整理建议没有可核对的来源');
    const project = next.projects.find(
      (item) => item.id === proposal.projectId,
    );
    if (project && proposal.cleanup.recordingStart)
      project.recordingStart = structuredClone(proposal.cleanup.recordingStart);
    for (const entry of proposal.cleanup.entries) {
      const task = next.tasks.find((item) => item.id === entry.taskId);
      if (!task) throw new Error('待整理任务不存在，请重新同步');
      const reasons = importCleanupProtectionReasons(next, task);
      if (reasons.length)
        throw new Error(
          `任务已有新的使用记录，不能整理：${task.title}（${reasons.join('、')}）`,
        );
      const occurrence = next.sourceOccurrences.find(
        (item) =>
          item.conversationId === entry.conversationId &&
          item.sourceRecordId === entry.sourceRecordId,
      );
      const currentFingerprint =
        occurrence?.sourceFingerprint || task.sourceContentFingerprint;
      if (!occurrence || currentFingerprint !== entry.sourceFingerprint)
        throw new Error('来源内容已变化，请重新核对整理建议');
      task.archived = true;
      task.excludedByProposalId = proposal.id;
      task.analysisPending = false;
      task.updatedAt = timestamp;
      next.sourceExclusions ??= [];
      if (
        !next.sourceExclusions.some(
          (item) =>
            item.projectId === proposal.projectId &&
            item.conversationId === entry.conversationId &&
            item.sourceRecordId === entry.sourceRecordId &&
            item.sourceFingerprint === entry.sourceFingerprint,
        )
      ) {
        next.sourceExclusions.push({
          projectId: proposal.projectId,
          conversationId: entry.conversationId,
          sourceRecordId: entry.sourceRecordId,
          sourceFingerprint: entry.sourceFingerprint,
          taskId: task.id,
          proposalId: proposal.id,
          excludedAt: timestamp,
        });
      }
    }
  } else if (proposal.type === '合并') {
    if (sources.length < 2) throw new Error('合并建议至少需要两个有效来源任务');
    const merge = draft || proposal.mergeDraft || defaultMergeDraft(sources);
    const first = sources[0];
    const taskId = makeId('task');
    const dependencyError = validateTaskDependencies(
      taskId,
      merge.dependencies,
      next.tasks,
    );
    if (dependencyError) throw new Error(dependencyError);
    const created: Task = {
      id: taskId,
      projectId: first.projectId,
      conversationId: first.conversationId,
      title: merge.title.trim() || '合并任务',
      body: merge.body,
      acceptance: merge.acceptance,
      dependencies: merge.dependencies,
      requirementIds: [
        ...new Set([
          ...proposal.requirementIds,
          ...sources.flatMap((item) => item.requirementIds),
        ]),
      ],
      featureModuleIds: merge.featureModuleIds,
      status: '待执行',
      difficulty: {
        level: '信息不足',
        source: '未评估',
        basis: '合并任务尚未进行难度评估',
      },
      verification: { status: '未核实', evidence: '' },
      versions: [
        {
          id: makeId('ver'),
          version: 1,
          title: merge.title,
          body: merge.body,
          acceptance: merge.acceptance,
          createdAt: timestamp,
          contentFingerprint: taskContentFingerprint({
            title: merge.title,
            body: merge.body,
            acceptance: merge.acceptance,
          }),
        },
      ],
      sourceOccurrenceIds: [
        ...new Set(sources.flatMap((item) => item.sourceOccurrenceIds)),
      ],
      archived: false,
      createdAt: timestamp,
      updatedAt: timestamp,
    };
    next.tasks.push(created);
    createdTasks.push(created);
    sources.forEach((task) => {
      task.status = '被替代';
      task.replacedByTaskId = taskId;
      task.mergedByTaskId = taskId;
      task.updatedAt = timestamp;
    });
    next.requirements.forEach((requirement) => {
      if (requirement.taskIds.some((id) => proposal.sourceTaskIds.includes(id)))
        requirement.taskIds.push(taskId);
      requirement.updatedAt = timestamp;
    });
    target.mergeDraft = merge;
  } else if (proposal.type === '需求匹配') {
    sources.forEach((task) => {
      task.requirementIds = [
        ...new Set([...task.requirementIds, ...proposal.requirementIds]),
      ];
      task.updatedAt = timestamp;
    });
    targetRequirements.forEach((requirement) => {
      requirement.taskIds = [
        ...new Set([...requirement.taskIds, ...proposal.sourceTaskIds]),
      ];
      requirement.updatedAt = timestamp;
    });
  } else if (proposal.type === '模块归档') {
    sources.forEach((task) => {
      task.featureModuleIds = [
        ...new Set([...task.featureModuleIds, ...proposal.featureModuleIds]),
      ];
      task.updatedAt = timestamp;
    });
    targetModules.forEach((module) => {
      module.requirementIds = [
        ...new Set([...module.requirementIds, ...proposal.requirementIds]),
      ];
      module.updatedAt = timestamp;
    });
  } else if (proposal.type === '依赖') {
    const task = sources[0];
    if (!task) throw new Error('依赖建议没有有效任务');
    const dependencies = [
      ...new Set([
        ...task.dependencies,
        ...(proposal.mergeDraft?.dependencies || []),
      ]),
    ];
    const dependencyError = validateTaskDependencies(
      task.id,
      dependencies,
      next.tasks,
    );
    if (dependencyError) throw new Error(dependencyError);
    task.dependencies = dependencies;
    task.updatedAt = timestamp;
  } else {
    const task = sources[0];
    if (!task) throw new Error('建议没有有效来源任务');
    const modules = sources.flatMap((source) => source.featureModuleIds);
    task.featureModuleIds = [
      ...new Set([
        ...task.featureModuleIds,
        ...proposal.featureModuleIds,
        ...modules,
      ]),
    ];
    task.updatedAt = timestamp;
  }
  const after = snapshot(next, {
    tasks: [...proposal.sourceTaskIds, ...createdTasks.map((task) => task.id)],
    requirements: proposal.requirementIds,
    modules: proposal.featureModuleIds,
  });
  const log: OperationLog = {
    id: makeId('log'),
    projectId: proposal.projectId,
    type: '审批通过',
    targetId: proposal.id,
    summary: `${proposal.type}：${proposal.title}`,
    before: JSON.stringify(before),
    after: JSON.stringify(after),
    createdAt: timestamp,
  };
  next.operationLogs.push(log);
  target.status = '已通过';
  target.operationLogId = log.id;
  target.updatedAt = timestamp;
  return { workspace: next, log };
}

export function undoApproval(
  workspace: Workspace,
  proposalId: string,
): Workspace {
  const next = structuredClone(workspace);
  const proposal = next.proposals.find((item) => item.id === proposalId);
  if (!proposal || proposal.status !== '已通过' || !proposal.operationLogId)
    throw new Error('只有已通过的审批可以撤销');
  const log = next.operationLogs.find(
    (item) => item.id === proposal.operationLogId,
  );
  if (!log?.before || !log.after) throw new Error('缺少撤销快照');
  const before = JSON.parse(log.before) as ApprovalSnapshot;
  const after = JSON.parse(log.after) as ApprovalSnapshot;
  const currentIds = [
    ...new Set([
      ...before.tasks.map((item) => item.id),
      ...after.tasks.map((item) => item.id),
      ...before.requirements.map((item) => item.id),
      ...before.modules.map((item) => item.id),
    ]),
  ];
  const current = snapshot(next, {
    tasks: currentIds.filter((id) =>
      after.tasks.some((item) => item.id === id),
    ),
    requirements: before.requirements.map((item) => item.id),
    modules: before.modules.map((item) => item.id),
  });
  if (JSON.stringify(current) !== JSON.stringify(after))
    throw new Error('审批生效后记录又有编辑，不能静默撤销；请先处理冲突');
  const afterTaskIds = new Set(after.tasks.map((item) => item.id));
  next.tasks = next.tasks.filter(
    (item) =>
      !afterTaskIds.has(item.id) ||
      before.tasks.some((old) => old.id === item.id),
  );
  for (const task of before.tasks) {
    const index = next.tasks.findIndex((item) => item.id === task.id);
    if (index >= 0) next.tasks[index] = task;
  }
  for (const requirement of before.requirements) {
    const index = next.requirements.findIndex(
      (item) => item.id === requirement.id,
    );
    if (index >= 0) next.requirements[index] = requirement;
  }
  for (const module of before.modules) {
    const index = next.featureModules.findIndex(
      (item) => item.id === module.id,
    );
    if (index >= 0) next.featureModules[index] = module;
  }
  if (proposal.type === '误导入整理') {
    next.sourceExclusions = (next.sourceExclusions || []).filter(
      (item) => item.proposalId !== proposal.id,
    );
  }
  const undoLog: OperationLog = {
    id: makeId('log'),
    projectId: proposal.projectId,
    type: '审批撤销',
    targetId: proposal.id,
    summary: `撤销：${proposal.title}`,
    createdAt: nowIso(),
  };
  next.operationLogs.push(undoLog);
  proposal.status = '待审批';
  proposal.operationLogId = undefined;
  proposal.updatedAt = nowIso();
  return next;
}

export function recordsForExport(
  workspace: Workspace,
  taskIds: string[],
  versions: Record<string, number>,
): ExportRecord[] {
  return taskIds.map((id) => {
    const task = workspace.tasks.find((item) => item.id === id)!;
    return {
      id: makeId('export'),
      projectId: task.projectId,
      type: '任务',
      filePath: '',
      taskIds: [id],
      versions: { [id]: versions[id] },
      createdAt: nowIso(),
    };
  });
}
