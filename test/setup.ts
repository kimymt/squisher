import '@testing-library/jest-dom/vitest';

// jsdom does not implement matchMedia — provide a no-match stub so code that
// probes display-mode (e.g. PWA standalone detection) works under test.
if (typeof window.matchMedia !== 'function') {
  window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia;
}

// jsdom does not implement HTMLDialogElement.showModal / close — provide a
// minimal modal shim so native <dialog> open/close and Escape dismissal work
// under component tests.
if (
  typeof HTMLDialogElement !== 'undefined' &&
  typeof HTMLDialogElement.prototype.showModal !== 'function'
) {
  const escHandlers = new WeakMap<HTMLDialogElement, (e: KeyboardEvent) => void>();

  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    if (this.open) return;
    this.setAttribute('open', '');
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !this.open) return;
      const cancelled = !this.dispatchEvent(new Event('cancel', { cancelable: true }));
      if (!cancelled) this.close();
    };
    escHandlers.set(this, onKeyDown);
    document.addEventListener('keydown', onKeyDown);
  };

  HTMLDialogElement.prototype.close = function close(
    this: HTMLDialogElement,
    returnValue?: string
  ) {
    const onKeyDown = escHandlers.get(this);
    if (onKeyDown) {
      document.removeEventListener('keydown', onKeyDown);
      escHandlers.delete(this);
    }
    if (!this.open) return;
    this.removeAttribute('open');
    if (returnValue !== undefined) this.returnValue = returnValue;
    this.dispatchEvent(new Event('close'));
  };
}
