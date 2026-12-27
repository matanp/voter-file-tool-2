import { DEFAULT_APP_TIME_ZONE } from '@voter-file-tool/shared-validators';

/** The day a report was generated, as "Thursday, January 15, 2026", in Eastern time whatever the server's zone. */
export function formatGenerationDate(generatedAt: Date): string {
  return generatedAt.toLocaleDateString('en-US', {
    timeZone: DEFAULT_APP_TIME_ZONE,
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });
}
