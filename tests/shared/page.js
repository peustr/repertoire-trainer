// The page's state that a test sets or reads, for the unit tests, which run in the page, and the
// integration tests, which hand these functions to Playwright to run in the page. So each function
// uses nothing from outside itself.

// Makes the page look hidden or shown, as when the user leaves the app and comes back.
export function setPageHidden(hidden) {
  Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event('visibilitychange'));
}

// How many animation frames the page asks for in half a second, from its next frame on: none, once
// nothing on it moves.
export function framesAskedFor() {
  return new Promise(resolve =>
    requestAnimationFrame(() => {
      let count = 0;
      const ask = window.requestAnimationFrame;
      window.requestAnimationFrame = callback => {
        count++;
        return ask(callback);
      };
      setTimeout(() => {
        window.requestAnimationFrame = ask;
        resolve(count);
      }, 500);
    }),
  );
}
