// Preloaded only in the owned, version-pinned Portless CLI process. Keep its
// native framework injection and route handling, but forbid its auto-start
// subprocess if the checked proxy disappears between discovery and launch.
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { resolve } from 'node:path';

const original = childProcess.spawnSync;
childProcess.spawnSync = function (command, args, ...options) {
  if (command === process.execPath && Array.isArray(args) && args[1] === 'proxy' && args[2] === 'start' && resolve(args[0]) === resolve(process.argv[1])) {
    throw new Error('The checked Portless proxy stopped. Automatic proxy restart is disabled; configure and start it deliberately, then retry the preview.');
  }
  return original.call(this, command, args, ...options);
};
syncBuiltinESMExports();
