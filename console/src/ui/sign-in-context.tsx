import { createContext, useContext } from 'react';

import type { InputKind } from '@/application/analytics/events';

// How a screen starts a sign-in again, which the console, that holds the state of its sign-in,
// gives it.
export type SignInAgain = (input: InputKind) => void;

export const SignInAgainContext = createContext<SignInAgain | null>(null);

export function useSignInAgain(): SignInAgain {
	const signInAgain = useContext(SignInAgainContext);
	if (signInAgain === null) throw new Error('No way to sign in again: render inside the console');
	return signInAgain;
}
