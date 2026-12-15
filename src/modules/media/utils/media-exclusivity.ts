export function pauseOtherMediaElements(activeEl: HTMLMediaElement | null) {
  if (typeof document === "undefined" || !activeEl) return;
  const elements = document.querySelectorAll<HTMLMediaElement>("video, audio");
  elements.forEach((el) => {
    if (el !== activeEl && !el.paused) {
      el.pause();
    }
  });
}

