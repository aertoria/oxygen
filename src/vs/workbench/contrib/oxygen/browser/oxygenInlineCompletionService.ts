/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { Disposable } from '../../../../base/common/lifecycle.js';
import { IConfigurationService } from '../../../../platform/configuration/common/configuration.js';
import { ILanguageFeaturesService } from '../../../../editor/common/services/languageFeatures.js';
import { InlineCompletionsProvider, InlineCompletions, InlineCompletionContext, InlineCompletionTriggerKind, InlineCompletionsDisposeReason } from '../../../../editor/common/languages.js';
import { ITextModel } from '../../../../editor/common/model.js';
import { Position } from '../../../../editor/common/core/position.js';
import { Range } from '../../../../editor/common/core/range.js';
import { CancellationToken } from '../../../../base/common/cancellation.js';
import { registerWorkbenchContribution2, WorkbenchPhase } from '../../../common/contributions.js';
import { IOxygenService } from '../common/oxygenService.js';

class OxygenInlineCompletionProvider implements InlineCompletionsProvider {

	constructor(
		private readonly oxygenService: IOxygenService,
	) { }

	async provideInlineCompletions(
		model: ITextModel,
		position: Position,
		context: InlineCompletionContext,
		token: CancellationToken,
	): Promise<InlineCompletions> {
		// Only trigger on automatic or explicit requests
		if (context.triggerKind !== InlineCompletionTriggerKind.Automatic && context.triggerKind !== InlineCompletionTriggerKind.Explicit) {
			return { items: [] };
		}

		const lineCount = model.getLineCount();
		const currentLine = position.lineNumber;

		// Extract prefix (up to 25 lines before cursor)
		const prefixStartLine = Math.max(1, currentLine - 25);
		const prefix = model.getValueInRange(new Range(
			prefixStartLine, 1,
			currentLine, position.column,
		));

		// Extract suffix (up to 25 lines after cursor)
		const suffixEndLine = Math.min(lineCount, currentLine + 25);
		const suffix = model.getValueInRange(new Range(
			currentLine, position.column,
			suffixEndLine, model.getLineMaxColumn(suffixEndLine),
		));

		if (!prefix.trim()) {
			return { items: [] };
		}

		const language = model.getLanguageId();

		// Collect completion text from streaming
		let completionText = '';
		try {
			for await (const chunk of this.oxygenService.getCompletions(prefix, suffix, language, token)) {
				if (token.isCancellationRequested) { break; }
				completionText += chunk;
			}
		} catch {
			return { items: [] };
		}

		// Post-process: trim at double newline
		const doubleNewline = completionText.indexOf('\n\n');
		if (doubleNewline !== -1) {
			completionText = completionText.substring(0, doubleNewline);
		}

		completionText = completionText.trimEnd();

		if (!completionText) {
			return { items: [] };
		}

		return {
			items: [{
				insertText: completionText,
				range: new Range(
					position.lineNumber, position.column,
					position.lineNumber, position.column,
				),
			}],
		};
	}

	disposeInlineCompletions(_completions: InlineCompletions, _reason: InlineCompletionsDisposeReason): void {
		// no-op
	}
}

class OxygenInlineCompletionService extends Disposable {
	static readonly ID = 'oxygen.inlineCompletionService';

	constructor(
		@ILanguageFeaturesService languageFeaturesService: ILanguageFeaturesService,
		@IOxygenService oxygenService: IOxygenService,
		@IConfigurationService configService: IConfigurationService,
	) {
		super();

		const enabled = configService.getValue<boolean>('oxygen.completions.enabled');
		if (enabled !== false) {
			this._register(
				languageFeaturesService.inlineCompletionsProvider.register(
					{ pattern: '**' },
					new OxygenInlineCompletionProvider(oxygenService),
				)
			);
		}
	}
}

registerWorkbenchContribution2(
	OxygenInlineCompletionService.ID,
	OxygenInlineCompletionService,
	WorkbenchPhase.Eventually,
);
