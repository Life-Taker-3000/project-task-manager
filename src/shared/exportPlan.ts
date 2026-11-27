import {
  currentVersion,
  isTaskValidForExport,
  makeId,
  nowIso,
  safeFileName,
} from './core';
import type {
  ExportDependencyRef,
  ExportExcludedItem,
  ExportPlan,
  ExportPlanGroup,
  ExportPlanInput,
  ExportSkippedItem,
  ExportTaskSnapshot,
  ExportWarningItem,
  Task,
  Workspace,
} from './model';
import {
  taskRecordState,
  defaultDeliveryExclusionReason,
} from './taskRecordState';
import { taskDeliveryIdentity } from './taskIdentity';

export function snapshotTask(task: Task): ExportTaskSnapshot {
  const version = task.versions.at(-1);
  const identity = taskDeliveryIdentity(task, version);
  return {
    taskId: task.id,
    projectId: task.projectId,
    version: identity.taskVersion,
    contentFingerprint: identity.contentFingerprint,
    versionId: version?.id || task.id,
    versionCreatedAt: version?.createdAt || task.createdAt,
    title: version?.title || task.title,
    body: version?.body || task.body,
    acceptance: [...(version?.acceptance || task.acceptance)],
    status: task.status,
    difficulty: structuredClone(task.difficulty),
    verification: structuredClone(task.verification),
    dependencies: [...task.dependencies],
    requirementIds: [...task.requirementIds],
    featureModuleIds: [...task.featureModuleIds],
    sourceOccurrenceIds: [...task.sourceOccurrenceIds],
    sourceLabel: task.sourceLabel,
  };
}

export function hasReadableExportTask(task: Task): boolean {
  const version = task.versions.at(-1);
  return Boolean(
    (version?.title || task.title).trim() ||
    (version?.body || task.body).trim(),
  );
}

function hasReadableContent(snapshot: ExportTaskSnapshot): boolean {
  return Boolean(snapshot.title.trim() || snapshot.body.trim());
}

function belongsToConversation(
  task: Task,
  conversationId: string,
  occurrenceConversationIds: Map<string, string>,
): boolean {
  return (
    task.conversationId === conversationId ||
    task.sourceOccurrenceIds.some(
      (id) => occurrenceConversationIds.get(id) === conversationId,
    )
  );
}

function matchesFilters(
  task: Task,
  input: ExportPlanInput,
  workspace: Workspace,
): boolean {
  const filters = input.filters;
  if (!filters) return true;
  const search = filters.search?.trim().toLowerCase();
  if (search && !`${task.title}${task.body}`.toLowerCase().includes(search))
    return false;
  if (filters.statuses?.length && !filters.statuses.includes(task.status))
    return false;
  if (
    filters.recordStates?.length &&
    !filters.recordStates.includes(taskRecordState(task, workspace))
  )
    return false;
  if (
    filters.difficulties?.length &&
    !filters.difficulties.includes(task.difficulty.level)
  )
    return false;
  if (filters.moduleId && !task.featureModuleIds.includes(filters.moduleId))
    return false;
  if (filters.sourceTools?.length) {
    const sources = new Set([
      task.sourceLabel,
      ...task.sourceOccurrenceIds.map(
        (id) =>
          workspace.sourceOccurrences.find((occurrence) => occurrence.id === id)
            ?.sourceTool,
      ),
    ]);
    if (!filters.sourceTools.some((source) => sources.has(source)))
      return false;
  }
  return true;
}

