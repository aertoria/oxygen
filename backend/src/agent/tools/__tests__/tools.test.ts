/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Aertoria. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { mkdtemp, writeFile, readFile, mkdir, rm } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';

import { ReadTool } from '../readTool.js';
import { WriteTool } from '../writeTool.js';
import { EditTool } from '../editTool.js';
import { BashTool } from '../bashTool.js';
import { GlobTool } from '../globTool.js';
import { GrepTool } from '../grepTool.js';
import { ToolDispatcher } from '../dispatcher.js';
import { ToolExecutionContext } from '../types.js';

// ─── Test Harness ───────────────────────────────────────────────────────────────

let workspacePath: string;
let ctx: ToolExecutionContext;

async function setup(): Promise<void> {
	workspacePath = await mkdtemp(join(tmpdir(), 'oxygen-test-'));
	ctx = { workspacePath, toolCallId: 'test-001' };

	// Create test files
	await mkdir(join(workspacePath, 'src'), { recursive: true });
	await writeFile(join(workspacePath, 'src', 'hello.ts'), [
		'function greet(name: string): string {',
		'  return `Hello, ${name}!`;',
		'}',
		'',
		'export default greet;',
		'',
	].join('\n'));
	await writeFile(join(workspacePath, 'README.md'), '# Test Project\n\nThis is a test.\n');
	await writeFile(join(workspacePath, 'package.json'), '{ "name": "test" }\n');
}

async function teardown(): Promise<void> {
	try {
		await rm(workspacePath, { recursive: true, force: true });
	} catch { /* ignore */ }
}

function assert(condition: boolean, message: string): void {
	if (!condition) {
		throw new Error(`ASSERTION FAILED: ${message}`);
	}
}

// ─── Tests ──────────────────────────────────────────────────────────────────────

async function testReadTool(): Promise<void> {
	const tool = new ReadTool();

	// Basic read
	const result = await tool.execute({ file_path: 'src/hello.ts' }, ctx);
	assert(!result.isError, 'Read should succeed');
	assert(result.output.includes('function greet'), 'Should contain file content');
	assert(result.output.includes('1\t'), 'Should have line numbers');

	// Read with offset and limit
	const partial = await tool.execute({ file_path: 'src/hello.ts', offset: 2, limit: 2 }, ctx);
	assert(!partial.isError, 'Partial read should succeed');
	assert(partial.output.includes('2\t'), 'Should start at line 2');
	assert(!partial.output.includes('1\t'), 'Should not include line 1');

	// Read nonexistent file
	const missing = await tool.execute({ file_path: 'nonexistent.ts' }, ctx);
	assert(missing.isError, 'Reading missing file should error');

	// Path traversal blocked
	const escape = await tool.execute({ file_path: '../../etc/passwd' }, ctx);
	assert(escape.isError, 'Path traversal should be blocked');

	console.log('  ✓ ReadTool');
}

async function testWriteTool(): Promise<void> {
	const tool = new WriteTool();

	// Write new file
	const result = await tool.execute({
		file_path: 'src/new-file.ts',
		content: 'export const x = 42;\n',
	}, ctx);
	assert(!result.isError, 'Write should succeed');

	const content = await readFile(join(workspacePath, 'src', 'new-file.ts'), 'utf-8');
	assert(content === 'export const x = 42;\n', 'File content should match');

	// Write to nested path (auto-create dirs)
	const nested = await tool.execute({
		file_path: 'deep/nested/dir/file.txt',
		content: 'hello\n',
	}, ctx);
	assert(!nested.isError, 'Nested write should succeed');

	// Path traversal blocked
	const escape = await tool.execute({
		file_path: '../../tmp/evil.txt',
		content: 'bad',
	}, ctx);
	assert(escape.isError, 'Path traversal should be blocked');

	console.log('  ✓ WriteTool');
}

async function testEditTool(): Promise<void> {
	const tool = new EditTool();

	// Basic edit
	const result = await tool.execute({
		file_path: 'src/hello.ts',
		old_string: 'Hello, ${name}!',
		new_string: 'Hey there, ${name}!',
	}, ctx);
	assert(!result.isError, 'Edit should succeed');
	assert(result.output.includes('---'), 'Should return a diff');
	assert(result.output.includes('+'), 'Should have added lines');

	const content = await readFile(join(workspacePath, 'src', 'hello.ts'), 'utf-8');
	assert(content.includes('Hey there'), 'File should be modified');

	// Edit with non-unique match
	await writeFile(join(workspacePath, 'dup.txt'), 'aaa\naaa\naaa\n');
	const dupResult = await tool.execute({
		file_path: 'dup.txt',
		old_string: 'aaa',
		new_string: 'bbb',
	}, ctx);
	assert(dupResult.isError, 'Non-unique match should error');
	assert(dupResult.output.includes('3 times'), 'Should mention occurrence count');

	// Edit with no match
	const noMatch = await tool.execute({
		file_path: 'src/hello.ts',
		old_string: 'this does not exist',
		new_string: 'replacement',
	}, ctx);
	assert(noMatch.isError, 'No match should error');

	console.log('  ✓ EditTool');
}

