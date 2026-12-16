import { describe, expect, it } from 'vitest';
import { getTCGCustomCollectionCardIdentity } from '@primedex/core/lib/tcg-custom-collections';
import { advanceTcgApiSyncMetadata, attachTcgApiSyncMetadata } from '@/lib/tcg-api-sync';

const BINDER_ID = '11111111-1111-4111-8111-111111111111';

describe('advanceTcgApiSyncMetadata for custom binders', () => {
  it('advances v3 clocks on create, update, and delete of binders, binder cards, and layouts while preserving existing __sync fields', () => {
    const rawMetadata = {
      version: 3,
      clock: 5,
      fields: {
        tcgBrowseLanguage: { clock: 4, deviceId: 'web-1' },
      },
      collections: {
        favorites: {
          '25': { clock: 2, deviceId: 'web-1', present: true },
        },
      },
    };

    const initial = {
      tcgCustomCollections: [],
      tcgCustomCollectionCards: [],
      tcgCustomCollectionLayouts: [],
    };

    const createdBinder = {
      id: BINDER_ID,
      name: 'Trade Binder',
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    };
    const createdCard = {
      collectionId: BINDER_ID,
      cardId: 'sv03-1',
      language: 'en',
      cardName: 'Oddish',
      addedAt: '2026-01-01T00:00:00.000Z',
      quantity: 2,
    };
    const createdLayout = {
      collectionId: BINDER_ID.toUpperCase(),
      gridPreset: '3x3',
      cardOrder: [{ cardId: 'sv03-1', language: 'en', copyIndex: 0, copyCount: 2 }],
    };

    const afterCreate = {
      tcgCustomCollections: [createdBinder],
      tcgCustomCollectionCards: [createdCard],
      tcgCustomCollectionLayouts: [createdLayout],
    };

    const createMeta = advanceTcgApiSyncMetadata(rawMetadata, initial, afterCreate, 'api:key-1');
    const cardIdentity = getTCGCustomCollectionCardIdentity(BINDER_ID, 'sv03-1', 'en');

    expect(createMeta.version).toBe(3);
    expect(createMeta.clock).toBe(8);
    expect(createMeta.fields.tcgBrowseLanguage).toEqual({ clock: 4, deviceId: 'web-1' });
    expect(createMeta.collections.favorites).toEqual({
      '25': { clock: 2, deviceId: 'web-1', present: true },
    });
    expect(createMeta.collections.tcgCustomCollections[BINDER_ID]).toEqual({
      clock: 6,
      deviceId: 'api:key-1',
      present: true,
    });
    expect(createMeta.collections.tcgCustomCollectionCards[cardIdentity]).toEqual({
      clock: 7,
      deviceId: 'api:key-1',
      present: true,
    });
    expect(createMeta.collections.tcgCustomCollectionLayouts[BINDER_ID]).toEqual({
      clock: 8,
      deviceId: 'api:key-1',
      present: true,
    });

    // Updating only the binder card quantity should advance only that card entry clock
    const afterUpdate = {
      tcgCustomCollections: [createdBinder],
      tcgCustomCollectionCards: [{ ...createdCard, quantity: 3 }],
      tcgCustomCollectionLayouts: [createdLayout],
    };
    const updateMeta = advanceTcgApiSyncMetadata(createMeta, afterCreate, afterUpdate, 'api:key-2');
    expect(updateMeta.clock).toBe(9);
    expect(updateMeta.collections.tcgCustomCollections[BINDER_ID].clock).toBe(6);
    expect(updateMeta.collections.tcgCustomCollectionCards[cardIdentity]).toEqual({
      clock: 9,
      deviceId: 'api:key-2',
      present: true,
    });
    expect(updateMeta.collections.tcgCustomCollectionLayouts[BINDER_ID].clock).toBe(8);

    // Deleting the card and layout should mark present: false and advance clocks
    const afterDelete = {
      tcgCustomCollections: [createdBinder],
      tcgCustomCollectionCards: [],
      tcgCustomCollectionLayouts: [],
    };
    const deleteMeta = advanceTcgApiSyncMetadata(updateMeta, afterUpdate, afterDelete, 'api:key-3');
    expect(deleteMeta.clock).toBe(11);
    expect(deleteMeta.collections.tcgCustomCollectionCards[cardIdentity]).toEqual({
      clock: 10,
      deviceId: 'api:key-3',
      present: false,
    });
    expect(deleteMeta.collections.tcgCustomCollectionLayouts[BINDER_ID]).toEqual({
      clock: 11,
      deviceId: 'api:key-3',
      present: false,
    });

    const attached = attachTcgApiSyncMetadata({ ...afterDelete, unrelatedField: 'keep' }, deleteMeta);
    expect(attached.unrelatedField).toBe('keep');
    expect(attached.__sync).toEqual(deleteMeta);
  });
});
