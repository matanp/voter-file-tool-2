import type { VoterFileLayoutId } from '@voter-file-tool/shared-validators';
import type { VoterFileLayout } from './defineLayout';
import { monroeLayout } from './monroe';
import { onondagaLayout } from './onondaga';

export const voterFileLayouts: Record<VoterFileLayoutId, VoterFileLayout> = {
  monroe: monroeLayout,
  onondaga: onondagaLayout,
};
