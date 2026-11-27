import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, FolderPlus, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import type { Project } from '../shared/model';
import { PRESET_PROJECT_IDS, PRESET_PROJECT_NAMES } from '../shared/model';

interface Props {
  open: boolean;
  projects: Project[];
  currentProjectId?: string;
  onOpenChange: (open: boolean) => void;
  onSelect: (projectId: string) => void;
  onSelectBuiltIn: (projectId: string) => void;
  showBuiltIn: boolean;
  onAdd: () => void;
}

export default function ProjectSwitcher({
  open,
  projects,
  currentProjectId,
  onOpenChange,
  onSelect,
  onSelectBuiltIn,
  showBuiltIn,
  onAdd,
}: Props) {
  const [query, setQuery] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);
  const keyword = query.trim().toLocaleLowerCase();
  const filtered = useMemo(() => {
    if (!keyword) return projects;
    return projects.filter((item) =>
      `${item.name} ${item.path}`.toLocaleLowerCase().includes(keyword),
    );
  }, [projects, keyword]);
  const filteredBuiltIn = useMemo(
    () =>
      showBuiltIn
        ? PRESET_PROJECT_IDS.filter((_, index) =>
            PRESET_PROJECT_NAMES[index].toLocaleLowerCase().includes(keyword),
          )
        : [],
    [keyword, showBuiltIn],
  );

  useEffect(() => {
    if (!open) setQuery('');
    else inputRef.current?.focus();
  }, [open]);

  if (!open) return null;

  return (
    <aside
      className="flex h-full min-w-0 flex-col bg-background"
      aria-label="项目面板"
    >
      <div className="space-y-3 border-b p-3">
        <div className="flex items-center gap-2 px-1">
          <h2 className="text-sm font-medium">项目</h2>
          <span className="text-xs text-muted-foreground">
            {projects.length}
          </span>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索名称或路径"
            className="h-9 pl-8"
            aria-label="搜索项目"
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {filtered.map((project) => {
          const selected = project.id === currentProjectId;
          return (
            <button
              key={project.id}
              type="button"
              aria-current={selected ? 'true' : undefined}
              className={`flex w-full items-start gap-2 rounded-lg px-3 py-3 text-left ${selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted'}`}
              onClick={() => {
                if (selected) onOpenChange(false);
                else onSelect(project.id);
              }}
            >
              <span className="min-w-0 flex-1">
                <span className="block break-words text-sm font-medium">
                  {project.name}
                </span>
                {project.path && (
                  <span className="mt-1 block truncate text-xs text-muted-foreground">
                    {project.accessStatus === '路径失效'
                      ? '路径失效 · 记录仍保留'
                      : project.path}
                  </span>
                )}
              </span>
              {selected && <Check className="mt-0.5 size-4 text-primary" />}
            </button>
          );
        })}
        {!filtered.length && !filteredBuiltIn.length && (
          <p className="px-3 py-8 text-center text-sm text-muted-foreground">
            {projects.length ? '没有匹配的项目' : '还没有项目'}
          </p>
        )}
      </div>
      {showBuiltIn && filteredBuiltIn.length > 0 && (
        <div className="shrink-0 border-t p-2">
          <div className="flex items-center gap-2 px-3 py-2">
            <h3 className="text-sm font-medium">内置项目</h3>
            <span className="text-xs text-muted-foreground">3</span>
          </div>
          <div className="space-y-1">
            {filteredBuiltIn.map((projectId) => (
              <button
                key={projectId}
                type="button"
                className="flex w-full items-center rounded-lg px-3 py-2.5 text-left text-sm hover:bg-muted"
                onClick={() => onSelectBuiltIn(projectId)}
              >
                {PRESET_PROJECT_NAMES[PRESET_PROJECT_IDS.indexOf(projectId)]}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="border-t p-3">
        <Button
          className="h-10 w-full"
          data-tour-target="add-project"
          onClick={() => {
            onOpenChange(false);
            onAdd();
          }}
        >
          <FolderPlus className="size-4" />
          添加项目
        </Button>
      </div>
    </aside>
  );
}
