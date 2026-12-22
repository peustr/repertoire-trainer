// Resolves after the browser's next frame. Chessground draws the board, and engine.js reports
// Stockfish's lines, in the frame after a change. Waiting for that frame, unlike expect.poll(),
// leaves fake timers where the test put them.
export const nextFrame = () => new Promise(requestAnimationFrame);
