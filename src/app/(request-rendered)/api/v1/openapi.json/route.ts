import { TCG_CARD_LANGUAGES } from '@primedex/core/lib/tcg-language';
import { NextResponse } from 'next/server';
import { withObservedRouteHandler } from '@/lib/api/observed-route';

function errorResponse(
  status: number,
  code: string,
  message: string,
  description: string,
  examples?: Record<string, { summary: string; value: unknown }>,
) {
  return {
    description,
    ...(status === 429 ? {
      headers: {
        'Retry-After': {
          description: 'Seconds until the quota window resets.',
          schema: { type: 'integer', minimum: 1 },
        },
      },
    } : {}),
    content: {
      'application/json': {
        schema: { $ref: '#/components/schemas/ErrorEnvelope' },
        ...(examples ? {
          examples: {
            primary: { summary: description, value: { error: { code, message } } },
            ...examples,
          },
        } : { example: { error: { code, message } } }),
      },
    },
  };
}

const privateErrorResponses = {
  '400': errorResponse(400, 'VALIDATION_ERROR', 'The transaction is invalid.', 'The request could not be applied.'),
  '401': errorResponse(401, 'INVALID_API_KEY', 'A valid Lunidex API key is required.', 'The bearer key is missing, invalid, or revoked.'),
  '403': errorResponse(403, 'INSUFFICIENT_PERMISSION', 'This API key does not allow writes.', 'The API key does not have write permission.'),
  '404': errorResponse(
    404,
    'NOT_FOUND',
    'The requested resource was not found.',
    'The resource does not exist or is not available to this account.',
    {
      cardMetadataUnavailable: {
        summary: 'The card metadata could not be found.',
        value: { error: { code: 'CARD_NOT_FOUND', message: 'The card metadata could not be found.' } },
      },
    },
  ),
  '409': errorResponse(
    409,
    'CURSOR_STALE',
    'The resource changed after this cursor was created.',
    'The cursor or optimistic revision is stale, or the operation conflicts with current state.',
    {
      revisionConflict: {
        summary: 'An optimistic revision no longer matches.',
        value: { error: { code: 'CONFLICT', message: 'The resource changed. Reload and try again.' } },
      },
      ambiguousOwnership: {
        summary: 'The card is present in more than one collection.',
        value: { error: { code: 'AMBIGUOUS_OWNERSHIP', message: 'This card exists in more than one collection for the selected language.' } },
      },
      stateConflict: {
        summary: 'A concurrent card collection update could not be applied.',
        value: { error: { code: 'STATE_CONFLICT', message: 'The collection changed concurrently. Retry the request.' } },
      },
    },
  ),
  '410': errorResponse(410, 'ACCOUNT_UNAVAILABLE', 'This account is being deleted.', 'The account is no longer available for API access.'),
  '422': errorResponse(
    422,
    'VALIDATION_ERROR',
    'The request is invalid.',
    'A query parameter or request body failed validation.',
    {
      idempotencyKeyRequired: {
        summary: 'A valid idempotency key is required when creating a transaction.',
        value: { error: { code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'A valid Idempotency-Key header is required.' } },
      },
      invalidCard: {
        summary: 'The card does not have a valid set.',
        value: { error: { code: 'INVALID_CARD', message: 'The card does not belong to a valid set.' } },
      },
      variantUnavailable: {
        summary: 'The requested card variant is unavailable.',
        value: { error: { code: 'VARIANT_UNAVAILABLE', message: 'This variant is not available for the card.' } },
      },
      collectionLimitReached: {
        summary: 'The physical card collection limit would be exceeded.',
        value: { error: { code: 'COLLECTION_LIMIT_REACHED', message: 'The collection is at its 10000-card limit.' } },
      },
      invalidCollection: {
        summary: 'The resulting saved collection state is invalid.',
        value: { error: { code: 'INVALID_COLLECTION', message: 'The updated collection is invalid.' } },
      },
    },
  ),
  '429': errorResponse(
    429,
    'RATE_LIMITED',
    'The API quota has been reached.',
    'A quota or invalid-key attempt limit has been reached.',
    {
      invalidKeyAttempts: {
        summary: 'Too many requests with invalid API keys came from this IP address.',
        value: { error: { code: 'RATE_LIMITED', message: 'Too many invalid API key attempts.' } },
      },
    },
  ),
  '500': errorResponse(
    500,
    'INTERNAL_ERROR',
    'The API request failed.',
    'An unexpected server error occurred.',
    {
      invalidSavedState: {
        summary: 'The saved card collection state could not be normalized.',
        value: { error: { code: 'INVALID_SAVED_STATE', message: 'The saved collection state is invalid.' } },
      },
    },
  ),
  '502': errorResponse(502, 'CARD_DATA_UNAVAILABLE', 'Card data could not be verified.', 'TCGdex card data could not be loaded to verify the card.'),
  '503': errorResponse(503, 'API_UNAVAILABLE', 'The API is temporarily unavailable.', 'The database or account service is unavailable.'),
};

