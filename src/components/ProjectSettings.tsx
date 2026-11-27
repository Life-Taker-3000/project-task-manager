import { useEffect, useState } from 'react';
import { ArrowRight, FolderOpen, History, Save, Trash2 } from 'lucide-react';
import type {
  ApiResult,
  LegacyTakeoverResponse,
  Project,
  ProjectIdentityInspection,
  Workspace,
} from '../shared/model';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Separator } from '@/components/ui/separator';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';

interface Props {
  project: Project;
  workspace: Workspace;
  run: <T>(
    operation: () => Promise<ApiResult<T>>,
    success?: string,
  ) => Promise<T | undefined>;
  setDirty: (dirty: boolean) => void;
  onShowTools: () => void;
}

export default function ProjectSettings({
  project,
  workspace,
  run,
  setDirty,
  onShowTools,
}: Props) {
  const [name, setName] = useState(project.name);
  const [error, setError] = useState('');
  const [takeover, setTakeover] = useState<LegacyTakeoverResponse | null>(null);
  const [confirmRemove, setConfirmRemove] = useState(false);
  const [removeName, setRemoveName] = useState('');
  const [cleanupProposalId, setCleanupProposalId] = useState<string>();
  const [cleanupChecked, setCleanupChecked] = useState(false);
  const [identity, setIdentity] = useState<ProjectIdentityInspection>();
  const [identityOpen, setIdentityOpen] = useState(false);
  const [checkingIdentity, setCheckingIdentity] = useState(false);

  useEffect(() => {
    setName(project.name);
    setError('');
    setTakeover(null);
    setConfirmRemove(false);
    setRemoveName('');
    setCleanupProposalId(undefined);
    setCleanupChecked(false);
    setIdentity(undefined);
    setIdentityOpen(false);
    setCheckingIdentity(false);
  }, [project.id, project.name]);

  const cleanupProposal = workspace.proposals.find(
    (proposal) => proposal.id === cleanupProposalId,
  );
  const cleanupEntries = cleanupProposal?.cleanup?.entries || [];
  const cleanupProtected = cleanupProposal?.cleanup?.protected || [];

  const saveName = async (): Promise<void> => {
    const value = name.trim();
    if (!value || value === project.name) return;
    const result = await run(
      () =>
        window.desktop.updateProject(workspace.kind, project.id, {
          name: value,
        }),
      '项目名称已保存',
    );
    if (result) setDirty(false);
  };

  const relocate = async (): Promise<void> => {
    setError('');
    const result = await window.desktop.chooseDirectory();
    if (!result.ok || !result.data) {
      setError(result.error || '未选择目录');
      return;
    }
    await run(
      () =>
        window.desktop.updateProject(workspace.kind, project.id, {
          path: result.data!.path,
        }),
      '项目路径已更新',
    );
  };

  const inspectIdentity = async (): Promise<void> => {
    setError('');
    setCheckingIdentity(true);
    setIdentityOpen(true);
    try {
      const result = await window.desktop.inspectProjectIdentity(
        workspace.kind,
        project.path,
      );
      if (!result.ok || !result.data) {
        setError(result.error || '暂时无法检查项目关联');
        return;
      }
      setIdentity(result.data);
    } finally {
      setCheckingIdentity(false);
    }
  };

  const takeoverLegacy = async (): Promise<void> => {
    setError('');
    const result = await run(() =>
      window.desktop.takeoverLegacy(workspace.kind, project.id),
    );
    if (result) setTakeover(result);
  };

  const previewCleanup = async (): Promise<void> => {
    setError('');
    setCleanupChecked(false);
    const result = await run(() =>
      window.desktop.previewImportCleanup(workspace.kind, project.id),
    );
    if (!result) return;
    const proposal = result.proposals.find(
      (item) =>
        item.projectId === project.id &&
        item.type === '误导入整理' &&
        ['待审批', '暂缓'].includes(item.status),
    );
    setCleanupProposalId(proposal?.id);
    setCleanupChecked(true);
  };

  const decideCleanup = async (action: '通过' | '拒绝'): Promise<void> => {
    if (!cleanupProposal) return;
    const result = await run(
      () =>
        window.desktop.decideProposal(workspace.kind, {
          proposalId: cleanupProposal.id,
          action,
        }),
      action === '通过' ? '已从现在开始记录' : '已保留现有任务',
    );
    if (result) {
      setCleanupProposalId(undefined);
      setCleanupChecked(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-6">
      {error && (
        <p className="text-sm text-destructive" role="alert">
          {error}
        </p>
      )}
      <section className="space-y-3">
        <h3 className="text-sm font-medium">项目名称</h3>
        <div className="flex gap-2">
          <Input
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setDirty(true);
            }}
            onKeyDown={(event) => {
              if (event.key === 'Enter') void saveName();
            }}
          />
          <Button
            variant="outline"
            disabled={!name.trim() || name.trim() === project.name}
            onClick={() => void saveName()}
          >
            <Save />
            保存
          </Button>
        </div>
      </section>

      <Separator />

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-medium">项目目录</h3>
          <div className="flex gap-2">
            <Button
              variant="outline"
              size="sm"
              disabled={checkingIdentity}
              onClick={() => void inspectIdentity()}
            >
              {checkingIdentity ? '检查中…' : '检查项目关联'}
            </Button>
            <Button variant="outline" size="sm" onClick={() => void relocate()}>
              <FolderOpen />
              重新定位
            </Button>
          </div>
        </div>
        <div className="rounded-lg border bg-muted/40 px-3 py-2.5 text-sm break-all text-muted-foreground">
          {project.path || '未关联本机目录'}
        </div>
        {project.accessStatus === '路径失效' && (
          <p className="text-sm text-destructive">
            目录暂不可访问，已有任务与记录仍保留。
          </p>
        )}
      </section>

      <Separator />

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h3 className="text-sm font-medium">开始记录</h3>
          <span className="text-xs text-muted-foreground">
            {project.recordingStart
              ? new Date(project.recordingStart.startedAt).toLocaleString(
                  'zh-CN',
                )
              : '尚未建立'}
          </span>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border px-3 py-2.5">
          <div className="space-y-1">
            <p className="text-sm font-medium">项目协作规则</p>
            <p className="text-xs text-muted-foreground">
              {project.collaboration?.status || '未检查'} · 规则 v
              {project.collaboration?.rulesVersion || '—'}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onShowTools}>
            工具与分析
            <ArrowRight />
          </Button>
        </div>
      </section>

      {!project.recordingStart && (
        <>
          <Separator />
          <section className="space-y-3">
            <div>
              <h3 className="text-sm font-medium">历史任务整理</h3>
              <p className="mt-1 text-xs leading-5 text-muted-foreground">
                先预览接入前的自动历史任务，确认后从当前时刻开始记录。
              </p>
            </div>
            <Button variant="outline" onClick={() => void previewCleanup()}>
              <History />
              从现在开始记录
            </Button>
            {cleanupChecked && !cleanupProposal && (
              <p className="text-sm text-muted-foreground">
                没有需要整理的历史任务。
              </p>
            )}
            {cleanupProposal && (
              <div className="space-y-3 rounded-lg border bg-muted/30 p-4">
                <p className="text-sm font-medium">
                  将移出 {cleanupEntries.length} 项，保留{' '}
                  {cleanupProtected.length} 项
                </p>
                {cleanupEntries.length > 0 && (
                  <ul className="space-y-1 text-sm text-muted-foreground">
                    {cleanupEntries.map((entry) => (
                      <li key={entry.taskId}>
                        {workspace.tasks.find(
                          (task) => task.id === entry.taskId,
                        )?.title || entry.taskId}
                      </li>
                    ))}
                  </ul>
                )}
                {cleanupProtected.length > 0 && (
                  <div className="space-y-1 text-xs text-muted-foreground">
                    {cleanupProtected.map((item) => (
                      <p key={item.taskId}>
                        {item.title}：{item.reasons.join('、')}
                      </p>
                    ))}
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => void decideCleanup('拒绝')}
                  >
                    保留
                  </Button>
                  <Button
                    size="sm"
                    disabled={!cleanupEntries.length}
                    onClick={() => void decideCleanup('通过')}
                  >
                    确认整理
                  </Button>
                </div>
              </div>
            )}
          </section>
        </>
      )}

      <Separator />

      <section className="space-y-3">
        <div>
          <h3 className="text-sm font-medium">旧安装接管</h3>
          <p className="mt-1 text-xs leading-5 text-muted-foreground">
            读取现有安装记录，保留来源分组、旧编号和复制状态；不修改原会话。
          </p>
        </div>
        <Button variant="outline" onClick={() => void takeoverLegacy()}>
          检查并接管旧安装
        </Button>
        {takeover && (
          <div
            className="space-y-3 rounded-lg border bg-muted/30 p-4"
            aria-live="polite"
          >
            <p className="text-sm font-medium">
              识别 {takeover.preview.counts.groups} 个分组、
              {takeover.preview.counts.tasks} 条来源任务
            </p>
            <p className="text-sm text-muted-foreground">
              新增 {takeover.result.importedTasks} 条任务、
              {takeover.result.importedGroups} 个分组；已有{' '}
              {takeover.result.alreadyImportedTasks} 条；冲突{' '}
              {takeover.result.conflicts.length} 条。
            </p>
            {takeover.result.conflicts.map((conflict) => (
              <p
                key={`${conflict.title}-${conflict.reason}`}
                className="text-sm text-destructive"
              >
                {conflict.title}：{conflict.reason}
              </p>
            ))}
            {takeover.result.warnings.map((warning, index) => (
              <p
                key={`${index}-${warning}`}
                className="text-xs leading-5 text-muted-foreground"
              >
                {warning}
              </p>
            ))}
          </div>
        )}
      </section>

      <Separator />

      <section>
        <Button
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          onClick={() => {
            setRemoveName('');
            setConfirmRemove(true);
          }}
        >
          <Trash2 />
          移除项目
        </Button>
      </section>

      <Dialog open={identityOpen} onOpenChange={setIdentityOpen}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>检查项目关联</DialogTitle>
            <DialogDescription>
              只读核对软件登记、实际目录和项目协议身份。
            </DialogDescription>
          </DialogHeader>
          {checkingIdentity ? (
            <p className="text-sm text-muted-foreground">正在只读检查…</p>
          ) : identity ? (
            <div className="space-y-4 text-sm">
              <p className="rounded-lg border bg-muted/40 px-3 py-2.5">
                {identity.message}
              </p>
              {['conflict', 'unreadable'].includes(identity.relation) && (
                <p className="text-sm leading-6 text-muted-foreground">
                  没有足够证据自动修复，原协议文件未修改。当前项目仍可只读查看并导出任务书；确认是搬迁或独立副本后，可通过添加项目重新选择。
                </p>
              )}
              <dl className="space-y-2 text-xs leading-6">
                <div>
                  <dt className="text-muted-foreground">当前目录</dt>
                  <dd className="break-all">{identity.resolvedPath}</dd>
                </div>
                {identity.realPath && (
                  <div>
                    <dt className="text-muted-foreground">实际目录</dt>
                    <dd className="break-all">{identity.realPath}</dd>
                  </div>
                )}
                <div>
                  <dt className="text-muted-foreground">软件登记</dt>
                  <dd className="break-all">{project.id}</dd>
                </div>
                {identity.protocols.map((source) => (
                  <div key={source.indexPath}>
                    <dt className="text-muted-foreground">
                      {source.directoryName}
                    </dt>
                    <dd className="break-all">
                      {source.status === 'valid'
                        ? source.projectId
                        : source.message || source.status}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
          <DialogFooter>
            <Button variant="outline" onClick={() => setIdentityOpen(false)}>
              关闭
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={confirmRemove}
        onOpenChange={(open) => {
          setConfirmRemove(open);
          if (!open) setRemoveName('');
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>移除项目</DialogTitle>
            <DialogDescription>
              仅解除登记，不删除源代码、业务目录、导出文件、管理记录或历史快照。
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <label
              htmlFor="remove-project-name"
              className="text-sm font-medium"
            >
              请输入完整项目名
            </label>
            <Input
              id="remove-project-name"
              value={removeName}
              onChange={(event) => setRemoveName(event.target.value)}
              placeholder={project.name}
              autoComplete="off"
            />
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmRemove(false)}>
              取消
            </Button>
            <Button
              variant="destructive"
              disabled={removeName.trim() !== project.name}
              onClick={async () => {
                const result = await run(
                  () =>
                    window.desktop.removeProject(
                      workspace.kind,
                      project.id,
                      removeName,
                    ),
                  '已解除登记',
                );
                if (result) setConfirmRemove(false);
              }}
            >
              确认移除
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
