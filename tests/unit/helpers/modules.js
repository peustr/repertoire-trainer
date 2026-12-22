// Some modules of the app keep state for as long as the app runs. A test of that state imports a
// copy of its own.
let copies = 0;

// A new copy of a module of web/js, such as freshCopy('store.js'). Each copy is evaluated anew;
// the modules it imports are shared.
export const freshCopy = name =>
  import(
    /* @vite-ignore */ `${new URL(`../../../web/js/${name}`, import.meta.url)}?copy=${++copies}`
  );
