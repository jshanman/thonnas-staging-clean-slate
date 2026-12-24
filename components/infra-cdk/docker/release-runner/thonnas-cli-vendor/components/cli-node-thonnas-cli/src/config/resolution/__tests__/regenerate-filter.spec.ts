import {
  parseRegenerateFilters,
  formatFilterHelp,
  getValidGeneratorTypes,
  getValidFilterTypes,
} from '../regenerate-filter';

describe('parseRegenerateFilters', () => {
  describe('basic parsing', () => {
    it('returns empty filterGroups when flags is undefined', () => {
      const result = parseRegenerateFilters(undefined);
      expect(result.filterGroups).toEqual([]);
    });

    it('returns "all" filter when flags is true (boolean)', () => {
      const result = parseRegenerateFilters(true);
      expect(result.filterGroups).toEqual([[{ filterType: 'all', value: '' }]]);
    });

    it('returns empty filterGroups for empty string', () => {
      const result = parseRegenerateFilters('');
      expect(result.filterGroups).toEqual([]);
    });

    it('returns "all" filter for "all" string', () => {
      const result = parseRegenerateFilters('all');
      expect(result.filterGroups).toEqual([[{ filterType: 'all', value: '' }]]);
    });
  });

  describe('help flag', () => {
    it('returns isHelp: true for "help" string', () => {
      const result = parseRegenerateFilters('help');
      expect(result.isHelp).toBe(true);
      expect(result.filterGroups).toEqual([]);
    });
  });

  describe('type: filter', () => {
    it('parses type:script', () => {
      const result = parseRegenerateFilters('type:script');
      expect(result.filterGroups).toEqual([[{ filterType: 'type', value: 'script' }]]);
    });

    it('parses type:randomString', () => {
      const result = parseRegenerateFilters('type:randomString');
      expect(result.filterGroups).toEqual([[{ filterType: 'type', value: 'randomString' }]]);
    });

    it('parses type:uuid', () => {
      const result = parseRegenerateFilters('type:uuid');
      expect(result.filterGroups).toEqual([[{ filterType: 'type', value: 'uuid' }]]);
    });

    it('throws error for invalid generator type', () => {
      expect(() => parseRegenerateFilters('type:invalid')).toThrow(
        'Unknown generator type: "invalid"',
      );
    });
  });

  describe('component: filter', () => {
    it('parses component:api-growthbook', () => {
      const result = parseRegenerateFilters('component:api-growthbook');
      expect(result.filterGroups).toEqual([[{ filterType: 'component', value: 'api-growthbook' }]]);
    });
  });

  describe('key: filter', () => {
    it('parses key:GROWTHBOOK_*', () => {
      const result = parseRegenerateFilters('key:GROWTHBOOK_*');
      expect(result.filterGroups).toEqual([[{ filterType: 'key', value: 'GROWTHBOOK_*' }]]);
    });
  });

  describe('comma-separated filters (AND logic)', () => {
    it('parses multiple filters within one flag as AND group', () => {
      const result = parseRegenerateFilters('type:script,component:api-growthbook');
      expect(result.filterGroups).toEqual([
        [
          { filterType: 'type', value: 'script' },
          { filterType: 'component', value: 'api-growthbook' },
        ],
      ]);
    });

    it('handles whitespace around comma-separated values', () => {
      const result = parseRegenerateFilters('type:script , component:api-growthbook');
      expect(result.filterGroups).toEqual([
        [
          { filterType: 'type', value: 'script' },
          { filterType: 'component', value: 'api-growthbook' },
        ],
      ]);
    });
  });

  describe('array of flags (OR logic)', () => {
    it('parses multiple flags as separate OR groups', () => {
      const result = parseRegenerateFilters(['type:script', 'component:api-growthbook']);
      expect(result.filterGroups).toEqual([
        [{ filterType: 'type', value: 'script' }],
        [{ filterType: 'component', value: 'api-growthbook' }],
      ]);
    });

    it('handles mixed all and type filters', () => {
      const result = parseRegenerateFilters(['all', 'type:script']);
      expect(result.filterGroups).toEqual([
        [{ filterType: 'all', value: '' }],
        [{ filterType: 'type', value: 'script' }],
      ]);
    });
  });

  describe('error handling', () => {
    it('throws error for unknown filter type', () => {
      expect(() => parseRegenerateFilters('unknown:value')).toThrow(
        'Unknown regenerate filter type: "unknown"',
      );
    });

    it('throws error for filter without colon', () => {
      expect(() => parseRegenerateFilters('invalidfilter')).toThrow(
        'Invalid regenerate filter: "invalidfilter"',
      );
    });

    it('throws error for empty filter value', () => {
      expect(() => parseRegenerateFilters('type:')).toThrow('Filter "type" requires a value');
    });

    it('error message suggests --regenerate help', () => {
      expect(() => parseRegenerateFilters('unknown:value')).toThrow('--regenerate help');
    });
  });

  describe('edge cases', () => {
    it('skips empty string in array', () => {
      const result = parseRegenerateFilters(['', 'type:script']);
      // Empty string is skipped
      expect(result.filterGroups).toEqual([[{ filterType: 'type', value: 'script' }]]);
    });

    it('skips empty parts in comma-separated list', () => {
      const result = parseRegenerateFilters('type:script,,component:api-growthbook');
      expect(result.filterGroups).toEqual([
        [
          { filterType: 'type', value: 'script' },
          { filterType: 'component', value: 'api-growthbook' },
        ],
      ]);
    });

    it('allows "all" within comma-separated list', () => {
      const result = parseRegenerateFilters('all,type:script');
      expect(result.filterGroups).toEqual([
        [
          { filterType: 'all', value: '' },
          { filterType: 'type', value: 'script' },
        ],
      ]);
    });
  });
});

describe('formatFilterHelp', () => {
  it('returns non-empty help text', () => {
    const help = formatFilterHelp();
    expect(help.length).toBeGreaterThan(0);
  });

  it('contains all valid filter types', () => {
    const help = formatFilterHelp();
    expect(help).toContain('all');
    expect(help).toContain('type:');
    expect(help).toContain('component:');
    expect(help).toContain('key:');
  });

  it('contains all valid generator types', () => {
    const help = formatFilterHelp();
    expect(help).toContain('randomString');
    expect(help).toContain('uuid');
    expect(help).toContain('script');
  });

  it('mentions secrets are never stored', () => {
    const help = formatFilterHelp();
    expect(help.toLowerCase()).toContain('secret');
    expect(help.toLowerCase()).toContain('secret provider');
  });
});

describe('getValidGeneratorTypes', () => {
  it('returns array of valid generator types', () => {
    const types = getValidGeneratorTypes();
    expect(types).toContain('randomString');
    expect(types).toContain('uuid');
    expect(types).toContain('script');
  });
});

describe('getValidFilterTypes', () => {
  it('returns array of valid filter types', () => {
    const types = getValidFilterTypes();
    expect(types).toContain('all');
    expect(types).toContain('type');
    expect(types).toContain('component');
    expect(types).toContain('key');
  });
});

