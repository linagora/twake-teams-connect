import { useCallback, type RefCallback } from 'react';

// A ref for the field a dialog opens on: it takes the focus once, as it mounts, and never again, so
// that a render later does not pull the focus back from where the person moved it. A dialog's
// content mounts in a portal after the dialog does, which an effect of the dialog's owner cannot
// wait for.
export function useFocusOnMount(): RefCallback<HTMLElement> {
	return useCallback((element: HTMLElement | null) => {
		element?.focus();
	}, []);
}
