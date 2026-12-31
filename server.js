'use strict';

// Keep a conventional root launcher while the server implementation remains
// an ES module inside its workspace package.
import('./apps/server/src/index.js').catch(error => {
  console.error(error?.stack || error);
  process.exitCode = 1;
});

