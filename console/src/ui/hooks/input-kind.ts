import type { MouseEvent } from 'react';

import type { InputKind } from '@/application/analytics/events';

// How a click came: from the keyboard (a click with no pointer), a touch, or a pointer.
export function readInputKind(event: MouseEvent): InputKind {
	if (event.detail === 0) return 'keyboard';
	const native = event.nativeEvent;
	return native instanceof PointerEvent && native.pointerType === 'touch' ? 'touch' : 'pointer';
}
