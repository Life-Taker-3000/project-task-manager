import { useEffect, useState } from 'react';
import { Check, Copy, LoaderCircle, Plus, RefreshCw } from 'lucide-react';
import type {
  AiTool,
  ApiResult,
  Project,
  ProjectToolSetup,
  Workspace,
} from '../../shared/model';
import { aiTools } from '../../shared/model';
import { Button } from '../../components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '../../components/ui/dropdown-menu';

interface Props {
  workspace: Workspace;
  project: Project;
  run: <T>(
    operation: () => Promise<ApiResult<T>>,
    success?: string,
  ) => Promise<T | undefined>;
  onWorkspace: (workspace: Workspace) => void;
}

function setupStatusLabel(setup: ProjectToolSetup): string {
  if (setup.status === '待工具确认') return '未确认';
  if (setup.status === '尚未设置') return '未检查';
  return setup.status;
}

export default function Tools({ workspace, project, run, onWorkspace }: Props) {
  const setups = project.toolSetups || [];
  const [selectedTool, setSelectedTool] = useState<AiTool | undefined>(
    setups[0]?.tool,
  );
  const [copying, setCopying] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [repairing, setRepairing] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (
      selectedTool &&
      project.toolSetups?.some((setup) => setup.tool === selectedTool)
    )
      return;
    setSelectedTool(project.toolSetups?.[0]?.tool);
    setCopied(false);
  }, [project.toolSetups, selectedTool]);

  const availableTools = aiTools.filter(
    (tool) => !setups.some((setup) => setup.tool === tool),
  );
  const needsRepair =
    project.collaboration?.status === '需要修复' ||
    setups.some((setup) => setup.status === '需要修复');
  const receiptCount =
    workspace.protocolRecords?.filter(
      (record) =>
        record.projectId === project.id &&
        record.kind === 'development-receipt',
    ).length || 0;
  const basicStatus =
    project.collaboration?.status === '基础准备完成'
      ? '基础协作文件已准备'
      : project.collaboration?.status === '需要修复'
        ? '基础协作文件需要修复'
        : '基础协作文件尚未检查';
  const busy = copying || refreshing || repairing;

  const copyPrompt = async (): Promise<void> => {
    const tool = selectedTool || setups[0]?.tool;
    if (!tool || workspace.kind === 'demo') return;
    setCopying(true);
    setCopied(false);
    setError('');
    try {
      const prepared = await run(() =>
        window.desktop.prepareToolSetup(workspace.kind, project.id, tool),
      );
      if (!prepared) return;
      onWorkspace(prepared.workspace);
      const result = await window.desktop.copyText(
        prepared.request.instruction,
      );
      if (!result.ok || !result.data?.copied)
        throw new Error(result.error || '复制失败，请重试');
      setCopied(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setCopying(false);
    }
  };

  const refresh = async (): Promise<void> => {
    setRefreshing(true);
    setCopied(false);
    setError('');
    try {
      const updated = await run(() =>
        window.desktop.sync(workspace.kind, project.id, 'manual'),
      );
      if (updated) onWorkspace(updated);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRefreshing(false);
    }
  };

  const repair = async (): Promise<void> => {
    setRepairing(true);
    setCopied(false);
    setError('');
    try {
      const repaired = await run(() =>
        window.desktop.installProjectRules(workspace.kind, project.id),
      );
      if (!repaired) return;
      onWorkspace(repaired.workspace);
      const updated = await run(() =>
        window.desktop.sync(workspace.kind, project.id, 'manual'),
      );
      if (updated) onWorkspace(updated);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setRepairing(false);
    }
  };

  const addTool = async (tool: AiTool): Promise<void> => {
    setSelectedTool(tool);
    setCopied(false);
    setError('');
    try {
      const prepared = await run(() =>
        window.desktop.prepareToolSetup(workspace.kind, project.id, tool),
      );
      if (prepared) onWorkspace(prepared.workspace);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : String(caught));
    }
  };

  return (
    <section className="space-y-4" aria-label="工具与分析">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-sm font-medium">工具与分析</h2>
          <p className="text-xs leading-5 text-muted-foreground">
            {basicStatus}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!setups.length || busy || workspace.kind === 'demo'}
            onClick={() => void copyPrompt()}
          >
            {copying ? (
              <LoaderCircle className="animate-spin" />
            ) : copied ? (
              <Check />
            ) : (
              <Copy />
            )}
            {copied ? '已复制' : '复制协作提示'}
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy}
            onClick={() => void refresh()}
          >
            <RefreshCw className={refreshing ? 'animate-spin' : ''} />
            刷新
          </Button>
        </div>
      </div>

      {copied && (
        <p role="status" className="text-sm text-muted-foreground">
          已复制，请粘贴到当前工具会话；复制不代表连接成功。
        </p>
      )}
      {error && (
        <p role="alert" className="break-words text-sm text-destructive">
          {error}
        </p>
      )}

      {needsRepair && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 p-3 text-sm text-amber-900">
          <p>协作文件或确认记录需要修复，其他可用能力不受影响。</p>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || workspace.kind === 'demo'}
            onClick={() => void repair()}
          >
            <RefreshCw className={repairing ? 'animate-spin' : ''} />
            修复协作文件
          </Button>
        </div>
      )}

      {!setups.length && (
        <p className="text-sm text-muted-foreground">
          添加项目时未选择工具，可在诊断详情中添加。
        </p>
      )}

      <details className="rounded-lg border p-3 text-sm">
        <summary className="cursor-pointer font-medium">诊断详情</summary>
        <div className="space-y-3 pt-3 text-xs leading-6 text-muted-foreground">
          <p>基础协作文件：{basicStatus}</p>
          <p>项目标识：{project.id}</p>
          <p className="break-all">
            协议索引：{project.path ? `${project.path}/` : ''}
            {project.protocolDirectory || '.project-task-manager'}/index.json
          </p>
          <p>
            开发回执：
            {receiptCount > 0
              ? `已读取 ${receiptCount} 条`
              : '尚未读取到开发回执'}
          </p>
          {project.collaboration?.error &&
            project.collaboration.status === '需要修复' && (
              <p className="break-words text-amber-800">
                {project.collaboration.error}
              </p>
            )}
          {setups.map((setup) => (
            <div key={setup.tool} className="space-y-1 border-t pt-3">
              <p className="font-medium text-foreground">{setup.tool}</p>
              <p>
                对话读取：{setup.history.status}
                {setup.history.detail ? `；${setup.history.detail}` : ''}
              </p>
              <p>工具确认：{setupStatusLabel(setup)}</p>
              <p>
                主动分析：{setup.analysis.status}
                {setup.analysis.detail ? `；${setup.analysis.detail}` : ''}
              </p>
              {setup.status === '需要修复' && setup.error && (
                <p className="break-words text-amber-800">{setup.error}</p>
              )}
              {setup.evidence.length > 0 && (
                <ul className="list-disc space-y-1 pl-4">
                  {setup.evidence.map((item) => (
                    <li key={item} className="break-words">
                      {item}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
          {availableTools.length > 0 && (
            <div className="border-t pt-3">
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy || workspace.kind === 'demo'}
                  >
                    <Plus />
                    添加工具
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="start" className="w-56">
                  {availableTools.map((tool) => (
                    <DropdownMenuItem
                      key={tool}
                      onSelect={() => void addTool(tool)}
                    >
                      {tool}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
