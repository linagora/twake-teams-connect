import { createContext, useContext, type ReactElement, type ReactNode } from 'react';

import type { UseCases } from '@/application/use-cases/use-cases';

const UseCasesContext = createContext<UseCases | null>(null);

export interface UseCasesProviderProps {
	readonly useCases: UseCases;
	readonly children: ReactNode;
}

// The composition root gives the screens their use cases here.
export function UseCasesProvider({ useCases, children }: UseCasesProviderProps): ReactElement {
	return <UseCasesContext.Provider value={useCases}>{children}</UseCasesContext.Provider>;
}

export function useUseCases(): UseCases {
	const useCases = useContext(UseCasesContext);
	if (useCases === null) throw new Error('No use cases: render inside a UseCasesProvider');
	return useCases;
}
