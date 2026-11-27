import { useState } from 'react';
import { FlaskConical, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { taskRecordState } from '../../shared/taskRecordState';
import { isTaskValidForExport } from '../../shared/core';
import type { DemoScenario } from '../../shared/model';
import type { PageProps } from '../App';

type Props = Pick<PageProps, 'workspace' | 'run' | 'switchWorkspace'>;

const scenarios: Array<{
  key: DemoScenario;
  title: string;
  description: string;
}> = [
  {
    key: 'history-refresh',
    title: '模拟刷新：接入前历史',
    description: '带入旧任务和普通聊天，有效任务仍为 10 项。',
  },
  {
    key: 'incremental-task',
    title: '模拟刷新：旧对话新增任务',
    description: '第一次新增 T12，重复执行不重复增加。',
  },
  {
    key: 'tool-confirmation',
    title: '模拟收到工具确认',
    description: '仅将演示项目的 Qoder 状态标为示例确认。',
  },
];

export default function DemoExperience({
  workspace,
  run,
  switchWorkspace,
}: Props) {
  const [open, setOpen] = useState(false);
  const [confirmReset, setConfirmReset] = useState(false);
  const project = workspace.projects.find(
    (item) => item.id === workspace.currentProjectId,
  );
  const tasks = workspace.tasks.filter(
    (item) => item.projectId === project?.id && isTaskValidForExport(item),
  );
  const recordStates = tasks.map((task) => taskRecordState(task, workspace));
  const exported = recordStates.filter((state) => state !== '未导出').length;
  const pending = workspace.proposals.filter(
    (item) => item.projectId === project?.id && item.status === '待审批',
  ).length;
  const isDemo = workspace.kind === 'demo';

  const apply = async (scenario: DemoScenario): Promise<void> => {
    const result = await run(
      () => window.desktop.demoScenario('demo', scenario),
      '演示场景已完成',
    );
    if (result) setOpen(false);
  };

  return (
    <section className="rounded-lg border p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2 text-sm font-medium">
            <FlaskConical className="size-4" />
            体验示例
            {isDemo && (
              <span className="rounded bg-muted px-2 py-0.5 text-xs font-normal text-muted-foreground">
                演示项目
              </span>
            )}
          </div>
          <p className="text-sm text-muted-foreground">
            {isDemo
              ? '示例数据保存在独立工作区，不调用真实模型或工具。'
              : '进入个人作品集示例，体验任务、导出和待处理流程。'}
          </p>
        </div>
        <div className="flex gap-2">
          {isDemo && (
            <Button variant="outline" onClick={() => setOpen(true)}>
              演示场景
            </Button>
          )}
          <Button
            variant={isDemo ? 'outline' : 'default'}
            onClick={() => switchWorkspace?.(isDemo ? 'real' : 'demo')}
          >
            {isDemo ? '退出演示' : '进入体验示例'}
          </Button>
        </div>
      </div>
      {isDemo && project && (
        <div className="mt-4 border-t pt-3 text-sm text-muted-foreground">
          {project.name} · {tasks.length} 项有效任务 · {tasks.length - exported}{' '}
          项未导出 · {exported} 项已导出 · {pending} 条待处理
        </div>
      )}
      {isDemo && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {confirmReset ? (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>重置后会恢复固定样例，真实项目不受影响。</span>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setConfirmReset(false)}
              >
                取消
              </Button>
              <Button
                size="sm"
                onClick={() => {
                  void run(() => window.desktop.resetDemo(), '示例已重置').then(
                    (result) => result && setConfirmReset(false),
                  );
                }}
              >
                确认重置
              </Button>
            </div>
          ) : (
            <Button
              variant="ghost"
              size="sm"
              className="text-muted-foreground"
              onClick={() => setConfirmReset(true)}
            >
              <RotateCcw />
              重置示例
            </Button>
          )}
        </div>
      )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="w-[min(560px,100vw)] gap-0 p-0 sm:max-w-none">
          <SheetHeader className="border-b p-6 pr-14">
            <SheetTitle>演示场景</SheetTitle>
            <SheetDescription>
              每个场景都可重复执行，重置示例可恢复基线。
            </SheetDescription>
          </SheetHeader>
          <div className="space-y-3 overflow-y-auto p-6">
            {scenarios.map((scenario) => (
              <div
                key={scenario.key}
                className="space-y-3 rounded-lg border p-4"
              >
                <div>
                  <div className="text-sm font-medium">{scenario.title}</div>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {scenario.description}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void apply(scenario.key)}
                >
                  执行示例
                </Button>
              </div>
            ))}
          </div>
        </SheetContent>
      </Sheet>
    </section>
  );
}
