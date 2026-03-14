/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import 'dotenv/config';
import Fastify from 'fastify';
import cors from '@fastify/cors';
import { loadConfig } from './config.js';
import { ProviderRegistry } from './providers/registry.js';
import { healthRoutes } from './routes/health.js';
import { chatRoutes } from './routes/chat.js';
import { completionRoutes } from './routes/completions.js';
import { registerAuthMiddleware } from './middleware/auth.js';
import { agentRoute } from './routes/agent.js';
import { agentSseRoute } from './routes/agentSse.js';

async function main() {
	const config = loadConfig();
	const app = Fastify({ logger: true });

	// CORS — allow requests from the Electron renderer
	await app.register(cors, {
		origin: '*',
		allowedHeaders: ['Content-Type', 'Authorization', 'X-Oxygen-Provider-Key'],
		methods: ['GET', 'POST', 'OPTIONS'],
	});

	// Auth middleware (optional)
	if (config.auth.enabled && config.auth.secret) {
		registerAuthMiddleware(app, config.auth.secret);
	}

	// Provider registry
	const registry = new ProviderRegistry(config);

	// Routes
	await healthRoutes(app, registry);
	await chatRoutes(app, registry, config.defaultProvider, config.defaultModel);
	await completionRoutes(app, registry, config.defaultProvider, config.defaultModel);
	await agentRoute(app, config);
	await agentSseRoute(app, registry, config.defaultProvider, config.defaultModel);

	// Start
	try {
		await app.listen({ port: config.port, host: config.host });
		console.log(`\n  Oxygen Backend Service`);
		console.log(`  ----------------------`);
		console.log(`  Listening: http://${config.host}:${config.port}`);
		console.log(`  Providers: ${registry.list().join(', ') || 'none (set API keys)'}`);
		console.log(`  Default:   ${config.defaultProvider} / ${config.defaultModel}`);
		console.log(`  Agent WS:  ws://${config.host}:${config.port}/v1/agent`);
		console.log(`  Agent SSE: http://${config.host}:${config.port}/v1/agent/sse`);
		console.log('');
	} catch (err) {
		app.log.error(err);
		process.exit(1);
	}
}

main();
