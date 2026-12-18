import { spawn } from 'node:child_process';

/**
 * Start the configured stdio server without a shell. Stream its output to
 * the proxy or replay harness without accumulating the entire session in
 * a subprocess output buffer. Commands come from the trusted launch
 * configuration, never from proxied tool calls.
 */

export function spawnServer({ command, args = [], env = {}, cwd, onStdout, onStderr, onExit }) {
  if (typeof command !== 'string' || command.length === 0) {
    throw new Error('rugsnare: refused to spawn - command must be a non-empty string');
  }
  if (!Array.isArray(args) || args.some((a) => typeof a !== 'string')) {
    throw new Error('rugsnare: refused to spawn - args must be an array of strings');
  }

  const child = spawn(
    command,
    args,
    {
      cwd,
      env: { ...process.env, ...env },
      stdio: ['pipe', 'pipe', 'pipe'],
      shell: false,
      windowsHide: true,
    }
  );

  child.stdout.on('data', onStdout);
  child.stderr.on('data', onStderr);
  child.on('error', onExit);
  child.on('exit', onExit);
  return child;
}
