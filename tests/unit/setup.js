// Runs before each unit test file. The app's styles are loaded so that the board and the scrolling
// lists are laid out as in the app, and every test starts with empty storage, an empty page and an
// address without a hash.
import '../../web/vendor/chessground.base.css';
import '../../web/vendor/chessground.cburnett.css';
import '../../web/style.css';
import { afterEach, beforeEach, vi } from 'vitest';

const testAddress = location.pathname + location.search;

beforeEach(() => {
  localStorage.clear();
  history.replaceState(null, '', testAddress);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});
