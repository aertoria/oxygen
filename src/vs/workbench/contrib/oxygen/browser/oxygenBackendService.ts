/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { CancellationToken } from '../../../../base/common/cancellation.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { IOxygenService, OxygenChatMessage, OxygenRequestOptions, OxygenStreamChunk } from '../common/oxygenService.js';
import { OXYGEN_BACKEND_DEFAULT_URL } from '../common/oxygenConstants.js';
import { IWorkspaceContextService } from '../../../../platform/workspace/common/workspace.js';
import { IFileService, IFileStat } from '../../../../platform/files/common/files.js';
import { IEditorService } from '../../../services/editor/common/editorService.js';
import { URI } from '../../../../base/common/uri.js';
import { ITextModel } from '../../../../editor/common/model.js';
import { ICodeEditor } from '../../../../editor/browser/editorBrowser.js';

export class OxygenBackendService implements IOxygenService {
	readonly _serviceBrand: undefined;

	private static readonly FILE_TREE_MAX_DEPTH = 4;
	private static readonly FILE_TREE_MAX_FILES = 200;
	private static readonly ACTIVE_FILE_MAX_LINES = 300;

	private static readonly IGNORED_DIRS = new Set([
		'node_modules', '.git', 'dist', 'out', 'build', '.next', '.cache',
		'__pycache__', '.venv', 'venv', 'coverage', '.nyc_output',
	]);

	private static readonly FILE_TREE_MAX_DEPTH = 4;
	private static readonly FILE_TREE_MAX_FILES = 200;
	private static readonly ACTIVE_FILE_MAX_LINES = 300;

	private static readonly IGNORED_DIRS = new Set([
		'node_modules', '.git', 'dist', 'out', 'build', '.next', '.cache',
		'__pycache__', '.venv', 'venv', 'coverage', '.nyc_output',
	]);

	constructor(
		@IConfigurationService private readonly configService: IConfigurationService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
		@IFileService private readonly fileService: IFileService,
		@IEditorService private readonly editorService: IEditorService,
		@IWorkspaceContextService private readonly workspaceContextService: IWorkspaceContextService,
		@IFileService private readonly fileService: IFileService,
		@IEditorService private readonly editorService: IEditorService,
	) { }

	private get backendUrl(): string {
		return this.configService.getValue<string>('oxygen.backend.url') || OXYGEN_BACKEND_DEFAULT_URL;
	}

	private get provider(): string {
		return this.configService.getValue<string>('oxygen.provider') || 'google';
	}

	private get model(): string {
		return this.configService.getValue<string>('oxygen.model') || 'gemini-2.5-pro';
	}

	private getProvider(options?: OxygenRequestOptions): string {
		return options?.provider || this.provider;
	}

	private getModel(options?: OxygenRequestOptions): string {
		return options?.model || this.model;
	}

	private getApiKey(provider: string): string {
		return this.configService.getValue<string>(`oxygen.apiKeys.${provider}`) || '';
	}

	// --- Workspace context gathering ---

	private async buildFileTree(uri: URI, depth: number, counter: { count: number }): Promise<string> {
		if (depth > OxygenBackendService.FILE_TREE_MAX_DEPTH || counter.count >= OxygenBackendService.FILE_TREE_MAX_FILES) {
			return '';
		}

		let stat: IFileStat;
		try {
			stat = await this.fileService.resolve(uri);
		} catch {
			return '';
		}

		if (!stat.isDirectory || !stat.children) {
			return '';
		}

		const indent = '  '.repeat(depth);
		const lines: string[] = [];

		const sorted = [...stat.children].sort((a, b) => {
			if (a.isDirectory !== b.isDirectory) { return a.isDirectory ? -1 : 1; }
			return a.name.localeCompare(b.name);
		});

		for (const child of sorted) {
			if (counter.count >= OxygenBackendService.FILE_TREE_MAX_FILES) { break; }

			if (child.isDirectory) {
				if (OxygenBackendService.IGNORED_DIRS.has(child.name)) { continue; }
				lines.push(`${indent}${child.name}/`);
				counter.count++;
				const subtree = await this.buildFileTree(child.resource, depth + 1, counter);
				if (subtree) { lines.push(subtree); }
			} else {
				lines.push(`${indent}${child.name}`);
				counter.count++;
			}
		}

		return lines.join('\n');
	}