const privateResponses = {
  '200': {
    description: 'Successful response',
    content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' } } },
  },
  ...privateErrorResponses,
};

const sealedTransactionDraftProperties = {
  kind: { type: 'string', enum: ['buy', 'sell', 'exchange'] },
  cardmarketProductId: { type: 'integer', minimum: 1 },
  language: { type: 'string', enum: ['unknown', 'en', 'fr', 'es', 'de', 'it', 'ja'] },
  date: { type: 'string', format: 'date' },
  quantity: { type: 'integer', minimum: 1 },
  unitPriceCents: { type: 'integer', minimum: 0 },
  feesCents: { type: 'integer', minimum: 0 },
  shippingCents: { type: 'integer', minimum: 0 },
  discountCents: { type: 'integer', minimum: 0 },
  paymentFeesCents: { type: 'integer', minimum: 0 },
  otherCostsCents: { type: 'integer', minimum: 0 },
  platform: { type: 'string', maxLength: 512, description: 'Merchant or marketplace.' },
  counterparty: { type: 'string', maxLength: 512 },
  notes: { type: 'string', maxLength: 4000 },
  storage: { type: 'string', maxLength: 512 },
  selections: { type: 'array', description: 'Manual lot selections. For legacy exchangeGive transactions, selections are transaction-level; use per-leg selections with exchangeGives.', items: { type: 'object', required: ['lotId', 'quantity'], properties: {
    lotId: { type: 'string', minLength: 1, maxLength: 128 },
    quantity: { type: 'integer', minimum: 1 },
  } } },
  exchangeGive: { type: 'object', properties: {
    cardmarketProductId: { type: 'integer', minimum: 1 },
    language: { type: 'string', enum: ['unknown', 'en', 'fr', 'es', 'de', 'it', 'ja'] },
    quantity: { type: 'integer', minimum: 1 },
  }, description: 'Legacy single outgoing product. New callers should use exchangeGives.' },
  exchangeGives: {
    type: 'array', minItems: 1, maxItems: 100,
    description: 'Outgoing product legs for one exchange. Each leg can include its own manual acquisition-lot selections.',
    items: { type: 'object', required: ['cardmarketProductId', 'language', 'quantity'], properties: {
      cardmarketProductId: { type: 'integer', minimum: 1 },
      language: { type: 'string', enum: ['unknown', 'en', 'fr', 'es', 'de', 'it', 'ja'] },
      quantity: { type: 'integer', minimum: 1 },
      selections: { type: 'array', items: { type: 'object', required: ['lotId', 'quantity'], properties: {
        lotId: { type: 'string', minLength: 1, maxLength: 128 },
        quantity: { type: 'integer', minimum: 1 },
      } } },
    } },
  },
  allocationMethod: { type: 'string', enum: ['fifo', 'manual'] },
};

const secured = (summary: string, extra: Record<string, unknown> = {}) => ({
  summary,
  security: [{ BearerApiKey: [] }],
  responses: privateResponses,
  ...extra,
});

