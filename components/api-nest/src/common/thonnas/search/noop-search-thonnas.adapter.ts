import { Injectable } from '@nestjs/common';
import type { ThonnasSearchDocument, ThonnasTextSearch, ThonnasTextSearchQuery, ThonnasTextSearchResult } from '@thonnas/contracts';

// @intent Provide shared noop ThonnasTextSearch until a vendor module patches wiring
@Injectable()
export class NoopSearchThonnasAdapter implements ThonnasTextSearch {
  async index(_docs: ThonnasSearchDocument[]): Promise<void> {
    return;
  }

  async delete(_ids: string[]): Promise<void> {
    return;
  }

  async search(_query: ThonnasTextSearchQuery): Promise<ThonnasTextSearchResult> {
    return { hits: [], total: 0 };
  }
}

