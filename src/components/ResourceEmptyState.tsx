import type { ReactNode } from 'react';

interface Props {
  title: string;
  description?: string;
  action?: ReactNode;
}

export default function ResourceEmptyState({
  title,
  description,
  action,
}: Props) {
  return (
    <div className="grid flex-1 place-items-center border-t p-6 text-center">
      <div className="max-w-[360px] space-y-4">
        <h2 className="text-base font-medium">{title}</h2>
        {description && (
          <p className="text-sm leading-6 text-muted-foreground">
            {description}
          </p>
        )}
        {action}
      </div>
    </div>
  );
}
