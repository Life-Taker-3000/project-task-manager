import { useMemo, useState } from 'react';
import { Download, FolderOpen, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { buildExportPlan } from '../../shared/exportPlan';
import type {
  ExportPlan,
  ExportPlanInput,
  ExportPlanRunResult,
} from '../../shared/model';
import type { PageProps } from '../App';

interface ExportDialogProps {
  input: ExportPlanInput;
  onClose: () => void;
  page: PageProps;
}

export default function ExportDialog({
  input,
  onClose,
  page,
}: ExportDialogProps) {
  const [planInput, setPlanInput] = useState(input);
  const [plan, setPlan] = useState<ExportPlan>(() =>
    buildExportPlan(page.workspace, planInput),
  );
  const [directory, setDirectory] = useState(
    page.workspace.settings.defaultExportDirectory,
  );
  const [result, setResult] = useState<ExportPlanRunResult>();
  const [exporting, setExporting] = useState(false);
  const latestPlan = useMemo(() => {
    try {
      return buildExportPlan(
        page.workspace,
        planInput,
        plan.batchId,
        plan.generatedAt,
      );
    } catch {
      return undefined;
    }
  }, [page.workspace, planInput, plan.batchId, plan.generatedAt]);
  const stale = latestPlan ? latestPlan.signature !== plan.signature : true;
  const warningReasons = Array.from(
    plan.warnings.reduce((counts, item) => {
      item.reasons.forEach((reason) =>
        counts.set(reason, (counts.get(reason) || 0) + 1),
      );
      return counts;
    }, new Map<string, number>()),
  );
  const emptyReason = plan.skippedItems.length
    ? '所选任务的标题和正文均为空，无法生成任务书。'
    : plan.excludedItems.length &&
        plan.excludedItems.every(
          (item) =>
            item.reason === '当前版本已导出' ||
            item.reason === '当前版本已有完成反馈',
        )
      ? '当前范围没有未导出或待交付的任务。可明确选择已导出或有反馈任务再次导出。'
      : plan.excludedItems.length &&
          plan.excludedItems.every((item) =>
            ['已归档', '已取消', '被替代'].includes(item.reason),
          )
        ? '当前范围没有可用于新开发交付的任务。'
        : '当前范围没有可导出的任务。';

  const refreshPlan = (): void => {
    const failedTaskIds = result?.failures.flatMap(
      (failure) => failure.taskIds,
    );
    const nextInput =
      failedTaskIds?.length && planInput.selectedTaskIds?.length
        ? { ...planInput, selectedTaskIds: failedTaskIds }
        : planInput;
    setResult(undefined);
    setPlanInput(nextInput);
    setPlan(buildExportPlan(page.workspace, nextInput));
  };

  const chooseDirectory = async (): Promise<void> => {
    const selected = await page.run(() => window.desktop.chooseDirectory());
    if (selected?.path) setDirectory(selected.path);
  };

  const runExport = async (
    nextPlan: ExportPlan,
    nextInput: ExportPlanInput,
  ): Promise<void> => {
    setPlan(nextPlan);
    setPlanInput(nextInput);
    const next = await page.run(() =>
      window.desktop.exportPlan(page.workspace.kind, {
        input: nextInput,
        batchId: nextPlan.batchId,
        generatedAt: nextPlan.generatedAt,
        expectedSignature: nextPlan.signature,
        directory: directory || undefined,
      }),
    );
    if (next) {
      setResult(next);
      await page.refresh();
    }
  };

  const exportFiles = async (): Promise<void> => {
    setExporting(true);
    try {
      await runExport(buildExportPlan(page.workspace, planInput), planInput);
    } finally {
      setExporting(false);
    }
  };

  const retryFailed = async (): Promise<void> => {
    if (!result) return;
    const failedTaskIds = [
      ...new Set(result.failures.flatMap((failure) => failure.taskIds)),
    ];
    if (!failedTaskIds.length) return;
    const nextInput = { ...planInput, selectedTaskIds: failedTaskIds };
    const nextPlan = buildExportPlan(
      page.workspace,
      nextInput,
      plan.batchId,
      plan.generatedAt,
    );
    setExporting(true);
    try {
      const next = await page.run(() =>
        window.desktop.exportPlan(page.workspace.kind, {
          input: nextInput,
          batchId: nextPlan.batchId,
          generatedAt: nextPlan.generatedAt,
          expectedSignature: nextPlan.signature,
          directory: directory || undefined,
        }),
      );
      if (!next) return;
      setResult({
        ...next,
        files: [...result.files, ...next.files],
        collaborationStatus:
          next.collaborationStatus === 'pending' ||
          result.collaborationStatus === 'pending'
            ? 'pending'
            : next.collaborationStatus,
      });
      await page.refresh();
    } finally {
      setExporting(false);
    }
  };

  const retryCollaboration = async (): Promise<void> => {
    if (!result) return;
    setExporting(true);
    try {
      const files = [...result.files];
      for (let index = 0; index < files.length; index += 1) {
        const file = files[index];
        if (file.collaborationStatus !== 'pending' || !file.recordId) continue;
        const recordId = file.recordId;
        const next = await page.run(() =>
          window.desktop.syncExportCollaboration(page.workspace.kind, recordId),
        );
        if (!next) continue;
        const record = next.workspace.exports.find(
          (item) => item.id === recordId,
        );
        if (!record?.collaborationStatus) continue;
        files[index] = {
          ...file,
          collaborationStatus: record.collaborationStatus,
          collaborationError: record.collaborationError,
        };
      }
      setResult({
        ...result,
        collaborationStatus: files.some(
          (file) => file.collaborationStatus === 'pending',
        )
          ? 'pending'
          : files.some((file) => file.collaborationStatus === 'synced')
            ? 'synced'
            : 'not-needed',
        files,
      });
      await page.refresh();
    } finally {
      setExporting(false);
    }
  };

  const openFolder = async (): Promise<void> => {
    const recordId = result?.files.find((file) => file.recordId)?.recordId;
    if (recordId)
      await page.run(() =>
        window.desktop.openExportFolder(page.workspace.kind, recordId),
      );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !exporting) onClose();
      }}
    >
      <DialogContent
        className="flex max-h-[calc(100dvh-32px)] w-[calc(100vw-32px)] flex-col gap-0 overflow-hidden p-0 sm:max-w-[680px]"
        showCloseButton={!exporting}
        aria-busy={exporting}
      >
        <DialogHeader className="shrink-0 border-b px-6 py-5 pr-12">
          <DialogTitle className="text-lg">导出任务书</DialogTitle>
          <DialogDescription>
            {plan.totalTasks} 项任务 · {plan.files.length} 份任务书
            {plan.skippedItems.length > 0 &&
              ` · ${plan.skippedItems.length} 项无内容已跳过`}
            {plan.warnings.length > 0 &&
              ` · ${plan.warnings.length} 项有依赖提醒`}
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
          {stale && !result && (
            <div className="mb-4 flex items-center justify-between gap-3 border-l-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <span>任务或分组已变化，请刷新计划。</span>
              <Button variant="ghost" size="sm" onClick={refreshPlan}>
                刷新计划
              </Button>
            </div>
          )}

          {result && (
            <div
              className={`mb-4 border-l-2 px-3 py-2 text-sm ${result.failures.length ? 'border-amber-400 bg-amber-50 text-amber-900' : 'border-emerald-500 bg-emerald-50 text-emerald-900'}`}
              role="status"
            >
              <p className="font-medium">
                {result.failures.length
                  ? `已导出 ${result.files.filter((file) => file.status === 'exported').length} 份，${result.failures.length} 份未完成`
                  : `已导出 ${result.files.length} 份任务书`}
              </p>
              {result.files.some((file) => file.status === 'file-only') && (
                <p className="mt-1 text-xs">
                  文件已生成，但软件导出记录未保存；不会重复生成已成功部分。
                </p>
              )}
              {result.collaborationStatus === 'pending' && (
                <div className="mt-1 flex items-center justify-between gap-3">
                  <p className="text-xs">
                    任务书已导出，项目协作记录暂未同步。
                  </p>
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={exporting}
                    onClick={() => void retryCollaboration()}
                  >
                    重试协作同步
                  </Button>
                </div>
              )}
              {result.failures.map((failure) => (
                <p
                  key={`${failure.fileName}-${failure.stage || 'file'}`}
                  className="mt-1 break-words text-xs"
                >
                  {failure.fileName}：{failure.error}
                </p>
              ))}
            </div>
          )}

          {plan.warnings.length > 0 && (
            <details className="mb-4 border-l-2 border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <summary className="cursor-pointer font-medium">
                {plan.warnings.length} 项任务有依赖提醒，不影响导出
              </summary>
              <ul className="mt-2 space-y-1 pl-5 text-xs leading-5">
                {warningReasons.map(([reason, count]) => (
                  <li key={reason}>
                    {reason} · {count} 项
                  </li>
                ))}
              </ul>
              <details className="mt-2">
                <summary className="cursor-pointer text-xs">
                  查看任务明细
                </summary>
                <ul className="mt-2 space-y-2 pl-5 text-xs leading-5">
                  {plan.warnings.map((item) => (
                    <li key={item.taskId}>
                      {item.title}：{item.reasons.join('；')}
                    </li>
                  ))}
                </ul>
              </details>
            </details>
          )}

          {plan.skippedItems.length > 0 && (
            <details className="mb-4 px-1 text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                已跳过 {plan.skippedItems.length} 项无内容任务
              </summary>
              <ul className="mt-2 space-y-1 pl-5 text-xs leading-5 text-muted-foreground">
                {plan.skippedItems.map((item) => (
                  <li key={item.taskId}>
                    {item.title || item.taskId} · v{item.version}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {plan.excludedItems.length > 0 && (
            <details className="mb-4 px-1 text-sm">
              <summary className="cursor-pointer text-muted-foreground">
                已排除 {plan.excludedItems.length} 项
              </summary>
              <ul className="mt-2 space-y-1 pl-5 text-xs leading-5 text-muted-foreground">
                {plan.excludedItems.map((item) => (
                  <li key={item.taskId}>
                    {item.title} · v{item.version}：{item.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}

          {plan.files.length ? (
            <div className="divide-y">
              {plan.files.map((file) => {
                const priorGroups = file.dependsOnGroupIds
                  .map(
                    (id) =>
                      plan.files.find((candidate) => candidate.id === id)?.name,
                  )
                  .filter(Boolean)
                  .join('、');
                const actualFile = result?.files.find((item) =>
                  item.taskIds.includes(file.taskIds[0]),
                );
                return (
                  <div key={file.id} className="py-3 first:pt-0">
                    <div className="flex items-baseline justify-between gap-4">
                      <p className="min-w-0 text-sm font-medium">
                        <span className="mr-2 text-muted-foreground">
                          {file.sequence}.
                        </span>
                        <span className="break-words">{file.name}</span>
                        <span className="ml-2 text-xs font-normal text-muted-foreground">
                          · {file.snapshots.length} 项
                        </span>
                      </p>
                      <span
                        className="max-w-[45%] truncate text-xs text-muted-foreground"
                        title={actualFile?.fileName || file.fileName}
                      >
                        {actualFile?.fileName || file.fileName}
                      </span>
                    </div>
                    {(priorGroups || file.externalDependencies.length > 0) && (
                      <p className="mt-1 text-xs leading-5 text-muted-foreground">
                        {[
                          file.orderingReliable && priorGroups
                            ? `先完成：${priorGroups}`
                            : priorGroups
                              ? `相关执行组：${priorGroups}（顺序未确定）`
                              : '',
                          file.externalDependencies.length
                            ? `前置任务：${file.externalDependencies.map((item) => item.title).join('、')}`
                            : '',
                        ]
                          .filter(Boolean)
                          .join('；')}
                      </p>
                    )}
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-muted-foreground">
                        查看文件内容
                      </summary>
                      <div className="mt-2 max-h-64 overflow-auto rounded-md border bg-muted/20 p-3 text-xs leading-6 whitespace-pre-wrap">
                        {file.content}
                      </div>
                    </details>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="py-8 text-center text-sm text-muted-foreground">
              {emptyReason}
            </p>
          )}
        </div>

        <div className="shrink-0 border-t px-6 py-4">
          <label
            className="mb-1.5 block text-sm font-medium"
            htmlFor="export-directory"
          >
            保存目录
          </label>
          <div className="flex gap-2">
            <Input
              id="export-directory"
              className="h-9 min-w-0 flex-1"
              value={directory}
              onChange={(event) => setDirectory(event.target.value)}
              placeholder="系统下载目录"
            />
            <Button
              variant="outline"
              className="h-9 shrink-0"
              disabled={exporting}
              onClick={() => void chooseDirectory()}
            >
              <FolderOpen />
              选择
            </Button>
          </div>
        </div>

        <DialogFooter className="mx-0 mb-0 shrink-0 rounded-none">
          {result ? (
            result.failures.length ? (
              <>
                <Button
                  variant="outline"
                  disabled={exporting}
                  onClick={onClose}
                >
                  关闭
                </Button>
                <Button disabled={exporting} onClick={() => void retryFailed()}>
                  <RefreshCw />
                  重试失败部分
                </Button>
              </>
            ) : (
              <>
                <Button variant="outline" onClick={() => void openFolder()}>
                  <FolderOpen />
                  打开文件夹
                </Button>
                <Button onClick={onClose}>完成</Button>
              </>
            )
          ) : (
            <>
              <Button variant="outline" disabled={exporting} onClick={onClose}>
                取消
              </Button>
              <Button
                disabled={exporting || stale || !plan.files.length}
                onClick={() => void exportFiles()}
              >
                <Download />
                {exporting ? '导出中…' : '导出'}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
