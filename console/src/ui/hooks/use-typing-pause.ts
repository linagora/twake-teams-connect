import { useEffect, useRef } from 'react';

export interface TypingPause {
	// Calls `onPause` once the delay has passed with no other call of `restart`: a key that follows
	// another within the delay is no pause.
	readonly restart: (onPause: () => void) => void;
	readonly cancel: () => void;
}

// The wait for a person who types to stop, which a search of what they typed starts from. The call
// that waits is let go as the component leaves, so that it never runs after.
export function useTypingPause(delayMs: number): TypingPause {
	const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
	const cancel = (): void => {
		if (timer.current === null) return;
		clearTimeout(timer.current);
		timer.current = null;
	};
	const restart = (onPause: () => void): void => {
		cancel();
		timer.current = setTimeout(() => {
			timer.current = null;
			onPause();
		}, delayMs);
	};
	useEffect(() => {
		return () => {
			if (timer.current !== null) clearTimeout(timer.current);
		};
	}, []);
	return { restart, cancel };
}
