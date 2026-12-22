import { JobRefusedError, jobFailedPayload } from '../jobRefusedError';

describe('jobFailedPayload', () => {
  it('sends the reason for the user only when the worker refused the job', () => {
    expect(jobFailedPayload('job', new JobRefusedError('Too old.'))).toEqual({
      success: false,
      jobId: 'job',
      error: 'Too old.',
      refusal: 'Too old.',
    });
    expect(jobFailedPayload('job', new Error('internal'))).toEqual({
      success: false,
      jobId: 'job',
      error: 'internal',
    });
  });
});
