// A page loaded anew evaluates the app's modules anew. A test of that imports a copy of the module.
import { onTestFinished } from 'vitest';

let copies = 0;

// A new copy of a module of web/js, such as freshCopy('ui.js'). Each copy is evaluated anew; the
// modules it imports are shared. What the copy puts on the document and the window as it is
// evaluated (its listeners, and functions for the activity such as appGestureZones) goes once the
// test finishes, leaving the copy the other tests use as it was.
export async function freshCopy(name) {
  const globals = { ...window };
  const added = [];
  // The window has an addEventListener of its own; the document has its prototype's.
  const targets = [window, document];
  const own = targets.map(target => Object.getOwnPropertyDescriptor(target, 'addEventListener'));
  for (const target of targets) {
    const add = target.addEventListener;
    target.addEventListener = (...args) => {
      added.push([target, args]);
      add.apply(target, args);
    };
  }
  try {
    return await import(/* @vite-ignore */ `/web/js/${name}?copy=${++copies}`);
  } finally {
    targets.forEach((target, i) => {
      if (own[i]) Object.defineProperty(target, 'addEventListener', own[i]);
      else delete target.addEventListener;
    });
    onTestFinished(() => {
      for (const [target, args] of added) target.removeEventListener(...args);
      for (const key of Object.keys(window)) {
        const { writable } = Object.getOwnPropertyDescriptor(window, key);
        if (writable && window[key] !== globals[key]) window[key] = globals[key];
      }
    });
  }
}
