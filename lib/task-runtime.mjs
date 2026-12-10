import { dirname, delimiter } from 'node:path';

// Absolute CLI invocations must still give npm and its scripts a Node runtime.
// This affects only owned children, never shell or machine configuration.
export function taskRuntimeEnvironment(env = process.env) {
  const key = Object.keys(env).find(key => key.toLowerCase() === 'path') ?? 'PATH';
  return { ...env, [key]: [dirname(process.execPath), env[key]].filter(Boolean).join(delimiter) };
}
