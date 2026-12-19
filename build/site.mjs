import { copyFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
process.env.BOT_NUMBER ||= '000000000000';
execFileSync(process.execPath, ['build/build.mjs'], { stdio: 'inherit' });
copyFileSync('src/_headers', '.build-out/_headers');