async function testBashTool(): Promise<void> {
	const tool = new BashTool();

	// Simple command
	const result = await tool.execute({ command: 'echo "hello world"' }, ctx);
	assert(!result.isError, 'Echo should succeed');
	assert(result.output.includes('hello world'), 'Should contain output');
	assert(result.output.includes('exit code: 0'), 'Should show exit code');

	// Command with failure
	const fail = await tool.execute({ command: 'ls /nonexistent_path_xyz' }, ctx);
	assert(fail.isError, 'Bad ls should fail');

	// Command runs in workspace directory
	const pwd = await tool.execute({ command: 'pwd' }, ctx);
	assert(!pwd.isError, 'pwd should succeed');
	assert(pwd.output.includes(workspacePath), 'Should run in workspace');

	console.log('  ✓ BashTool');
}

async function testGlobTool(): Promise<void> {
	const tool = new GlobTool();

	// Find TypeScript files
	const result = await tool.execute({ pattern: '*.ts' }, ctx);
	assert(!result.isError, 'Glob should succeed');
	assert(result.output.includes('hello.ts'), 'Should find hello.ts');

	// Find by extension
	const md = await tool.execute({ pattern: '*.md' }, ctx);
	assert(!md.isError, 'Glob should succeed');
	assert(md.output.includes('README.md'), 'Should find README.md');

	// No matches
	const none = await tool.execute({ pattern: '*.xyz' }, ctx);
	assert(!none.isError, 'No-match glob should not error');
	assert(none.output.includes('No files matched'), 'Should indicate no matches');

	console.log('  ✓ GlobTool');
}

async function testGrepTool(): Promise<void> {
	const tool = new GrepTool();

	// Search for function
	const result = await tool.execute({ pattern: 'function greet' }, ctx);
	assert(!result.isError, 'Grep should succeed');
	// Note: hello.ts was edited by testEditTool, but it still has 'function greet'
	assert(result.output.includes('hello.ts'), 'Should find in hello.ts');

	// Search with extension filter
	const mdOnly = await tool.execute({ pattern: 'Test', include: 'md' }, ctx);
	assert(!mdOnly.isError, 'Grep with filter should succeed');
	assert(mdOnly.output.includes('README.md'), 'Should find in README.md');

	// No matches
	const none = await tool.execute({ pattern: 'zzz_nonexistent_pattern_zzz' }, ctx);
	assert(!none.isError, 'No-match grep should not error');
	assert(none.output.includes('No matches'), 'Should indicate no matches');

	console.log('  ✓ GrepTool');
}

async function testDispatcher(): Promise<void> {
	const dispatcher = new ToolDispatcher();

	// List tools
	const names = dispatcher.listToolNames();
	assert(names.includes('Read'), 'Should have Read');
	assert(names.includes('Write'), 'Should have Write');
	assert(names.includes('Edit'), 'Should have Edit');
	assert(names.includes('Bash'), 'Should have Bash');
	assert(names.includes('Glob'), 'Should have Glob');
	assert(names.includes('Grep'), 'Should have Grep');

	// Definitions
	const defs = dispatcher.getDefinitions();
	assert(defs.length === 6, 'Should have 6 tool definitions');

	// Permission checks
	assert(!dispatcher.requiresApproval('Read'), 'Read should not need approval');
	assert(!dispatcher.requiresApproval('Glob'), 'Glob should not need approval');
	assert(!dispatcher.requiresApproval('Grep'), 'Grep should not need approval');
	assert(dispatcher.requiresApproval('Write'), 'Write should need approval');
	assert(dispatcher.requiresApproval('Edit'), 'Edit should need approval');
	assert(dispatcher.requiresApproval('Bash'), 'Bash should need approval');

	// Execute through dispatcher
	const result = await dispatcher.execute('Read', { file_path: 'README.md' }, ctx);
	assert(!result.isError, 'Dispatcher Read should succeed');

	// Unknown tool
	const unknown = await dispatcher.execute('UnknownTool', {}, ctx);
	assert(unknown.isError, 'Unknown tool should error');

	console.log('  ✓ ToolDispatcher');
}

