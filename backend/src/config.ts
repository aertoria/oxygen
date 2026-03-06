/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { readFileSync, existsSync } from 'fs';
import { join } from 'path';
import { homedir } from 'os';

export interface OxygenBackendConfig {
	port: number;
	host: string;
	apiKeys: {
		anthropic?: string;
		openai?: string;
	};
	auth: {
		enabled: boolean;
		secret: string;
	};
	defaultProvider: string;
	defaultModel: string;
}

export function loadConfig(): OxygenBackendConfig {
	const defaults: OxygenBackendConfig = {
		port: 18620,
		host: '127.0.0.1',
		apiKeys: {
			anthropic: process.env.ANTHROPIC_API_KEY,
			openai: process.env.OPENAI_API_KEY,
		},
		auth: {
			enabled: false,
			secret: process.env.OXYGEN_AUTH_SECRET || '',
		},
		defaultProvider: 'anthropic',
		defaultModel: 'claude-sonnet-4-20250514',
	};

	// Try loading from ~/.oxygen/config.json
	const configPath = join(homedir(), '.oxygen', 'config.json');
	if (existsSync(configPath)) {
		try {
			const fileConfig = JSON.parse(readFileSync(configPath, 'utf-8'));
			return {
				...defaults,
				...fileConfig,
				apiKeys: { ...defaults.apiKeys, ...fileConfig.apiKeys },
				auth: { ...defaults.auth, ...fileConfig.auth },
			};
		} catch {
			console.warn(`Failed to parse ${configPath}, using defaults`);
		}
	}

	return defaults;
}
