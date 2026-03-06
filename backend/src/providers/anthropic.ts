/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import Anthropic from '@anthropic-ai/sdk';
import { LLMProvider, ChatRequest, ChatStreamChunk, CompletionRequest } from './types.js';

export class AnthropicProvider implements LLMProvider {
	readonly id = 'anthropic';
	readonly displayName = 'Anthropic Claude';
	private client: Anthropic;

	constructor(apiKey: string) {
		this.client = new Anthropic({ apiKey });
	}

	async *chat(params: ChatRequest): AsyncIterable<ChatStreamChunk> {
		const stream = this.client.messages.stream({
			model: params.model || 'claude-sonnet-4-20250514',
			max_tokens: params.maxTokens || 4096,
			...(params.systemPrompt ? { system: params.systemPrompt } : {}),
			messages: params.messages.map(m => ({
				role: m.role,
				content: m.content,
			})),
		});

		for await (const event of stream) {
			if (event.type === 'content_block_delta') {
				const delta = event.delta as { type: string; text?: string };
				if (delta.type === 'text_delta' && delta.text) {
					yield { type: 'text', content: delta.text };
				}
			}
		}

		yield { type: 'done', content: '' };
	}

	async *complete(params: CompletionRequest): AsyncIterable<string> {
		const prompt = `You are a code completion engine. Given the code context below, provide ONLY the code that should be inserted at the cursor position. Do not include any explanation, markdown, or code fences. Output raw code only.

Language: ${params.language}

Code before cursor:
\`\`\`
${params.prefix}
\`\`\`

Code after cursor:
\`\`\`
${params.suffix}
\`\`\`

Complete the code at the cursor position:`;

		const stream = this.client.messages.stream({
			model: params.model || 'claude-sonnet-4-20250514',
			max_tokens: params.maxTokens || 256,
			messages: [{ role: 'user', content: prompt }],
			stop_sequences: ['\n\n\n', '```'],
		});

		for await (const event of stream) {
			if (event.type === 'content_block_delta') {
				const delta = event.delta as { type: string; text?: string };
				if (delta.type === 'text_delta' && delta.text) {
					yield delta.text;
				}
			}
		}
	}
}
