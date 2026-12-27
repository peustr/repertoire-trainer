// Runs before each unit test file. The app's styles are loaded so that the board and the scrolling
// lists are laid out as in the app, and every test starts with empty storage, an empty page and an
// address without a hash.
import '../../web/vendor/chessground.base.css';
import '../../web/vendor/chessground.cburnett.css';
import '../../web/style.css';
import { beforeEach, onTestFinished, vi } from 'vitest';

const testAddress = location.pathname + location.search;

// The app's font loads only once some text uses it, and another font shows until then
// (font-display: swap): loaded here, so that the tests measure text in the app's font.
await document.fonts.load("16px 'Inter Variable'");

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  history.replaceState(null, '', testAddress);
  // The test's stand-ins (fake timers, worker and storage) go once the test's own clean-up is done,
  // such as a page that showPage() frees: Vitest calls onTestFinished() callbacks last first.
  onTestFinished(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.body.replaceChildren();
  });
});
