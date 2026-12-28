// A page loaded anew evaluates the app's modules anew. A test of that imports a copy of the module.
let copies = 0;

// A new copy of a module of web/js, such as freshCopy('ui.js'). Each copy is evaluated anew; the
// modules it imports are shared.
export const freshCopy = name => import(/* @vite-ignore */ `/web/js/${name}?copy=${++copies}`);
