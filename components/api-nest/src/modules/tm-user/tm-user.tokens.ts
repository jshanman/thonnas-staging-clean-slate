// @intent Let tm-user own inject tokens so multiple ThonnasEvents/ThonnasLogger bindings can coexist per feature
export const TM_USER_LOGGER_IMPL = Symbol('TM_USER_LOGGER_IMPL');

// @intent Domain outbound events for tm-user (bridge to global ThonnasEvents adapter in UsersModule)
export const TM_USER_EVENTS_IMPL = Symbol('TM_USER_EVENTS_IMPL');

// @intent Metrics slice for tm-user (bridge to global THONNAS_CONTRACTS_METRICS_IMPL in UsersModule)
export const TM_USER_METRICS_IMPL = Symbol('TM_USER_METRICS_IMPL');

// @intent Transactional email slice (bridge to THONNAS_CONTRACTS_EMAIL_IMPL in UsersModule)
export const TM_USER_EMAIL_IMPL = Symbol('TM_USER_EMAIL_IMPL');

// @intent The UserAttributesPort provider of tm-user (strategy identity.attributes.namespaced)
export const TM_USER_ATTRIBUTES_IMPL = Symbol('TM_USER_ATTRIBUTES_IMPL');

