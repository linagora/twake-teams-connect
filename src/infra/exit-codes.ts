// The exit code of a bridge whose start found one of its ports in use, by which the platform that
// started it knows to start it again on other ports (#272): Linux numbers EADDRINUSE 98.
export const PORT_IN_USE_EXIT_CODE = 98;

// Whether the error is a listen that found its port in use, as Node gives it to a server's listen.
export function isPortInUse(error: unknown): boolean {
	return (
		typeof error === 'object' &&
		error !== null &&
		'code' in error &&
		error.code === 'EADDRINUSE' &&
		'syscall' in error &&
		error.syscall === 'listen'
	);
}
