/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { FastifyInstance } from 'fastify';
import { ProviderRegistry } from '../providers/registry.js';
import { ChatMessage } from '../providers/types.js';

interface ChatRequestBody {
	messages: ChatMessage[];
	provider?: string;
	model?: string;
	systemPrompt?: string;
	maxTokens?: number;
}

export async function chatRoutes(app: FastifyInstance, registry: ProviderRegistry, defaultProvider: string, defaultModel: string) {
	app.post<{ Body: ChatRequestBody }>('/v1/chat', async (request, reply) => {
		const { messages, provider: providerId, model, systemPrompt, maxTokens } = request.body;
		const providerKeyHeader = request.headers['x-oxygen-provider-key'];
		const providerKey = Array.isArray(providerKeyHeader) ? providerKeyHeader[0] : providerKeyHeader;

		if (!messages || !Array.isArray(messages) || messages.length === 0) {
			return reply.status(400).send({ error: 'messages is required and must be a non-empty array' });
		}

		let llmProvider;
		try {
			llmProvider = registry.get(providerId || defaultProvider, providerKey);
		} catch (err) {
			return reply.status(400).send({ error: (err as Error).message });
		}

		reply.raw.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			'Connection': 'keep-alive',
			'X-Accel-Buffering': 'no',
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Oxygen-Provider-Key',
		});

		try {
			for await (const chunk of llmProvider.chat({
				messages,
				model: model || defaultModel,
				systemPrompt,
				maxTokens,
			})) {
				reply.raw.write(`data: ${JSON.stringify(chunk)}\n\n`);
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
