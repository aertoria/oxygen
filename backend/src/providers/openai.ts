/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import OpenAI from 'openai';
import { LLMProvider, ChatRequest, ChatStreamChunk, CompletionRequest } from './types.js';

export class OpenAIProvider implements LLMProvider {
	readonly id = 'openai';
	readonly displayName = 'OpenAI';
	private client: OpenAI;

	constructor(apiKey: string) {
		this.client = new OpenAI({ apiKey });
	}

	async *chat(params: ChatRequest): AsyncIterable<ChatStreamChunk> {
		const messages: OpenAI.Chat.ChatCompletionMessageParam[] = [];

		if (params.systemPrompt) {
			messages.push({ role: 'system', content: params.systemPrompt });
		}

		for (const m of params.messages) {
			messages.push({ role: m.role, content: m.content });
		}

		const stream = await this.client.chat.completions.create({
			model: params.model || 'gpt-4o',
			max_tokens: params.maxTokens || 4096,
			stream: true,
			messages,
		});

		for await (const chunk of stream) {
			const content = chunk.choices[0]?.delta?.content;
			if (content) {
				yield { type: 'text', content };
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

		const stream = await this.client.chat.completions.create({
			model: params.model || 'gpt-4o',
			max_tokens: params.maxTokens || 256,
			stream: true,
			messages: [{ role: 'user', content: prompt }],
			stop: ['\n\n\n', '```'],
		});

		for await (const chunk of stream) {
			const content = chunk.choices[0]?.delta?.content;
			if (content) {
				yield content;
			}
		}
	}
}
