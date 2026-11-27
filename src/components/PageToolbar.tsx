import type { ReactNode } from 'react';
import { Inbox, LoaderCircle, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface Props {
  title: string;
  count?: number;
  actions?: ReactNode;
  pendingCount: number;
  pendingOpen: boolean;
  syncStatus?: string;
  onPending: () => void;
  onRefresh: () => void;
  refreshDisabled?: boolean;
}

export default function PageToolbar({
  title,
  count,
  actions,
  pendingCount,
  pendingOpen,
  syncStatus,
  onPending,
  onRefresh,
  refreshDisabled,
}: Props) {
  const refreshing = ['同步中', '整理中', '刷新中'].includes(syncStatus || '');
  return (
    <header className="flex min-h-14 shrink-0 items-center gap-3 border-b px-5 py-2">
      <div className="flex min-w-0 shrink-0 items-baseline gap-2">
        <h1 className="truncate text-[17px] font-semibold">{title}</h1>
        {count !== undefined && (
          <span className="text-xs tabular-nums text-muted-foreground">
            {count}
          </span>
        )}
      </div>
      <span className="h-5 w-px shrink-0 bg-border" aria-hidden="true" />
      <div className="flex min-w-0 flex-1 items-center gap-1.5">{actions}</div>
      {syncStatus && (
        <span
          className="hidden shrink-0 text-xs text-muted-foreground xl:inline"
          role="status"
        >
          {syncStatus}
        </span>
      )}
      <Button
        className="h-9 shrink-0 gap-1.5 px-3"
        aria-label="刷新当前项目"
        disabled={refreshDisabled || refreshing}
        data-tour-target="refresh"
        onClick={onRefresh}
      >
        {refreshing ? (
          <LoaderCircle className="size-4 animate-spin" />
        ) : (
          <RefreshCw className="size-4" />
        )}
        {refreshing ? '刷新中' : '刷新'}
      </Button>
      <Button
        variant="ghost"
        size="sm"
        className="h-9 shrink-0 gap-1.5 px-2.5"
        aria-label={`待处理 ${pendingCount} 项`}
        aria-expanded={pendingOpen}
        aria-controls="pending-inbox"
        onClick={onPending}
      >
        <Inbox className="size-4" />
        <span className="hidden md:inline">待处理</span>
        <span className="min-w-5 rounded-full bg-accent px-1.5 text-center text-[11px] tabular-nums text-accent-foreground">
          {pendingCount}
        </span>
      </Button>
    </header>
  );
}