	private getActiveEditorContent(): { path: string; language: string; content: string } | undefined {
		const control = this.editorService.activeTextEditorControl;
		if (!control) { return undefined; }

		let model: ITextModel | null = null;
		if (typeof (control as ICodeEditor).getModel === 'function') {
			model = (control as ICodeEditor).getModel();
		}

		if (!model) { return undefined; }

		const uri = model.uri;
		const language = model.getLanguageId();
		const lineCount = model.getLineCount();
		let content: string;

		if (lineCount > OxygenBackendService.ACTIVE_FILE_MAX_LINES) {
			content = model.getValueInRange({
				startLineNumber: 1,
				startColumn: 1,
				endLineNumber: OxygenBackendService.ACTIVE_FILE_MAX_LINES,
				endColumn: model.getLineMaxColumn(OxygenBackendService.ACTIVE_FILE_MAX_LINES),
			});
			content += `\n... (${lineCount - OxygenBackendService.ACTIVE_FILE_MAX_LINES} more lines)`;
		} else {
			content = model.getValue();
		}

		return { path: uri.fsPath, language, content };
	}

	private getOpenEditorPaths(): string[] {
		const paths: string[] = [];
		for (const editor of this.editorService.editors) {
			const resource = editor.resource;
			if (resource) {
				paths.push(resource.fsPath);
			}
		}
		return paths;
	}

	private async buildSystemPrompt(): Promise<string> {
		const sections: string[] = [];

		sections.push(
			'You are Oxygen Coding Agent, an AI coding assistant embedded in VS Code.',
			'You have access to the user\'s workspace. Use the context below to give accurate, codebase-aware answers.',
			'When referencing files, use their full paths. When suggesting edits, show the exact file and line numbers.',
		);

		// Workspace folders
		const workspace = this.workspaceContextService.getWorkspace();
		if (workspace.folders.length > 0) {
			const folderPaths = workspace.folders.map(f => f.uri.fsPath);
			sections.push(`\n## Workspace Roots\n${folderPaths.join('\n')}`);

			// File tree for each workspace root
			const treeParts: string[] = [];
			for (const folder of workspace.folders) {
				const counter = { count: 0 };
				const tree = await this.buildFileTree(folder.uri, 0, counter);
				if (tree) {
					treeParts.push(`${folder.name}/\n${tree}`);
				}
			}
			if (treeParts.length > 0) {
				sections.push(`\n## File Tree\n\`\`\`\n${treeParts.join('\n\n')}\n\`\`\``);
			}
		}

		// Open editor tabs
		const openPaths = this.getOpenEditorPaths();
		if (openPaths.length > 0) {
			sections.push(`\n## Open Editor Tabs\n${openPaths.join('\n')}`);
		}

		// Active editor content
		const activeEditor = this.getActiveEditorContent();
		if (activeEditor) {
			sections.push(
				`\n## Currently Active File\nPath: ${activeEditor.path}\nLanguage: ${activeEditor.language}\n\`\`\`${activeEditor.language}\n${activeEditor.content}\n\`\`\``
			);
		}

		return sections.join('\n');
	}

	// --- API communication ---

