import { useEffect } from 'react';

export default function ScrollActivity() {
  useEffect(() => {
    const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
    const scrolling = (event: Event): void => {
      const target =
        event.target === document ? document.scrollingElement : event.target;
      if (!(target instanceof HTMLElement)) return;
      if (
        target.scrollHeight <= target.clientHeight &&
        target.scrollWidth <= target.clientWidth
      )
        return;
      target.dataset.scrollActive = 'true';
      const previous = timers.get(target);
      if (previous) clearTimeout(previous);
      timers.set(
        target,
        setTimeout(() => {
          delete target.dataset.scrollActive;
          timers.delete(target);
        }, 900),
      );
    };
    document.addEventListener('scroll', scrolling, {
      capture: true,
      passive: true,
    });
    return () => {
      document.removeEventListener('scroll', scrolling, true);
      for (const [target, timer] of timers) {
        clearTimeout(timer);
        delete target.dataset.scrollActive;
      }
    };
  }, []);
  return null;
}
