// Whether a process of this machine goes on. A signal it may not get still tells that it is there.
export function isProcessRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch (error: unknown) {
		return !(error instanceof Error && 'code' in error && error.code === 'ESRCH');
	}
}
