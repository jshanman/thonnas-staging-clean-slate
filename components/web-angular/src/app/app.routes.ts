import './bootstrap/installed-modules';

import { collectModuleRoutes } from './common/services';

// @intent Resolve all shell and module routes through registry bootstrap files.
export const routes = collectModuleRoutes();

