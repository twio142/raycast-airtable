import { openExtensionPreferences, showToast, Toast } from '@raycast/api';
import { AuthError } from './airtable';

export function errorMessage(error: unknown): string {
  return error instanceof Error
    ? error.message
    : String(error);
}

/** Failure toast; token or base problems get an "Open Extension Preferences" action. */
export async function showErrorToast(error: unknown, title = 'Something went wrong'): Promise<void> {
  if (error instanceof AuthError) {
    await showToast({
      style: Toast.Style.Failure,
      title: 'Airtable rejected the token or base ID',
      message: error.message,
      primaryAction: {
        title: 'Open Extension Preferences',
        onAction: () => openExtensionPreferences(),
      },
    });
    return;
  }
  await showToast({
    style: Toast.Style.Failure,
    title,
    message: errorMessage(error),
  });
}
