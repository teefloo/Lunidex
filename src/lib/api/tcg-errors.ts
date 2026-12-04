export class LocalizedTcgCardNotFoundError extends Error {
  constructor(cardId: string, language: string) {
    super(`Localized TCG card details are unavailable for ${cardId} (${language})`);
    this.name = 'LocalizedTcgCardNotFoundError';
  }
}