function cyclicTaskIds(tasks: Task[]): Set<string> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const indices = new Map<string, number>();
  const lowLinks = new Map<string, number>();
  const stack: string[] = [];
  const onStack = new Set<string>();
  const cyclic = new Set<string>();
  let index = 0;

  const visit = (task: Task): void => {
    indices.set(task.id, index);
    lowLinks.set(task.id, index);
    index += 1;
    stack.push(task.id);
    onStack.add(task.id);

    for (const dependencyId of task.dependencies) {
      const dependency = byId.get(dependencyId);
      if (!dependency) continue;
      if (!indices.has(dependency.id)) {
        visit(dependency);
        lowLinks.set(
          task.id,
          Math.min(lowLinks.get(task.id)!, lowLinks.get(dependency.id)!),
        );
      } else if (onStack.has(dependency.id)) {
        lowLinks.set(
          task.id,
          Math.min(lowLinks.get(task.id)!, indices.get(dependency.id)!),
        );
      }
    }

    if (lowLinks.get(task.id) !== indices.get(task.id)) return;
    const component: string[] = [];
    let member: string;
    do {
      member = stack.pop()!;
      onStack.delete(member);
      component.push(member);
    } while (member !== task.id);
    if (
      component.length > 1 ||
      (component.length === 1 &&
        byId.get(task.id)?.dependencies.includes(task.id))
    )
      component.forEach((id) => cyclic.add(id));
  };

  tasks.forEach((task) => {
    if (!indices.has(task.id)) visit(task);
  });
  return cyclic;
}

function orderSnapshots(snapshots: ExportTaskSnapshot[]): ExportTaskSnapshot[] {
  const byId = new Map(
    snapshots.map((snapshot) => [snapshot.taskId, snapshot]),
  );
  const visited = new Set<string>();
  const ordered: ExportTaskSnapshot[] = [];
  const visit = (snapshot: ExportTaskSnapshot): void => {
    if (visited.has(snapshot.taskId)) return;
    visited.add(snapshot.taskId);
    snapshot.dependencies.forEach((id) => {
      const dependency = byId.get(id);
      if (dependency) visit(dependency);
    });
    ordered.push(snapshot);
  };
  snapshots.forEach(visit);
  return ordered;
}

function dependencyLabel(
  dependencyId: string,
  snapshots: ExportTaskSnapshot[],
  external: ExportDependencyRef[],
): string {
  const snapshot = snapshots.find((item) => item.taskId === dependencyId);
  if (snapshot)
    return `${snapshot.title}（${snapshot.taskId} · v${snapshot.version}）`;
  const reference = external.find((item) => item.taskId === dependencyId);
  if (!reference) return dependencyId;
  const version = reference.version ? ` · v${reference.version}` : '';
  const warning = reference.warning ? ` · ${reference.warning}` : '';
  return `${reference.title}（${reference.taskId}${version}${warning}）`;
}

export function localFileTimestamp(value: string): string {
  const date = new Date(value);
  const pad = (part: number): string => String(part).padStart(2, '0');
  return [
    date.getFullYear(),
    pad(date.getMonth() + 1),
    pad(date.getDate()),
    '_',
    pad(date.getHours()),
    pad(date.getMinutes()),
    pad(date.getSeconds()),
  ].join('');
}

