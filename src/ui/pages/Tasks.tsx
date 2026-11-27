import { useEffect, useMemo, useState } from 'react';
import { Download, FileUp, MessageSquareText, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import PageToolbar from '@/components/PageToolbar';
import ResizableSidebar from '@/components/ResizableSidebar';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { isTaskValidForExport, isTaskVersionExported } from '../../shared/core';
import {
  buildExportPlan,
  hasReadableExportTask,
} from '../../shared/exportPlan';
import {
  defaultDeliveryExclusionReason,
  taskExecutionEvidence,
  taskRecordState,
} from '../../shared/taskRecordState';
import {
  taskRecordStates,
  type Conversation,
  type ExportPlanInput,
  type Task,
  type TaskRecordState,
} from '../../shared/model';
import type { PageProps } from '../App';
import TaskDetailSheet from '../tasks/TaskDetailSheet';
import ExportDialog from '../tasks/ExportDialog';
import TaskImportDialog from '../tasks/TaskImportDialog';
import { taskDisplayTitle } from '../../shared/taskPresentation';

function taskBelongsToConversation(
  task: Task,
  conversation: Conversation,
  occurrenceConversationIds: Map<string, string>,
): boolean {
  return (
    task.projectId === conversation.projectId &&
    (task.conversationId === conversation.id ||
      task.sourceOccurrenceIds.some(
        (id) => occurrenceConversationIds.get(id) === conversation.id,
      ))
  );
}

function statusClass(status: TaskRecordState): string {
  if (status === '有开发反馈') return 'bg-emerald-50 text-emerald-700';
  if (status === '已取消' || status === '已合并' || status === '已替代')
    return 'bg-muted text-muted-foreground line-through';
  return 'bg-accent text-accent-foreground';
}

export default function Tasks(page: PageProps) {
  const { workspace, projectId, focus, clearFocus } = page;
  const conversations = useMemo(
    () =>
      workspace.conversations.filter((item) => item.projectId === projectId),
    [workspace.conversations, projectId],
  );
  const projectTasks = useMemo(
    () => workspace.tasks.filter((item) => item.projectId === projectId),
    [workspace.tasks, projectId],
  );
  const occurrenceConversationIds = useMemo(
    () =>
      new Map(
        workspace.sourceOccurrences.map((item) => [
          item.id,
          item.conversationId,
        ]),
      ),
    [workspace.sourceOccurrences],
  );
  const [conversationId, setConversationId] = useState<string | undefined>(
    conversations[0]?.id,
  );
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<TaskRecordState>();
  const [selectedTaskId, setSelectedTaskId] = useState<string>();
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const [importOpen, setImportOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  useEffect(() => {
    setSelectedTaskIds([]);
    setSelectedTaskId(undefined);
  }, [projectId]);

  useEffect(() => {
    setSearch('');
    setSelectedTaskIds([]);
  }, [conversationId]);

  useEffect(() => {
    if (
      !conversationId ||
      !conversations.some((item) => item.id === conversationId)
    )
      setConversationId(conversations[0]?.id);
  }, [conversations, conversationId]);

  useEffect(() => {
    if (focus?.type === 'task') {
      const task = projectTasks.find((item) => item.id === focus.id);
      if (task) {
        setConversationId(task.conversationId);
        setSelectedTaskIds([]);
        setSelectedTaskId(task.id);
      }
      clearFocus();
    }
    if (focus?.type === 'conversation') {
      setConversationId(focus.id);
      setSelectedTaskIds([]);
      clearFocus();
    }
  }, [focus, projectTasks, clearFocus]);

  const conversationTasks = useMemo(() => {
    const conversation = conversations.find(
      (item) => item.id === conversationId,
    );
    if (!conversation) return [];
    return projectTasks.filter(
      (task) =>
        !task.archived &&
        taskBelongsToConversation(
          task,
          conversation,
          occurrenceConversationIds,
        ),
    );
  }, [projectTasks, conversations, conversationId, occurrenceConversationIds]);

  const filtered = useMemo(
    () =>
      conversationTasks
        .filter(
          (task) =>
            (!search ||
              `${task.title}${task.body}`
                .toLocaleLowerCase()
                .includes(search.toLocaleLowerCase())) &&
            (!status || taskRecordState(task, workspace) === status),
        )
        .map((task, index) => ({ task, index }))
        .sort((left, right) => {
          const leftExported = isTaskVersionExported(
            left.task,
            workspace.exports,
          );
          const rightExported = isTaskVersionExported(
            right.task,
            workspace.exports,
          );
          return (
            Number(leftExported) - Number(rightExported) ||
            left.index - right.index
          );
        })
        .map(({ task }) => task),
    [conversationTasks, search, status, workspace],
  );

  useEffect(() => {
    const visibleIds = new Set(filtered.map((task) => task.id));
    setSelectedTaskIds((ids) =>
      ids.filter((id) => {
        const task = projectTasks.find((item) => item.id === id);
        return task && visibleIds.has(id) && isTaskValidForExport(task);
      }),
    );
  }, [filtered, projectTasks]);

  useEffect(() => {
    setSelectedTaskIds((ids) =>
      ids.filter((id) => {
        const task = projectTasks.find((item) => item.id === id);
        return (
          task &&
          taskExecutionEvidence(task, workspace).latestOutcome !== '完成'
        );
      }),
    );
  }, [workspace.protocolRecords, projectTasks]);

  const currentConversation = conversations.find(
    (item) => item.id === conversationId,
  );
  const selectedTask = projectTasks.find((task) => task.id === selectedTaskId);
  const exportInput = useMemo<ExportPlanInput | undefined>(() => {
    if (!currentConversation) return undefined;
    return {
      projectId,
      scope: { kind: 'conversation', conversationId: currentConversation.id },
      filters: {
        search: search || undefined,
        recordStates: status ? [status] : undefined,
      },
      selectedTaskIds: selectedTaskIds.length ? selectedTaskIds : undefined,
    };
  }, [currentConversation, projectId, search, status, selectedTaskIds]);
  const exportPlan = useMemo(() => {
    if (!exportInput) return undefined;
    try {
      return buildExportPlan(workspace, exportInput);
    } catch {
      return undefined;
    }
  }, [workspace, exportInput]);
  const visibleExportTasks = filtered.filter(
    (task) => isTaskValidForExport(task) && hasReadableExportTask(task),
  );
  const exportedCount = visibleExportTasks.filter(
    (task) =>
      defaultDeliveryExclusionReason(task, workspace) === '当前版本已导出',
  ).length;
  const completedCount = visibleExportTasks.filter(
    (task) =>
      defaultDeliveryExclusionReason(task, workspace) ===
      '当前版本已有完成反馈',
  ).length;
  const unexportedCount =
    visibleExportTasks.length - exportedCount - completedCount;
  const historyCount =
    filtered.length -
    filtered.filter((task) => isTaskValidForExport(task)).length;
  const hasSelection = selectedTaskIds.length > 0;
  const exportDisabledReason = !exportInput
    ? '请先选择来源对话'
    : !exportPlan?.files.length
      ? hasSelection
        ? exportPlan?.skippedItems.length
          ? '所选任务没有可导出内容'
          : '所选任务均不可作为新开发任务导出'
        : unexportedCount
          ? '当前范围没有可导出的任务'
          : visibleExportTasks.length
            ? '没有仍需交付的任务'
            : '当前范围没有可导出任务'
      : undefined;
  const exportSummary = hasSelection
    ? [`已选 ${selectedTaskIds.length} 项`, exportDisabledReason]
        .filter(Boolean)
        .join(' · ')
    : [
        `${visibleExportTasks.length} 项任务`,
        visibleExportTasks.length
          ? exportedCount === visibleExportTasks.length
            ? '全部已导出'
            : `${exportedCount ? `${exportedCount} 项已导出 · ` : ''}${completedCount ? `${completedCount} 项已有完成反馈 · ` : ''}${unexportedCount} 项未导出`
          : '',
        historyCount ? `${historyCount} 项历史记录` : '',
        visibleExportTasks.length && !unexportedCount
          ? ''
          : exportDisabledReason,
      ]
        .filter(Boolean)
        .join(' · ');

  return (
    <div className="flex h-full min-h-0 flex-col" data-tour-target="tasks-area">
      <PageToolbar
        title="对话与任务"
        pendingCount={page.pendingCount}
        pendingOpen={page.pendingOpen}
        syncStatus={page.syncStatus}
        onPending={page.togglePending}
        onRefresh={() => void page.sync()}
        actions={
          <Button
            variant="ghost"
            size="sm"
            className="h-9 gap-1.5"
            onClick={() => setImportOpen(true)}
          >
            <FileUp className="size-4" />
            <span className="hidden lg:inline">导入</span>
          </Button>
        }
      />

      {conversations.length ? (
        <div className="flex min-h-0 flex-1 border-t">
          <ResizableSidebar
            id="conversations"
            defaultWidth={240}
            minWidth={180}
            maxWidth={420}
            contentMinWidth={320}
            label="调整来源对话宽度"
            sidebar={
              <aside className="flex h-full min-w-0 flex-col bg-sidebar/40">
                <div className="flex h-12 shrink-0 items-center gap-2 px-4">
                  <h2 className="text-sm font-medium">来源对话</h2>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {conversations.length}
                  </span>
                </div>
                <div className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 pb-3">
                  {conversations.map((conversation) => {
                    const count = projectTasks.filter((task) =>
                      taskBelongsToConversation(
                        task,
                        conversation,
                        occurrenceConversationIds,
                      ),
                    ).length;
                    const selected = conversation.id === conversationId;
                    return (
                      <button
                        key={conversation.id}
                        type="button"
                        className={`w-full rounded-lg px-3 py-3 text-left transition-colors ${selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}
                        aria-current={selected ? 'true' : undefined}
                        onClick={() => {
                          setConversationId(conversation.id);
                          setSelectedTaskIds([]);
                        }}
                      >
                        <span className="flex items-start gap-2">
                          <MessageSquareText
                            className={`mt-0.5 size-4 shrink-0 ${selected ? 'text-primary' : 'text-muted-foreground'}`}
                          />
                          <span className="min-w-0 flex-1">
                            <span className="block break-words text-sm font-medium">
                              {conversation.title}
                            </span>
                            <span
                              className="mt-1 block truncate text-[11px] text-muted-foreground"
                              title={conversation.sourceConversationId}
                            >
                              {conversation.sourceType === 'manual'
                                ? '手动来源'
                                : conversation.sourceTool}
                              {conversation.titleOrigin === 'automatic' &&
                                ' · 自动命名'}{' '}
                              · {count} 项
                            </span>
                          </span>
                        </span>
                        {conversation.legacySourceConfidence ===
                          '来源待核实' && (
                          <span className="mt-2 inline-block rounded bg-amber-50 px-1.5 py-0.5 text-[11px] text-amber-700">
                            来源待核实
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </aside>
            }
          >
            <section className="flex h-full min-w-0 flex-col">
              <div className="shrink-0 border-b px-5 py-4">
                <div className="mb-3 flex items-baseline gap-3">
                  <h2 className="min-w-0 truncate text-base font-medium">
                    {currentConversation?.title || '请选择对话'}
                  </h2>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <div className="relative min-w-[180px] flex-1 sm:max-w-[280px]">
                    <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
                    <Input
                      className="h-9 pl-8"
                      value={search}
                      onChange={(event) => {
                        setSearch(event.target.value);
                        setSelectedTaskIds([]);
                      }}
                      placeholder="搜索标题或正文"
                      aria-label="搜索任务"
                    />
                  </div>
                  <Select
                    value={status || '__all__'}
                    onValueChange={(value) =>
                      setStatus(
                        value === '__all__'
                          ? undefined
                          : (value as TaskRecordState),
                      )
                    }
                  >
                    <SelectTrigger
                      className="h-9 w-[108px]"
                      aria-label="按交接记录筛选"
                    >
                      <SelectValue placeholder="交接记录" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="__all__">全部记录</SelectItem>
                      {taskRecordStates.map((value) => (
                        <SelectItem key={value} value={value}>
                          {value}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-9"
                    onClick={() => {
                      if (hasSelection) {
                        setSelectedTaskIds([]);
                        return;
                      }
                      setSelectedTaskIds((ids) => [
                        ...new Set([
                          ...ids,
                          ...filtered
                            .filter(
                              (task) =>
                                isTaskValidForExport(task) &&
                                hasReadableExportTask(task) &&
                                !defaultDeliveryExclusionReason(
                                  task,
                                  workspace,
                                ),
                            )
                            .map((task) => task.id),
                        ]),
                      ]);
                    }}
                  >
                    {hasSelection ? '取消全选' : '全选'}
                  </Button>
                  <div
                    className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-2"
                    data-tour-target="export-area"
                  >
                    <span className="text-xs text-muted-foreground">
                      {exportSummary}
                    </span>
                    <Button
                      className="h-9 shrink-0 gap-1.5"
                      disabled={!exportInput || !exportPlan?.files.length}
                      title={exportDisabledReason}
                      onClick={() => setExportOpen(true)}
                    >
                      <Download className="size-4" />
                      {hasSelection ? '导出所选' : '导出任务书'}
                    </Button>
                  </div>
                </div>
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto">
                {filtered.length ? (
                  <div className="divide-y">
                    {filtered.map((task) => {
                      const moduleNames = workspace.featureModules
                        .filter((module) =>
                          task.featureModuleIds.includes(module.id),
                        )
                        .map((module) => module.name)
                        .join('、');
                      const displayTitle = taskDisplayTitle(task);
                      const recordState = taskRecordState(task, workspace);
                      const assessedDifficulty =
                        task.difficulty.source !== '未评估' &&
                        task.difficulty.level !== '信息不足'
                          ? task.difficulty.level
                          : undefined;
                      return (
                        <div
                          key={task.id}
                          className="group flex items-start gap-3 px-5 py-4 hover:bg-muted/35"
                        >
                          <button
                            type="button"
                            className="min-w-0 flex-1 text-left"
                            aria-label={`查看任务：${displayTitle}`}
                            onClick={() => setSelectedTaskId(task.id)}
                          >
                            <span
                              className="line-clamp-2 break-words text-[15px] leading-6 font-medium"
                              title={displayTitle}
                            >
                              {displayTitle}
                            </span>
                            <span className="mt-1.5 flex min-h-5 flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[11px] font-medium ${statusClass(recordState)}`}
                              >
                                {recordState}
                              </span>
                              {moduleNames && (
                                <span className="max-w-[280px] truncate">
                                  {moduleNames}
                                </span>
                              )}
                              {assessedDifficulty && (
                                <>
                                  <span>·</span>
                                  <span>{assessedDifficulty}</span>
                                </>
                              )}
                            </span>
                          </button>
                          <Button
                            variant={
                              selectedTaskIds.includes(task.id)
                                ? 'default'
                                : 'outline'
                            }
                            size="sm"
                            className="h-8 w-[88px] shrink-0 px-2"
                            aria-pressed={selectedTaskIds.includes(task.id)}
                            disabled={!isTaskValidForExport(task)}
                            onClick={() =>
                              setSelectedTaskIds((ids) =>
                                ids.includes(task.id)
                                  ? ids.filter((id) => id !== task.id)
                                  : [...ids, task.id],
                              )
                            }
                          >
                            {selectedTaskIds.includes(task.id)
                              ? '已选择'
                              : '选择'}
                          </Button>
                        </div>
                      );
                    })}
                  </div>
                ) : (
                  <div className="grid h-full min-h-[240px] place-items-center p-6 text-center">
                    <div className="space-y-2">
                      <p className="text-sm font-medium">
                        {conversationTasks.length
                          ? '没有符合筛选条件的任务'
                          : '这个对话还没有任务'}
                      </p>
                      <p className="text-sm text-muted-foreground">
                        {conversationTasks.length
                          ? '调整搜索或筛选条件。'
                          : '导入任务书后会显示在这里。'}
                      </p>
                      {!conversationTasks.length && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => setImportOpen(true)}
                        >
                          导入任务书
                        </Button>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </section>
          </ResizableSidebar>
        </div>
      ) : (
        <div className="grid flex-1 place-items-center border-t p-6 text-center">
          <div className="space-y-3">
            <MessageSquareText className="mx-auto size-6 text-muted-foreground" />
            <h2 className="text-lg font-medium">暂无来源对话</h2>
            <p className="text-sm text-muted-foreground">
              导入任务书时会创建来源对话。
            </p>
            <div data-tour-target="export-area" className="space-y-1">
              <p className="text-xs text-muted-foreground">
                有任务后，可在这里选择并导出给开发工具。
              </p>
            </div>
            <Button onClick={() => setImportOpen(true)}>
              <FileUp />
              导入任务书
            </Button>
          </div>
        </div>
      )}

      {exportOpen && exportInput && (
        <ExportDialog
          input={exportInput}
          page={page}
          onClose={() => setExportOpen(false)}
        />
      )}
      {selectedTask && (
        <TaskDetailSheet
          key={selectedTask.id}
          task={selectedTask}
          page={page}
          onClose={() => setSelectedTaskId(undefined)}
        />
      )}
      <TaskImportDialog
        open={importOpen}
        conversationId={conversationId}
        page={page}
        onClose={() => setImportOpen(false)}
      />
    </div>
  );
}
