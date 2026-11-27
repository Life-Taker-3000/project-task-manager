import { useEffect } from 'react';
import { Tour, type TourProps } from 'antd';
import { Button } from '@/components/ui/button';

interface Props {
  open: boolean;
  paused: boolean;
  inDialog: boolean;
  current: number;
  onChange: (current: number) => void;
  onClose: (completed: boolean) => void;
}

function findTourTarget(selector: string): HTMLElement {
  return document.querySelector<HTMLElement>(selector) as HTMLElement;
}

const steps: TourProps['steps'] = [
  {
    title: '添加项目',
    description: '先添加你正在开发的项目。',
    target: () => findTourTarget('[data-tour-target="add-project"]'),
  },
  {
    title: '选择项目文件夹',
    description: '选择项目文件夹。',
    target: () => findTourTarget('[data-tour-target="project-directory"]'),
    placement: 'left',
    mask: false,
  },
  {
    title: '对话与任务',
    description: 'AI 对话产生的任务会整理在这里。',
    target: () => findTourTarget('[data-tour-target="tasks-area"]'),
  },
  {
    title: '刷新',
    description: '讨论之后，点这里更新任务和开发结果。',
    target: () => findTourTarget('[data-tour-target="refresh"]'),
  },
  {
    title: '选择并导出',
    description: '选择任务，再导出给开发工具。',
    target: () =>
      findTourTarget('[data-tour-target="export-area"]') ??
      findTourTarget('[data-tour-target="tasks-area"]'),
  },
];

export default function UsageTour({
  open,
  paused,
  inDialog,
  current,
  onChange,
  onClose,
}: Props) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      onClose(false);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose, open]);

  return (
    <Tour
      open={open}
      current={current}
      steps={steps}
      keyboard={false}
      closable={{ closeIcon: null }}
      mask={paused || current === 1 ? false : true}
      styles={{
        mask: {
          display: paused || current === 1 ? 'none' : undefined,
        },
      }}
      getPopupContainer={() =>
        inDialog
          ? (document.querySelector<HTMLElement>('[role="dialog"]') ??
            document.body)
          : document.body
      }
      onChange={onChange}
      onClose={() => onClose(false)}
      actionsRender={(_, { current: step, total }) => (
        <div className="flex w-full min-w-52 items-center gap-2">
          <span className="text-xs text-muted-foreground">
            {step + 1}/{total}
          </span>
          <div className="ml-auto flex items-center gap-2">
            {(step === 2 || step === 4) && (
              <Button
                size="sm"
                onClick={() => {
                  if (step === 4) onClose(true);
                  else onChange(step + 1);
                }}
              >
                {step === 4 ? '完成' : '继续'}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => onClose(false)}>
              跳过引导
            </Button>
          </div>
        </div>
      )}
    />
  );
}
