/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { FastifyInstance } from 'fastify';
import { ProviderRegistry } from '../providers/registry.js';
import { ToolDispatcher } from '../agent/tools/dispatcher.js';
import { ToolDefinition } from '../agent/tools/types.js';
import { ChatMessage } from '../providers/types.js';

// ─── Types ──────────────────────────────────────────────────────────────────────

interface AgentSseRequestBody {
	messages: ChatMessage[];
	provider?: string;
	model?: string;
	systemPrompt?: string;
	workspacePath?: string;
	maxTokens?: number;
}

interface GoogleFunctionDeclaration {
	name: string;
	description: string;
	parameters: Record<string, unknown>;
}

interface GooglePart {
	text?: string;
	functionCall?: { name: string; args: Record<string, unknown> };
	functionResponse?: { name: string; response: { result: string } };
}

interface GoogleContent {
	role: string;
	parts: GooglePart[];
}

interface GoogleCandidate {
	content?: GoogleContent;
	finishReason?: string;
}

interface GoogleResponse {
	candidates?: GoogleCandidate[];
	error?: { message?: string };
}

// ─── Constants ──────────────────────────────────────────────────────────────────

const MAX_TOOL_ITERATIONS = 25;

// ─── Helpers ────────────────────────────────────────────────────────────────────

function toolDefsToGoogleFunctions(defs: ToolDefinition[]): GoogleFunctionDeclaration[] {
	return defs.map(def => ({
		name: def.name,
		description: def.description,
		parameters: def.inputSchema,
	}));
}

function chatMessagesToGoogleContents(messages: ChatMessage[]): GoogleContent[] {
	return messages.map(m => ({
		role: m.role === 'assistant' ? 'model' : 'user',
		parts: [{ text: m.content }],
	}));
}

// ─── Route ──────────────────────────────────────────────────────────────────────

export async function agentSseRoute(
	app: FastifyInstance,
	registry: ProviderRegistry,
	defaultProvider: string,
	defaultModel: string,
): Promise<void> {
	const tools = new ToolDispatcher();

	app.post<{ Body: AgentSseRequestBody }>('/v1/agent/sse', async (request, reply) => {
		const {
			messages,
			provider: providerId,
			model,
			systemPrompt,
			workspacePath,
			maxTokens,
		} = request.body;

		const providerKeyHeader = request.headers['x-oxygen-provider-key'];
		const providerKey = Array.isArray(providerKeyHeader) ? providerKeyHeader[0] : providerKeyHeader;

		if (!messages || !Array.isArray(messages) || messages.length === 0) {
			return reply.status(400).send({ error: 'messages is required and must be a non-empty array' });
		}

		if (!workspacePath) {
			return reply.status(400).send({ error: 'workspacePath is required for agent mode' });
		}

		// Resolve the API key for the provider
		const resolvedProvider = providerId || defaultProvider;
		const resolvedModel = model || defaultModel;
		let apiKey = providerKey || '';

		if (!apiKey) {
			// Try to get from registry
			try {
				const provider = registry.get(resolvedProvider, undefined);
				// If we got a provider, the key was in config/env
				void provider;
			} catch {
				return reply.status(400).send({ error: `No API key for provider: ${resolvedProvider}` });
			}
		}

		// Set up SSE response
		reply.raw.writeHead(200, {
			'Content-Type': 'text/event-stream',
			'Cache-Control': 'no-cache',
			'Connection': 'keep-alive',
			'X-Accel-Buffering': 'no',
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Oxygen-Provider-Key',
		});

		const emit = (chunk: { type: string; content: string }) => {
			reply.raw.write(`data: ${JSON.stringify(chunk)}\n\n`);
		};

		try {
			await runAgentLoop({
				messages,
				systemPrompt: systemPrompt || '',
				workspacePath,
				apiKey: providerKey || '',
				provider: resolvedProvider,
				model: resolvedModel,
				maxTokens: maxTokens || 8192,
				tools,
				emit,
				registry,
			});
		} catch (err) {
			const errorMsg = err instanceof Error ? err.message : 'Unknown error';
			emit({ type: 'error', content: errorMsg });
		} finally {
			reply.raw.write('data: [DONE]\n\n');
			reply.raw.end();
		}
	});
}

// ─── Agentic Loop ───────────────────────────────────────────────────────────────

interface AgentLoopParams {
	messages: ChatMessage[];
	systemPrompt: string;
	workspacePath: string;
	apiKey: string;
	provider: string;
	model: string;
	maxTokens: number;
	tools: ToolDispatcher;
	emit: (chunk: { type: string; content: string }) => void;
	registry: ProviderRegistry;
}