const pathCardId = { name: 'cardId', in: 'path', required: true, schema: { type: 'string' } };
const pathDeckId = { name: 'deckId', in: 'path', required: true, schema: { type: 'string', pattern: '^[A-Za-z0-9_-]{1,128}$' } };
const pathProductId = { name: 'productId', in: 'path', required: true, schema: { type: 'integer', minimum: 1, maximum: 2147483647 } };
const pageParameters = [
  { name: 'cursor', in: 'query', schema: { type: 'string' } },
  { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
];
const expectedSnapshot = { type: 'string', minLength: 1, maxLength: 128 };
const deckSnapshot = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const confirmed = { type: 'boolean', const: true, description: 'Confirm the explicitly requested removal.' };
const deckName = { type: 'string', minLength: 1, maxLength: 120 };
const writeBody = (properties: Record<string, unknown>, required: string[]) => ({
  required: true,
  content: { 'application/json': { schema: { type: 'object', properties, required } } },
});

const specification = {
  openapi: '3.1.0',
  info: {
    title: 'Lunidex Public API',
    version: '1.0.0',
    description: [
      'API for data synchronized to a Lunidex account. Local-only device data is not available.',
      'Card collection responses never contain card valuations. Sealed amounts are integer EUR cents.',
      'Quotas per account: 60 reads/minute, 10 writes/minute, 1,000 reads/day, 100 writes/day.',
      'Card detail and sealed calculations: 100 reads/day per account and 5,000 operations/day globally for each category.',
      'Lists default to 25 entries and accept up to 100. Sealed catalogue pages hold 24; card catalogue search defaults to 24 and accepts up to 50.',
      'Private responses use Cache-Control: private, no-store. API keys are for server-side integrations.',
    ].join('\n\n'),
  },
  servers: [{ url: '/api/v1' }],
  security: [{ BearerApiKey: [] }],
  paths: {
    '/openapi.json': {
      get: {
        summary: 'OpenAPI document',
        security: [],
        responses: { '200': { description: 'This OpenAPI specification.' } },
      },
    },
    '/me': {
      get: secured('Current account identity', {
        responses: { ...privateResponses, '200': {
          description: 'Limited account identity; no email address.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { id: '00000000-0000-4000-8000-000000000001', handle: 'trainer', memberSince: '2026-01-01T00:00:00Z' } } } },
        } },
      }),
    },
    '/summary': {
      get: secured('Account summary, card counts, and sealed totals', {
        responses: { ...privateResponses, '200': {
          description: 'Account statistics. Sealed value is null when any held product has no price.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { account: { id: '00000000-0000-4000-8000-000000000001', handle: 'trainer', memberSince: '2026-01-01T00:00:00Z' }, statistics: { pokemonCaught: 140, quizBestScore: 12, cards: { physical: 42, distinct: 31 }, sealed: { units: 3, distinct: 2, costCents: 5800, valueCents: null, missingPrices: 1, currency: 'EUR' } } }, meta: { sealedRevision: 8, priceRevision: 12 } } } },
        } },
      }),
    },
    '/cards': {
      get: secured('List owned card variants', {
        parameters: [
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'language', in: 'query', schema: { type: 'string' } },
          { name: 'set', in: 'query', schema: { type: 'string' } },
        ],
        responses: { ...privateResponses, '200': {
          description: 'Paged card holdings; cursor becomes 409 after collection changes.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: [{ cardId: 'base1-001', setId: 'base1', language: 'en', variant: 'normal', quantity: 2 }], meta: { limit: 25, total: 1, nextCursor: null } } } },
        } },
      }),
    },
    '/cards/catalogue': {
      get: secured('Search card metadata, regardless of account ownership', {
        description: 'Provide q, setId, or both. Results are in the requested catalogue language with no English fallback or card price fields.',
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 150 } },
          { name: 'setId', in: 'query', schema: { type: 'string', maxLength: 128, pattern: '^[A-Za-z0-9][A-Za-z0-9._-]*$' } },
          { name: 'language', in: 'query', schema: { type: 'string', enum: TCG_CARD_LANGUAGES, default: 'en' } },
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 1 } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 50, default: 24 } },
        ],
        responses: { ...privateResponses, '200': {
          description: 'Card metadata and page, limit, hasMore in meta.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' } } },
        } },
      }),
    },
    '/cards/{cardId}': {
      parameters: [{ name: 'cardId', in: 'path', required: true, schema: { type: 'string' } }],
      get: secured('Card metadata and this account’s holdings; no price fields', {
        parameters: [{ name: 'language', in: 'query', schema: { type: 'string' } }],
        responses: { ...privateResponses, '200': {
          description: 'Metadata and holdings for a card owned by this account; card values are excluded.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { card: { id: 'base1-001', name: 'Example', rarity: 'Rare', set: { id: 'base1', name: 'Base Set' } }, holdings: [{ cardId: 'base1-001', setId: 'base1', language: 'en', variant: 'normal', quantity: 2 }] } } } },
        } },
      }),
      put: secured('Set an absolute card variant quantity', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/CardQuantityWrite' }, example: { language: 'en', variant: 'reverse', quantity: 2 } } },
        },
        responses: { ...privateResponses, '200': {
          description: 'Absolute possession quantity after the update.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { holding: { cardId: 'base1-001', setId: 'base1', language: 'en', variant: 'reverse', quantity: 2 }, updatedAt: '2026-09-26T10:00:00Z' } } } },
        } },
      }),
    },
    '/cards/{cardId}/note': {
      parameters: [pathCardId],
      get: secured('Read a private card note', {
        description: 'The note is null if none exists. This does not change ownership or wishlist membership.',
      }),
      put: secured('Set or clear a private card note', {
        requestBody: writeBody({
          note: { type: 'string', maxLength: 4000, description: 'An empty string clears the note.' },
          state: { type: 'string', enum: ['owned', 'wishlist'], description: 'Optional note label; does not change ownership.' },
        }, ['note']),
      }),
    },
    '/wishlist': {
      get: secured('List the account’s wishlist', {
        parameters: pageParameters,
        description: 'Returns card IDs, preserving catalogue casing, and nextCursor in meta.',
      }),
    },
    '/wishlist/{cardId}': {
      parameters: [pathCardId],
      put: secured('Set wishlist membership explicitly', {
        requestBody: writeBody({ present: { type: 'boolean', description: 'True adds, false removes.' } }, ['present']),
      }),
    },
    '/decks': {
      get: secured('List TCG decks', { parameters: pageParameters }),
      post: secured('Create an empty TCG deck', {
        requestBody: writeBody({ name: deckName }, ['name']),
        responses: { ...privateErrorResponses, '201': {
          description: 'Created TCG deck.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' } } },
        } },
      }),
    },
    '/decks/{deckId}': {
      parameters: [pathDeckId],
      get: secured('Read a TCG deck and its snapshot'),
      patch: secured('Rename a TCG deck', {
        requestBody: writeBody({ name: deckName, expectedSnapshot: deckSnapshot }, ['name']),
      }),
      delete: secured('Delete a confirmed TCG deck without affecting card ownership', {
        requestBody: writeBody({ confirm: confirmed, expectedSnapshot: deckSnapshot }, ['confirm']),
      }),
    },
    '/decks/{deckId}/cards/{cardId}': {
      parameters: [pathDeckId, pathCardId],
      put: secured('Set an absolute quantity for a card inside a TCG deck', {
        requestBody: writeBody({
          language: { type: 'string', enum: TCG_CARD_LANGUAGES },
          quantity: { type: 'integer', minimum: 0, maximum: 60, description: 'Zero removes the card. Non-basic-Energy cards are limited to four copies and decks to 60 total cards.' },
          expectedSnapshot: deckSnapshot,
        }, ['language', 'quantity']),
      }),
    },
    '/binders': {
      get: secured('List custom card binders', {
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 120 } },
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
        ],
        responses: { ...privateResponses, '200': {
          description: 'Paged custom binders; cursor becomes 409 after binder changes.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: [{ id: '00000000-0000-4000-8000-000000000010', name: 'Trade Binder', description: null, cardCount: 12, physicalCount: 18, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:00:00Z' }], meta: { limit: 25, total: 1, nextCursor: null } } } },
        } },
      }),
      post: secured('Create a custom card binder', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BinderCreateWrite' }, example: { name: 'Trade Binder', description: 'Cards available for trade' } } },
        },
        responses: { ...privateErrorResponses, '201': {
          description: 'Custom binder created.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { binder: { id: '00000000-0000-4000-8000-000000000010', name: 'Trade Binder', description: 'Cards available for trade', cardCount: 0, physicalCount: 0, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:00:00Z' }, updatedAt: '2026-09-26T10:00:00Z' } } } },
        } },
      }),
    },
    '/binders/{binderId}': {
      parameters: [{ name: 'binderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      get: secured('Get one custom binder and its paged cards', {
        parameters: [
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'language', in: 'query', schema: { type: 'string' } },
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 120 } },
        ],
        responses: { ...privateResponses, '200': {
          description: 'Custom binder summary and paged card entries with global holdings.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { binder: { id: '00000000-0000-4000-8000-000000000010', name: 'Trade Binder', description: null, cardCount: 1, physicalCount: 2, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:00:00Z' }, cards: [{ cardId: 'base1-001', language: 'en', cardName: 'Alakazam', quantity: 2, addedAt: '2026-09-26T10:00:00Z', holdings: [{ setId: 'base1', variant: 'holo', quantity: 2 }] }] }, meta: { limit: 25, total: 1, nextCursor: null } } } },
        } },
      }),
      patch: secured('Update a custom binder name or description', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BinderUpdateWrite' }, example: { name: 'Updated Binder' } } },
        },
        responses: { ...privateResponses, '200': {
          description: 'Updated custom binder summary.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { binder: { id: '00000000-0000-4000-8000-000000000010', name: 'Updated Binder', description: null, cardCount: 1, physicalCount: 2, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:05:00Z' }, updatedAt: '2026-09-26T10:05:00Z' } } } },
        } },
      }),
      delete: secured('Delete a confirmed binder without affecting the global collection', {
        description: 'Optionally pass the existing get binder meta.snapshot to guard against concurrent changes.',
        requestBody: writeBody({ confirm: confirmed, expectedSnapshot }, ['confirm']),
      }),
    },
    '/binders/{binderId}/cards': {
      parameters: [{ name: 'binderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      post: secured('Add cards to a custom binder in batch', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BinderCardsAddWrite' }, example: { cards: [{ cardId: 'base1-001', language: 'en', variant: 'holo', quantity: 1 }], onDuplicate: 'increment', syncCollection: true } } },
        },
        responses: { ...privateResponses, '200': {
          description: 'Updated binder summary and per-card batch results.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { binder: { id: '00000000-0000-4000-8000-000000000010', name: 'Trade Binder', description: null, cardCount: 1, physicalCount: 1, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:05:00Z' }, results: [{ cardId: 'base1-001', language: 'en', status: 'added', quantity: 1 }], updatedAt: '2026-09-26T10:05:00Z' } } } },
        } },
      }),
    },
    '/binders/{binderId}/cards/{cardId}': {
      parameters: [
        { name: 'binderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } },
        { name: 'cardId', in: 'path', required: true, schema: { type: 'string' } },
      ],
      put: secured('Set a card quantity inside a custom binder', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BinderCardQuantityWrite' }, example: { language: 'en', quantity: 3, variant: 'holo', syncCollection: true } } },
        },
        responses: { ...privateResponses, '200': {
          description: 'Updated binder card entry and binder summary.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { card: { cardId: 'base1-001', language: 'en', cardName: 'Alakazam', quantity: 3, addedAt: '2026-09-26T10:00:00Z', holdings: [{ setId: 'base1', variant: 'holo', quantity: 3 }] }, binder: { id: '00000000-0000-4000-8000-000000000010', name: 'Trade Binder', description: null, cardCount: 1, physicalCount: 3, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:05:00Z' }, updatedAt: '2026-09-26T10:05:00Z' } } } },
        } },
      }),
    },
    '/binders/{binderId}/cards/remove': {
      parameters: [{ name: 'binderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      post: secured('Remove cards from a custom binder without deleting global holdings', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BinderCardsRemoveWrite' }, example: { cards: [{ cardId: 'base1-001', language: 'en' }] } } },
        },
        responses: { ...privateResponses, '200': {
          description: 'Updated binder summary with removed and not-found entries.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { binder: { id: '00000000-0000-4000-8000-000000000010', name: 'Trade Binder', description: null, cardCount: 0, physicalCount: 0, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:05:00Z' }, removed: [{ cardId: 'base1-001', language: 'en' }], notFound: [], updatedAt: '2026-09-26T10:05:00Z' } } } },
        } },
      }),
    },
    '/binders/{binderId}/cards/move': {
      parameters: [{ name: 'binderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      post: secured('Move cards atomically from one custom binder to another', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BinderCardsMoveWrite' }, example: { targetBinderId: '00000000-0000-4000-8000-000000000011', cards: [{ cardId: 'base1-001', language: 'en', quantity: 1 }] } } },
        },
        responses: { ...privateResponses, '200': {
          description: 'Updated source and target binder summaries and moved entries.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { sourceBinder: { id: '00000000-0000-4000-8000-000000000010', name: 'Trade Binder', description: null, cardCount: 1, physicalCount: 1, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:05:00Z' }, targetBinder: { id: '00000000-0000-4000-8000-000000000011', name: 'Vault', description: null, cardCount: 1, physicalCount: 1, createdAt: '2026-09-26T10:00:00Z', updatedAt: '2026-09-26T10:05:00Z' }, moved: [{ cardId: 'base1-001', language: 'en', quantity: 1 }], updatedAt: '2026-09-26T10:05:00Z' } } } },
        } },
      }),
    },
    '/binders/{binderId}/layout': {
      parameters: [{ name: 'binderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      get: secured('Read the grid layout and page pockets for a custom binder', {
        parameters: [
          { name: 'page', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'includeMetadata', in: 'query', schema: { type: 'boolean', default: false } },
        ],
        responses: { ...privateResponses, '200': {
          description: 'Binder grid preset, dimensions, snapshot hash, and page pocket assignments.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' } } },
        } },
      }),
      put: secured('Replace the grid preset and/or full card order for a custom binder atomically', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BinderLayoutWrite' }, example: { gridPreset: '3x3', cardOrder: [{ cardId: 'base1-001', language: 'en', copyIndex: 0 }] } } },
        },
        responses: { ...privateResponses, '200': {
          description: 'Updated binder layout and sync timestamp.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' } } },
        } },
      }),
    },
    '/binders/{binderId}/layout/move': {
      parameters: [{ name: 'binderId', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      post: secured('Move or swap a physical card pocket inside a custom binder layout', {
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/BinderLayoutMoveWrite' }, example: { cardId: 'base1-001', language: 'en', copyIndex: 0, targetPage: 1, targetSlot: 2, mode: 'swap' } } },
        },
        responses: { ...privateResponses, '200': {
          description: 'Updated binder layout and move details.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' } } },
        } },
      }),
    },
    '/sealed/catalogue': {
      get: secured('Search the Cardmarket sealed product catalogue', {
        parameters: [
          { name: 'q', in: 'query', schema: { type: 'string', maxLength: 150 } },
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
        ],
        responses: { ...privateResponses, '200': {
          description: 'At most 24 catalogue products per page.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: [{ cardmarketProductId: 12345, name: 'Booster Box', categoryId: 1, categoryName: 'Display', expansionId: 7, cardmarketUrl: 'https://www.cardmarket.com/', imageAvailable: true }], meta: { limit: 24, total: 1, nextCursor: null } } } },
        } },
      }),
    },
    '/sealed/aliases/{productId}': {
      parameters: [pathProductId],
      get: secured('Read this account’s alias for a sealed catalogue product'),
      put: secured('Set or clear this account’s sealed product alias', {
        requestBody: writeBody({
          alias: { type: ['string', 'null'], maxLength: 512, description: 'Null or an empty string clears the alias.' },
        }, ['alias']),
      }),
    },
    '/sealed/positions': {
      get: secured('List current sealed positions and stored market valuations', {
        parameters: [
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'language', in: 'query', schema: { type: 'string', enum: ['unknown', 'en', 'fr', 'es', 'de', 'it', 'ja'] } },
          { name: 'productId', in: 'query', schema: { type: 'integer', minimum: 1 } },
        ],
        responses: { ...privateResponses, '200': {
          description: 'Current positions with EUR-cent cost and current market value; missing prices are null.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: [{ product: { cardmarketProductId: 12345, name: 'Booster Box' }, language: 'en', quantity: 2, costCents: 5000, valueCents: null, missingPrice: true }], meta: { limit: 25, revision: 5, priceRevision: 7, nextCursor: null } } } },
        } },
      }),
    },
    '/sealed/positions/{productId}': {
      parameters: [{ name: 'productId', in: 'path', required: true, schema: { type: 'integer', minimum: 1 } }],
      get: secured('Current position for one sealed product', {
        parameters: [{
          name: 'includeLots', in: 'query',
          description: 'Include this account’s open acquisition lots for manual selections and remaining cost tracing.',
          schema: { type: 'boolean', default: false },
        }],
        responses: { ...privateResponses, '200': {
          description: 'Current language positions for a product owned by the authenticated account.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { product: { cardmarketProductId: 12345, name: 'Booster Box' }, positions: [{ language: 'en', quantity: 2, costCents: 5000, valueCents: 6200, missingPrice: false }] }, meta: { revision: 5, priceRevision: 7 } } } },
        } },
      }),
    },
    '/sealed/transactions': {
      get: secured('List the private sealed transaction journal', {
        parameters: [
          { name: 'cursor', in: 'query', schema: { type: 'string' } },
          { name: 'limit', in: 'query', schema: { type: 'integer', minimum: 1, maximum: 100, default: 25 } },
          { name: 'language', in: 'query', schema: { type: 'string' } },
          { name: 'productId', in: 'query', schema: { type: 'integer', minimum: 1 } },
          { name: 'type', in: 'query', schema: { type: 'string', enum: ['buy', 'sell', 'exchange'] } },
          { name: 'includeVoided', in: 'query', schema: { type: 'boolean', default: false } },
          { name: 'voided', in: 'query', schema: { type: 'boolean', description: 'Filter for only voided or only active transactions.' } },
        ],
        responses: { ...privateResponses, '200': {
          description: 'A private, revisioned, cursor-paginated journal.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: [{ id: '00000000-0000-4000-8000-000000000002', revision: 1, kind: 'buy', cardmarketProductId: 12345, date: '2026-09-26', quantity: 1, unitPriceCents: 2500, voided: false }], meta: { limit: 25, revision: 5, nextCursor: null } } } },
        } },
      }),
      post: secured('Create a buy, sell, or exchange transaction', {
        parameters: [{ name: 'Idempotency-Key', in: 'header', required: true, schema: { type: 'string', minLength: 8, maxLength: 200 } }],
        requestBody: {
          required: true,
          content: { 'application/json': { schema: { $ref: '#/components/schemas/SealedTransactionWrite' }, example: { expectedRevision: 4, kind: 'buy', cardmarketProductId: 12345, language: 'en', date: '2026-09-26', quantity: 1, unitPriceCents: 2500 } } },
        },
        responses: {
          ...privateErrorResponses,
          '200': {
            description: 'The stored result returned for a repeated Idempotency-Key and identical request body.',
            content: { 'application/json': {
              schema: { $ref: '#/components/schemas/DataEnvelope' },
              example: { data: { transaction: { id: '00000000-0000-4000-8000-000000000002', revision: 1, kind: 'buy', cardmarketProductId: 12345, date: '2026-09-26', quantity: 1 }, revision: 5, allocations: [], replayed: true } },
            } },
          },
          '201': {
            description: 'Transaction created. A repeated idempotency key returns the original result with HTTP 200.',
            content: { 'application/json': {
              schema: { $ref: '#/components/schemas/DataEnvelope' },
              example: { data: { transaction: { id: '00000000-0000-4000-8000-000000000002', revision: 1, kind: 'buy', cardmarketProductId: 12345, date: '2026-09-26', quantity: 1 }, revision: 5, allocations: [], replayed: false } },
            } },
          },
        },
      }),
    },
    '/sealed/transactions/{id}': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      get: secured('Get one private sealed transaction', {
        responses: { ...privateResponses, '200': {
          description: 'The transaction, if it belongs to the authenticated account.',
          content: { 'application/json': { schema: { $ref: '#/components/schemas/DataEnvelope' }, example: { data: { id: '00000000-0000-4000-8000-000000000002', revision: 1, kind: 'buy', cardmarketProductId: 12345, date: '2026-09-26', quantity: 1, unitPriceCents: 2500, voided: false } } } },
        } },
      }),
      patch: secured('Revise a sealed transaction using optimistic revisions', {
        description: 'Replaces the complete transaction draft. Retrieve and resend existing fields to preserve them, including platform, counterparty, notes, and storage. An empty string clears a text field.',
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/SealedTransactionUpdateWrite' } } } },
      }),
    },
    '/sealed/transactions/{id}/void': {
      parameters: [{ name: 'id', in: 'path', required: true, schema: { type: 'string', format: 'uuid' } }],
      post: secured('Void a sealed transaction', {
        requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/VoidTransactionWrite' }, example: { revision: 1, expectedRevision: 5 } } } },
      }),
    },
  },
  components: {
    securitySchemes: {
      BearerApiKey: { type: 'http', scheme: 'bearer', bearerFormat: 'Lunidex API key' },
    },
    schemas: {
      DataEnvelope: {
        type: 'object', required: ['data'], properties: {
          data: {}, meta: { type: 'object', additionalProperties: true },
        },
      },
      ErrorEnvelope: {
        type: 'object', required: ['error'], properties: {
          error: { type: 'object', required: ['code', 'message'], properties: {
            code: { type: 'string' }, message: { type: 'string' }, details: {},
          } },
        },
      },
      CardQuantityWrite: {
        type: 'object', required: ['language', 'variant', 'quantity'], properties: {
          language: { type: 'string', example: 'en' },
          variant: { type: 'string', enum: ['unspecified', 'normal', 'reverse', 'holo'] },
          quantity: { type: 'integer', minimum: 0, maximum: 10000, description: 'Zero removes this variant possession.' },
        },
      },
      CardHolding: {
        type: 'object', required: ['cardId', 'setId', 'language', 'variant', 'quantity'], properties: {
          cardId: { type: 'string' }, collectionKey: { type: 'string' }, setId: { type: ['string', 'null'] },
          language: { type: ['string', 'null'] }, variant: { type: 'string' }, quantity: { type: 'integer', minimum: 0 },
          legacy: { type: 'boolean' },
        },
      },
      BinderSummary: {
        type: 'object', required: ['id', 'name', 'description', 'cardCount', 'physicalCount', 'createdAt', 'updatedAt'], properties: {
          id: { type: 'string', format: 'uuid' },
          name: { type: 'string', minLength: 1, maxLength: 120 },
          description: { type: ['string', 'null'], maxLength: 2000 },
          cardCount: { type: 'integer', minimum: 0 },
          physicalCount: { type: 'integer', minimum: 0 },
          createdAt: { type: 'string', format: 'date-time' },
          updatedAt: { type: 'string', format: 'date-time' },
        },
      },
      BinderCreateWrite: {
        type: 'object', required: ['name'], properties: {
          name: { type: 'string', minLength: 1, maxLength: 120 },
          description: { type: ['string', 'null'], maxLength: 2000 },
        },
      },
      BinderUpdateWrite: {
        type: 'object', properties: {
          name: { type: 'string', minLength: 1, maxLength: 120 },
          description: { type: ['string', 'null'], maxLength: 2000 },
        },
      },
      BinderCardAddItem: {
        type: 'object', required: ['cardId', 'language'], properties: {
          cardId: { type: 'string' },
          language: { type: 'string', example: 'en' },
          variant: { type: 'string', enum: ['unspecified', 'normal', 'reverse', 'holo'], default: 'unspecified' },
          quantity: { type: 'integer', minimum: 0, maximum: 9999, default: 1 },
        },
      },
      BinderCardsAddWrite: {
        type: 'object', required: ['cards'], properties: {
          cards: { type: 'array', minItems: 1, maxItems: 100, items: { $ref: '#/components/schemas/BinderCardAddItem' } },
          onDuplicate: { type: 'string', enum: ['increment', 'set', 'skip'], default: 'increment' },
          syncCollection: { type: 'boolean', default: true },
        },
      },
      BinderCardQuantityWrite: {
        type: 'object', required: ['language', 'quantity'], properties: {
          language: { type: 'string', example: 'en' },
          quantity: { type: 'integer', minimum: 0, maximum: 9999 },
          variant: { type: 'string', enum: ['unspecified', 'normal', 'reverse', 'holo'], default: 'unspecified' },
          syncCollection: { type: 'boolean', default: true },
        },
      },
      BinderCardsRemoveWrite: {
        type: 'object', required: ['cards'], properties: {
          cards: {
            type: 'array', minItems: 1, maxItems: 100, items: {
              type: 'object', required: ['cardId', 'language'], properties: {
                cardId: { type: 'string' },
                language: { type: 'string', example: 'en' },
              },
            },
          },
        },
      },
      BinderCardsMoveWrite: {
        type: 'object', required: ['targetBinderId', 'cards'], properties: {
          targetBinderId: { type: 'string', format: 'uuid' },
          cards: {
            type: 'array', minItems: 1, maxItems: 100, items: {
              type: 'object', required: ['cardId', 'language'], properties: {
                cardId: { type: 'string' },
                language: { type: 'string', example: 'en' },
                quantity: { type: 'integer', minimum: 1, maximum: 9999 },
              },
            },
          },
        },
      },
      BinderLayoutWrite: {
        type: 'object', properties: {
          gridPreset: { type: 'string', enum: ['2x2', '3x3', '4x3', '4x4'] },
          cardOrder: {
            type: 'array', items: {
              type: 'object', required: ['cardId', 'language'], properties: {
                cardId: { type: 'string' },
                language: { type: 'string', example: 'en' },
                copyIndex: { type: 'integer', minimum: 0 },
                copyCount: { type: 'integer', minimum: 1 },
              },
            },
          },
          expectedSnapshot: { type: 'string' },
        },
      },
      BinderLayoutMoveWrite: {
        type: 'object', required: ['cardId', 'language', 'targetPage', 'targetSlot'], properties: {
          cardId: { type: 'string' },
          language: { type: 'string', example: 'en' },
          copyIndex: { type: 'integer', minimum: 0, default: 0 },
          targetPage: { type: 'integer', minimum: 1 },
          targetSlot: { type: 'integer', minimum: 1 },
          mode: { type: 'string', enum: ['insert', 'swap'], default: 'insert' },
          expectedSnapshot: { type: 'string' },
        },
      },
      SealedPosition: {
        type: 'object', required: ['product', 'language', 'quantity', 'costCents', 'valueCents', 'missingPrice'], properties: {
          product: { type: 'object', additionalProperties: true }, language: { type: 'string' }, quantity: { type: 'integer' },
          costCents: { type: 'integer' }, valueCents: { type: ['integer', 'null'] }, missingPrice: { type: 'boolean' },
        },
      },
      SealedTransactionWrite: {
        type: 'object', required: ['expectedRevision', 'kind', 'cardmarketProductId', 'date', 'quantity'], properties: {
          expectedRevision: { type: 'integer', minimum: 0 },
          ...sealedTransactionDraftProperties,
        },
      },
      SealedTransactionUpdateWrite: {
        type: 'object', required: ['revision', 'expectedRevision', 'kind', 'cardmarketProductId', 'date', 'quantity'], properties: {
          revision: { type: 'integer', minimum: 1, description: 'Current revision of the transaction being updated.' },
          expectedRevision: { type: 'integer', minimum: 0, description: 'Current revision of the account sealed portfolio.' },
          ...sealedTransactionDraftProperties,
        },
      },
      VoidTransactionWrite: {
        type: 'object', required: ['revision', 'expectedRevision'], properties: {
          revision: { type: 'integer', minimum: 1 }, expectedRevision: { type: 'integer', minimum: 0 },
        },
      },
    },
  },
};

function getOpenApi(): NextResponse {
  return NextResponse.json(specification, { headers: { 'Cache-Control': 'public, max-age=3600' } });
}

export const GET = withObservedRouteHandler('/api/v1/openapi.json', 'api', getOpenApi);
