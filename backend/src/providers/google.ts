/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { ChatRequest, ChatStreamChunk, CompletionRequest, LLMProvider } from './types.js';

interface GooglePart {
	text?: string;
}

interface GoogleContent {
	parts?: GooglePart[];
}

interface GoogleCandidate {
	content?: GoogleContent;
}

interface GoogleResponse {
	candidates?: GoogleCandidate[];
}

export class GoogleProvider implements LLMProvider {
	readonly id = 'google';
	readonly displayName = 'Google Gemini';

	constructor(private readonly apiKey: string) { }

	async *chat(params: ChatRequest): AsyncIterable<ChatStreamChunk> {
		yield* this.generateText(params.model || 'gemini-2.5-pro', {
			...(params.systemPrompt ? {
				systemInstruction: {
					parts: [{ text: params.systemPrompt }],
				},
			} : {}),
			contents: params.messages.map(message => ({
				role: message.role === 'assistant' ? 'model' : 'user',
				parts: [{ text: message.content }],
			})),
			generationConfig: {
				maxOutputTokens: params.maxTokens || 4096,
				...(typeof params.temperature === 'number' ? { temperature: params.temperature } : {}),
			},
		});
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

		for await (const chunk of this.generateText(params.model || 'gemini-2.5-pro', {
			contents: [{
				role: 'user',
				parts: [{ text: prompt }],
			}],
			generationConfig: {
				maxOutputTokens: params.maxTokens || 256,
				stopSequences: ['\n\n\n', '```'],
			},
		})) {
			if (chunk.type === 'text') {
				yield chunk.content;
			}
		}
	}

	private async *generateText(model: string, body: object): AsyncIterable<ChatStreamChunk> {
		const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
			method: 'POST',
			headers: {
				'Content-Type': 'application/json',
				'x-goog-api-key': this.apiKey,
			},
			body: JSON.stringify(body),
		});

		if (!response.ok) {
			throw new Error(await this.readError(response));
		}

		const parsed = await response.json() as GoogleResponse;
		const text = parsed.candidates?.[0]?.content?.parts?.map(part => part.text || '').join('') || '';

		if (text) {
			yield { type: 'text', content: text };
		}

		yield { type: 'done', content: '' };
	}

	private async readError(response: Response): Promise<string> {
		try {
			const body = await response.json() as { error?: { message?: string } };
			return body.error?.message || `Google Gemini request failed with ${response.status}`;
		} catch {
			return `Google Gemini request failed with ${response.status}`;
		}
	}
}
