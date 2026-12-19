import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function getArgValue(flag) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && process.argv[idx + 1] && !process.argv[idx + 1].startsWith('--')) {
    return process.argv[idx + 1];
  }
  return undefined;
}

export function resolveUpdaterOverride({
  baseConfig = {},
  env = process.env,
  repo = 'notrealsuryansh/Server-Hub',
  target = '',
} = {}) {
  const privKey = String(env?.TAURI_SIGNING_PRIVATE_KEY || '').trim();
  const envPubKey = String(env?.TAURI_SIGNING_PUBLIC_KEY || '').trim();
  const confPubKey = String(baseConfig?.plugins?.updater?.pubkey || '').trim();
  const pubKey = envPubKey || confPubKey;
  const effectiveRepo = String(repo || env?.GITHUB_REPOSITORY || 'notrealsuryansh/Server-Hub').trim();
  const endpoint = `https://github.com/${effectiveRepo}/releases/latest/download/latest.json`;
  const targetArg = target ? `--target ${target}` : '';

  if (privKey && pubKey) {
    return {
      signingEnabled: true,
      warning: null,
      tauriArgs: `${targetArg} --config src-tauri/tauri.updater.json`.trim(),
      overrideConfig: {
        bundle: {
          createUpdaterArtifacts: true,
        },
        plugins: {
          updater: {
            pubkey: pubKey,
            endpoints: [endpoint],
          },
        },
      },
    };
  }

  let warning = null;
  if (privKey && !pubKey) {
    warning =
      'TAURI_SIGNING_PRIVATE_KEY is set, but TAURI_SIGNING_PUBLIC_KEY (and plugins.updater.pubkey) is missing — building unsigned installers.';
  } else if (!privKey && pubKey) {
    warning =
      'TAURI_SIGNING_PUBLIC_KEY (or plugins.updater.pubkey) is set, but TAURI_SIGNING_PRIVATE_KEY secret is missing — building unsigned installers.';
  }

  return {
    signingEnabled: false,
    warning,
    tauriArgs: targetArg,
    overrideConfig: null,
  };
}

function appendGithubOutput(outputPath, values) {
  if (!outputPath) return;
  const lines = Object.entries(values).map(([k, v]) => `${k}=${v}`);
  fs.appendFileSync(outputPath, lines.join('\n') + '\n', 'utf8');
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const confPath = path.resolve(getArgValue('--config') || 'src-tauri/tauri.conf.json');
  const outPath = path.resolve(getArgValue('--out') || 'src-tauri/tauri.updater.json');
  const repo = getArgValue('--repo') || process.env.GITHUB_REPOSITORY || 'notrealsuryansh/Server-Hub';
  const target = getArgValue('--target') || process.env.TAURI_ENV_TARGET_TRIPLE || '';
  const githubOutput = getArgValue('--github-output') || process.env.GITHUB_OUTPUT || '';

  const baseConfig = JSON.parse(fs.readFileSync(confPath, 'utf8'));
  const result = resolveUpdaterOverride({
    baseConfig,
    env: process.env,
    repo,
    target,
  });

  if (result.signingEnabled && result.overrideConfig) {
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, JSON.stringify(result.overrideConfig, null, 2) + '\n', 'utf8');
    console.log(`Configured signed Tauri updater override at ${outPath} for ${repo}`);
  } else {
    if (fs.existsSync(outPath)) {
      fs.rmSync(outPath, { force: true });
    }
    if (result.warning) {
      console.log(`::warning::${result.warning}`);
    } else {
      console.log('No Tauri signing keys configured — building unsigned desktop installers.');
    }
  }

  appendGithubOutput(githubOutput, {
    signing_enabled: result.signingEnabled ? 'true' : 'false',
    tauri_args: result.tauriArgs,
  });
}
