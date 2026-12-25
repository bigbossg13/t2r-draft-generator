// Starts the site.
import { connectTeam } from './board.js?v=__BUILD__';
import { initData } from './data.js?v=__BUILD__';
import { autoLinkDraft } from './draft-link.js?v=__BUILD__';
import { applySlffKey, pollDraft } from './draft.js?v=__BUILD__';
import './drawer.js?v=__BUILD__';
import { renderGenerator, renderRegions } from './generator.js?v=__BUILD__';
import { renderList } from './list-view.js?v=__BUILD__';
import { renderSavedLists } from './lists.js?v=__BUILD__';
import './next-pick.js?v=__BUILD__';
import './picks.js?v=__BUILD__';
import { applyTheme } from './settings.js?v=__BUILD__';
import { activeList } from './store.js?v=__BUILD__';
import './table.js?v=__BUILD__';
import { syncCopyOpts } from './transfer.js?v=__BUILD__';

applySlffKey();

applyTheme();

renderGenerator();

renderRegions();

syncCopyOpts();

renderSavedLists();

renderList();

initData();

connectTeam();

pollDraft(true);

autoLinkDraft(activeList());
