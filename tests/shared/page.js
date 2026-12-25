// The page's state that a test sets, for the unit tests, which run in the page, and the integration
// tests, which hand these functions to Playwright to run in the page. So each function uses nothing
// from outside itself.

// Makes the page look hidden or shown, as when the user leaves the app and comes back.
export function setPageHidden(hidden) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}