function renderGroup(
  plan: Omit<ExportPlan, 'files' | 'signature'>,
  group: Omit<ExportPlanGroup, 'sequence' | 'fileName' | 'content'>,
  sequence: number,
  fileCount: number,
  precedingFiles: ExportPlanGroup[],
): ExportPlanGroup {
  const ordered = orderSnapshots(group.snapshots);
  const precedingGroups = precedingFiles.filter((file) =>
    group.dependsOnGroupIds.includes(file.id),
  );
  const taskList = ordered
    .map(
      (snapshot, index) =>
        `${index + 1}. ${snapshot.title} · v${snapshot.version} · ${snapshot.taskId}`,
    )
    .join('\n');
  const externalConditions = group.externalDependencies.length
    ? group.externalDependencies
        .map((dependency) => {
          const version = dependency.version ? ` · v${dependency.version}` : '';
          const warning = dependency.warning ? ` · ${dependency.warning}` : '';
          return `- ${dependency.title}（${dependency.taskId}${version}${warning}）${group.orderingReliable ? '完成后执行本组' : '（前置关系未确定，需核对）'}`;
        })
        .join('\n')
    : '- 无外部前置任务';
  const groupConditions = group.orderingReliable
    ? precedingGroups.length
      ? precedingGroups
          .map(
            (file) =>
              `- 先完成第 ${file.sequence} 组“${file.name}（${file.snapshots.length} 项）”`,
          )
          .join('\n')
      : '- 无跨组前置执行组'
    : '- 前置关系未完全确定，以下组间关系仅供核对';
  const executionOrder = ordered
    .map(
      (snapshot, index) =>
        `${index + 1}. ${snapshot.title}（${snapshot.taskId}）`,
    )
    .join('\n');
  const taskSections = ordered
    .map((snapshot) => {
      const assessed =
        snapshot.difficulty.source !== '未评估' &&
        snapshot.difficulty.level !== '信息不足'
          ? `- 难度：${snapshot.difficulty.level}\n`
          : '';
      const acceptance = snapshot.acceptance.length
        ? `\n### 验收标准\n\n${snapshot.acceptance.map((item, index) => `${index + 1}. ${item}`).join('\n')}\n`
        : '';
      const evidence =
        snapshot.verification.status === '已验收' &&
        snapshot.verification.evidence.trim()
          ? `\n### 验收证据\n\n${snapshot.verification.evidence}\n`
          : '';
      return `<!-- ${JSON.stringify({ protocol: 'project-task-delivery', version: 1, projectId: plan.projectId, taskId: snapshot.taskId, taskVersion: snapshot.version, contentFingerprint: snapshot.contentFingerprint })} -->
## ${snapshot.title}

- 项目编号：${plan.projectId}
- 任务编号：${snapshot.taskId}
- 版本：v${snapshot.version}
- 内容指纹：${snapshot.contentFingerprint}
- 状态：${snapshot.status}
${assessed}- 前置依赖：${snapshot.dependencies.length ? snapshot.dependencies.map((id) => dependencyLabel(id, ordered, group.externalDependencies)).join('；') : '无'}

### 任务正文

${snapshot.body}
${acceptance}${evidence}`;
    })
    .join('\n\n---\n\n');
  const timestamp = localFileTimestamp(plan.generatedAt);
  const orderRequirement = group.orderingReliable
    ? '- 按上述顺序连续执行本文件中的全部任务。'
    : '- 按上述稳定整理顺序逐项核对；依赖存在缺失或循环，不表示已确定可并行或严格先后。';
  const content = `# ${plan.projectName} · ${group.name}

- 项目：${plan.projectName}
- 执行组：${group.name}
- 来源范围：${plan.scopeLabel}
- 任务数：${ordered.length}
- 批次：${plan.batchId}
- 生成时间：${plan.generatedAt}
- 执行顺序：第 ${sequence} / ${fileCount} 组${group.orderingReliable ? '' : '（顺序未确定）'}

## 任务及版本

${taskList}

## 前置条件

${groupConditions}
${externalConditions}

## 执行顺序

${executionOrder}

## 连续执行要求

${orderRequirement}
- 以本文件的任务范围和验收标准为准，不擅自扩大范围。
- 遇到阻塞、缺失信息或验收不确定时，先停下并说明具体问题。
- 不使用“文件已生成”代替任务完成或验收通过。

- 开始前核对项目编号、任务编号、版本和内容指纹；同项目、同任务、同版本同指纹已有“完成”回执时默认不重复开发。
- 部分完成只继续剩余范围；中断或受阻保留原因；旧版完成不能跳过新版。只有编号或导出记录不能证明完成。
- 只有开始标记而没有结束记录时按未知处理，不永久锁死；无证据时保持未知。
- 结束或中断时按项目协议写入 development-receipt；直接交付无软件批次时提供 taskVersion 和 contentFingerprint，不伪造 exportBatchId。

## 回执要求

- 逐项回报任务编号、完成内容和验证结果。
- 未完成项写明阻塞原因和下一步需要的信息。
- 涉及文件改动时列出改动文件，不省略失败或未执行项。

---

${taskSections}
`;
  return {
    ...group,
    taskIds: ordered.map((snapshot) => snapshot.taskId),
    snapshots: ordered,
    sequence,
    fileName: `${safeFileName(plan.projectName).slice(0, 60)}_${safeFileName(group.name).slice(0, 60)}_${ordered.length}_${timestamp}.md`,
    content,
  };
}

