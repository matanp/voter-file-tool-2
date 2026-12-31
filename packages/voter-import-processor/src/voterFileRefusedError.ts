/**
 * The file can't be imported as the chosen layout. The user sees the message, so it must be a
 * sentence for them and hold no value from the file.
 */
export class VoterFileRefusedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VoterFileRefusedError';
  }
}