// ─── Test: Checkpoint Manager ───────────────────────────────────────────────────

async function testCheckpointManager(): Promise<void> {
	const { CheckpointManager } = await import('../../checkpoint.js');
	const mgr = new CheckpointManager();
	const sessionId = 'test-session';

	const filePath = join(workspacePath, 'src', 'hello.ts');
	const original = await readFile(filePath, 'utf-8');

	// Snapshot
	await mgr.snapshot(sessionId, filePath);

	// Modify the file
	await writeFile(filePath, 'MODIFIED CONTENT');

	// Verify modification
	const modified = await readFile(filePath, 'utf-8');
	assert(modified === 'MODIFIED CONTENT', 'File should be modified');

	// Rollback
	const restored = await mgr.rollback(sessionId);
	assert(restored.length > 0, 'Should restore at least one file');

	const afterRollback = await readFile(filePath, 'utf-8');
	assert(afterRollback === original, 'File should be restored to original');

	console.log('  ✓ CheckpointManager');
}

// ─── Test: Context Builder ──────────────────────────────────────────────────────

async function testContextBuilder(): Promise<void> {
	const { ContextBuilder } = await import('../../context.js');
	const builder = new ContextBuilder();

	// System prompt
	const prompt = await builder.buildSystemPrompt(workspacePath, {
		activeFile: 'src/hello.ts',
		gitBranch: 'main',
	});
	assert(prompt.includes('Oxygen'), 'Should mention Oxygen');
	assert(prompt.includes('src/hello.ts'), 'Should include active file');
	assert(prompt.includes('main'), 'Should include git branch');

	// Tool formatting for Anthropic
	const dispatcher = new ToolDispatcher();
	const anthropicTools = builder.formatToolsForProvider(dispatcher.getDefinitions(), 'anthropic');
	assert(Array.isArray(anthropicTools), 'Should return array');
	assert(anthropicTools.length === 6, 'Should have 6 tools');
	const firstTool = anthropicTools[0] as Record<string, unknown>;
	assert(Object.prototype.hasOwnProperty.call(firstTool, 'input_schema'), 'Anthropic format should have input_schema');

	// Tool formatting for OpenAI
	const openaiTools = builder.formatToolsForProvider(dispatcher.getDefinitions(), 'openai');
	const firstOAI = openaiTools[0] as Record<string, unknown>;
	assert(Object.prototype.hasOwnProperty.call(firstOAI, 'function'), 'OpenAI format should have function');

	// Compaction (no-op when under limit)
	const messages = [
		{ role: 'user' as const, content: 'hello' },
		{ role: 'assistant' as const, content: 'hi there' },
	];
	const compacted = builder.compactHistory(messages);
	assert(compacted.length === 2, 'Should not compact short history');

	console.log('  ✓ ContextBuilder');
}

// ─── Test: Session Manager ──────────────────────────────────────────────────────

async function testSessionManager(): Promise<void> {
	const { SessionManager } = await import('../../session.js');
	const mgr = new SessionManager();

	// Create
	const session = mgr.create(workspacePath);
	assert(session.id.length > 0, 'Should have UUID');
	assert(session.workspacePath === workspacePath, 'Should have workspace path');
	assert(session.messages.length === 0, 'Should start empty');

	// Get
	const fetched = mgr.get(session.id);
	assert(fetched === session, 'Should return same session');

	// Add message
	mgr.addMessage(session.id, { role: 'user', content: 'hello' });
	assert(session.messages.length === 1, 'Should have 1 message');

	// Save and load
	await mgr.save(session.id);
	mgr.unload(session.id);
	assert(mgr.get(session.id) === undefined, 'Should be unloaded');

	const loaded = await mgr.load(session.id);
	assert(loaded !== undefined, 'Should load from disk');
	assert(loaded!.messages.length === 1, 'Should preserve messages');

	// Cancel
	mgr.cancel(loaded!.id);
	assert(loaded!.cancelled, 'Should be cancelled');

	console.log('  ✓ SessionManager');
}

// ─── Run All Tests ──────────────────────────────────────────────────────────────

async function main(): Promise<void> {
	console.log('\n🧪 Oxygen Agent — Integration Tests\n');

	await setup();

	try {
		await testReadTool();
		await testWriteTool();
		await testEditTool();
		await testBashTool();
		await testGlobTool();
		await testGrepTool();
		await testDispatcher();
		await testCheckpointManager();
		await testContextBuilder();
		await testSessionManager();

		console.log('\n✅ All tests passed!\n');
	} catch (err) {
		console.error('\n❌ Test failed:', err);
		process.exit(1);
	} finally {
		await teardown();
	}
}

main();