export function exportPlanSignature(plan: ExportPlan): string {
  return JSON.stringify({
    batchId: plan.batchId,
    generatedAt: plan.generatedAt,
    workspaceKind: plan.workspaceKind,
    projectId: plan.projectId,
    projectName: plan.projectName,
    scopeLabel: plan.scopeLabel,
    input: plan.input,
    totalTasks: plan.totalTasks,
    files: plan.files.map((file) => ({
      id: file.id,
      moduleId: file.moduleId,
      name: file.name,
      taskIds: file.taskIds,
      snapshots: file.snapshots.map((snapshot) => ({
        taskId: snapshot.taskId,
        projectId: snapshot.projectId,
        version: snapshot.version,
        contentFingerprint: snapshot.contentFingerprint,
        title: snapshot.title,
        body: snapshot.body,
        acceptance: snapshot.acceptance,
        status: snapshot.status,
        difficulty: {
          level: snapshot.difficulty.level,
          source: snapshot.difficulty.source,
        },
        verification:
          snapshot.verification.status === '已验收'
            ? snapshot.verification.evidence
            : '',
        dependencies: snapshot.dependencies,
        featureModuleIds: snapshot.featureModuleIds,
      })),
      sequence: file.sequence,
      fileName: file.fileName,
      content: file.content,
      dependsOnGroupIds: file.dependsOnGroupIds,
      externalDependencies: file.externalDependencies,
      orderingReliable: file.orderingReliable,
    })),
    warnings: plan.warnings,
    skippedItems: plan.skippedItems,
    excludedItems: plan.excludedItems,
  });
}

