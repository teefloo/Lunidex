import { describe, expect, it } from 'vitest';
import { GET } from './route';

describe('public API OpenAPI contract', () => {
  it('documents the published methods, bearer security, schemas, and quotas', async () => {
    const response = await GET();
    const document = await response.json() as {
      info: { description: string };
      paths: Record<string, Record<string, {
        security?: unknown[];
        parameters?: Array<Record<string, unknown>>;
        requestBody?: { content?: Record<string, { schema?: { $ref?: string } }> };
        responses?: Record<string, {
          description?: string;
          headers?: Record<string, unknown>;
          content?: Record<string, {
            example?: unknown;
            examples?: Record<string, { value?: unknown }>;
          }>;
        }>;
      }>>;
      components: { schemas: Record<string, {
        required?: string[];
        properties?: Record<string, { minimum?: number }>;
      }> };
    };

    expect(response.headers.get('Cache-Control')).toContain('public');
    expect(document.paths['/openapi.json'].get.security).toEqual([]);
    expect(document.paths['/me'].get.security).toEqual([{ BearerApiKey: [] }]);
    expect(document.paths['/cards/{cardId}']).toHaveProperty('put');
    expect(document.paths['/sealed/transactions/{id}/void']).toHaveProperty('post');
    expect(document.paths['/sealed/transactions'].post.responses).toHaveProperty('201');
    expect(document.paths['/sealed/transactions'].post.responses).toHaveProperty('200');
    expect(document.info.description).toContain('60 reads/minute');
    expect(document.info.description).toContain('5,000 operations/day');
    expect(document.components.schemas.CardQuantityWrite.properties?.quantity.minimum).toBe(0);
    expect(document.components.schemas.ErrorEnvelope).toBeDefined();
  });

  it('pairs each documented error response with an example for that HTTP status', async () => {
    const response = await GET();
    const document = await response.json() as {
      paths: Record<string, Record<string, { responses?: Record<string, {
        headers?: Record<string, unknown>;
        content?: Record<string, {
          example?: unknown;
          examples?: Record<string, { value?: unknown }>;
        }>;
      }> }>>;
    };
    const responses = document.paths['/me'].get.responses ?? {};
    const expectedCodes: Record<string, string> = {
      '400': 'VALIDATION_ERROR',
      '401': 'INVALID_API_KEY',
      '403': 'INSUFFICIENT_PERMISSION',
      '404': 'NOT_FOUND',
      '409': 'CURSOR_STALE',
      '410': 'ACCOUNT_UNAVAILABLE',
      '422': 'VALIDATION_ERROR',
      '429': 'RATE_LIMITED',
      '500': 'INTERNAL_ERROR',
      '502': 'CARD_DATA_UNAVAILABLE',
      '503': 'API_UNAVAILABLE',
    };

    for (const [status, code] of Object.entries(expectedCodes)) {
      const content = responses[status]?.content?.['application/json'];
      const representative = content?.example ?? content?.examples?.primary?.value;
      expect(representative)
        .toMatchObject({ error: { code } });
      if (content?.examples) expect(content).not.toHaveProperty('example');
    }
    expect(responses['429']?.headers).toHaveProperty('Retry-After');

    const errorCodes = (status: string) => Object.values(
      responses[status]?.content?.['application/json']?.examples ?? {},
    ).map((entry) => (entry.value as { error?: { code?: string } }).error?.code);
    expect(errorCodes('404')).toContain('CARD_NOT_FOUND');
    expect(errorCodes('409')).toEqual(expect.arrayContaining([
      'CONFLICT', 'AMBIGUOUS_OWNERSHIP', 'STATE_CONFLICT',
    ]));
    expect(errorCodes('422')).toEqual(expect.arrayContaining([
      'IDEMPOTENCY_KEY_REQUIRED', 'INVALID_CARD', 'VARIANT_UNAVAILABLE',
      'COLLECTION_LIMIT_REACHED', 'INVALID_COLLECTION',
    ]));
    expect(errorCodes('429')).toContain('RATE_LIMITED');
    expect(errorCodes('500')).toContain('INVALID_SAVED_STATE');
  });

  it('documents idempotent transaction replays and PATCH revision requirements', async () => {
    const response = await GET();
    const document = await response.json() as {
      paths: Record<string, Record<string, {
        requestBody?: { content?: Record<string, { schema?: { $ref?: string } }> };
        responses?: Record<string, { content?: Record<string, { example?: unknown }> }>;
      }>>;
      components: { schemas: Record<string, { required?: string[] }> };
    };
    const transactionWrite = document.paths['/sealed/transactions'].post;
    const transactionPatch = document.paths['/sealed/transactions/{id}'].patch;

    expect(transactionWrite.responses?.['200']?.content?.['application/json']?.example)
      .toMatchObject({ data: { replayed: true } });
    expect(transactionWrite.responses?.['201']?.content?.['application/json']?.example)
      .toMatchObject({ data: { replayed: false } });
    expect(transactionPatch.requestBody?.content?.['application/json']?.schema?.$ref)
      .toBe('#/components/schemas/SealedTransactionUpdateWrite');
    expect(document.components.schemas.SealedTransactionUpdateWrite.required).toContain('revision');
    expect(document.components.schemas.SealedTransactionWrite.required).not.toContain('revision');
  });

  it('documents sealed metadata on both create and revision-safe updates', async () => {
    const document = await (await GET()).json();
    for (const name of ['SealedTransactionWrite', 'SealedTransactionUpdateWrite']) {
      const schema = document.components.schemas[name];
      expect(schema.properties).toMatchObject({
        platform: { type: 'string', maxLength: 512 },
        counterparty: { type: 'string', maxLength: 512 },
        storage: { type: 'string', maxLength: 512 },
        notes: { type: 'string', maxLength: 4000 },
      });
      expect(schema.required).not.toContain('platform');
    }
  });

  it('exposes a bounded, authenticated card catalogue separate from owned holdings', async () => {
    const document = await (await GET()).json();
    const search = document.paths['/cards/catalogue']?.get;
    expect(search?.security).toEqual([{ BearerApiKey: [] }]);
    expect(search?.parameters).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: 'setId' }),
      expect.objectContaining({ name: 'page', schema: expect.objectContaining({ maximum: 100 }) }),
      expect.objectContaining({ name: 'limit', schema: expect.objectContaining({ maximum: 50, default: 24 }) }),
    ]));
  });

  it('describes the optional sealed lots view without replacing the existing position operation', async () => {
    const document = await (await GET()).json();
    const position = document.paths['/sealed/positions/{productId}'].get;
    expect(position.parameters).toContainEqual(
      expect.objectContaining({ name: 'includeLots', in: 'query', schema: { type: 'boolean', default: false } }),
    );
  });

  it('documents additive multi-product exchange legs and manual allocations', async () => {
    const response = await GET();
    const document = await response.json() as {
      components: { schemas: Record<string, {
        properties?: Record<string, {
          type?: string;
          minItems?: number;
          maxItems?: number;
          description?: string;
          items?: {
            required?: string[];
            properties?: Record<string, { type?: string; items?: { required?: string[] } }>;
          };
        }>;
      }> };
    };
    const properties = document.components.schemas.SealedTransactionWrite.properties;

    expect(properties?.exchangeGive?.type).toBe('object');
    expect(properties?.selections?.type).toBe('array');
    expect(properties?.exchangeGives).toMatchObject({
      type: 'array', minItems: 1, maxItems: 100,
      items: { required: ['cardmarketProductId', 'language', 'quantity'] },
    });
    expect(properties?.exchangeGives?.items?.properties?.selections).toMatchObject({
      type: 'array', items: { required: ['lotId', 'quantity'] },
    });
  });

  it('documents custom binder endpoints and request/response schemas', async () => {
    const response = await GET();
    const document = await response.json() as {
      paths: Record<string, Record<string, { responses?: Record<string, unknown> }>>;
      components: { schemas: Record<string, unknown> };
    };

    expect(document.paths['/binders']).toHaveProperty('get');
    expect(document.paths['/binders']).toHaveProperty('post');
    expect(document.paths['/binders'].post.responses).toHaveProperty('201');
    expect(document.paths['/binders/{binderId}']).toHaveProperty('get');
    expect(document.paths['/binders/{binderId}']).toHaveProperty('patch');
    expect(document.paths['/binders/{binderId}/cards']).toHaveProperty('post');
    expect(document.paths['/binders/{binderId}/cards/{cardId}']).toHaveProperty('put');
    expect(document.paths['/binders/{binderId}/cards/remove']).toHaveProperty('post');
    expect(document.paths['/binders/{binderId}/cards/move']).toHaveProperty('post');
    expect(document.paths['/binders/{binderId}/layout']).toHaveProperty('get');
    expect(document.paths['/binders/{binderId}/layout']).toHaveProperty('put');
    expect(document.paths['/binders/{binderId}/layout/move']).toHaveProperty('post');

    for (const schemaName of [
      'BinderSummary',
      'BinderCreateWrite',
      'BinderUpdateWrite',
      'BinderCardAddItem',
      'BinderCardsAddWrite',
      'BinderCardQuantityWrite',
      'BinderCardsRemoveWrite',
      'BinderCardsMoveWrite',
      'BinderLayoutWrite',
      'BinderLayoutMoveWrite',
    ]) {
      expect(document.components.schemas).toHaveProperty(schemaName);
    }
  });
});
