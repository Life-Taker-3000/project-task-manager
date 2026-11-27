import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Group,
  Panel,
  Separator,
  type PanelImperativeHandle,
} from 'react-resizable-panels';

interface Props {
  id: string;
  sidebar: ReactNode;
  children: ReactNode;
  open?: boolean;
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  contentMinWidth: number;
  label: string;
}

export default function ResizableSidebar({
  id,
  sidebar,
  children,
  open = true,
  defaultWidth,
  minWidth,
  maxWidth,
  contentMinWidth,
  label,
}: Props) {
  const panel = useRef<PanelImperativeHandle | null>(null);
  const group = useRef<HTMLDivElement | null>(null);
  const preferredWidth = useRef(defaultWidth);
  const initialized = useRef(false);
  const [availableWidth, setAvailableWidth] = useState(0);
  const effectiveOpen =
    open &&
    (availableWidth === 0 || availableWidth >= minWidth + contentMinWidth);
  if (!initialized.current) {
    initialized.current = true;
    try {
      const saved = Number(localStorage.getItem(`panel-width:${id}`));
      if (Number.isFinite(saved) && saved >= minWidth)
        preferredWidth.current = Math.min(saved, maxWidth);
    } catch {
      /* The layout also works when storage is unavailable. */
    }
  }

  useEffect(() => {
    panel.current?.resize(effectiveOpen ? preferredWidth.current : 0);
  }, [effectiveOpen, availableWidth]);

  useEffect(() => {
    const element = group.current;
    if (!element) return;
    const update = (): void => setAvailableWidth(element.clientWidth);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const savePreferredWidth = (): void => {
    if (!effectiveOpen) return;
    const size = panel.current?.getSize();
    if (!size || size.inPixels < minWidth) return;
    preferredWidth.current = Math.min(size.inPixels, maxWidth);
    try {
      localStorage.setItem(
        `panel-width:${id}`,
        String(Math.round(preferredWidth.current)),
      );
    } catch {
      /* Layout persistence is optional. */
    }
  };

  return (
    <div ref={group} className="flex min-h-0 min-w-0 flex-1">
      {effectiveOpen ? (
        <Group
          id={id}
          orientation="horizontal"
          className="min-h-0 min-w-0 flex-1"
        >
          <Panel
            id={`${id}-sidebar`}
            panelRef={panel}
            defaultSize={preferredWidth.current}
            minSize={minWidth}
            maxSize={maxWidth}
            groupResizeBehavior="preserve-pixel-size"
            className="min-h-0"
          >
            {sidebar}
          </Panel>
          <Separator
            id={`${id}-separator`}
            aria-label={label}
            onPointerUp={savePreferredWidth}
            onKeyUp={savePreferredWidth}
            className="resize-divider relative z-10 bg-border outline-none focus-visible:bg-primary"
            style={{ width: 1 }}
          />
          <Panel
            id={`${id}-content`}
            minSize={contentMinWidth}
            className="min-h-0 min-w-0"
          >
            {children}
          </Panel>
        </Group>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1">{children}</div>
      )}
    </div>
  );
}
