// The ports a bridge listens on, on loopback: only the platform reaches it.
export interface BridgePorts {
	readonly http: number;
	readonly metrics: number;
	readonly simulator: number;
}

// Where a bridge that plays Teams with the simulator has a browser reach its pages: on loopback.
export function makeSimulatorUrl(ports: BridgePorts): string {
	return `http://127.0.0.1:${ports.simulator}`;
}

// A range of ports, both ends included.
export interface PortRange {
	readonly from: number;
	readonly to: number;
}

// The ports of the platform's bridges, three for each process, which it holds until it ended: two
// running processes never get the same port. The pool takes the ports in turn round the range, so
// that a port a process freed comes back last.
export interface BridgePortPool {
	// The next three ports no process holds, or null when the range has fewer than three left.
	take(): BridgePorts | null;
	release(ports: BridgePorts): void;
}

export function makeBridgePortPool(range: PortRange): BridgePortPool {
	const held = new Set<number>();
	const size = range.to - range.from + 1;
	let next = range.from;
	const takeOne = (): number | null => {
		for (let tried = 0; tried < size; tried += 1) {
			const candidate = next;
			next = candidate === range.to ? range.from : candidate + 1;
			if (!held.has(candidate)) {
				held.add(candidate);
				return candidate;
			}
		}
		return null;
	};
	const release = (ports: BridgePorts): void => {
		for (const taken of [ports.http, ports.metrics, ports.simulator]) held.delete(taken);
	};
	return {
		take: () => {
			const http = takeOne();
			const metrics = http === null ? null : takeOne();
			const simulator = metrics === null ? null : takeOne();
			if (http === null || metrics === null || simulator === null) {
				for (const taken of [http, metrics, simulator]) if (taken !== null) held.delete(taken);
				return null;
			}
			return { http, metrics, simulator };
		},
		release
	};
}
