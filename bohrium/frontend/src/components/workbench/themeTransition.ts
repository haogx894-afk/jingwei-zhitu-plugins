const painted = () => new Promise<void>(resolve => {
  let frame = 0;
  const done = () => { cancelAnimationFrame(frame); document.removeEventListener('visibilitychange', hidden); resolve(); };
  const hidden = () => { if (document.visibilityState !== 'visible') done(); };
  document.addEventListener('visibilitychange', hidden);
  if (document.visibilityState !== 'visible') done();
  else frame = requestAnimationFrame(() => { frame = requestAnimationFrame(done); });
});

/** Keep a frozen page over the live iframe until both renderers have painted. */
export async function transitionTheme(update: () => Promise<void>): Promise<void> {
  if (!document.startViewTransition || document.visibilityState !== 'visible') {
    await update();
    return;
  }
  document.documentElement.dataset.jwztThemeTransition = '';
  // Do not await WASM inside the update callback: the browser suppresses iframe
  // rendering during that callback, preventing the engine's animation frame.
  let transition: ViewTransition | undefined;
  try {
    transition = document.startViewTransition(() => undefined);
    await transition.ready.catch(() => undefined);
    await update();
    await painted();
  } finally {
    transition?.skipTransition();
    await transition?.finished.catch(() => undefined);
    delete document.documentElement.dataset.jwztThemeTransition;
  }
}