async function runAgentLoop(params: AgentLoopParams): Promise<void> {
	const { messages, systemPrompt, workspacePath, apiKey, provider, model, maxTokens, tools, emit } = params;

	// Build Google function declarations from tool definitions
	const functionDeclarations = toolDefsToGoogleFunctions(tools.getDefinitions());

	// Build initial conversation contents
	const contents: GoogleContent[] = chatMessagesToGoogleContents(messages);

	// Resolve the actual API key: prefer header key, fall back to environment
	const resolvedApiKey = apiKey || process.env.GOOGLE_API_KEY || process.env.GEMINI_API_KEY || '';

	if (!resolvedApiKey && provider === 'google') {
		throw new Error('Google API key not available');
	}

	emit({ type: 'thinking', content: 'Analyzing request and workspace...' });

	for (let iteration = 0; iteration < MAX_TOOL_ITERATIONS; iteration++) {
		// Call Google Gemini with function calling
		const response = await callGemini({
			model,
			apiKey: resolvedApiKey,
			systemPrompt,
			contents,
			functionDeclarations,
			maxTokens,
		});

		if (response.error) {
			throw new Error(response.error.message || 'Gemini API error');
		}

		const candidate = response.candidates?.[0];
		const parts = candidate?.content?.parts;

		// Empty response after tool execution means the model is done
		if (!parts || parts.length === 0) {
			if (iteration > 0) {
				emit({ type: 'done', content: '' });
				return;
			}
			throw new Error('Empty response from Gemini');
		}

		// Separate text parts and function call parts
		const textParts: GooglePart[] = [];
		const functionCallParts: GooglePart[] = [];
		const functionCalls: { name: string; args: Record<string, unknown> }[] = [];

		for (const part of parts) {
			if (part.text) {
				textParts.push(part);
				emit({ type: 'text', content: part.text });
			}
			if (part.functionCall) {
				functionCallParts.push(part);
				functionCalls.push({
					name: part.functionCall.name,
					args: part.functionCall.args || {},
				});
			}
		}

		// Add the model's response to conversation history
		// Keep text and functionCall parts together as Gemini returned them
		contents.push({
			role: 'model',
			parts: parts,
		});

		// If no function calls, we're done
		if (functionCalls.length === 0) {
			emit({ type: 'done', content: '' });
			return;
		}

		// Execute function calls and add each response individually
		const functionResponseParts: GooglePart[] = [];

		for (const call of functionCalls) {
			emit({ type: 'tool_use', content: `${call.name}: ${summarizeArgs(call.name, call.args)}` });

			const result = await tools.execute(call.name, call.args, {
				workspacePath,
				toolCallId: `call_${iteration}_${call.name}`,
			});

			// Truncate very large tool outputs to avoid context overflow
			const output = result.output.length > 10000
				? result.output.slice(0, 10000) + '\n... (truncated)'
				: result.output;

			functionResponseParts.push({
				functionResponse: {
					name: call.name,
					response: { result: output },
				},
			});

			if (result.isError) {
				emit({ type: 'tool_use', content: `${call.name}: Error - ${result.output.slice(0, 100)}` });
			}
		}

		// Add function responses — Gemini expects role "function" for function responses
		contents.push({
			role: 'function',
			parts: functionResponseParts,
		});

		// Loop continues — Gemini will process the tool results
	}

	emit({ type: 'error', content: `Agent loop exceeded ${MAX_TOOL_ITERATIONS} iterations` });
}

// ─── Google Gemini API Call ─────────────────────────────────────────────────────

interface GeminiCallParams {
	model: string;
	apiKey: string;
	systemPrompt: string;
	contents: GoogleContent[];
	functionDeclarations: GoogleFunctionDeclaration[];
	maxTokens: number;
}

async function callGemini(params: GeminiCallParams): Promise<GoogleResponse> {
	const body: Record<string, unknown> = {
		contents: params.contents,
		generationConfig: {
			maxOutputTokens: params.maxTokens,
		},
	};

	if (params.systemPrompt) {
		body.systemInstruction = {
			parts: [{ text: params.systemPrompt }],
		};
	}

	if (params.functionDeclarations.length > 0) {
		body.tools = [{
			functionDeclarations: params.functionDeclarations,
		}];
	}

	const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(params.model)}:generateContent`;

	const response = await fetch(url, {
		method: 'POST',
		headers: {
			'Content-Type': 'application/json',
			'x-goog-api-key': params.apiKey,
		},
		body: JSON.stringify(body),
	});

	if (!response.ok) {
		const errBody = await response.json().catch(() => ({})) as { error?: { message?: string } };
		throw new Error(errBody.error?.message || `Gemini request failed with ${response.status}`);
	}

	return await response.json() as GoogleResponse;
}

// ─── Helpers ────────────────────────────────────────────────────────────────────

function summarizeArgs(tool: string, args: Record<string, unknown>): string {
	switch (tool) {
		case 'Read':
			return String(args.file_path || '');
		case 'Write':
			return String(args.file_path || '');
		case 'Edit':
			return String(args.file_path || '');
		case 'Bash':
			return String(args.command || '').slice(0, 80);
		case 'Glob':
			return String(args.pattern || '');
		case 'Grep':
			return `${args.pattern || ''} in ${args.path || '.'}`;
		default:
			return JSON.stringify(args).slice(0, 80);
	}
}
