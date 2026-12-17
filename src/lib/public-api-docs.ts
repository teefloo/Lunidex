export type ApiGuideParameter = {
  name: string;
  location: 'path' | 'query' | 'header';
  required?: true;
};

export const API_GUIDE_OPERATIONS = [
  { group: 'account', method: 'GET', path: '/openapi.json', translationKey: 'openapi' },
  { group: 'account', method: 'GET', path: '/me', translationKey: 'me' },
  { group: 'account', method: 'GET', path: '/summary', translationKey: 'summary' },
  {
    group: 'cards', method: 'GET', path: '/cards', translationKey: 'cards_list',
    parameters: [
      { name: 'cursor', location: 'query' },
      { name: 'limit', location: 'query' },
      { name: 'language', location: 'query' },
      { name: 'set', location: 'query' },
    ],
  },
  {
    group: 'cards', method: 'GET', path: '/cards/catalogue', translationKey: 'cards_catalogue',
    parameters: [
      { name: 'q', location: 'query' },
      { name: 'setId', location: 'query' },
      { name: 'language', location: 'query' },
      { name: 'page', location: 'query' },
      { name: 'limit', location: 'query' },
    ],
  },
  {
    group: 'cards', method: 'GET', path: '/cards/{cardId}', translationKey: 'card_detail',
    parameters: [
      { name: 'cardId', location: 'path', required: true },
      { name: 'language', location: 'query' },
    ],
  },
  {
    group: 'cards', method: 'PUT', path: '/cards/{cardId}', translationKey: 'card_write',
    parameters: [{ name: 'cardId', location: 'path', required: true }],
  },
  {
    group: 'cards', method: 'GET', path: '/cards/{cardId}/note', translationKey: 'card_note_read',
    parameters: [
      { name: 'cardId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'PUT', path: '/cards/{cardId}/note', translationKey: 'card_note_write',
    parameters: [
      { name: 'cardId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'GET', path: '/wishlist', translationKey: 'wishlist_list',
    parameters: [
      { name: 'cursor', location: 'query' },
      { name: 'limit', location: 'query' },
    ],
  },
  {
    group: 'cards', method: 'PUT', path: '/wishlist/{cardId}', translationKey: 'wishlist_write',
    parameters: [
      { name: 'cardId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'GET', path: '/decks', translationKey: 'decks_list',
    parameters: [
      { name: 'cursor', location: 'query' },
      { name: 'limit', location: 'query' },
    ],
  },
  {
    group: 'cards', method: 'POST', path: '/decks', translationKey: 'deck_create',
  },
  {
    group: 'cards', method: 'GET', path: '/decks/{deckId}', translationKey: 'deck_detail',
    parameters: [
      { name: 'deckId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'PATCH', path: '/decks/{deckId}', translationKey: 'deck_rename',
    parameters: [
      { name: 'deckId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'DELETE', path: '/decks/{deckId}', translationKey: 'deck_delete',
    parameters: [
      { name: 'deckId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'PUT', path: '/decks/{deckId}/cards/{cardId}', translationKey: 'deck_card_write',
    parameters: [
      { name: 'deckId', location: 'path', required: true },
      { name: 'cardId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'GET', path: '/binders', translationKey: 'binders_list',
    parameters: [
      { name: 'q', location: 'query' },
      { name: 'cursor', location: 'query' },
      { name: 'limit', location: 'query' },
    ],
  },
  {
    group: 'cards', method: 'POST', path: '/binders', translationKey: 'binder_create',
  },
  {
    group: 'cards', method: 'GET', path: '/binders/{binderId}', translationKey: 'binder_detail',
    parameters: [
      { name: 'binderId', location: 'path', required: true },
      { name: 'cursor', location: 'query' },
      { name: 'limit', location: 'query' },
      { name: 'language', location: 'query' },
      { name: 'q', location: 'query' },
    ],
  },
  {
    group: 'cards', method: 'PATCH', path: '/binders/{binderId}', translationKey: 'binder_update',
    parameters: [{ name: 'binderId', location: 'path', required: true }],
  },
  {
    group: 'cards', method: 'DELETE', path: '/binders/{binderId}', translationKey: 'binder_delete',
    parameters: [
      { name: 'binderId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'POST', path: '/binders/{binderId}/cards', translationKey: 'binder_cards_add',
    parameters: [{ name: 'binderId', location: 'path', required: true }],
  },
  {
    group: 'cards', method: 'PUT', path: '/binders/{binderId}/cards/{cardId}', translationKey: 'binder_card_write',
    parameters: [
      { name: 'binderId', location: 'path', required: true },
      { name: 'cardId', location: 'path', required: true },
    ],
  },
  {
    group: 'cards', method: 'POST', path: '/binders/{binderId}/cards/remove', translationKey: 'binder_cards_remove',
    parameters: [{ name: 'binderId', location: 'path', required: true }],
  },
  {
    group: 'cards', method: 'POST', path: '/binders/{binderId}/cards/move', translationKey: 'binder_cards_move',
    parameters: [{ name: 'binderId', location: 'path', required: true }],
  },
  {
    group: 'cards', method: 'GET', path: '/binders/{binderId}/layout', translationKey: 'binder_layout_get',
    parameters: [
      { name: 'binderId', location: 'path', required: true },
      { name: 'page', location: 'query' },
      { name: 'includeMetadata', location: 'query' },
    ],
  },
  {
    group: 'cards', method: 'PUT', path: '/binders/{binderId}/layout', translationKey: 'binder_layout_set',
    parameters: [{ name: 'binderId', location: 'path', required: true }],
  },
  {
    group: 'cards', method: 'POST', path: '/binders/{binderId}/layout/move', translationKey: 'binder_layout_move',
    parameters: [{ name: 'binderId', location: 'path', required: true }],
  },
  {
    group: 'sealed', method: 'GET', path: '/sealed/catalogue', translationKey: 'sealed_catalogue',
    parameters: [
      { name: 'q', location: 'query' },
      { name: 'cursor', location: 'query' },
    ],
  },
  {
    group: 'sealed', method: 'GET', path: '/sealed/aliases/{productId}', translationKey: 'sealed_alias_read',
    parameters: [
      { name: 'productId', location: 'path', required: true },
    ],
  },
  {
    group: 'sealed', method: 'PUT', path: '/sealed/aliases/{productId}', translationKey: 'sealed_alias_write',
    parameters: [
      { name: 'productId', location: 'path', required: true },
    ],
  },
  {
    group: 'sealed', method: 'GET', path: '/sealed/positions', translationKey: 'sealed_positions',
    parameters: [
      { name: 'cursor', location: 'query' },
      { name: 'limit', location: 'query' },
      { name: 'language', location: 'query' },
      { name: 'productId', location: 'query' },
    ],
  },
  {
    group: 'sealed', method: 'GET', path: '/sealed/positions/{productId}', translationKey: 'sealed_position',
    parameters: [
      { name: 'productId', location: 'path', required: true },
      { name: 'includeLots', location: 'query' },
    ],
  },
  {
    group: 'sealed', method: 'GET', path: '/sealed/transactions', translationKey: 'sealed_transactions_list',
    parameters: [
      { name: 'cursor', location: 'query' },
      { name: 'limit', location: 'query' },
      { name: 'language', location: 'query' },
      { name: 'productId', location: 'query' },
      { name: 'type', location: 'query' },
      { name: 'includeVoided', location: 'query' },
      { name: 'voided', location: 'query' },
    ],
  },
  {
    group: 'sealed', method: 'POST', path: '/sealed/transactions', translationKey: 'sealed_transaction_create',
    parameters: [{ name: 'Idempotency-Key', location: 'header', required: true }],
  },
  {
    group: 'sealed', method: 'GET', path: '/sealed/transactions/{id}', translationKey: 'sealed_transaction_detail',
    parameters: [{ name: 'id', location: 'path', required: true }],
  },
  {
    group: 'sealed', method: 'PATCH', path: '/sealed/transactions/{id}', translationKey: 'sealed_transaction_update',
    parameters: [{ name: 'id', location: 'path', required: true }],
  },
  {
    group: 'sealed', method: 'POST', path: '/sealed/transactions/{id}/void', translationKey: 'sealed_transaction_void',
    parameters: [{ name: 'id', location: 'path', required: true }],
  },
] as const;

export const API_GUIDE_QUOTAS = {
  readsPerMinute: 60,
  writesPerMinute: 10,
  readsPerDay: 1_000,
  writesPerDay: 100,
  cardDetailsPerDay: 100,
  sealedCalculationsPerDay: 100,
  cardDetailsGlobalPerDay: 5_000,
  sealedCalculationsGlobalPerDay: 5_000,
} as const;
