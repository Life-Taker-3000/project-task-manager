import { ChevronDown, Copy } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import type { Task } from '../../shared/model';
import type { DevelopmentReceiptRecord } from '../../shared/projectProtocol';
import { taskRecordState } from '../../shared/taskRecordState';
import { taskDisplayTitle } from '../../shared/taskPresentation';
import type { PageProps } from '../App';

interface Props {
  task: Task;
  page: PageProps;
  onClose: () => void;
}

function bodyForDisplay(task: Task): string {
  const body = task.body.trim();
  const title = task.title.trim();
  if (title.length < 48) return body;
  const separator = body.search(/\r?\n\s*\r?\n/);
  if (separator < 0) return body;
  const firstParagraph = body.slice(0, separator).trim();
  if (firstParagraph !== title) return body;
  return body.slice(separator).trim();
}

function acceptanceForDisplay(task: Task): string[] {
  return task.acceptance.filter(
    (item) => item.trim() && !task.body.includes(item.trim()),
  );
}

export default function TaskDetailSheet({ task, page, onClose }: Props) {
  const conversation = page.workspace.conversations.find(
    (item) => item.id === task.conversationId,
  );
  const modules = page.workspace.featureModules.filter((item) =>
    task.featureModuleIds.includes(item.id),
  );
  const dependencies = page.workspace.tasks.filter((item) =>
    task.dependencies.includes(item.id),
  );
  const occurrences = page.workspace.sourceOccurrences.filter((item) =>
    task.sourceOccurrenceIds.includes(item.id),
  );
  const receipts = (page.workspace.protocolRecords || []).filter(
    (item): item is DevelopmentReceiptRecord =>
      item.kind === 'development-receipt' && item.taskId === task.id,
  );
  const body = bodyForDisplay(task);
  const acceptance = acceptanceForDisplay(task);
  const recordState = taskRecordState(task, page.workspace);
  const exceptionalStatus = ['已替代', '已合并', '已取消'].includes(recordState)
    ? recordState
    : '';
  const hasMoreInformation =
    Boolean(conversation) ||
    occurrences.length > 0 ||
    modules.length > 0 ||
    dependencies.length > 0 ||
    task.versions.length > 0;

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="w-[min(760px,100vw)] gap-0 p-0 sm:max-w-none">
        <SheetHeader className="shrink-0 border-b p-6 pr-14">
          <SheetTitle className="line-clamp-2 text-xl leading-7 break-words">
            {taskDisplayTitle(task)}
          </SheetTitle>
          <SheetDescription className="sr-only">
            任务正文与开发反馈
          </SheetDescription>
        </SheetHeader>

        <div className="flex shrink-0 items-center justify-between border-b px-6 py-3">
          {exceptionalStatus && (
            <span className="text-xs text-muted-foreground">
              {exceptionalStatus}
            </span>
          )}
          <Button
            variant="outline"
            size="sm"
            onClick={() =>
              page.run(
                () => window.desktop.copyTask(page.workspace.kind, task.id),
                '已复制任务书',
              )
            }
          >
            <Copy />
            复制
          </Button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          <article className="space-y-6 p-6">
            <section className="space-y-3">
              <h2 className="text-sm font-medium">任务正文</h2>
              <div className="whitespace-pre-wrap break-words font-sans text-[15px] leading-7">
                {body || task.body}
              </div>
            </section>

            {acceptance.length > 0 && (
              <section className="space-y-3 border-t pt-5">
                <h2 className="text-sm font-medium">补充验收标准</h2>
                <ol className="list-decimal space-y-2 pl-5 text-sm leading-6">
                  {acceptance.map((item, index) => (
                    <li key={`${index}-${item}`} className="break-words pl-1">
                      {item}
                    </li>
                  ))}
                </ol>
              </section>
            )}

            {receipts.length > 0 && (
              <section className="space-y-3 border-t pt-5">
                <h2 className="text-sm font-medium">开发反馈</h2>
                <div className="space-y-4">
                  {receipts.map((receipt) => (
                    <div
                      key={receipt.id}
                      className="space-y-2 rounded-lg border p-4"
                    >
                      <div className="flex flex-wrap items-center gap-2 text-sm">
                        <span className="font-medium">
                          {receipt.sourceTool} · {receipt.outcome || '有反馈'}
                        </span>
                        <span className="text-xs text-muted-foreground">
                          {new Date(receipt.createdAt).toLocaleString('zh-CN')}
                        </span>
                      </div>
                      {receipt.summary && (
                        <p className="break-words text-sm">{receipt.summary}</p>
                      )}
                      {receipt.content && (
                        <p className="whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">
                          {receipt.content}
                        </p>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {hasMoreInformation && (
              <details className="group border-t pt-4">
                <summary className="flex w-fit cursor-pointer list-none items-center gap-2 text-sm font-medium [&::-webkit-details-marker]:hidden">
                  更多信息
                  <ChevronDown className="size-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="mt-4 space-y-5 text-sm">
                  {conversation && (
                    <Metadata
                      label="来源"
                      value={`${conversation.sourceTool} · ${conversation.title}`}
                    />
                  )}
                  {occurrences.length > 0 && (
                    <details className="group/source">
                      <summary className="flex cursor-pointer list-none items-center gap-2 text-muted-foreground [&::-webkit-details-marker]:hidden">
                        来源原文 · {occurrences.length}
                        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="mt-3 space-y-3">
                        {occurrences.map((occurrence) => (
                          <pre
                            key={occurrence.id}
                            className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-lg bg-muted/40 p-3 font-sans leading-6"
                          >
                            {occurrence.sourceSnapshot}
                          </pre>
                        ))}
                      </div>
                    </details>
                  )}
                  {modules.length > 0 && (
                    <Metadata
                      label="功能模块"
                      value={modules.map((item) => item.name).join('；')}
                    />
                  )}
                  {dependencies.length > 0 && (
                    <Metadata
                      label="前置依赖"
                      value={dependencies.map((item) => item.title).join('；')}
                    />
                  )}
                  <Metadata
                    label="创建时间"
                    value={new Date(task.createdAt).toLocaleString('zh-CN')}
                  />
                  {task.versions.length > 0 && (
                    <details className="group/history">
                      <summary className="flex cursor-pointer list-none items-center gap-2 text-muted-foreground [&::-webkit-details-marker]:hidden">
                        历史版本 · {task.versions.length}
                        <ChevronDown className="size-3.5 transition-transform group-open:rotate-180" />
                      </summary>
                      <div className="mt-3 divide-y">
                        {[...task.versions].reverse().map((version) => (
                          <details
                            key={version.id}
                            className="group/version py-3"
                          >
                            <summary className="flex cursor-pointer list-none items-center justify-between gap-3 [&::-webkit-details-marker]:hidden">
                              <span className="min-w-0 break-words">
                                v{version.version} · {version.title}
                              </span>
                              <span className="shrink-0 text-xs text-muted-foreground">
                                {new Date(version.createdAt).toLocaleDateString(
                                  'zh-CN',
                                )}
                              </span>
                            </summary>
                            <div className="mt-3 whitespace-pre-wrap break-words leading-6 text-muted-foreground">
                              {version.body}
                            </div>
                          </details>
                        ))}
                      </div>
                    </details>
                  )}
                </div>
              </details>
            )}
          </article>
        </div>
      </SheetContent>
    </Sheet>
  );
}

function Metadata({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[80px_1fr]">
      <span className="text-muted-foreground">{label}</span>
      <span className="break-words">{value}</span>
    </div>
  );
}
