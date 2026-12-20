import type { MouseEvent } from 'react';

import type { InputKind } from '@/application/analytics/events';

// How a click came: from the keyboard (a click with no pointer), a touch, or a pointer.
export function readInputKind(event: MouseEvent): InputKind {
	if (event.detail === 0) return 'keyboard';
	const native = event.nativeEvent;
	return native instanceof PointerEvent && native.pointerType === 'touch' ? 'touch' : 'pointer';
}

// Whether what a dialog hands its close handler is a click, which a button of the dialog gave.
function isClick(event: object): event is MouseEvent {
	return 'detail' in event && 'nativeEvent' in event;
}

// How a dialog was dismissed: with the Escape key, a click on its backdrop, or one of its buttons.
export function readDismissalKind(event: object, reason: string | undefined): InputKind {
	if (reason === 'escapeKeyDown') return 'keyboard';
	if (reason === 'backdropClick') return 'pointer';
	return isClick(event) ? readInputKind(event) : 'pointer';
}
