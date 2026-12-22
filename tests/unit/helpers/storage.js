// localStorage as a phone with little free space has it.
import { vi } from 'vitest';

// The characters localStorage holds: its keys and values.
export const storageUsed = () =>
  Object.keys(localStorage).reduce((sum, key) => sum + key.length + localStorage[key].length, 0);

// Lets localStorage hold at most `capacity` characters. A write that doesn't fit throws a
// QuotaExceededError and changes nothing, as the browser's does when storage is full.
export function limitStorage(capacity) {
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    const replaced = key in this ? key.length + this[key].length : 0;
    if (storageUsed() - replaced + key.length + String(value).length > capacity) {
      throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
    }
    setItem.call(this, key, value);
  });
}

// Makes every write of a key that starts with `prefix` fail with `error`.
export function failWrites(prefix, error) {
  const setItem = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (key, value) {
    if (key.startsWith(prefix)) throw error;
    setItem.call(this, key, value);
  });
}
