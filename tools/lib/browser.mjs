import childProcess from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import { homedir, platform } from 'node:os';
import { join } from 'node:path';

function candidates(attempts) {
  const env = process.env;
  if (env.KFL_CHROMIUM) return [{ path: env.KFL_CHROMIUM, source: 'env:KFL_CHROMIUM' }];
  if (env.CHROME_PATH) return [{ path: env.CHROME_PATH, source: 'env:CHROME_PATH' }];
  const roots = [
    env.PLAYWRIGHT_BROWSERS_PATH,
    env.LOCALAPPDATA && join(env.LOCALAPPDATA, 'ms-playwright'),
    join(homedir(), '.cache/ms-playwright'),
    join(homedir(), 'Library/Caches/ms-playwright'),
  ];
  const entries = [];
  for (const root of new Set(roots.filter(Boolean))) {
    attempts.push({ path: root, kind: 'cache' });
    if (!existsSync(root)) continue;
    try {
      const builds = readdirSync(root)
        .filter((n) => /^chromium(_headless_shell)?-\d+$/.test(n))
        .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]) || a.localeCompare(b));
      for (const build of builds) {
        for (const dir of readdirSync(join(root, build))) {
          for (const exe of [
            'chrome.exe',
            'chrome',
            'headless_shell.exe',
            'headless_shell',
            'chrome-headless-shell.exe',
            'chrome-headless-shell',
            'Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
            'Chromium.app/Contents/MacOS/Chromium',
          ]) {
            entries.push({ path: join(root, build, dir, exe), source: 'playwright-cache' });
          }
        }
      }
    } catch (error) {
      attempts.push({ path: root, error: error.message });
    }
  }
  if (platform() === 'win32') {
    for (const root of [env.ProgramFiles, env['ProgramFiles(x86)'], env.LOCALAPPDATA].filter(Boolean)) {
      entries.push(
        { path: join(root, 'Google/Chrome/Application/chrome.exe'), source: 'system:chrome' },
        { path: join(root, 'Microsoft/Edge/Application/msedge.exe'), source: 'system:edge' },
        { path: join(root, 'BraveSoftware/Brave-Browser/Application/brave.exe'), source: 'system:brave' },
      );
    }
  } else {
    entries.push(
      { path: '/usr/bin/google-chrome', source: 'system:chrome' },
      { path: '/usr/bin/chromium', source: 'system:chromium' },
      { path: '/usr/bin/chromium-browser', source: 'system:chromium' },
      { path: '/usr/bin/microsoft-edge', source: 'system:edge' },
      { path: '/usr/bin/brave-browser', source: 'system:brave' },
      { path: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', source: 'system:chrome' },
      { path: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', source: 'system:edge' },
      { path: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser', source: 'system:brave' },
    );
  }
  return entries;
}

// Playwright 1.63 does not expose windowsHide on launch. Limit the option to
// Chromium children using its own debugging pipe; unrelated spawns pass through.
if (process.platform === 'win32') {
  const original = childProcess.spawn;
  childProcess.spawn = function (command, args, options) {
    if (Array.isArray(args) && args.includes('--remote-debugging-pipe')) {
      options = { ...options, windowsHide: true };
    }
    return original.call(this, command, args, options);
  };
}

export async function launchChromium(tool) {
  const attempts = [];
  try {
    const { chromium } = await import('playwright-core');
    for (const candidate of candidates(attempts)) {
      const attempt = { path: candidate.path, source: candidate.source };
      attempts.push(attempt);
      if (!existsSync(candidate.path)) continue;
      try {
        const browser = await chromium.launch({
          executablePath: candidate.path,
          timeout: 10000,
          headless: true,
        });
        const meta = {
          path: candidate.path,
          version: typeof browser.version === 'function' ? browser.version() : 'unknown',
          source: candidate.source,
        };
        Object.defineProperty(browser, 'kflMeta', { value: meta, enumerable: false });
        return browser;
      } catch (error) {
        attempt.error = error.message;
      }
    }
    throw new Error('No usable host Chromium');
  } catch (error) {
    error.diagnostic = {
      tool,
      message: error.message,
      attempts,
      hint: 'Set KFL_CHROMIUM or CHROME_PATH to an existing browser executable. Explicit paths disable fallback.',
    };
    throw error;
  }
}

export function getBrowserMeta(browser) {
  return browser?.kflMeta ?? null;
}

export function browserFailure(error) {
  console.log(JSON.stringify({ schemaVersion: 1, exitCode: 2, diagnostic: error.diagnostic }));
  process.exit(2);
}
