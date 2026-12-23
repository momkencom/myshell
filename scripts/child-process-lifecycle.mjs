export function isChildRunning(child) {
  return Boolean(child) && child.exitCode === null && child.signalCode === null;
}

export function signalChildIfRunning(child, signal) {
  if (!isChildRunning(child)) return false;
  return child.kill(signal);
}
