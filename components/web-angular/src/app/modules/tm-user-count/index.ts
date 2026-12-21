import './bootstrap/tm-user-count.bootstrap';
/**
 * UserCount Module - Hybrid FSD Structure
 * 
 * Provides user count tracking and display functionality via MQTT integration.
 * 
 * Structure:
 * - entities/user-count/ - User count data and service
 * - widgets/user-count-widget/ - Display widget
 */

// Entity: User Count
export { UserCountService } from './entities/user-count/api/user-count.service';
export type { UserCountEvent, UserCountState } from './entities/user-count/model/user-count.types';

// Widget: User Count Display
export { UserCountComponent } from './widgets/user-count-widget/user-count.component';
export { UserCountDemoComponent } from './example-ui/user-count-demo/user-count-demo.component';
export { TM_USER_COUNT_CATALOG_ENTRY } from './example-ui/tm-user-count.example-ui';
export { TM_USER_COUNT_ROUTES } from './tm-user-count.routes';



