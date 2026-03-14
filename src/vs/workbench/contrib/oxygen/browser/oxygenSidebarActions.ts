/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

import { KeyCode, KeyMod } from '../../../../base/common/keyCodes.js';
import * as nls from '../../../../nls.js';
import { Action2, registerAction2 } from '../../../../platform/actions/common/actions.js';
import { ServicesAccessor } from '../../../../platform/instantiation/common/instantiation.js';
import { KeybindingWeight } from '../../../../platform/keybinding/common/keybindingsRegistry.js';
import { IViewsService } from '../../../services/views/common/viewsService.js';
import { OXYGEN_SIDEBAR_VIEW_ID, OXYGEN_OPEN_SIDEBAR_ACTION_ID } from '../common/oxygenConstants.js';

registerAction2(class OpenOxygenSidebarAction extends Action2 {
	constructor() {
		super({
			id: OXYGEN_OPEN_SIDEBAR_ACTION_ID,
			title: nls.localize2('openOxygen', 'Open Oxygen Coding Agent'),
			keybinding: {
				weight: KeybindingWeight.WorkbenchContrib,
				primary: KeyMod.CtrlCmd | KeyCode.KeyL,
			},
			f1: true,
		});
	}

	async run(accessor: ServicesAccessor): Promise<void> {
		const viewsService = accessor.get(IViewsService);
		await viewsService.openView(OXYGEN_SIDEBAR_VIEW_ID, true);
	}
});
