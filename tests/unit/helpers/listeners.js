// Keeps count of the event listeners on some targets (such as window and document), to show that
// a page takes off what it put there.
import { vi } from 'vitest';

// From now on, notes each listener added to one of `targets` and forgets it once removed. Returns
// a function that lists the listeners still on, as "document mousemove".
export function watchListeners(targets) {
  const names = new Map(targets);
  const on = [];
  const capture = options => (typeof options === 'boolean' ? options : Boolean(options?.capture));
  const find = (target, type, listener, options) =>
    on.findIndex(
      entry =>
        entry.target === target &&
        entry.type === type &&
        entry.listener === listener &&
        entry.capture === capture(options),
    );

  const add = EventTarget.prototype.addEventListener;
  vi.spyOn(EventTarget.prototype, 'addEventListener').mockImplementation(
    function (type, listener, options) {
      if (names.has(this) && find(this, type, listener, options) < 0) {
        on.push({ target: this, type, listener, capture: capture(options) });
      }
      add.call(this, type, listener, options);
    },
  );
  const remove = EventTarget.prototype.removeEventListener;
  vi.spyOn(EventTarget.prototype, 'removeEventListener').mockImplementation(
    function (type, listener, options) {
      const i = find(this, type, listener, options);
      if (i >= 0) on.splice(i, 1);
      remove.call(this, type, listener, options);
    },
  );
  return () => on.map(entry => `${names.get(entry.target)} ${entry.type}`);
}
