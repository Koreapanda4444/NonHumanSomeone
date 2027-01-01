import type { ChildProcess } from 'node:child_process';
/** Stop only the captured synthetic process and release its escalation timer on exit. */
export async function stopChild(child: ChildProcess, graceMs = 5000) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const done = () => {
      clearTimeout(timer);
      child.off('exit', done);
      child.off('error', done);
      resolve();
    };
    child.once('exit', done);
    child.once('error', done);
    timer = setTimeout(() => {
      if (child.exitCode !== null || child.signalCode !== null) done();
      else child.kill('SIGKILL');
    }, graceMs);
    child.kill('SIGTERM');
  });
}
