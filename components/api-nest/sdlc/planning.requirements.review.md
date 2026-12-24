# API-Nest: Requirements Review Checklist

Review the feature.md for NestJS backend API considerations.

## REST API Design (CRITICAL)

- [ ] All API endpoints follow REST naming conventions
- [ ] HTTP methods (GET, POST, PUT, DELETE) used appropriately
- [ ] Resource naming is noun-based (not verb-based)
- [ ] Pagination requirements specified for list endpoints

**Flag as CRITICAL if:**
- API design violates REST principles
- No pagination for endpoints returning collections

## Authentication & Authorization (CRITICAL)

- [ ] Auth requirements clearly specified (public/authenticated/admin)
- [ ] Role-based access control needs identified
- [ ] JWT/session requirements documented

**Flag as CRITICAL if:**
- Auth level not specified for user-facing features
- Admin-only features lack authorization requirements

## Data Validation (IMPORTANT)

- [ ] Input validation requirements specified
- [ ] Required vs optional fields documented
- [ ] Data format constraints defined (email, date, etc.)

**Flag as IMPORTANT if:**
- User input features lack validation requirements
- Data constraints not specified

## Error Handling (IMPORTANT)

- [ ] Error scenarios identified
- [ ] Error response format consistent with API standards
- [ ] Client-friendly error messages considered

**Flag as IMPORTANT if:**
- Error cases not documented
- No error handling strategy

## Database Integration (IMPORTANT)

- [ ] Entity relationships documented
- [ ] Query performance considerations addressed
- [ ] Transaction requirements identified

**Flag as IMPORTANT if:**
- Complex queries lack performance requirements
- Transaction boundaries unclear

## Module Structure (NICE-TO-HAVE)

- [ ] Feature maps to appropriate NestJS module
- [ ] Service boundaries are clear
- [ ] Dependencies on other modules identified

**Flag as NICE-TO-HAVE if:**
- Module placement could be optimized

