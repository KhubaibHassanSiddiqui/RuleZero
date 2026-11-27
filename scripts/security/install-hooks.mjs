// Points Git at the versioned hooks. A no-op outside a Git checkout (for example a hosted build).
import { spawnSync } from 'node:child_process';

const inside = spawnSync('git', ['rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' });
if (inside.status !== 0) {
  console.log('hooks: not a git checkout, skipped');
} else {
  const set = spawnSync('git', ['config', '--local', 'core.hooksPath', '.githooks'], { encoding: 'utf8' });
  if (set.status !== 0) {
    console.error('hooks: failed to set core.hooksPath');
    process.exit(1);
  }
  console.log('hooks: core.hooksPath=.githooks');
}
