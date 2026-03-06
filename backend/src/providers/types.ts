/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

export interface LLMProvider {
	readonly id: string;
	readonly displayName: string;

	chat(params: ChatRequest): AsyncIterable<ChatStreamChunk>;
	complete(params: CompletionRequest): AsyncIterable<string>;
}

export interface ChatRequest {
	messages: ChatMessage[];
	model: string;
	maxTokens?: number;
	temperature?: number;
	systemPrompt?: string;
}

export interface ChatStreamChunk {
	type: 'text' | 'thinking' | 'tool_use' | 'done' | 'error';
	content: string;
}

export interface CompletionRequest {
	prefix: string;
	suffix: string;
	language: string;
	model: string;
	maxTokens?: number;
}

export interface ChatMessage {
	role: 'user' | 'assistant';
	content: string;
}
