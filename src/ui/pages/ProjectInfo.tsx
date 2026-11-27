import type { AnalysisRun, Project } from '../../shared/model';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import ProjectSettings from '@/components/ProjectSettings';
import type { PageProps, ProjectInfoTab } from '../App';
import Exports from './Exports';
import Progress from './Progress';
import Tools from './Tools';

interface Props extends PageProps {
  project: Project;
  tab: ProjectInfoTab;
  setTab: (tab: ProjectInfoTab) => void;
  onWorkspace: (workspace: PageProps['workspace']) => void;
}

const tabs: Array<{ key: ProjectInfoTab; label: string }> = [
  { key: 'records', label: '项目记录' },
  { key: 'progress', label: '开发进度' },
  { key: 'tools', label: '工具与分析' },
  { key: 'settings', label: '项目设置' },
];

export default function ProjectInfo({
  project,
  tab,
  setTab,
  workspace,
  onWorkspace,
  run,
  setDirty,
  ...pageProps
}: Props) {
  const analysisRuns = workspace.analysisRuns
    .filter((item) => item.projectId === project.id)
    .slice()
    .reverse();

  return (
    <Tabs
      value={tab}
      onValueChange={(value) => setTab(value as ProjectInfoTab)}
      className="flex h-full min-h-0 flex-col gap-0"
    >
      <div className="shrink-0 border-b px-6 pt-5">
        <div className="flex items-center justify-between gap-4">
          <h1 className="truncate text-xl font-semibold">{project.name}</h1>
          <span className="shrink-0 text-xs text-muted-foreground">
            {project.accessStatus}
          </span>
        </div>
        <div className="mt-4 overflow-x-auto">
          <TabsList variant="line" className="min-w-max">
            {tabs.map((item) => (
              <TabsTrigger key={item.key} value={item.key} className="px-4">
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        <div className="p-6">
          <TabsContent value="records">
            <Exports
              {...pageProps}
              run={run}
              setDirty={setDirty}
              workspace={workspace}
              projectId={project.id}
            />
          </TabsContent>
          <TabsContent value="progress">
            <Progress
              {...pageProps}
              run={run}
              setDirty={setDirty}
              workspace={workspace}
              projectId={project.id}
            />
          </TabsContent>
          <TabsContent value="tools" className="space-y-8">
            <Tools
              workspace={workspace}
              project={project}
              run={run}
              onWorkspace={onWorkspace}
            />
            <section className="space-y-3" aria-label="分析记录">
              <h2 className="text-sm font-medium">分析记录</h2>
              {analysisRuns.length ? (
                <div className="divide-y rounded-lg border">
                  {analysisRuns.map((item) => (
                    <AnalysisRunItem key={item.id} run={item} />
                  ))}
                </div>
              ) : (
                <p className="rounded-lg border border-dashed px-4 py-6 text-center text-sm text-muted-foreground">
                  暂无分析记录
                </p>
              )}
            </section>
          </TabsContent>
          <TabsContent value="settings">
            <ProjectSettings
              project={project}
              workspace={workspace}
              run={run}
              setDirty={setDirty}
              onShowTools={() => setTab('tools')}
            />
          </TabsContent>
        </div>
      </div>
    </Tabs>
  );
}

function AnalysisRunItem({ run }: { run: AnalysisRun }) {
  return (
    <div className="space-y-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="text-sm font-medium">{run.scope}</span>
          <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {run.status}
          </span>
        </div>
        <span className="text-xs text-muted-foreground">
          {new Date(run.createdAt).toLocaleString('zh-CN')}
        </span>
      </div>
      <p className="whitespace-pre-wrap text-sm text-muted-foreground">
        {run.error || run.output || '暂无分析结果'}
      </p>
    </div>
  );
}
