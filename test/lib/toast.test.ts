import { describe, expect, it } from 'vitest';
import { AirtableError, AuthError } from '../../src/lib/airtable';
import { errorMessage, showErrorToast } from '../../src/lib/toast';
import { openExtensionPreferences, toasts } from '../mocks/raycast-api';

describe('errorMessage', () => {
  it('uses Error.message, or String() otherwise', () => {
    expect(errorMessage(new Error('boom'))).toBe('boom');
    expect(errorMessage('plain')).toBe('plain');
    expect(errorMessage(42)).toBe('42');
  });
});

describe('showErrorToast', () => {
  it('shows a failure toast with the given title and the error message', async () => {
    await showErrorToast(new AirtableError('server down', 503), 'Couldn\'t sync');
    expect(toasts).toHaveLength(1);
    expect(toasts[0]).toMatchObject({ style: 'FAILURE', title: 'Couldn\'t sync', message: 'server down' });
    expect(toasts[0].primaryAction).toBeUndefined();
  });

  it('defaults the title', async () => {
    await showErrorToast(new Error('x'));
    expect(toasts[0].title).toBe('Something went wrong');
  });

  it('offers "Open Extension Preferences" for an AuthError', async () => {
    await showErrorToast(new AuthError('No Personal Access Token set'), 'ignored');
    expect(toasts[0]).toMatchObject({
      style: 'FAILURE',
      title: 'Airtable rejected the token or base ID',
      message: 'No Personal Access Token set',
    });
    await toasts[0].primaryAction!.onAction();
    expect(openExtensionPreferences).toHaveBeenCalledTimes(1);
  });
});
