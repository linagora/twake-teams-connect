import type { FastifyReply } from 'fastify';

import { escapeHtml } from '../../infra/html.js';

// What the simulator's pages are made of: the query a browser sends them, the inputs of their
// forms, and their answer.
export function readQuery(url: string): URLSearchParams {
	return new URL(url, 'http://simulator').searchParams;
}

export function makeInputHtml(type: string, name: string, value: string): string {
	return `<input type="${type}" name="${escapeHtml(name)}" value="${escapeHtml(value)}">`;
}

export async function sendHtml(
	reply: FastifyReply,
	status: number,
	body: string
): Promise<FastifyReply> {
	return reply
		.code(status)
		.type('text/html; charset=utf-8')
		.send(`<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n${body}\n</html>\n`);
}
