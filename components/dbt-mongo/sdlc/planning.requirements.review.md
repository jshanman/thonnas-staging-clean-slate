# DBT-Mongo: Requirements Review Checklist

Review the feature.md for MongoDB database considerations.

## Document Schema (CRITICAL)

- [ ] Document structure defined
- [ ] Embedded vs referenced documents decision documented
- [ ] Array fields sized appropriately
- [ ] Schema validation requirements specified

**Flag as CRITICAL if:**
- Data features lack document schema
- Embedding vs referencing not considered for related data

## Query Patterns (CRITICAL)

- [ ] Expected query patterns documented
- [ ] Index requirements identified
- [ ] Aggregation pipeline needs considered
- [ ] Text search requirements specified

**Flag as CRITICAL if:**
- Features lack query pattern analysis
- No indexes for frequent queries

## Data Modeling (IMPORTANT)

- [ ] Denormalization strategy documented
- [ ] Data duplication justified
- [ ] Update patterns considered (atomic updates)
- [ ] Document growth patterns analyzed

**Flag as IMPORTANT if:**
- Complex relationships lack modeling strategy
- Growing documents not addressed

## Performance (IMPORTANT)

- [ ] Pagination strategy defined
- [ ] Cursor vs skip+limit considered
- [ ] Projection requirements for large documents
- [ ] Sharding considerations for scale

**Flag as IMPORTANT if:**
- Large collection features lack performance strategy
- No pagination for list operations

## Data Consistency (IMPORTANT)

- [ ] Consistency requirements documented
- [ ] Transaction needs identified
- [ ] Write concern levels specified

**Flag as IMPORTANT if:**
- Critical data lacks consistency requirements
- Multi-document operations lack transaction consideration

## Migration Strategy (NICE-TO-HAVE)

- [ ] Schema evolution approach
- [ ] Backward compatibility considerations
- [ ] Data migration for existing documents

**Flag as NICE-TO-HAVE if:**
- Schema changes lack migration approach

