/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { FastifyInstance } from 'fastify';
import { ProviderRegistry } from '../providers/registry.js';

interface CompletionRequestBody {
	prefix: string;
	suffix: string;
	language: string;
	provider?: string;
	model?: string;
	maxTokens?: number;
}

export async function completionRoutes(app: FastifyInstance, registry: ProviderRegistry, defaultProvider: string) {
	app.post<{ Body: CompletionRequestBody }>('/v1/completions', async (request, reply) => {
		const { prefix, suffix, language, provider: providerId, model, maxTokens } = request.body;

		if (!prefix) {
			return reply.status(400).send({ error: 'prefix is required' });
		}

		let llmProvider;
		try {
			llmProvider = registry.get(providerId || defaultProvider);
		} catch (err) {
			return reply.status(400).send({ error: (err as Error).message });
		}

		reply.raw.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			'Connection': 'keep-alive',
			'X-Accel-Buffering': 'no',
		});

		try {
			for await (const token of llmProvider.complete({
				prefix,
				suffix: suffix || '',
				language: language || 'plaintext',
				model: model || 'claude-sonnet-4-20250514',
				maxTokens: maxTokens || 256,
			})) {
				reply.raw.write(`data: ${JSON.stringify({ text: token })}\n\n`);
			}
			reply.raw.write('data: [DONE]\n\n');
		} catch (err) {
			const errorMsg = err instanceof Error ? err.message : 'Unknown error';
			reply.raw.write(`data: ${JSON.stringify({ type: 'error', content: errorMsg })}\n\n`);
		} finally {
			reply.raw.end();
		}
	});
}
