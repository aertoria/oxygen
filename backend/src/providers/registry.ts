/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { LLMProvider } from './types.js';
import { AnthropicProvider } from './anthropic.js';
import { GoogleProvider } from './google.js';
import { OpenAIProvider } from './openai.js';
import { OxygenBackendConfig } from '../config.js';

export class ProviderRegistry {
	private readonly providers = new Map<string, LLMProvider>();
	private readonly factories = new Map<string, (apiKey: string) => LLMProvider>([
		['anthropic', apiKey => new AnthropicProvider(apiKey)],
		['google', apiKey => new GoogleProvider(apiKey)],
		['openai', apiKey => new OpenAIProvider(apiKey)],
	]);

	constructor(config: OxygenBackendConfig) {
		this.registerConfiguredProvider('anthropic', config.apiKeys.anthropic);
		this.registerConfiguredProvider('google', config.apiKeys.google);
		this.registerConfiguredProvider('openai', config.apiKeys.openai);
	}

	private registerConfiguredProvider(id: string, apiKey: string | undefined): void {
		if (!apiKey) {
			return;
		}

		const factory = this.factories.get(id);
		if (!factory) {
			return;
		}

		this.providers.set(id, factory(apiKey));
	}

	get(id: string, apiKey?: string): LLMProvider {
		const factory = this.factories.get(id);
		if (!factory) {
			throw new Error(`Provider "${id}" is not supported. Supported: ${Array.from(this.factories.keys()).join(', ')}`);
		}

		if (apiKey) {
			return factory(apiKey);
		}

		const provider = this.providers.get(id);
		if (!provider) {
			const available = Array.from(this.providers.keys()).join(', ');
			throw new Error(`Provider "${id}" not configured. Available: ${available || 'none (set API keys)'}`);
		}

		return provider;
	}

	has(id: string): boolean {
		return this.providers.has(id);
	}

	list(): string[] {
		return Array.from(this.providers.keys());
	}
}
