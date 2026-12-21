# API-Nest/TM-User: Requirements Review Checklist

Review the feature.md for user management module considerations.

## User Data Model (CRITICAL)

- [ ] User entity fields documented
- [ ] Required vs optional fields specified
- [ ] User roles/permissions defined
- [ ] User state transitions documented

**Flag as CRITICAL if:**
- User features lack data model
- No role/permission structure

## CRUD Operations (CRITICAL)

- [ ] Create user requirements specified
- [ ] Read user requirements (profile, admin)
- [ ] Update user requirements documented
- [ ] Delete/deactivate user requirements

**Flag as CRITICAL if:**
- User operations not specified
- No soft delete consideration

## Authorization (IMPORTANT)

- [ ] Owner-only access requirements
- [ ] Admin-only access requirements
- [ ] Field-level access control needs
- [ ] User impersonation requirements (if any)

**Flag as IMPORTANT if:**
- Access control not specified
- Admin features lack authorization

## Event Publishing (IMPORTANT)

- [ ] User created event requirements
- [ ] User updated event requirements
- [ ] User deleted event requirements
- [ ] Event consumers identified

**Flag as IMPORTANT if:**
- No event publishing for user changes
- Downstream dependencies not considered

## Validation (NICE-TO-HAVE)

- [ ] Email validation requirements
- [ ] Profile field validation
- [ ] Unique constraint handling

**Flag as NICE-TO-HAVE if:**
- Validation could be more specific