	async *sendMessage(message: string, history: OxygenChatMessage[], token: CancellationToken, options?: OxygenRequestOptions): AsyncIterable<OxygenStreamChunk> {
		const messages = [
			...history,
			{ role: 'user' as const, content: message },
		];
		const provider = this.getProvider(options);
		const model = this.getModel(options);

		let systemPrompt: string;
		try {
			systemPrompt = await this.buildSystemPrompt();
		} catch {
			systemPrompt = 'You are Oxygen Coding Agent, an AI coding assistant.';
		}
		const provider = this.getProvider(options);
		const model = this.getModel(options);

		let systemPrompt: string;
		try {
			systemPrompt = await this.buildSystemPrompt();
		} catch {
			systemPrompt = 'You are Oxygen Coding Agent, an AI coding assistant.';
		}

		const abortController = new AbortController();
		token.onCancellationRequested(() => abortController.abort());

		// Resolve workspace path for agent mode
		const workspace = this.workspaceContextService.getWorkspace();
		const workspacePath = workspace.folders.length > 0 ? workspace.folders[0].uri.fsPath : '';

		// Resolve workspace path for agent mode
		const workspace = this.workspaceContextService.getWorkspace();
		const workspacePath = workspace.folders.length > 0 ? workspace.folders[0].uri.fsPath : '';

		let response: Response;
		try {
			// Use agent SSE endpoint when workspace is available (enables tool execution)
			const endpoint = workspacePath ? '/v1/agent/sse' : '/v1/chat';
			response = await fetch(`${this.backendUrl}${endpoint}`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(this.getApiKey(provider) ? { 'X-Oxygen-Provider-Key': this.getApiKey(provider) } : {}),
				},
				body: JSON.stringify({
					messages,
					provider,
					model,
					systemPrompt,
					...(workspacePath ? { workspacePath } : {}),
				}),
				signal: abortController.signal,
			});
		} catch (err) {
			yield { type: 'error', content: `Failed to connect to Oxygen backend at ${this.backendUrl}. Is the backend running?` };
			return;
		}

		if (!response.ok) {
			yield { type: 'error', content: `Backend returned ${response.status}: ${response.statusText}` };
			return;
		}

		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let buffer = '';

		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) { break; }

				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split('\n');
				buffer = lines.pop() || '';

				for (const line of lines) {
					if (token.isCancellationRequested) { return; }
					if (line.startsWith('data: ')) {
						const data = line.slice(6).trim();
						if (data === '[DONE]') { return; }
						try {
							yield JSON.parse(data) as OxygenStreamChunk;
						} catch {
							// skip malformed chunks
						}
					}
				}
			}
		} finally {
			reader.releaseLock();
		}
	}

	async *getCompletions(prefix: string, suffix: string, language: string, token: CancellationToken, options?: OxygenRequestOptions): AsyncIterable<string> {
		const abortController = new AbortController();
		token.onCancellationRequested(() => abortController.abort());
		const provider = this.getProvider(options);
		const model = this.getModel(options);
		const provider = this.getProvider(options);
		const model = this.getModel(options);

		let response: Response;
		try {
			response = await fetch(`${this.backendUrl}/v1/completions`, {
				method: 'POST',
				headers: {
					'Content-Type': 'application/json',
					...(this.getApiKey(provider) ? { 'X-Oxygen-Provider-Key': this.getApiKey(provider) } : {}),
				},
				body: JSON.stringify({
					prefix,
					suffix,
					language,
					provider,
					model,
				}),
				signal: abortController.signal,
			});
		} catch {
			return;
		}

		if (!response.ok) { return; }

		const reader = response.body!.getReader();
		const decoder = new TextDecoder();
		let buffer = '';

		try {
			while (true) {
				const { done, value } = await reader.read();
				if (done) { break; }

				buffer += decoder.decode(value, { stream: true });
				const lines = buffer.split('\n');
				buffer = lines.pop() || '';

				for (const line of lines) {
					if (token.isCancellationRequested) { return; }
					if (line.startsWith('data: ')) {
						const data = line.slice(6).trim();
						if (data === '[DONE]') { return; }
						try {
							const parsed = JSON.parse(data);
							if (parsed.text) {
								yield parsed.text;
							}
						} catch {
							// skip malformed
						}
					}
				}
			}
		} finally {
			reader.releaseLock();
		}
	}
}
