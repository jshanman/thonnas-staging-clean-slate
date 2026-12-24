/**
 * User domain event type constants — re-export catalog ids (module does not own ids).
 */
import { USER_EVENT_TYPES } from '@thonnas/contracts';

export const USER_EVENTS = {
  REGISTERED: USER_EVENT_TYPES.registered,
  EMAIL_VERIFIED: USER_EVENT_TYPES.emailVerified,
  LOGIN: USER_EVENT_TYPES.login,
  LOGOUT: USER_EVENT_TYPES.logout,
  UPDATED: USER_EVENT_TYPES.updated,
  DELETED: USER_EVENT_TYPES.deleted,
  PASSWORD_CHANGED: USER_EVENT_TYPES.passwordChanged,
  ATTRIBUTE_CREATED: USER_EVENT_TYPES.attributeCreated,
  ATTRIBUTE_UPDATED: USER_EVENT_TYPES.attributeUpdated,
  ATTRIBUTE_DELETED: USER_EVENT_TYPES.attributeDeleted,
  ROLE_GRANTED: USER_EVENT_TYPES.roleGranted,
  ROLE_UPDATED: USER_EVENT_TYPES.roleUpdated,
  ROLE_REVOKED: USER_EVENT_TYPES.roleRevoked,
} as const;

export type UserEventType = (typeof USER_EVENTS)[keyof typeof USER_EVENTS];