export function buildExportPlan(
  workspace: Workspace,
  input: ExportPlanInput,
  batchId = makeId('export_batch'),
  generatedAt = nowIso(),
): ExportPlan {
  const project = workspace.projects.find(
    (item) => item.id === input.projectId,
  );
  if (!project) throw new Error('项目不存在');
  const projectTasks = workspace.tasks.filter(
    (task) => task.projectId === input.projectId,
  );
  const byId = new Map(workspace.tasks.map((task) => [task.id, task]));
  const occurrenceConversationIds = new Map(
    workspace.sourceOccurrences.map((occurrence) => [
      occurrence.id,
      occurrence.conversationId,
    ]),
  );
  const scope = input.scope;
  let scopeLabel = '';
  let fallbackName = '任务合集';
  let scopedTasks: Task[];
  if (scope.kind === 'conversation') {
    const conversation = workspace.conversations.find(
      (item) => item.id === scope.conversationId,
    );
    if (!conversation || conversation.projectId !== input.projectId)
      throw new Error('来源对话不存在或不属于当前项目');
    scopeLabel = `对话：${conversation.title}`;
    fallbackName = conversation.title.trim() || '任务合集';
    scopedTasks = projectTasks.filter((task) =>
      belongsToConversation(
        task,
        scope.conversationId,
        occurrenceConversationIds,
      ),
    );
  } else {
    const module = workspace.featureModules.find(
      (item) => item.id === scope.moduleId,
    );
    if (!module || module.projectId !== input.projectId)
      throw new Error('功能模块不存在或不属于当前项目');
    scopeLabel = `模块：${module.name}`;
    fallbackName = module.name;
    scopedTasks = projectTasks.filter((task) =>
      task.featureModuleIds.includes(module.id),
    );
  }

  let candidates: Task[];
  if (input.selectedTaskIds?.length) {
    const selected = input.selectedTaskIds.map((id) => {
      const task = byId.get(id);
      if (!task) throw new Error('选择中包含不存在的任务');
      if (task.projectId !== input.projectId) throw new Error('不能跨项目导出');
      return task;
    });
    candidates = [...new Map(selected.map((task) => [task.id, task])).values()];
  } else {
    candidates = scopedTasks.filter((task) =>
      matchesFilters(task, input, workspace),
    );
  }

  const explicitSelection = Boolean(input.selectedTaskIds?.length);
  const excludedItems: ExportExcludedItem[] = [];
  const skippedItems: ExportSkippedItem[] = [];
  const exportable: Task[] = [];
  candidates.forEach((task) => {
    const version = currentVersion(task);
    if (task.archived || task.status === '已取消' || task.status === '被替代') {
      excludedItems.push({
        taskId: task.id,
        title: task.title,
        version,
        reason: task.archived
          ? '已归档'
          : task.status === '已取消'
            ? '已取消'
            : '被替代',
      });
    } else if (!isTaskValidForExport(task)) {
      excludedItems.push({
        taskId: task.id,
        title: task.title,
        version,
        reason:
          task.recordingEligible === false
            ? '接入前历史任务'
            : task.replacedByTaskId || task.mergedByTaskId
              ? '已被合并或替代'
              : '当前状态不可导出',
      });
    } else {
      const reason = explicitSelection
        ? undefined
        : defaultDeliveryExclusionReason(task, workspace);
      if (reason) {
        excludedItems.push({
          taskId: task.id,
          title: task.title,
          version,
          reason,
        });
      } else if (!hasReadableContent(snapshotTask(task))) {
        skippedItems.push({
          taskId: task.id,
          title: task.title,
          version,
          reason: '标题和正文均为空',
        });
      } else {
        exportable.push(task);
      }
    }
  });

  const validProjectTasks = projectTasks.filter(isTaskValidForExport);
  const cyclic = cyclicTaskIds(validProjectTasks);
  const modules = workspace.featureModules.filter(
    (module) => module.projectId === input.projectId,
  );
  const warnings: ExportWarningItem[] = [];
  exportable.forEach((task) => {
    const reasons: string[] = [];
    if (cyclic.has(task.id)) reasons.push('任务依赖形成循环');
    task.dependencies.forEach((id) => {
      const dependency = byId.get(id);
      if (!dependency) reasons.push(`缺失依赖：${id}`);
      else if (dependency.projectId !== input.projectId)
        reasons.push(`跨项目前置任务：${dependency.title}`);
      else if (dependency.archived)
        reasons.push(`前置任务已归档：${dependency.title}`);
      else if (!isTaskValidForExport(dependency))
        reasons.push(
          `前置任务无效：${dependency.title}（${dependency.status}）`,
        );
    });
    if (reasons.length)
      warnings.push({
        taskId: task.id,
        title: task.title,
        version: currentVersion(task),
        reasons: [...new Set(reasons)],
      });
  });

  const assignments = new Map<string, ExportPlanGroup>();
  const fallbackId = `scope_${scope.kind}_${scope.kind === 'conversation' ? scope.conversationId : scope.moduleId}`;
  exportable.forEach((task) => {
    const module = modules.find((item) =>
      task.featureModuleIds.includes(item.id),
    );
    const groupId = module ? `module_${module.id}` : fallbackId;
    const existing = assignments.get(groupId);
    const target =
      existing ||
      ({
        id: groupId,
        moduleId: module?.id,
        name: module?.name || fallbackName,
        taskIds: [],
        snapshots: [],
        sequence: 0,
        dependsOnGroupIds: [],
        externalDependencies: [],
        orderingReliable: true,
        fileName: '',
        content: '',
      } satisfies ExportPlanGroup);
    if (!existing) assignments.set(groupId, target);
    target.taskIds.push(task.id);
    target.snapshots.push(snapshotTask(task));
  });

  const groups = [...assignments.values()];
  const taskGroup = new Map<string, ExportPlanGroup>();
  groups.forEach((group) =>
    group.taskIds.forEach((taskId) => taskGroup.set(taskId, group)),
  );
  groups.forEach((group) => {
    const dependencyGroups = new Set<string>();
    const externalDependencies = new Map<string, ExportDependencyRef>();
    group.snapshots.forEach((snapshot) => {
      snapshot.dependencies.forEach((id) => {
        const dependencyGroup = taskGroup.get(id);
        if (dependencyGroup === group) return;
        if (dependencyGroup) dependencyGroups.add(dependencyGroup.id);
        const dependency = byId.get(id);
        const dependencyModule = dependency
          ? modules.find((module) =>
              dependency.featureModuleIds.includes(module.id),
            )
          : undefined;
        let warning: string | undefined;
        if (!dependency) warning = '依赖不存在';
        else if (dependency.projectId !== input.projectId)
          warning = '跨项目前置条件';
        else if (dependency.archived) warning = '前置任务已归档';
        else if (!isTaskValidForExport(dependency))
          warning = `前置任务${dependency.status}`;
        externalDependencies.set(id, {
          taskId: id,
          title: dependency?.title || id,
          version: dependency ? currentVersion(dependency) : undefined,
          groupId: dependencyModule
            ? `module_${dependencyModule.id}`
            : undefined,
          groupName: dependencyModule?.name,
          warning,
        });
      });
    });
    group.dependsOnGroupIds = [...dependencyGroups];
    group.externalDependencies = [...externalDependencies.values()];
    group.orderingReliable =
      !group.snapshots.some((snapshot) => cyclic.has(snapshot.taskId)) &&
      !group.externalDependencies.some((dependency) => dependency.warning);
  });

  const orderedGroups: ExportPlanGroup[] = [];
  const remaining = new Set(groups);
  while (remaining.size) {
    const next = groups.find(
      (group) =>
        remaining.has(group) &&
        group.dependsOnGroupIds.every((id) =>
          orderedGroups.some((ordered) => ordered.id === id),
        ),
    );
    if (next) {
      remaining.delete(next);
      orderedGroups.push(next);
      continue;
    }
    remaining.forEach((group) => {
      group.orderingReliable = false;
      group.snapshots.forEach((snapshot) => {
        const warning = warnings.find(
          (item) => item.taskId === snapshot.taskId,
        );
        if (warning) {
          if (!warning.reasons.includes('执行组依赖形成循环'))
            warning.reasons.push('执行组依赖形成循环');
        } else {
          warnings.push({
            taskId: snapshot.taskId,
            title: snapshot.title,
            version: snapshot.version,
            reasons: ['执行组依赖形成循环'],
          });
        }
      });
    });
    groups
      .filter((group) => remaining.has(group))
      .forEach((group) => {
        remaining.delete(group);
        orderedGroups.push(group);
      });
  }

  const basePlan = {
    batchId,
    generatedAt,
    workspaceKind: workspace.kind,
    projectId: project.id,
    projectName: project.name,
    scopeLabel,
    input: structuredClone(input),
    totalTasks: exportable.length,
    warnings,
    skippedItems,
    excludedItems,
    versions: Object.fromEntries(
      exportable.map((task) => [task.id, currentVersion(task)]),
    ),
  };
  const files: ExportPlanGroup[] = [];
  orderedGroups.forEach((group, index) => {
    files.push(
      renderGroup(basePlan, group, index + 1, orderedGroups.length, [...files]),
    );
  });
  const plan: ExportPlan = { ...basePlan, files, signature: '' };
  plan.signature = exportPlanSignature(plan);
  return plan;
}
